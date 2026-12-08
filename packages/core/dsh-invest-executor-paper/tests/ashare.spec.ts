// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { ashareCodeOf, ashareEtfIsT0, ashareQuantityRuleOf, isChiNext, isStarMarket } from '../src/index.ts';

describe('A 股通用规则', () => {
  it('从三种写法里取 6 位代码', () => {
    expect(ashareCodeOf('600519')).toBe('600519');
    expect(ashareCodeOf('sh600519')).toBe('600519');
    expect(ashareCodeOf('600519.SH')).toBe('600519');
    expect(ashareCodeOf('00700')).toBeUndefined();
  });

  it('科创板 200 股起、1 股递增，创业板仍是 100 股整手', () => {
    expect(isStarMarket('688001')).toBe(true);
    expect(isStarMarket('689009')).toBe(true);
    expect(isStarMarket('688001.SH')).toBe(true);
    expect(isChiNext('300750')).toBe(true);
    expect(ashareQuantityRuleOf('688001')).toEqual({ minQty: 200, stepSize: 1 });
    expect(ashareQuantityRuleOf('430047')).toEqual({ minQty: 100, stepSize: 1 });
    expect(ashareQuantityRuleOf('300750')).toBeUndefined();
    expect(ashareQuantityRuleOf('600519')).toBeUndefined();
  });

  it('ETF T+0：沪市按代码段，深市按名称品种；名称缺失按 T+1', () => {
    expect(ashareEtfIsT0('513100', undefined)).toBe(true);
    expect(ashareEtfIsT0('511010', undefined)).toBe(true);
    expect(ashareEtfIsT0('518880', undefined)).toBe(true);
    expect(ashareEtfIsT0('159920', '恒生ETF')).toBe(true);
    expect(ashareEtfIsT0('159934', '黄金ETF')).toBe(true);
    expect(ashareEtfIsT0('159972', '5年地方债ETF')).toBe(true);
    expect(ashareEtfIsT0('159001', '货币ETF')).toBe(true);
    expect(ashareEtfIsT0('159915', '创业板ETF')).toBe(false);
    expect(ashareEtfIsT0('510300', '沪深300ETF')).toBe(false);
    expect(ashareEtfIsT0('159920', undefined)).toBe(false);
  });
});
