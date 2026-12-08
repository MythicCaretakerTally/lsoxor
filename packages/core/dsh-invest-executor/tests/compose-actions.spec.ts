// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type { RestoredInboxItem } from '../src/contract.ts';
import { expect, it } from 'vitest';
import { createComposeExecutor, type OwnAction } from '../src/compose.ts';
import type { PendingExecutorEvent } from '../src/contract.ts';
import { account, fakeExecutor, ownDesc, projected } from './helpers/fixtures.ts';

const E1 = { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1' } as const;
const E2 = { kind: 'executor', executorId: 'paper:binance:spot', accountId: 'a2' } as const;

const PAUSE: OwnAction = {
  descriptor: ownDesc('compose.pause'),
  execute: async () => ({ status: 'accepted', data: { paused: true } }),
};

function build(executors = [fakeExecutor('paper:binance:linear-usdt', account('a1'))], restore?: readonly RestoredInboxItem[]) {
  const appended: PendingExecutorEvent[] = [];
  return {
    compose: createComposeExecutor({ ownActions: [PAUSE], executors, append: async (event) => { appended.push(event); }, restore, now: () => 100 }),
    appended,
  };
}

it('exposes own actions plus every executor variant with owner and target', () => {
  const { compose } = build();
  expect(compose.ownActions().map((item) => item.name)).toEqual(['compose.pause']);
  expect(compose.actions().map((item) => item.actionId)).toEqual([
    'compose:compose.pause:',
    'executor:order.place:paper:binance:linear-usdt:a1',
    'executor:order.cancel:paper:binance:linear-usdt:a1',
  ]);
  expect(compose.actions().find((item) => item.name === 'order.place')).toMatchObject({
    owner: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1', kind: 'perp', mode: 'paper',
  });
});

it('summarizes executors in header order and resolves a target only with a matching account', () => {
  const e1 = fakeExecutor('paper:binance:linear-usdt', account('a1'));
  const e2 = fakeExecutor('live:longbridge:stock', account('a2', 'live'), { pluginId: 'longbridge', kind: 'hk' });
  const { compose } = build([e1, e2]);
  expect(compose.executors()).toEqual([
    { executorId: 'paper:binance:linear-usdt', pluginId: 'binance', kind: 'perp', mode: 'paper', accountId: 'a1', venue: 'binance', health: 'ok' },
    { executorId: 'live:longbridge:stock', pluginId: 'longbridge', kind: 'hk', mode: 'live', accountId: 'a2', venue: 'longbridge', health: 'ok' },
  ]);
  expect(compose.executorOf(E1)).toBe(e1);
  expect(compose.executorOf({ kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a2' })).toBeUndefined();
  expect(compose.executorOf({ kind: 'compose' })).toBeUndefined();
});

it('returns frozen catalog copies', () => {
  const { compose } = build();
  const actions = compose.actions();
  expect(Object.isFrozen(actions)).toBe(true);
  expect(Object.isFrozen(actions[0]!)).toBe(true);
  expect(compose.actions()).not.toBe(actions);
});

it('fails session creation on an empty or duplicate composition', () => {
  expect(() => createComposeExecutor({ ownActions: [], executors: [], append: async () => {} })).toThrow('invalid-composition');
  expect(() => createComposeExecutor({
    ownActions: [], executors: [fakeExecutor('paper:binance:linear-usdt', account('a1')), fakeExecutor('paper:binance:linear-usdt', account('a2'))], append: async () => {},
  })).toThrow('invalid-composition');
  expect(() => createComposeExecutor({
    ownActions: [], executors: [fakeExecutor('paper:binance:linear-usdt', account('a1')), fakeExecutor('paper:binance:spot', account('a1'))], append: async () => {},
  })).toThrow('invalid-composition');
});

it('fails session creation on bad ownership or a duplicate own action', () => {
  const bad = fakeExecutor('paper:binance:linear-usdt', account('a1'), { actions: [{ ...ownDesc('order.place') }] });
  expect(() => createComposeExecutor({ ownActions: [], executors: [bad], append: async () => {} })).toThrow('bad-owner');
  expect(() => createComposeExecutor({ ownActions: [PAUSE, PAUSE], executors: [fakeExecutor('paper:binance:linear-usdt', account('a1'))], append: async () => {} }))
    .toThrow('duplicate');
});

it('aggregates the compose inbox and every executor inbox by owner and header order', () => {
  const restore = [
    projected('p', { kind: 'compose' }, { name: 'compose.pause', seq: 2 }),
    projected('x', E1, { seq: 1 }),
  ];
  const compose = createComposeExecutor({
    ownActions: [PAUSE],
    executors: [
      fakeExecutor('paper:binance:linear-usdt', account('a1'), { restore: [projected('a', E1)] }),
      fakeExecutor('paper:binance:spot', account('a2'), { restore: [projected('b', E2)] }),
    ],
    restore,
    append: async () => {},
    now: () => 100,
  });
  expect(compose.inbox().map((entry) => [entry.actionId, entry.owner, entry.target.kind])).toEqual([
    ['p', 'compose', 'compose'],
    ['a', 'executor', 'executor'],
    ['b', 'executor', 'executor'],
  ]);
  const snapshot = compose.inbox();
  expect(Object.isFrozen(snapshot)).toBe(true);
  expect(Object.isFrozen(snapshot[0]!)).toBe(true);
  expect(Object.isFrozen(snapshot[0]!.target)).toBe(true);
  expect(compose.inbox()).not.toBe(snapshot);
});
