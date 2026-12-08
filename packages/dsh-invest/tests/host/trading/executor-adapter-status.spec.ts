// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, test } from 'vitest';
import type { ActionCall, ExecutorAccount, PendingExecutorEvent } from 'dsh-invest-executor';
import { adaptTradingExecutor } from '../../../src/host/trading/executor-adapter.ts';
import type { TradingAccount } from '../../../src/shared/trading/index.ts';
import type { TradingExecutor } from '../../../src/host/trading/executors.ts';

const account: TradingAccount = {
  id: 'acc-1', label: 'Paper', executorId: 'paper:binance:linear-usdt', mode: 'paper',
  defaultRiskRuleId: 'full-access', createdAt: 0, updatedAt: 0,
};
const executorAccount: ExecutorAccount = {
  accountId: 'acc-1', mode: 'paper', venue: 'binance', accountRef: 'vault:binance-paper',
};
const TARGET = { kind: 'executor' as const, executorId: 'paper:binance:linear-usdt', accountId: 'acc-1' } as const;

function adapt(trading: TradingExecutor, events: PendingExecutorEvent[]) {
  return adaptTradingExecutor({
    executorId: 'paper:binance:linear-usdt', executorSessionId: 'es_1', pluginId: 'binance', kind: 'perp',
    mode: 'paper', account: executorAccount, tradingAccount: account, trading,
    append: async (event) => { events.push(event); },
    now: () => 1,
  });
}

function call(name: string, args: unknown): ActionCall {
  return { actionId: 'act-1', name, actor: 'human', admission: 'next-step', target: TARGET, args };
}

test('recover 把上游 expired 折成 canceled（与 syncRows 一致），不是 rejected', async () => {
  const events: PendingExecutorEvent[] = [];
  const executor = adapt({
    id: 'paper:binance:linear-usdt', modes: ['paper'],
    place: async () => ({ orderId: 'o-1' }),
    orderStatus: async () => ({ status: 'expired', filledQty: 0, filledNotional: 0 }),
  } as TradingExecutor, events);
  await executor.recover?.({ orders: [{ clientOrderId: 'c1', instrument: { venue: 'binance', ticker: 'BTCUSDT' } }] });
  expect(events.map((event) => event.type)).toContain('order/canceled');
  expect(events.map((event) => event.type)).not.toContain('order/rejected');
});

test('order.modify 收到 expired 也折成 canceled', async () => {
  const events: PendingExecutorEvent[] = [];
  const executor = adapt({
    id: 'paper:binance:linear-usdt', modes: ['paper'],
    place: async () => ({ orderId: 'o-1' }),
    openOrders: async () => [{
      clientOrderId: 'c1', instrument: { venue: 'binance', ticker: 'BTCUSDT' },
      side: 'buy', qty: 1, price: 10, filledQty: 0, type: 'limit',
    }],
    modify: async () => ({ status: 'expired', filledQty: 0, filledNotional: 0 }),
  } as TradingExecutor, events);
  await executor.submit(call('order.modify', { clientOrderId: 'c1', price: 11 }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'accepted' });
  expect(events.map((event) => event.type)).toContain('order/canceled');
  expect(events.map((event) => event.type)).not.toContain('order/rejected');
});

test('上游没报 feeNotional 时 fill 不带 fee 字段，不写 0 冒充', async () => {
  const events: PendingExecutorEvent[] = [];
  const executor = adapt({
    id: 'paper:binance:linear-usdt', modes: ['paper'],
    place: async () => ({ orderId: 'o-1' }),
    orderStatus: async () => ({ status: 'partial', filledQty: 0.4, filledNotional: 40, venueOrderId: 'v-1' }),
  } as TradingExecutor, events);
  await executor.recover?.({ orders: [{ clientOrderId: 'c1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', qty: 1, price: 100, filledQty: 0 }] });
  const fill = events.find((event) => event.type === 'fill/fill');
  expect(fill?.data).toMatchObject({ qty: 0.4, price: 100 });
  expect(fill?.data).not.toHaveProperty('fee');
});

test('上游报了 feeNotional 时 fill 正常带 fee', async () => {
  const events: PendingExecutorEvent[] = [];
  const executor = adapt({
    id: 'paper:binance:linear-usdt', modes: ['paper'],
    place: async () => ({ orderId: 'o-1' }),
    orderStatus: async () => ({ status: 'partial', filledQty: 0.4, filledNotional: 40, feeNotional: 0.1, venueOrderId: 'v-1' }),
  } as TradingExecutor, events);
  await executor.recover?.({ orders: [{ clientOrderId: 'c1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', qty: 1, price: 100, filledQty: 0 }] });
  expect(events.find((event) => event.type === 'fill/fill')?.data).toMatchObject({ fee: 0.1 });
});
