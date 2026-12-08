// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { BarRequest } from 'dsh-invest';
import { createBinanceSpotLakeDriver } from '../src/host/binance-spot-lake.ts';
import { fakeHttp } from './helpers.ts';

const T0 = Date.UTC(2026, 9, 26, 0, 0, 0);
const TF_MS_5M = 300_000;

const request: BarRequest = {
  venue: 'binance', marketType: 'spot', symbol: 'BTCUSDT', kind: 'trade', tf: '5m',
  from: 0, to: T0 + TF_MS_5M, limit: 10,
};

const kline = (openTime: number, close: number): unknown[] => [
  openTime, '1', '2', '0.5', String(close), '10', openTime + TF_MS_5M - 1, '15', 3, '4', '5', '0',
];

const symbolOf = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  symbol: 'BTCUSDT',
  status: 'TRADING',
  baseAsset: 'BTC',
  quoteAsset: 'USDT',
  filters: [
    { filterType: 'PRICE_FILTER', tickSize: '0.01' },
    { filterType: 'LOT_SIZE', stepSize: '0.0001', minQty: '0.0001' },
    { filterType: 'NOTIONAL', minNotional: '5' },
  ],
  ...overrides,
});

describe('binance spot 湖驱动', () => {
  it('驱动形状：只有 bars，spot/trade，权重 1200', () => {
    const driver = createBinanceSpotLakeDriver(fakeHttp({}));
    expect(driver.id).toBe('binance');
    expect(driver.marketTypes).toEqual(['spot']);
    expect(driver.kinds).toEqual(['trade']);
    expect(driver.bars.limits.weightPerMinute).toBe(1200);
    expect(driver.bars.id).toBe('binance');
    expect(driver.bars.marketTypes).toEqual(['spot']);
  });

  it('exchangeInfo 映射 PRICE_FILTER / LOT_SIZE / NOTIONAL，下架标的保留 status', async () => {
    const http = fakeHttp({
      '/api/v3/exchangeInfo': {
        symbols: [
          symbolOf(),
          symbolOf({ symbol: 'OLDUSDT', status: 'BREAK' }),
          symbolOf({
            symbol: 'ETHUSDT',
            baseAsset: 'ETH',
            filters: [
              { filterType: 'MIN_NOTIONAL', minNotional: '10' },
              { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' },
            ],
          }),
          symbolOf({ symbol: 'NOFILTERUSDT', filters: undefined }),
        ],
      },
    });
    const files = await createBinanceSpotLakeDriver(http).bars.listInstruments();

    expect(files.map((file) => file.symbol)).toEqual(['BTCUSDT', 'OLDUSDT', 'ETHUSDT', 'NOFILTERUSDT']);
    expect(files[0]).toMatchObject({
      venue: 'binance',
      marketType: 'spot',
      symbol: 'BTCUSDT',
      status: 'TRADING',
      tickSize: 0.01,
      stepSize: 0.0001,
      minQty: 0.0001,
      minNotional: 5,
    });
    // 现货 exchangeInfo 没有 contractType，不能拿永续的判据去挡。
    expect(files[0]?.listings.length).toBe(1);
    expect(files[1]).toMatchObject({ symbol: 'OLDUSDT', status: 'BREAK' });
    expect(files[2]).toMatchObject({ symbol: 'ETHUSDT', stepSize: 0.001, minQty: 0.001, minNotional: 10 });
    expect(files[2]?.tickSize).toBeUndefined();
    expect(files[3]).toMatchObject({ symbol: 'NOFILTERUSDT' });
    expect(files[3]?.tickSize).toBeUndefined();
  });

  it('klines 12 列映射成 Bar，并给下一页 nextFrom', async () => {
    const http = fakeHttp({ '/api/v3/klines': [kline(T0, 1.5), kline(T0 + TF_MS_5M, 2.5)] });
    const driver = createBinanceSpotLakeDriver(http, () => T0 + 3 * TF_MS_5M);
    const page = await driver.bars.fetchBars(request);

    expect(page.records).toHaveLength(2);
    expect(page.records[0]).toMatchObject({
      eventTime: T0, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10, amount: 15,
    });
    expect(page.nextFrom).toBe(T0 + TF_MS_5M + TF_MS_5M);

    const url = new URL(http.urls[0] ?? '');
    expect(url.pathname).toBe('/api/v3/klines');
    expect(url.searchParams.get('symbol')).toBe('BTCUSDT');
    expect(url.searchParams.get('interval')).toBe('5m');
    expect(url.searchParams.get('startTime')).toBe('0');
    expect(url.searchParams.get('limit')).toBe('10');
  });

  it('未收线 / 不在请求窗口内 / 坏行都跳过', async () => {
    const http = fakeHttp({
      '/api/v3/klines': [
        kline(T0, 1),
        kline(T0 + TF_MS_5M, 2),
        kline(T0 - TF_MS_5M, 3),
        kline(T0 + 2 * TF_MS_5M, 4),
        [T0, '1', '2'],
        'not-a-row',
      ],
    });
    const driver = createBinanceSpotLakeDriver(http, () => T0 + TF_MS_5M);
    const page = await driver.bars.fetchBars({ ...request, from: T0 });

    // T0 已收线且窗口内；T0+5m 的收盘时刻正好等于 now 但 eventTime 超出 request.to。
    expect(page.records.map((record) => record.eventTime)).toEqual([T0]);
  });

  it('只支持 trade', async () => {
    const driver = createBinanceSpotLakeDriver(fakeHttp({}), () => T0 + TF_MS_5M);
    await expect(driver.bars.fetchBars({ ...request, kind: 'markPrice' })).rejects.toThrow(/trade/);
  });

  it('非数组响应当作空页', async () => {
    const driver = createBinanceSpotLakeDriver(fakeHttp({ '/api/v3/klines': { code: -1121 } }), () => T0 + TF_MS_5M);
    const page = await driver.bars.fetchBars(request);
    expect(page.records).toEqual([]);
    expect(page.nextFrom).toBeUndefined();
  });

  it('volumeOf：一次 ticker/24hr 快照服务所有标的，60 秒内复用', async () => {
    let clock = T0;
    const http = fakeHttp({
      '/api/v3/ticker/24hr': [
        { symbol: 'BTCUSDT', quoteVolume: '100.5' },
        { symbol: 'ETHUSDT', quoteVolume: '50' },
      ],
    });
    const driver = createBinanceSpotLakeDriver(http, () => clock);
    expect(await driver.volumeOf?.('BTCUSDT')).toBe(100.5);
    expect(await driver.volumeOf?.('ETHUSDT')).toBe(50);
    expect(await driver.volumeOf?.('NOPE')).toBeUndefined();
    expect(http.urls.filter((url) => url.endsWith('/api/v3/ticker/24hr'))).toHaveLength(1);

    clock += 61_000;
    expect(await driver.volumeOf?.('BTCUSDT')).toBe(100.5);
    expect(http.urls.filter((url) => url.endsWith('/api/v3/ticker/24hr'))).toHaveLength(2);
  });

  it('volumeOf：ticker 取不到时返回 undefined，不影响其它标的', async () => {
    const driver = createBinanceSpotLakeDriver(async () => ({ status: 503, body: undefined }));
    expect(await driver.volumeOf?.('BTCUSDT')).toBeUndefined();
  });

  it('classifyError 复用 Binance 三分类', () => {
    const driver = createBinanceSpotLakeDriver(fakeHttp({}));
    expect(driver.bars.classifyError(Object.assign(new Error('429'), { status: 429 })))
      .toEqual({ kind: 'rate-limit', retryAfterMs: 60_000 });
    expect(driver.bars.classifyError(Object.assign(new Error('503'), { status: 503 })).kind).toBe('transient');
    expect(driver.bars.classifyError(new Error('bad')).kind).toBe('fatal');
  });
});
