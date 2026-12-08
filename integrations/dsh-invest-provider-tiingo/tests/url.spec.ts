// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { pricesUrl } from '../src/host/url.ts';

describe('pricesUrl', () => {
  it('分钟走 /iex 且带 resampleFreq 与 columns', () => {
    const url = new URL(pricesUrl({ symbol: 'AAPL', timeframe: '5m', from: Date.UTC(2026, 10, 20), to: Date.UTC(2026, 10, 25) }));
    expect(url.pathname).toBe('/iex/AAPL/prices');
    expect(url.searchParams.get('resampleFreq')).toBe('5min');
    expect(url.searchParams.get('columns')).toBe('open,high,low,close,volume');
    expect(url.searchParams.get('startDate')).toBe('2026-11-20');
  });

  it('日线走 /tiingo/daily 且不带 resampleFreq', () => {
    const url = new URL(pricesUrl({ symbol: 'AAPL', timeframe: '1d', from: Date.UTC(2026, 10, 20), to: Date.UTC(2026, 10, 25) }));
    expect(url.pathname).toBe('/tiingo/daily/AAPL/prices');
    expect(url.searchParams.get('resampleFreq')).toBeNull();
  });
});
