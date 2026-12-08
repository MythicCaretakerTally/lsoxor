// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { createExecutorBridge } from '../src/bridge.ts';
import { fakeCompose } from './helpers/fake-compose.ts';
import { inboxItem } from './helpers/fixtures.ts';

const EXEC = 'paper:binance:linear-usdt';

it('returns a frozen snapshot with pending and claimed items across owners', () => {
  const compose = fakeCompose({
    executors: [{ executorId: EXEC, accountId: 'a1' }],
    ownInbox: [inboxItem('a', { owner: 'compose', target: { kind: 'compose' }, name: 'compose.pause' })],
    executorInboxes: { [EXEC]: [inboxItem('b', { status: 'claimed' })] },
  });
  const bridge = createExecutorBridge(compose);
  const snapshot = bridge.inbox();
  expect(Object.isFrozen(snapshot)).toBe(true);
  expect(Object.isFrozen(snapshot[0]!)).toBe(true);
  expect(Object.isFrozen(snapshot[0]!.target)).toBe(true);
  expect(snapshot.map((item) => [item.actionId, item.status])).toEqual([['a', 'pending'], ['b', 'claimed']]);
});

it('does not follow later mutations of the compose inbox', () => {
  const compose = fakeCompose({ ownInbox: [inboxItem('a')] });
  const bridge = createExecutorBridge(compose);
  const first = bridge.inbox();
  compose.ownInbox.push(inboxItem('b'));
  compose.ownInbox[0] = { ...inboxItem('a'), status: 'claimed' };
  expect(first).toHaveLength(1);
  expect(first[0]?.status).toBe('pending');
  expect(bridge.inbox()).toHaveLength(2);
});

it('keeps the owner, target, and admission untouched across owners', () => {
  const bridge = createExecutorBridge(fakeCompose({
    executors: [{ executorId: EXEC, accountId: 'a1' }],
    ownInbox: [inboxItem('p', { owner: 'compose', target: { kind: 'compose' }, name: 'compose.pause', admission: 'next-turn' })],
    executorInboxes: { [EXEC]: [inboxItem('a')] },
  }));
  expect(bridge.inbox().map((item) => [item.actionId, item.owner, item.target.kind, item.admission])).toEqual([
    ['p', 'compose', 'compose', 'next-turn'],
    ['a', 'executor', 'executor', 'next-step'],
  ]);
});
