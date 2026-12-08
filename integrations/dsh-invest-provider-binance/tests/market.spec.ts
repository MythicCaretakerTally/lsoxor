import { describe, expect, it } from 'vitest';
import {
  INVERSE_MARKET,
  LINEAR_MARKET,
  SPOT_MARKET,
  binanceCoinmInstrument,
  binanceCoinmSymbol,
  marketOfSeries,
} from '../src/shared/market.ts';

describe('binanceCoinmSymbol / binanceCoinmInstrument', () => {
  it('ccxt 写法 ↔ DAPI 符号', () => {
    expect(binanceCoinmSymbol('BTC/USD:BTC')).toBe('BTCUSD_PERP');
    expect(binanceCoinmSymbol('BTC/USD:BTC-250328')).toBe('BTCUSD_250328');
    expect(binanceCoinmSymbol('BTCUSD_PERP')).toBe('BTCUSD_PERP');
    expect(binanceCoinmInstrument('BTCUSD_PERP')).toBe('BTC/USD:BTC');
    expect(binanceCoinmInstrument('BTCUSD_250328')).toBe('BTC/USD:BTC-250328');
  });

  it('认不出的符号不编造 base/quote', () => {
    expect(binanceCoinmInstrument('WEIRD')).toBe('WEIRD');
    expect(binanceCoinmSymbol('')).toBe('');
  });
});

describe('marketOfSeries', () => {
  /*
   * 结构化 family/contract 是调用方对「这次读哪个市场」的声明，ticker 形状不能顶掉
   * 它：现货与 USDⓈ-M 用同一个 `BTCUSDT`，按形状只会永远读成现货。
   */
  it('结构化 family/contract 决定市场', () => {
    expect(marketOfSeries({ family: 'perp', contract: { margin: 'linear' } }))
      .toBe(LINEAR_MARKET);
    expect(marketOfSeries({ family: 'perp', contract: { margin: 'inverse' } }))
      .toBe(INVERSE_MARKET);
    expect(marketOfSeries({ family: 'spot' })).toBe(SPOT_MARKET);
  });

  it('签名只收 family/contract：ticker 形状没有入口，市场不会退化成按串猜', () => {
    expect(marketOfSeries({ family: 'perp' })).toBe(LINEAR_MARKET);
    expect(marketOfSeries({ family: 'spot' })).toBe(SPOT_MARKET);
    expect(marketOfSeries({ family: 'future', contract: { margin: 'linear', settle: 'USDT' } })).toBe(SPOT_MARKET);
  });
});
