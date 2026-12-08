// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { premiumDataOf, premiumFactsOf, premiumTickerOf } from '../src/client/premium-data.ts';

describe('premium dataset seam', () => {
  it('maps the ticker to the upstream symbol', () => {
    expect(premiumTickerOf('linear-usdt:BTC/USDT')).toBe('BTCUSDT');
    expect(premiumTickerOf('BTCUSDT')).toBe('BTCUSDT');
    expect(premiumTickerOf('BTC/USDT')).toBe('BTCUSDT');
    expect(premiumTickerOf('')).toBe('');
  });

  it('keeps the numeric fields and drops broken ones', () => {
    expect(premiumFactsOf({
      markPrice: '43194.9', indexPrice: '43193.9', fundingRate: '0.00008857',
      nextFundingTime: 1796515200000, last: 43180.8,
    })).toEqual({
      markPrice: 43194.9, indexPrice: 43193.9, fundingRate: 0.00008857,
      nextFundingTime: 1796515200000, last: 43180.8,
    });
    expect(premiumFactsOf({ markPrice: 'bad', fundingRate: '0.0001' })).toEqual({ fundingRate: 0.0001 });
    expect(premiumFactsOf(null)).toBeUndefined();
  });

  it('only accepts a data face with subscribe', () => {
    expect(premiumDataOf({ data: { subscribe: () => () => {} } })).toBeTypeOf('object');
    expect(premiumDataOf({ data: {} })).toBeUndefined();
    expect(premiumDataOf(undefined)).toBeUndefined();
  });
});
