// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 指数分时（`eastmoney:trends`）与核心历史库的接缝。
 *
 * 原来 trends 的整段 `points` 跟着 dataset 快照写进 localStorage / 宿主 SQLite，
 * 历史（已收盘的分时）也被 7 天 TTL 一起过期。现在 points 的持久副本只留在核心
 * IndexedDB 历史库里：快照写入前摘掉 points，重开时再从历史库异步补回来。
 *
 * 键：`eastmoney|<index id>|1m|trends`。`IndexTrendPoint.time` 是 `HH:MM`，没有
 * 日期；历史库用「当天零点 + 分钟」的毫秒存，读回来再格式化回 `HH:MM`。
 * 每次写覆盖整条窗口 —— 指数分时是「最近一场」，不是可追加的历史。
 *
 * @module dsh-invest-market/client/history
 */

import type { InvestHistoryApi } from 'dsh-invest/client/service';
import type { IndexTrend, IndexTrendPoint, TrendsPayload } from './market-data.ts';

const MINUTE = 60_000;
const VENUE = 'eastmoney';
const TIMEFRAME = '1m';
const SESSION = 'trends';

/**
 * 历史库；核心没给时为 undefined，调用方保留旧载荷缓存。
 *
 * 放 `globalThis`：入口 bundle 与本包的 lazy chunk（`client.market.js`）
 * 各有一份本模块实例，模块变量在两边不共享；入口 `set` 了，分时卡那份仍是
 * `undefined`（spark/trends 会继续落快照，历史库为空）。
 */
const PORT_KEY = '__dshInvestMarketHistory';

function portOf(): InvestHistoryApi | undefined {
  return (globalThis as Record<string, unknown>)[PORT_KEY] as InvestHistoryApi | undefined;
}

/** 每个指数上一次写历史库的时刻：trends 每 5s 一帧，不必每帧都落盘。 */
const lastWrite = new Map<string, number>();
const WRITE_MIN_MS = 10_000;

/** 核心服务晚到/HMR 重挂时替换。 */
export function setMarketHistory(next: InvestHistoryApi | undefined): void {
  (globalThis as Record<string, unknown>)[PORT_KEY] = next;
}

/** 当前历史库面。 */
export function marketHistory(): InvestHistoryApi | undefined {
  return portOf();
}

/** `HH:MM` → 当天第几分钟；认不出时 0。 */
function minutesOf(time: string): number {
  const match = /^(\d{1,2}):(\d{2})/.exec(time);
  if (match === null) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** 当天第几分钟 → `HH:MM`。 */
function clockOf(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / MINUTE));
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** 只是形状探测：trends 载荷必须有 `series` 数组。 */
function isTrends(value: unknown): value is TrendsPayload {
  return typeof value === 'object' && value !== null
    && Array.isArray((value as Record<string, unknown>)['series']);
}

/** 一条指数序列的历史库身份。 */
function queryOf(trend: IndexTrend): { venue: string; ticker: string; timeframe: string; session: string } {
  return { venue: VENUE, ticker: trend.id, timeframe: TIMEFRAME, session: SESSION };
}

/** trends 载荷里能进历史库的点。 */
function pointsOf(trend: IndexTrend): readonly { time: number; value: number; average?: number }[] {
  return trend.points.map((point) => ({
    time: minutesOf(point.time) * MINUTE,
    value: point.price,
    ...(Number.isFinite(point.averagePrice) ? { average: point.averagePrice } : {}),
  }));
}

/** 把 trends 载荷写成历史库的线序列；失败静默（走势图只是装饰）。 */
export function rememberTrends(data: unknown): void {
  const target = portOf();
  if (target === undefined || !isTrends(data)) return;
  const at = Date.now();
  for (const trend of data.series) {
    if (!Array.isArray(trend.points) || trend.points.length === 0) continue;
    const last = lastWrite.get(trend.id) ?? 0;
    if (at - last < WRITE_MIN_MS) continue;
    lastWrite.set(trend.id, at);
    void target.writeLine(queryOf(trend), pointsOf(trend)).catch(() => { /* 写失败不影响行情 */ });
  }
}

/** 快照落盘前摘掉 points：持久副本只在历史库。 */
export function stripTrends(data: unknown): unknown {
  if (!isTrends(data) || portOf() === undefined) return data;
  return {
    ...data,
    series: data.series.map((trend) => ({ ...trend, points: [] })),
  };
}

/**
 * 从历史库补回缺失的 points。
 * @param data - 缓存里的 trends 载荷（可能已被摘掉 points）。
 * @returns 补好的载荷；读不到时原样返回。
 */
export async function hydrateTrends(data: unknown): Promise<unknown> {
  const target = portOf();
  if (target === undefined || !isTrends(data)) return data;
  let changed = false;
  const series: IndexTrend[] = [];
  for (const trend of data.series) {
    if (Array.isArray(trend.points) && trend.points.length > 0) {
      series.push(trend);
      continue;
    }
    let points: Awaited<ReturnType<InvestHistoryApi['readLine']>>;
    try {
      points = await target.readLine(queryOf(trend));
    } catch {
      points = undefined;
    }
    if (points === undefined || points.length === 0) {
      series.push(trend);
      continue;
    }
    changed = true;
    const restored: IndexTrendPoint[] = points.map((point) => ({
      time: clockOf(point.time),
      price: point.value,
      averagePrice: point.average ?? point.value,
    }));
    series.push({ ...trend, points: restored });
  }
  return changed ? { ...data, series } : data;
}

/** `useDataset` 的历史适配器（strip / hydrate / write）。 */
export const TRENDS_HISTORY = {
  strip: stripTrends,
  hydrate: hydrateTrends,
  write: rememberTrends,
} as const;
