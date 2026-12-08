// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { aggsUrl } from '../src/host/url.ts';

describe('aggsUrl', () => {
  it('拼 multiplier/timespan 与日期区间，参数不撒谎', () => {
    const url = new URL(aggsUrl({
      ticker: 'AAPL', timeframe: '5m',
      from: Date.UTC(2026, 10, 20), to: Date.UTC(2026, 10, 25),
      limit: 5000, apiKey: 'k',
    }));
    expect(url.pathname).toBe('/v2/aggs/ticker/AAPL/range/5/minute/2026-11-20/2026-11-25');
    expect(url.searchParams.get('adjusted')).toBe('false');
    expect(url.searchParams.get('sort')).toBe('asc');
    expect(url.searchParams.get('limit')).toBe('5000');
    expect(url.searchParams.get('apiKey')).toBe('k');
  });

  it('1h → 1/hour，1d → 1/day', () => {
    const hour = new URL(aggsUrl({ ticker: 'A', timeframe: '1h', from: 0, to: 86_400_000, limit: 1, apiKey: 'k' }));
    expect(hour.pathname).toContain('/range/1/hour/');
    const day = new URL(aggsUrl({ ticker: 'A', timeframe: '1d', from: 0, to: 86_400_000, limit: 1, apiKey: 'k' }));
    expect(day.pathname).toContain('/range/1/day/');
  });
});
