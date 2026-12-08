// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  LongbridgeSymbolError,
  marketClock,
  marketOfSymbol,
  normalizeLongbridgeSymbol,
  PERIODS,
  periodOf,
} from '../src/host/symbol.ts';

describe('长桥标的写法', () => {
  it('接受裸代码、带前缀与图表写法,统一大写', () => {
    expect(normalizeLongbridgeSymbol('700.HK')).toBe('700.HK');
    expect(normalizeLongbridgeSymbol(' 700.hk ')).toBe('700.HK');
    expect(normalizeLongbridgeSymbol('LONGBRIDGE:700.HK')).toBe('700.HK');
    expect(normalizeLongbridgeSymbol('LONGBRIDGE:AAPL.US')).toBe('AAPL.US');
    expect(normalizeLongbridgeSymbol('brk.b.us')).toBe('BRK.B.US');
  });

  it('拒绝空代码与缺市场后缀:不猜 700 是港股还是美股', () => {
    expect(() => normalizeLongbridgeSymbol('')).toThrow(LongbridgeSymbolError);
    expect(() => normalizeLongbridgeSymbol('700')).toThrow(/代码\.市场/);
    expect(() => normalizeLongbridgeSymbol('700.HKX')).toThrow(LongbridgeSymbolError);
    expect(() => normalizeLongbridgeSymbol('-700.HK')).toThrow(LongbridgeSymbolError);
  });

  it('后缀决定市场与时区', () => {
    expect(marketOfSymbol('700.HK')).toEqual({ market: 'HK', timeZone: 'Asia/Hong_Kong' });
    expect(marketOfSymbol('AAPL.US')).toEqual({ market: 'US', timeZone: 'America/New_York' });
    expect(marketOfSymbol('D05.SG')).toEqual({ market: 'SG', timeZone: 'Asia/Singapore' });
  });
});

describe('长桥周期', () => {
  it('Vela 的分钟/日/周/月折成长桥 Period 数值', () => {
    expect(periodOf('1').period).toBe(1);
    expect(periodOf('60').period).toBe(60);
    expect(periodOf('240').period).toBe(240);
    expect(periodOf('D').period).toBe(1000);
    expect(periodOf('W').period).toBe(2000);
    expect(periodOf('M').period).toBe(3000);
  });

  it('分钟级与日线级分开(请求里带不带 minute)', () => {
    expect(periodOf('60').intraday).toBe(true);
    expect(periodOf('D').intraday).toBe(false);
    expect(periodOf('W').intraday).toBe(false);
  });

  it('不认识的周期抛错', () => {
    expect(() => periodOf('2h')).toThrow(/不支持周期/);
  });

  it('周期表覆盖全部对外宣告的周期', () => {
    expect(Object.keys(PERIODS)).toEqual([
      '1', '2', '3', '5', '10', '15', '20', '30', '45', '60', '120', '180', '240', 'D', 'W', 'M',
    ]);
  });
});

describe('市场本地时钟', () => {
  it('美股用美东日期与分钟(不是 UTC)', () => {
    // 2024-01-02 14:35Z = 09:35 EST
    expect(marketClock('AAPL.US', Date.parse('2024-01-02T14:35:00Z'))).toEqual({
      date: '20240102',
      minute: '0935',
    });
  });

  it('美股盘后跨 UTC 次日时仍算前一个交易日', () => {
    // 2024-01-03 01:00Z = 2024-01-02 20:00 EST
    expect(marketClock('AAPL.US', Date.parse('2024-01-03T01:00:00Z'))).toEqual({
      date: '20240102',
      minute: '2000',
    });
  });

  it('港股用香港时区', () => {
    // 2024-01-02 14:35Z = 22:35 HKT
    expect(marketClock('700.HK', Date.parse('2024-01-02T14:35:00Z'))).toEqual({
      date: '20240102',
      minute: '2235',
    });
  });
});
