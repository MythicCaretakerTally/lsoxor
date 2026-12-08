// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `sina.futures` 的日线切面：JSONP 解析、内外盘键名、周/月聚合与窗口。
 */

import { describe, expect, it } from 'vitest';
import type { EgressPort, HistoryQuery } from 'dsh-invest';
import {
  aggregateBars,
  bucketEndOf,
  parseJsonpArray,
  sinaFuturesHistoryFacet,
} from '../src/host/futures-history.ts';
import { sinaFuturesHistoryOf } from '../src/shared/futures.ts';

/** 造一个记录 URL 的出站面。 */
function fakePort(body: unknown) {
  const urls: string[] = [];
  return {
    urls,
    port: {
      async fetchJson(url: string) {
        urls.push(url);
        return { status: 200, body };
      },
    } as EgressPort,
  };
}

/** 内盘 JSONP（键是 d/o/h/l/c/v）。 */
const INNER = `/*<script>location.href='//sina.com';</script>*/\nvar _dsh=([{"d":"2026-11-19","o":"109.9","h":"110.1","l":"109.8","c":"110.0","v":"1000"},{"d":"2026-11-20","o":"110.0","h":"110.4","l":"109.9","c":"110.3","v":"1500"}]);`;

/** 外盘 JSONP（键是 date/open/...）。 */
const GLOBAL = `/*<script>location.href='//sina.com';</script>*/\nvar _dsh=([{"date":"2026-11-19","open":"4000","high":"4100","low":"3990","close":"4080","volume":"0"},{"date":"2026-11-20","open":"4080","high":"4120","low":"4050","close":"4100","volume":"30"}]);`;

/** 一个日线查询。 */
function query(symbol: string, timeframe: HistoryQuery['series']['timeframe'] = '1d'): HistoryQuery {
  return {
    series: { venue: 'sina.futures', family: 'stock', symbol, timeframe },
    from: Date.parse('2026-11-01T00:00:00Z'),
    to: Date.parse('2026-11-30T00:00:00Z'),
    limit: 100,
  };
}

describe('parseJsonpArray', () => {
  it('剥掉上游反爬脚本，取数组正文', () => {
    expect(parseJsonpArray(INNER)).toHaveLength(2);
    expect(() => parseJsonpArray('不是文本')).toThrow();
  });
});

describe('sina.futures history', () => {
  it('内盘走 InnerFuturesNewService，键名 d/o/h/l/c 被认出来', async () => {
    const fake = fakePort(INNER);
    const page = await sinaFuturesHistoryFacet().fetch(query('au'), fake.port);
    expect(fake.urls[0]).toContain('InnerFuturesNewService.getDailyKLine?symbol=AU0');
    expect(page.bars).toHaveLength(2);
    expect(page.bars[1]).toMatchObject({ open: 110, high: 110.4, low: 109.9, close: 110.3, volume: 1500 });
  });

  it('外盘走 GlobalFuturesService，键名 date/open/... 被认出来', async () => {
    const fake = fakePort(GLOBAL);
    const page = await sinaFuturesHistoryFacet().fetch(query('gc'), fake.port);
    expect(fake.urls[0]).toContain('GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=GC');
    expect(page.bars[1]).toMatchObject({ open: 4080, high: 4120, low: 4050, close: 4100, volume: 30 });
  });

  it('不认识的品种、不支持的周期都抛错', async () => {
    await expect(sinaFuturesHistoryFacet().fetch(query('518880'), fakePort(INNER).port)).rejects.toThrow();
    const facet = sinaFuturesHistoryFacet();
    await expect(facet.fetch(query('au', '5m'), fakePort(INNER).port)).rejects.toThrow();
  });

  it('429 分类 rate-limited', async () => {
    const port = { async fetchJson() { return { status: 429, body: '' }; } } as EgressPort;
    const facet = sinaFuturesHistoryFacet();
    await expect(facet.fetch(query('au'), port)).rejects.toThrow();
    expect(facet.classifyError!(new Error('新浪期货 K 线返回 HTTP 429。'))).toBe('rate-limited');
  });
});

describe('期货周/月聚合', () => {
  const daily = [
    { eventTime: Date.parse('2026-11-19T00:00:00Z'), open: 10, high: 12, low: 9, close: 11, volume: 100 },
    { eventTime: Date.parse('2026-11-20T00:00:00Z'), open: 11, high: 13, low: 10, close: 12, volume: 200 },
    { eventTime: Date.parse('2026-11-23T00:00:00Z'), open: 12, high: 15, low: 11, close: 14, volume: 300 },
  ] as unknown as Parameters<typeof aggregateBars>[0];

  it('周线：桶起点是周一，open 首根、close 末根、高低取极值、量求和', () => {
    const weekly = aggregateBars(daily, 'W');
    expect(weekly).toHaveLength(2);
    expect(weekly[0]).toMatchObject({ open: 10, high: 13, low: 9, close: 12, volume: 300 });
    expect(weekly[0]?.eventTime).toBe(Date.parse('2026-11-16T00:00:00Z'));
  });

  it('桶右端是下一个周期起点', () => {
    expect(bucketEndOf(Date.parse('2026-11-16T00:00:00Z'), 'W')).toBe(Date.parse('2026-11-23T00:00:00Z'));
    expect(bucketEndOf(Date.parse('2026-11-01T00:00:00Z'), 'M')).toBe(Date.parse('2026-12-01T00:00:00Z'));
  });
});

describe('symbol table', () => {
  it('外盘与内盘指向不同服务，ETF 不在表里', () => {
    expect(sinaFuturesHistoryOf('a50')).toMatchObject({ service: 'global', symbol: 'CHA50CFD', type: 'futures' });
    expect(sinaFuturesHistoryOf('T')).toMatchObject({ service: 'inner', symbol: 'T0', type: 'futures' });
    expect(sinaFuturesHistoryOf('xau')).toMatchObject({ service: 'global', symbol: 'XAU', type: 'commodity' });
    expect(sinaFuturesHistoryOf('hsif')).toMatchObject({ service: 'global', symbol: 'HSI' });
    expect(sinaFuturesHistoryOf('518880')).toBeUndefined();
  });
});
