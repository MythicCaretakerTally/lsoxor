import { describe, expect, it } from 'vitest';
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import { aggregateEquity, buildEquityHistory, pageEquity, positionMarksOf, type EquityAccount } from '../../../src/host/trading/executor-session-equity.ts';

function ev(seq: number, at: number, type: string, data: Record<string, unknown>): ExecutorEvent {
  return { v: 2, seq, at, type, data } as unknown as ExecutorEvent;
}

const PERP = 'acct-perp';
const SPOT = 'acct-spot';

function instrumentOf(label: string) {
  return { venue: 'binance', ticker: label };
}

function positionOf(label: string, qty: number, avg: number, mark?: number) {
  return { instrument: instrumentOf(label), qty, avg, ...(mark === undefined ? {} : { mark }) };
}

function snapshot(seq: number, at: number, accountId: string, cash: number, equity: number, positions: readonly unknown[]): ExecutorEvent {
  return ev(seq, at, 'book/snapshot', {
    executorId: 'e1', accountId, source: 'venue',
    positions, balances: { currency: 'USDT', cash, equity },
  });
}

function fill(seq: number, at: number, accountId: string, instrument: string, side: 'buy' | 'sell', qty: number, price: number, fee = 0): ExecutorEvent {
  return ev(seq, at, 'fill/fill', {
    fillId: `f${seq}`, orderId: `o${seq}`, clientOrderId: `o${seq}`,
    executorId: 'e1', accountId, mode: 'paper',
    instrument: instrumentOf(instrument), side, qty, price, fee, source: 'session',
  });
}

function reconcileSnapshot(seq: number, at: number, accountId: string, cash: number, equity: number, positions: readonly unknown[]): ExecutorEvent {
  return ev(seq, at, 'reconcile/snapshot', {
    executorId: 'e1', accountId, source: 'venue',
    positions, balances: { currency: 'USDT', cash, equity },
  });
}

const PERP_ACCOUNT: EquityAccount = { accountId: PERP, market: 'perp' };
const SPOT_ACCOUNT: EquityAccount = { accountId: SPOT, market: 'spot' };

describe('持仓标记轨迹', () => {
  it('按账户与结构化标的保留快照里的 mark，并忽略没有 mark 的快照', () => {
    const events = [
      snapshot(1, 2_000, PERP, 100, 110, [positionOf('BTC/USDT:USDT', 1, 100, 110)]),
      snapshot(2, 3_000, PERP, 100, 120, [positionOf('BTC/USDT:USDT', 1, 100, 120)]),
      snapshot(3, 4_000, SPOT, 10, 10, [positionOf('ETH/USDT', 1, 10)]),
    ];
    const series = positionMarksOf(events);
    expect(series).toHaveLength(1);
    expect(series[0]).toMatchObject({
      accountId: PERP,
      instrument: { venue: 'binance', ticker: 'BTC/USDT:USDT' },
      points: [{ at: 2_000, mark: 110 }, { at: 3_000, mark: 120 }],
    });
  });
});

function externalFill(seq: number, at: number, accountId: string, instrument: string, side: 'buy' | 'sell', qty: number, price: number): ExecutorEvent {
  return ev(seq, at, 'fill/fill', {
    fillId: `ext_${seq}`, orderId: `ext_${seq}`, clientOrderId: `ext_${seq}`,
    executorId: 'e1', accountId, mode: 'live',
    instrument: instrumentOf(instrument), side, qty, price, fee: 0, source: 'external',
  });
}

describe('权益历史', () => {
  it('同一账户的股票永续和加密货币永续各按自己的标记价计入权益', async () => {
    const stock = { instrument: instrumentOf('NVDA/USDT:USDT'), qty: 1, avg: 100, mark: 100 };
    const crypto = { instrument: instrumentOf('BTC/USDT:USDT'), qty: 1, avg: 1_000, mark: 1_000 };
    const points = await buildEquityHistory({
      events: [snapshot(1, 2_000, PERP, 1_000, 2_100, [stock, crypto])],
      accounts: [PERP_ACCOUNT],
      marksOf: async (_accountId, instrument) => instrument.ticker === 'NVDA/USDT:USDT'
        ? [{ at: 2_000, price: 100 }, { at: 4_000, price: 100 }]
        : [{ at: 2_000, price: 1_000 }, { at: 3_000, price: 1_100 }, { at: 4_000, price: 1_000 }],
      now: 4_000,
    });
    const at = (time: number) => points.find((point) => point.at === time)!;
    expect(at(3_000).equity).toBe(2_200);
    expect(at(4_000).equity).toBe(2_100);
  });

  it('币本位反向永续的快照浮盈按面值公式累计', async () => {
    const inverse = {
      instrument: { venue: 'binance', ticker: 'BTC/USD:USD', market: 'inverse-btc' },
      qty: 100,
      avg: 50_000,
      mark: 50_000,
      notional: 10_000,
    };
    const points = await buildEquityHistory({
      events: [snapshot(1, 2_000, PERP, 100, 100, [inverse])],
      accounts: [PERP_ACCOUNT],
      marksOf: async () => [{ at: 3_000, price: 55_000 }],
      now: 4_000,
    });
    const at = (time: number) => points.find((point) => point.at === time)!;
    expect(at(2_000).equity).toBe(100);
    expect(at(3_000).equity).toBeCloseTo(100 + 10_000 * (1 / 50_000 - 1 / 55_000), 8);
  });

  it('对账采纳的外部成交不回放，权益跟随交易所快照', async () => {
    const events = [
      snapshot(1, 2_000, PERP, 100, 110, [positionOf('BTC/USDT:USDT', 1, 100, 110)]),
      externalFill(2, 3_000, PERP, 'BTC/USDT:USDT', 'buy', 1, 120),
      snapshot(3, 4_000, PERP, 100, 110, [positionOf('BTC/USDT:USDT', 1, 100, 110)]),
    ];
    const points = await buildEquityHistory({
      events,
      accounts: [PERP_ACCOUNT],
      marksOf: async () => [{ at: 2_000, price: 110 }, { at: 4_000, price: 110 }],
      now: 5_000,
    });
    expect(points.every((point) => Math.abs(point.equity - 110) < 1e-9)).toBe(true);
    expect(points.some((point) => point.at === 3_000)).toBe(false);
  });

  it('永续：快照为锚，成交后按浮盈累加，平仓实现计入权益', async () => {
    const events = [
      snapshot(1, 2_000, PERP, 100, 110, [positionOf('BTC/USDT:USDT', 1, 100, 110)]),
      fill(2, 3_000, PERP, 'BTC/USDT:USDT', 'buy', 1, 120),
      fill(3, 4_000, PERP, 'BTC/USDT:USDT', 'sell', 2, 130, 1),
    ];
    const points = await buildEquityHistory({
      events,
      accounts: [PERP_ACCOUNT],
      marksOf: async () => [],
      now: 5_000,
    });
    const at = (time: number) => points.find((point) => point.at === time)!;
    expect(at(2_000)).toMatchObject({ equity: 110, cash: 100, positionsValue: 110 });
    // 加仓后：cash 不动，浮盈 2×120−1×100−1×120 = 20（相对快照的浮盈 +10）。
    expect(at(3_000)).toMatchObject({ equity: 120, cash: 100, positionsValue: 240 });
    // 平掉 2 张 @130：已实现 (130−110)×2 −1 手续费 = 39；权益 110+39+(0−10) = 139。
    expect(at(4_000)).toMatchObject({ equity: 139, cash: 139, positionsValue: 0 });
  });

  it('现货：现金随成交变化，权益 = 现金 + 持仓市值', async () => {
    const events = [
      snapshot(1, 2_000, SPOT, 1_000, 1_500, [positionOf('BTC/USDT', 1, 500, 500)]),
      fill(2, 3_000, SPOT, 'BTC/USDT', 'buy', 1, 600),
    ];
    const points = await buildEquityHistory({
      events,
      accounts: [SPOT_ACCOUNT],
      marksOf: async () => [{ at: 4_000, price: 700 }],
      now: 5_000,
    });
    const at = (time: number) => points.find((point) => point.at === time)!;
    expect(at(2_000)).toMatchObject({ equity: 1_500, cash: 1_000, positionsValue: 500 });
    expect(at(3_000)).toMatchObject({ equity: 1_600, cash: 400, positionsValue: 1_200 });
    // bar 收盘 700：2×700=1400 + 现金 400。
    expect(at(4_000)).toMatchObject({ equity: 1_800, cash: 400, positionsValue: 1_400 });
  });

  it('实盘从第一个 venue 快照开始，不把之前的空会话时间画成点', async () => {
    const points = await buildEquityHistory({
      events: [
        ev(1, 1_000, 'session/created', { by: 'test' }),
        snapshot(2, 5_000, SPOT, 100, 150, [positionOf('BTC/USDT', 1, 50, 50)]),
      ],
      accounts: [SPOT_ACCOUNT],
      marksOf: async () => [],
      now: 6_000,
    });
    expect(points[0]?.at).toBe(5_000);
    expect(points.at(-1)?.at).toBe(6_000);
  });

  it('没有 venue 快照时用 header 初始资金起算（paper）', async () => {
    const points = await buildEquityHistory({
      events: [
        ev(1, 1_000, 'session/created', { by: 'test' }),
        fill(2, 1_500, PERP, 'ETH/USDT:USDT', 'buy', 1, 100),
      ],
      accounts: [{ accountId: PERP, market: 'perp', initialCash: 1_000 }],
      marksOf: async () => [{ at: 2_000, price: 110 }],
      now: 3_000,
    });
    expect(points.at(-1)).toMatchObject({ equity: 1_010, cash: 1_000, positionsValue: 110 });
  });

  it('多账户按时刻汇总，可按账户过滤', async () => {
    const events = [
      snapshot(1, 2_000, PERP, 100, 110, [positionOf('BTC/USDT:USDT', 1, 100, 110)]),
      snapshot(2, 2_000, SPOT, 1_000, 1_500, [positionOf('BTC/USDT', 1, 500, 500)]),
    ];
    const points = await buildEquityHistory({
      events,
      accounts: [PERP_ACCOUNT, SPOT_ACCOUNT],
      marksOf: async () => [],
      now: 3_000,
    });
    expect(aggregateEquity(points, { limit: 1 }).at(-1)).toMatchObject({ equity: 1_610, cash: 1_100, positionsValue: 610 });
    expect(aggregateEquity(points, { account: SPOT })).toEqual([
      { at: 2_000, equity: 1_500, cash: 1_000, positionsValue: 500 },
      { at: 3_000, equity: 1_500, cash: 1_000, positionsValue: 500 },
    ]);
  });

  it('before 游标向更早翻页，并报告 hasOlder', () => {
    const points = Array.from({ length: 5 }, (_, index) => ({
      at: index + 1, accountId: 'a', equity: index + 1, cash: index + 1, positionsValue: 0,
    }));
    const first = pageEquity(points, { limit: 2 });
    expect(first.points.map((point) => point.at)).toEqual([4, 5]);
    expect(first.hasOlder).toBe(true);
    const second = pageEquity(points, { before: 4, limit: 2 });
    expect(second.points.map((point) => point.at)).toEqual([2, 3]);
    expect(second.hasOlder).toBe(true);
    const last = pageEquity(points, { before: 2, limit: 2 });
    expect(last.points.map((point) => point.at)).toEqual([1]);
    expect(last.hasOlder).toBe(false);
    expect(pageEquity(points, { before: 1 }).points).toEqual([]);
  });

  it('不传 limit 时返回全部历史，不再默认截到 500 个点', () => {
    const points = Array.from({ length: 600 }, (_, index) => ({
      at: index, accountId: 'a', equity: index, cash: index, positionsValue: 0,
    }));
    expect(aggregateEquity(points)).toHaveLength(600);
    expect(aggregateEquity(points)[0]).toMatchObject({ at: 0, equity: 0 });
    expect(aggregateEquity(points, { limit: 500 })).toHaveLength(500);
  });

  it('时间轴超过上限时等距抽样，首尾保留', async () => {
    const points = await buildEquityHistory({
      events: [snapshot(1, 1_000, SPOT, 10, 10, [])],
      accounts: [SPOT_ACCOUNT],
      marksOf: async () => Array.from({ length: 50 }, (_, index) => ({ at: 2_000 + index * 1_000, price: 1 })),
      now: 60_000,
      maxPoints: 10,
    });
    expect(points.length).toBeLessThanOrEqual(10);
    expect(points[0]?.at).toBe(1_000);
    expect(points.at(-1)?.at).toBe(60_000);
  });
});
