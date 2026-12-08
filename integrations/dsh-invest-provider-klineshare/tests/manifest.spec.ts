import { describe, expect, it } from 'vitest';
import { klineShareManifests } from '../src/shared/manifest.ts';
import { auth } from './helpers.ts';

describe('klineshare manifest', () => {
  it('stock + etf，requiring a key', () => {
    const [manifest] = klineShareManifests(auth);
    expect(manifest!.id).toBe('klineshare');
    expect(manifest!.requiresApiKey).toBe(true);
    expect(manifest!.markets.map((market) => market.family)).toEqual(['stock', 'etf']);
    expect(manifest!.facets.history!.caps.timeframes).toContain('1d');
    expect(manifest!.facets.quote!.caps.markets).toEqual(['stock', 'etf']);
    expect(manifest!.facets.stream!.caps.markets).toEqual(['stock']);
  });
});
