// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { tickDbHistory } from '../src/host/history.ts';
import { auth, portOf } from './helpers.ts';

describe('tickdb history', () => {
  it('klines 转 Bar，日线对齐 UTC 零点', async () => {
    const { port, seen } = portOf({
      code: 0,
      message: 'success',
      data: {
        klines: [{ time: Date.UTC(2026, 0, 5), open: '10', high: '11', low: '9', close: '10.5', volume: '100', quote_volume: '1050' }],
      },
    });
    const page = await tickDbHistory(auth).fetch({
      series: { venue: 'tickdb', family: 'stock', symbol: '600519.SH', timeframe: '1d', adjust: 'none' },
      from: Date.UTC(2026, 0, 1),
      to: Date.UTC(2026, 0, 10),
      limit: 10,
    }, port);
    expect(page.bars).toHaveLength(1);
    expect(new Date(page.bars[0]!.eventTime).toISOString()).toBe('2026-01-05T00:00:00.000Z');
    expect(seen[0]!.url).toContain('/v1/market/kline');
    expect(seen[0]!.url).toContain('interval=1d');
    expect(seen[0]!.headers?.['X-API-Key']).toBe('test-key');
  });

  it('1h 映射成 1h', async () => {
    const { port, seen } = portOf({ code: 0, data: { klines: [] } });
    await tickDbHistory(auth).fetch({
      series: { venue: 'tickdb', family: 'stock', symbol: '600519.SH', timeframe: '1h', adjust: 'none' }, limit: 5,
    }, port);
    expect(seen[0]!.url).toContain('interval=1h');
  });
});
