import { describe, expect, it } from 'vitest';
import type { RestingOrder, TradingAccount } from '../../../packages/dsh-invest/src/shared/trading/index.ts';
import { createBinanceExecutor, type BinanceFetch } from '../src/host/binance-spot.ts';
import { createBinanceFuturesExecutor } from '../src/host/binance-futures.ts';
import { createBinanceCoinmExecutor } from '../src/host/binance-coinm.ts';

const NOW = 1_700_000_000_000;

function account(mode: TradingAccount['mode'] = 'testnet'): TradingAccount {
  return {
    id: 'a1', label: 'binance', executorId: 'binance', mode,
    defaultRiskRuleId: 'full-access', state: 'connected', createdAt: 1, updatedAt: 1,
  } as TradingAccount;
}

function reply(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, async json() { return body; } };
}

interface Call {
  readonly url: URL;
  readonly method: string;
}

function exchange(routes: Record<string, (url: URL, method: string) => unknown>): {
  fetch: BinanceFetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetch: BinanceFetch = async (raw, init) => {
    const url = new URL(raw);
    const method = init?.method ?? 'GET';
    calls.push({ url, method });
    const handler = routes[`${method} ${url.pathname}`];
    if (handler === undefined) throw new Error(`unexpected ${method} ${url.pathname}`);
    return reply(handler(url, method));
  };
  return { fetch, calls };
}

const SPOT_FILTERS = {
  symbols: [{
    symbol: 'BTCUSDT',
    filters: [
      { filterType: 'LOT_SIZE', stepSize: '0.00001', minQty: '0.00001' },
      { filterType: 'PRICE_FILTER', tickSize: '0.01' },
    ],
  }],
};

const FUTURES_FILTERS = {
  symbols: [{
    symbol: 'BTCUSDT',
    filters: [
      { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' },
      { filterType: 'PRICE_FILTER', tickSize: '0.1' },
    ],
  }],
};

const COINM_FILTERS = {
  symbols: [{
    symbol: 'BTCUSD_PERP',
    contractSize: 100,
    filters: [
      { filterType: 'LOT_SIZE', stepSize: '1', minQty: '1' },
      { filterType: 'PRICE_FILTER', tickSize: '0.1' },
    ],
  }],
};

const SPOT_ENV = { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' };
const FUTURES_ENV = { BINANCE_FUTURES_TESTNET_API_KEY: 'k', BINANCE_FUTURES_TESTNET_API_SECRET: 's' };
const COINM_ENV = { BINANCE_COINM_TESTNET_API_KEY: 'k', BINANCE_COINM_TESTNET_API_SECRET: 's' };

function order(overrides: Partial<RestingOrder> = {}): RestingOrder {
  return {
    resting: true,
    clientOrderId: 'c1',
    accountId: 'a1',
    instrument: { venue: 'binance', ticker: 'BTC/USDT', market: 'spot' },
    side: 'buy',
    type: 'limit',
    qty: 2,
    price: 100,
    filledQty: 0,
    venueOrderId: '55',
    createdAt: NOW,
    ...overrides,
  };
}

describe('Binance 现货改单（amend keepPriority）', () => {
  it('PUT /api/v3/order/amend/keepPriority：只减量，带 origClientOrderId 与 newQty', async () => {
    const { fetch, calls } = exchange({
      'GET /api/v3/exchangeInfo': () => SPOT_FILTERS,
      'PUT /api/v3/order/amend/keepPriority': () => ({
        orderId: 55, status: 'NEW', executedQty: '0', cummulativeQuoteQty: '0',
      }),
    });
    const executor = createBinanceExecutor({ env: SPOT_ENV, fetch, now: () => NOW });
    const view = await executor.modify!(account(), order(), { qty: 1.5 });

    const put = calls.find((call) => call.method === 'PUT')!;
    expect(put.url.pathname).toBe('/api/v3/order/amend/keepPriority');
    expect(put.url.searchParams.get('symbol')).toBe('BTCUSDT');
    expect(put.url.searchParams.get('origClientOrderId')).toBe('c1');
    expect(Number(put.url.searchParams.get('newQty'))).toBeCloseTo(1.5, 10);
    expect(view).toMatchObject({ status: 'open', filledQty: 0, venueOrderId: '55' });
  });

  it('改价、加量明确 not-covered；低于已成交或被拒', async () => {
    const { fetch, calls } = exchange({ 'GET /api/v3/exchangeInfo': () => SPOT_FILTERS });
    const executor = createBinanceExecutor({ env: SPOT_ENV, fetch, now: () => NOW });
    await expect(executor.modify!(account(), order(), { price: 101 })).rejects.toMatchObject({
      code: 'not-covered', message: 'binance-spot-modify-price-unsupported',
    });
    await expect(executor.modify!(account(), order(), { qty: 3 })).rejects.toMatchObject({
      code: 'not-covered', message: 'binance-spot-modify-increase-unsupported',
    });
    await expect(executor.modify!(account(), order({ filledQty: 1 }), { qty: 1 })).rejects.toMatchObject({
      code: 'rejected', message: 'binance-spot-modify-qty-below-filled',
    });
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);
  });
});

describe('Binance 永续改单（PUT /fapi/v1/order）', () => {
  it('带 symbol/side/quantity/price/origClientOrderId，解析新状态', async () => {
    const { fetch, calls } = exchange({
      'GET /fapi/v1/exchangeInfo': () => FUTURES_FILTERS,
      'PUT /fapi/v1/order': () => ({
        orderId: 55, status: 'NEW', executedQty: '0.01', avgPrice: '0', cumQuote: '0',
      }),
    });
    const executor = createBinanceFuturesExecutor({ env: FUTURES_ENV, fetch, now: () => NOW });
    const target = order({
      instrument: { venue: 'binance', ticker: 'BTC/USDT:USDT', market: 'linear-usdt' },
      qty: 0.01, price: 60_000, filledQty: 0.01,
    });
    const view = await executor.modify!(account(), target, { qty: 0.02, price: 59_000 });

    const put = calls.find((call) => call.method === 'PUT')!;
    expect(put.url.pathname).toBe('/fapi/v1/order');
    expect(put.url.searchParams.get('symbol')).toBe('BTCUSDT');
    expect(put.url.searchParams.get('side')).toBe('BUY');
    expect(Number(put.url.searchParams.get('quantity'))).toBeCloseTo(0.02, 10);
    expect(Number(put.url.searchParams.get('price'))).toBeCloseTo(59_000, 10);
    expect(put.url.searchParams.get('origClientOrderId')).toBe('c1');
    expect(view).toMatchObject({ status: 'open', filledQty: 0.01, venueOrderId: '55' });
  });

  it('市价单 / postOnly / timeInForce / 触发价 / 低于已成交：明确拒绝且不发 PUT', async () => {
    const { fetch, calls } = exchange({ 'GET /fapi/v1/exchangeInfo': () => FUTURES_FILTERS });
    const executor = createBinanceFuturesExecutor({ env: FUTURES_ENV, fetch, now: () => NOW });
    const target = order({
      instrument: { venue: 'binance', ticker: 'BTC/USDT:USDT', market: 'linear-usdt' },
      qty: 0.01, price: 60_000,
    });
    await expect(executor.modify!(account(), { ...target, type: 'market' }, { qty: 0.02 })).rejects.toMatchObject({
      code: 'not-covered', message: 'binance-futures-modify-market-unsupported',
    });
    await expect(executor.modify!(account(), target, { postOnly: true })).rejects.toMatchObject({
      code: 'not-covered', message: 'binance-futures-modify-post-only-unsupported',
    });
    await expect(executor.modify!(account(), target, { timeInForce: 'GTC' })).rejects.toMatchObject({
      code: 'not-covered', message: 'binance-futures-modify-tif-unsupported',
    });
    await expect(executor.modify!(account(), target, { triggerPrice: 59_000 })).rejects.toMatchObject({
      code: 'not-covered', message: 'binance-futures-modify-trigger-unsupported',
    });
    await expect(executor.modify!(account(), { ...target, filledQty: 0.02 }, { qty: 0.01 })).rejects.toMatchObject({
      code: 'rejected', message: 'binance-futures-modify-qty-below-filled',
    });
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);
  });
});

describe('Binance COIN-M 改单（PUT /dapi/v1/order）', () => {
  it('按张数改单并按张数解析状态', async () => {
    const { fetch, calls } = exchange({
      'GET /dapi/v1/exchangeInfo': () => COINM_FILTERS,
      'PUT /dapi/v1/order': () => ({
        orderId: 55, status: 'NEW', executedQty: '0', avgPrice: '0', cumBase: '0',
      }),
    });
    const executor = createBinanceCoinmExecutor({ env: COINM_ENV, fetch, now: () => NOW });
    const target = order({
      instrument: { venue: 'binance', ticker: 'BTC/USD:BTC', market: 'inverse-btc' },
      qty: 2, price: 60_000,
    });
    const view = await executor.modify!(account(), target, { qty: 3, price: 59_000 });
    const put = calls.find((call) => call.method === 'PUT')!;
    expect(put.url.pathname).toBe('/dapi/v1/order');
    expect(put.url.searchParams.get('symbol')).toBe('BTCUSD_PERP');
    expect(Number(put.url.searchParams.get('quantity'))).toBeCloseTo(3, 10);
    expect(put.url.searchParams.get('origClientOrderId')).toBe('c1');
    expect(view).toMatchObject({ status: 'open', filledQty: 0, venueOrderId: '55' });
  });
});
