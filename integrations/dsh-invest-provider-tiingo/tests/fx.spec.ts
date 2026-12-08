// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { EgressPort, HistoryQuery } from 'dsh-invest';
import { fxRowsOf, tiingoFxCatalogFacet } from '../src/host/fx-catalog.ts';
import { createTokenGate } from '../src/host/gate.ts';
import { tiingoFxHistoryFacet } from '../src/host/fx-history.ts';
import { tiingoFxSymbolOf, tiingoFxTickerOf } from '../src/shared/fx.ts';

const NOW = Date.UTC(2026, 11, 11, 12);
const openGate = createTokenGate({ limit: 100, windowMs: 60_000, now: () => 0, waitMs: 0 });
const auth = {
  headers: (supplied?: Readonly<Record<string, string>>) => ({
    Authorization: `Token ${supplied?.['TIINGO_API_KEY'] ?? 'k'}`,
  }),
};

function portOf(respond: () => { status: number; body: unknown }) {
  const calls: { url: string; headers?: Record<string, string> }[] = [];
  return {
    calls,
    port: {
      async fetchJson(url: string, init?: { headers?: Record<string, string> }) {
        calls.push({ url, ...(init?.headers === undefined ? {} : { headers: { ...init.headers } }) });
        return respond();
      },
    } as EgressPort,
  };
}

function body(count: number): unknown {
  const rows = [];
  for (let index = 0; index < count; index += 1) {
    rows.push({
      date: new Date(NOW - (count - 1 - index) * 300_000).toISOString(),
      ticker: 'eurusd',
      open: 1.1, high: 1.2, low: 1.0, close: 1.15,
    });
  }
  return rows;
}

const query = (symbol = 'EURUSD', timeframe: HistoryQuery['series']['timeframe'] = '5m'): HistoryQuery => ({
  series: { venue: 'tiingo.fx', family: 'fx', symbol, timeframe },
  from: NOW - 1_800_000,
  to: NOW,
  limit: 2,
});

describe('tiingoFxTickerOf / tiingoFxSymbolOf', () => {
  it('EUR/USD、eur-usd 与 TIINGO:EURUSD 归一成同一个 ticker', () => {
    expect(tiingoFxTickerOf('EUR/USD')).toBe('EURUSD');
    expect(tiingoFxTickerOf('eur-usd')).toBe('EURUSD');
    expect(tiingoFxTickerOf('TIINGO:EURUSD')).toBe('EURUSD');
    expect(tiingoFxSymbolOf('EURUSD')).toBe('eurusd');
  });

  it('非六位货币对不接', () => {
    expect(tiingoFxTickerOf('AAPL')).toBeUndefined();
    expect(tiingoFxTickerOf('EUR/US')).toBeUndefined();
    expect(tiingoFxTickerOf('')).toBeUndefined();
  });
});

describe('fxRowsOf / tiingoFxCatalogFacet', () => {
  it('只保留三位 ISO 货币对，丢掉指数/商品', () => {
    expect(fxRowsOf([
      { ticker: 'eurusd', baseCurrency: 'eur', quoteCurrency: 'usd' },
      { ticker: 'us100usd', baseCurrency: 'us100', quoteCurrency: 'usd' },
      { ticker: 'usdcny', baseCurrency: 'usd', quoteCurrency: 'cny' },
      { ticker: 'eurusd', baseCurrency: 'eur', quoteCurrency: 'usd' },
    ])).toEqual([
      { ticker: 'EURUSD', base: 'EUR', quote: 'USD' },
      { ticker: 'USDCNY', base: 'USD', quote: 'CNY' },
    ]);
  });

  it('目录请求带 Token header，行形状是 fx', async () => {
    const fake = portOf(() => ({
      status: 200,
      body: [{ ticker: 'eurusd', baseCurrency: 'eur', quoteCurrency: 'usd' }],
    }));
    const rows = await tiingoFxCatalogFacet({ auth }).list('fx', fake.port);
    expect(fake.calls[0]!.url).toBe('https://api.tiingo.com/tiingo/fx');
    expect(fake.calls[0]!.headers?.['Authorization']).toBe('Token k');
    expect(rows).toEqual([{ ticker: 'EURUSD', base: 'EUR', quote: 'USD', description: 'EUR / USD', type: 'fx' }]);
  });

  it('凭据缝里的 Key 优先于启动环境', async () => {
    const fake = portOf(() => ({ status: 200, body: [] }));
    const seam = { resolve: async () => ({ value: 'seam-key' }) };
    await tiingoFxCatalogFacet({ auth, credentials: () => seam as never }).list('fx', fake.port);
    expect(fake.calls[0]!.headers?.['Authorization']).toBe('Token seam-key');
  });

  it('缺 Key 时给可操作错误', async () => {
    await expect(tiingoFxCatalogFacet({ auth: { headers: () => undefined } }).list('fx', portOf(() => ({ status: 200, body: [] })).port))
      .rejects.toThrow(/TIINGO_API_KEY/);
  });
});

describe('tiingoFxHistoryFacet', () => {
  const facet = () => tiingoFxHistoryFacet({ auth, gate: openGate, now: () => NOW });

  it('caps 与平面是外汇的', () => {
    expect(facet().caps).toEqual({
      markets: ['fx'],
      timeframes: ['5m', '1h', '1d'],
      pageSize: 5000,
      adjust: ['none'],
      notCoveredStatus: [404],
      planes: { fx: 'fx:tiingo' },
    });
  });

  it('上游 ticker 用小写，带 resampleFreq，留尾部 limit 根', async () => {
    const fake = portOf(() => ({ status: 200, body: body(5) }));
    const page = await facet().fetch(query(), fake.port);
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([NOW - 300_000, NOW]);
    expect(fake.calls[0]!.url).toContain('/tiingo/fx/eurusd/prices?');
    expect(fake.calls[0]!.url).toContain('resampleFreq=5min');
  });

  it('日线时间戳落到 UTC 零点且不带成交量', async () => {
    const fake = portOf(() => ({
      status: 200,
      body: [{ date: '2026-12-10T00:00:00.000Z', ticker: 'eurusd', open: 1.1, high: 1.2, low: 1.0, close: 1.15 }],
    }));
    const page = await facet().fetch({
      series: { venue: 'tiingo.fx', family: 'fx', symbol: 'EURUSD', timeframe: '1d' },
      from: Date.UTC(2026, 11, 1),
      to: NOW,
      limit: 10,
    }, fake.port);
    expect(page.bars[0]!.eventTime).toBe(Date.UTC(2026, 11, 10));
    expect(page.bars[0]!.volume).toBeUndefined();
    expect(fake.calls[0]!.url).toContain('resampleFreq=1day');
  });

  it('缺 Key 时给可操作错误', async () => {
    const bare = tiingoFxHistoryFacet({ auth: { headers: () => undefined }, gate: openGate, now: () => NOW });
    await expect(bare.fetch(query(), portOf(() => ({ status: 200, body: body(1) })).port))
      .rejects.toThrow(/TIINGO_API_KEY/);
  });

  it('错误分类', () => {
    expect(facet().classifyError!(new Error('HTTP 429'))).toBe('rate-limited');
    expect(facet().classifyError!(new Error('HTTP 401'))).toBe('not-covered');
  });
});
