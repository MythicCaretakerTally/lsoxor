// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { EgressFetch, ExecutorScope, OrderIntent, TradingAccount } from 'dsh-invest';
import type { CcxtExchangeInfo } from '../src/host/discovery.ts';
import { createCcxtExecutor } from '../src/host/executors.ts';
import type { CcxtExchangeLike, CcxtMarket } from '../src/host/venue.ts';

const NOW = 1_700_000_000_000;

function info(overrides: Partial<CcxtExchangeInfo['has']> = {}): CcxtExchangeInfo {
  return {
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
      ...overrides,
    },
    requiredCredentials: ['apiKey', 'secret'],
    rateLimitMs: 200,
    apiUrl: 'https://gate.test/api',
  };
}

const egress: EgressFetch = async () => ({
  ok: true, status: 200, json: async () => ({}), text: async () => '',
});

const ACCOUNT = { id: 'acc-1', mode: 'live', connectionId: 'conn-1' } as unknown as TradingAccount;

function scope(): ExecutorScope {
  return {
    root: '/tmp/ccxt-preview',
    egress: async () => egress,
    now: () => NOW,
    credentialStore: () => { throw new Error('not used'); },
  };
}

const MARKET: CcxtMarket = {
  symbol: 'BTC/USDT',
  base: 'BTC',
  quote: 'USDT',
  spot: true,
  type: 'spot',
  precision: { price: 2, amount: 3 },
  limits: { amount: { min: 0.001 }, cost: { min: 10 } },
};

function marketFetch(market: CcxtMarket = MARKET): CcxtExchangeLike {
  return {
    markets: { [market.symbol]: market },
    precisionMode: 2,
    has: {},
    async loadMarkets() { return this.markets; },
    async fetchOHLCV() { return []; },
    async fetchOpenOrders() { return []; },
    async fetchBalance() { return { total: {} }; },
    async fetchPositions() { return []; },
  };
}

function executorWith(overrides: Partial<CcxtExchangeInfo['has']> = {}) {
  return createCcxtExecutor({
    credentials: {
      async read() { return { apiKey: 'key', secret: 'secret' }; },
      async write() { /* no-op */ },
      async remove() { /* no-op */ },
    },
    info: info(overrides),
    market: 'spot',
    mode: 'live',
    scope: scope(),
    load: async () => marketFetch(),
  });
}

function intent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'c1', executorSessionId: 's1', accountId: 'acc-1',
    instrument: { venue: 'ccxt.gate', ticker: 'BTC/USDT', market: 'spot' },
    side: 'buy', type: 'limit', qty: 1.23456, limitPrice: 100.005, basis: 'test',
    ...overrides,
  } as OrderIntent;
}

describe('CCXT 预演 previewOrder', () => {
  it('按 ccxt 市场精度向下取整数量/价格，名义按规整后的值计算', async () => {
    const preview = (await executorWith().previewOrder!(intent(), ACCOUNT))!;
    expect(preview).toMatchObject({
      qty: 1.234,
      price: 100,
      notional: 123.4,
      minNotional: 10,
      minQty: 0.001,
      stepSize: 0.001,
    });
    expect(preview.issues ?? []).toEqual([]);
  });

  it('低于最小数量/最小名义给 order-too-small；非法数量给 qty-invalid', async () => {
    const executor = executorWith();
    const tiny = (await executor.previewOrder!(intent({ qty: 0.01, limitPrice: 100 }), ACCOUNT))!;
    expect(tiny.issues).toContain('order-too-small');
    const zero = (await executor.previewOrder!(intent({ qty: 0 }), ACCOUNT))!;
    expect(zero.issues).toContain('qty-invalid');
    const badPrice = (await executor.previewOrder!(intent({ limitPrice: 0 }), ACCOUNT))!;
    expect(badPrice.issues).toContain('price-invalid');
  });

  it('交易所不支持 post-only 时 preview 给出 issue；支持时没有', async () => {
    const unsupported = (await executorWith({ createPostOnlyOrder: false }).previewOrder!(intent({ postOnly: true }), ACCOUNT))!;
    expect(unsupported.issues).toContain('post-only is not supported');
    const supported = (await executorWith().previewOrder!(intent({ postOnly: true }), ACCOUNT))!;
    expect(supported.issues ?? []).toEqual([]);
  });

  it('数量步长缺失时不做取整', async () => {
    const market: CcxtMarket = { ...MARKET, precision: { price: 2 } };
    const executor = createCcxtExecutor({
      credentials: {
        async read() { return { apiKey: 'key', secret: 'secret' }; },
        async write() { /* no-op */ },
        async remove() { /* no-op */ },
      },
      info: info(), market: 'spot', mode: 'live', scope: scope(),
      load: async () => marketFetch(market),
    });
    const preview = (await executor.previewOrder!(intent(), ACCOUNT))!;
    expect(preview.qty).toBe(1.23456);
    expect(preview.price).toBe(100);
  });
});
