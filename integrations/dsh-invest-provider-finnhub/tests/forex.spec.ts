// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { HistoryQuery } from 'dsh-invest';
import { marketKey } from 'dsh-invest/identity';
import { forexManifest } from '../src/shared/manifest.ts';
import { forexSymbolOf } from '../src/host/symbol.ts';
import { DAY, NOW, envAuth, openGate, portOf } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const manifest = forexManifest({ auth: envAuth('k'), gate: openGate(), base: BASE });

const query = (timeframe: HistoryQuery['series']['timeframe'], overrides: Partial<HistoryQuery> = {}): HistoryQuery => ({
  series: { venue: 'finnhub.forex', family: 'fx', symbol: 'OANDA:EUR_USD', timeframe },
  from: NOW - 5 * DAY,
  to: NOW,
  limit: 10,
  ...overrides,
});

describe('forex 语法', () => {
  it('裸对补 OANDA，带交易所原样', () => {
    expect(forexSymbolOf('eur_usd')).toBe('OANDA:EUR_USD');
    expect(forexSymbolOf('FXCM:EUR_USD')).toBe('FXCM:EUR_USD');
    expect(forexSymbolOf('BTC/USDT')).toBeUndefined();
    expect(forexSymbolOf('EUR')).toBeUndefined();
  });
});

describe('forexManifest', () => {
  it('fx 市场 + catalog + history', () => {
    expect(manifest.id).toBe('finnhub.forex');
    expect(manifest.markets[0]!.family).toBe('fx');
    expect(manifest.facets.catalog).toBeDefined();
    expect(manifest.facets.history!.caps.planes).toEqual({ fx: 'fx:global' });
  });

  it('目录按交易所逐家聚合', async () => {
    const fake = portOf((call) => {
      if (call.url.endsWith('/forex/exchange')) return { status: 200, body: ['OANDA', 'FXCM'] };
      const exchange = new URL(call.url).searchParams.get('exchange');
      return { status: 200, body: [{ symbol: 'EUR_USD', description: `EUR ${exchange}` }] };
    });
    const rows = await manifest.facets.catalog!.list(marketKey('fx'), fake.port);
    expect(fake.calls).toHaveLength(3);
    expect(fake.calls[0]!.url).toBe(`${BASE}/forex/exchange`);
    expect(fake.calls[1]!.url).toContain('exchange=OANDA');
    expect(rows.map((row) => row.ticker)).toEqual(['OANDA:EUR_USD', 'FXCM:EUR_USD']);
  });

  it('K 线走 forex/candle，日线折到 UTC 日', async () => {
    const seconds = Date.UTC(2026, 11, 1, 5) / 1000;
    const fake = portOf(() => ({ status: 200, body: { s: 'ok', t: [seconds], o: [1], h: [2], l: [0.5], c: [1.5], v: [10] } }));
    const page = await manifest.facets.history!.fetch(query('1d'), fake.port);
    expect(fake.calls[0]!.url).toContain('/forex/candle?');
    expect(fake.calls[0]!.url).toContain('resolution=D');
    expect(page.bars[0]!.eventTime).toBe(Date.UTC(2026, 11, 1));
  });
});
