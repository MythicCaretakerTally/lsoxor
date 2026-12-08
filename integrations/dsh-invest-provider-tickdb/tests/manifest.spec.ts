// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { tickDbManifests } from '../src/shared/manifest.ts';
import { auth } from './helpers.ts';

describe('tickdb manifest', () => {
  it('A 股单市场，需要 Key，带 ticker 推送', () => {
    const [manifest] = tickDbManifests(auth);
    expect(manifest!.id).toBe('tickdb');
    expect(manifest!.requiresApiKey).toBe(true);
    expect(manifest!.markets.map((market) => market.family)).toEqual(['stock']);
    expect(manifest!.facets.history!.caps.timeframes).toContain('4h');
    expect(manifest!.facets.stream!.caps.channels).toEqual(['ticker']);
  });
});
