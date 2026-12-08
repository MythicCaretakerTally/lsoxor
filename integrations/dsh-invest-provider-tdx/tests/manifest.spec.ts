import { describe, expect, it } from 'vitest';
import { TdxDays } from '../src/host/days.ts';
import { tdxVenue } from '../src/shared/manifest.ts';
import { isEquity, LAKE_CALENDAR } from '../src/shared/venue.ts';

function venue(): ReturnType<typeof tdxVenue> {
  return tdxVenue({ days: new TdxDays({ now: () => Date.now() }) });
}

describe('tdx venue manifest', () => {
  it('一个 stock 市场，裸 6 位股票代码', () => {
    const manifest = venue();
    expect(manifest.id).toBe('tdx');
    expect(manifest.markets.map((decl) => decl.family)).toEqual(['stock']);
    expect(manifest.marketType).toBe('stock');
    expect(manifest.assetClass).toBe('equity');
    expect(isEquity('600519')).toBe(true);
    expect(isEquity('510300')).toBe(false);
    expect(manifest.markets[0]?.clock?.holidays).toContain('2026-10-01');
  });

  it('五个切面：catalog / history / snapshot / lake / execution', () => {
    const facets = venue().facets;
    expect(Object.keys(facets).sort()).toEqual(['catalog', 'execution', 'history', 'lake', 'snapshot']);
    expect(facets.catalog?.caps.names).toBe(true);
    expect(facets.history?.caps).toMatchObject({
      timeframes: ['1d'], pageSize: 320, adjust: ['none'], planes: { stock: 'stock:cn' },
    });
    expect(facets.snapshot?.caps.markets).toBeUndefined();
    expect(facets.lake?.caps).toMatchObject({
      markets: ['stock'], kinds: ['trade'], weightPerMinute: 60,
    });
    expect(facets.lake?.caps.calendars?.stock).toBe(LAKE_CALENDAR);
    expect(facets.lake?.map).toEqual({ venue: 'tdx', marketType: 'stock' });
    expect(facets.lake?.create).toBeTypeOf('function');
  });
});
