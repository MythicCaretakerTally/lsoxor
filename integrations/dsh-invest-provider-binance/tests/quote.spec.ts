// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { snapshotRowOf } from '../src/shared/manifest.ts';

const TICKER = {
  ticker: 'BTCUSDT',
  price: 10,
  changePct: 1,
  quoteVolume: 100,
  open: 9,
  high: 11,
  low: 8,
  prevClose: 9.5,
  volume: 5,
};

describe('binance snapshotRowOf', () => {
  it('只映射请求到的字段', () => {
    expect(snapshotRowOf({ venue: 'binance', ticker: 'BTC/USDT', market: 'spot' }, TICKER as never, new Set(['open', 'high', 'low', 'prev-close', 'volume']), 7))
      .toEqual({
        venue: 'binance',
        ticker: 'BTC/USDT',
        market: 'spot',
        price: 10,
        prevClose: 9.5,
        pct: 1,
        amount: 100,
        volume: 5,
        cells: { open: 9, high: 11, low: 8 },
        timestamp: 7,
      });
  });

  it('没有请求就不带 cells/prevClose/volume', () => {
    expect(snapshotRowOf({ venue: 'binance', ticker: 'BTC/USDT', market: 'spot' }, TICKER as never, new Set(), 7)).toEqual({
      venue: 'binance',
      ticker: 'BTC/USDT',
      market: 'spot',
      price: 10,
      pct: 1,
      amount: 100,
      timestamp: 7,
    });
  });
});
