/**
 * 结果视图的纯派生量。
 */
import { describe, expect, it } from 'vitest';
import {
  bestWorstOf,
  drawdownSeries,
  longShortOf,
  monthlyReturns,
  pnlBuckets,
  statsOf,
  tradeRows,
} from '../../../src/client/chart/pine-panel/analytics.ts';
import type { PineRunDetail } from '../../../src/client/chart/pine-panel/types.ts';

const DAY = 86_400_000;
const JAN = Date.UTC(2026, 0, 1);
const FEB = Date.UTC(2026, 1, 1);

const DETAIL: PineRunDetail = {
  name: 'run-1',
  mode: 'strategy',
  initialCash: 100_000,
  scriptHash: 'hash',
  metrics: { finalEquity: 120_000, totalReturnPct: 20, maxDrawdownPct: 20, sharpe: 1.5, trades: 2 },
  equity: [
    { time: JAN, value: 100_000 },
    { time: JAN + DAY, value: 80_000 },
    { time: FEB, value: 120_000 },
  ],
  trades: [
    { entryTime: JAN, entryPrice: 100, exitTime: JAN + DAY, exitPrice: 101, qty: 1, pnl: 1_000 },
    { entryTime: JAN + 2 * DAY, entryPrice: 101, exitTime: JAN + 3 * DAY, exitPrice: 100, qty: -1, pnl: -500 },
  ],
  studyId: 's1',
  inputs: { length: 20 },
  from: JAN,
  to: FEB,
};

describe('结果派生量', () => {
  it('统计净利润、胜率、盈亏比与平均持仓', () => {
    const stats = statsOf(DETAIL);
    expect(stats.netProfit).toBe(20_000);
    expect(stats.returnPct).toBe(20);
    expect(stats.wins).toBe(1);
    expect(stats.losses).toBe(1);
    expect(stats.winRate).toBe(50);
    expect(stats.profitFactor).toBe(2);
    expect(stats.avgHoldingDays).toBe(1);
    expect(stats.avgWin).toBe(1_000);
    expect(stats.avgLoss).toBe(-500);
  });

  it('回撤按历史峰值计算,月度收益按 UTC 切片', () => {
    expect(drawdownSeries(DETAIL).map((point) => point.value)).toEqual([0, -20, 0]);
    expect(monthlyReturns(DETAIL)).toEqual([
      { label: '2026-01', value: -20 },
      { label: '2026-02', value: 50 },
    ]);
  });

  it('盈亏分布、多空、最佳/最差与交易行', () => {
    expect(pnlBuckets(DETAIL).map((bucket) => bucket.label)).toEqual(['大亏', '小亏', '小赚', '大赚']);
    expect(longShortOf(DETAIL)).toEqual({ long: 1, short: 1, longWins: 1, shortWins: 0 });
    expect(bestWorstOf(DETAIL).best[0]?.pnl).toBe(1_000);
    expect(bestWorstOf(DETAIL).worst[0]?.pnl).toBe(-500);
    expect(tradeRows(DETAIL)[0]).toMatchObject({ index: 1, side: 'long', holdingDays: 1 });
    expect(tradeRows(DETAIL)[1]).toMatchObject({ index: 2, side: 'short', holdingDays: 1 });
  });
});
