import { describe, expect, it } from 'vitest';
import type { EgressPort, HistoryQuery } from 'dsh-invest';
import type { FmpAuth } from '../src/host/auth.ts';
import { fmpFxCatalogFacet, fxRowsOf } from '../src/host/fx-catalog.ts';
import { fmpFxHistoryFacet } from '../src/host/fx-history.ts';
import { fmpFxSymbolOf } from '../src/shared/fx.ts';
import { fakeHttp } from './helpers.ts';

const auth = { resolve: async () => 'test-key' } as unknown as FmpAuth;

function query(timeframe: HistoryQuery['series']['timeframe'], from: number, to: number): HistoryQuery {
  return {
    series: { venue: 'fmp.fx', family: 'fx', symbol: 'EURUSD', timeframe },
    from,
    to,
    limit: 100,
  };
}

describe('fmpFxSymbolOf', () => {
  it('EUR/USD、eur-usd 与 FMP:EURUSD 归一成同一个 ticker', () => {
    expect(fmpFxSymbolOf('EUR/USD')).toBe('EURUSD');
    expect(fmpFxSymbolOf('eur-usd')).toBe('EURUSD');
    expect(fmpFxSymbolOf('FMP:EURUSD')).toBe('EURUSD');
  });

  it('非六位货币对不接', () => {
    expect(fmpFxSymbolOf('AAPL')).toBeUndefined();
    expect(fmpFxSymbolOf('EUR/US')).toBeUndefined();
    expect(fmpFxSymbolOf('')).toBeUndefined();
  });
});

describe('fxRowsOf / fmpFxCatalogFacet', () => {
  it('只保留 symbol 与 from/to 一致的六位代码', () => {
    expect(fxRowsOf([
      { symbol: 'EURUSD', fromCurrency: 'EUR', toCurrency: 'USD' },
      { symbol: 'EURUSD', fromCurrency: 'EUR', toCurrency: 'USD' },
      { symbol: 'XAGRUB', fromCurrency: 'XAG', toCurrency: 'RUB' },
      { symbol: 'BAD', fromCurrency: 'BAD', toCurrency: '' },
    ])).toEqual([
      { ticker: 'EURUSD', base: 'EUR', quote: 'USD' },
      { ticker: 'XAGRUB', base: 'XAG', quote: 'RUB' },
    ]);
  });

  it('目录走 forex-list，Key 只在头里', async () => {
    const fake = fakeHttp(() => ({
      status: 200,
      body: [{ symbol: 'EURUSD', fromCurrency: 'EUR', toCurrency: 'USD', fromName: 'Euro', toName: 'US Dollar' }],
    }));
    const rows = await fmpFxCatalogFacet({ auth, base: 'https://example.test' })
      .list('fx', { fetchJson: fake.http } as unknown as EgressPort);
    expect(fake.calls[0]!.url).toBe('https://example.test/forex-list');
    expect(fake.calls[0]!.headers['apikey']).toBe('test-key');
    expect(fake.calls[0]!.url).not.toContain('test-key');
    expect(rows).toEqual([{ ticker: 'EURUSD', base: 'EUR', quote: 'USD', description: 'EUR / USD', type: 'fx' }]);
  });

  it('缺 Key 时给可操作错误', async () => {
    const bare = { resolve: async () => { throw new Error('FMP 缺少 API Key'); } } as unknown as FmpAuth;
    await expect(fmpFxCatalogFacet({ auth: bare })
      .list('fx', { fetchJson: fakeHttp(() => ({ status: 200, body: [] })).http } as unknown as EgressPort))
      .rejects.toThrow(/缺少 API Key/);
  });
});

describe('fmpFxHistoryFacet', () => {
  const facet = () => fmpFxHistoryFacet({ auth, base: 'https://example.test' });

  it('caps 是外汇日 / 周 / 月，平面独立', () => {
    expect(facet().caps).toEqual({
      markets: ['fx'],
      timeframes: ['1d', '1w', '1M'],
      pageSize: 5000,
      adjust: ['none'],
      notCoveredStatus: [404],
      planes: { fx: 'fx:fmp' },
    });
  });

  it('日线走 EOD，按 UTC 日界返回', async () => {
    const fake = fakeHttp(() => ({
      status: 200,
      body: [
        { symbol: 'EURUSD', date: '2026-12-09', open: 1.1, high: 1.2, low: 1.0, close: 1.15 },
        { symbol: 'EURUSD', date: '2026-12-10', open: 1.15, high: 1.25, low: 1.05, close: 1.2 },
      ],
    }));
    const page = await facet().fetch(
      query('1d', Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 11)),
      { fetchJson: fake.http } as unknown as EgressPort,
    );
    expect(fake.calls[0]!.url).toContain('/historical-price-eod/full?');
    expect(fake.calls[0]!.headers['apikey']).toBe('test-key');
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([Date.UTC(2026, 11, 9), Date.UTC(2026, 11, 10)]);
    expect(page.bars[1]).toMatchObject({ open: 1.15, high: 1.25, low: 1.05, close: 1.2 });
  });

  it('周线由日线按 ISO 周聚合', async () => {
    const rows = [
      { date: '2026-12-07', close: 1.10 }, // 周一
      { date: '2026-12-08', close: 1.20 },
      { date: '2026-12-11', close: 1.15 }, // 周五
      { date: '2026-12-14', close: 1.30 }, // 下周一
    ].map(({ date, close }) => ({
      symbol: 'EURUSD', date, open: close - 0.01, high: close + 0.02, low: close - 0.02, close,
    }));
    const fake = fakeHttp(() => ({ status: 200, body: rows }));
    const page = await facet().fetch(
      query('1w', Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 20)),
      { fetchJson: fake.http } as unknown as EgressPort,
    );
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([Date.UTC(2026, 11, 7), Date.UTC(2026, 11, 14)]);
    expect(page.bars[0]).toMatchObject({ open: 1.09, high: 1.22, low: 1.08, close: 1.15 });
  });

  it('不支持的周期在发请求前拒绝', async () => {
    const fake = fakeHttp(() => ({ status: 200, body: [] }));
    await expect(facet().fetch(
      query('5m', Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 11)),
      { fetchJson: fake.http } as unknown as EgressPort,
    )).rejects.toMatchObject({ code: 'not-covered' });
    expect(fake.calls).toHaveLength(0);
  });
});
