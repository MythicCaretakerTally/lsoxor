// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { tickerRowOf } from '../src/shared/manifest.ts';

const TICKER = {
  last: 10,
  percentage: 1.5,
  quoteVolume: 100,
  baseVolume: 5,
  previousClose: 9.8,
  open: 9.9,
  high: 10.2,
  low: 9.7,
  timestamp: 7,
};

describe('ccxt tickerRowOf', () => {
  it('只映射请求到的字段', () => {
    expect(tickerRowOf({ venue: 'ccxt.okx', ticker: 'BTC/USDT' }, TICKER, new Set(['open', 'high', 'low', 'prev-close', 'volume'])))
      .toEqual({
        venue: 'ccxt.okx',
        ticker: 'BTC/USDT',
        price: 10,
        prevClose: 9.8,
        pct: 1.5,
        amount: 100,
        volume: 5,
        cells: { open: 9.9, high: 10.2, low: 9.7 },
        timestamp: 7,
      });
  });

  it('没有请求就不带 cells/prevClose/volume', () => {
    expect(tickerRowOf({ venue: 'ccxt.okx', ticker: 'BTC/USDT' }, TICKER, new Set())).toEqual({
      venue: 'ccxt.okx',
      ticker: 'BTC/USDT',
      price: 10,
      pct: 1.5,
      amount: 100,
      timestamp: 7,
    });
  });
});
