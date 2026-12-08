// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { OrderIntent, TradingAccount } from '../../../packages/dsh-invest/src/shared/trading/index.ts';
import { createBinanceExecutor, type BinanceFetch } from '../src/host/binance-spot.ts';
import { createBinanceFuturesExecutor } from '../src/host/binance-futures.ts';
import { createBinanceCoinmExecutor } from '../src/host/binance-coinm.ts';

function account(mode: TradingAccount['mode'] = 'testnet'): TradingAccount {
  return {
    id: 'a1', label: 'binance', executorId: 'binance', mode,
    defaultRiskRuleId: 'full-access', state: 'connected', createdAt: 1, updatedAt: 1,
  } as TradingAccount;
}

function reply(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, async json() { return body; } };
}

function binanceFetch(body: unknown): BinanceFetch {
  return async () => reply(body);
}

function intent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'c1',
    executorSessionId: 's1',
    accountId: 'a1',
    instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
    side: 'buy',
    qty: 1.234567,
    type: 'limit',
    limitPrice: 100.007,
    basis: 'test',
    ...overrides,
  } as OrderIntent;
}

const SPOT_INFO = {
  symbols: [{
    symbol: 'BTCUSDT',
    filters: [
      { filterType: 'LOT_SIZE', stepSize: '0.00001', minQty: '0.00001' },
      { filterType: 'PRICE_FILTER', tickSize: '0.01' },
      { filterType: 'NOTIONAL', minNotional: '5' },
    ],
  }],
};

const FUTURES_INFO = {
  symbols: [{
    symbol: 'BTCUSDT',
    filters: [
      { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' },
      { filterType: 'MARKET_LOT_SIZE', stepSize: '1', minQty: '1' },
      { filterType: 'PRICE_FILTER', tickSize: '0.1' },
      { filterType: 'MIN_NOTIONAL', notional: '5' },
    ],
  }],
};

const COINM_INFO = {
  symbols: [{
    symbol: 'BTCUSD_PERP',
    contractSize: 100,
    filters: [
      { filterType: 'LOT_SIZE', stepSize: '1', minQty: '1' },
      { filterType: 'PRICE_FILTER', tickSize: '0.1' },
      { filterType: 'MIN_NOTIONAL', notional: '100' },
    ],
  }],
};

describe('Binance 预演 previewOrder', () => {
  it('现货：按步长向下取整数量与价格，名义 = 规整后 qty × price，带规则与费用未见字段', async () => {
    const executor = createBinanceExecutor({ env: {}, fetch: binanceFetch(SPOT_INFO), now: () => 1 });
    const preview = await executor.previewOrder!(intent(), account());
    expect(preview).toMatchObject({
      qty: 1.23456,
      price: 100,
      notional: 123.456,
      minNotional: 5,
      minQty: 0.00001,
      stepSize: 0.00001,
    });
    expect(preview?.issues ?? []).toEqual([]);
  });

  it('现货：低于最小名义 / 非法数量给出票务认识的 issue 码', async () => {
    const executor = createBinanceExecutor({ env: {}, fetch: binanceFetch(SPOT_INFO), now: () => 1 });
    const tiny = await executor.previewOrder!(intent({ qty: 0.01, limitPrice: 100 }), account());
    expect(tiny?.issues).toContain('order-too-small');
    const bad = await executor.previewOrder!(intent({ qty: 0 }), account());
    expect(bad?.issues).toContain('qty-invalid');
  });

  it('永续：市价单用 MARKET_LOT_SIZE 的步长/最小量，限价单用 LOT_SIZE', async () => {
    const executor = createBinanceFuturesExecutor({ env: {}, fetch: binanceFetch(FUTURES_INFO), now: () => 1 });
    const perp = {
      venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT',
    } as const;
    const market = await executor.previewOrder!({
      clientOrderId: 'c1', executorSessionId: 's1', accountId: 'a1',
      instrument: perp, side: 'buy', type: 'market', referencePrice: 60_000, qty: 1.9, basis: 'test',
    }, account());
    expect(market?.qty).toBe(1);
    const limit = await executor.previewOrder!(
      intent({ instrument: perp, qty: 0.0109, limitPrice: 60_000.05 }),
      account(),
    );
    expect(limit?.qty).toBeCloseTo(0.01, 12);
    expect(limit?.price).toBeCloseTo(60_000, 6);
  });

  it('币本位：名义按张数 × 合约面值（USD），不是张数 × 币价', async () => {
    const executor = createBinanceCoinmExecutor({ env: {}, fetch: binanceFetch(COINM_INFO), now: () => 1 });
    const preview = await executor.previewOrder!(
      intent({
        instrument: { venue: 'binance', market: 'inverse-btc', ticker: 'BTC/USD:BTC' },
        qty: 2,
        limitPrice: 60_000,
      }),
      account(),
    );
    expect(preview).toMatchObject({ qty: 2, price: 60_000, notional: 200 });
    expect(preview?.issues ?? []).toEqual([]);

    const small = await executor.previewOrder!(
      intent({
        instrument: { venue: 'binance', market: 'inverse-btc', ticker: 'BTC/USD:BTC' },
        qty: 0.5,
        limitPrice: 60_000,
      }),
      account(),
    );
    expect(small?.issues).toContain('order-too-small');
  });
});
