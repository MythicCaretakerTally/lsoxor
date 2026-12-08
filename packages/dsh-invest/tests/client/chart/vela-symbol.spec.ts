// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { detailTargetOfVelaSymbol, instrumentOfVelaSymbol, tickerOfVelaSymbol } from '../../../src/client/chart/vela-symbol.ts';

describe('Vela 标的适配器', () => {
  it('把 Vela 串拆成结构化标的', () => {
    expect(instrumentOfVelaSymbol('BINANCE:linear-usdt:BTC/USDT:USDT')).toEqual({
      venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT',
    });
    expect(instrumentOfVelaSymbol('tencent:000002')).toEqual({ venue: 'tencent', ticker: '000002' });
    expect(instrumentOfVelaSymbol('600519')).toBeUndefined();
  });

  it('ticker 只取最后一段', () => {
    expect(tickerOfVelaSymbol('polymarket:prediction:559652')).toBe('559652');
    expect(tickerOfVelaSymbol('BTC/USDT:USDT')).toBe('BTC/USDT:USDT');
  });

  it('详情目标只给结构字段，页面键由详情层派生', () => {
    expect(detailTargetOfVelaSymbol('tencent:stock:600519')).toEqual({
      venue: 'tencent', market: 'stock', ticker: '600519',
    });
  });
});
