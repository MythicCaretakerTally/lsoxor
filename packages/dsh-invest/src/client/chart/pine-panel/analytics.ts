// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 回测结果的纯派生量。结果视图只读；这里不碰 DOM。
 *
 * @module dsh-invest/client/chart/pine-panel/analytics
 */

import type { PineRunDetail } from './types.ts';

/** 结果视图的核心统计。 */
export interface PineRunStats {
  finalEquity: number;
  netProfit: number;
  returnPct: number;
  maxDrawdownPct: number;
  sharpe: number;
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  profitFactor: number;
  avgHoldingDays: number;
  avgWin: number;
  avgLoss: number;
}

/** 月度收益。 */
export interface PineMonthReturn {
  label: string;
  value: number;
}

/** 单笔盈亏分布的一格。 */
export interface PinePnlBucket {
  label: string;
  count: number;
}

/** 多空分布。 */
export interface PineLongShort {
  long: number;
  short: number;
  longWins: number;
  shortWins: number;
}

/** 交易行。 */
export interface PineTradeRow {
  index: number;
  side: 'long' | 'short';
  entryTime: number;
  entryPrice: number;
  exitTime?: number;
  exitPrice?: number;
  qty: number;
  pnl: number;
  holdingDays: number;
  maePct?: number;
  mfePct?: number;
}

/** 明细里的成交最小切面。 */
type DetailTrade = PineRunDetail['trades'][number];

/** 取指标;缺失时 0。 */
function metricOf(detail: PineRunDetail, key: string): number {
  const value = detail.metrics[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** 持仓天数。 */
function holdingDays(trade: DetailTrade): number {
  if (trade.exitTime === undefined) return 0;
  return Math.max(0, (trade.exitTime - trade.entryTime) / 86_400_000);
}

/** 单笔交易行。 */
export function tradeRows(detail: PineRunDetail): PineTradeRow[] {
  return detail.trades.map((trade, index) => ({
    index: index + 1,
    side: trade.qty >= 0 ? 'long' : 'short',
    entryTime: trade.entryTime,
    entryPrice: trade.entryPrice,
    ...(trade.exitTime === undefined ? {} : { exitTime: trade.exitTime }),
    ...(trade.exitPrice === undefined ? {} : { exitPrice: trade.exitPrice }),
    qty: trade.qty,
    pnl: trade.pnl,
    holdingDays: holdingDays(trade),
  }));
}

/** 统计。 */
export function statsOf(detail: PineRunDetail): PineRunStats {
  const finalEquity = metricOf(detail, 'finalEquity');
  const netProfit = finalEquity - detail.initialCash;
  const returnPct = metricOf(detail, 'totalReturnPct');
  const trades = detail.trades;
  const wins = trades.filter((trade) => trade.pnl > 0);
  const losses = trades.filter((trade) => trade.pnl < 0);
  const grossProfit = wins.reduce((sum, trade) => sum + trade.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.pnl, 0));
  const winRate = trades.length === 0 ? 0 : (wins.length / trades.length) * 100;
  return {
    finalEquity,
    netProfit,
    returnPct,
    maxDrawdownPct: metricOf(detail, 'maxDrawdownPct'),
    sharpe: metricOf(detail, 'sharpe'),
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate,
    profitFactor: grossLoss === 0 ? (grossProfit > 0 ? Number.POSITIVE_INFINITY : 0) : grossProfit / grossLoss,
    avgHoldingDays: trades.length === 0 ? 0 : trades.reduce((sum, trade) => sum + holdingDays(trade), 0) / trades.length,
    avgWin: wins.length === 0 ? 0 : grossProfit / wins.length,
    avgLoss: losses.length === 0 ? 0 : -grossLoss / losses.length,
  };
}

/** 回撤序列(相对历史峰值,负百分比)。 */
export function drawdownSeries(detail: PineRunDetail): Array<{ time: number; value: number }> {
  let peak = 0;
  return detail.equity.map((point) => {
    peak = Math.max(peak, point.value);
    const value = peak === 0 ? 0 : ((point.value - peak) / peak) * 100;
    return { time: point.time, value };
  });
}

/** 月度收益;按 UTC 自然月切片。 */
export function monthlyReturns(detail: PineRunDetail): PineMonthReturn[] {
  if (detail.equity.length === 0) return [];
  const buckets = new Map<string, { first: number; last: number }>();
  for (const point of detail.equity) {
    const date = new Date(point.time);
    const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    const bucket = buckets.get(key);
    if (bucket === undefined) buckets.set(key, { first: point.value, last: point.value });
    else bucket.last = point.value;
  }
  let previous = detail.equity[0]?.value ?? 0;
  return [...buckets.entries()].map(([key, bucket]) => {
    const base = previous === 0 ? 0 : previous;
    const value = base === 0 ? 0 : ((bucket.last - base) / base) * 100;
    previous = bucket.last;
    return { label: key, value };
  });
}

/** 单笔盈亏分布。 */
export function pnlBuckets(detail: PineRunDetail): PinePnlBucket[] {
  const values = detail.trades.map((trade) => trade.pnl);
  if (values.length === 0) return [];
  const max = Math.max(...values.map((value) => Math.abs(value)), 1);
  const _edges = [-max, -max / 2, 0, max / 2, max];
  const labels = ['大亏', '小亏', '小赚', '大赚'];
  const counts = [0, 0, 0, 0];
  for (const value of values) {
    const index = value < -max / 2 ? 0 : value < 0 ? 1 : value < max / 2 ? 2 : 3;
    counts[index] = (counts[index] ?? 0) + 1;
  }
  return labels.map((label, index) => ({ label, count: counts[index] ?? 0 }));
}

/** 多空分布。 */
export function longShortOf(detail: PineRunDetail): PineLongShort {
  const long = detail.trades.filter((trade) => trade.qty >= 0);
  const short = detail.trades.filter((trade) => trade.qty < 0);
  return {
    long: long.length,
    short: short.length,
    longWins: long.filter((trade) => trade.pnl > 0).length,
    shortWins: short.filter((trade) => trade.pnl > 0).length,
  };
}

/** 最佳/最差交易。 */
export function bestWorstOf(detail: PineRunDetail): { best: PineTradeRow[]; worst: PineTradeRow[] } {
  const rows = tradeRows(detail).sort((left, right) => right.pnl - left.pnl);
  return { best: rows.slice(0, 3), worst: rows.slice(-3).reverse() };
}

/** 金额。 */
export function money(value: number): string {
  return Number(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 百分比。 */
export function pct(value: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
}

/** 时间。 */
export function dateTime(time: number | undefined): string {
  if (time === undefined) return '—';
  const date = new Date(time);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
