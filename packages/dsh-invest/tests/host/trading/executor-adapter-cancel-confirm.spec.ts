// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, test } from 'vitest';
import type { ActionCall, ExecutorAccount, PendingExecutorEvent } from 'dsh-invest-executor';
import { adaptTradingExecutor } from '../../../src/host/trading/executor-adapter.ts';
import type { OrderStatusView, TradingAccount } from '../../../src/shared/trading/index.ts';
import type { TradingExecutor } from '../../../src/host/trading/executors.ts';

const account: TradingAccount = {
  id: 'acc-1', label: 'Alpaca Live', executorId: 'live:alpaca:us', mode: 'live',
  defaultRiskRuleId: 'full-access', createdAt: 0, updatedAt: 0,
};
const executorAccount: ExecutorAccount = {
  accountId: 'acc-1', mode: 'live', venue: 'alpaca', accountRef: 'vault:alpaca-live',
};
const TARGET = { kind: 'executor' as const, executorId: 'live:alpaca:us', accountId: 'acc-1' } as const;
const ORDER = {
  clientOrderId: 'c1', instrument: { venue: 'alpaca', ticker: 'AAPL' },
  side: 'buy' as const, qty: 2, price: 100, filledQty: 0,
};

function adapt(trading: TradingExecutor, events: PendingExecutorEvent[]) {
  return adaptTradingExecutor({
    executorId: 'live:alpaca:us', executorSessionId: 'es_live', pluginId: 'alpaca', kind: 'spot',
    mode: 'live', account: executorAccount, tradingAccount: account, trading,
    append: async (event) => { events.push(event); },
    now: () => 1,
  });
}

function call(name: string, args: unknown): ActionCall {
  return { actionId: 'act-1', name, actor: 'human', admission: 'next-step', target: TARGET, args };
}

/** 先 recover 一次把单的形状记进适配器（resting 的 orderStatus 就要它），再清空事件。 */
async function seeded(executor: ReturnType<typeof adapt>, events: PendingExecutorEvent[]) {
  await executor.recover?.({ orders: [ORDER] });
  events.length = 0;
}

test('撤单受理但回查仍是 open：不写 order/canceled，等同步收口', async () => {
  const events: PendingExecutorEvent[] = [];
  let cancels = 0;
  let statusCalls = 0;
  const executor = adapt({
    id: 'live:alpaca:us', modes: ['live'],
    place: async () => ({ orderId: 'v1' }),
    orderStatus: async () => {
      statusCalls += 1;
      return { status: 'open', filledQty: 0, filledNotional: 0 };
    },
    cancel: async () => { cancels += 1; return true; },
  } as unknown as TradingExecutor, events);
  await seeded(executor, events);
  await executor.submit(call('order.cancel', { clientOrderId: 'c1' }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'accepted', data: { cancelled: true } });
  expect(cancels).toBe(1);
  expect(statusCalls).toBeGreaterThan(1);
  expect(events.map((event) => event.type)).not.toContain('order/canceled');
});

test('撤单受理后回查为 canceled 才写终态', async () => {
  const events: PendingExecutorEvent[] = [];
  let cancelled = false;
  const executor = adapt({
    id: 'live:alpaca:us', modes: ['live'],
    place: async () => ({ orderId: 'v1' }),
    orderStatus: async (): Promise<OrderStatusView> => (cancelled
      ? { status: 'canceled', filledQty: 0, filledNotional: 0 }
      : { status: 'open', filledQty: 0, filledNotional: 0 }),
    cancel: async () => { cancelled = true; return true; },
  } as unknown as TradingExecutor, events);
  await seeded(executor, events);
  await executor.submit(call('order.cancel', { clientOrderId: 'c1' }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'accepted' });
  expect(events.map((event) => event.type)).toContain('order/canceled');
});

test('撤单受理后回查发现已成交：补记成交并写 filled，不写 canceled', async () => {
  const events: PendingExecutorEvent[] = [];
  let filled = false;
  const executor = adapt({
    id: 'live:alpaca:us', modes: ['live'],
    place: async () => ({ orderId: 'v1' }),
    orderStatus: async (): Promise<OrderStatusView> => (filled
      ? { status: 'filled', filledQty: 2, filledNotional: 200 }
      : { status: 'open', filledQty: 0, filledNotional: 0 }),
    cancel: async () => { filled = true; return true; },
  } as unknown as TradingExecutor, events);
  await seeded(executor, events);
  await executor.submit(call('order.cancel', { clientOrderId: 'c1' }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'accepted' });
  const fill = events.find((event) => event.type === 'fill/fill');
  expect(fill?.data).toMatchObject({ qty: 2, price: 100 });
  expect(events.map((event) => event.type)).toContain('order/filled');
  expect(events.map((event) => event.type)).not.toContain('order/canceled');
});

test('没有回查能力时仅受理，不能制造已撤终态', async () => {
  const events: PendingExecutorEvent[] = [];
  const executor = adapt({
    id: 'live:alpaca:us', modes: ['live'],
    place: async () => ({ orderId: 'v1' }),
    cancel: async () => true,
  } as unknown as TradingExecutor, events);
  await executor.submit(call('order.cancel', { clientOrderId: 'c1' }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'accepted' });
  expect(events.map((event) => event.type)).not.toContain('order/canceled');
});

test.each(['timeout', 'unknown', 'stale'])('撤单后 %s 不制造终态，并保留恢复出的单号', async (failure) => {
  const events: PendingExecutorEvent[] = [];
  let requested: string | undefined;
  const executor = adapt({
    id: account.executorId, modes: ['live'], place: async () => { throw new Error('must not resend'); }, cancel: async (_account, _clientId, venueId) => {
      requested = venueId;
      return true;
    },
    orderStatus: async () => {
      if (failure === 'timeout') throw new Error('timeout');
      return { status: failure === 'unknown' ? 'unknown' : 'canceled', filledQty: 0, filledNotional: 0 };
    },
  }, events);
  await executor.recover?.({ orders: [{ ...ORDER, venueOrderId: 'v1', filledQty: 1, filledNotional: 99 }] });
  await executor.submit(call('order.cancel', { clientOrderId: 'c1' }));
  await executor.pumpOne();
  expect(requested).toBe('v1');
  expect(events.map((event) => event.type)).not.toContain('order/canceled');
});

test('撤单和补成交竞争时只入账净增量，重复查询不会再写一次', async () => {
  const events: PendingExecutorEvent[] = [];
  let canceled = false;
  const executor = adapt({
    id: account.executorId, modes: ['live'], place: async () => { throw new Error('must not resend'); },
    cancel: async () => { canceled = true; return true; },
    orderStatus: async () => canceled
      ? { status: 'canceled', filledQty: 2, filledNotional: 197, feeNotional: 0.75 }
      : { status: 'partial', filledQty: 1, filledNotional: 99, feeNotional: 0.25 },
  }, events);
  await executor.recover?.({ orders: [{ ...ORDER, qty: 3, filledQty: 1, filledNotional: 99, feeNotional: 0.25 }] });
  await executor.submit(call('order.cancel', { clientOrderId: 'c1' }));
  await executor.pumpOne();
  await executor.syncOrders?.({ orders: [{ ...ORDER, qty: 3, filledQty: 1, filledNotional: 99, feeNotional: 0.25 }] });
  expect(events.filter((event) => event.type === 'fill/fill')).toMatchObject([{ data: { qty: 1, price: 98, fee: 0.5 } }]);
});

test('停止实盘会话不撤掉其他会话与手工挂单', async () => {
  const events: PendingExecutorEvent[] = [];
  const canceled: string[] = [];
  const executor = adapt({
    id: account.executorId, modes: ['live'], place: async () => { throw new Error('must not resend'); },
    openOrders: async () => [ORDER, { ...ORDER, clientOrderId: 'elsewhere' }],
    cancel: async (_, id) => { canceled.push(id); return true; },
    orderStatus: async () => ({ status: 'open', filledQty: 0, filledNotional: 0 }),
  }, events);
  await seeded(executor, events);
  await executor.drain?.();
  expect(canceled).toEqual(['c1']);
});
