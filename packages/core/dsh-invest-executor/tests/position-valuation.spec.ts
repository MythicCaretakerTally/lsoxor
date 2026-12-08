// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { positionUnrealizedOf, positionValuationOf } from '../src/position-valuation.ts';

const linear = { market: 'linear-usdt' };
const inverse = { market: 'inverse-btc' };

describe('仓位估值', () => {
  it('多头做空由有符号数量决定盈亏和保证金收益率', () => {
    const long = positionValuationOf({ instrument: linear, qty: 2, avg: 100, mark: 110, leverage: 10 });
    expect(long.unrealizedPnl).toBe(20);
    expect(long.margin).toBe(22);
    expect(long.marginReturn).toBeCloseTo(20 / 22, 8);
    const short = positionValuationOf({ instrument: linear, qty: -2, avg: 100, mark: 90, leverage: 10 });
    expect(short.unrealizedPnl).toBe(20);
    expect(short.margin).toBe(18);
    expect(short.marginReturn).toBeCloseTo(20 / 18, 8);
  });

  it('线性永续的保证金按名义价值 / 杠杆；现货没有杠杆时不编保证金收益率', () => {
    const valuation = positionValuationOf({ instrument: linear, qty: 2, avg: 100, mark: 110, leverage: 10 });
    expect(valuation.notional).toBe(220);
    expect(valuation.margin).toBe(22);
    const spot = positionValuationOf({ instrument: { market: 'spot' }, qty: 2, avg: 100, mark: 110 });
    expect(spot.unrealizedPnl).toBe(20);
    expect(spot.marginReturn).toBeUndefined();
  });

  it('反向永续按面值公式，保证金是结算币并随标记价变化', () => {
    const long = positionValuationOf({ instrument: inverse, qty: 100, avg: 50_000, mark: 55_000, notional: 10_000, leverage: 10 });
    expect(long.unrealizedPnl).toBeCloseTo(10_000 * (1 / 50_000 - 1 / 55_000), 8);
    expect(long.margin).toBeCloseTo(10_000 / (55_000 * 10), 8);
    expect(long.marginReturn).toBeCloseTo(long.unrealizedPnl! / long.margin!, 8);
    const short = positionValuationOf({ instrument: inverse, qty: -100, avg: 50_000, mark: 45_000, notional: 10_000, leverage: 10 });
    expect(short.unrealizedPnl).toBeCloseTo(10_000 * (1 / 45_000 - 1 / 50_000), 8);
    expect(short.marginReturn).toBeGreaterThan(0);
  });

  it('场所给出的保证金优先，不用名义价值代替', () => {
    const valuation = positionValuationOf({ instrument: linear, qty: 1, avg: 100, mark: 100, leverage: 10, margin: 5 });
    expect(valuation.margin).toBe(5);
    expect(valuation.marginReturn).toBe(0);
  });

  it('反向合约的面值缺席时不给未实现盈亏', () => {
    expect(positionUnrealizedOf({ instrument: inverse, qty: 100, avg: 50_000, mark: 55_000 })).toBeUndefined();
  });
});
