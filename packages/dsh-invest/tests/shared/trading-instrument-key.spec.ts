// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from 'vitest';
import { instrumentKeyOf, instrumentLabelOf } from '../../src/shared/trading/types.ts';

describe('instrumentKeyOf', () => {
  test('同一 ticker 不同市场不同键', () => {
    expect(instrumentKeyOf({ venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' }))
      .not.toBe(instrumentKeyOf({ venue: 'binance', market: 'spot', ticker: 'BTC/USDT:USDT' }));
  });

  test('venue、市场与分隔符参与规范键', () => {
    expect(instrumentKeyOf({ venue: 'BINANCE', ticker: 'BTC/USDT:USDT' }))
      .toBe('binance\u0000\u0000BTCUSDTUSDT');
    expect(instrumentKeyOf({ venue: 'coinbase', ticker: 'BTC-USD' }))
      .toBe('coinbase\u0000\u0000BTCUSD');
  });
});

describe('instrumentLabelOf', () => {
  test('多市场 venue 的标签带上市场键，现货与永续不再同名', () => {
    expect(instrumentLabelOf({ venue: 'binance', market: 'spot', ticker: 'BTC/USDT' }))
      .toBe('binance:spot:BTC/USDT');
    expect(instrumentLabelOf({ venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT' }))
      .not.toBe(instrumentLabelOf({ venue: 'binance', market: 'spot', ticker: 'BTC/USDT' }));
  });

  test('没有市场轴时保持 venue:ticker', () => {
    expect(instrumentLabelOf({ venue: 'tencent', ticker: '600519' })).toBe('tencent:600519');
  });
});
