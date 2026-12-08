// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import type { PendingExecutorEvent } from '../src/contract.ts';
import { nextInboxItem, ownerOf, restoreInboxItems } from '../src/executor-inbox.ts';
import { account, call, expectValid, fakeExecutor, item, projected } from './helpers/fixtures.ts';

const EXEC = 'paper:binance:linear-usdt';
const E1 = { kind: 'executor', executorId: EXEC, accountId: 'a1' } as const;
const E2 = { kind: 'executor', executorId: 'paper:binance:spot', accountId: 'a2' } as const;

it('keeps an executor-owned inbox and queues a submit without executing', async () => {
  const executor = fakeExecutor(EXEC, account('a1'));
  await expect(executor.submit(call('order.place', E1, { actionId: 'a' }))).resolves.toMatchObject({ actionId: 'a', status: 'queued' });
  expect(executor.inbox().map((entry) => [entry.actionId, entry.owner, entry.status])).toEqual([['a', 'executor', 'pending']]);
  expect(executor.calls).toEqual([]);
  expect(executor.claim('next-step').map((entry) => entry.status)).toEqual(['claimed']);
  expect(executor.claim('next-step')).toEqual([]);
  expect(executor.inbox()[0]?.status).toBe('claimed');
});

it('pumps one claimed item through the worker and settles it', async () => {
  const executor = fakeExecutor(EXEC, account('a1'));
  await executor.submit(call('order.place', E1, { actionId: 'a' }));
  expect(await executor.pumpOne()).toMatchObject({ actionId: 'a', status: 'accepted' });
  expect(executor.calls.map((entry) => entry.actionId)).toEqual(['a']);
  expect(executor.inbox()).toEqual([]);
  expect(await executor.pumpOne()).toBeUndefined();
});

it('rejects a foreign target, an undeclared action, a bad admission, and a duplicate id', async () => {
  const executor = fakeExecutor(EXEC, account('a1'));
  await expect(executor.submit(call('order.place', E2))).rejects.toMatchObject({ code: 'foreign-target' });
  await expect(executor.submit(call('order.unknown', E1))).rejects.toMatchObject({ code: 'unknown-action' });
  await expect(executor.submit(call('order.place', E1, { admission: 'later' as never }))).rejects.toMatchObject({ code: 'bad-admission' });
  await executor.submit(call('order.place', E1, { actionId: 'a' }));
  await expect(executor.submit(call('order.place', E1, { actionId: 'a' }))).rejects.toMatchObject({ code: 'duplicate' });
});

it('rejects an agent call without a non-empty agentSessionId before it reaches the inbox', async () => {
  const executor = fakeExecutor(EXEC, account('a1'));
  await expect(executor.submit(call('order.place', E1, { actor: 'agent' }))).rejects.toMatchObject({ code: 'missing-agent-session' });
  await expect(executor.submit(call('order.place', E1, { actor: 'agent', agentSessionId: '  ' }))).rejects.toMatchObject({ code: 'missing-agent-session' });
  expect(executor.inbox()).toEqual([]);
  await expect(executor.submit(call('order.place', E1, { actor: 'agent', agentSessionId: 's1' }))).resolves.toMatchObject({ status: 'queued' });
  expect(executor.inbox()[0]).toMatchObject({ agentSessionId: 's1' });
});

it('never pumps a pending next-turn item until a turn-start claim', async () => {
  const executor = fakeExecutor(EXEC, account('a1'));
  await executor.submit(call('order.place', E1, { actionId: 't', admission: 'next-turn' }));
  expect(await executor.pumpOne()).toBeUndefined();
  expect(executor.calls).toEqual([]);
  expect(executor.claim('next-step')).toEqual([]);
  expect(executor.claim('next-turn').map((entry) => entry.actionId)).toEqual(['t']);
  expect(await executor.pumpOne()).toMatchObject({ actionId: 't', status: 'accepted' });
});

it('stops before executing when authorize denies or asks', async () => {
  const executor = fakeExecutor(EXEC, account('a1'));
  await executor.submit(call('order.place', E1, { actionId: 'a' }));
  const denied = await executor.pumpOne(() => ({ outcome: 'deny', reason: 'limit' }));
  expect(denied).toMatchObject({ actionId: 'a', status: 'rejected', data: { code: 'authorize-denied', reason: 'limit' } });
  expect(executor.calls).toEqual([]);
  expect(executor.inbox()).toEqual([]);

  await executor.submit(call('order.place', E1, { actionId: 'b' }));
  const asked = await executor.pumpOne(() => ({ outcome: 'ask', request: { policy: 'human-approval', deadline: 1_000, summary: 'order.place BTCUSDT' } }));
  expect(asked).toMatchObject({ actionId: 'b', status: 'pending', data: { code: 'awaiting-approval' } });
  expect(executor.calls).toEqual([]);
  expect(executor.inbox().map((entry) => [entry.actionId, entry.status])).toEqual([['b', 'claimed']]);
  expect(await executor.pumpOne(() => ({ outcome: 'allow' }))).toMatchObject({ actionId: 'b', status: 'accepted' });
});

it('writes venue events around an allowed call and keeps a fault in the receipt', async () => {
  const appended: PendingExecutorEvent[] = [];
  const ok = fakeExecutor(EXEC, account('a1'), { append: async (event) => { appended.push(event); } });
  await ok.submit(call('order.place', E1, { actionId: 'a' }));
  await ok.pumpOne(() => ({ outcome: 'allow' }));
  expect(appended.map((event) => event.type)).toEqual(['venue/call', 'venue/result']);
  expect(appended[0]).toMatchObject({ v: 2, type: 'venue/call', data: { executorId: EXEC, method: 'order.place' } });
  expect(appended[1]).toMatchObject({ v: 2, type: 'venue/result', data: { executorId: EXEC, method: 'order.place', ok: true, latencyMs: 0 } });
  expectValid(appended);

  const failed: PendingExecutorEvent[] = [];
  const raw = `venue\n${'x'.repeat(300)}\nend`;
  const failing = fakeExecutor(EXEC, account('a1'), {
    append: async (event) => { failed.push(event); },
    fail: Object.assign(new Error(raw), { retryable: true }),
  });
  await failing.submit(call('order.place', E1, { actionId: 'f' }));
  const receipt = await failing.pumpOne(() => ({ outcome: 'allow' }));
  expect(receipt).toMatchObject({ status: 'rejected', failure: { code: 'executor-error', retryable: true } });
  expect(failed.map((event) => event.type)).toEqual(['venue/call', 'venue/error']);
  const reported = (failed[1]!.data as { error: string }).error;
  expect(reported.length).toBeLessThanOrEqual(200);
  expect(reported).not.toMatch(/[\u0000-\u001f\u007f]/);
  expect(reported.startsWith('venue x')).toBe(true);
  // venue/call 已经落盘时，venue/error 仍必须能过格式层（否则 claimed item 会卡住）。
  expectValid(failed);
  expect(await failing.pumpOne()).toBeUndefined();

  const blank: PendingExecutorEvent[] = [];
  const blankFail = fakeExecutor(EXEC, account('a1'), {
    append: async (event) => { blank.push(event); },
    fail: new Error(''),
  });
  await blankFail.submit(call('order.place', E1, { actionId: 'b' }));
  await blankFail.pumpOne(() => ({ outcome: 'allow' }));
  expect((blank[1]!.data as { error: string }).error).toBe('venue-error');
  expectValid(blank);
});

it('sanitizes rationale in the executor inbox and hands it to execute', async () => {
  const executor = fakeExecutor(EXEC, account('a1'));
  await executor.submit(call('order.place', E1, { actionId: 'r', rationale: `${'y\n'.repeat(250)}tail` }));
  const item = executor.inbox()[0]!;
  expect(item.rationale).toBeDefined();
  expect(item.rationale!.length).toBeLessThanOrEqual(200);
  expect(item.rationale).not.toMatch(/[\u0000-\u001f\u007f]/);
  await executor.pumpOne();
  expect(executor.calls[0]?.rationale).toBe(item.rationale);
});

it('refuses to execute a restored agent item without an agentSessionId', async () => {
  const restored = projected('r1', E1, { actor: 'agent' });
  const executor = fakeExecutor(EXEC, account('a1'), { restore: [restored] });
  await expect(executor.pumpOne()).rejects.toMatchObject({ code: 'missing-agent-session' });
  expect(executor.calls).toEqual([]);
  expect(executor.inbox().map((entry) => [entry.actionId, entry.status])).toEqual([['r1', 'pending']]);
});

it('rebuilds each inbox from projected pending items by target', () => {
  const projectedItems = [
    projected('a', E1, { seq: 2 }),
    projected('settled', E1, { seq: 3, status: 'settled', result: 'accepted' }),
    projected('b', E2, { seq: 1 }),
    projected('p', { kind: 'compose' }, { name: 'compose.pause', seq: 4 }),
  ];
  expect(ownerOf(E1)).toBe('executor');
  expect(ownerOf({ kind: 'compose' })).toBe('compose');
  expect(restoreInboxItems(projectedItems, E1).map((entry) => [entry.actionId, entry.owner, entry.seq])).toEqual([['a', 'executor', 1]]);
  expect(restoreInboxItems(projectedItems, { kind: 'compose' }).map((entry) => entry.actionId)).toEqual(['p']);
  expect(fakeExecutor(EXEC, account('a1'), { restore: projectedItems }).inbox().map((entry) => entry.actionId)).toEqual(['a']);
});

it('prefers claimed items, then immediate, then next-step and inject', () => {
  const step = item('s', E1, { admission: 'next-step', seq: 1 });
  const immediate = item('i', E1, { admission: 'immediate', seq: 2 });
  const claimed = item('c', E1, { admission: 'next-step', seq: 3, status: 'claimed' });
  const nextTurn = item('t', E1, { admission: 'next-turn', seq: 0 });
  const inject = item('j', E1, { admission: 'inject', seq: 4 });
  expect(nextInboxItem([step, immediate, claimed, nextTurn])?.actionId).toBe('c');
  expect(nextInboxItem([step, immediate, nextTurn])?.actionId).toBe('i');
  expect(nextInboxItem([step, inject, nextTurn])?.actionId).toBe('s');
  expect(nextInboxItem([inject, nextTurn])?.actionId).toBe('j');
  expect(nextInboxItem([nextTurn])).toBeUndefined();
});

it('releases a deferred ask back to pending so a later wake can pump it', async () => {
  const executor = fakeExecutor(EXEC, account('a1'));
  await executor.submit(call('order.place', E1, { actionId: 'a' }));
  const receipt = await executor.pumpOne(() => ({
    outcome: 'ask' as const,
    request: { policy: 'human-approval', deadline: 1, summary: 'order.place' },
    defer: true as const,
  }));
  expect(receipt).toMatchObject({ actionId: 'a', status: 'pending' });
  expect(executor.inbox().map((entry) => [entry.actionId, entry.status])).toEqual([['a', 'pending']]);
  expect(executor.calls).toEqual([]);
  expect(await executor.pumpOne(() => ({ outcome: 'allow' as const }))).toMatchObject({ status: 'accepted' });
  expect(executor.calls.map((entry) => entry.actionId)).toEqual(['a']);
});
