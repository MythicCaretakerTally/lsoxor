// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * A 股代码归一化:哪一位决定交易所,以及为什么 `000001` 不是上证指数。
 * @module tests/symbol
 */

import { describe, expect, it } from 'vitest';
import { tencentAshareSymbolOf, tencentEtfSymbolOf, tencentHkSymbolOf, tencentSymbolOf, tencentTradableSymbolOf } from '../src/host/symbol.ts';

describe('tencentSymbolOf', () => {
  it.each([
    ['600519', 'sh600519'],
    ['SH600519', 'sh600519'],
    ['sh600519', 'sh600519'],
    ['000001', 'sz000001'],
    ['300750', 'sz300750'],
    ['002594', 'sz002594'],
    ['430047', 'bj430047'],
    ['830799', 'bj830799'],
    ['920982', 'bj920982'],
    ['900901', 'sh900901'],
  ])('%s → %s', (raw, expected) => {
    expect(tencentSymbolOf(raw)).toBe(expected);
  });

  it('92 号段先于裸 9 判断:920982 是北交所,900901 仍是沪 B', () => {
    expect(tencentSymbolOf('920982')).toBe('bj920982');
    expect(tencentSymbolOf('920002')).toBe('bj920002');
    expect(tencentSymbolOf('900901')).toBe('sh900901');
  });

  it('显式前缀优先:sh000001 是上证指数,不是平安银行', () => {
    expect(tencentSymbolOf('sh000001')).toBe('sh000001');
    expect(tencentSymbolOf('000001')).toBe('sz000001');
  });

  it('去掉空白', () => {
    expect(tencentSymbolOf('  SH600519 ')).toBe('sh600519');
  });

  it.each(['', '   ', 'BTCUSDT', '60051', '6005199', 'sz600519x', 'sh60051', '12345678', '123456', '234567'])(
    '不是 A 股代码:%s',
    (raw) => {
      expect(tencentSymbolOf(raw)).toBeUndefined();
    },
  );

  it('港股 5 位代码（hk00700）按显式前缀透传', () => {
    expect(tencentSymbolOf('hk00700')).toBe('hk00700');
    expect(tencentSymbolOf('HK00700')).toBe('hk00700');
    expect(tencentSymbolOf('hk700')).toBeUndefined();
  });
});

describe('按市场拆分的代码', () => {
  it('A 股归一化排除港股', () => {
    expect(tencentAshareSymbolOf('600519')).toBe('sh600519');
    expect(tencentAshareSymbolOf('sh000001')).toBe('sh000001');
    expect(tencentAshareSymbolOf('hk00700')).toBeUndefined();
  });

  it('港股只认 hk + 5 位', () => {
    expect(tencentHkSymbolOf('hk00700')).toBe('hk00700');
    expect(tencentHkSymbolOf('HK09988')).toBe('hk09988');
    expect(tencentHkSymbolOf('600519')).toBeUndefined();
    expect(tencentHkSymbolOf('hk700')).toBeUndefined();
  });
});


describe('etf 与可交易符号', () => {
  it('场内基金裸代码按 5/1 段补交易所', () => {
    expect(tencentEtfSymbolOf('510050')).toBe('sh510050');
    expect(tencentEtfSymbolOf('513100')).toBe('sh513100');
    expect(tencentEtfSymbolOf('159915')).toBe('sz159915');
    expect(tencentEtfSymbolOf('sh510300')).toBe('sh510300');
    expect(tencentEtfSymbolOf('00700')).toBeUndefined();
  });

  it('行情归一同时认股票与场内基金', () => {
    expect(tencentTradableSymbolOf('600519')).toBe('sh600519');
    expect(tencentTradableSymbolOf('000001')).toBe('sz000001');
    expect(tencentTradableSymbolOf('510050')).toBe('sh510050');
    expect(tencentTradableSymbolOf('159915')).toBe('sz159915');
    expect(tencentTradableSymbolOf('700.HK')).toBeUndefined();
  });
});
