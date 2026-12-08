// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { BarRequest } from 'dsh-invest';
import { createBinanceSpotLakeDriver } from '../src/host/binance-spot-lake.ts';
import { createBinanceUsdmFunding } from '../src/host/binance-usdm-funding.ts';
import { createBinanceUsdmDriver } from '../src/host/binance-usdm.ts';
import { fakeHttp } from './helpers.ts';

const T0 = Date.UTC(2026, 0, 1, 0, 0, 0);

const barRequest = (marketType: 'linear-usdt' | 'spot'): BarRequest => ({
  venue: 'binance', marketType, symbol: 'BTCUSDT', kind: 'trade', tf: '5m',
  from: 0, to: T0, limit: 10,
});

const fundingRequest = {
  key: { venue: 'binance', marketType: 'linear-usdt', symbol: 'BTCUSDT' },
  from: 0,
  to: T0,
  limit: 1000,
};

/** 把「应该 reject」变成可断言的错误对象;意外 resolve 返回 `undefined`。 */
async function settled(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
}

const statusOf = (error: unknown): number | undefined =>
  typeof error === 'object' && error !== null ? (error as { status?: number }).status : undefined;

/**
 * `FetchJson` 不因状态码抛错,所以每个驱动都得自己挡非 2xx;不挡的话 429/5xx 会
 * 被当成「上游没数据」折成空页,`classifyBinanceError` 永远收不到它们。
 */
describe('binance 驱动的 HTTP 状态', () => {
  it('usdm klines 429: fetchBars reject,status 归 rate-limit', async () => {
    const http = fakeHttp({ '/fapi/v1/klines': [] }, { '/fapi/v1/klines': 429 });
    const driver = createBinanceUsdmDriver(http, () => T0);
    const error = await settled(driver.fetchBars(barRequest('linear-usdt')));
    expect(statusOf(error)).toBe(429);
    expect(driver.classifyError(error)).toEqual({ kind: 'rate-limit', retryAfterMs: 60_000 });
  });

  it('usdm exchangeInfo 503: listInstruments reject,status 归 transient', async () => {
    const http = fakeHttp({ '/fapi/v1/exchangeInfo': { symbols: [] } }, { '/fapi/v1/exchangeInfo': 503 });
    const driver = createBinanceUsdmDriver(http, () => T0);
    const error = await settled(driver.listInstruments());
    expect(statusOf(error)).toBe(503);
    expect(driver.classifyError(error).kind).toBe('transient');
  });

  it('funding 429: fetchFunding reject,而不是返回空页', async () => {
    const http = fakeHttp({ '/fapi/v1/fundingRate': [] }, { '/fapi/v1/fundingRate': 429 });
    const source = createBinanceUsdmFunding(http, () => T0);
    const error = await settled(source.fetchFunding(fundingRequest));
    expect(statusOf(error)).toBe(429);
    expect(source.classifyError(error).kind).toBe('rate-limit');
  });

  it('spot exchangeInfo 429: listInstruments reject,而不是空名录', async () => {
    const http = fakeHttp({ '/api/v3/exchangeInfo': { symbols: [] } }, { '/api/v3/exchangeInfo': 429 });
    const driver = createBinanceSpotLakeDriver(http, () => T0);
    const error = await settled(driver.bars.listInstruments());
    expect(statusOf(error)).toBe(429);
    expect(driver.bars.classifyError(error).kind).toBe('rate-limit');
  });

  it('spot klines 500: fetchBars reject,而不是空页', async () => {
    const http = fakeHttp({ '/api/v3/klines': [] }, { '/api/v3/klines': 500 });
    const driver = createBinanceSpotLakeDriver(http, () => T0);
    const error = await settled(driver.bars.fetchBars(barRequest('spot')));
    expect(statusOf(error)).toBe(500);
    expect(driver.bars.classifyError(error).kind).toBe('transient');
  });
});
