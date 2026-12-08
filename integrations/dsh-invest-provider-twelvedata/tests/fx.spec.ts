import { describe, expect, it, vi } from 'vitest';
import type { EgressPort, HistoryQuery } from 'dsh-invest';
import { createTwelveAuth } from '../src/host/auth.ts';
import { forexPairsOf, twelveFxCatalogFacet } from '../src/host/fx-catalog.ts';
import { createTokenGate } from '../src/host/gate.ts';
import { twelveHistoryFacet } from '../src/host/venue.ts';
import { twelveFxSymbolOf, twelveFxTickerOf } from '../src/shared/fx.ts';

const NOW = Date.UTC(2026, 11, 11, 12);
const openGate = createTokenGate({ limit: 100, windowMs: 60_000, now: () => 0, waitMs: 0 });
const auth = { resolve: async () => 'k' };

function portOf(respond: () => { status: number; body: unknown }) {
  const calls: string[] = [];
  return {
    calls,
    port: { async fetchJson(url: string) { calls.push(url); return respond(); } } as EgressPort,
  };
}

function values(count: number): unknown {
  const rows = [];
  for (let index = 0; index < count; index += 1) {
    rows.push({
      datetime: new Date(NOW - (count - 1 - index) * 300_000).toISOString().slice(0, 19).replace('T', ' '),
      open: '1.1', high: '1.2', low: '1.0', close: '1.15',
    });
  }
  return { status: 'ok', values: rows };
}

const query = (symbol = 'EURUSD', timeframe: HistoryQuery['series']['timeframe'] = '5m'): HistoryQuery => ({
  series: { venue: 'twelvedata.fx', family: 'fx', symbol, timeframe },
  from: NOW - 1_800_000,
  to: NOW,
  limit: 2,
});

describe('twelveFxTickerOf / twelveFxSymbolOf', () => {
  it('EUR/USD、eur-usd 与 TWELVEDATA:EURUSD 归一成同一个 ticker', () => {
    expect(twelveFxTickerOf('EUR/USD')).toBe('EURUSD');
    expect(twelveFxTickerOf('eur-usd')).toBe('EURUSD');
    expect(twelveFxTickerOf('TWELVEDATA:EURUSD')).toBe('EURUSD');
    expect(twelveFxSymbolOf('EURUSD')).toBe('EUR/USD');
  });

  it('非六位货币对不接', () => {
    expect(twelveFxTickerOf('AAPL')).toBeUndefined();
    expect(twelveFxTickerOf('EUR/US')).toBeUndefined();
    expect(twelveFxTickerOf('')).toBeUndefined();
  });
});

describe('forexPairsOf / twelveFxCatalogFacet', () => {
  it('把 symbol 折成 ticker，并补 base/quote', () => {
    const rows = forexPairsOf({
      status: 'ok',
      data: [{ symbol: 'EUR/USD' }, { symbol: 'USD/CNY' }, { symbol: 'EUR/USD' }, { symbol: 'BAD' }],
    });
    expect(rows).toEqual([{ ticker: 'EURUSD' }, { ticker: 'USDCNY' }]);
  });

  it('目录请求带 Key，行形状是 fx', async () => {
    const fake = portOf(() => ({ status: 200, body: { status: 'ok', data: [{ symbol: 'EUR/USD' }] } }));
    const rows = await twelveFxCatalogFacet({ auth }).list('fx', fake.port);
    expect(fake.calls[0]).toContain('apikey=k');
    expect(rows).toEqual([{ ticker: 'EURUSD', base: 'EUR', quote: 'USD', description: 'EUR / USD', type: 'fx' }]);
  });

  it('上游 status:error 不折成空目录', async () => {
    await expect(twelveFxCatalogFacet({ auth }).list('fx', portOf(() => ({
      status: 200,
      body: { status: 'error', message: 'bad key' },
    })).port)).rejects.toThrow(/bad key/);
  });
});

describe('Twelve Data 外汇 history', () => {
  const facet = () => twelveHistoryFacet({
    auth,
    gate: openGate,
    now: () => NOW,
    symbolOf: twelveFxSymbolOf,
    label: 'twelvedata.fx',
    markets: ['fx'],
    planes: { fx: 'fx:twelvedata' },
  });

  it('caps 与平面是外汇的', () => {
    expect(facet().caps).toMatchObject({
      markets: ['fx'],
      timeframes: ['1m', '5m', '15m', '30m', '1h', '1d'],
      planes: { fx: 'fx:twelvedata' },
    });
  });

  it('上游 symbol 用 EUR/USD，留尾部 limit 根', async () => {
    const fake = portOf(() => ({ status: 200, body: values(5) }));
    const page = await facet().fetch(query(), fake.port);
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([NOW - 300_000, NOW]);
    expect(fake.calls[0]).toContain('symbol=EUR%2FUSD');
  });

  it('缺 Key 时给可操作错误', async () => {
    const bare = twelveHistoryFacet({
      auth: { resolve: async () => undefined },
      gate: openGate,
      now: () => NOW,
      symbolOf: twelveFxSymbolOf,
    });
    await expect(bare.fetch(query(), portOf(() => ({ status: 200, body: values(1) })).port))
      .rejects.toThrow(/TWELVEDATA_API_KEY/);
  });
});

describe('createTwelveAuth', () => {
  it('凭据缝优先于启动环境', async () => {
    const fromSeam = createTwelveAuth({
      environment: () => ({ TWELVEDATA_API_KEY: 'env-key' }),
      credentials: () => ({ resolve: async () => ({ value: 'seam-key' }) }) as never,
    });
    expect(await fromSeam.resolve(undefined)).toBe('seam-key');
  });

  it('凭据缝没有时落到启动环境', async () => {
    const fromEnv = createTwelveAuth({
      environment: () => ({ TWELVEDATA_API_KEY: 'env-key' }),
      credentials: () => ({ resolve: async () => undefined }) as never,
    });
    expect(await fromEnv.resolve(undefined)).toBe('env-key');
  });

  it('显式传入的 q.credentials 优先', async () => {
    const supplied = createTwelveAuth({
      environment: () => ({ TWELVEDATA_API_KEY: 'env-key' }),
      credentials: () => ({ resolve: async () => ({ value: 'seam-key' }) }) as never,
    });
    expect(await supplied.resolve({ TWELVEDATA_API_KEY: 'query-key' })).toBe('query-key');
  });
});
