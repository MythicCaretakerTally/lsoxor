// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 代码归一化:只做大小写与形状,不猜交易所。
 * @module tests/symbol
 */

import { describe, expect, it } from 'vitest';
import { fmpSymbolOf } from '../src/host/symbol.ts';

describe('fmpSymbolOf', () => {
  it('大小写不敏感,统一大写', () => {
    expect(fmpSymbolOf('aapl')).toBe('AAPL');
    expect(fmpSymbolOf('  Msft ')).toBe('MSFT');
  });

  it('点号与连字符是合法代码(BRK.B / BRK-B)', () => {
    expect(fmpSymbolOf('BRK.B')).toBe('BRK.B');
    expect(fmpSymbolOf('brk-b')).toBe('BRK-B');
  });

  it('国际代码允许数字开头(000001.SZ)', () => {
    expect(fmpSymbolOf('000001.sz')).toBe('000001.SZ');
  });

  it('拒绝会把 venue:ticker 再切一刀的写法', () => {
    expect(fmpSymbolOf('fmp:AAPL')).toBeUndefined();
    expect(fmpSymbolOf('BTC/USDT')).toBeUndefined();
    expect(fmpSymbolOf('A B')).toBeUndefined();
    expect(fmpSymbolOf('')).toBeUndefined();
  });

  it('拒绝首字符是 . 或 - 的形状', () => {
    expect(fmpSymbolOf('.AAPL')).toBeUndefined();
    expect(fmpSymbolOf('-AAPL')).toBeUndefined();
  });

  it('长度上限 20', () => {
    expect(fmpSymbolOf('A'.repeat(20))).toBe('A'.repeat(20));
    expect(fmpSymbolOf('A'.repeat(21))).toBeUndefined();
  });
});
