// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 每帧批处理的单测。
 *
 * 调度器是注入的,所以"每帧最多提交一次"这条性质可以在**没有浏览器**的情况下被钉死 ——
 * 而这正是它存在的理由(见 `frame-batch.ts` 文件头)。
 */

import { describe, expect, it } from 'vitest';
import { createFrameBatcher, type FrameScheduler } from '../../src/client/frame-batch.ts';

/** 一个可以手动推进的调度器。 */
function fakeScheduler() {
  const queued = new Map<number, () => void>();
  let nextHandle = 1;
  const calls = { requested: 0, cancelled: 0 };
  const scheduler: FrameScheduler = {
    request(callback) {
      calls.requested += 1;
      const handle = nextHandle;
      nextHandle += 1;
      queued.set(handle, callback);
      return handle;
    },
    cancel(handle) {
      calls.cancelled += 1;
      queued.delete(handle);
    },
  };
  /** 推进一帧:跑掉所有已排的回调。 */
  const frame = (): void => {
    for (const [handle, callback] of [...queued]) {
      queued.delete(handle);
      callback();
    }
  };
  return { scheduler, frame, calls, queued };
}

describe('每帧批处理', () => {
  it('同一帧内连排多次只提交最后一次', () => {
    const { scheduler, frame, calls } = fakeScheduler();
    const committed: number[] = [];
    const batcher = createFrameBatcher<number>((value) => { committed.push(value); }, scheduler);
    batcher.schedule(1);
    batcher.schedule(2);
    batcher.schedule(3);
    // 三次 schedule 只排了一帧 —— 这就是"每帧最多一次"。
    expect(calls.requested).toBe(1);
    expect(committed).toEqual([]);
    frame();
    expect(committed).toEqual([3]);
  });

  it('提交之后可以再排新的一帧', () => {
    const { scheduler, frame, calls } = fakeScheduler();
    const committed: string[] = [];
    const batcher = createFrameBatcher<string>((value) => { committed.push(value); }, scheduler);
    batcher.schedule('a');
    frame();
    expect(batcher.hasPending()).toBe(false);
    batcher.schedule('b');
    expect(calls.requested).toBe(2);
    frame();
    expect(committed).toEqual(['a', 'b']);
  });

  it('flush:立刻提交,并取消已排的那一帧(不会提交两次)', () => {
    const { scheduler, frame, calls } = fakeScheduler();
    const committed: number[] = [];
    const batcher = createFrameBatcher<number>((value) => { committed.push(value); }, scheduler);
    batcher.schedule(7);
    batcher.flush();
    expect(committed).toEqual([7]);
    expect(calls.cancelled).toBe(1);
    expect(batcher.hasPending()).toBe(false);
    // 已排的帧被取消了,所以推进帧不会再来一次。
    frame();
    expect(committed).toEqual([7]);
  });

  it('flush:没有待提交的值时什么都不做(也不去取消不存在的帧)', () => {
    const { scheduler, calls } = fakeScheduler();
    const committed: number[] = [];
    const batcher = createFrameBatcher<number>((value) => { committed.push(value); }, scheduler);
    batcher.flush();
    expect(committed).toEqual([]);
    expect(calls.cancelled).toBe(0);
  });

  it('cancel:丢掉待提交的值,且**不提交** —— 中断路径上"最后那个位置"根本不存在', () => {
    const { scheduler, frame, calls } = fakeScheduler();
    const committed: number[] = [];
    const batcher = createFrameBatcher<number>((value) => { committed.push(value); }, scheduler);
    batcher.schedule(9);
    batcher.cancel();
    expect(batcher.hasPending()).toBe(false);
    expect(calls.cancelled).toBe(1);
    frame();
    expect(committed).toEqual([]);
    // 取消之后还能正常用。
    batcher.schedule(10);
    frame();
    expect(committed).toEqual([10]);
  });

  it('commit 里再 schedule 不会被这次清理顺手取消(它会排新的一帧)', () => {
    const { scheduler, frame, calls } = fakeScheduler();
    const committed: number[] = [];
    const batcher = createFrameBatcher<number>((value) => {
      committed.push(value);
      if (value < 3) batcher.schedule(value + 1);
    }, scheduler);
    batcher.schedule(1);
    frame();
    frame();
    frame();
    expect(committed).toEqual([1, 2, 3]);
    // 1 → 2 → 3 各排了一帧。
    expect(calls.requested).toBe(3);
  });
});
