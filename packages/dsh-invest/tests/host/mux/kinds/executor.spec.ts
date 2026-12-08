// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话两 kind：游标进身份、断流自愈、终结错误不重连、refresh 重开上游。
 * @module tests/host/mux/kinds/executor
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import type { ExecutorSessionApi, ExecutorViewEvent } from 'dsh-invest-executor-api';
import {
  createExecutorPlanners,
  normalizeExecutorKey,
  EXECUTOR_KIND_INFOS,
} from '../../../../src/host/mux/kinds/executor.ts';
import type { MuxOpenRequest, MuxSink } from '../../../../src/host/mux/server.ts';

/** 收集一帧一帧的观察面。 */
function recorder(): { sink: MuxSink; frames: unknown[]; errors: string[]; statuses: string[] } {
  const frames: unknown[] = [];
  const errors: string[] = [];
  const statuses: string[] = [];
  return {
    frames,
    errors,
    statuses,
    sink: {
      push(payload) { frames.push(payload); return true; },
      status(state) { statuses.push(state); },
      error(code) { errors.push(code); },
    },
  };
}

/** 一条可手动喂帧的上游；`cancelled` 记录迭代器是否被 `return()`。 */
interface Feed<T> {
  readonly iterable: AsyncIterable<T>;
  push(value: T): void;
  fail(error: unknown): void;
  end(): void;
  readonly cancelled: boolean;
}

function feed<T>(): Feed<T> {
  const queue: T[] = [];
  let closed = false;
  let failure: { error: unknown } | undefined;
  let wake: (() => void) | undefined;
  const state = { cancelled: false };
  const iterable = (async function* (): AsyncGenerator<T> {
    try {
      for (;;) {
        if (queue.length > 0) {
          yield queue.shift() as T;
          continue;
        }
        if (failure !== undefined) throw failure.error;
        if (closed) return;
        await new Promise<void>((resolve) => { wake = resolve; });
        wake = undefined;
      }
    } finally {
      state.cancelled = true;
    }
  })();
  return {
    iterable,
    push(value) { queue.push(value); wake?.(); },
    fail(error) { failure = { error }; wake?.(); },
    end() { closed = true; wake?.(); },
    get cancelled() { return state.cancelled; },
  };
}

/** 让 pump 的异步循环跑完一轮。 */
async function flush(): Promise<void> {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

/** 手工调度器：测试里自己决定什么时候重连。 */
function manualSchedule(): { schedule: (fn: () => void, ms: number) => () => void; pending: { fn: () => void; ms: number }[]; run(): void } {
  const pending: { fn: () => void; ms: number }[] = [];
  return {
    pending,
    schedule(fn, ms) {
      const entry = { fn, ms };
      pending.push(entry);
      return () => {
        const at = pending.indexOf(entry);
        if (at >= 0) pending.splice(at, 1);
      };
    },
    run() {
      const next = pending.shift();
      next?.fn();
    },
  };
}

const REPLACE = { seq: 3, type: 'view/replace', view: { asOfSeq: 3 } } as unknown as ExecutorViewEvent;
const PATCH = (seq: number): ExecutorViewEvent => ({ seq, type: 'view/patch', patch: { asOfSeq: seq } }) as unknown as ExecutorViewEvent;

function request(key: unknown, sink: MuxSink, sessionId = 's1'): MuxOpenRequest {
  return { kind: 'exec-view', key, sessionId, sink, signal: new AbortController().signal };
}

/** 一个只实现两条流的 api 替身。 */
function apiOf(streams: {
  eventStream?: (id: string, fromSeq?: number) => AsyncIterable<ExecutorViewEvent>;
  journal?: (id: string, fromSeq?: number) => AsyncIterable<unknown>;
}): ExecutorSessionApi {
  return {
    eventStream: streams.eventStream ?? (async function* () { /* 空流 */ }()),
    journal: streams.journal ?? (async function* () { /* 空流 */ }()),
  } as unknown as ExecutorSessionApi;
}

afterEach(() => { vi.useRealTimers(); });

describe('key 归一', () => {
  test('会话 id 可以简写成字符串', () => {
    expect(normalizeExecutorKey('es_1', 0)).toEqual({ sessionId: 'es_1', fromSeq: 0 });
    expect(normalizeExecutorKey({ sessionId: 'es_1', fromSeq: 9 }, 0)).toEqual({ sessionId: 'es_1', fromSeq: 9 });
    expect(normalizeExecutorKey({ sessionId: 'es_1' }, 1)).toEqual({ sessionId: 'es_1', fromSeq: 1 });
  });

  test('坏 key 一律 bad-args', () => {
    for (const bad of [undefined, '', {}, { sessionId: '' }, { sessionId: 'es_1', fromSeq: -1 }, { sessionId: 'es_1', fromSeq: 1.5 }]) {
      expect(() => normalizeExecutorKey(bad, 0)).toThrow();
    }
  });

  test('三个 kind 都登记成结构化 key', () => {
    expect(EXECUTOR_KIND_INFOS.map((info) => [info.id, info.delivery])).toEqual([
      ['exec-view', 'latest'],
      ['exec-journal', 'journal'],
      ['exec-equity', 'latest'],
    ]);
  });
});

describe('exec-equity', () => {
  test('订阅时算一次，日志里出现成交后重算一次', async () => {
    const journal = feed<unknown>();
    const scheduler = manualSchedule();
    const calls: string[] = [];
    const api = {
      async snapshot() { return { asOfSeq: 5 } as unknown as { asOfSeq: number }; },
      journal: () => journal.iterable,
      eventStream: async function* () { /* 未用 */ },
    } as unknown as ExecutorSessionApi;
    const planners = createExecutorPlanners({
      apiFor: async () => api,
      schedule: scheduler.schedule,
      equityOf: async (sessionId) => {
        calls.push(sessionId);
        return {
          points: [{ at: 1, accountId: 'a1', equity: 100, cash: 100, positionsValue: 0 }],
          hasOlder: true,
        };
      },
    });
    const rec = recorder();
    const plan = await planners.get('exec-equity')!({
      kind: 'exec-equity', key: { sessionId: 'es_1' }, sessionId: 's1', sink: rec.sink, signal: new AbortController().signal,
    });
    const handle = await plan.open(rec.sink);
    await flush();
    expect(calls).toEqual(['es_1']);
    expect(rec.frames).toEqual([{
      points: [{ at: 1, accountId: 'a1', equity: 100, cash: 100, positionsValue: 0 }],
      hasOlder: true,
    }]);

    journal.push({ type: 'entry', entry: { type: 'fill/fill', seq: 6, time: 2 } });
    await flush();
    expect(calls).toHaveLength(1);
    scheduler.run();
    await flush();
    expect(calls).toEqual(['es_1', 'es_1']);
    handle.stop();
  });

  test('页面自报的工作区带给 API 与权益合成，并进身份', async () => {
    const api = {
      async snapshot() { return { asOfSeq: 0 } as unknown as { asOfSeq: number }; },
      journal: async function* () { /* 空闲日志 */ },
      eventStream: async function* () { /* 未用 */ },
    } as unknown as ExecutorSessionApi;
    const apiCalls: Array<[string | undefined, string | undefined]> = [];
    const equityCalls: Array<[string, string | undefined, string | undefined]> = [];
    const planners = createExecutorPlanners({
      apiFor: async (sessionId, workspace) => { apiCalls.push([sessionId, workspace]); return api; },
      schedule: manualSchedule().schedule,
      equityOf: async (sessionId, agentSessionId, workspace) => {
        equityCalls.push([sessionId, agentSessionId, workspace]);
        return { points: [], hasOlder: false };
      },
    });
    const rec = recorder();
    const plan = await planners.get('exec-equity')!({
      kind: 'exec-equity',
      key: { sessionId: 'es_1' },
      workspace: '/ws/a',
      sink: rec.sink,
      signal: new AbortController().signal,
    });
    expect(plan.identity).toBe('exec-equity\u0000\u0000es_1\u00000\u0000/ws/a');
    const handle = await plan.open(rec.sink);
    await flush();
    expect(apiCalls).toEqual([[undefined, '/ws/a']]);
    expect(equityCalls).toEqual([['es_1', undefined, '/ws/a']]);
    expect(rec.frames).toEqual([{ points: [], hasOlder: false }]);
    handle.stop();
  });

  test('没有 equityOf 时给 not-implemented', async () => {
    const planners = createExecutorPlanners({
      apiFor: async () => ({} as ExecutorSessionApi),
    });
    await expect(planners.get('exec-equity')!({
      kind: 'exec-equity', key: { sessionId: 'es_1' }, sessionId: 's1', sink: recorder().sink, signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'not-implemented' });
  });
});

describe('exec-view', () => {
  test('replace 与 patch 按上序投递；身份含会话与游标', async () => {
    const source = feed<ExecutorViewEvent>();
    const calls: number[] = [];
    const planners = createExecutorPlanners({
      apiFor: async () => apiOf({ eventStream: (_id, fromSeq) => { calls.push(fromSeq ?? -1); return source.iterable; } }),
      schedule: manualSchedule().schedule,
    });
    const rec = recorder();
    const plan = await planners.get('exec-view')!(request({ sessionId: 'es_1', fromSeq: 7 }, rec.sink));
    expect(plan.identity).toBe('exec-view\u0000s1\u0000es_1\u00007');

    const handle = await plan.open(rec.sink);
    expect(handle.mode).toBe('stream');
    expect(calls).toEqual([7]);

    source.push(REPLACE);
    source.push(PATCH(4));
    source.push(PATCH(5));
    await flush();

    expect(rec.frames).toEqual([REPLACE, PATCH(4), PATCH(5)]);
    expect(rec.statuses).toEqual(['live']);
    expect(rec.errors).toEqual([]);
  });

  test('断流发一条可重试 err，退避后重开上游，恢复后继续投递', async () => {
    const first = feed<ExecutorViewEvent>();
    const second = feed<ExecutorViewEvent>();
    const queue = [first, second];
    const sched = manualSchedule();
    const planners = createExecutorPlanners({
      apiFor: async () => apiOf({ eventStream: () => (queue.shift() ?? feed<ExecutorViewEvent>()).iterable }),
      schedule: sched.schedule,
    });
    const rec = recorder();
    const plan = await planners.get('exec-view')!(request({ sessionId: 'es_1', fromSeq: 0 }, rec.sink));
    await plan.open(rec.sink);

    first.push(REPLACE);
    await flush();
    first.fail(Object.assign(new Error('boom'), { code: 'upstream-error' }));
    await flush();

    expect(rec.errors).toEqual(['upstream-error']);
    expect(rec.statuses).toEqual(['live', 'retrying']);
    expect(sched.pending.map((entry) => entry.ms)).toEqual([1_000]);

    sched.run();
    await flush();
    second.push(PATCH(9));
    await flush();

    expect(rec.frames).toEqual([REPLACE, PATCH(9)]);
    expect(rec.statuses).toEqual(['live', 'retrying', 'live']);
  });

  test('会话不存在是终结错误：只发一帧 err 并进 down，不排重连', async () => {
    const sched = manualSchedule();
    const planners = createExecutorPlanners({
      apiFor: async () => apiOf({
        eventStream: async function* () { throw Object.assign(new Error('gone'), { code: 'not-found' }); },
      }),
      schedule: sched.schedule,
    });
    const rec = recorder();
    const plan = await planners.get('exec-view')!(request('es_missing', rec.sink));
    const handle = await plan.open(rec.sink);
    await flush();

    expect(rec.errors).toEqual(['not-found']);
    // 终结错误之后句柄必须自报已死：broker 据此在宽限期内也不复用这条上游。
    expect(handle.dead).toBe(true);
    expect(rec.statuses).toEqual(['down']);
    expect(sched.pending).toEqual([]);
  });

  test('refresh 用 fromSeq 0 重开上游（只要一份快照）', async () => {
    const first = feed<ExecutorViewEvent>();
    const second = feed<ExecutorViewEvent>();
    const queue = [first, second];
    const calls: number[] = [];
    const planners = createExecutorPlanners({
      apiFor: async () => apiOf({ eventStream: (_id, fromSeq) => { calls.push(fromSeq ?? -1); return (queue.shift() ?? feed<ExecutorViewEvent>()).iterable; } }),
      schedule: manualSchedule().schedule,
    });
    const rec = recorder();
    const plan = await planners.get('exec-view')!(request({ sessionId: 'es_1', fromSeq: 12 }, rec.sink));
    const handle = await plan.open(rec.sink);
    first.push(PATCH(13));
    await flush();

    handle.refresh?.();
    await flush();
    expect(calls).toEqual([12, 0]);

    // 旧上游被 `return()` 之后，它剩下的一帧不能再进通道。
    first.push(PATCH(99));
    second.push(REPLACE);
    await flush();
    expect(rec.frames).toEqual([PATCH(13), REPLACE]);
    expect(first.cancelled).toBe(true);
  });

  test('stop 之后既不再投递，也不再重连', async () => {
    const source = feed<ExecutorViewEvent>();
    const sched = manualSchedule();
    const planners = createExecutorPlanners({
      apiFor: async () => apiOf({ eventStream: () => source.iterable }),
      schedule: sched.schedule,
    });
    const rec = recorder();
    const plan = await planners.get('exec-view')!(request('es_1', rec.sink));
    const handle = await plan.open(rec.sink);
    source.push(REPLACE);
    await flush();

    handle.stop();
    handle.stop();
    source.push(PATCH(4));
    await flush();

    expect(rec.frames).toEqual([REPLACE]);
    expect(source.cancelled).toBe(true);
    expect(sched.pending).toEqual([]);
  });

  test('没有执行会话 API 的部署：not-implemented', async () => {
    const planners = createExecutorPlanners({ apiFor: async () => undefined, schedule: manualSchedule().schedule });
    await expect(planners.get('exec-view')!(request('es_1', recorder().sink)))
      .rejects.toMatchObject({ code: 'not-implemented' });
  });
});

describe('exec-journal', () => {
  test('opened 与 entry 原样投递；游标不同就不共享身份', async () => {
    const opened = { type: 'opened', cursor: 5, entries: [], hasMore: false };
    const entry = { type: 'entry', entry: { seq: 6 } };
    const source = feed<unknown>();
    const calls: number[] = [];
    const planners = createExecutorPlanners({
      apiFor: async () => apiOf({ journal: (_id, fromSeq) => { calls.push(fromSeq ?? -1); return source.iterable; } }),
      schedule: manualSchedule().schedule,
    });
    const rec = recorder();
    const planner = planners.get('exec-journal')!;
    const plan = await planner(request({ sessionId: 'es_1', fromSeq: 6 }, rec.sink));
    const later = await planner(request({ sessionId: 'es_1', fromSeq: 20 }, rec.sink));

    expect(plan.identity).toBe('exec-journal\u0000s1\u0000es_1\u00006');
    expect(later.identity).toBe('exec-journal\u0000s1\u0000es_1\u000020');

    await plan.open(rec.sink);
    expect(calls).toEqual([6]);
    source.push(opened);
    source.push(entry);
    await flush();
    expect(rec.frames).toEqual([opened, entry]);
  });

  test('游标超前于日志末尾：先用一次 snapshot 夹到 asOfSeq+1 再续读（不报 duplicate）', async () => {
    const calls: number[] = [];
    const snapshots = vi.fn(async () => ({ asOfSeq: 5 } as unknown as never));
    const planners = createExecutorPlanners({
      apiFor: async () => ({
        snapshot: snapshots,
        journal: (_id: string, fromSeq?: number) => { calls.push(fromSeq ?? -1); return feed<unknown>().iterable; },
      }) as unknown as ExecutorSessionApi,
      schedule: manualSchedule().schedule,
    });
    const rec = recorder();
    const plan = await planners.get('exec-journal')!(request({ sessionId: 'es_1', fromSeq: 99 }, rec.sink));
    await plan.open(rec.sink);
    await flush();
    expect(snapshots).toHaveBeenCalledTimes(1);
    // 99 > 5+1 → 夹到 6；这样持久化不会把它当成「缺事件」。
    expect(calls).toEqual([6]);
  });

  test('空闲日志的 duplicate 不报错：安静退避，不向订阅者发 err', async () => {
    const sched = manualSchedule();
    let opens = 0;
    const planners = createExecutorPlanners({
      apiFor: async () => ({
        snapshot: async () => ({ asOfSeq: 8 } as unknown as never),
        // 第一次就抛「从末尾之后再读」的 duplicate。
        journal: () => {
          opens += 1;
          return (async function* () {
            throw Object.assign(new Error('missing event at 9'), { code: 'duplicate' });
          })();
        },
      }) as unknown as ExecutorSessionApi,
      schedule: sched.schedule,
    });
    const rec = recorder();
    const plan = await planners.get('exec-journal')!(request({ sessionId: 'es_1', fromSeq: 9 }, rec.sink));
    await plan.open(rec.sink);
    await flush();
    expect(opens).toBe(1);
    expect(rec.errors).toEqual([]);
    expect(sched.pending.length).toBe(1);
    sched.run();
    await flush();
    expect(opens).toBe(2);
    expect(rec.errors).toEqual([]);
  });

  test('缺省从 seq 1 续读', async () => {
    const calls: number[] = [];
    const planners = createExecutorPlanners({
      apiFor: async () => apiOf({ journal: (_id, fromSeq) => { calls.push(fromSeq ?? -1); return feed<unknown>().iterable; } }),
      schedule: manualSchedule().schedule,
    });
    const plan = await planners.get('exec-journal')!(request('es_1', recorder().sink));
    await plan.open(recorder().sink);
    expect(calls).toEqual([1]);
  });
});
