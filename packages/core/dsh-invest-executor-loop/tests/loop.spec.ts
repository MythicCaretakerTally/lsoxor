// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import type { ApprovalStamp, AuthorizeDecision, ExecutorReceipt } from 'dsh-invest-executor';
import * as loopModule from '../src/index.ts';
import { LoopError, createExecutorLoop } from '../src/loop.ts';
import {
  call, dataOf, expectValid, fakeClock, flush, lastData, loopCompose, targetOf, typesOf,
} from './helpers/log.ts';

const SCHEDULE = { kind: 'every', everyMs: 60_000 } as const;
const EXEC1 = 'paper:binance:linear-usdt';
const EXEC2 = 'paper:binance:spot';
const E1 = targetOf(EXEC1, 'a1');
const E2 = targetOf(EXEC2, 'a2');
const REQUEST = { policy: 'human-approval', deadline: 1000, summary: 'order.place BTCUSDT' } as const;
const APPROVED: ApprovalStamp = {
  outcome: 'approved', decidedBy: 'u', decidedAt: 2, decisionSource: 'human',
  policy: 'human-approval', deadline: 1000,
};
const REJECTED: ApprovalStamp = { ...APPROVED, outcome: 'rejected' };
const BAR = {
  venue: 'binance', instrument: 'BTCUSDT', timeframe: '1m', time: 60_000,
  open: 100, high: 103, low: 99, close: 102,
} as const;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

it('writes only scheduler/tick for an inert tick', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock({ nextAt: 1_000 });
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });

  loop.start(SCHEDULE);
  await clock.emit({ at: 1_000, scheduledAt: 1_000, cause: 'schedule' });

  expect(typesOf(appended)).toEqual(['scheduler/armed', 'scheduler/tick']);
  // committedAt 是承诺，由 loop 盖（不是 clock 的 nextAt）。
  expect(appended[0]?.data).toEqual({ schedule: SCHEDULE, committedAt: 1_000, nextAt: 1_000 });
  expect(appended[1]?.data).toEqual({
    at: 1_000, scheduledAt: 1_000, cause: 'schedule', evaluated: 0, fired: 0,
  });
  expectValid(appended);
});

it('carries the committed next occurrence into scheduler/tick', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock({ nextAt: 1_000 });
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });

  loop.start(SCHEDULE);
  // 读侧靠这条字段画倒计时：tick 不带 nextAt 时 footer 只能退化成「—」。
  await clock.emit({ at: 1_000, scheduledAt: 1_000, cause: 'schedule', nextAt: 61_000 });

  expect(dataOf(appended, 'scheduler/tick')).toEqual([
    { at: 1_000, scheduledAt: 1_000, cause: 'schedule', evaluated: 0, fired: 0, nextAt: 61_000 },
  ]);
  expectValid(appended);
});

it('writes scheduler/tick before the cycle it opens', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock({ nextAt: 1_000 });
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });

  loop.start(SCHEDULE);
  loop.onBar(BAR);
  await clock.emit({ at: 1_000, scheduledAt: 1_000, cause: 'schedule' });

  expect(typesOf(appended)).toEqual([
    'scheduler/armed', 'scheduler/tick', 'cycle/start', 'cycle/end',
  ]);
  expect(appended[1]?.data).toEqual({
    at: 1_000, scheduledAt: 1_000, cause: 'schedule', evaluated: 1, fired: 0,
  });
  expect(appended[2]?.data).toEqual({
    cycleId: 'cy_1',
    stimulus: { kind: 'clock', cause: 'schedule', at: 1_000, scheduledAt: 1_000, tickSeq: 1 },
  });
  expect(appended[3]?.data).toEqual({
    cycleId: 'cy_1', reason: 'heartbeat', counts: { steps: 1, evaluated: 1, fired: 0 },
  });
  expectValid(appended);
});

it('同一根 bar 只让 tick 提前一次，多个标的不会刷出多次 tick', () => {
  const { compose } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });

  loop.start(SCHEDULE);
  loop.onBar(BAR);
  loop.onBar({ ...BAR, instrument: 'ETHUSDT' });
  loop.onBar({ ...BAR, instrument: 'SOLUSDT' });
  loop.onBar({ ...BAR, time: 120_000 });

  expect(clock.requests).toEqual(['bar', 'bar']);
});

it('numbers cycles and starts idempotently', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });

  loop.start(SCHEDULE);
  loop.start(SCHEDULE);
  expect(clock.starts).toHaveLength(1);

  loop.onBar(BAR);
  await clock.emit({ cause: 'schedule' });
  loop.onBar(BAR);
  await clock.emit({ cause: 'schedule' });
  expect(dataOf(appended, 'cycle/start').map((data) => (data as { cycleId: string }).cycleId))
    .toEqual(['cy_1', 'cy_2']);
  expectValid(appended);
});

it('continues the cycle sequence from the start option', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });

  loop.start(SCHEDULE, { tickSeq: 7, lastTickAt: 0 });
  loop.onBar(BAR);
  await clock.emit({ cause: 'manual' });
  expect(appended.find((event) => event.type === 'cycle/start')?.data).toMatchObject({
    cycleId: 'cy_8', stimulus: { kind: 'clock', cause: 'manual', tickSeq: 8 },
  });
  expectValid(appended);
});

it('records coalescing as causes and still opens one cycle', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });
  loop.start(SCHEDULE);

  await clock.emitCoalesced({ at: 1_000, scheduledAt: 1_000, cause: 'bar', pendingCount: 2 });
  expect(dataOf(appended, 'scheduler/coalesced')).toEqual([
    { pendingCount: 2, causes: ['push'], at: 1_000 },
  ]);

  loop.onBar(BAR);
  await clock.emit({ at: 1_200, scheduledAt: 1_000, cause: 'schedule' });
  expect(dataOf(appended, 'cycle/start')).toHaveLength(1);
  expect(dataOf(appended, 'scheduler/tick')).toEqual([
    { at: 1_200, scheduledAt: 1_000, cause: 'schedule', evaluated: 1, fired: 0 },
  ]);
  expectValid(appended);
});

it('counts evaluated bars and observations in scheduler/tick', async () => {
  const calls: unknown[] = [];
  const { compose, appended } = loopCompose();
  const clock = fakeClock();
  const series = { venue: 'binance', instrument: 'BTCUSDT', timeframe: '1m' } as const;
  const loop = createExecutorLoop({
    compose, clock, now: () => 1_000,
    series: () => [series],
    observation: {
      observe: async (entries) => {
        calls.push([...entries]);
        return [{ ...series, at: 999, last: 68_000 }];
      },
    },
  });

  loop.start(SCHEDULE);
  loop.onBar({ venue: 'binance', instrument: 'BTCUSDT', timeframe: '1m', time: 60_000, open: 100, high: 103, low: 99, close: 102 });
  loop.onBar({ venue: 'binance', instrument: 'ETHUSDT', timeframe: '1m', time: 60_000, open: 3_000, high: 3_010, low: 2_990, close: 3_005 });
  await clock.emit({ at: 60_000, scheduledAt: 60_000, cause: 'schedule', barCount: 2 });

  expect(calls).toEqual([[series]]);
  expect(dataOf(appended, 'scheduler/tick')).toEqual([
    { at: 60_000, scheduledAt: 60_000, cause: 'schedule', evaluated: 3, fired: 0 },
  ]);
  expect(dataOf(appended, 'cycle/end')).toEqual([
    { cycleId: 'cy_1', reason: 'heartbeat', counts: { steps: 1, evaluated: 3, fired: 0 } },
  ]);
  // 日志的 market/observation 是 watch 作用域，行情序列不落日志。
  expect(appended.some((event) => event.type === 'market/observation')).toBe(false);
  expectValid(appended);
});

it('contains a market port failure without opening a cycle', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock();
  const series = { venue: 'binance', instrument: 'BTCUSDT', timeframe: '1m' } as const;
  const loop = createExecutorLoop({
    compose, clock, now: () => 1_000,
    series: () => [series],
    observation: { observe: async () => { throw new Error('feed down'); } },
  });

  loop.start(SCHEDULE);
  await clock.emit({ at: 1_000, scheduledAt: 1_000, cause: 'schedule' });

  expect(dataOf(appended, 'error/raised')).toEqual([
    { code: 'market-observe-error', scope: 'market', retryable: true, message: 'feed down' },
  ]);
  // 求值失败但 evaluated / claimable 都是 0：按空 tick 处理，不补 cycle。
  expect(dataOf(appended, 'cycle/end')).toEqual([]);
  expect(dataOf(appended, 'scheduler/tick')).toEqual([
    { at: 1_000, scheduledAt: 1_000, cause: 'schedule', evaluated: 0, fired: 0 },
  ]);
  expectValid(appended);
});

it('stops once, waits for the clock, records the last tick, and refuses to restart', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });

  expect(loop.status).toBe('idle');
  loop.start(SCHEDULE);
  expect(loop.status).toBe('running');
  await clock.emit({ at: 1_000, scheduledAt: 1_000, cause: 'schedule' });

  const first = loop.stop('user');
  const second = loop.stop('user');
  expect(second).toBe(first);
  await first;

  expect(loop.status).toBe('stopped');
  expect(clock.stopCalls).toBe(1);
  expect(typesOf(appended).at(-1)).toBe('scheduler/stopped');
  expect(lastData(appended)).toEqual({ reason: 'user', lastTickAt: 1_000 });
  expect(() => loop.start(SCHEDULE)).toThrow(LoopError);
  expect(() => loop.start(SCHEDULE)).toThrow('stopped');
  expectValid(appended);
});

it('stops an idle loop without a scheduler event', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });

  await loop.stop();
  expect(loop.status).toBe('stopped');
  expect(appended).toEqual([]);
  expect(clock.stopCalls).toBe(1);
});

it('opens no cycle for a tick delivered after stop', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });
  loop.start(SCHEDULE);
  await loop.stop();
  const before = appended.length;

  await clock.emit({ cause: 'schedule' });
  expect(appended).toHaveLength(before);
  expect(lastData(appended)).toEqual({ reason: 'stopped', lastTickAt: 0 });
});

it('wakes the clock with a manual request while running and refuses otherwise', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });

  expect(loop.wake()).toBe(false);
  loop.start(SCHEDULE);
  expect(loop.wake()).toBe(true);
  expect(clock.requests).toEqual(['manual']);
  expect(loop.inbox()).toEqual([]);

  await clock.emit({ cause: 'manual' });
  expect(dataOf(appended, 'scheduler/tick')).toEqual([
    { at: 0, scheduledAt: 0, cause: 'manual', evaluated: 0, fired: 0 },
  ]);

  await loop.stop();
  expect(loop.wake()).toBe(false);
  expectValid(appended);
});

it('claims an executor next-turn item at cycle start and pumps it before pending items', async () => {
  const { compose, appended, executors } = loopCompose();
  const e1 = executors[EXEC1]!;
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });
  loop.start(SCHEDULE);
  await clock.emit({ cause: 'schedule' });

  await compose.submit(call('order.place', E1, { actionId: 'n', admission: 'next-turn' }));
  await compose.submit(call('order.place', E1, { actionId: 'i', admission: 'immediate' }));
  await compose.submit(call('order.place', E1, { actionId: 's', admission: 'next-step' }));
  await clock.emit({ cause: 'schedule' });

  expect(e1.calls.map((entry) => entry.actionId)).toEqual(['n', 'i', 's']);
  expect(dataOf(appended, 'scheduler/tick').at(-1)).toEqual({
    at: 0, scheduledAt: 0, cause: 'schedule', evaluated: 0, fired: 3,
  });
  expect(dataOf(appended, 'cycle/end').at(-1)).toEqual({
    cycleId: 'cy_2', reason: 'completed', counts: { steps: 4, evaluated: 0, fired: 3 },
  });
  expectValid(appended);
});

it('runs the compose own action first, then executors in header order', async () => {
  const ran: string[] = [];
  const { compose, appended, executors } = loopCompose({
    ownActions: [{
      descriptor: { name: 'compose.pause', owner: 'compose', inputSchema: {}, riskClass: 'write' },
      execute: () => { ran.push('pause'); return { status: 'accepted' as const }; },
    }],
    executors: [{ executorId: EXEC1, accountId: 'a1' }, { executorId: EXEC2, accountId: 'a2' }],
  });
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });
  loop.start(SCHEDULE);

  await compose.submit(call('order.place', E1, { actionId: 'a' }));
  await compose.submit(call('order.place', E2, { actionId: 'b' }));
  await compose.submit(call('compose.pause', { kind: 'compose' }, { actionId: 'p' }));
  await clock.emit({ cause: 'schedule' });

  expect(ran).toEqual(['pause']);
  expect(executors[EXEC1]!.calls.map((entry) => entry.actionId)).toEqual(['a']);
  expect(executors[EXEC2]!.calls.map((entry) => entry.actionId)).toEqual(['b']);
  expect(dataOf(appended, 'scheduler/tick').at(-1)).toMatchObject({ fired: 3 });
  expect(dataOf(appended, 'cycle/end').at(-1)).toMatchObject({ counts: { fired: 3 } });
  expectValid(appended);
});

it('defers a next-turn item submitted during a cycle to the following cycle', async () => {
  const { compose, executors } = loopCompose({
    executors: [{ executorId: EXEC1, accountId: 'a1' }, { executorId: EXEC2, accountId: 'a2' }],
  });
  const e1 = executors[EXEC1]!;
  const e2 = executors[EXEC2]!;
  const gate = deferred<ExecutorReceipt>();
  e1.respond = async () => gate.promise;

  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });
  loop.start(SCHEDULE);
  await compose.submit(call('order.place', E1, { actionId: 'a', admission: 'immediate' }));

  const ticking = clock.emit({ cause: 'schedule' });
  await flush();
  await compose.submit(call('order.place', E2, { actionId: 'later', admission: 'next-turn' }));
  gate.resolve({ requestId: 'r', status: 'accepted' });
  await ticking;
  expect(e2.calls).toEqual([]);

  await clock.emit({ cause: 'schedule' });
  expect(e2.calls.map((entry) => entry.actionId)).toEqual(['later']);
});

it('treats a business rejection as a normal result, not an error', async () => {
  const { compose, appended, executors } = loopCompose();
  executors[EXEC1]!.respond = async () => ({ requestId: 'r', status: 'rejected', data: { reason: 'venue-limit' } });
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });
  loop.start(SCHEDULE);
  await compose.submit(call('order.place', E1, { actionId: 'a', admission: 'immediate' }));
  await clock.emit({ cause: 'schedule' });

  expect(dataOf(appended, 'action/result')).toEqual([
    { actionId: 'a', status: 'rejected', data: { reason: 'venue-limit' } },
  ]);
  expect(dataOf(appended, 'error/raised')).toEqual([]);
  expect(dataOf(appended, 'cycle/end').at(-1)).toMatchObject({ reason: 'completed' });
  expectValid(appended);
});

it('contains an executor failure and closes the cycle as error', async () => {
  const { compose, appended, executors } = loopCompose();
  executors[EXEC1]!.respond = async () => { throw Object.assign(new Error('venue down'), { retryable: true }); };
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });
  loop.start(SCHEDULE);
  await compose.submit(call('order.place', E1, { actionId: 'a', admission: 'immediate' }));
  await expect(clock.emit({ cause: 'schedule' })).resolves.toBeUndefined();

  expect(dataOf(appended, 'error/raised')).toEqual([
    { code: 'executor-error', scope: 'executor', retryable: true, message: 'venue down' },
  ]);
  expect(dataOf(appended, 'action/result')).toEqual([
    { actionId: 'a', status: 'rejected', data: { message: 'venue down' } },
  ]);
  expect(dataOf(appended, 'cycle/end').at(-1)).toMatchObject({ reason: 'error' });
  expectValid(appended);
});

it('triggers one reconcile when an executor receipt is unknown', async () => {
  const { compose, executors } = loopCompose();
  executors[EXEC1]!.respond = async () => ({ requestId: 'r', status: 'unknown' });
  let reconciled = 0;
  const clock = fakeClock();
  const loop = createExecutorLoop({
    compose, clock, now: () => 1_000, onUnknown: () => { reconciled += 1; },
  });
  loop.start(SCHEDULE);
  await compose.submit(call('order.place', E1, { actionId: 'u' }));
  await clock.emit({ cause: 'schedule' });
  expect(reconciled).toBe(1);
});

it('denies before any venue call and ends the cycle denied', async () => {
  const { compose, appended, executors } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({
    compose, clock, risk: async () => ({ verdict: 'deny', reason: 'limit' }), now: () => 1_000,
  });
  loop.start(SCHEDULE);
  await compose.submit(call('order.place', E1, { actionId: 'a', admission: 'immediate' }));
  await clock.emit({ cause: 'schedule' });

  expect(executors[EXEC1]!.calls).toEqual([]);
  expect(appended.some((event) => event.type === 'venue/call')).toBe(false);
  expect(dataOf(appended, 'risk/assess')).toEqual([
    { verdict: 'deny', scope: 'action', policyVersion: 1, actionId: 'a', reason: 'limit' },
  ]);
  expect(dataOf(appended, 'action/result')).toEqual([
    { actionId: 'a', status: 'rejected', data: { code: 'authorize-denied', reason: 'limit' } },
  ]);
  expect(dataOf(appended, 'cycle/end').at(-1)).toMatchObject({ reason: 'denied' });
  expectValid(appended);
});

it('keeps the item claimed while approval is pending, then dispatches once', async () => {
  const { compose, appended, executors } = loopCompose();
  const e1 = executors[EXEC1]!;
  let release!: (stamp: ApprovalStamp) => void;
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const approval = (_request: unknown, _item: unknown, signal: AbortSignal) => new Promise<ApprovalStamp>((resolve) => {
    release = resolve;
    signal.addEventListener('abort', () => resolve({ ...REJECTED, outcome: 'timeout', decisionSource: 'timeout' }));
    markStarted();
  });

  const clock = fakeClock();
  const loop = createExecutorLoop({
    compose, clock, risk: async () => ({ verdict: 'ask', request: REQUEST }), approval, now: () => 1_000,
  });
  loop.start(SCHEDULE);
  await compose.submit(call('order.place', E1, { actionId: 'a', admission: 'immediate' }));
  const ticking = clock.emit({ at: 1_000, scheduledAt: 1_000, cause: 'schedule' });
  await started;

  expect(dataOf(appended, 'risk/assess')).toEqual([
    { verdict: 'ask', scope: 'action', policyVersion: 1, actionId: 'a' },
  ]);
  expect(dataOf(appended, 'approval/request')).toEqual([
    { approvalId: 'a@cy_1', actionId: 'a', policyId: 'human-approval', dueAt: 1_000 },
  ]);
  expect(dataOf(appended, 'approval/decided')).toEqual([]);
  expect(dataOf(appended, 'action/result')).toEqual([]);
  expect(e1.calls).toEqual([]);
  // 审批不占 cycle：请求发出后 cycle 立刻以 blocked 收口。
  await ticking;
  expect(compose.inbox().find((entry) => entry.actionId === 'a')?.status).toBe('pending');
  expect(dataOf(appended, 'cycle/end')).toEqual([
    { cycleId: 'cy_1', reason: 'blocked', counts: { steps: 2, evaluated: 0, fired: 1 } },
  ]);

  // 再 tick 一次：同一张单已经有一条在等裁决，不能再挂第二张审批卡。
  await clock.emit({ at: 1_001, scheduledAt: 1_001, cause: 'schedule' });
  await flush();
  expect(dataOf(appended, 'approval/request')).toHaveLength(1);

  release(APPROVED);
  await flush();
  expect(dataOf(appended, 'approval/decided')).toEqual([
    { approvalId: 'a@cy_1', outcome: 'approved', by: 'human', policyVersion: 1 },
  ]);
  // 裁决只唤醒；实际的执行发生在下一次 tick。
  await clock.emit({ at: 2_000, scheduledAt: 2_000, cause: 'manual' });
  expect(e1.calls.map((entry) => entry.actionId)).toEqual(['a']);
  expect(dataOf(appended, 'action/result')).toEqual([{ actionId: 'a', status: 'accepted' }]);
  expect(dataOf(appended, 'cycle/end').at(-1)).toMatchObject({ reason: 'completed' });
  expectValid(appended);
});

it('records a rejected approval and does not write the venue', async () => {
  const { compose, appended, executors } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({
    compose, clock,
    risk: async () => ({ verdict: 'ask', request: REQUEST }),
    approval: async () => REJECTED,
    now: () => 1_000,
  });
  loop.start(SCHEDULE);
  await compose.submit(call('order.place', E1, { actionId: 'a', admission: 'immediate' }));
  await clock.emit({ cause: 'schedule' });
  await flush();
  expect(executors[EXEC1]!.calls).toEqual([]);
  expect(dataOf(appended, 'approval/decided')).toEqual([
    { approvalId: 'a@cy_1', outcome: 'rejected', by: 'human', policyVersion: 1 },
  ]);
  // 驳回的裁决在下一 tick 被消费；action 不会发给 venue。
  await clock.emit({ cause: 'manual' });
  expect(executors[EXEC1]!.calls).toEqual([]);
  expect(dataOf(appended, 'action/result')).toEqual([{
    actionId: 'a', status: 'rejected', data: { code: 'authorize-denied', reason: 'approval-rejected' },
  }]);
  expect(dataOf(appended, 'cycle/end').at(-1)).toMatchObject({ reason: 'denied' });
  expectValid(appended);
});

it('fails closed when an ask has no approval gate', async () => {
  const { compose, appended, executors } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({
    compose, clock, risk: async () => ({ verdict: 'ask', request: REQUEST }), now: () => 1_000,
  });
  loop.start(SCHEDULE);
  await compose.submit(call('order.place', E1, { actionId: 'a', admission: 'immediate' }));
  await clock.emit({ cause: 'schedule' });

  expect(executors[EXEC1]!.calls).toEqual([]);
  expect(dataOf(appended, 'approval/decided')).toEqual([
    { approvalId: 'a@cy_1', outcome: 'rejected', by: 'timeout', policyVersion: 1 },
  ]);
  expect(dataOf(appended, 'action/result')).toEqual([{
    actionId: 'a', status: 'rejected', data: { code: 'authorize-denied', reason: 'approval-timeout' },
  }]);
  expectValid(appended);
});

it('ends the cycle as blocked when an approval is left pending', async () => {
  const { compose, appended, executors } = loopCompose();
  let decision: AuthorizeDecision = { outcome: 'ask', request: REQUEST };
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, authorize: async () => decision, now: () => 1_000 });
  loop.start(SCHEDULE);
  await compose.submit(call('order.place', E1, { actionId: 'a', admission: 'immediate' }));

  await clock.emit({ cause: 'schedule' });
  expect(executors[EXEC1]!.calls).toEqual([]);
  expect(compose.inbox().map((entry) => [entry.actionId, entry.status])).toEqual([['a', 'claimed']]);
  expect(dataOf(appended, 'cycle/end')).toEqual([
    { cycleId: 'cy_1', reason: 'blocked', counts: { steps: 2, evaluated: 0, fired: 1 } },
  ]);

  decision = { outcome: 'allow' };
  await clock.emit({ cause: 'schedule' });
  expect(executors[EXEC1]!.calls.map((entry) => entry.actionId)).toEqual(['a']);
  expect(dataOf(appended, 'cycle/end').at(-1)).toMatchObject({ cycleId: 'cy_2', reason: 'completed' });
  expectValid(appended);
});

it('withdraws a pending approval on stop instead of deciding it', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock();
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const approval = (_request: unknown, _item: unknown, signal: AbortSignal) => new Promise<ApprovalStamp>((resolve) => {
    signal.addEventListener('abort', () => resolve({ ...REJECTED, outcome: 'timeout', decisionSource: 'timeout' }));
    markStarted();
  });
  const loop = createExecutorLoop({
    compose, clock, risk: async () => ({ verdict: 'ask', request: REQUEST }), approval, now: () => 1_000,
  });
  loop.start(SCHEDULE);
  await compose.submit(call('order.place', E1, { actionId: 'a', admission: 'immediate' }));
  const ticking = clock.emit({ at: 1_000, scheduledAt: 1_000, cause: 'schedule' });
  await started;

  await ticking;
  const stopping = loop.stop('session-stopped');
  await stopping;

  expect(dataOf(appended, 'approval/withdrawn')).toEqual([
    { approvalId: 'a@cy_1', by: 'policy', reason: 'stopped' },
  ]);
  expect(dataOf(appended, 'approval/decided')).toEqual([]);
  // cycle 在 request 之后已经 blocked 收口；stop 只负责撤回，不再产生 action/result。
  expect(dataOf(appended, 'action/result')).toEqual([]);
  expect(dataOf(appended, 'cycle/end')).toEqual([
    { cycleId: 'cy_1', reason: 'blocked', counts: { steps: 2, evaluated: 0, fired: 1 } },
  ]);
  const types = typesOf(appended);
  expect(types.at(-1)).toBe('scheduler/stopped');
  expect(types.indexOf('approval/withdrawn')).toBeLessThan(types.indexOf('scheduler/stopped'));
  expectValid(appended);
});

it('withdraws without calling the approval gate when stop lands during evaluation', async () => {
  const { compose, appended, executors } = loopCompose();
  const e1 = executors[EXEC1]!;
  let releaseObserve!: () => void;
  let markObserveStarted!: () => void;
  const observeStarted = new Promise<void>((resolve) => { markObserveStarted = resolve; });
  const observeGate = new Promise<void>((resolve) => { releaseObserve = resolve; });
  const series = { venue: 'binance', instrument: 'BTCUSDT', timeframe: '1m' } as const;
  let gateCalls = 0;
  const clock = fakeClock();
  const loop = createExecutorLoop({
    compose, clock, now: () => 1_000,
    series: () => [series],
    observation: {
      observe: async () => {
        markObserveStarted();
        await observeGate;
        return [{ ...series, at: 999, last: 68_000 }];
      },
    },
    risk: async () => ({ verdict: 'ask', request: REQUEST }),
    approval: async () => { gateCalls += 1; return APPROVED; },
  });
  loop.start(SCHEDULE);
  await compose.submit(call('order.place', E1, { actionId: 'a', admission: 'immediate' }));

  const ticking = clock.emit({ at: 1_000, scheduledAt: 1_000, cause: 'schedule' });
  await observeStarted;
  const stopping = loop.stop('session-stopped');
  releaseObserve();
  await ticking;
  await stopping;

  expect(gateCalls).toBe(0);
  expect(e1.calls).toEqual([]);
  expect(dataOf(appended, 'approval/request')).toEqual([
    { approvalId: 'a@cy_1', actionId: 'a', policyId: 'human-approval', dueAt: 1_000 },
  ]);
  expect(dataOf(appended, 'approval/withdrawn')).toEqual([
    { approvalId: 'a@cy_1', by: 'policy', reason: 'stopped' },
  ]);
  expect(dataOf(appended, 'approval/decided')).toEqual([]);
  expect(dataOf(appended, 'cycle/end')).toEqual([
    { cycleId: 'cy_1', reason: 'interrupted', counts: { steps: 2, evaluated: 1, fired: 1 } },
  ]);
  const types = typesOf(appended);
  expect(types.at(-1)).toBe('scheduler/stopped');
  expect(types.indexOf('approval/withdrawn')).toBeLessThan(types.indexOf('cycle/end'));
  expectValid(appended);
});

it('waits for the active cycle and closes it as interrupted before scheduler/stopped', async () => {
  const { compose, appended, executors } = loopCompose();
  const e1 = executors[EXEC1]!;
  const receipt = deferred<ExecutorReceipt>();
  e1.respond = async () => receipt.promise;
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });
  loop.start(SCHEDULE);
  await compose.submit(call('order.place', E1, { actionId: 'a', admission: 'immediate' }));

  const ticking = clock.emit({ at: 1_000, scheduledAt: 1_000, cause: 'schedule' });
  await flush();
  expect(e1.calls.map((entry) => entry.actionId)).toEqual(['a']);

  const stopping = loop.stop('session-stopped');
  expect(loop.status).toBe('running');
  await flush();
  expect(appended.some((event) => event.type === 'scheduler/stopped')).toBe(false);

  receipt.resolve({ requestId: 'r', status: 'accepted' });
  await ticking;
  await stopping;

  expect(loop.status).toBe('stopped');
  const types = typesOf(appended);
  // tick 在开 cycle 之前就写了；stop 之后只有 cycle 的收尾与 scheduler/stopped。
  expect(types.at(-1)).toBe('scheduler/stopped');
  expect(types.at(-2)).toBe('cycle/end');
  expect(types.at(-3)).toBe('action/result');
  expect(dataOf(appended, 'scheduler/stopped')).toEqual([{ reason: 'session-stopped', lastTickAt: 1_000 }]);
  expect(dataOf(appended, 'cycle/end')).toEqual([
    { cycleId: 'cy_1', reason: 'interrupted', counts: { steps: 2, evaluated: 0, fired: 1 } },
  ]);
  expectValid(appended);
});

it('does not write risk/assess without a gate', async () => {
  const { compose, appended, executors } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });
  loop.start(SCHEDULE);
  await compose.submit(call('order.place', E1, { actionId: 'a', admission: 'immediate' }));
  await clock.emit({ cause: 'schedule' });

  expect(dataOf(appended, 'risk/assess')).toEqual([]);
  expect(executors[EXEC1]!.calls.map((entry) => entry.actionId)).toEqual(['a']);
  expectValid(appended);
});

it('never writes a removed event group', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({
    compose, clock, risk: async () => ({ verdict: 'deny', reason: 'limit' }), now: () => 1_000,
  });
  loop.start(SCHEDULE);
  await compose.submit(call('order.place', E1, { actionId: 'a', admission: 'immediate' }));
  await clock.emit({ cause: 'schedule' });
  await loop.stop();

  const types = typesOf(appended);
  expect(types.filter((type) => /^(clock|turn|step)\//.test(type))).toEqual([]);
  expect(types).not.toContain('error/error');
  expect(types.every((type) => type.startsWith('scheduler/') || type.startsWith('cycle/')
    || type.startsWith('risk/') || type.startsWith('approval/') || type.startsWith('error/')
    || type.startsWith('action/') || type.startsWith('venue/'))).toBe(true);
  expectValid(appended);
});

it('sanitizes long error text so error/raised still passes the 格式 guard', async () => {
  const { compose, appended, executors } = loopCompose();
  executors[EXEC1]!.respond = async () => { throw new Error(`venue down\n${'x'.repeat(400)}`); };
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });
  loop.start(SCHEDULE);
  await compose.submit(call('order.place', E1, { actionId: 'a', admission: 'immediate' }));
  await clock.emit({ cause: 'schedule' });

  const raised = dataOf(appended, 'error/raised')[0] as { code: string; scope: string; message: string };
  expect(raised.code.length).toBeLessThanOrEqual(200);
  expect(raised.message.length).toBeLessThanOrEqual(200);
  expect(raised.message.startsWith('venue down ')).toBe(true);
  expect(/[\u0000-\u001f\u007f]/.test(raised.message)).toBe(false);
  expectValid(appended);
});

it('maps a restart tick to the restore cause', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 600_000 });
  loop.start(SCHEDULE, { lastTickAt: 0, tickSeq: 5 });
  expect(clock.starts).toEqual([{ schedule: SCHEDULE, options: { catchUp: undefined, lastTickAt: 0 } }]);

  loop.onBar(BAR);
  await clock.emit({ at: 600_000, scheduledAt: 60_000, cause: 'restart' });
  expect(dataOf(appended, 'scheduler/tick')).toEqual([
    { at: 600_000, scheduledAt: 60_000, cause: 'restore', evaluated: 1, fired: 0 },
  ]);
  expect(dataOf(appended, 'cycle/start')[0]).toMatchObject({
    cycleId: 'cy_6', stimulus: { cause: 'restore', tickSeq: 6 },
  });
  expectValid(appended);
});

it('exports the loop surface', () => {
  expect(loopModule.createExecutorLoop).toBeTypeOf('function');
  expect(loopModule.LoopError).toBeTypeOf('function');
});

it('writes scheduler/stalled before a tick later than two periods', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, stallAfterMs: 120_000, now: () => 300_000 });
  loop.start(SCHEDULE);
  await clock.emit({ at: 300_000, scheduledAt: 0, cause: 'schedule' });
  expect(dataOf(appended, 'scheduler/stalled')).toEqual([{ lateMs: 300_000, blockedBy: 'tick' }]);
  const types = typesOf(appended);
  expect(types.indexOf('scheduler/stalled')).toBeLessThan(types.indexOf('scheduler/tick'));
  expectValid(appended);
});

it('行情推送本身不开 cycle，但有可执行项时照常开', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock();
  const loop = createExecutorLoop({ compose, clock, now: () => 1_000 });
  loop.start(SCHEDULE);

  // 只有 bar：scheduler/tick 照写，cycle 不开。
  loop.onBar(BAR);
  await clock.emit({ at: 1_000, scheduledAt: 1_000, cause: 'bar' });
  expect(dataOf(appended, 'cycle/start')).toEqual([]);

  // 有 claimable 的 action：bar tick 开 cycle，并把它跑掉。
  await compose.submit(call('order.place', E1, { actionId: 'a', admission: 'immediate' }));
  loop.onBar(BAR);
  await clock.emit({ at: 2_000, scheduledAt: 2_000, cause: 'bar' });
  expect(dataOf(appended, 'cycle/start')).toHaveLength(1);
  expect(dataOf(appended, 'action/result')).toEqual([
    expect.objectContaining({ actionId: 'a' }),
  ]);
  expectValid(appended);
});

it('evaluates triggers after scheduler/tick without opening a cycle for a trigger alone', async () => {
  const { compose, appended } = loopCompose();
  const clock = fakeClock();
  const calls: Array<{ bars: number[]; typesAtCall: string[] }> = [];
  const loop = createExecutorLoop({
    compose, clock, now: () => 1_000,
    evaluateTriggers: async ({ bars }) => {
      calls.push({ bars: bars.map((bar) => bar.last), typesAtCall: [...typesOf(appended)] });
    },
  });
  loop.start(SCHEDULE);
  loop.onBar(BAR);
  await clock.emit({ at: 1_000, scheduledAt: 1_000, cause: 'bar' });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.bars).toEqual([102]);
  expect(calls[0]!.typesAtCall.at(-1)).toBe('scheduler/tick');
  // 只有触发器、没有可执行项：不开 cycle，chat 不会多一个空轮次。
  expect(dataOf(appended, 'cycle/start')).toEqual([]);
  expectValid(appended);
});
