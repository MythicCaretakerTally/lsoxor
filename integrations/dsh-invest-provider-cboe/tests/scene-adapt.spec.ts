// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { toCrossAssetVix } from '../src/host/scene-adapt.ts';

describe('toCrossAssetVix', () => {
  it('把 VIX 的 close/change1d 折成昨收与涨跌幅', () => {
    expect(toCrossAssetVix({
      asOfDate: '2026-12-08',
      indices: [
        { symbol: 'VIX', label: 'Cboe VIX', close: 17.2, change1d: 0.5 },
        { symbol: 'VVIX', label: 'Cboe VVIX', close: 100, change1d: 1 },
      ],
    })).toEqual({
      id: 'vix',
      price: 17.2,
      previousClose: 16.7,
      change: 0.5,
      changePct: 2.994,
      marketTime: '2026-12-08',
    });
  });

  it('缺 VIX 或缺 1 日变化时抛错，不补 0', () => {
    expect(() => toCrossAssetVix({ asOfDate: '2026-12-08', indices: [] })).toThrow(/VIX/u);
    expect(() => toCrossAssetVix({
      asOfDate: '2026-12-08',
      indices: [{ symbol: 'VIX', close: 17.2 }],
    })).toThrow(/1 日变化/u);
    expect(() => toCrossAssetVix(null)).toThrow(/VIX/u);
  });
});
