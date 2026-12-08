// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { seriesUrl } from '../src/host/url.ts';

describe('seriesUrl', () => {
  it('interval 映射、UTC 时区、窗口与 outputsize', () => {
    const url = new URL(seriesUrl({
      symbol: 'AAPL', timeframe: '5m',
      from: Date.UTC(2026, 10, 20, 14, 30), to: Date.UTC(2026, 10, 25, 21, 0),
      limit: 500, apiKey: 'k',
    }));
    expect(url.pathname).toBe('/time_series');
    expect(url.searchParams.get('interval')).toBe('5min');
    expect(url.searchParams.get('timezone')).toBe('UTC');
    expect(url.searchParams.get('outputsize')).toBe('500');
    expect(url.searchParams.get('start_date')).toBe('2026-11-20T14:30:00Z');
    expect(url.searchParams.get('apikey')).toBe('k');
  });

  it('1h → 1h，1d → 1day', () => {
    const hour = new URL(seriesUrl({ symbol: 'A', timeframe: '1h', from: 0, to: 86_400_000, limit: 1, apiKey: 'k' }));
    expect(hour.searchParams.get('interval')).toBe('1h');
    const day = new URL(seriesUrl({ symbol: 'A', timeframe: '1d', from: 0, to: 86_400_000, limit: 1, apiKey: 'k' }));
    expect(day.searchParams.get('interval')).toBe('1day');
  });
});
