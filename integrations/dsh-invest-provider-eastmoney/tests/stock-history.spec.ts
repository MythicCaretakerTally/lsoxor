/**
 * 港美股个股 history：市场号、美股按交易所探测、缓存与错误分类。
 */

import { beforeEach, describe, expect, it } from 'vitest';
import type { EgressPort, HistoryQuery, Resolution } from 'dsh-invest';
import {
  eastmoneyOverseasHistoryFacet,
  resetOverseasMarketCache,
} from '../src/host/stock-history.ts';

/** 记录 URL 的出站面；`byMarket` 决定哪个市场号有数据。 */
function fakePort(byMarket: Readonly<Record<number, unknown>>) {
  const urls: string[] = [];
  return {
    urls,
    port: {
      async fetchJson(url: string) {
        urls.push(url);
        const secid = new URL(url).searchParams.get('secid') ?? '';
        const market = Number(secid.split('.')[0]);
        const body = byMarket[market] ?? { rc: 0, data: null };
        return { status: 200, body };
      },
    } as EgressPort,
  };
}

/** 一个日线查询。 */
function query(kind: 'hk' | 'us', symbol: string, timeframe: Resolution = '1d'): HistoryQuery {
  return {
    series: { venue: kind === 'hk' ? 'eastmoney.hk.stock' : 'eastmoney.us.stock', family: 'stock', symbol, timeframe },
    from: Date.parse('2026-11-01T00:00:00Z'),
    to: Date.parse('2026-11-30T00:00:00Z'),
    limit: 10,
  };
}

/** 一个分钟窗口查询。 */
function minuteQuery(kind: 'hk' | 'us', symbol: string, timeframe: Resolution): HistoryQuery {
  return {
    series: { venue: kind === 'hk' ? 'eastmoney.hk.stock' : 'eastmoney.us.stock', family: 'stock', symbol, timeframe },
    from: Date.parse('2026-11-25T09:30:00+08:00'),
    to: Date.parse('2026-11-25T15:00:00+08:00'),
    limit: 10,
  };
}

const BODY = {
  rc: 0,
  data: { klines: ['2026-11-19,100,110,111,99,1000,2000', '2026-11-20,110,120,121,109,1200,2400'] },
};

/** 分钟 K 线(港股 5–60 分钟)。 */
const MINUTE_KLINE = {
  rc: 0,
  data: { klines: ['2026-11-25 09:35,100,101,102,99,10,20'] },
};

/** `trends2` 的一分钟序列。 */
const TRENDS = {
  rc: 0,
  data: {
    trends: [
      '2026-11-25 09:30,100,101,102,99,10,20,100.5',
      '2026-11-25 09:31,101,102,103,100,11,21,101.5',
    ],
  },
};

beforeEach(() => {
  resetOverseasMarketCache();
});

describe('eastmoney 港美股个股 history', () => {
  it('港股走 116.<code>', async () => {
    const fake = fakePort({ 116: BODY });
    const page = await eastmoneyOverseasHistoryFacet('hk').fetch(query('hk', '00700'), fake.port);
    expect(fake.urls[0]).toContain('secid=116.00700');
    expect(page.bars).toHaveLength(2);
    expect(page.bars[1]).toMatchObject({ open: 110, high: 121, low: 109, close: 120, volume: 1200 });
  });

  it('美股依次探测 105/106/107，命中后记住市场号', async () => {
    const fake = fakePort({ 106: BODY });
    const facet = eastmoneyOverseasHistoryFacet('us');
    const page = await facet.fetch(query('us', 'baba'), fake.port);
    expect(page.bars).toHaveLength(2);
    expect(fake.urls.map((url) => new URL(url).searchParams.get('secid'))).toEqual(['105.BABA', '106.BABA']);

    // 第二次直接命中 106，不再试 105。
    const again = fakePort({ 106: BODY });
    await facet.fetch(query('us', 'BABA'), again.port);
    expect(again.urls.map((url) => new URL(url).searchParams.get('secid'))).toEqual(['106.BABA']);
  });

  it('三个市场号都没有数据时抛错；坏代码直接拒绝', async () => {
    const facet = eastmoneyOverseasHistoryFacet('us');
    await expect(facet.fetch(query('us', 'NOPE'), fakePort({}).port)).rejects.toThrow();
    await expect(eastmoneyOverseasHistoryFacet('hk').fetch(query('hk', 'AAPL'), fakePort({}).port))
      .rejects.toThrow();
    await expect(facet.fetch(query('us', '00700'), fakePort({}).port)).rejects.toThrow();
  });

  it('429 分类 rate-limited', async () => {
    const facet = eastmoneyOverseasHistoryFacet('us');
    expect(facet.classifyError!(new Error('东方财富美股 K 线返回 HTTP 429。'))).toBe('rate-limited');
  });
});

describe('eastmoney 港美股分钟', () => {
  it('周期表按市场分开:港股有 5–60 分钟,美股只有日/周/月', () => {
    expect(eastmoneyOverseasHistoryFacet('hk').caps.timeframes)
      .toEqual(['1m', '5m', '15m', '30m', '1h', '1d', '1w', '1M']);
    expect(eastmoneyOverseasHistoryFacet('us').caps.timeframes)
      .toEqual(['1m', '1d', '1w', '1M']);
  });

  it('港股 5m 走 kline 的 klt=5', async () => {
    const fake = fakePort({ 116: MINUTE_KLINE });
    const page = await eastmoneyOverseasHistoryFacet('hk').fetch(
      minuteQuery('hk', '00700', '5m'),
      fake.port,
    );
    const url = new URL(fake.urls[0]!);
    expect(url.pathname).toBe('/api/qt/stock/kline/get');
    expect(url.searchParams.get('secid')).toBe('116.00700');
    expect(url.searchParams.get('klt')).toBe('5');
    expect(url.searchParams.get('fqt')).toBe('0');
    expect(page.bars).toHaveLength(1);
    expect(page.bars[0]!.eventTime).toBe(Date.parse('2026-11-25T09:35:00+08:00'));
  });

  it('美股问 5m 在请求前就拒绝(上游没有美股分钟 K 线)', async () => {
    const fake = fakePort({ 105: MINUTE_KLINE });
    await expect(eastmoneyOverseasHistoryFacet('us').fetch(
      minuteQuery('us', 'AAPL', '5m'),
      fake.port,
    )).rejects.toThrow(/不支持周期/);
    expect(fake.urls).toEqual([]);
  });

  it('1m 走 trends2,港股直接 116', async () => {
    const fake = fakePort({ 116: TRENDS });
    const page = await eastmoneyOverseasHistoryFacet('hk').fetch(
      minuteQuery('hk', '00700', '1m'),
      fake.port,
    );
    const url = new URL(fake.urls[0]!);
    expect(url.pathname).toBe('/api/qt/stock/trends2/get');
    expect(url.searchParams.get('secid')).toBe('116.00700');
    expect(Number(url.searchParams.get('ndays'))).toBeGreaterThanOrEqual(1);
    expect(page.bars.map((bar) => bar.close)).toEqual([101, 102]);
  });

  it('1m 的美股同样要探测市场号,命中后记住', async () => {
    const facet = eastmoneyOverseasHistoryFacet('us');
    const first = fakePort({ 106: TRENDS });
    const page = await facet.fetch(minuteQuery('us', 'baba', '1m'), first.port);
    expect(page.bars).toHaveLength(2);
    expect(first.urls.map((url) => new URL(url).searchParams.get('secid')))
      .toEqual(['105.BABA', '106.BABA']);

    const again = fakePort({ 106: TRENDS });
    await facet.fetch(minuteQuery('us', 'BABA', '1m'), again.port);
    expect(again.urls.map((url) => new URL(url).searchParams.get('secid'))).toEqual(['106.BABA']);
  });

  it('窗口内没有交易日是合法空页,不是错误', async () => {
    const hk = await eastmoneyOverseasHistoryFacet('hk')
      .fetch(query('hk', '00700'), fakePort({ 116: { rc: 0, data: { klines: [] } } }).port);
    expect(hk).toEqual({ bars: [] });

    const us = await eastmoneyOverseasHistoryFacet('us')
      .fetch(query('us', 'AAPL'), fakePort({
        105: { rc: 0, data: { klines: [] } },
        106: { rc: 0, data: { klines: [] } },
        107: { rc: 0, data: { klines: [] } },
      }).port);
    expect(us).toEqual({ bars: [] });
  });

  it('429 在探测中途直接抛,不换下一个市场号', async () => {
    const urls: string[] = [];
    const port = {
      async fetchJson(url: string) {
        urls.push(url);
        return { status: 429, body: {} };
      },
    } as EgressPort;
    const facet = eastmoneyOverseasHistoryFacet('us');
    await expect(facet.fetch(minuteQuery('us', 'AAPL', '1m'), port)).rejects.toThrow(/HTTP 429/);
    expect(urls).toHaveLength(1);
  });
});
