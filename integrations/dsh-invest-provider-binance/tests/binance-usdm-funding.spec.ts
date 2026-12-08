import { describe, expect, it } from 'vitest';
import type { FetchJson } from 'dsh-invest';
import { createBinanceUsdmFunding } from '../src/host/binance-usdm-funding.ts';
import { fakeHttp } from './helpers.ts';

const T0 = Date.UTC(2025, 0, 1, 0, 0, 0);
const EIGHT_HOURS = 8 * 3_600_000;
const NOW = T0 + 30 * 24 * 3_600_000;

const key = { venue: 'binance', marketType: 'linear-usdt', symbol: 'BTCUSDT' };

const requestOf = (limit: number) => ({ key, from: 0, to: NOW, limit });

describe('binance usdm funding 驱动', () => {
  it('fundingTime 映射成 eventTime，fundingRate 变数字，markPrice 可选', async () => {
    const http = fakeHttp({
      '/fapi/v1/fundingRate': [
        { symbol: 'BTCUSDT', fundingTime: T0, fundingRate: '0.00010000' },
        { symbol: 'BTCUSDT', fundingTime: T0 + EIGHT_HOURS, fundingRate: '-0.00025000', markPrice: '100.5' },
      ],
    });
    const source = createBinanceUsdmFunding(http, () => NOW);
    const page = await source.fetchFunding(requestOf(1000));

    expect(source.id).toBe('binance');
    expect(source.marketTypes).toEqual(['linear-usdt']);
    expect(page.records).toEqual([
      { eventTime: T0, fundingRate: 0.0001 },
      { eventTime: T0 + EIGHT_HOURS, fundingRate: -0.00025, markPrice: 100.5 },
    ]);
    expect(page.nextFrom).toBeUndefined();
  });

  it('URL 带 symbol/startTime/endTime/limit', async () => {
    const http = fakeHttp({ '/fapi/v1/fundingRate': [] });
    await createBinanceUsdmFunding(http, () => NOW).fetchFunding(requestOf(9999));

    const url = new URL(http.urls[0] ?? '');
    expect(url.origin + url.pathname).toBe('https://fapi.binance.com/fapi/v1/fundingRate');
    expect(url.searchParams.get('symbol')).toBe('BTCUSDT');
    expect(url.searchParams.get('startTime')).toBe('0');
    expect(url.searchParams.get('endTime')).toBe(String(NOW));
    // fapi 的 fundingRate 上限是 1000。
    expect(url.searchParams.get('limit')).toBe('1000');
  });

  it('跳过坏行（缺字段 / 非有限数 / 非对象），markPrice 坏掉只丢字段', async () => {
    const http = fakeHttp({
      '/fapi/v1/fundingRate': [
        { fundingTime: T0, fundingRate: '0.0001' },
        { fundingTime: T0 + 1, fundingRate: 'oops' },
        { fundingTime: T0 + 2 },
        { fundingTime: 'x', fundingRate: '0.0003' },
        { fundingRate: '0.0004' },
        { fundingTime: 0, fundingRate: '0.0005' },
        null,
        'not-an-object',
        { fundingTime: T0 + EIGHT_HOURS, fundingRate: '0.0006', markPrice: 'n/a' },
      ],
    });
    const page = await createBinanceUsdmFunding(http, () => NOW).fetchFunding(requestOf(1000));

    expect(page.records).toEqual([
      { eventTime: T0, fundingRate: 0.0001 },
      { eventTime: T0 + EIGHT_HOURS, fundingRate: 0.0006 },
    ]);
  });

  it('满页才给 nextFrom，且是最后一条 eventTime + 1', async () => {
    const rows = [
      { fundingTime: T0, fundingRate: '0.0001' },
      { fundingTime: T0 + EIGHT_HOURS, fundingRate: '0.0002' },
    ];
    const full = createBinanceUsdmFunding(fakeHttp({ '/fapi/v1/fundingRate': rows }), () => NOW);
    expect((await full.fetchFunding(requestOf(2))).nextFrom).toBe(T0 + EIGHT_HOURS + 1);

    const short = createBinanceUsdmFunding(fakeHttp({ '/fapi/v1/fundingRate': rows.slice(0, 1) }), () => NOW);
    expect((await short.fetchFunding(requestOf(2))).nextFrom).toBeUndefined();
  });

  it('结算时刻还没到的记录不入湖', async () => {
    const http = fakeHttp({
      '/fapi/v1/fundingRate': [
        { fundingTime: T0, fundingRate: '0.0001' },
        { fundingTime: T0 + EIGHT_HOURS, fundingRate: '0.0002' },
      ],
    });
    const page = await createBinanceUsdmFunding(http, () => T0 + 1).fetchFunding(requestOf(1000));
    expect(page.records).toEqual([{ eventTime: T0, fundingRate: 0.0001 }]);
  });

  it('classifyError 复用 Binance 三分类', async () => {
    const source = createBinanceUsdmFunding(fakeHttp({}), () => NOW);
    expect(source.classifyError(Object.assign(new Error('429'), { status: 429 })))
      .toEqual({ kind: 'rate-limit', retryAfterMs: 60_000 });
    expect(source.classifyError(Object.assign(new Error('502'), { status: 502 })).kind).toBe('transient');
    expect(source.classifyError(new Error('bad')).kind).toBe('fatal');
  });

  it('非数组响应当作空页', async () => {
    const http: FetchJson = async () => ({ status: 200, body: { code: -1121, msg: 'Invalid symbol.' } });
    const page = await createBinanceUsdmFunding(http, () => NOW).fetchFunding(requestOf(1000));
    expect(page.records).toEqual([]);
    expect(page.nextFrom).toBeUndefined();
  });
});
