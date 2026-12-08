// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import type {
  ActionCall, ExecutorAccount, ExecutorMode, PendingExecutorEvent,
} from 'dsh-invest-executor';
import {
  assertExecutorEvent,
  parseExecutorSessionHeader,
  type ExecutorEvent,
} from 'dsh-invest-executor-session-format';
import { createJsonlExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence-jsonl';
import { adaptTradingExecutor, redactMessage } from '../../../src/host/trading/executor-adapter.ts';
import { createExecutorSessionService } from '../../../src/host/trading/executor-session-service.ts';
import { createSessionCompose } from '../../../src/host/trading/executor-session-compose.ts';
import type { OrderIntent, TradingAccount } from '../../../src/shared/trading/index.ts';
import type { TradingExecutor } from '../../../src/host/trading/executors.ts';

const NOW = 1;
const account: TradingAccount = {
  id: 'acc-1', label: 'Paper', executorId: 'paper:binance:linear-usdt', mode: 'paper',
  defaultRiskRuleId: 'full-access', createdAt: 0, updatedAt: 0,
};
const executorAccount: ExecutorAccount = { accountId: 'acc-1', mode: 'paper', venue: 'binance', accountRef: 'vault:binance-paper' };
const TARGET = { kind: 'executor' as const, executorId: 'paper:binance:linear-usdt', accountId: 'acc-1' };

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** 已不存在的旧事件类型；它们一旦出现在日志里就是适配层没换干净。 */
const V1_ONLY_TYPES = ['order/submitted', 'account/snapshot', 'position/snapshot', 'error/error'];

function legacy(overrides: Partial<TradingExecutor> = {}): TradingExecutor {
  return { id: 'paper:binance:linear-usdt', modes: ['paper'], place: async () => ({ orderId: 'o-1' }), ...overrides } as TradingExecutor;
}

function call(name: string, args: unknown, target = TARGET): ActionCall {
  return { actionId: 'act-1', name, actor: 'human', admission: 'next-step', target, args };
}

/**
 * 收集器就是日志的替身：补上 service 会盖的 seq/at，然后**立刻**过事件 guard。
 * 于是一条写歪的事件在它发生的那一步就红，而不是等读侧回放时才炸。
 */
function collector(): { append: (event: PendingExecutorEvent) => Promise<void>; events: ExecutorEvent[] } {
  const events: ExecutorEvent[] = [];
  return {
    events,
    append: async (event) => {
      const stamped = { ...event, v: 2 as const, seq: events.length + 1, at: NOW };
      assertExecutorEvent(stamped);
      events.push(stamped);
    },
  };
}

function adapt(
  trading: TradingExecutor,
  options: {
    mode?: ExecutorMode;
    append?: (event: PendingExecutorEvent) => Promise<void>;
    onClose?: () => void;
    marketType?: string;
  } = {},
) {
  return adaptTradingExecutor({
    executorId: 'paper:binance:linear-usdt', executorSessionId: 'es_1', pluginId: 'binance', kind: 'perp',
    mode: options.mode ?? 'paper', account: executorAccount, tradingAccount: account, trading,
    ...(options.append === undefined ? {} : { append: options.append }),
    ...(options.onClose === undefined ? {} : { onClose: options.onClose }),
    ...(options.marketType === undefined ? {} : { marketType: options.marketType }),
    now: () => NOW,
  });
}

/**
 * 旧的类型一条都不许出现。类型本身已由收集器里的 `assertExecutorEvent` 证明是一等事件类型
 * 或合法的 plugin 记录（后者必须 ignorable），这里只补上「v1 的四个名字不在里面」。
 */
function expectOnly(events: readonly ExecutorEvent[]): void {
  for (const event of events) {
    expect(event.v).toBe(2);
    if (event.type.startsWith('plugin:')) expect(event.ignorable).toBe(true);
  }
  expect(events.map((event) => event.type).filter((type) => V1_ONLY_TYPES.includes(type))).toEqual([]);
}

function typesOf(events: readonly ExecutorEvent[]): string[] {
  return events.map((event) => event.type);
}

test('周期同步只写增量成交与终态，未变化/查不到不写成 unknown', async () => {
  const { append, events } = collector();
  let status: 'open' | 'filled' | 'unknown' = 'filled';
  const executor = adapt(legacy({
    async orderStatus() {
      return status === 'unknown'
        ? { status: 'unknown', filledQty: 0, filledNotional: 0 }
        : status === 'open'
          ? { status: 'open', filledQty: 2, filledNotional: 20, feeNotional: 0.1 }
          : { status: 'filled', filledQty: 2, filledNotional: 20, feeNotional: 0.1 };
    },
  }), { append });

  // 本地已记 1 手、0.05 手续费；交易所累计 2 手、0.1 → 只补 1 手 / 0.05。
  await executor.syncOrders?.({ orders: [{ clientOrderId: 'c1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, qty: 2, price: 10, filledQty: 1, filledNotional: 10, feeNotional: 0.05 }] });
  const fill = events.find((event) => event.type === 'fill/fill');
  expect(fill?.data).toMatchObject({ clientOrderId: 'c1', qty: 1, price: 10, fee: 0.05 });
  expect(events.map((event) => event.type)).toContain('order/filled');

  // 已经是这个状态：不再重复写事件。
  const seen = events.length;
  status = 'open';
  await executor.syncOrders?.({ orders: [{ clientOrderId: 'c1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, qty: 2, price: 10, filledQty: 2, filledNotional: 20, feeNotional: 0.1 }] });
  expect(events).toHaveLength(seen);

  // 查不到（unknown）不写 unknown —— 周期同步不能把正常挂单变成待人工确认。
  status = 'unknown';
  await executor.syncOrders?.({ orders: [{ clientOrderId: 'c2', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, qty: 1, price: 10, filledQty: 0 }] });
  expect(events).toHaveLength(seen);
});

test('执行器的能力只保留非下单事实；下单规则走 OrderForm', () => {
  const executor = adapt(legacy({
    lotSize: 100,
    settlementDays: 1,
    priceLimitBps: 1_000,
    settleCurrency: 'CNY',
    orderTypes: ['limit', 'market'],
    feeSchedule: { commissionBps: 3, commissionMin: 5, transferBps: 0.1, stampDutyBps: 5, stampDutyOnSellOnly: true },
  }), { mode: 'paper' });
  const place = executor.actions().find((action) => action.name === 'order.place');
  expect(place?.capabilities).toEqual({
    quantityUnit: 'lot',
    priceUnit: 'CNY',
    orderTypes: ['limit', 'market'],
  });
});

test('周期同步先同步挂单再 advance，并按顺序写强平事件', async () => {
  const effect = {
    kind: 'liquidation' as const,
    effectId: 'liq-1',
    accountId: 'acc-1',
    instrument: { venue: 'binance', ticker: 'BTC/USDT:USDT' },
    side: 'sell' as const,
    qty: 1,
    price: 50_000,
    notional: 50_000,
    currency: 'USDT',
    feeNotional: 6.25,
    at: NOW,
    reason: 'maintenance-margin' as const,
    canceledOrderIds: ['rest'],
    detail: { markPrice: 50_000, equity: -10, maintenanceMargin: 250, badDebt: 6.25 },
  };
  const { append, events } = collector();
  const executor = adapt(legacy({
    async advance() { return [effect]; },
    async snapshotExecutorSession() { return { cash: 0, positions: [] }; },
    readState: () => ({}),
  }), { append });

  await executor.syncOrders?.({ orders: [], knownOrderIds: [] });
  expect(typesOf(events)).toEqual([
    'order/filled', 'fill/fill', 'risk/liquidation', 'order/canceled',
    'book/snapshot', 'plugin:executor-state',
  ]);
  expect(events[0]?.data).toMatchObject({ clientOrderId: 'liq-1', kind: 'liquidation', source: 'external' });
  expect(events[1]?.data).toMatchObject({ fillId: 'liq-1:fill', orderId: 'liq-1' });
  expect(events[2]?.data).toMatchObject({ currency: 'USDT', maintenanceMargin: 250, badDebt: 6.25 });

  // 去重命中不写成交/原因/撤单，但仍写快照与状态让账本收敛。
  const seen = events.length;
  await executor.syncOrders?.({ orders: [], knownOrderIds: ['liq-1'] });
  expect(typesOf(events.slice(seen))).toEqual(['book/snapshot', 'plugin:executor-state']);
});

test('synthesizes one stable catalog and only invents cancel when the executor supports it', () => {
  const bare = adapt(legacy());
  expect(bare.actions().map((action) => action.name)).toEqual(['order.place']);
  expect(bare.actions()).toBe(bare.actions());
  const withCancel = adapt(legacy({ cancel: async () => true }));
  expect(withCancel.actions().map((action) => action.name)).toEqual(['order.place', 'order.cancel']);
});

test('交给执行器的意图直接带结构化标的；字符串写法被拒', async () => {
  const seen: Array<{ instrument: unknown }> = [];
  const executor = adapt(legacy({ place: async (intent) => { seen.push({ instrument: intent.instrument }); return { orderId: 'o-1' }; } }));
  const base = { side: 'buy', type: 'limit', qty: '1', price: '1' };
  await executor.submit(call('order.place', { instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTCUSDT' }, ...base }));
  await executor.pumpOne();
  expect(seen).toEqual([{ instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTCUSDT' } }]);

  await expect(executor.submit({
    actionId: 'act-2', name: 'order.place', actor: 'human', admission: 'next-step', target: TARGET,
    args: { instrument: 'BTCUSDT', ...base },
  })).resolves.toMatchObject({ status: 'queued' });
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'rejected' });
});

test('queues a submit without placing and executes only on pumpOne', async () => {
  const place = vi.fn(async () => ({ orderId: 'o-1' }));
  const executor = adapt(legacy({ place }));
  await expect(executor.submit(call('order.place', { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.05', price: '68420' })))
    .resolves.toMatchObject({ status: 'queued' });
  expect(place).not.toHaveBeenCalled();
  expect(executor.inbox().map((item) => item.actionId)).toEqual(['act-1']);

  await expect(executor.pumpOne()).resolves.toMatchObject({ actionId: 'act-1', status: 'filled' });
  expect(place).toHaveBeenCalledOnce();
  expect(executor.inbox()).toEqual([]);
});

test('order.place 把 session 原样交给执行器，非字符串按坏参数拒绝', async () => {
  const place = vi.fn(async () => ({ orderId: 'o-1' }));
  const executor = adapt(legacy({ place }));
  await executor.submit(call('order.place', {
    instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '1', price: '10',
    session: 'extended',
  }));
  await executor.pumpOne();
  expect(place).toHaveBeenCalledWith(expect.objectContaining({ session: 'extended' }), expect.anything());

  const rejected = adapt(legacy({ place }));
  const receipt = await rejected.submit({
    actionId: 'act-2', name: 'order.place', actor: 'human', admission: 'next-step', target: TARGET,
    args: {
      instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '1', price: '10',
      session: 7,
    },
  });
  expect(receipt).toMatchObject({ status: 'queued' });
  await expect(rejected.pumpOne()).resolves.toMatchObject({ status: 'rejected' });
});

test('writes only current events for an immediately filled limit order (submitted becomes ack)', async () => {
  const sink = collector();
  const executor = adapt(legacy(), { append: sink.append });
  await executor.submit(call('order.place', { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '1', price: '1' }));
  expect(sink.events).toEqual([]);
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'filled' });

  expect(typesOf(sink.events)).toEqual([
    'venue/call', 'order/intent', 'order/ack', 'order/filled', 'fill/fill', 'venue/result',
  ]);
  expectOnly(sink.events);
  expect(sink.events[0]?.data).toMatchObject({ executorId: 'paper:binance:linear-usdt', method: 'order.place' });
  expect(sink.events[1]?.data).toEqual({
    executorId: 'paper:binance:linear-usdt', accountId: 'acc-1', mode: 'paper',
    clientOrderId: 'es_1-act-1', status: 'intent', source: 'session',
    qty: 1, price: 1, instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', orderType: 'limit',
  });
  // submitted 与 ack 统一叫 ack：没有独立的一档「已提交」。
  expect(sink.events[2]?.data).toMatchObject({ clientOrderId: 'es_1-act-1', status: 'ack' });
  expect(sink.events[3]?.data).toMatchObject({
    clientOrderId: 'es_1-act-1', status: 'filled', orderId: 'o-1', qty: 1, filledQty: 1,
  });
  expect(sink.events[4]?.data).toEqual({
    fillId: 'es_1-act-1:1:1', orderId: 'o-1', clientOrderId: 'es_1-act-1',
    instrument: { venue: 'binance', ticker: 'BTCUSDT' }, executorId: 'paper:binance:linear-usdt',
    accountId: 'acc-1', mode: 'paper', side: 'buy', qty: 1, price: 1, source: 'session',
  });
  expect(sink.events[4]?.data).not.toHaveProperty('fee');
  expect(sink.events[5]?.data).toMatchObject({ executorId: 'paper:binance:linear-usdt', method: 'order.place', ok: true });
});

test('maps a limit place to OrderIntent and a resting return to a second ack carrying the venue order id', async () => {
  const sink = collector();
  const placed: Array<{ intent: unknown; account: unknown }> = [];
  const executor = adapt(legacy({
    place: async (intent, tradingAccount) => {
      placed.push({ intent, account: tradingAccount });
      return { resting: true, clientOrderId: 'c-1', venueOrderId: 'v-9', qty: 0.05, price: 68420 };
    },
  }), { append: sink.append });
  await executor.submit(call('order.place', {
    instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.05', price: '68420', basis: '手动补仓',
  }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'accepted' });

  expect(placed[0]!.intent).toMatchObject({
    clientOrderId: 'es_1-act-1', executorSessionId: 'es_1', accountId: 'acc-1',
    instrument: { venue: 'binance', ticker: 'BTCUSDT' },
    side: 'buy', type: 'limit', limitPrice: 68420, qty: 0.05, basis: '手动补仓',
  });
  expect(placed[0]!.account).toBe(account);
  expect(typesOf(sink.events)).toEqual(['venue/call', 'order/intent', 'order/ack', 'order/ack', 'venue/result']);
  expectOnly(sink.events);
  // 第一条 ack 是「已提交给交易所」，第二条才带上交易所单号与已成交数量。
  expect(sink.events[2]?.data).not.toHaveProperty('orderId');
  expect(sink.events[3]?.data).toMatchObject({
    status: 'ack', orderId: 'v-9', venueOrderId: 'v-9', qty: 0.05, price: 68420, filledQty: 0,
  });
});

test('maps a resting partial fill to order/partial, fill/fill and one book snapshot', async () => {
  const sink = collector();
  const executor = adapt(legacy({
    place: async () => ({ resting: true, venueOrderId: 'v-9', qty: 2, price: 10, filledQty: 1, filledNotional: 10, feeNotional: 0.1 }),
    snapshot: async () => ({ cash: 100, equity: 120, positions: [{ instrument: { venue: 'binance', ticker: 'BTCUSDT' }, qty: 0.01, avgPrice: 68000, markPrice: 68000, notional: 680 }] }),
    readState: () => ({ cash: 90, positions: { BTCUSDT: 1 } }),
  }), { append: sink.append });
  await executor.submit(call('order.place', { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '2', price: '10' }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'accepted' });

  // 账本状态在挂单受理后与快照后各落一次（与 v1 同一顺序）；投影取最后一条。
  expect(typesOf(sink.events)).toEqual([
    'venue/call', 'order/intent', 'order/ack', 'order/ack', 'plugin:executor-state',
    'book/snapshot', 'plugin:executor-state',
    'order/partial', 'fill/fill', 'book/snapshot', 'plugin:executor-state', 'venue/result',
  ]);
  expectOnly(sink.events);
  expect(sink.events[7]?.data).toMatchObject({ status: 'partial', orderId: 'v-9', filledQty: 1 });
  expect(sink.events[8]?.data).toMatchObject({ orderId: 'v-9', qty: 1, price: 10, fee: 0.1 });
  expect(sink.events[4]?.data).toEqual({
    executorId: 'paper:binance:linear-usdt',
    state: { cash: 90, positions: { BTCUSDT: 1 } },
  });
});

test('collapses account and position snapshots into one book/snapshot', async () => {
  const sink = collector();
  const executor = adapt(legacy({
    settleCurrency: 'USDT',
    snapshot: async () => ({
      cash: 100,
      equity: 120,
      positions: [
        {
          instrument: { venue: 'binance', ticker: 'BTCUSDT' }, qty: 0.01, avgPrice: 68000, markPrice: 68000, notional: 680,
          liquidationPrice: 61_200, leverage: 20, marginMode: 'isolated',
        },
        { instrument: { venue: 'binance', ticker: 'ETHUSDT' }, qty: 2, avgPrice: 3000, markPrice: 3000, notional: 6000 },
      ],
    }),
  }), { append: sink.append });
  await executor.submit(call('order.place', { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.01', price: '68000' }));
  await executor.pumpOne();

  expect(typesOf(sink.events)).toEqual([
    'venue/call', 'order/intent', 'order/ack', 'order/filled', 'fill/fill', 'book/snapshot', 'venue/result',
  ]);
  expectOnly(sink.events);
  expect(sink.events[5]?.data).toEqual({
    executorId: 'paper:binance:linear-usdt',
    accountId: 'acc-1',
    source: 'venue',
    positions: [
      {
        instrument: { venue: 'binance', ticker: 'BTCUSDT' },
        qty: 0.01, avg: 68000, mark: 68000, notional: 680,
        liquidationPrice: 61_200, leverage: 20, marginMode: 'isolated',
      },
      { instrument: { venue: 'binance', ticker: 'ETHUSDT' }, qty: 2, avg: 3000, mark: 3000, notional: 6000 },
    ],
    balances: { currency: 'USDT', cash: 100, equity: 120 },
  });
  // 不写 at：那是交易所的快照时刻，我们只有本地时钟。
  expect(sink.events[5]?.data).not.toHaveProperty('at');
});

test('drops the book snapshot when the executor cannot read one, keeping the fill', async () => {
  const sink = collector();
  const executor = adapt(legacy({
    snapshot: async () => { throw new Error('snapshot unavailable'); },
  }), { append: sink.append });
  await executor.submit(call('order.place', { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '1', price: '1' }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'filled' });

  expect(typesOf(sink.events)).toEqual([
    'venue/call', 'order/intent', 'order/ack', 'order/filled', 'fill/fill', 'venue/result',
  ]);
  expectOnly(sink.events);
});

test('never places a bad arg or a price-less limit and rejects a foreign target at submit', async () => {
  const place = vi.fn();
  const sink = collector();
  const executor = adapt(legacy({ place }), { append: sink.append });
  await executor.submit(call('order.place', { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '1' }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'rejected', data: { code: 'bad-args' } });

  await expect(executor.submit(call('order.place', { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '1', price: '1' }, { kind: 'executor', executorId: 'other', accountId: 'acc-1' })))
    .rejects.toMatchObject({ code: 'foreign-target' });
  expect(place).not.toHaveBeenCalled();
  // 参数没到交易所，日志里就不该出现订单事实，只有 worker 的 venue/call + venue/result。
  expect(typesOf(sink.events)).toEqual(['venue/call', 'venue/result']);
  expectOnly(sink.events);
});

test('maps a market price to referencePrice and turns a venue throw into order/unknown + error/raised', async () => {
  const sink = collector();
  let intent: Record<string, unknown> | undefined;
  const ok = adapt(legacy({ place: async (value) => { intent = value as unknown as Record<string, unknown>; return { orderId: 'o-2' }; } }), { append: sink.append });
  await ok.submit(call('order.place', { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'sell', type: 'market', qty: '0.05', price: '68420' }));
  await expect(ok.pumpOne()).resolves.toMatchObject({ status: 'filled' });
  expect(intent).toMatchObject({ type: 'market', referencePrice: 68420 });
  expect(intent).not.toHaveProperty('limitPrice');

  const failure = collector();
  const failing = adapt(legacy({ place: async () => { throw new Error('place failed apiKey=SECRET'); } }), { append: failure.append });
  await failing.submit(call('order.place', { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.05', price: '1' }));
  const receipt = await failing.pumpOne();
  expect(receipt).toMatchObject({ status: 'unknown', data: { code: 'venue-error' } });
  expect(JSON.stringify(receipt)).not.toContain('SECRET');

  expect(typesOf(failure.events)).toEqual([
    'venue/call', 'order/intent', 'order/ack', 'order/unknown', 'error/raised', 'venue/result',
  ]);
  expectOnly(failure.events);
  expect(failure.events[3]?.data).toMatchObject({ status: 'unknown', clientOrderId: 'es_1-act-1' });
  expect(failure.events[4]?.data).toEqual({
    code: 'venue-error', scope: 'executor', retryable: false, message: 'place failed apiKey=[redacted]',
  });
  expect(redactMessage('apiKey=SECRET token:abc')).not.toContain('SECRET');
});

test('cancels through order/canceled and answers false without inventing an order event', async () => {
  const sink = collector();
  const executor = adapt(legacy({
    place: async () => ({ orderId: 'o-1' }),
    cancel: async () => true,
    readState: () => ({ cash: 1 }),
  }), { append: sink.append });
  await executor.submit(call('order.cancel', { clientOrderId: 'c-1' }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'accepted', data: { cancelled: true } });
  expect(typesOf(sink.events)).toEqual(['venue/call', 'order/canceled', 'plugin:executor-state', 'venue/result']);
  expectOnly(sink.events);
  expect(sink.events[1]?.data).toEqual({
    executorId: 'paper:binance:linear-usdt', accountId: 'acc-1', mode: 'paper',
    clientOrderId: 'c-1', status: 'canceled', source: 'session',
  });

  const refused = collector();
  const rejecting = adapt(legacy({ cancel: async () => false }), { append: refused.append });
  await rejecting.submit(call('order.cancel', { clientOrderId: 'c-1' }));
  await expect(rejecting.pumpOne()).resolves.toMatchObject({ status: 'rejected', data: { cancelled: false } });
  expect(typesOf(refused.events)).toEqual(['venue/call', 'venue/result']);
  expectOnly(refused.events);
});

test('turns a throwing cancel into error/raised and an unknown receipt', async () => {
  const sink = collector();
  const executor = adapt(legacy({ cancel: async () => { throw new Error('cancel denied secret=SECRET'); } }), { append: sink.append });
  await executor.submit(call('order.cancel', { clientOrderId: 'c-1' }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'unknown', data: { code: 'venue-error' } });

  expect(typesOf(sink.events)).toEqual(['venue/call', 'error/raised', 'venue/result']);
  expectOnly(sink.events);
  expect(sink.events[1]?.data).toMatchObject({ code: 'venue-error', retryable: false });
  expect(JSON.stringify(sink.events)).not.toContain('SECRET');
});

test('normalizes an unprintable clientOrderId so the order facts stay guard-valid', async () => {
  const sink = collector();
  const placed: Array<{ clientOrderId: string }> = [];
  const executor = adapt(legacy({
    place: async (intent) => { placed.push({ clientOrderId: intent.clientOrderId }); return { orderId: 'o-1' }; },
  }), { append: sink.append });
  await executor.submit(call('order.place', {
    instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '1', price: '1', clientOrderId: 'bad\nid',
  }));
  await executor.pumpOne();

  // 事件的 text 不允许控制字符：折叠成空格后 intent 与日志用同一个 id，而不是让 append 抛错。
  expect(placed[0]?.clientOrderId).toBe('bad id');
  expect(sink.events[1]?.data).toMatchObject({ clientOrderId: 'bad id', status: 'intent' });
  expectOnly(sink.events);
});

test('records action/result through compose on the real service', async () => {
  const root = await mkdtemp(join(tmpdir(), 'executor-adapter-'));
  roots.push(root);
  try {
    const persistence = createJsonlExecutorSessionPersistence({ root });
    const service = createExecutorSessionService({ persistence, now: () => NOW });
    const handle = await service.create(parseExecutorSessionHeader({
      v: 4, kind: 'header', sessionId: 'es_1', seq: 0, createdAt: 0, by: 'human',
      timezone: 'UTC', restore: 'auto', agents: [], policies: {}, generation: 1,
      accounts: [{
        executorId: 'paper:binance:linear-usdt', pluginId: 'binance', kind: 'perp', mode: 'paper',
        venue: 'binance', accountId: 'acc-1', accountRef: 'vault:binance-paper', instruments: [],
      }],
    }));
    const append = (event: PendingExecutorEvent): Promise<void> => service.append(handle, event);
    const executor = adapt(legacy(), { append });
    const compose = createSessionCompose({ executors: [executor], append });

    await compose.submit(call('order.place', { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '1', price: '1' }));
    const receipt = await executor.pumpOne();
    await compose.recordResult('act-1', { ...receipt!, actionId: 'act-1' });

    const events = await persistence.read('es_1');
    for (let index = 0; index < events.length; index += 1) {
      const event = events[index]!;
      expect(event.v).toBe(2);
      expect(event.seq).toBe(index + 1);
      assertExecutorEvent(event);
    }
    expectOnly(events);
    expect(typesOf(events)).toEqual([
      'action/call', 'venue/call', 'order/intent', 'order/ack', 'order/filled', 'fill/fill',
      'venue/result', 'action/result',
    ]);
    expect(events.at(-1)?.data).toEqual({ actionId: 'act-1', status: 'accepted' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('accepts testnet and closes once', async () => {
  expect(() => adapt(legacy(), { mode: 'testnet' })).not.toThrow();
  expect(() => adapt(legacy(), { mode: 'backtest' })).toThrow('unsupported-mode');
  const onClose = vi.fn();
  const executor = adapt(legacy(), { onClose });
  await executor.close(); await executor.close();
  expect(onClose).toHaveBeenCalledOnce();
});


test('drains venue open orders by cancelling each and writing order/canceled', async () => {
  const { append, events } = collector();
  const cancelled: string[] = [];
  const executor = adapt(legacy({
    openOrders: async () => [{ clientOrderId: 'c1' }, { clientOrderId: 'c2' }],
    cancel: async (_account, clientOrderId) => { cancelled.push(clientOrderId); return true; },
  }), { append });

  await executor.drain?.();

  expect(cancelled).toEqual(['c1', 'c2']);
  expect(events.filter((event) => event.type === 'order/canceled').map((event) => event.data))
    .toEqual([
      { executorId: 'paper:binance:linear-usdt', accountId: 'acc-1', mode: 'paper', clientOrderId: 'c1', status: 'canceled', source: 'session' },
      { executorId: 'paper:binance:linear-usdt', accountId: 'acc-1', mode: 'paper', clientOrderId: 'c2', status: 'canceled', source: 'session' },
    ]);
});

test('keeps draining after one cancel throws', async () => {
  const { append, events } = collector();
  const executor = adapt(legacy({
    openOrders: async () => [{ clientOrderId: 'c1' }, { clientOrderId: 'c2' }],
    cancel: async (_account, clientOrderId) => {
      if (clientOrderId === 'c1') throw new Error('venue down');
      return true;
    },
  }), { append });

  await executor.drain?.();

  expect(events.filter((event) => event.type === 'order/canceled').map((event) => (event.data as { clientOrderId: string }).clientOrderId))
    .toEqual(['c2']);
  expect(events.some((event) => event.type === 'error/raised')).toBe(true);
});

test('recovers a partial order from venue status without resending it', async () => {
  const { append, events } = collector();
  const placed: unknown[] = [];
  const executor = adapt(legacy({
    place: async (intent) => { placed.push(intent); return { orderId: 'o-1' }; },
    orderStatus: async () => ({
      status: 'partial', filledQty: 0.4, filledNotional: 40, feeNotional: 0.1, venueOrderId: 'v-1',
    }),
  }), { append });

  await executor.recover?.({ orders: [{ clientOrderId: 'c1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, qty: 1, price: 100, filledQty: 0 }] });

  expect(placed).toEqual([]);
  expect(events.filter((event) => event.type === 'fill/fill')).toHaveLength(1);
  const partial = events.find((event) => event.type === 'order/partial');
  expect(partial?.data).toMatchObject({ clientOrderId: 'c1', filledQty: 0.4, venueOrderId: 'v-1' });
});

test('marks an order unknown when neither status nor openOrders can be read', async () => {
  const { append, events } = collector();
  const executor = adapt(legacy({}), { append });
  await executor.recover?.({ orders: [{ clientOrderId: 'c1', instrument: { venue: 'binance', ticker: 'BTCUSDT' } }] });
  expect(events.map((event) => event.type)).toEqual(['order/unknown']);
});

test('writes order/rejected when the venue explicitly rejects the order', async () => {
  const { append, events } = collector();
  const executor = adapt(legacy({
    place: async () => { throw Object.assign(new Error('min notional'), { status: 'rejected' }); },
  }), { append });
  await executor.submit(call('order.place', { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '1', price: '1' }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'rejected', data: { code: 'venue-rejected' } });
  const rejected = events.find((event) => event.type === 'order/rejected');
  expect(rejected).toBeDefined();
  expect((rejected!.data as { clientOrderId?: string }).clientOrderId).toContain('act-1');
  expect(events.some((event) => event.type === 'order/unknown')).toBe(false);
});

test('not-covered 是发单前的覆盖检查，按拒单收口', async () => {
  const { append, events } = collector();
  const executor = adapt(legacy({
    place: async () => { throw Object.assign(new Error('history-not-installed'), { code: 'not-covered' }); },
  }), { append });
  await executor.submit(call('order.place', {
    instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'market', qty: '1', referencePrice: '10',
  }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'rejected', data: { code: 'venue-rejected' } });
  expect(events.some((event) => event.type === 'order/rejected')).toBe(true);
  expect(events.some((event) => event.type === 'order/unknown')).toBe(false);
});

test('prime 接入时先公布一次账户快照', async () => {
  const { append, events } = collector();
  const executor = adapt(legacy({
    settleCurrency: 'USDT',
    async snapshot() {
      return { cash: 10_000, positions: [] };
    },
  }), { append });

  await executor.prime?.();

  expect(typesOf(events)).toEqual(['book/snapshot']);
  expect(events[0]?.data).toMatchObject({
    accountId: 'acc-1',
    source: 'venue',
    positions: [],
    balances: { currency: 'USDT', cash: 10_000, equity: 10_000 },
  });
});

test('按面值记账的挂单以执行价写成交，恢复与周期同步只记新增费用', async () => {
  for (const action of ['recover', 'syncOrders'] as const) {
    const { append, events } = collector();
    const executor = adapt(legacy({
      orderStatus: async () => ({
        status: 'filled', filledQty: 2, filledNotional: 200, feeNotional: 0.003, incrementalPrice: 45_000,
      }),
    }), { append });
    await executor[action]?.({ orders: [{
      clientOrderId: 'inverse', instrument: { venue: 'binance', ticker: 'BTCUSD_PERP' },
      qty: 2, price: 45_000, filledQty: 1, filledNotional: 45_000, feeNotional: 0.001,
    }] });
    const fills = events.filter((event) => event.type === 'fill/fill');
    expect(fills).toHaveLength(1);
    expect(fills[0]!.data).toMatchObject({ qty: 1, price: 45_000, fee: 0.002 });
  }
});

test('排队委托撤单先补同一标的的增量成交，再记撤单终态', async () => {
  const { append, events } = collector();
  const instrument = { venue: 'binance', ticker: 'BTCUSDT' };
  const row = { instrument, side: 'buy', queued: true, qty: 3, price: 10, filledQty: 1, filledNotional: 9, feeNotional: 0.1 };
  let canceled = false;
  const executor = adapt(legacy({
    async openOrders() {
      return [{ ...row, clientOrderId: 'first' }, { ...row, clientOrderId: 'second' },
        { ...row, clientOrderId: 'other', instrument: { ...instrument, ticker: 'ETHUSDT' } }];
    },
    async cancel() { canceled = true; return true; },
    async orderStatus(_, order) {
      expect(canceled).toBe(true);
      return order.clientOrderId === 'first'
        ? { status: 'filled', filledQty: 3, filledNotional: 29, feeNotional: 0.5 }
        : { status: 'canceled', filledQty: 2, filledNotional: 19, feeNotional: 0.2 };
    },
  }), { append });
  await executor.submit(call('order.cancel', { clientOrderId: 'second' }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'accepted' });
  expect(typesOf(events)).toEqual(['venue/call', 'fill/fill', 'order/filled', 'fill/fill', 'order/canceled', 'venue/result']);
  expect(events[1]?.data).toMatchObject({ clientOrderId: 'first', qty: 2, price: 10, fee: 0.4 });
  expect(events[3]?.data).toMatchObject({ clientOrderId: 'second', qty: 1, price: 10, fee: 0.1 });
  expect(events[4]?.data).toMatchObject({ clientOrderId: 'second', filledQty: 2 });
});

const ORDER_FORM = {
  currency: 'CNY',
  entries: [{ type: 'limit', fields: ['price'] as const }],
  quantity: { unit: 'share' as const, minQty: 100, step: 100 },
  price: { tick: 0.01 },
};

test('适配层把 orderForm 转给适配器，缺省返回 null', async () => {
  const executor = adapt(legacy({ orderForm: async () => ORDER_FORM }));
  await expect(executor.orderForm!({ ticker: '600519' })).resolves.toEqual(ORDER_FORM);
  await expect(adapt(legacy()).orderForm!({ ticker: '600519' })).resolves.toBeNull();
});

test('坏表单抛出 order-form-invalid', async () => {
  const executor = adapt(legacy({ orderForm: async () => ({ entries: [] }) as never }));
  await expect(executor.orderForm!({ ticker: '600519' })).rejects.toThrow('order-form-invalid');
});

test('预览把执行器的 OrderPreview 折成 ok，并去掉重复问题', async () => {
  const executor = adapt(legacy({
    previewOrder: async () => ({ qty: 100, price: 10, notional: 1_000, fee: 5, issues: ['order-too-small', 'order-too-small'] }),
  }));
  await expect(executor.previewOrder!({ accountId: 'acc-1', ticker: '600519', side: 'buy', type: 'limit', qty: '100', price: '10' }))
    .resolves.toEqual({ ok: false, qty: 100, price: 10, notional: 1_000, fee: 5, issues: ['order-too-small'] });
  const clean = adapt(legacy({
    previewOrder: async () => ({ qty: 100, price: 10, notional: 1_000, fee: 5 }),
  }));
  await expect(clean.previewOrder!({ accountId: 'acc-1', ticker: '600519', side: 'buy', type: 'limit', qty: '100', price: '10' }))
    .resolves.toEqual({ ok: true, qty: 100, price: 10, notional: 1_000, fee: 5 });
  await expect(adapt(legacy()).previewOrder!({ accountId: 'acc-1', ticker: '600519', side: 'buy', type: 'limit', qty: '100', price: '10' }))
    .resolves.toBeNull();
});

test('预览请求把 session 带进 OrderIntent，缺省不带', async () => {
  const seen: object[] = [];
  const executor = adapt(legacy({
    previewOrder: async (value) => { seen.push(value); return { qty: 100, price: 10, notional: 1_000 }; },
  }));
  await executor.previewOrder!({ accountId: 'acc-1', ticker: '600519', side: 'buy', type: 'limit', qty: '100', price: '10', session: 'extended' });
  expect(seen[0]).toMatchObject({ session: 'extended' });
  await executor.previewOrder!({ accountId: 'acc-1', ticker: '600519', side: 'buy', type: 'limit', qty: '100', price: '10' });
  expect(seen[1]).not.toHaveProperty('session');
});

test('order.modify 从挂单表取当前单，写回新价量并保留交易所单号', async () => {
  const sink = collector();
  const changes: Array<{ order: unknown; change: unknown }> = [];
  const executor = adapt(legacy({
    async openOrders() {
      return [{
        clientOrderId: 'c1', venueOrderId: 'v-1',
        instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy',
        qty: 2, price: 100, filledQty: 0, status: 'open', type: 'limit',
      }];
    },
    async modify(_account, order, change) {
      changes.push({ order, change });
      return { status: 'open', filledQty: 0, filledNotional: 0, venueOrderId: 'v-1' };
    },
  }), { append: sink.append });
  expect(executor.actions().map((action) => action.name)).toContain('order.modify');
  await executor.submit(call('order.modify', { clientOrderId: 'c1', qty: 3, price: 99 }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'accepted', data: { clientOrderId: 'c1', qty: 3, price: 99 } });
  expect(changes[0]).toMatchObject({
    order: { clientOrderId: 'c1', venueOrderId: 'v-1', qty: 2, price: 100 },
    change: { qty: 3, price: 99 },
  });
  const ack = sink.events.filter((event) => event.type === 'order/ack').at(-1);
  expect(ack?.data).toMatchObject({ clientOrderId: 'c1', qty: 3, price: 99, venueOrderId: 'v-1', previousQty: 2, previousPrice: 100 });
  expectOnly(sink.events);
});

test('order.modify 对空改单 / 未知挂单 / 非法方向给出 bad-args 或 unknown-order', async () => {
  const sink = collector();
  const executor = adapt(legacy({
    async openOrders() { return []; },
    async modify() { return { status: 'open', filledQty: 0, filledNotional: 0 }; },
  }), { append: sink.append });
  await executor.submit(call('order.modify', { clientOrderId: 'c1' }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'rejected', data: { code: 'bad-args' } });
  await executor.submit({ ...call('order.modify', { clientOrderId: 'c1', qty: 1 }), actionId: 'act-2' });
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'rejected', data: { code: 'unknown-order' } });
});

test('order.modify 把交易所拒单写成 rejected、未知结果写成 unknown，且不伪造订单事件', async () => {
  const rejectedSink = collector();
  const rejected = adapt(legacy({
    async openOrders() {
      return [{ clientOrderId: 'c1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', qty: 1, price: 10, filledQty: 0, status: 'open' }];
    },
    async modify() { throw Object.assign(new Error('price invalid'), { code: 'rejected' }); },
  }), { append: rejectedSink.append });
  await rejected.submit(call('order.modify', { clientOrderId: 'c1', price: 11 }));
  await expect(rejected.pumpOne()).resolves.toMatchObject({ status: 'rejected', data: { code: 'venue-rejected' } });
  expect(rejectedSink.events.some((event) => event.type === 'order/ack')).toBe(false);

  const unknownSink = collector();
  const unknown = adapt(legacy({
    async openOrders() {
      return [{ clientOrderId: 'c1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', qty: 1, price: 10, filledQty: 0, status: 'open' }];
    },
    async modify() { throw new Error('timeout'); },
  }), { append: unknownSink.append });
  await unknown.submit(call('order.modify', { clientOrderId: 'c1', price: 11 }));
  await expect(unknown.pumpOne()).resolves.toMatchObject({ status: 'unknown', data: { code: 'venue-error' } });
  expectOnly(unknownSink.events);
});

test('order.modify 的增量成交按 incrementalPrice 记账', async () => {
  const sink = collector();
  const executor = adapt(legacy({
    async openOrders() {
      return [{ clientOrderId: 'c1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', qty: 2, price: 100, filledQty: 0, status: 'open', type: 'limit' }];
    },
    async modify() {
      return { status: 'filled', filledQty: 2, filledNotional: 198, incrementalPrice: 99, venueOrderId: 'v-1' };
    },
  }), { append: sink.append });
  await executor.submit(call('order.modify', { clientOrderId: 'c1', price: 99 }));
  await expect(executor.pumpOne()).resolves.toMatchObject({ status: 'accepted' });
  const fill = sink.events.find((event) => event.type === 'fill/fill');
  expect(fill?.data).toMatchObject({ clientOrderId: 'c1', qty: 2, price: 99 });
  expect(typesOf(sink.events)).toContain('order/filled');
});

test('recover 把持久化的 venueOrderId 交给 orderStatus', async () => {
  const sink = collector();
  const seen: Array<{ venueOrderId?: string }> = [];
  const executor = adapt(legacy({
    async orderStatus(_account, order) {
      seen.push({ ...(order.venueOrderId === undefined ? {} : { venueOrderId: order.venueOrderId }) });
      return { status: 'filled', filledQty: 2, filledNotional: 200 };
    },
  }), { append: sink.append });
  await executor.recover?.({
    orders: [{
      clientOrderId: 'c1', venueOrderId: 'v-9', instrument: { venue: 'binance', ticker: 'BTCUSDT' },
      side: 'buy', qty: 2, price: 100, filledQty: 0,
    }],
  });
  expect(seen[0]?.venueOrderId).toBe('v-9');
});

test('金额下单接受 notional，按参考价折算 qty；未声明该能力的执行器拒绝', async () => {
  const seen: OrderIntent[] = [];
  const place = vi.fn(async (intent: OrderIntent) => { seen.push(intent); return { orderId: 'o-1' }; });
  const executor = adapt(legacy({ orderEntryTypes: ['limit', 'market', 'notional'], place }));
  await executor.submit(call('order.place', {
    instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'notional', notional: '250.5', referencePrice: '100',
  }));
  await executor.pumpOne();
  expect(seen[0]).toMatchObject({ type: 'market', qty: 2.505, notional: 250.5, referencePrice: 100 });

  const unsupported = adapt(legacy({ place }));
  await unsupported.submit(call('order.place', {
    instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'notional', notional: '250.5', referencePrice: '100',
  }));
  await expect(unsupported.pumpOne()).resolves.toMatchObject({ status: 'rejected' });
  expect(place).toHaveBeenCalledOnce();
});

test('预览请求的 notional 走金额意图，未声明该能力返回 unsupported', async () => {
  const seen: OrderIntent[] = [];
  const executor = adapt(legacy({
    orderEntryTypes: ['limit', 'market', 'notional'],
    previewOrder: async (value) => { seen.push(value); return { qty: 2.5, price: 100, notional: 250 }; },
  }));
  await executor.previewOrder!({
    accountId: 'acc-1', ticker: '600519', side: 'buy', type: 'notional', qty: '', notional: 250, referencePrice: '100',
  });
  expect(seen[0]).toMatchObject({ type: 'market', qty: 2.5, notional: 250, referencePrice: 100 });
  const unsupported = adapt(legacy({ previewOrder: async () => ({ qty: 2.5, price: 100, notional: 250 }) }));
  await expect(unsupported.previewOrder!({
    accountId: 'acc-1', ticker: '600519', side: 'buy', type: 'notional', qty: '', notional: 250, referencePrice: '100',
  })).resolves.toEqual({ ok: false, issues: ['unsupported-order-type'] });
});

test('bracket / oco / oto 参数折成 orderClass 与腿价；缺腿拒绝', async () => {
  const seen: OrderIntent[] = [];
  const executor = adapt(legacy({
    orderEntryTypes: ['limit', 'market', 'bracket', 'oco', 'oto'],
    place: async (intent) => { seen.push(intent); return { orderId: 'o-1' }; },
  }));
  let next = 0;
  const place = async (args: Record<string, unknown>) => {
    await executor.submit({ ...call('order.place', args), actionId: `act-${String(next++)}` });
    return await executor.pumpOne();
  };
  await place({
    instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'bracket', qty: '1',
    price: '100', takeProfitPrice: '110', stopLossPrice: '90',
  });
  expect(seen[0]).toMatchObject({
    orderClass: 'bracket', type: 'limit', limitPrice: 100,
    takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90 },
  });

  await place({
    instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'sell', type: 'oco', qty: '1',
    price: '110', stopLossPrice: '90',
  });
  expect(seen[1]).toMatchObject({
    orderClass: 'oco', type: 'limit', limitPrice: 110,
    takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90 },
  });

  await place({
    instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'oto', qty: '1',
    price: '100', takeProfitPrice: '110',
  });
  expect(seen[2]).toMatchObject({ orderClass: 'oto', takeProfit: { limitPrice: 110 } });
  expect(seen[2]).not.toHaveProperty('stopLoss');

  const before = seen.length;
  await expect(place({
    instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'bracket', qty: '1',
    price: '100', takeProfitPrice: '110',
  })).resolves.toMatchObject({ status: 'rejected' });
  expect(seen.length).toBe(before);
});

test('place 结果里的 legs 写成各自的挂单，带 protective 与腿类型', async () => {
  const sink = collector();
  const executor = adapt(legacy({
    orderEntryTypes: ['limit', 'bracket'],
    place: async () => ({
      resting: true, clientOrderId: 'c-1', qty: 1, price: 100, filledQty: 0,
      legs: [
        {
          resting: true, clientOrderId: 'leg-tp-client', accountId: 'acc-1',
          instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'sell', type: 'limit',
          entryType: 'take-profit-limit', qty: 1, price: 110, filledQty: 0, venueOrderId: 'leg-tp', createdAt: 0,
        },
        {
          resting: true, clientOrderId: 'leg-sl-client', accountId: 'acc-1',
          instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'sell', type: 'market',
          entryType: 'stop-market', qty: 1, price: 90, triggerPrice: 90, filledQty: 0, venueOrderId: 'leg-sl', createdAt: 0,
        },
      ],
    }),
  }), { append: sink.append });
  await executor.submit(call('order.place', {
    instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'bracket', qty: '1',
    price: '100', takeProfitPrice: '110', stopLossPrice: '90',
  }));
  await executor.pumpOne();
  const legs = sink.events.filter((event) => event.type === 'order/ack'
    && typeof event.data === 'object' && event.data !== null
    && ['leg-tp-client', 'leg-sl-client'].includes(String((event.data as Record<string, unknown>)['clientOrderId'])));
  expect(legs).toHaveLength(2);
  expect(legs[0]?.data).toMatchObject({
    clientOrderId: 'leg-tp-client', status: 'ack', side: 'sell', orderType: 'take-profit-limit',
    kind: 'protective', qty: 1, price: 110, venueOrderId: 'leg-tp', filledQty: 0,
  });
  expect(legs[1]?.data).toMatchObject({
    clientOrderId: 'leg-sl-client', status: 'ack', side: 'sell', orderType: 'stop-market',
    kind: 'protective', qty: 1, price: 90, venueOrderId: 'leg-sl',
  });
});
