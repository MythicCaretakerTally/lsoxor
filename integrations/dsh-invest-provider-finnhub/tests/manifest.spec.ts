// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { openGate } from './helpers.ts';
import { finnhubManifests } from '../src/shared/manifest.ts';

const auth = { environment: () => ({ FINNHUB_API_KEY: 'k' }) };

describe('finnhubManifests', () => {
  it('三个 venue，caps 与切面固定', () => {
    const manifests = finnhubManifests({ auth, gate: openGate() });
    expect(manifests.map((one) => one.id)).toEqual(['finnhub', 'finnhub.forex', 'finnhub.crypto']);
    const manifest = manifests[0]!;
    expect(manifest.assetClass).toBe('equity');
    expect(manifest.marketType).toBe('stock');
    expect(manifest.requiresApiKey).toBe(true);
    expect(manifest.markets.map((one) => one.family)).toEqual(['stock']);
    expect(manifest.markets[0]!.clock?.timezone).toBe('America/New_York');
    expect(manifest.markets[0]!.clock?.holidays).toContain('2026-12-25');

    expect(manifest.facets.history!.caps).toEqual({
      timeframes: ['1m', '5m', '15m', '30m', '1h', '1d', '1w', '1M'],
      pageSize: 5000,
      adjust: ['none'],
      planes: { stock: 'stock:us' },
    });
    expect(manifest.facets.catalog!.caps).toMatchObject({ names: true });
    expect(manifest.facets.quote!.caps).toEqual({ markets: ['stock'], batch: 50 });
    expect(manifest.facets.detail!.caps).toEqual({ sections: ['news', 'announcements', 'profile'], planes: ['stock:us'] });
    expect(manifest.facets.detail!.accepts({ venue: 'finnhub', symbol: 'AAPL' })).toBe(true);
    expect(manifest.facets.detail!.accepts({ venue: 'fmp', symbol: 'AAPL' })).toBe(false);
  });

  it('标的语法只收美股代码', () => {
    const symbols = finnhubManifests({ auth, gate: openGate() })[0]!.markets[0]!.symbols;
    const matches = (symbols as { matches: (symbol: string) => boolean }).matches;
    expect(matches('AAPL')).toBe(true);
    expect(matches('BRK.B')).toBe(true);
    expect(matches('FINNHUB:aapl')).toBe(true);
    expect(matches('600519')).toBe(false);
    expect(matches('BTC/USDT')).toBe(false);
  });
});
