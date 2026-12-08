// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { tickDbQuote } from '../src/host/quote.ts';
import { auth, portOf } from './helpers.ts';

describe('tickdb quote', () => {
  it('last_price / prev_close / 百分数 / 成交额', async () => {
    const { port, seen } = portOf({
      code: 0,
      message: 'success',
      data: [{ symbol: '600519.SH', last_price: '1300', prev_close: '1280', price_change_percent_24h: '1.56', quote_volume_24h: '100000', timestamp: 1767571200000 }],
    });
    const result = await tickDbQuote(auth).quote([{ venue: 'tickdb', ticker: '600519.SH', market: 'stock' }], port);
    expect(result.rows[0]).toMatchObject({ price: 1300, prevClose: 1280, pct: 1.56, amount: 100000 });
    expect(seen[0]!.url).toContain('/v1/market/ticker');
  });
});
