// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  classifyBinanceError, createBinanceCoinmDriver, createBinanceUsdmDriver, fromExchangeInfo, klinesUrl, toBar,
} from '../src/host/binance-usdm.ts';
import type { FetchJson } from 'dsh-invest';
import type { BarRequest } from 'dsh-invest';
import type { Timeframe } from 'dsh-invest';

const T0 = Date.UTC(2026, 9, 26, 0, 0, 0);
const request: BarRequest = {
  venue: 'binance', marketType: 'linear-usdt', symbol: 'BTCUSDT', kind: 'trade', tf: '5m',
  from: T0, to: T0 + 3_600_000, limit: 2000,
};

function httpOf(body: unknown): FetchJson {
  return async () => ({ status: 200, body });
}

const row = (openTime: number, close: number): unknown[] => [
  openTime, '1', '2', '0', String(close), '10', openTime + 299_999, '20', 3, '4', '5', '0',
];

describe('binance usdm driver', () => {
  it('URL 与 limit 截断', () => {
    const url = klinesUrl('BTCUSDT', '5m', 1000, 9999);
    expect(url).toContain('symbol=BTCUSDT');
    expect(url).toContain('interval=5m');
    expect(url).toContain('startTime=1000');
    expect(url).toContain('limit=1500');
  });

  it('12 列映射，11 列返回 undefined', () => {
    const bar = toBar(row(T0, 1.5));
    expect(bar?.eventTime).toBe(T0);
    expect(bar?.close).toBe(1.5);
    expect(toBar(row(T0, 1).slice(0, 11))).toBeUndefined();
  });

  it('只返回已收线', async () => {
    const driver = createBinanceUsdmDriver(httpOf([row(T0, 1), row(T0 + 3600_000, 2)]), () => T0 + 3_600_000);
    const page = await driver.fetchBars(request);
    expect(page.records.map((b) => b.eventTime)).toEqual([T0]);
  });

  it('429 分类为 rate-limit', () => {
    const error = Object.assign(new Error('too many'), { status: 429 });
    expect(classifyBinanceError(error)).toEqual({ kind: 'rate-limit', retryAfterMs: 60_000 });
    expect(classifyBinanceError(Object.assign(new Error('x'), { status: 500 })).kind).toBe('transient');
    expect(classifyBinanceError(new Error('bad')).kind).toBe('fatal');
  });

  it('exchangeInfo 只保留 USDT 永续', () => {
    const perp = {
      symbol: 'BTCUSDT', status: 'TRADING', contractType: 'PERPETUAL', quoteAsset: 'USDT',
      tickSize: '0.1', stepSize: '0.001', minQty: '0.001', minNotional: '5',
      pricePrecision: 2, quantityPrecision: 3, onboardDate: 1_577_836_800_000,
    };
    expect(fromExchangeInfo(perp)?.symbol).toBe('BTCUSDT');
    expect(fromExchangeInfo({ ...perp, contractType: 'CURRENT_QUARTER' })).toBeUndefined();
    expect(fromExchangeInfo({ ...perp, quoteAsset: 'BUSD' })).toBeUndefined();
  });

  it('两个合约驱动都提供 rank 用的成交量', () => {
    expect(typeof createBinanceUsdmDriver(httpOf([])).volumeOf).toBe('function');
    expect(typeof createBinanceCoinmDriver(httpOf([])).volumeOf).toBe('function');
  });

  it('COIN-M 的交易状态读 contractStatus', () => {
    const perp = {
      symbol: 'BTCUSD_PERP', contractType: 'PERPETUAL', quoteAsset: 'USD',
      contractStatus: 'TRADING', onboardDate: 1_567_296_000_000,
    };
    expect(fromExchangeInfo(perp, 'inverse-btc')?.status).toBe('TRADING');
  });

  it('weight 成本按 limit 分档', () => {
    const driver = createBinanceUsdmDriver(httpOf([]));
    expect(driver.limits.cost({ ...request, limit: 100 })).toBe(1);
    expect(driver.limits.cost({ ...request, limit: 500 })).toBe(2);
    expect(driver.limits.cost({ ...request, limit: 1000 })).toBe(5);
    expect(driver.limits.cost({ ...request, limit: 1500 })).toBe(10);
    expect(driver.limits.weightPerMinute).toBe(2400);
  });

  it('不支持的 kind 抛 TypeError', async () => {
    const driver = createBinanceUsdmDriver(httpOf([]));
    await expect(driver.fetchBars({ ...request, kind: 'markPrice' })).rejects.toThrow(/trade/);
  });

  it('TF 类型完整，供 timeframes 断言用', () => {
    const tf: Timeframe = '1h';
    expect(klinesUrl('X', tf, 1, 1)).toContain('interval=1h');
  });
});


describe('coinm 湖驱动', () => {
  const coinmRow = (openTime: number, close: number): unknown[] => [
    openTime, '1', '2', '0', String(close), '7318999', openTime + 86_399_999,
    '11655.39461613', 220_766, '3486547', '5549.68363826', '0',
  ];
  const coinmRequest: BarRequest = {
    venue: 'binance', marketType: 'inverse-btc', symbol: 'BTCUSD_PERP', kind: 'trade', tf: '1d',
    from: T0, to: T0 + 86_400_000 * 2, limit: 2,
  };

  it('名录能列出 USD 计价的永续（回归：曾经恒为空）', async () => {
    const exchangeInfo = {
      symbols: [{
        symbol: 'BTCUSD_PERP', contractType: 'PERPETUAL', contractStatus: 'TRADING',
        quoteAsset: 'USD', onboardDate: 1, contractSize: 100,
        filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.1' }, { filterType: 'LOT_SIZE', stepSize: '1' }],
      }],
    };
    const driver = createBinanceCoinmDriver(httpOf(exchangeInfo));
    const listed = await driver.listInstruments();
    expect(listed.map((file) => file.symbol)).toEqual(['BTCUSD_PERP']);
    // `contractSize` 是币本位记账要用的（每张 = 100 USD）。
    expect(listed[0]?.contractSize).toBe(100);
    // 同一份目录给 usdm 驱动是空的（不误收 USD 计价的行）。
    expect(await createBinanceUsdmDriver(httpOf(exchangeInfo)).listInstruments()).toEqual([]);
  });

  it('币本位 K 线的量取第 8 列（币），成交额省略；usdm 不变', async () => {
    const coinm = await createBinanceCoinmDriver(
      httpOf([coinmRow(T0, 59_000)]),
      () => T0 + 2 * 86_400_000,
    ).fetchBars(coinmRequest);
    expect(coinm.records[0]).toMatchObject({ volume: 11655.39461613 });
    expect(coinm.records[0]!.amount).toBeUndefined();

    const usdm = await createBinanceUsdmDriver(httpOf([row(T0, 59_000)]), () => T0 + 3_600_000)
      .fetchBars({ ...request, from: T0, to: T0 + 3_600_000, limit: 2 });
    expect(usdm.records[0]).toMatchObject({ volume: 10, amount: 20 });
  });

  it('toBar 的列含义按市场切换', () => {
    expect(toBar(coinmRow(T0, 1), 'inverse-btc')).toMatchObject({ volume: 11655.39461613 });
    expect(toBar(coinmRow(T0, 1), 'inverse-btc')!.amount).toBeUndefined();
    expect(toBar(row(T0, 1), 'linear-usdt')).toMatchObject({ volume: 10, amount: 20 });
  });
});
