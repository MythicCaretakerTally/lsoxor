// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { futuSymbolOf } from '../src/host/symbol.ts';

describe('futuSymbolOf', () => {
  it('四个市场与市场号', () => {
    expect(futuSymbolOf('700.HK')).toEqual({ market: 'HK', marketCode: 1, code: '700' });
    expect(futuSymbolOf('FUTU:AAPL.US')).toEqual({ market: 'US', marketCode: 11, code: 'AAPL' });
    expect(futuSymbolOf('600519.SH')).toEqual({ market: 'SH', marketCode: 21, code: '600519' });
    expect(futuSymbolOf('000001.SZ')).toEqual({ market: 'SZ', marketCode: 22, code: '000001' });
  });

  it('裸码与未知后缀不认', () => {
    expect(futuSymbolOf('700')).toBeUndefined();
    expect(futuSymbolOf('AAPL.SG')).toBeUndefined();
  });
});
