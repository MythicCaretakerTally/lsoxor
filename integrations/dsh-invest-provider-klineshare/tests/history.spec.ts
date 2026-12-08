// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { klineShareHistory } from '../src/host/history.ts';
import { auth, portOf } from './helpers.ts';

const series = (family: 'stock' | 'etf', symbol: string, timeframe: '1d' | '1h') => ({
  venue: 'klineshare' as const,
  family,
  symbol,
  timeframe,
  adjust: 'none' as const,
});

describe('klineshare history', () => {
  it('日线用 date 生成 UTC 零点，按窗口裁剪并取尾部', async () => {
    const { port, seen } = portOf({
      success: true,
      fields: ['date', 'timestamp', 'open', 'high', 'low', 'close', 'volume', 'turnover'],
      symbols: {
        '600519.SS': [
          ['20260105', 1767571200, 10, 11, 9, 10.5, 100, 1050],
          ['20260106', 1767657600, 10.5, 12, 10, 11.5, 200, 2300],
        ],
      },
    });
    const page = await klineShareHistory(auth).fetch({
      series: series('stock', '600519.SS', '1d'),
      from: Date.UTC(2026, 0, 6),
      to: Date.UTC(2026, 0, 6, 23, 59),
      limit: 10,
    }, port);
    expect(page.bars).toHaveLength(1);
    expect(page.bars[0]).toMatchObject({ open: 10.5, close: 11.5, volume: 200 });
    expect(new Date(page.bars[0]!.eventTime).toISOString()).toBe('2026-01-06T00:00:00.000Z');
    expect(seen[0]!.headers?.['X-API-Key']).toBe('test-key');
    expect(seen[0]!.url).toContain('/v2/kline');
    expect(seen[0]!.url).toContain('period=86400');
  });

  it('ETF 走 /v2/etf/kline', async () => {
    const { port, seen } = portOf({ success: true, fields: ['date', 'open', 'high', 'low', 'close'], symbols: { '510300.SS': [] } });
    await klineShareHistory(auth).fetch({
      series: series('etf', '510300.SS', '1d'), limit: 5,
    }, port);
    expect(seen[0]!.url).toContain('/v2/etf/kline');
  });
});
