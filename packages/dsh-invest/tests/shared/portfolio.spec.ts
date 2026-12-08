// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 组合视图：账本切片的纯函数。
 *
 * 这些用例钉住的是「组合是函数」的四条可检查性质：有符号成本、先平后开、
 * 权重分母、以及对账残差必须显式。
 */

import { describe, expect, it } from 'vitest';
import {
  applyFill,
  bookFromFills,
  buildAccountPortfolio,
  buildStrategyPortfolio,
  navSeries,
  portfolioViewId,
  valueBook,
  instrumentKeyOf,
  type BookPosition,
  type PortfolioFill,
} from '../../src/shared/trading/index.ts';

const BTC = { venue: 'binance', ticker: 'BTC/USDT' };
const ETH = { venue: 'binance', ticker: 'ETH/USDT' };
const ETH_PERP = { venue: 'binance', market: 'linear-usdt', ticker: 'ETH/USDT:USDT' };
const SOL = { venue: 'binance', ticker: 'SOL/USDT' };

/** 一条成交。 */
function fill(overrides: Partial<PortfolioFill> & Pick<PortfolioFill, 'side' | 'qty' | 'price'>): PortfolioFill {
  return { instrument: BTC, ...overrides };
}

describe('组合：有符号成本', () => {
  it('同向加仓按数量加权，手续费进已实现盈亏', () => {
    const book = new Map<string, BookPosition>();
    expect(applyFill(book, fill({ side: 'buy', qty: 1, price: 100, fee: 1 }))).toBe(-1);
    expect(applyFill(book, fill({ side: 'buy', qty: 3, price: 200, fee: 2 }))).toBe(-2);
    expect(book.get(instrumentKeyOf(BTC))).toEqual({ instrument: BTC, qty: 4, avgPrice: 175 });
  });

  it('平仓结算已实现盈亏，部分平仓保留成本', () => {
    const book = new Map<string, BookPosition>();
    applyFill(book, fill({ side: 'buy', qty: 2, price: 100 }));
    expect(applyFill(book, fill({ side: 'sell', qty: 1, price: 130, fee: 1 }))).toBe(29);
    expect(book.get(instrumentKeyOf(BTC))).toEqual({ instrument: BTC, qty: 1, avgPrice: 100 });
  });

  it('反手时先平后开，剩余部分以成交价重设成本', () => {
    const book = new Map<string, BookPosition>();
    applyFill(book, fill({ side: 'buy', qty: 1, price: 100 }));
    expect(applyFill(book, fill({ side: 'sell', qty: 3, price: 120 }))).toBe(20);
    expect(book.get(instrumentKeyOf(BTC))).toEqual({ instrument: BTC, qty: -2, avgPrice: 120 });
  });

  it('空头用负成本：价格上涨时未实现为负', () => {
    const book = new Map<string, BookPosition>();
    applyFill(book, fill({ side: 'sell', qty: 2, price: 100 }));
    expect(book.get(instrumentKeyOf(BTC))).toEqual({ instrument: BTC, qty: -2, avgPrice: 100 });
    const { positions } = valueBook(book, new Map([[instrumentKeyOf(BTC), 90]]));
    expect(positions[0]?.unrealizedPnl).toBe(20);
    const { positions: worse } = valueBook(book, new Map([[instrumentKeyOf(BTC), 110]]));
    expect(worse[0]?.unrealizedPnl).toBe(-20);
  });

  it('平到 0 时删掉这一行；手续费缺省按 0 且非有限数也按 0', () => {
    const book = new Map<string, BookPosition>();
    applyFill(book, fill({ side: 'buy', qty: 1, price: 100, fee: Number.NaN }));
    expect(applyFill(book, fill({ side: 'sell', qty: 1, price: 110 }))).toBe(10);
    expect(book.has(instrumentKeyOf(BTC))).toBe(false);
  });

  it('空账本上第一笔卖出直接开空', () => {
    const book = new Map<string, BookPosition>();
    expect(applyFill(book, fill({ side: 'sell', qty: 1, price: 50 }))).toBe(-0);
    expect(book.get(instrumentKeyOf(BTC))).toEqual({ instrument: BTC, qty: -1, avgPrice: 50 });
  });

  it('已实现盈亏把多笔成交的结算加起来', () => {
    const { realizedPnl, book } = bookFromFills([
      fill({ side: 'buy', qty: 2, price: 100 }),
      fill({ side: 'sell', qty: 1, price: 150, fee: 5 }),
      fill({ side: 'sell', qty: 1, price: 90 }),
    ]);
    expect(realizedPnl).toBe(50 - 5 - 10);
    expect(book.size).toBe(0);
  });
});

describe('组合：估值与权重', () => {
  it('没有 mark 时退回成本价；行按标的排序', () => {
    const book = new Map<string, BookPosition>([
      [instrumentKeyOf(ETH), { qty: 1, avgPrice: 10, instrument: ETH }],
      [instrumentKeyOf(BTC), { qty: 1, avgPrice: 20, instrument: BTC }],
    ]);
    const { positions, unrealizedPnl } = valueBook(book, new Map());
    expect(positions.map((position) => position.instrument)).toEqual([BTC, ETH]);
    expect(positions.every((position) => position.markPrice === position.avgPrice)).toBe(true);
    expect(unrealizedPnl).toBe(0);
  });

  it('组合 id 由 scope 派生', () => {
    expect(portfolioViewId({ kind: 'account', accountId: 'a1' })).toBe('acct:a1');
    expect(portfolioViewId({ kind: 'strategy', strategyId: 's1' })).toBe('strat:s1');
  });
});

describe('组合：account 切片', () => {
  const positions = [
    { instrument: BTC, qty: 1, avgPrice: 100, markPrice: 120, notional: 120 },
    { instrument: ETH, qty: 2, avgPrice: 50, markPrice: 40, notional: 80 },
  ];

  it('权益、敞口、权重与未实现盈亏', () => {
    const view = buildAccountPortfolio({
      accountId: 'a1', label: 'Paper', asOf: 1, cash: 380, equity: 600, positions, realizedPnl: 5,
    });
    expect(view.id).toBe('acct:a1');
    expect(view.exposure).toEqual({ net: 200, gross: 200 });
    expect(view.positions.map((position) => position.weight)).toEqual([120 / 600, 80 / 600]);
    expect(view.unrealizedPnl).toBe(20 - 20);
    expect(view.reconciliation).toBeUndefined();
  });

  it('空头的名义价值带负号,敞口与权重都按方向算', () => {
    const view = buildAccountPortfolio({
      accountId: 'a1',
      label: 'Perp',
      asOf: 1,
      cash: 0,
      equity: 100,
      positions: [{ instrument: ETH_PERP, qty: -2, avgPrice: 50, markPrice: 40, notional: 80 }],
      realizedPnl: 0,
    });
    expect(view.positions[0]?.notional).toBe(-80);
    expect(view.positions[0]?.weight).toBe(-0.8);
    expect(view.exposure).toEqual({ net: -80, gross: 80 });
    expect(view.unrealizedPnl).toBe(20);
  });

  it('没有权益时权重是 0，而不是 NaN', () => {
    const view = buildAccountPortfolio({ accountId: 'a1', label: 'Paper', asOf: 1, cash: 0, positions, realizedPnl: 0 });
    expect(view.positions.map((position) => position.weight)).toEqual([0, 0]);
    expect(view.equity).toBeUndefined();
  });

  it('权益为 0 时权重也是 0', () => {
    const view = buildAccountPortfolio({ accountId: 'a1', label: 'Paper', asOf: 1, cash: 0, equity: 0, positions, realizedPnl: 0 });
    expect(view.positions.map((position) => position.weight)).toEqual([0, 0]);
  });

  it('对账残差覆盖双方并集，差额是 venue - ours', () => {
    const ours = new Map<string, BookPosition>([
      [instrumentKeyOf(BTC), { qty: 1, avgPrice: 100, instrument: BTC }],
      [instrumentKeyOf(SOL), { qty: 3, avgPrice: 10, instrument: SOL }],
    ]);
    const view = buildAccountPortfolio({
      accountId: 'a1', label: 'Paper', asOf: 1, cash: 0, equity: 100, positions, realizedPnl: 0, ours,
    });
    expect(view.reconciliation).toEqual([
      { instrument: BTC, oursQty: 1, venueQty: 1, diffQty: 0 },
      { instrument: ETH, oursQty: 0, venueQty: 2, diffQty: 2 },
      { instrument: SOL, oursQty: 3, venueQty: 0, diffQty: -3 },
    ]);
  });
});

describe('组合：strategy 切片', () => {
  it('没有现金与权益，权重按 gross 算', () => {
    const view = buildStrategyPortfolio({
      strategyId: 's1',
      label: 'Breakout',
      asOf: 1,
      fills: [
        fill({ side: 'buy', qty: 1, price: 100 }),
        fill({ instrument: ETH, side: 'sell', qty: 2, price: 50 }),
      ],
      marks: new Map([[instrumentKeyOf(BTC), 200], [instrumentKeyOf(ETH), 25]]),
    });
    expect(view.id).toBe('strat:s1');
    expect(view.cash).toBeUndefined();
    expect(view.equity).toBeUndefined();
    expect(view.reconciliation).toBeUndefined();
    expect(view.exposure).toEqual({ net: 150, gross: 250 });
    // 空头的名义价值是负的，权重也跟着是负的（有符号暴露）。
    expect(view.positions.map((position) => position.weight)).toEqual([200 / 250, -50 / 250]);
    expect(view.unrealizedPnl).toBe(100 + 50);
  });

  it('零价格持仓的 gross 为 0，权重也不产生 NaN', () => {
    const view = buildStrategyPortfolio({
      strategyId: 's1', label: 'Zero', asOf: 1,
      fills: [fill({ side: 'buy', qty: 1, price: 0 })],
      marks: new Map([[instrumentKeyOf(BTC), 0]]),
    });
    expect(view.exposure).toEqual({ net: 0, gross: 0 });
    expect(view.positions.map((position) => position.weight)).toEqual([0]);
  });

  it('空策略：gross 为 0 时权重不产生 NaN', () => {
    const view = buildStrategyPortfolio({ strategyId: 's1', label: 'Empty', asOf: 1, fills: [], marks: new Map() });
    expect(view.exposure).toEqual({ net: 0, gross: 0 });
    expect(view.positions).toEqual([]);
  });
});

describe('navSeries', () => {
  it('samples the union of fill and mark times and keeps the book marked', () => {
    const points = navSeries(
      [
        { at: 10, instrument: BTC, side: 'buy', qty: 1, price: 100 },
        { at: 30, instrument: BTC, side: 'sell', qty: 1, price: 120 },
      ],
      [
        { at: 20, instrument: BTC, price: 110 },
        { at: 40, instrument: BTC, price: 130 },
      ],
    );
    expect(points.map((point) => point.at)).toEqual([10, 20, 30, 40]);
    // 10: 持仓 1 @100, mark 还没有 → 按成本,未实现 0。
    expect(points[0]).toMatchObject({ net: 100, gross: 100, realizedPnl: 0, unrealizedPnl: 0 });
    // 20: mark 110 → 未实现 +10。
    expect(points[1]).toMatchObject({ net: 110, unrealizedPnl: 10 });
    // 30: 平仓 @120 → 已实现 +20,持仓归零。
    expect(points[2]).toMatchObject({ net: 0, gross: 0, realizedPnl: 20, unrealizedPnl: 0 });
    // 40: 没有持仓,mark 变化不影响曲线。
    expect(points[3]).toMatchObject({ net: 0, realizedPnl: 20 });
  });

  it('falls back to cost when an instrument has no mark and honours the range', () => {
    const fills = [{ at: 10, instrument: ETH, side: 'buy' as const, qty: 2, price: 50 }];
    const points = navSeries(fills, []);
    expect(points).toEqual([{ at: 10, net: 100, gross: 100, realizedPnl: 0, unrealizedPnl: 0 }]);
    expect(navSeries(fills, [], { from: 11 })).toEqual([]);
    expect(navSeries(fills, [], { to: 9 })).toEqual([]);
  });

  it('sorts unsorted events and keeps the final point when sampling', () => {
    const points = navSeries(
      [
        { at: 30, instrument: BTC, side: 'buy' as const, qty: 1, price: 100 },
        { at: 10, instrument: BTC, side: 'buy' as const, qty: 1, price: 90 },
      ],
      [
        { at: 20, instrument: BTC, price: 95 },
        { at: 5, instrument: BTC, price: 80 },
      ],
      { maxPoints: 2 },
    );
    expect(points[0]?.at).toBe(5);
    expect(points[points.length - 1]?.at).toBe(30);
    expect(points.length).toBeLessThanOrEqual(3);
  });

  it('returns no points without events and downsamples while keeping the last one', () => {
    expect(navSeries([], [])).toEqual([]);
    const fills = Array.from({ length: 20 }, (_, index) => ({
      at: index + 1, instrument: BTC, side: 'buy' as const, qty: 1, price: 100 + index,
    }));
    const sampled = navSeries(fills, [], { maxPoints: 5 });
    expect(sampled.length).toBeLessThanOrEqual(6);
    expect(sampled[sampled.length - 1]?.at).toBe(20);
  });
});
