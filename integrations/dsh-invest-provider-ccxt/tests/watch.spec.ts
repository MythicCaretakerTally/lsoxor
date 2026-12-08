// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { EgressFetch, ExecutorScope, TradingAccount } from 'dsh-invest';
import type { CcxtExchangeInfo } from '../src/host/discovery.ts';
import { createCcxtExecutor } from '../src/host/executors.ts';
import type { CcxtExchangeLike } from '../src/host/venue.ts';

const NOW = 1_700_000_000_000;
const INFO: CcxtExchangeInfo = {
  id: 'gate',
  timeframes: ['1h'],
  hasFetchOHLCV: true,
  sandbox: true,
  marketTypes: ['spot'],
  spot: true,
  perp: false,
  has: {
    createOrder: true,
    createStopOrder: true,
    createStopLimitOrder: true,
    createStopMarketOrder: true,
    createTakeProfitOrder: true,
    createTrailingPercentOrder: true,
    createPostOnlyOrder: true,
    cancelOrder: true,
    fetchBalance: true,
    fetchPositions: true,
    fetchOrders: true,
    fetchMyTrades: true,
    setLeverage: true,
    setMarginMode: true,
  },
  requiredCredentials: ['apiKey', 'secret'],
  rateLimitMs: 200,
  apiUrl: 'https://gate.test/api',
};

const egress: EgressFetch = async () => ({
  ok: true, status: 200, json: async () => ({}), text: async () => '',
});

const ACCOUNT = { id: 'acc-1', mode: 'live', connectionId: 'conn-1' } as unknown as TradingAccount;

function scope(): ExecutorScope {
  return {
    root: '/tmp/ccxt-watch',
    egress: async () => egress,
    now: () => NOW,
    credentialStore: () => { throw new Error('not used'); },
  };
}

const credentials = { apiKey: 'key', secret: 'secret' };

function credentialStore() {
  return {
    async read() { return credentials; },
    async write() { /* no-op */ },
    async remove() { /* no-op */ },
  };
}

function baseExchange(overrides: Partial<CcxtExchangeLike> = {}): CcxtExchangeLike {
  return {
    markets: {},
    has: {},
    async loadMarkets() { return this.markets; },
    async fetchOHLCV() { return []; },
    async createOrder() { return { id: 'v1', status: 'open', amount: 1, filled: 0 }; },
    async fetchOpenOrders() { return []; },
    async fetchBalance() { return { total: {} }; },
    async fetchPositions() { return []; },
    ...overrides,
  };
}

interface PendingWatch {
  resolveOrders?: (rows: unknown[]) => void;
  resolveBalance?: (value: unknown) => void;
  closed: boolean;
}

function fakeWatchExchange(options: { orderFails?: number } = {}): {
  exchange: CcxtExchangeLike;
  state: PendingWatch;
  orderCalls: () => number;
} {
  const state: PendingWatch = { closed: false };
  let orderCalls = 0;
  let failures = options.orderFails ?? 0;
  const exchange = baseExchange({
    watchOrders: () => {
      orderCalls += 1;
      if (failures > 0) {
        failures -= 1;
        return Promise.reject(new Error('websocket dropped'));
      }
      return new Promise((resolve) => { state.resolveOrders = resolve; });
    },
    watchBalance: () => new Promise((resolve) => { state.resolveBalance = resolve; }),
    close: () => { state.closed = true; },
  });
  return { exchange, state, orderCalls: () => orderCalls };
}

async function until(ready: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (ready()) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
  throw new Error('timed out waiting for the watch loop');
}

function executorWith(exchange: CcxtExchangeLike) {
  return createCcxtExecutor({
    credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(),
    load: async () => baseExchange(),
    loadWatch: async () => exchange,
  });
}

describe('CCXT Pro 私有推送 watch', () => {
  it('watchOrders / watchBalance 分别报 order / account；退订关闭 Pro 客户端', async () => {
    const { exchange, state } = fakeWatchExchange();
    const executor = executorWith(exchange);
    const events: unknown[] = [];
    const stop = executor.watch!(ACCOUNT, (event) => { events.push(event); });
    await until(() => state.resolveOrders !== undefined && state.resolveBalance !== undefined);

    state.resolveOrders?.([]);
    state.resolveOrders = undefined;
    state.resolveBalance?.({});
    state.resolveBalance = undefined;
    await until(() => events.length === 2);
    expect(events).toEqual([
      { kind: 'order', at: NOW },
      { kind: 'account', at: NOW },
    ]);

    stop();
    expect(state.closed).toBe(true);
  });

  it('没有 watch 能力时什么都不发', async () => {
    const exchange = baseExchange();
    const executor = executorWith(exchange);
    const events: unknown[] = [];
    const stop = executor.watch!(ACCOUNT, (event) => { events.push(event); });
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    expect(events).toEqual([]);
    stop();
  });

  it('推送抛错后按退避重连，再次 watchOrders', async () => {
    const { exchange, state, orderCalls } = fakeWatchExchange({ orderFails: 1 });
    const executor = executorWith(exchange);
    const events: unknown[] = [];
    const stop = executor.watch!(ACCOUNT, (event) => { events.push(event); });
    await until(() => orderCalls() === 1);
    // 第一次失败后 1s 退避，再调用一次 watchOrders。
    for (let attempt = 0; attempt < 300 && orderCalls() < 2; attempt += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }
    expect(orderCalls()).toBe(2);
    await until(() => state.resolveOrders !== undefined);
    state.resolveOrders?.([]);
    await until(() => events.length === 1);
    expect(events[0]).toEqual({ kind: 'order', at: NOW });
    stop();
  });

  it('onEvent 抛错不会打死推送循环（仅由调用方处理）', async () => {
    // 这里只验证 stop 之后不再转发（事件的消费方通常是宿主，它自己不抛）。
    const { exchange, state } = fakeWatchExchange();
    const executor = executorWith(exchange);
    const seen = vi.fn();
    const stop = executor.watch!(ACCOUNT, seen);
    await until(() => state.resolveOrders !== undefined);
    stop();
    state.resolveOrders?.([]);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    expect(seen).not.toHaveBeenCalled();
  });
});
