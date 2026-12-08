import type { PositionView } from 'dsh-invest-executor-api';
import type { WatchlistQuote } from 'dsh-invest/client/service';
import { instrumentRefKey } from 'dsh-invest/identity';

const DAY_MS = 86_400_000;
const SESSION_RECENT_MS = 7 * DAY_MS;

export interface EquityWindow {
  readonly kind: 'session' | 'rolling';
  readonly from: number;
  readonly to: number;
  readonly referenceAt: number;
  readonly label: 'today' | '24h';
  readonly windows?: readonly WindowBound[];
}

interface EquityPointLike {
  readonly at: number;
  readonly equity: number;
}

type WindowBound = readonly [number, number];

function sessionWindowsOf(quote: WatchlistQuote | undefined): readonly WindowBound[] | undefined {
  const axis = quote?.sparkAxis as { readonly windows?: readonly WindowBound[] } | undefined;
  return axis?.windows !== undefined && axis.windows.length > 0 ? axis.windows : undefined;
}

/** 股票类标的的行情带当前交易时段；连续市场没有这个轴。 */
export function equityWindowOf(input: {
  readonly points: readonly EquityPointLike[];
  readonly positions: readonly PositionView[];
  readonly quotes: ReadonlyMap<string, WatchlistQuote>;
  readonly now: number;
}): EquityWindow {
  const last = input.points.at(-1);
  const lastAt = last?.at ?? input.now;
  const windowsByPosition = input.positions.map((position) => sessionWindowsOf(input.quotes.get(instrumentRefKey(position.instrument))));
  const allStock = input.positions.length > 0 && windowsByPosition.every((windows) => {
    if (windows === undefined) return false;
    const end = windows.at(-1)![1];
    return end <= input.now + DAY_MS && end >= input.now - SESSION_RECENT_MS;
  });
  if (allStock) {
    const windows = windowsByPosition[0]!;
    const from = windows[0]![0];
    const end = windows.at(-1)![1];
    if (input.now >= from && input.now <= end + DAY_MS) {
      return { kind: 'session', from, to: Math.min(input.now, end), referenceAt: from, label: 'today', windows };
    }
  }
  return { kind: 'rolling', from: lastAt - DAY_MS, to: lastAt, referenceAt: lastAt - DAY_MS, label: '24h' };
}

export interface EquityWindowChart {
  readonly points: readonly EquityPointLike[];
  readonly from?: number;
  readonly to?: number;
  readonly xs?: readonly number[];
  readonly equity24h?: number;
}

/** 窗口内的权益曲线；参考点补在窗口起点，迷你图和涨跌幅共用它。 */
export function equityWindowChartOf(
  points: readonly EquityPointLike[],
  window: EquityWindow,
  currentEquity?: number,
): EquityWindowChart {
  const reference = points.filter((point) => point.at <= window.referenceAt).at(-1);
  const inWindow = points.filter((point) => point.at >= window.from && point.at <= window.to);
  const chartPoints = reference === undefined
    ? inWindow
    : [{ at: window.from, equity: reference.equity }, ...inWindow];
  const lastEquity = currentEquity ?? inWindow.at(-1)?.equity ?? reference?.equity;
  const freshBaseline = window.kind === 'session'
    || reference === undefined
    || window.to - reference.at <= DAY_MS + 3_600_000;
  const equity24h = freshBaseline && reference !== undefined && reference.equity !== 0 && lastEquity !== undefined
    ? ((lastEquity - reference.equity) / Math.abs(reference.equity)) * 100
    : undefined;
  const windows = window.windows?.map(([start, end]) => [start, Math.min(end, window.to)] as const)
    .filter(([start, end]) => end > start);
  const xs = windows !== undefined && windows.length > 0
    ? ratioInWindows(window, windows, chartPoints)
    : undefined;
  return {
    points: chartPoints,
    from: window.from,
    to: window.to,
    ...(xs === undefined ? {} : { xs }),
    ...(equity24h === undefined ? {} : { equity24h }),
  };
}

function ratioInWindows(
  window: EquityWindow,
  windows: readonly (readonly [number, number])[],
  points: readonly EquityPointLike[],
): readonly number[] {
  const total = windows.reduce((sum, [start, end]) => sum + (end - start), 0);
  if (!(total > 0)) return points.map(() => 0);
  return points.map((point) => {
    if (point.at <= window.from) return 0;
    let elapsed = 0;
    for (const [start, end] of windows) {
      if (point.at >= end) { elapsed += end - start; continue; }
      if (point.at > start) elapsed += point.at - start;
      break;
    }
    return Math.min(1, Math.max(0, elapsed / total));
  });
}

export { DAY_MS };
