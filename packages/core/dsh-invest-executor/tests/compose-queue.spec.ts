// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { actionCallOf, createComposeExecutor, type OwnAction } from '../src/compose.ts';
import type { ExecutorReceipt, PendingExecutorEvent } from '../src/contract.ts';
import { account, call, expectValid, fakeExecutor, ownDesc } from './helpers/fixtures.ts';

const EXEC = 'paper:binance:linear-usdt';
const E1 = { kind: 'executor', executorId: EXEC, accountId: 'a1' } as const;
const APPROVAL = { outcome: 'approved', decidedBy: 'u', decidedAt: 2, decisionSource: 'human', policy: 'human-approval', deadline: 1000 } as const;

function build(execute: OwnAction['execute'] = async () => ({ status: 'accepted', data: { paused: true } })) {
  const appended: PendingExecutorEvent[] = [];
  const executor = fakeExecutor(EXEC, account('a1'));
  const compose = createComposeExecutor({
    ownActions: [{ descriptor: ownDesc('compose.pause'), execute }],
    executors: [executor],
    append: async (event) => { appended.push(event); },
    now: () => 100,
  });
  return { compose, appended, executor };
}

it('queues an executor call with a action/call and touches neither inbox of the other owner', async () => {
  const { compose, executor, appended } = build();
  await expect(compose.submit(call('order.place', E1, { actionId: 'a' }))).resolves.toEqual({ actionId: 'a', status: 'queued' });
  expect(executor.calls).toEqual([]);
  expect(executor.inbox().map((entry) => entry.actionId)).toEqual(['a']);
  expect(compose.inbox().map((entry) => [entry.actionId, entry.owner])).toEqual([['a', 'executor']]);
  expect(compose.claim('next-step')).toEqual([]);
  expect(appended.map((event) => event.type)).toEqual(['action/call']);
  expect(appended[0]).toMatchObject({ v: 2, type: 'action/call', data: { actionId: 'a', name: 'order.place', admission: 'next-step', target: E1 } });
  expectValid(appended);
  expect(actionCallOf(compose.inbox()[0]!)).toMatchObject({ actionId: 'a', name: 'order.place', target: E1 });
});

it('narrows the listing target before writing action/call', async () => {
  const { compose, appended } = build();
  /*
   * 动作清单给模型的 target 带 pluginId/kindLabel/mode；agent 原样回传时格式层会
   * 判它们未知键，整条提交以 invalid-event 落空。写入日志前收窄成最小形状。
   */
  const listing = { ...E1, pluginId: 'binance', kindLabel: 'perp', mode: 'paper' } as never;
  await expect(compose.submit(call('order.place', listing, { actionId: 'a' }))).resolves.toEqual({ actionId: 'a', status: 'queued' });
  expect(appended[0]).toMatchObject({ type: 'action/call', data: { target: E1 } });
  expectValid(appended);
});

it('queues a compose call in the compose inbox and claims only that one', async () => {
  const { compose, executor } = build();
  await compose.submit(call('order.place', E1, { actionId: 'a' }));
  await compose.submit(call('compose.pause', { kind: 'compose' }, { actionId: 'p' }));
  expect(compose.claim('next-step').map((entry) => [entry.actionId, entry.owner])).toEqual([['p', 'compose']]);
  expect(compose.inbox().map((entry) => [entry.actionId, entry.status])).toEqual([['p', 'claimed'], ['a', 'pending']]);
  expect(executor.calls).toEqual([]);
});

it('rejects a missing target, a foreign executor, an unknown action, a bad admission, and a duplicate id', async () => {
  const { compose, appended, executor } = build();
  await expect(compose.submit({ ...call('order.place', E1, { actionId: 'missing' }), target: undefined as never })).rejects.toMatchObject({ code: 'missing-target' });
  await expect(compose.submit(call('order.place', { kind: 'executor', executorId: 'missing', accountId: 'a1' }, { actionId: 'foreign' }))).rejects.toMatchObject({ code: 'foreign-target' });
  await expect(compose.submit(call('order.place', { kind: 'executor', executorId: EXEC, accountId: 'a2' }, { actionId: 'account' }))).rejects.toMatchObject({ code: 'foreign-target' });
  await expect(compose.submit(call('order.unknown', E1, { actionId: 'unknown' }))).rejects.toMatchObject({ code: 'unknown-action' });
  await expect(compose.submit(call('compose.unknown', { kind: 'compose' }, { actionId: 'own' }))).rejects.toMatchObject({ code: 'unknown-action' });
  await expect(compose.submit({ ...call('order.place', E1, { actionId: 'admission' }), admission: 'later' as never })).rejects.toMatchObject({ code: 'bad-admission' });
  await compose.submit(call('order.place', E1, { actionId: 'a' }));
  await expect(compose.submit(call('order.place', E1, { actionId: 'a' }))).rejects.toMatchObject({ code: 'duplicate' });

  // 没有 target 的调用无法归属，不写 action/rejected；其余五次各写一条最小载荷。
  const rejected = appended.filter((event) => event.type === 'action/rejected');
  expect(rejected.map((event) => event).map((event) => ({ v: event.v, ...event.data as object }))).toEqual([
    { v: 2, actionId: 'foreign', reason: 'foreign-target' },
    { v: 2, actionId: 'account', reason: 'foreign-target' },
    { v: 2, actionId: 'unknown', reason: 'unknown-action' },
    { v: 2, actionId: 'own', reason: 'unknown-action' },
    { v: 2, actionId: 'admission', reason: 'bad-admission' },
    { v: 2, actionId: 'a', reason: 'duplicate-action' },
  ]);
  expect(appended.filter((event) => event.type === 'action/call')).toHaveLength(1);
  expect(executor.inbox()).toHaveLength(1);
  expectValid(appended);
});

it('rejects an agent call without a non-empty agentSessionId and keeps the rejected payload minimal', async () => {
  const { compose, appended } = build();
  await expect(compose.submit(call('compose.pause', { kind: 'compose' }, { actionId: 'a1', actor: 'agent' })))
    .rejects.toMatchObject({ code: 'missing-agent-session' });
  await expect(compose.submit(call('compose.pause', { kind: 'compose' }, { actionId: 'a2', actor: 'agent', agentSessionId: '   ' })))
    .rejects.toMatchObject({ code: 'missing-agent-session' });
  expect(appended).toEqual([
    { v: 2, type: 'action/rejected', data: { actionId: 'a1', reason: 'missing-agent-session' } },
    { v: 2, type: 'action/rejected', data: { actionId: 'a2', reason: 'missing-agent-session' } },
  ]);
  expect(compose.inbox()).toEqual([]);
  expectValid(appended);

  await expect(compose.submit(call('compose.pause', { kind: 'compose' }, { actionId: 'a3', actor: 'agent', agentSessionId: 's1' })))
    .resolves.toEqual({ actionId: 'a3', status: 'queued' });
  expect(appended.at(-1)).toMatchObject({ v: 2, type: 'action/call', data: { actionId: 'a3', actor: 'agent', agentSessionId: 's1' } });
  expectValid(appended);
});

it('remembers a rejected actionId so a retry with the same id is a duplicate', async () => {
  const { compose, appended } = build();
  await expect(compose.submit(call('order.place', { kind: 'executor', executorId: 'missing', accountId: 'a1' }, { actionId: 'x' })))
    .rejects.toMatchObject({ code: 'foreign-target' });
  await expect(compose.submit(call('compose.pause', { kind: 'compose' }, { actionId: 'x' })))
    .rejects.toMatchObject({ code: 'duplicate' });
  expect(appended.filter((event) => event.type === 'action/call')).toEqual([]);
  expect(appended.filter((event) => event.type === 'action/rejected')).toHaveLength(2);
});

it('sanitizes rationale before writing action/call and drops a blank one', async () => {
  const { compose, appended } = build();
  const long = `${'x\n'.repeat(150)}tail`;
  await compose.submit(call('compose.pause', { kind: 'compose' }, { actionId: 'r1', rationale: long }));
  await compose.submit(call('compose.pause', { kind: 'compose' }, { actionId: 'r2', rationale: ' \n\t ' }));

  const calls = appended.filter((event) => event.type === 'action/call');
  const first = calls[0]!.data as { rationale?: string };
  expect(first.rationale).toBeDefined();
  expect(first.rationale!.length).toBeLessThanOrEqual(200);
  expect(first.rationale).not.toMatch(/[\u0000-\u001f\u007f]/);
  expect(calls[1]!.data).not.toHaveProperty('rationale');
  expect(compose.inbox().find((entry) => entry.actionId === 'r1')?.rationale).toBe(first.rationale);
  expectValid(appended);
});

it('carries requestId and envelope refs through action/call, reject and action/result', async () => {
  const { compose, appended } = build();
  const refs = { injection: 'inj_a1', cycle: 'cy_9f' };
  const pause = call('compose.pause', { kind: 'compose' }, { actionId: 'p', requestId: 'req_7f1', refs, rationale: 'short' });
  await compose.submit(pause);
  expect(appended[0]).toMatchObject({ v: 2, type: 'action/call', refs, data: { actionId: 'p', requestId: 'req_7f1', rationale: 'short' } });
  expectValid(appended);

  await expect(compose.submit(call('compose.unknown', { kind: 'compose' }, { actionId: 'bad', refs: { injection: 'inj_b' } })))
    .rejects.toMatchObject({ code: 'unknown-action' });
  expect(appended.at(-1)).toMatchObject({ v: 2, type: 'action/rejected', refs: { injection: 'inj_b' }, data: { actionId: 'bad', reason: 'unknown-action' } });
  expectValid(appended);

  compose.claim('next-step');
  await compose.runOwn(pause);
  expect(appended.at(-1)).toMatchObject({ v: 2, type: 'action/result', refs, data: { actionId: 'p', status: 'accepted' } });
  expectValid(appended);
});

it('claims inject items at the next-step boundary on both owners', async () => {
  const { compose, executor } = build();
  await compose.submit(call('compose.pause', { kind: 'compose' }, { actionId: 'c', admission: 'inject' }));
  await compose.submit(call('order.place', E1, { actionId: 'e', admission: 'inject' }));
  expect(compose.inbox().map((entry) => [entry.actionId, entry.status])).toEqual([['c', 'pending'], ['e', 'pending']]);
  expect(compose.claim('next-step').map((entry) => entry.actionId)).toEqual(['c']);
  expect(executor.claim('next-step').map((entry) => entry.actionId)).toEqual(['e']);
});

it('keeps next-turn items out of next-step and defers the executor one to its own claim', async () => {
  const { compose, executor } = build();
  await compose.submit(call('compose.pause', { kind: 'compose' }, { actionId: 'c', admission: 'next-turn' }));
  await compose.submit(call('order.place', E1, { actionId: 't', admission: 'next-turn' }));
  expect(compose.claim('next-step')).toEqual([]);
  expect(compose.claim('next-turn').map((entry) => entry.actionId)).toEqual(['c']);
  expect(executor.claim('next-step')).toEqual([]);
  expect(executor.claim('next-turn').map((entry) => entry.actionId)).toEqual(['t']);
});

it('runs a claimed compose action once and writes a action/result', async () => {
  const { compose, appended } = build();
  const pause = call('compose.pause', { kind: 'compose' }, { actionId: 'p' });
  await compose.submit(pause);
  compose.claim('next-step');
  await expect(compose.runOwn(pause)).resolves.toEqual({ status: 'accepted', data: { paused: true } });
  expect(appended.filter((event) => event.type === 'action/result')).toHaveLength(1);
  expect(appended.at(-1)).toEqual({ v: 2, type: 'action/result', data: { actionId: 'p', status: 'accepted', data: { paused: true } } });
  await expect(compose.runOwn(pause)).rejects.toMatchObject({ code: 'unknown-action' });
  await expect(compose.runOwn(call('order.place', E1))).rejects.toMatchObject({ code: 'foreign-target' });
  expectValid(appended);
});

it('refuses to execute a restored agent item without an agentSessionId', async () => {
  const restored = {
    actionId: 'r1', name: 'compose.pause', target: { kind: 'compose' as const }, actor: 'agent' as const,
    admission: 'next-step' as const, args: {}, status: 'pending' as const, seq: 1, time: 1,
  };
  const compose = createComposeExecutor({
    ownActions: [{ descriptor: ownDesc('compose.pause'), execute: async () => ({ status: 'accepted' }) }],
    executors: [fakeExecutor(EXEC, account('a1'))],
    append: async () => {},
    restore: [restored],
    now: () => 100,
  });
  await expect(compose.runOwn(actionCallOf(compose.inbox()[0]!))).rejects.toMatchObject({ code: 'missing-agent-session' });
});

it('records one result per actionId without embedding an approval', async () => {
  const { compose, appended, executor } = build();
  await compose.submit(call('order.place', E1, { actionId: 'a' }));
  await executor.pumpOne();
  expect(executor.inbox()).toEqual([]);
  const receipt: ExecutorReceipt = { requestId: 'r1', status: 'filled', data: { filledQty: 1 }, approval: APPROVAL };
  await compose.recordResult('a', receipt, { cycle: 'cy_1' });
  expect(appended.at(-1)).toEqual({ v: 2, type: 'action/result', refs: { cycle: 'cy_1' }, data: { actionId: 'a', status: 'accepted', data: { filledQty: 1 } } });
  expect(appended.at(-1)?.data).not.toHaveProperty('approval');
  await expect(compose.recordResult('a', { requestId: 'r2', status: 'accepted' })).rejects.toMatchObject({ code: 'unknown-action' });
  await expect(compose.recordResult('missing', { requestId: 'r', status: 'accepted' })).rejects.toMatchObject({ code: 'unknown-action' });
  await expect(compose.recordResult('a', { requestId: 'r3', status: 'queued' })).rejects.toMatchObject({ code: 'bad-admission' });
  expectValid(appended);
});

it('restores a pending compose item and still accepts the result of a restored executor item', async () => {
  const appended: PendingExecutorEvent[] = [];
  const projectedExecutorItem = { actionId: 'x', name: 'order.place', target: E1, actor: 'human' as const, admission: 'next-step' as const, args: {}, status: 'pending' as const, seq: 1, time: 1 };
  const restoredExecutor = fakeExecutor(EXEC, account('a1'), { restore: [projectedExecutorItem] });
  const compose = createComposeExecutor({
    ownActions: [{ descriptor: ownDesc('compose.pause'), execute: async () => ({ status: 'accepted' }) }],
    executors: [restoredExecutor],
    append: async (event) => { appended.push(event); },
    restore: [projectedExecutorItem],
    now: () => 100,
  });
  expect(compose.inbox().map((entry) => entry.actionId)).toEqual(['x']);
  await restoredExecutor.pumpOne();
  await compose.recordResult('x', { requestId: 'r', status: 'accepted' });
  expect(appended.at(-1)).toEqual({ v: 2, type: 'action/result', data: { actionId: 'x', status: 'accepted' } });
  expectValid(appended);
});

it('appends through the single seam and closes every executor once', async () => {
  const { compose, appended, executor } = build();
  await compose.append({ v: 2, type: 'scheduler/tick', data: { at: 100, scheduledAt: 100, cause: 'manual', evaluated: 0, fired: 0 } });
  expect(appended.at(-1)?.type).toBe('scheduler/tick');
  expectValid(appended);

  await Promise.all([compose.close(), compose.close()]);
  expect(executor.closed).toBe(1);
  expect(() => compose.claim('next-step')).toThrow('closed');
  await expect(compose.submit(call('order.place', E1))).rejects.toMatchObject({ code: 'closed' });
  await expect(compose.runOwn(call('compose.pause', { kind: 'compose' }))).rejects.toMatchObject({ code: 'closed' });
  await expect(compose.recordResult('a', { requestId: 'r', status: 'accepted' })).rejects.toMatchObject({ code: 'closed' });
  await expect(compose.append({ v: 2, type: 'title/title', data: {} })).rejects.toMatchObject({ code: 'closed' });
  expect(compose.actions().length).toBe(3);
  expect(compose.inbox()).toEqual([]);
});
