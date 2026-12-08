// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { venueOfChartSymbol } from '../../../src/client/chart/prediction.ts';

describe('venueOfChartSymbol', () => {
  it('取第一个冒号前的小写 provider', () => {
    expect(venueOfChartSymbol('POLYMARKET:561974.1')).toBe('polymarket');
    expect(venueOfChartSymbol('BINANCE:BTCUSDT')).toBe('binance');
    expect(venueOfChartSymbol('BTCUSDT')).toBe('');
    expect(venueOfChartSymbol('CCXT.BYBIT:BTC/USDT:USDT')).toBe('ccxt.bybit');
  });
});
