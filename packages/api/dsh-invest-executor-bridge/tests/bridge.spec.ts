// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { createExecutorBridge } from '../src/bridge.ts';
import { fakeCompose } from './helpers/fake-compose.ts';
import { listing } from './helpers/fixtures.ts';

it('lists the compose union and returns frozen snapshots', () => {
  const bridge = createExecutorBridge(fakeCompose({ actions: [listing('order.place', 'paper:binance:linear-usdt', 'a1')] }));
  const actions = bridge.listActions();
  expect(actions).toHaveLength(1);
  expect(Object.isFrozen(actions)).toBe(true);
  expect(Object.isFrozen(actions[0]!)).toBe(true);
  expect(Object.isFrozen(actions[0]!.target)).toBe(true);
  expect(bridge.listActions()).not.toBe(actions);
});

it('preserves two order.place variants instead of flattening them', () => {
  const bridge = createExecutorBridge(fakeCompose({
    actions: [
      listing('order.place', 'paper:binance:linear-usdt', 'a1', { kind: 'perp', mode: 'paper' }),
      listing('order.place', 'paper:binance:spot', 'a2', { kind: 'spot', mode: 'live' }),
    ],
  }));
  const actions = bridge.listActions();
  expect(actions).toHaveLength(2);
  expect(actions.map((action) => action.actionId)).toEqual([
    'executor:order.place:paper:binance:linear-usdt:a1',
    'executor:order.place:paper:binance:spot:a2',
  ]);
  expect(actions.map((action) => action.target)).toEqual([
    { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1' },
    { kind: 'executor', executorId: 'paper:binance:spot', accountId: 'a2' },
  ]);
  expect(actions.map((action) => action.kind)).toEqual(['perp', 'spot']);
});

it('does not add actions the compose did not aggregate', () => {
  const bridge = createExecutorBridge(fakeCompose({ actions: [] }));
  expect(bridge.listActions()).toEqual([]);
});
