// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { DEFAULT_RISK_LIMITS, stricterLimits, type RiskLimits } from '../../src/shared/trading/index.ts';

/** 一组合法上限;每项都能单独覆盖。 */
function limits(overrides: Partial<RiskLimits> = {}): RiskLimits {
  return {
    ...DEFAULT_RISK_LIMITS,
    maxOrderNotional: 1000,
    maxDailyNotional: 5000,
    maxDailyOrders: 10,
    maxPositionNotional: 2000,
    symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }, { venue: 'binance', ticker: 'ETH/USDT' }],
    ...overrides,
  };
}

describe('stricterLimits', () => {
  it('takes the smaller number on every numeric cap', () => {
    const merged = stricterLimits(
      limits({ maxOrderNotional: 500, maxDailyOrders: 4, maxDrawdownPct: 20 }),
      limits({ maxOrderNotional: 800, maxDailyNotional: 1000, maxDailyOrders: 8, maxDrawdownPct: 8, maxSlippageBps: 10 }),
    );
    expect(merged).toMatchObject({
      maxOrderNotional: 500,
      maxDailyNotional: 1000,
      maxDailyOrders: 4,
      maxPositionNotional: 2000,
      maxDrawdownPct: 8,
      maxSlippageBps: 10,
    });
  });

  it('intersects allowlists and requires reduce-only when either side does', () => {
    const merged = stricterLimits(
      limits({ symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }, { venue: 'binance', ticker: 'ETH/USDT' }], reduceOnlyWhenStale: false }),
      limits({ symbolAllowlist: [{ venue: 'binance', ticker: 'ETH/USDT' }, { venue: 'binance', ticker: 'SOL/USDT' }], reduceOnlyWhenStale: true }),
    );
    expect(merged.symbolAllowlist).toEqual([{ venue: 'binance', ticker: 'ETH/USDT' }]);
    expect(merged.reduceOnlyWhenStale).toBe(true);
  });

  it('keeps leverage from the side that has one, and the smaller when both do', () => {
    expect(stricterLimits(limits({ maxLeverage: 3 }), limits()).maxLeverage).toBe(3);
    expect(stricterLimits(limits(), limits({ maxLeverage: 2 })).maxLeverage).toBe(2);
    expect(stricterLimits(limits({ maxLeverage: 5 }), limits({ maxLeverage: 2 })).maxLeverage).toBe(2);
    expect(stricterLimits(limits(), limits()).maxLeverage).toBeUndefined();
  });

  it('does not mutate either input', () => {
    const left = limits({ maxOrderNotional: 100 });
    const right = limits({ maxOrderNotional: 200 });
    stricterLimits(left, right);
    expect(left.maxOrderNotional).toBe(100);
    expect(right.maxOrderNotional).toBe(200);
  });
});
