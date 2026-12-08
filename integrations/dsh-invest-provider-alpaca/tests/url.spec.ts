import { describe, expect, it } from 'vitest';
import { barsUrl } from '../src/host/url.ts';

describe('barsUrl', () => {
  it('RFC3339 窗口、raw、iex、limit', () => {
    const url = new URL(barsUrl({
      symbol: 'AAPL', timeframe: '5m',
      from: Date.UTC(2026, 10, 20, 14, 30), to: Date.UTC(2026, 10, 25, 21, 0), limit: 5000,
    }));
    expect(url.pathname).toBe('/v2/stocks/AAPL/bars');
    expect(url.searchParams.get('timeframe')).toBe('5Min');
    expect(url.searchParams.get('start')).toBe('2026-11-20T14:30:00.000Z');
    expect(url.searchParams.get('adjustment')).toBe('raw');
    expect(url.searchParams.get('feed')).toBe('iex');
    expect(url.searchParams.get('limit')).toBe('5000');
  });

  it('1h → 1Hour，1d → 1Day', () => {
    const hour = new URL(barsUrl({ symbol: 'A', timeframe: '1h', from: 0, to: 86_400_000, limit: 1 }));
    expect(hour.searchParams.get('timeframe')).toBe('1Hour');
    const day = new URL(barsUrl({ symbol: 'A', timeframe: '1d', from: 0, to: 86_400_000, limit: 1 }));
    expect(day.searchParams.get('timeframe')).toBe('1Day');
  });
});
