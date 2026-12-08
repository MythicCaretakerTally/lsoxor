/**
 * 归因表：份额校验与「按份额切组合」。
 * @module tests/shared/allocation
 */

import { describe, expect, it } from 'vitest';
import {
  allocationKey,
  buildAllocatedPortfolio,
  checkAllocations,
  parseAllocation,
  type Allocation,
} from '../../src/shared/trading/index.ts';

const catalog = { accountIds: ['a1', 'a2'], strategyIds: ['s1', 's2'] };
const BTC = { venue: 'binance', ticker: 'BTC/USDT' };
const ETH = { venue: 'binance', ticker: 'ETH/USDT' };

function allocation(overrides: Partial<Allocation> = {}): Allocation {
  return { strategyId: 's1', accountId: 'a1', instrument: BTC, share: 0.5, ...overrides };
}

describe('checkAllocations', () => {
  it('accepts shares that sum to at most 100% per account and instrument', () => {
    const checked = checkAllocations([allocation(), allocation({ strategyId: 's2', share: 0.5 })], catalog);
    expect(checked.ok).toBe(true);
    // 不同标的是各自的分母。
    const separate = checkAllocations([allocation({ share: 1 }), allocation({ instrument: ETH, share: 1 })], catalog);
    expect(separate.ok).toBe(true);
  });

  it('rejects bad shares, unknown ids and duplicate rows', () => {
    for (const share of [0, -0.1, 1.1, Number.NaN]) {
      const checked = checkAllocations([allocation({ share })], catalog);
      expect(checked.ok).toBe(false);
    }
    expect(checkAllocations([allocation({ accountId: 'missing' })], catalog).ok).toBe(false);
    expect(checkAllocations([allocation({ strategyId: 'missing' })], catalog).ok).toBe(false);
    expect(checkAllocations([allocation({ instrument: { venue: 'binance', ticker: '  ' } })], catalog).ok).toBe(false);
    expect(checkAllocations([allocation(), allocation()], catalog).ok).toBe(false);
  });

  it('rejects an over-allocated instrument and names it', () => {
    const checked = checkAllocations([allocation({ share: 0.7 }), allocation({ strategyId: 's2', share: 0.4 })], catalog);
    expect(checked).toMatchObject({ ok: false });
    if (!checked.ok) expect(checked.message).toContain('超过 1');
  });

  it('keys allocations by account, instrument and strategy', () => {
    expect(allocationKey(allocation())).not.toBe(allocationKey(allocation({ strategyId: 's2' })));
    expect(allocationKey(allocation())).not.toBe(allocationKey(allocation({ instrument: ETH })));
  });
});

describe('parseAllocation', () => {
  it('trims ids and rejects malformed shapes', () => {
    expect(parseAllocation({ strategyId: ' s1 ', accountId: ' a1 ', instrument: BTC, share: 0.5 }))
      .toEqual({ ok: true, value: allocation() });
    for (const raw of [
      null, [], {},
      { strategyId: 's1', accountId: 'a1', instrument: BTC, share: 'half' },
      { strategyId: 's1', accountId: '', instrument: BTC, share: 0.5 },
      { strategyId: 's1', accountId: 'a1', instrument: { venue: 'binance', ticker: '' }, share: 0.5 },
    ]) {
      expect(parseAllocation(raw).ok).toBe(false);
    }
  });
});

describe('buildAllocatedPortfolio', () => {
  it('splits a venue position by share and drops cash/equity/realized', () => {
    const view = buildAllocatedPortfolio({
      strategyId: 's1',
      label: 'Breakout',
      asOf: 10,
      holdings: [{
        accountId: 'a1',
        holding: { instrument: BTC, qty: 10, avgPrice: 100, markPrice: 110, notional: 1100 },
      }],
      allocations: [allocation({ share: 0.6 }), allocation({ strategyId: 's2', share: 0.4 })],
    });
    expect(view.id).toBe('strat:s1');
    expect(view.scope).toEqual({ kind: 'strategy', strategyId: 's1' });
    // 只拿自己那 60%：数量 6，未实现 (110-100)*6 = 60。
    expect(view.positions).toEqual([{
      instrument: BTC, qty: 6, avgPrice: 100, markPrice: 110, notional: 660, unrealizedPnl: 60, weight: 1,
    }]);
    expect(view.exposure).toEqual({ net: 660, gross: 660 });
    expect(view.unrealizedPnl).toBe(60);
    expect(view).not.toHaveProperty('cash');
    expect(view).not.toHaveProperty('equity');
    // 已实现盈亏属于账户，不按份额复制。
    expect(view.realizedPnl).toBe(0);
  });

  it('skips allocations without a matching holding and survives an empty table', () => {
    const empty = buildAllocatedPortfolio({ strategyId: 's1', label: 'X', asOf: 1, holdings: [], allocations: [] });
    expect(empty.positions).toEqual([]);
    expect(empty.exposure).toEqual({ net: 0, gross: 0 });
    const missing = buildAllocatedPortfolio({
      strategyId: 's1', label: 'X', asOf: 1, holdings: [], allocations: [allocation()],
    });
    expect(missing.positions).toEqual([]);
    // 份额乘出来是 0 的持仓不进组合行。
    const zero = buildAllocatedPortfolio({
      strategyId: 's1', label: 'X', asOf: 1,
      holdings: [{ accountId: 'a1', holding: { instrument: BTC, qty: 0, avgPrice: 100, markPrice: 110, notional: 0 } }],
      allocations: [allocation()],
    });
    expect(zero.positions).toEqual([]);
  });
});
