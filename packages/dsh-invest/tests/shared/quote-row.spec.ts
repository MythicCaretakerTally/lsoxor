import { describe, expect, test } from 'vitest';
import { quoteRowOf } from '../../src/shared/invest/quote.ts';
import { instrumentRefKey } from '../../src/shared/invest/identity.ts';

describe('quoteRowOf', () => {
  test('结构化行直接归一,key 由 venue/market/ticker 拼出', () => {
    expect(quoteRowOf({ venue: 'binance', ticker: 'BTCUSDT', market: 'linear-usdt' })).toEqual({
      key: instrumentRefKey({ venue: 'binance', ticker: 'BTCUSDT', market: 'linear-usdt' }),
      venue: 'binance',
      ticker: 'BTCUSDT',
      market: 'linear-usdt',
    });
  });

  test('unified symbol 自带的结算段原样保留', () => {
    // `BTC/USDT:USDT` 的第二个冒号是结算币，不是市场段：ticker 整串保留。
    expect(quoteRowOf({ venue: 'binance', ticker: 'BTC/USDT:USDT' })).toEqual({
      key: instrumentRefKey({ venue: 'binance', ticker: 'BTC/USDT:USDT' }),
      venue: 'binance',
      ticker: 'BTC/USDT:USDT',
    });
  });

  test('裸 ticker 直接用整串当 ticker', () => {
    expect(quoteRowOf({ venue: 'binance', ticker: 'BTC/USDT' })).toEqual({
      key: instrumentRefKey({ venue: 'binance', ticker: 'BTC/USDT' }),
      venue: 'binance',
      ticker: 'BTC/USDT',
    });
  });

  test('key 归一化 venue/market 的大小写与空白,行本身保留输入值', () => {
    const row = quoteRowOf({ venue: ' BINANCE ', ticker: 'BTCUSDT', market: ' LINEAR-USDT ' });
    expect(row?.key).toBe('binance\u0000linear-usdt\u0000BTCUSDT');
    expect(row?.venue).toBe('BINANCE');
    expect(row?.market).toBe('LINEAR-USDT');
  });

  test('缺 venue 或 ticker 时返回 undefined', () => {
    expect(quoteRowOf({ venue: '', ticker: 'BTC/USDT' })).toBeUndefined();
    expect(quoteRowOf({ venue: 'binance', ticker: '  ' })).toBeUndefined();
  });
});
