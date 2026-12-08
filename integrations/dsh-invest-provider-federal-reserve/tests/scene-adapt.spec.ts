// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { toCrossAssetUs10y } from '../src/host/scene-adapt.ts';

describe('toCrossAssetUs10y', () => {
  it('取最后两个观测：收益率与百分点变化', () => {
    expect(toCrossAssetUs10y({
      readings: [{
        id: 'H15/RIFLGFCY10_N.B',
        label: 'US Treasury 10-year constant maturity',
        unit: 'percent',
        points: [
          { date: '2026-12-05', value: 4.1 },
          { date: '2026-12-08', value: 4.13 },
        ],
      }],
    })).toEqual({
      id: 'us10y',
      price: 4.13,
      previousClose: 4.1,
      change: 0.03,
      changePct: 0.7317,
      marketTime: '2026-12-08',
    });
  });

  it('不足两个观测 / 形状不对时抛错，不补 0', () => {
    expect(() => toCrossAssetUs10y({ readings: [{ points: [{ date: '2026-12-08', value: 4.1 }] }] }))
      .toThrow(/两个观测/u);
    expect(() => toCrossAssetUs10y({ readings: [] })).toThrow(/两个观测/u);
    expect(() => toCrossAssetUs10y(null)).toThrow(/两个观测/u);
  });
});
