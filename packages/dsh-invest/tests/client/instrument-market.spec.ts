// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from 'vitest';
import { marketOfTicker } from '../../src/client/instrument/market.ts';

describe('marketOfTicker', () => {
  test('显式市场键优先于 ticker 前缀', () => {
    // 结构 > 串：调用方声明了市场，就不要让旧写法把它顶掉。
    expect(marketOfTicker('inverse-btc:BTC/USDT', 'spot')).toEqual({
      ticker: 'BTC/USDT',
      family: 'spot',
    });
  });

  test('没有显式市场键时读 ticker 自带的前缀', () => {
    expect(marketOfTicker('linear-usdt:BTCUSDT')).toMatchObject({
      ticker: 'BTCUSDT',
      family: 'perp',
      contract: { margin: 'linear', settle: 'USDT' },
    });
  });

  test('结算段不是市场键，原样保留', () => {
    expect(marketOfTicker('BTC/USDT:USDT')).toEqual({ ticker: 'BTC/USDT:USDT' });
  });

  test('认不出的显式市场键回落到 ticker 前缀', () => {
    expect(marketOfTicker('spot:BTCUSDT', 'not-a-market')).toEqual({ ticker: 'BTCUSDT', family: 'spot' });
  });

  test('都没有时只返回裸 ticker', () => {
    expect(marketOfTicker('600519')).toEqual({ ticker: '600519' });
    expect(marketOfTicker('  ')).toEqual({ ticker: '  ' });
  });
});
