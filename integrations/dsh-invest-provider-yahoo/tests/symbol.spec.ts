// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  yahooAccepts,
  yahooSymbolOf,
  yahooWorldIndexAccepts,
  yahooWorldIndexSymbolOf,
} from '../src/host/symbol.ts';

describe('yahooSymbolOf', () => {
  it('美股：剥前缀与 .US 后缀', () => {
    expect(yahooSymbolOf('us', 'AAPL')).toBe('AAPL');
    expect(yahooSymbolOf('us', 'YAHOO:AAPL')).toBe('AAPL');
    expect(yahooSymbolOf('us', 'AAPL.US')).toBe('AAPL');
    expect(yahooSymbolOf('us', 'BRK.B')).toBe('BRK.B');
  });

  it('美股：小写归一成大写（无歧义，用户怎么敲都行）', () => {
    expect(yahooSymbolOf('us', 'aapl')).toBe('AAPL');
  });

  it('港股：hk00700 补成 4 位再拼 .HK', () => {
    expect(yahooSymbolOf('hk', 'hk00700')).toBe('0700.HK');
    expect(yahooSymbolOf('hk', '0700.HK')).toBe('0700.HK');
    expect(yahooSymbolOf('hk', '00700.HK')).toBe('0700.HK');
  });

  it('港股：裸数字不猜交易所', () => {
    expect(yahooSymbolOf('hk', '0700')).toBeUndefined();
  });

  it('A 股：sh/sz 映射到 .SS/.SZ', () => {
    expect(yahooSymbolOf('cn', 'sh600519')).toBe('600519.SS');
    expect(yahooSymbolOf('cn', '600519.SS')).toBe('600519.SS');
    expect(yahooSymbolOf('cn', 'sz000001')).toBe('000001.SZ');
  });

  it('A 股：裸六位与北交所不认', () => {
    expect(yahooSymbolOf('cn', '600519')).toBeUndefined();
    expect(yahooSymbolOf('cn', 'bj920982')).toBeUndefined();
  });

  it('日股：Infoway 的 .JP 与 Yahoo 的 .T 都归一到 .T', () => {
    expect(yahooSymbolOf('jp', '7203.JP')).toBe('7203.T');
    expect(yahooSymbolOf('jp', '7203.T')).toBe('7203.T');
    expect(yahooSymbolOf('jp', 'jp7203')).toBe('7203.T');
    expect(yahooSymbolOf('jp', 'AAPL')).toBeUndefined();
  });

  it('印度股：.IN 走 NSE，.BO 保留 BSE', () => {
    expect(yahooSymbolOf('in', 'INFY.IN')).toBe('INFY.NS');
    expect(yahooSymbolOf('in', 'INFY.NS')).toBe('INFY.NS');
    expect(yahooSymbolOf('in', '500325.BO')).toBe('500325.BO');
    expect(yahooSymbolOf('in', 'INFY')).toBe('INFY.NS');
    expect(yahooSymbolOf('in', '500325')).toBeUndefined();
  });

  it('韩股/台股：缺省主板后缀，创业板后缀保留', () => {
    expect(yahooSymbolOf('kr', '005930')).toBe('005930.KS');
    expect(yahooSymbolOf('kr', '005930.KS')).toBe('005930.KS');
    expect(yahooSymbolOf('kr', '035720.KQ')).toBe('035720.KQ');
    expect(yahooSymbolOf('tw', '2330')).toBe('2330.TW');
    expect(yahooSymbolOf('tw', '2330.TW')).toBe('2330.TW');
    expect(yahooSymbolOf('tw', '6488.TWO')).toBe('6488.TWO');
  });
});

describe('yahooAccepts', () => {
  it('按市场只认归一化后的写法', () => {
    expect(yahooAccepts('us')('AAPL')).toBe(true);
    expect(yahooAccepts('hk')('0700.HK')).toBe(true);
    expect(yahooAccepts('cn')('600519.SS')).toBe(true);
    expect(yahooAccepts('cn')('AAPL')).toBe(false);
    expect(yahooAccepts('hk')('0700')).toBe(false);
    expect(yahooAccepts('jp')('7203.JP')).toBe(true);
    expect(yahooAccepts('in')('INFY.IN')).toBe(true);
    expect(yahooAccepts('kr')('005930.KS')).toBe(true);
    expect(yahooAccepts('tw')('2330.TW')).toBe(true);
  });
});

describe('yahooWorldIndexSymbolOf', () => {
  it('带地区后缀的全球指数映射到 Yahoo 符号', () => {
    expect(yahooWorldIndexSymbolOf('N225.JP')).toBe('^N225');
    expect(yahooWorldIndexSymbolOf('HSI.HK')).toBe('^HSI');
    expect(yahooWorldIndexSymbolOf('HSCEI.HK')).toBe('^HSCE');
    expect(yahooWorldIndexSymbolOf('GSPC.US')).toBe('^GSPC');
  });

  it('没有时钟后缀不认', () => {
    expect(yahooWorldIndexSymbolOf('N225')).toBeUndefined();
    expect(yahooWorldIndexSymbolOf('^N225')).toBeUndefined();
    expect(yahooWorldIndexAccepts('N225.JP')).toBe(true);
    expect(yahooWorldIndexAccepts('N225')).toBe(false);
  });
});
