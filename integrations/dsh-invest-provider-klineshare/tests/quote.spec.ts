// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { klineShareQuote } from '../src/host/quote.ts';
import { auth, portOf } from './helpers.ts';

describe('klineshare quote', () => {
  it('stock realtime，change_percent 小数转百分数', async () => {
    const { port, seen } = portOf({
      success: true,
      data: [{ symbol: '600519.SS', price: 100, pre_close: 90, change_percent: 0.1111, turnover: 5000, timestamp: 1767571200000 }],
    });
    const result = await klineShareQuote(auth).quote([{ venue: 'klineshare', ticker: '600519.SS', market: 'stock' }], port);
    expect(result.rows[0]).toMatchObject({ price: 100, prevClose: 90, amount: 5000 });
    expect(result.rows[0]?.pct).toBeCloseTo(11.11);
    expect(seen[0]!.url).toContain('/v1/realtime');
  });

  it('ETF realtime 走专用路径，未命中进 missing', async () => {
    const { port, seen } = portOf({ success: true, data: { symbol: '510300.SS', price: 4.1, change_percent: 0.01 } });
    const result = await klineShareQuote(auth).quote([
      { venue: 'klineshare', ticker: '510300.SS', market: 'etf' },
      { venue: 'klineshare', ticker: '159915.SZ', market: 'etf' },
    ], port);
    expect(result.rows).toHaveLength(1);
    expect(result.missing).toHaveLength(1);
    expect(seen[0]!.url).toContain('/v1/etf/realtime');
  });
});
