// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { chartUrl, retentionMsOf } from '../src/host/url.ts';

const DAY = 86_400_000;

describe('retentionMsOf', () => {
  it('按上游保留期给档位', () => {
    expect(retentionMsOf('1m')).toBe(7 * DAY);
    expect(retentionMsOf('5m')).toBe(60 * DAY);
    expect(retentionMsOf('1h')).toBe(60 * DAY);
    expect(retentionMsOf('1d')).toBeUndefined();
  });
});

describe('chartUrl', () => {
  const to = Date.UTC(2026, 10, 25, 12);

  it('右端 +1s，起点原样（夹取在 venue 里按 now 做）', () => {
    const url = new URL(chartUrl({ symbol: '600519.SS', timeframe: '1m', from: to - 30 * DAY, to }));
    expect(url.origin).toBe('https://query1.finance.yahoo.com');
    expect(url.pathname).toBe('/v8/finance/chart/600519.SS');
    expect(url.searchParams.get('interval')).toBe('1m');
    expect(Number(url.searchParams.get('period1'))).toBe(Math.floor((to - 30 * DAY) / 1000));
    expect(Number(url.searchParams.get('period2'))).toBe(Math.floor((to + 1000) / 1000));
    expect(url.searchParams.get('includePrePost')).toBe('false');
  });

  it('日线起点原样', () => {
    const from = Date.UTC(2000, 0, 1);
    const url = new URL(chartUrl({ symbol: 'AAPL', timeframe: '1d', from, to }));
    expect(Number(url.searchParams.get('period1'))).toBe(Math.floor(from / 1000));
  });

  it('符号里的特殊字符要编码', () => {
    const url = chartUrl({ symbol: 'BRK/B', timeframe: '1d', from: to - DAY, to });
    expect(url).toContain('chart/BRK%2FB');
  });
});
