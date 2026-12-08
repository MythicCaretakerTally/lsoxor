// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { detailTargetOf, sameDetailTarget } from '../../src/client/instrument/target.ts';

describe('detailTargetOf', () => {
  it('只归一三个身份字段，不派生串', () => {
    expect(detailTargetOf({ venue: 'binance', ticker: 'BTC/USDT', market: 'linear-usdt' }))
      .toEqual({ venue: 'binance', ticker: 'BTC/USDT', market: 'linear-usdt' });
    expect(detailTargetOf({ venue: 'binance', ticker: 'BTCUSDT', market: '' }))
      .toEqual({ venue: 'binance', ticker: 'BTCUSDT' });
  });

  it('没有 venue 时只留 ticker', () => {
    expect(detailTargetOf({ ticker: ' BK1325 ' })).toEqual({ ticker: 'BK1325' });
  });

  it('同一身份的不同写法比较不看页面键', () => {
    expect(sameDetailTarget({ venue: 'binance', ticker: 'BTCUSDT' }, { venue: 'binance', ticker: 'BTCUSDT', name: 'BTC' })).toBe(true);
    expect(sameDetailTarget({ venue: 'binance', ticker: 'BTCUSDT' }, { venue: 'binance', ticker: 'BTCUSDT', market: 'spot' })).toBe(false);
  });
});
