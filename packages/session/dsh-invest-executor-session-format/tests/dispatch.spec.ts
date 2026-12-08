import { expect, test } from 'vitest';
import { SessionFormatError } from '../src/errors.ts';
import { assertExecutorEvent } from '../src/dispatch.ts';
import type { ExecutorEvent } from '../src/envelope.ts';
import {
  EXECUTOR_EVENT_GROUPS,
  EXECUTOR_EVENT_TYPES,
  type ExecutorEventGroup,
} from '../src/events.ts';

const event = (type: string, data: unknown, patch: Record<string, unknown> = {}): Record<string, unknown> => ({
  v: 2,
  seq: 1,
  at: 1,
  type,
  data,
  ...patch,
});

const caught = (run: () => void): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
};

const codeOf = (value: unknown): unknown => (caught(() => {
  assertExecutorEvent(value);
}) as { code?: unknown } | undefined)?.code;

const fails = (value: unknown, code: string, detail?: string): void => {
  const error = caught(() => { assertExecutorEvent(value); });
  expect(error).toBeInstanceOf(SessionFormatError);
  expect((error as SessionFormatError).code).toBe(code);
  if (detail !== undefined) expect((error as Error).message).toContain(detail);
};

/** 每组一条最小合法 payload 与一条非法 payload；组集合必须覆盖整个目录。 */
const SAMPLES: ReadonlyArray<{
  group: ExecutorEventGroup;
  type: string;
  data: unknown;
  bad: unknown;
}> = [
  { group: 'session', type: 'session/created', data: { by: 'human:lxy' }, bad: {} },
  { group: 'link', type: 'link/agent-opened', data: { agentSessionId: 'a1' }, bad: {} },
  { group: 'scheduler', type: 'scheduler/stalled', data: { lateMs: 5 }, bad: {} },
  { group: 'trigger', type: 'trigger/armed', data: { triggerId: 't1' }, bad: {} },
  { group: 'cycle', type: 'cycle/start', data: { cycleId: 'c1', stimulus: {} }, bad: { cycleId: 'c1' } },
  { group: 'market', type: 'market/watch-opened', data: { watchId: 'w1', mode: 'bars' }, bad: { watchId: 'w1' } },
  { group: 'inject', type: 'inject/sent', data: {}, bad: { injectionId: 7 } },
  {
    group: 'agent',
    type: 'agent/turn',
    data: { agentSessionId: 'a1', decision: 'act', seqFrom: 0, seqTo: 3 },
    bad: { agentSessionId: 'a1', decision: 'pause', seqFrom: 0, seqTo: 3 },
  },
  {
    group: 'action',
    type: 'action/call',
    data: { actionId: 'act', name: 'order.place', actor: 'human', args: {} },
    bad: { actionId: 'act', name: 'order.place', actor: 'agent', args: {} },
  },
  {
    group: 'policy',
    type: 'policy/set',
    data: { policyId: 'p1', version: 1, value: {}, by: 'human:lxy' },
    bad: { policyId: 'p1', version: 0, value: {}, by: 'human:lxy' },
  },
  {
    group: 'risk',
    type: 'risk/assess',
    data: { verdict: 'allow', scope: 'session', policyVersion: 1 },
    bad: { verdict: 'maybe', scope: 'session', policyVersion: 1 },
  },
  {
    group: 'approval',
    type: 'approval/request',
    data: { approvalId: 'ap', actionId: 'act', policyId: 'p1', dueAt: 10 },
    bad: { actionId: 'act', policyId: 'p1', dueAt: 10 },
  },
  { group: 'venue', type: 'venue/call', data: { executorId: 'e1', method: 'placeOrder' }, bad: { method: 'placeOrder' } },
  { group: 'order', type: 'order/ack', data: { clientOrderId: 'c1', status: 'ack' }, bad: { clientOrderId: 'c1', status: 'filled' } },
  {
    group: 'fill',
    type: 'fill/fill',
    data: { fillId: 'f1', orderId: 'o1', qty: 1, price: 2, source: 'session' },
    bad: { fillId: 'f1', orderId: 'o1', qty: 0, price: 2, source: 'session' },
  },
  {
    group: 'book',
    type: 'book/snapshot',
    data: { executorId: 'e1', accountId: 'acc', source: 'venue' },
    bad: { executorId: 'e1', accountId: 'acc', source: 'local' },
  },
  { group: 'reconcile', type: 'reconcile/started', data: { reconcileId: 'r1' }, bad: {} },
  {
    group: 'error',
    type: 'error/raised',
    data: { code: 'venue-down', scope: 'link', retryable: false, message: 'ws closed' },
    bad: { code: 'venue-down', scope: 'link', retryable: 'no', message: 'ws closed' },
  },
  {
    group: 'checkpoint',
    type: 'checkpoint/created',
    data: { coversThroughSeq: 3, projectionDigest: 'sha256:1' },
    bad: { projectionDigest: 'sha256:1' },
  },
  { group: 'log', type: 'log/repaired', data: { truncatedToSeq: 2 }, bad: {} },
  { group: 'title', type: 'title/title', data: { title: '执行会话' }, bad: {} },
  { group: 'strategy', type: 'strategy/revision', data: { revision: 1, digest: 'd1' }, bad: {} },
  {
    group: 'script', type: 'script/written',
    data: {
      scriptId: 'scr_1', revision: 1, body: 'plot(close)', timeframe: '1m', plot: 'signal',
      digest: 'd1', chars: 11, origin: 'agent',
    },
    bad: { scriptId: 'scr_1', revision: 1, timeframe: '1m', plot: 'signal', digest: 'd1', chars: 11, origin: 'agent' },
  },
  {
    group: 'account', type: 'account/config',
    data: { executorId: 'e1', accountId: 'acc', marginMode: 'isolated', positionMode: 'hedge' },
    bad: { executorId: 'e1', accountId: 'acc', marginMode: 'bad' },
  },
];

test('dispatches every group to its own payload guard', () => {
  for (const sample of SAMPLES) {
    expect(() => { assertExecutorEvent(event(sample.type, sample.data)); }, sample.type).not.toThrow();
    fails(event(sample.type, sample.bad), 'invalid-event', sample.group);
  }
  expect(SAMPLES.map((sample) => sample.group).sort()).toEqual([...EXECUTOR_EVENT_GROUPS].sort());
});

test('every catalog type reaches a payload guard instead of being unknown', () => {
  for (const type of EXECUTOR_EVENT_TYPES) {
    // 空 payload 多半非法（`inject/sent` 这类全可选的除外），但失败不能是 unknown-event。
    expect([undefined, 'invalid-event'], type).toContain(codeOf(event(type, {})));
  }
});

test('rejects older and malformed envelopes before dispatching', () => {
  fails(event('session/created', { by: 'human:lxy' }, { v: 1 }), 'invalid-envelope');
  fails({ seq: 1, time: 1, type: 'session/created', data: { by: 'human:lxy' } }, 'invalid-envelope');
  fails({ v: 2, seq: 1, at: 1, type: 'session/created' }, 'invalid-envelope', 'data');
  fails(event('session/created', { by: 'human:lxy' }, { extra: 1 }), 'invalid-envelope');
  fails(event('session/created', { by: 'human:lxy' }, { seq: 0 }), 'invalid-envelope');
  fails(event('session/created', { by: 'human:lxy' }, { at: -1 }), 'invalid-envelope');
  fails(event('plugin:x', {}), 'invalid-envelope', 'plugin record');
});

test('plugin records pass after envelope validation', () => {
  expect(() => {
    assertExecutorEvent(event('plugin:custom', { by: 7 }, { ignorable: true }));
  }).not.toThrow();
});

test('unknown groups and types are unknown-event', () => {
  fails(event('session/paused', {}), 'unknown-event');
  fails(event('order/submitted', {}), 'unknown-event');
  fails(event('nope/gap', {}), 'unknown-event');
});

test('narrows the value to ExecutorEvent', () => {
  const value: unknown = event('title/title', { title: '执行会话' });
  assertExecutorEvent(value);
  const narrowed: ExecutorEvent = value;
  expect(narrowed.type).toBe('title/title');
});

test('dispatches every group to its own payload guard', () => {
  for (const sample of SAMPLES) {
    expect(() => { assertExecutorEvent(event(sample.type, sample.data)); }, sample.type).not.toThrow();
    fails(event(sample.type, sample.bad), 'invalid-event', sample.group);
  }
  expect(SAMPLES.map((sample) => sample.group).sort()).toEqual([...EXECUTOR_EVENT_GROUPS].sort());
});

test('every catalog type reaches a payload guard instead of being unknown', () => {
  for (const type of EXECUTOR_EVENT_TYPES) {
    // 空 payload 多半非法（`inject/sent` 这类全可选的除外），但失败不能是 unknown-event。
    expect([undefined, 'invalid-event'], type).toContain(codeOf(event(type, {})));
  }
});

test('rejects older and malformed envelopes before dispatching', () => {
  fails(event('session/created', { by: 'human:lxy' }, { v: 1 }), 'invalid-envelope');
  fails({ seq: 1, time: 1, type: 'session/created', data: { by: 'human:lxy' } }, 'invalid-envelope');
  fails({ v: 2, seq: 1, at: 1, type: 'session/created' }, 'invalid-envelope', 'data');
  fails(event('session/created', { by: 'human:lxy' }, { extra: 1 }), 'invalid-envelope');
  fails(event('session/created', { by: 'human:lxy' }, { seq: 0 }), 'invalid-envelope');
  fails(event('session/created', { by: 'human:lxy' }, { at: -1 }), 'invalid-envelope');
  fails(event('plugin:x', {}), 'invalid-envelope', 'plugin record');
});

test('plugin records pass after envelope validation', () => {
  expect(() => {
    assertExecutorEvent(event('plugin:custom', { by: 7 }, { ignorable: true }));
  }).not.toThrow();
});

test('unknown groups and types are unknown-event', () => {
  fails(event('session/paused', {}), 'unknown-event');
  fails(event('order/submitted', {}), 'unknown-event');
  fails(event('nope/gap', {}), 'unknown-event');
});

test('narrows the value to ExecutorEvent', () => {
  const value: unknown = event('title/title', { title: '执行会话' });
  assertExecutorEvent(value);
  const narrowed: ExecutorEvent = value;
  expect(narrowed.type).toBe('title/title');
});
