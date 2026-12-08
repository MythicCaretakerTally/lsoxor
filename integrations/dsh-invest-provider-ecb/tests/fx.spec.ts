// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { EgressPort, HistoryQuery } from 'dsh-invest';
import { ecbFxCatalogFacet } from '../src/host/fx-catalog.ts';
import { aggregateRateBars, ecbFxHistoryFacet } from '../src/host/fx-history.ts';
import { ecbFxAccepts, ECB_FX_PAIRS } from '../src/shared/fx.ts';

const CSV_HEADER = 'KEY,TIME_PERIOD,OBS_VALUE';

/** USD 每日参考汇率（1 欧元 = N 美元）。 */
const USD_CSV = [
  CSV_HEADER,
  'EXR.D.USD.EUR.SP00.A,2026-11-19,1.10',
  'EXR.D.USD.EUR.SP00.A,2026-11-20,1.20',
].join('\n');

/** JPY 每日参考汇率（1 欧元 = N 日元）。2026-11-20 缺失，用来测交叉盘取交集。 */
const JPY_CSV = [
  CSV_HEADER,
  'EXR.D.JPY.EUR.SP00.A,2026-11-19,165',
].join('\n');

function fakePort(bodies: Readonly<Record<string, string>>): {
  port: EgressPort;
  urls: string[];
} {
  const urls: string[] = [];
  return {
    urls,
    port: {
      async fetchJson(url: string) {
        urls.push(url);
        const currency = /EXR\/D\.([A-Z]{3})\.EUR\.SP00\.A/.exec(url)?.[1];
        const body = currency === undefined ? undefined : bodies[currency];
        return body === undefined
          ? { status: 404, body: 'not found' }
          : { status: 200, body };
      },
    },
  };
}

function query(symbol: string, timeframe: HistoryQuery['series']['timeframe'] = '1d'): HistoryQuery {
  return {
    series: { venue: 'ecb.fx', family: 'fx', symbol, timeframe },
    from: Date.parse('2026-11-01T00:00:00Z'),
    to: Date.parse('2026-11-30T00:00:00Z'),
    limit: 100,
  };
}

describe('ecb.fx 目录', () => {
  it('列出货币对，类型是外汇页签认的 forex', async () => {
    const rows = await ecbFxCatalogFacet().list('fx', fakePort({}).port);
    expect(rows).toHaveLength(ECB_FX_PAIRS.length);
    expect(rows.find((row) => row.ticker === 'EURUSD')).toMatchObject({
      type: 'forex',
      description: 'EUR / USD',
    });
    expect(rows.some((row) => row.ticker === 'USDJPY')).toBe(true);
  });

  it('白名单里的每个 ticker manifest 都认', () => {
    for (const pair of ECB_FX_PAIRS) expect(ecbFxAccepts(pair.ticker)).toBe(true);
    expect(ecbFxAccepts('BTCUSDT')).toBe(false);
  });
});

describe('ecb.fx 日线', () => {
  it('history 平面按源拆开，不和盘中外汇混组', () => {
    expect(ecbFxHistoryFacet().caps.planes).toEqual({ fx: 'fx:ecb' });
  });

  it('欧元直盘：一条上游序列，开高低收都取参考价', async () => {
    const fake = fakePort({ USD: USD_CSV });
    const page = await ecbFxHistoryFacet().fetch(query('EURUSD'), fake.port);
    expect(fake.urls).toHaveLength(1);
    expect(fake.urls[0]).toContain('EXR/D.USD.EUR.SP00.A');
    expect(fake.urls[0]).toContain('lastNObservations=100');
    expect(fake.urls[0]).toContain('startPeriod=2026-11-01');
    expect(page.bars).toHaveLength(2);
    expect(page.bars[0]).toMatchObject({ open: 1.1, high: 1.1, low: 1.1, close: 1.1 });
  });

  it('交叉盘：两条序列相除，日期取交集', async () => {
    const fake = fakePort({ USD: USD_CSV, JPY: JPY_CSV });
    const page = await ecbFxHistoryFacet().fetch(query('USDJPY'), fake.port);
    expect(fake.urls).toHaveLength(2);
    // 只有 11-19 两条序列都有值：165 / 1.10 = 150。
    expect(page.bars).toHaveLength(1);
    expect(page.bars[0]?.close).toBeCloseTo(150);
  });

  it('不认识的货币对、不支持的周期都拒绝', async () => {
    const facet = ecbFxHistoryFacet();
    await expect(facet.fetch(query('BTCUSDT'), fakePort({}).port)).rejects.toThrow();
    await expect(facet.fetch(query('EURUSD', '5m'), fakePort({ USD: USD_CSV }).port)).rejects.toThrow();
  });

  it('空体是合法空序列；429/404 能分类', async () => {
    const empty = await ecbFxHistoryFacet().fetch(query('EURUSD'), fakePort({ USD: '' }).port);
    expect(empty.bars).toEqual([]);

    const facet = ecbFxHistoryFacet();
    const rateLimited = {
      async fetchJson() { return { status: 429, body: '' }; },
    } as EgressPort;
    await expect(facet.fetch(query('EURUSD'), rateLimited)).rejects.toThrow();
    expect(facet.classifyError!(new Error('x'))).toBeUndefined();
  });
});

describe('周/月聚合', () => {
  const daily = [
    { eventTime: Date.parse('2026-11-19T00:00:00Z'), open: 1, high: 1, low: 1, close: 1 },
    { eventTime: Date.parse('2026-11-20T00:00:00Z'), open: 2, high: 2, low: 2, close: 2 },
    { eventTime: Date.parse('2026-11-23T00:00:00Z'), open: 3, high: 3, low: 3, close: 3 },
  ] as unknown as Parameters<typeof aggregateRateBars>[0];

  it('周线桶从周一开始，开=首、收=末、高低取极值、没有成交量', () => {
    const weekly = aggregateRateBars(daily, '1w');
    expect(weekly).toHaveLength(2);
    expect(weekly[0]).toMatchObject({ open: 1, high: 2, low: 1, close: 2 });
    expect(weekly[0]?.eventTime).toBe(Date.parse('2026-11-16T00:00:00Z'));
    expect(weekly[0]).not.toHaveProperty('volume');
  });

  it('月线桶从每月 1 日开始', () => {
    const monthly = aggregateRateBars(daily, '1M');
    expect(monthly).toHaveLength(1);
    expect(monthly[0]?.eventTime).toBe(Date.parse('2026-11-01T00:00:00Z'));
    expect(monthly[0]).toMatchObject({ open: 1, high: 3, low: 1, close: 3 });
  });
});
