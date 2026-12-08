// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { paperLakeSymbolsOf } from '../../../src/host/trading/paper-symbol.ts';

describe('paperLakeSymbolsOf', () => {
  it('A 股同时给出大小写与交易所前缀的候选', () => {
    expect(paperLakeSymbolsOf({ exchange: 'sh', ticker: '600519' }))
      .toEqual(['600519', 'sh600519', 'SH600519']);
    expect(paperLakeSymbolsOf({ exchange: 'binance', ticker: 'BTCUSDT' }))
      .toEqual(['BTCUSDT', 'btcusdt']);
    expect(paperLakeSymbolsOf({ exchange: 'polymarket', ticker: '0xAbC' }))
      .toEqual(['0xAbC', '0XABC', '0xabc']);
  });

  it('前缀只对 A 股/港股 exchange 生效', () => {
    expect(paperLakeSymbolsOf({ exchange: 'coinbase', ticker: 'BTCUSDT' })).not.toContain('coinbaseBTCUSDT');
    expect(paperLakeSymbolsOf({ exchange: 'bj', ticker: '430047' })).toContain('bj430047');
  });

  it('空 ticker 没有候选', () => {
    expect(paperLakeSymbolsOf({ exchange: 'sh', ticker: '' })).toEqual([]);
  });
});
