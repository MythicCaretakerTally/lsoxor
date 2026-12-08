/**
 * 浏览器行情历史的**形状与键**：一条序列的身份、落盘紧凑行、元数据。
 *
 * 键的规范化必须唯一：Vela、详情页、预测叠加、昨收各写一份就会得到四套缓存。
 * 这里把「谁的哪段历史」收成 `venue|ticker|timeframe[|session]`，并规定
 * `regular` 与空会话是同一份（与 Vela 的 `seriesKey` 同义）。
 *
 * @module dsh-invest/client/history/types
 */

import type { OHLCV } from '@luxalgo/vela';

/** 一条行情历史的身份。 */
export interface HistoryIdentity {
  /** 数据源 id（大小写不敏感，落键时统一小写）。 */
  readonly venue: string;
  /** 规范市场键；同 venue 下同 ticker 的现货/永续靠它区分。 */
  readonly market?: string;
  /** 源侧 ticker；大小写与市场段**原样保留**（不同源的大小写语义不同）。 */
  readonly ticker: string;
  /** Vela 周期写法（`1` / `60` / `D` …）。 */
  readonly timeframe: string;
  /** 交易时段；缺省/`regular` 与空会话同键。 */
  readonly session?: string;
}

/** 一条历史序列（内存面的形状）。 */
export interface HistoryRecord {
  readonly key: string;
  readonly identity: HistoryIdentity;
  readonly bars: readonly OHLCV[];
  /** 这条序列已经证明覆盖到的最早时间；没证明过时为 undefined。 */
  coveredFrom?: number;
  /** 最后一次从上游写入/合并的时间。 */
  readonly updatedAt: number;
  /** 最后一次被读取的时间（LRU 的判据）。 */
  readonly usedAt: number;
}

/** 落盘的紧凑行：`[time, open, high, low, close, volume]`。 */
export type StoredBar = readonly [number, number, number, number, number, number];

/** IndexedDB 里的一条完整记录。 */
export interface StoredSeries {
  readonly key: string;
  readonly venue: string;
  readonly market?: string;
  readonly ticker: string;
  readonly timeframe: string;
  readonly session?: string;
  readonly bars: readonly StoredBar[];
  readonly coveredFrom?: number;
  readonly updatedAt: number;
  readonly usedAt: number;
}

/** 只够做 LRU 的元数据；启动时只读它，不读整库。 */
export interface SeriesMeta {
  readonly key: string;
  readonly bytes: number;
  readonly updatedAt: number;
  readonly usedAt: number;
}

/** 规范化会话：空与 `regular` 是同一份。 */
export function normalizedSession(session: string | undefined): string | undefined {
  const value = session?.trim();
  return value === undefined || value === '' || value === 'regular' ? undefined : value;
}

/** 规范化一条身份：venue 小写、其余 trim，空段拒绝。 */
export function normalizeIdentity(identity: HistoryIdentity): HistoryIdentity | undefined {
  const venue = identity.venue.trim().toLowerCase();
  const market = identity.market?.trim() ?? '';
  const ticker = identity.ticker.trim();
  const timeframe = identity.timeframe.trim();
  if (venue === '' || ticker === '' || timeframe === '') return undefined;
  const session = normalizedSession(identity.session);
  return {
    venue,
    ...(market === '' ? {} : { market }),
    ticker,
    timeframe,
    ...(session === undefined ? {} : { session }),
  };
}

/**
 * 历史缓存的唯一键。
 * @param identity - 已规范化或待规范化的身份。
 * @returns 键；身份不完整时 undefined。
 */
export function historyKeyOf(identity: HistoryIdentity): string | undefined {
  const normalized = normalizeIdentity(identity);
  if (normalized === undefined) return undefined;
  const base = normalized.market === undefined
    ? `${normalized.venue}|${normalized.ticker}|${normalized.timeframe}`
    : `${normalized.venue}|${normalized.market}|${normalized.ticker}|${normalized.timeframe}`;
  return normalized.session === undefined ? base : `${base}|${normalized.session}`;
}

/**
 * 这个周期能不能按时间键缓存。
 *
 * 变长周期（tick / 秒级聚合）同一毫秒可能有多根 bar，按时间去重会把它们并掉；
 * 与 Vela 的 `CachingDataFeed` 一样直接跳过。
 * @param timeframe - Vela 周期写法。
 * @returns 可按时间键缓存时为 true。
 */
export function isCacheableTimeframe(timeframe: string): boolean {
  const value = timeframe.trim();
  return /^\d+$/.test(value)
    || value === 'D' || value === 'W' || value === 'M' || value === 'Y'
    || /^\d+(?:m|h|d|w|y)$/i.test(value);
}


/** 周期 → 毫秒；只认行情历史会用到的写法（含 `1h`/`1d`/`1w`/`1M`）。 */
export function historyTimeframeMs(timeframe: string): number {
  const value = timeframe.trim();
  const fixed: Record<string, number> = {
    D: 86_400_000,
    W: 604_800_000,
    M: 2_592_000_000,
    Y: 365 * 86_400_000,
  };
  const unit = fixed[value];
  if (unit !== undefined) return unit;
  const match = /^(\d+)(m|h|d|w|M|y|Y)$/.exec(value);
  if (match !== null) {
    const count = Number(match[1]);
    const size = match[2] === 'M'
      ? 2_592_000_000
      : match[2] === 'm'
        ? 60_000
        : match[2] === 'h'
          ? 3_600_000
          : match[2] === 'd'
            ? 86_400_000
            : match[2] === 'y' || match[2] === 'Y'
              ? 365 * 86_400_000
              : 604_800_000;
    return Math.max(1, count) * size;
  }
  const minutes = Number(value);
  return Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : 60_000;
}

/** 一条序列在盘上的字节估算（6 个 float64 + 键开销）。 */
export function bytesOf(key: string, barCount: number): number {
  return barCount * 6 * 8 + key.length * 2 + 64;
}

/** 一条线序列在盘上的字节估算（最多 3 个 float64 + 键开销）。 */
export function bytesOfLine(key: string, pointCount: number): number {
  return pointCount * 3 * 8 + key.length * 2 + 64;
}

/** 把内存 bar 编成紧凑行。 */
export function encodeBars(bars: readonly OHLCV[]): StoredBar[] {
  const out: StoredBar[] = [];
  for (const bar of bars) {
    if (!Number.isFinite(bar.time)) continue;
    out.push([bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume ?? 0]);
  }
  return out;
}

/** 把紧凑行解回内存 bar；坏行跳过。 */
export function decodeBars(bars: readonly StoredBar[]): OHLCV[] {
  const out: OHLCV[] = [];
  for (const row of bars) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const [time, open, high, low, close, volume] = row;
    if (![time, open, high, low, close, volume].every((value) => Number.isFinite(value))) continue;
    out.push({ time, open, high, low, close, volume });
  }
  return out;
}

/** 一条落盘记录的形状校验；不认的记录当没有。 */
export function isStoredSeries(value: unknown): value is StoredSeries {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record['key'] !== 'string' || record['key'] === '') return false;
  if (typeof record['venue'] !== 'string' || typeof record['ticker'] !== 'string') return false;
  if (record['market'] !== undefined && typeof record['market'] !== 'string') return false;
  if (typeof record['timeframe'] !== 'string') return false;
  if (!Array.isArray(record['bars'])) return false;
  if (typeof record['updatedAt'] !== 'number' || !Number.isFinite(record['updatedAt'])) return false;
  if (typeof record['usedAt'] !== 'number' || !Number.isFinite(record['usedAt'])) return false;
  if (record['coveredFrom'] !== undefined
    && (typeof record['coveredFrom'] !== 'number' || !Number.isFinite(record['coveredFrom']))) return false;
  if (record['session'] !== undefined && typeof record['session'] !== 'string') return false;
  return true;
}

/** 一条记录 → 落盘形状。 */
export function storedOf(
  record: HistoryRecord,
  identity: HistoryIdentity,
): StoredSeries {
  return {
    key: record.key,
    venue: identity.venue,
    ...(identity.market === undefined ? {} : { market: identity.market }),
    ticker: identity.ticker,
    timeframe: identity.timeframe,
    ...(identity.session === undefined ? {} : { session: identity.session }),
    bars: encodeBars(record.bars),
    ...(record.coveredFrom === undefined ? {} : { coveredFrom: record.coveredFrom }),
    updatedAt: record.updatedAt,
    usedAt: record.usedAt,
  };
}

/** 一条「线」序列的点：spark 的分钟收盘、指数 trends 的分时价。 */
export interface HistoryLinePoint {
  readonly time: number;
  readonly value: number;
  /** 均价线（spark 的 VWAP / trends 的 averagePrice）；缺省 = 没有。 */
  readonly average?: number;
  /** 成交量（spark 的分钟量；trends 没有）；缺省 = 没有。 */
  readonly volume?: number;
}

/** 一条线序列（内存面的形状）。 */
export interface LineRecord {
  readonly key: string;
  readonly identity: HistoryIdentity;
  readonly points: readonly HistoryLinePoint[];
  readonly updatedAt: number;
  readonly usedAt: number;
}

/** 落盘的紧凑点：`[time, value, average?, volume?]`。 */
export type StoredLinePoint = readonly [number, number, number?, number?];

/** IndexedDB 里的一条线序列。 */
export interface StoredLineSeries {
  readonly key: string;
  readonly venue: string;
  readonly market?: string;
  readonly ticker: string;
  readonly timeframe: string;
  readonly session?: string;
  readonly points: readonly StoredLinePoint[];
  readonly updatedAt: number;
  readonly usedAt: number;
}

/** 把点编成紧凑行；坏点跳过。 */
export function encodeLinePoints(points: readonly HistoryLinePoint[]): StoredLinePoint[] {
  const out: StoredLinePoint[] = [];
  for (const point of points) {
    if (!Number.isFinite(point.time) || !Number.isFinite(point.value)) continue;
    const average = point.average !== undefined && Number.isFinite(point.average) ? point.average : undefined;
    const volume = point.volume !== undefined && Number.isFinite(point.volume) ? point.volume : undefined;
    if (volume === undefined) {
      out.push(average === undefined ? [point.time, point.value] : [point.time, point.value, average]);
    } else {
      out.push([point.time, point.value, average, volume]);
    }
  }
  return out;
}

/** 把紧凑行解回点；坏行跳过。 */
export function decodeLinePoints(points: readonly StoredLinePoint[]): HistoryLinePoint[] {
  const out: HistoryLinePoint[] = [];
  for (const row of points) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const [time, value, average, volume] = row;
    if (!Number.isFinite(time) || !Number.isFinite(value)) continue;
    out.push({
      time,
      value,
      ...(average === undefined || !Number.isFinite(average) ? {} : { average }),
      ...(volume === undefined || !Number.isFinite(volume) ? {} : { volume }),
    });
  }
  return out;
}

/** 一条线序列 → 落盘形状。 */
export function storedLineOf(record: LineRecord): StoredLineSeries {
  return {
    key: record.key,
    venue: record.identity.venue,
    ...(record.identity.market === undefined ? {} : { market: record.identity.market }),
    ticker: record.identity.ticker,
    timeframe: record.identity.timeframe,
    ...(record.identity.session === undefined ? {} : { session: record.identity.session }),
    points: encodeLinePoints(record.points),
    updatedAt: record.updatedAt,
    usedAt: record.usedAt,
  };
}

/** 一条线序列的落盘形状校验。 */
export function isStoredLineSeries(value: unknown): value is StoredLineSeries {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record['key'] !== 'string' || record['key'] === '') return false;
  if (typeof record['venue'] !== 'string' || typeof record['ticker'] !== 'string') return false;
  if (record['market'] !== undefined && typeof record['market'] !== 'string') return false;
  if (typeof record['timeframe'] !== 'string') return false;
  if (!Array.isArray(record['points'])) return false;
  if (typeof record['updatedAt'] !== 'number' || !Number.isFinite(record['updatedAt'])) return false;
  if (typeof record['usedAt'] !== 'number' || !Number.isFinite(record['usedAt'])) return false;
  if (record['session'] !== undefined && typeof record['session'] !== 'string') return false;
  return true;
}
