// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { EgressFetch, ExecutorScope, RestingOrder, TradingAccount } from 'dsh-invest';
import type { CcxtExchangeInfo } from '../src/host/discovery.ts';
import { createCcxtExecutor } from '../src/host/executors.ts';
import type { CcxtExchangeLike } from '../src/host/venue.ts';

const NOW = 1_700_000_000_000;
const INFO: CcxtExchangeInfo = {
  id: 'gate',
  timeframes: ['1h'],
  hasFetchOHLCV: true,
  sandbox: true,
  marketTypes: ['spot', 'linear-usdt'],
  spot: true,
  perp: true,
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
    root: '/tmp/ccxt-exec',
    egress: async () => egress,
    now: () => NOW,
    credentialStore: () => { throw new Error('not used'); },
  };
}

function fakeExchange(overrides: Partial<CcxtExchangeLike> = {}): CcxtExchangeLike {
  return {
    markets: { 'BTC/USDT': { symbol: 'BTC/USDT', spot: true } },
    has: { editOrder: true },
    async loadMarkets() { return this.markets; },
    async fetchOHLCV() { return []; },
    async createOrder() { return { id: 'v1', status: 'open', amount: 1, filled: 0 }; },
    async fetchOrder() { return { id: 'v1', status: 'open', amount: 2, filled: 0.5, price: 100 }; },
    async fetchOpenOrders() {
      return [{
        id: 'v1', clientOrderId: 'c1', symbol: 'BTC/USDT', type: 'limit', side: 'buy',
        amount: 2, price: 100, filled: 0.5, status: 'open',
      }];
    },
    async cancelOrder() { return {}; },
    async fetchBalance() { return { total: { USDT: 100 } }; },
    async fetchPositions() { return []; },
    setSandboxMode: vi.fn(),
    ...overrides,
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

function executorWith(exchange: CcxtExchangeLike) {
  return createCcxtExecutor({
    credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live',
    scope: scope(), load: async () => exchange,
  });
}

const INSTRUMENT = { venue: 'ccxt.gate', ticker: 'BTC/USDT', market: 'spot' } as const;

function order(overrides: Partial<RestingOrder> = {}): RestingOrder {
  return {
    resting: true,
    clientOrderId: 'c1',
    accountId: 'acc-1',
    instrument: INSTRUMENT,
    side: 'buy',
    type: 'limit',
    qty: 2,
    price: 100,
    filledQty: 0.5,
    venueOrderId: 'v1',
    createdAt: NOW,
    ...overrides,
  };
}

describe('CCXT 原生改单', () => {
  it('unified editOrder：带 id/symbol/type/side/总数量/价格与 timeInForce', async () => {
    const editOrder = vi.fn(async () => ({ id: 'v1', status: 'open', amount: 3, filled: 0.5, price: 101 }));
    const executor = executorWith(fakeExchange({ editOrder }));
    const view = await executor.modify!(ACCOUNT, order(), { qty: 3, price: 101, timeInForce: 'GTC' });
    expect(editOrder).toHaveBeenCalledWith('v1', 'BTC/USDT', 'limit', 'buy', 3, 101, { timeInForce: 'GTC' });
    expect(view).toMatchObject({ status: 'partial', filledQty: 0.5, filledNotional: 50.5, venueOrderId: 'v1' });
  });

  it('没有 venueOrderId 时从挂单表按 clientOrderId 找 id', async () => {
    const editOrder = vi.fn(async () => ({ id: 'v1', status: 'closed', filled: 2, cost: 202 }));
    const fetchOpenOrders = vi.fn(async () => [{
      id: 'v1', clientOrderId: 'c1', symbol: 'BTC/USDT', type: 'limit', side: 'buy',
      amount: 2, price: 100, filled: 0, status: 'open',
    }]);
    const executor = executorWith(fakeExchange({ editOrder, fetchOpenOrders }));
    const view = await executor.modify!(ACCOUNT, order({ venueOrderId: undefined }), { price: 101 });
    expect(fetchOpenOrders).toHaveBeenCalledWith('BTC/USDT');
    expect(editOrder).toHaveBeenCalledWith('v1', 'BTC/USDT', 'limit', 'buy', 2, 101, undefined);
    expect(view).toMatchObject({ status: 'filled', filledQty: 2, filledNotional: 202 });
  });

  it('交易所没有 editOrder（或 has.editOrder=false）时明确 not-covered', async () => {
    const noMethod = executorWith(fakeExchange({ editOrder: undefined }));
    await expect(noMethod.modify!(ACCOUNT, order(), { price: 101 })).rejects.toMatchObject({
      code: 'not-covered', message: expect.stringContaining('不支持 editOrder'),
    });
    const declaredFalse = executorWith(fakeExchange({ editOrder: async () => ({}), has: { editOrder: false } }));
    await expect(declaredFalse.modify!(ACCOUNT, order(), { price: 101 })).rejects.toMatchObject({
      code: 'not-covered', message: expect.stringContaining('不支持 editOrder'),
    });
  });

  it('postOnly / 触发价明确拒绝；数量低于已成交拒绝', async () => {
    const editOrder = vi.fn(async () => ({}));
    const executor = executorWith(fakeExchange({ editOrder }));
    await expect(executor.modify!(ACCOUNT, order(), { postOnly: true })).rejects.toMatchObject({
      code: 'not-covered', message: 'ccxt-modify-post-only-unsupported',
    });
    await expect(executor.modify!(ACCOUNT, order(), { triggerPrice: 99 })).rejects.toMatchObject({
      code: 'not-covered', message: 'ccxt-modify-trigger-unsupported',
    });
    await expect(executor.modify!(ACCOUNT, order({ filledQty: 0.5 }), { qty: 0.2 })).rejects.toMatchObject({
      code: 'rejected', message: 'ccxt-modify-qty-below-filled',
    });
    expect(editOrder).not.toHaveBeenCalled();
  });

  it('openOrders 行带 instrument / venueOrderId / type，适配层改单可用', async () => {
    const executor = executorWith(fakeExchange());
    const rows = await executor.openOrders!(ACCOUNT) as Record<string, unknown>[];
    expect(rows[0]).toMatchObject({
      clientOrderId: 'c1',
      venueOrderId: 'v1',
      instrument: { venue: 'ccxt.gate', ticker: 'BTC/USDT', market: 'spot' },
      type: 'limit',
      qty: 2,
      price: 100,
      filledQty: 0.5,
    });
  });
});
