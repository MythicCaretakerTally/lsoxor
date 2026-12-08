/**
 * 画线同步(防抖 + 撞车重试)。
 *
 * 时间用**假定时器**:这一层的全部价值就是"1 秒内的 200 次拖动只落一次盘",
 * 而真定时器只能靠 sleep 去碰运气。提交次数用 `vi.fn` 数,`onError` 用 spy 接
 * —— 失败是**上报**,不是异常(flush 的 promise 不该因为磁盘满而拒绝)。
 * @module tests/client/chart/drawings
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDrawingSync,
  type DrawingSyncError,
} from '../../../src/client/chart/drawings.ts';
import { createFakeController } from './fake.ts';
import { DEFAULT_CHART_DOCUMENT, type Drawing } from '../../../src/shared/document.ts';
import type { CommitResult, DocumentsClient, ReadResult } from '../../../src/client/shell.ts';

/** 一段画线。 */
function drawing(id: string): Drawing {
  return { id, type: 'trend', points: [{ time: 1000, price: 1 }] };
}

/** 造一套环境:一次成功提交、任意 revision 序列。 */
function setup(options: {
  /** 每次 `read()` 依次返回的 revision;最后一个会重复。 */
  reads?: number[];
  /** 每次 `commit()` 依次返回的结果;最后一个会重复。 */
  commits?: CommitResult[];
  readError?: Error;
  debounceMs?: number;
  onError?: (error: DrawingSyncError) => void;
  /** 不传 onError:验证"没有上报者"也是合法配置。 */
  withoutOnError?: boolean;
  /** 每次提交前等待(用来制造"提交在途")。 */
  beforeCommit?: () => Promise<void>;
} = {}) {
  const controller = createFakeController();
  const reads = options.reads ?? [1];
  const commitResults = options.commits ?? [{ ok: true, revision: 2 }];
  let readIndex = 0;
  let commitIndex = 0;
  const read = vi.fn(async (): Promise<ReadResult> => {
    if (options.readError !== undefined) throw options.readError;
    const revision = reads[Math.min(readIndex, reads.length - 1)] ?? 1;
    readIndex += 1;
    return { document: DEFAULT_CHART_DOCUMENT, revision, source: 'file' };
  });
  const commit = vi.fn(async (
    _patch: unknown,
    _baseRevision: number,
  ): Promise<CommitResult> => {
    if (options.beforeCommit !== undefined) await options.beforeCommit();
    const result = commitResults[Math.min(commitIndex, commitResults.length - 1)]
      ?? { ok: true, revision: 2 };
    commitIndex += 1;
    return result;
  });
  // 类型断言:两个替身合起来就是文档客户端的整个面。
  const documents = { read, commit } as unknown as DocumentsClient;
  const onError = vi.fn(options.onError ?? (() => {}));
  const sync = createDrawingSync({
    controller,
    documents,
    ...(options.debounceMs === undefined ? {} : { debounceMs: options.debounceMs }),
    ...(options.withoutOnError === true ? {} : { onError }),
  });
  return { controller, sync, read, commit, onError };
}

describe('画线同步', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('200 次变化在防抖窗口内只提交一次,且提交的是最后一次', async () => {
    const { sync, commit, controller } = setup();
    sync.start();
    let last: Drawing[] = [];
    for (let index = 0; index < 200; index += 1) {
      last = [drawing(`d${index}`)];
      controller.emitDrawings(last);
    }
    expect(sync.pending()).toBe(true);
    expect(commit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0]?.[0]).toEqual({ drawings: last });
    expect(sync.pending()).toBe(false);
  });

  it('每次变化都重置计时器:900ms 后再来一次,总共要等到后一次满 1s', async () => {
    const { sync, commit, controller } = setup();
    sync.start();
    controller.emitDrawings([drawing('a')]);
    await vi.advanceTimersByTimeAsync(900);
    controller.emitDrawings([drawing('b')]);
    await vi.advanceTimersByTimeAsync(900);
    expect(commit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('flush 立刻提交,不等防抖', async () => {
    const { sync, commit, controller } = setup();
    sync.start();
    controller.emitDrawings([drawing('a')]);
    await sync.flush();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(sync.pending()).toBe(false);
    // 已经提交过,定时器不该再触发第二次。
    await vi.advanceTimersByTimeAsync(5000);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('没有待提交的变化时 flush 什么都不做', async () => {
    const { sync, commit, read } = setup();
    sync.start();
    await sync.flush();
    expect(commit).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(sync.pending()).toBe(false);
  });

  it('adopt:换画布、丢掉未提交的本地改动,下一次提交用新 revision 锚', async () => {
    const { sync, commit, controller, read } = setup();
    sync.start();
    controller.emitDrawings([drawing('local')]);
    expect(sync.pending()).toBe(true);

    const adopted = [drawing('remote')];
    sync.adopt(adopted, 9);
    expect(sync.pending()).toBe(false);
    expect(controller.calls.setDrawings.at(-1)).toEqual(adopted);

    controller.emitDrawings([drawing('after')]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0]?.[1]).toBe(9);
    expect(read).not.toHaveBeenCalled();
  });

  it('start 幂等:重复 start 不会订两遍(否则一次变化提交两次)', async () => {
    const { sync, commit, controller } = setup();
    sync.start();
    sync.start();
    controller.emitDrawings([drawing('a')]);
    await sync.flush();
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('stop 清掉定时器与订阅:之后的变化不再提交,晚到的 flush 是空操作', async () => {
    const { sync, commit, controller } = setup();
    sync.start();
    controller.emitDrawings([drawing('a')]);
    sync.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(commit).not.toHaveBeenCalled();
    await sync.flush();
    expect(commit).not.toHaveBeenCalled();
    controller.emitDrawings([drawing('b')]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(commit).not.toHaveBeenCalled();
    expect(sync.pending()).toBe(false);
  });

  it('没 start 就 stop / flush 是安全的', async () => {
    const { sync, commit } = setup();
    expect(() => { sync.stop(); }).not.toThrow();
    await sync.flush();
    expect(commit).not.toHaveBeenCalled();
  });

  it('stale-revision 后重试成功:两次提交、两次读取、无上报', async () => {
    const { sync, commit, read, onError, controller } = setup({
      reads: [1, 5],
      commits: [{ ok: false, code: 'stale-revision', revision: 3 }, { ok: true, revision: 6 }],
    });
    sync.start();
    controller.emitDrawings([drawing('a')]);
    await sync.flush();
    expect(read).toHaveBeenCalledTimes(2);
    expect(commit).toHaveBeenCalledTimes(2);
    expect(commit.mock.calls[0]?.[1]).toBe(1);
    expect(commit.mock.calls[1]?.[1]).toBe(5);
    expect(onError).not.toHaveBeenCalled();
    expect(sync.revision()).toBe(6);
  });

  it('第二次仍 stale:只上报一次,清掉待提交状态', async () => {
    const { sync, commit, onError, controller } = setup({
      reads: [1, 5],
      commits: [
        { ok: false, code: 'stale-revision', revision: 3 },
        { ok: false, code: 'stale-revision', revision: 7 },
      ],
    });
    sync.start();
    controller.emitDrawings([drawing('a')]);
    await sync.flush();
    expect(commit).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toMatchObject({ code: 'stale-revision' });
    expect(sync.pending()).toBe(false);
    expect(sync.revision()).toBe(5);
  });

  it('stale 结果里没有 revision 时无法重试:直接上报', async () => {
    // 文档客户端的契约是 stale 必带 revision;这一条钉住"万一没带"的行为。
    const { sync, commit, onError, controller } = setup({
      commits: [{ ok: false, code: 'stale-revision', message: '没有锚' } as CommitResult],
    });
    sync.start();
    controller.emitDrawings([drawing('a')]);
    await sync.flush();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toMatchObject({ code: 'stale-revision', message: '没有锚' });
  });

  it('其他提交失败:上报原码与原说明,不重试', async () => {
    const { sync, commit, read, onError, controller } = setup({
      commits: [{ ok: false, code: 'superseded', message: '已被接管' }],
    });
    sync.start();
    controller.emitDrawings([drawing('a')]);
    await sync.flush();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toEqual({ code: 'superseded', message: '已被接管' });
    expect(sync.pending()).toBe(false);
  });

  it('读文档抛错:上报 unknown,不提交,也不让 flush 拒绝', async () => {
    const { sync, commit, onError, controller } = setup({ readError: new Error('网络断了') });
    sync.start();
    controller.emitDrawings([drawing('a')]);
    await expect(sync.flush()).resolves.toBeUndefined();
    expect(commit).not.toHaveBeenCalled();
    const reported = onError.mock.calls[0]?.[0];
    expect(reported).toMatchObject({ code: 'unknown' });
    expect(reported?.message).toContain('网络断了');
  });

  it('成功提交后缓存 revision:下一次提交不再重读', async () => {
    const { sync, commit, read, controller } = setup({
      reads: [1],
      commits: [{ ok: true, revision: 2 }, { ok: true, revision: 3 }],
    });
    sync.start();
    controller.emitDrawings([drawing('a')]);
    await sync.flush();
    controller.emitDrawings([drawing('b')]);
    await sync.flush();
    expect(read).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledTimes(2);
    expect(commit.mock.calls[1]?.[1]).toBe(2);
    expect(sync.revision()).toBe(3);
  });

  it('没有 onError 时失败静默:不抛、不阻塞后续保存', async () => {
    const { sync, commit, controller } = setup({
      commits: [{ ok: false, code: 'superseded', message: 'x' }],
      withoutOnError: true,
    });
    sync.start();
    controller.emitDrawings([drawing('a')]);
    await expect(sync.flush()).resolves.toBeUndefined();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(sync.pending()).toBe(false);
  });

  it('onError 抛错不毒化队列:后来的变化照常提交,flush 也不拒绝', async () => {
    const { sync, commit, controller, onError } = setup({
      commits: [{ ok: false, code: 'superseded', message: 'x' }, { ok: true, revision: 2 }],
      onError: () => { throw new Error('reporter broke'); },
    });
    sync.start();
    controller.emitDrawings([drawing('a')]);
    await expect(sync.flush()).resolves.toBeUndefined();
    controller.emitDrawings([drawing('b')]);
    await expect(sync.flush()).resolves.toBeUndefined();
    expect(commit).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(sync.revision()).toBe(2);
  });

  it('并发 flush 同一份变化:串行化后只提交一次', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { sync, commit, controller } = setup({ beforeCommit: async () => { await gate; } });
    sync.start();
    controller.emitDrawings([drawing('a')]);
    const first = sync.flush();
    const second = sync.flush();
    expect(sync.pending()).toBe(false);
    release();
    await Promise.all([first, second]);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('提交在途时的新变化排在前一次之后,用更新后的 revision', async () => {
    let release!: () => void;
    let gated = false;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { sync, commit, controller } = setup({
      reads: [1],
      commits: [{ ok: true, revision: 2 }, { ok: true, revision: 3 }],
      beforeCommit: async () => {
        if (!gated) {
          gated = true;
          await gate;
        }
      },
    });
    sync.start();
    controller.emitDrawings([drawing('a')]);
    const first = sync.flush();
    controller.emitDrawings([drawing('b')]);
    const second = sync.flush();
    release();
    await Promise.all([first, second]);
    expect(commit).toHaveBeenCalledTimes(2);
    expect(commit.mock.calls[0]?.[1]).toBe(1);
    expect(commit.mock.calls[1]?.[1]).toBe(2);
  });

  it('提交在途时 stop:当前提交完成,之后不再提交,晚到 flush 是空操作', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { sync, commit, controller } = setup({ beforeCommit: async () => { await gate; } });
    sync.start();
    controller.emitDrawings([drawing('a')]);
    const first = sync.flush();
    sync.stop();
    release();
    await expect(first).resolves.toBeUndefined();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(sync.pending()).toBe(false);
    await expect(sync.flush()).resolves.toBeUndefined();
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('默认防抖 1000ms', async () => {
    const { sync, commit, controller } = setup();
    sync.start();
    controller.emitDrawings([drawing('a')]);
    await vi.advanceTimersByTimeAsync(999);
    expect(commit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('自定义 debounceMs 生效', async () => {
    const { sync, commit, controller } = setup({ debounceMs: 50 });
    sync.start();
    controller.emitDrawings([drawing('a')]);
    await vi.advanceTimersByTimeAsync(49);
    expect(commit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(commit).toHaveBeenCalledTimes(1);
  });
});
