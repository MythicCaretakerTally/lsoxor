/**
 * 浏览器行情历史的唯一存储：内存镜像 + IndexedDB 持久层 + 按字节 LRU。
 *
 * 为什么不是 localStorage：已收盘的 K 线是不可变、会持续变长的数据，放在 5 MiB
 * 的同步 JSON 里既装不下，也会在每次写入时卡住主线程。这里的持久层是
 * IndexedDB，内存里只留当前页面用到的那几份，`get()` 仍然是同步的
 * （`ChartController.getState()` 需要）。
 *
 * 读路径：`read()` 先看内存，未命中才读 IndexedDB；同一 key 的并发读只发一次。
 * 写路径：`merge()` 合并去重后先更新内存，再按 150ms 窗口批量落盘；`flush()`
 * 给测试与卸载前使用。失败一律降级成「本次会话只有内存」，不影响图表。
 *
 * @module dsh-invest/client/history/bars-store
 */

import type { OHLCV } from '@luxalgo/vela';
import { createIdbPersistence, type HistoryPersistence } from './persistence.ts';
import {
  bytesOf,
  bytesOfLine,
  decodeBars,
  decodeLinePoints,
  historyKeyOf,
  historyTimeframeMs,
  isStoredLineSeries,
  isStoredSeries,
  normalizeIdentity,
  storedLineOf,
  storedOf,
  type HistoryIdentity,
  type HistoryLinePoint,
  type HistoryRecord,
  type LineRecord,
  type SeriesMeta,
  type StoredSeries,
} from './types.ts';

/** 构造参数（测试注入持久面/时钟/容量）。 */
export interface BarsHistoryOptions {
  /** 持久面；缺省用 IndexedDB，`null` 关闭持久化。 */
  readonly persistence?: HistoryPersistence | null;
  /** 整库上限（字节）；缺省 64 MiB。 */
  readonly maxBytes?: number;
  /** 时钟；缺省 `Date.now`。 */
  readonly now?: () => number;
  /** 诊断出口；缺省静默（缓存不是正确性的一部分）。 */
  readonly warn?: (message: string) => void;
}

/** 合并选项。 */
export interface MergeHistoryOptions {
  /** 只收已收盘的 bar；缺省 true。 */
  readonly closedOnly?: boolean;
  /** 这一次读取证明覆盖到的最早时间。 */
  readonly coveredFrom?: number;
}

/** 历史存储面。 */
export interface BarsHistory {
  /** 同步读内存；没加载过时为 undefined。 */
  get(key: string): readonly OHLCV[] | undefined;
  /** 读一条序列（内存或 IndexedDB）；没有/坏掉时 undefined。 */
  read(key: string): Promise<HistoryRecord | undefined>;
  /** 合并一段 bar，返回合并后的升序数组。 */
  merge(
    identity: HistoryIdentity,
    bars: readonly OHLCV[],
    options?: MergeHistoryOptions,
  ): Promise<readonly OHLCV[]>;
  /** 记下「这条序列已证明覆盖到 from」。 */
  markCovered(key: string, from: number): void;
  /** 已证明覆盖到的最早时间。 */
  coveredFrom(key: string): number | undefined;
  /** 内存里的整条记录（诊断/测试）。 */
  record(key: string): HistoryRecord | undefined;
  /** 同步读一条线序列（spark / trends）。 */
  getLine(key: string): readonly HistoryLinePoint[] | undefined;
  /** 读一条线序列（内存或 IndexedDB）。 */
  readLine(key: string): Promise<LineRecord | undefined>;
  /** 覆盖写一条线序列（spark / trends 是「最近一窗」，不 merge）。 */
  writeLine(identity: HistoryIdentity, points: readonly HistoryLinePoint[]): Promise<void>;
  /** 内存里的线序列记录。 */
  recordLine(key: string): LineRecord | undefined;
  /** 当前内存条数与估算字节。 */
  stats(): { readonly keys: number; readonly bytes: number };
  /** 把待写队列刷进持久层。 */
  flush(): Promise<void>;
  /** 清空内存与持久层。 */
  clear(): Promise<void>;
}

/** 缺省整库上限：足够几十条 1000 根序列，又不会悄悄吃掉用户的配额。 */
export const DEFAULT_HISTORY_MAX_BYTES = 64 * 1024 * 1024;

/** 写回合并窗口；一次 progressive 的多批 bar 只落一次盘。 */
export const HISTORY_WRITE_DELAY_MS = 150;

/** 按时间升序去重；后到的 bar 覆盖同时间的前一份。 */
function mergeBars(
  existing: readonly OHLCV[],
  incoming: readonly OHLCV[],
): OHLCV[] {
  const byTime = new Map<number, OHLCV>();
  for (const bar of existing) byTime.set(bar.time, bar);
  for (const bar of incoming) {
    if (!Number.isFinite(bar.time)) continue;
    byTime.set(bar.time, { ...bar });
  }
  return [...byTime.values()].sort((left, right) => left.time - right.time);
}

/** 一根 bar 是否已收盘（按周期与当前时钟判断）。 */
export function isClosedBar(bar: OHLCV, timeframe: string, now: number): boolean {
  return Number.isFinite(bar.time) && bar.time + historyTimeframeMs(timeframe) <= now;
}

/** 只留已收盘的 bar。 */
function closedBars(bars: readonly OHLCV[], timeframe: string, now: number): OHLCV[] {
  return bars.filter((bar) => isClosedBar(bar, timeframe, now));
}

/**
 * 造一份历史存储。
 * @param options - 持久面、容量、时钟与诊断出口。
 * @returns 存储面。
 */
export function createBarsHistory(options: BarsHistoryOptions = {}): BarsHistory {
  const now = options.now ?? Date.now;
  const warn = options.warn ?? (() => { /* 缺省静默 */ });
  const maxBytes = Math.max(1, options.maxBytes ?? DEFAULT_HISTORY_MAX_BYTES);
  const persistence = options.persistence === undefined
    ? createIdbPersistence({ warn })
    : options.persistence ?? undefined;

  const series = new Map<string, HistoryRecord>();
  const lines = new Map<string, LineRecord>();
  const meta = new Map<string, SeriesMeta>();
  const inflightReads = new Map<string, Promise<HistoryRecord | undefined>>();
  const inflightLineReads = new Map<string, Promise<LineRecord | undefined>>();
  const dirty = new Set<string>();
  const dirtyLines = new Set<string>();
  const metaDirty = new Set<string>();
  let writeTimer: ReturnType<typeof setTimeout> | undefined;
  let totalBytes = 0;
  let ready: Promise<void> | undefined;

  const enabled = (): HistoryPersistence | undefined => persistence;

  const ensureReady = (): Promise<void> => {
    if (ready !== undefined) return ready;
    ready = (async () => {
      let rows: readonly SeriesMeta[] = [];
      try {
        rows = await enabled()?.loadMeta() ?? [];
      } catch {
        rows = [];
      }
      for (const row of rows) {
        if (row.bytes <= 0) continue;
        meta.set(row.key, row);
        totalBytes += row.bytes;
      }
      prune();
    })();
    return ready;
  };

  const schedule = (): void => {
    if (writeTimer !== undefined) return;
    writeTimer = setTimeout(() => {
      writeTimer = undefined;
      void flush();
    }, HISTORY_WRITE_DELAY_MS);
  };

  const touch = (key: string, persist = true): void => {
    const record = series.get(key);
    const at = now();
    if (record !== undefined) series.set(key, { ...record, usedAt: at });
    const entry = meta.get(key);
    if (entry !== undefined) {
      meta.set(key, { ...entry, usedAt: at });
      if (persist) {
        metaDirty.add(key);
        schedule();
      }
    }
  };

  const remember = (key: string, record: HistoryRecord): void => {
    const previous = meta.get(key);
    const bytes = bytesOf(key, record.bars.length);
    series.set(key, record);
    meta.set(key, { key, bytes, updatedAt: record.updatedAt, usedAt: record.usedAt });
    totalBytes += bytes - (previous?.bytes ?? 0);
    dirty.add(key);
    metaDirty.delete(key);
    schedule();
  };

  /** 从持久层读回来的那条：只进内存与账本，不再写回。 */
  const adopt = (key: string, record: HistoryRecord): void => {
    const previous = meta.get(key);
    const bytes = bytesOf(key, record.bars.length);
    series.set(key, record);
    meta.set(key, { key, bytes, updatedAt: record.updatedAt, usedAt: record.usedAt });
    totalBytes += bytes - (previous?.bytes ?? 0);
    metaDirty.add(key);
    schedule();
  };

  const rememberLine = (key: string, record: LineRecord): void => {
    const previous = meta.get(key);
    const bytes = bytesOfLine(key, record.points.length);
    lines.set(key, record);
    meta.set(key, { key, bytes, updatedAt: record.updatedAt, usedAt: record.usedAt });
    totalBytes += bytes - (previous?.bytes ?? 0);
    dirtyLines.add(key);
    metaDirty.delete(key);
    schedule();
  };

  const adoptLine = (key: string, record: LineRecord): void => {
    const previous = meta.get(key);
    const bytes = bytesOfLine(key, record.points.length);
    lines.set(key, record);
    meta.set(key, { key, bytes, updatedAt: record.updatedAt, usedAt: record.usedAt });
    totalBytes += bytes - (previous?.bytes ?? 0);
    metaDirty.add(key);
    schedule();
  };

  const forget = (key: string): void => {
    const previous = meta.get(key);
    if (previous !== undefined) totalBytes = Math.max(0, totalBytes - previous.bytes);
    series.delete(key);
    lines.delete(key);
    meta.delete(key);
    dirty.delete(key);
    dirtyLines.delete(key);
    metaDirty.delete(key);
    try {
      void enabled()?.remove(key)?.catch?.(() => { /* 缓存清理失败不影响内存 */ });
    } catch {
      /* 同上 */
    }
  };

  const prune = (): void => {
    if (totalBytes <= maxBytes) return;
    const target = Math.max(1, Math.floor(maxBytes * 0.9));
    const victims = [...meta.values()].sort((left, right) => (
      left.usedAt - right.usedAt || left.updatedAt - right.updatedAt
    ));
    for (const victim of victims) {
      if (totalBytes <= target) break;
      forget(victim.key);
    }
  };

  const flush = async (): Promise<void> => {
    if (writeTimer !== undefined) {
      clearTimeout(writeTimer);
      writeTimer = undefined;
    }
    const store = enabled();
    if (store === undefined) {
      dirty.clear();
      dirtyLines.clear();
      metaDirty.clear();
      return;
    }
    const writes = [...dirty];
    dirty.clear();
    for (const key of writes) {
      const record = series.get(key);
      const entry = meta.get(key);
      if (record === undefined || entry === undefined) continue;
      try {
        await store.write(storedOf(record, record.identity), entry);
      } catch {
        /* 配额/锁/坏库：下一次 merge 再试 */
      }
    }
    const lineWrites = [...dirtyLines];
    dirtyLines.clear();
    for (const key of lineWrites) {
      const record = lines.get(key);
      const entry = meta.get(key);
      if (record === undefined || entry === undefined) continue;
      try {
        await store.writeLine(storedLineOf(record), entry);
      } catch {
        /* 同 bar：下一次写再试 */
      }
    }
    const touches = [...metaDirty];
    metaDirty.clear();
    for (const key of touches) {
      const entry = meta.get(key);
      if (entry === undefined) continue;
      try {
        await store.touch(entry);
      } catch {
        /* 同上 */
      }
    }
  };

  const read = async (key: string): Promise<HistoryRecord | undefined> => {
    const memory = series.get(key);
    if (memory !== undefined) {
      touch(key);
      return memory;
    }
    const pending = inflightReads.get(key);
    if (pending !== undefined) return pending;
    const flight = (async (): Promise<HistoryRecord | undefined> => {
      await ensureReady();
      const cached = series.get(key);
      if (cached !== undefined) {
        touch(key);
        return cached;
      }
      let stored: StoredSeries | undefined;
      try {
        stored = await enabled()?.read(key);
      } catch {
        stored = undefined;
      }
      if (stored === undefined || !isStoredSeries(stored) || stored.key !== key) return undefined;
      const identity = normalizeIdentity({
        venue: stored.venue,
        ticker: stored.ticker,
        timeframe: stored.timeframe,
        ...(stored.session === undefined ? {} : { session: stored.session }),
      });
      if (identity === undefined) {
        void enabled()?.remove(key);
        return undefined;
      }
      const bars = mergeBars([], decodeBars(stored.bars));
      if (bars.length === 0) {
        void enabled()?.remove(key);
        return undefined;
      }
      const at = now();
      const record: HistoryRecord = {
        key,
        identity,
        bars,
        ...(stored.coveredFrom === undefined ? {} : { coveredFrom: stored.coveredFrom }),
        updatedAt: stored.updatedAt,
        usedAt: at,
      };
      adopt(key, record);
      prune();
      return record;
    })();
    inflightReads.set(key, flight);
    try {
      return await flight;
    } finally {
      inflightReads.delete(key);
    }
  };

  const readLine = async (key: string): Promise<LineRecord | undefined> => {
    const memory = lines.get(key);
    if (memory !== undefined) {
      touch(key);
      return memory;
    }
    const pending = inflightLineReads.get(key);
    if (pending !== undefined) return pending;
    const flight: Promise<LineRecord | undefined> = (async () => {
      await ensureReady();
      const cached = lines.get(key);
      if (cached !== undefined) {
        touch(key);
        return cached;
      }
      let stored: Awaited<ReturnType<HistoryPersistence['readLine']>>;
      try {
        stored = await enabled()?.readLine(key);
      } catch {
        stored = undefined;
      }
      if (stored === undefined || !isStoredLineSeries(stored) || stored.key !== key) return undefined;
      const identity = normalizeIdentity({
        venue: stored.venue,
        ticker: stored.ticker,
        timeframe: stored.timeframe,
        ...(stored.session === undefined ? {} : { session: stored.session }),
      });
      if (identity === undefined) {
        void enabled()?.remove(key);
        return undefined;
      }
      const points = decodeLinePoints(stored.points);
      if (points.length === 0) {
        void enabled()?.remove(key);
        return undefined;
      }
      const record: LineRecord = {
        key,
        identity,
        points,
        updatedAt: stored.updatedAt,
        usedAt: now(),
      };
      adoptLine(key, record);
      prune();
      return record;
    })();
    inflightLineReads.set(key, flight);
    try {
      return await flight;
    } finally {
      inflightLineReads.delete(key);
    }
  };

  return {
    get(key) {
      const record = series.get(key);
      if (record === undefined) return undefined;
      touch(key, false);
      return record.bars;
    },

    read,

    async merge(identity, bars, mergeOptions = {}) {
      const normalized = normalizeIdentity(identity);
      const key = normalized === undefined ? undefined : historyKeyOf(normalized);
      if (normalized === undefined || key === undefined) return [];
      await ensureReady();
      const at = now();
      const incoming = mergeOptions.closedOnly === false
        ? bars
        : closedBars(bars, normalized.timeframe, at);
      const existing = series.get(key);
      const merged = mergeBars(existing?.bars ?? [], incoming);
      if (merged.length === 0 && existing === undefined) return [];
      const coveredFrom = mergeOptions.coveredFrom === undefined
        ? existing?.coveredFrom
        : existing?.coveredFrom === undefined
          ? mergeOptions.coveredFrom
          : Math.min(existing.coveredFrom, mergeOptions.coveredFrom);
      const record: HistoryRecord = {
        key,
        identity: normalized,
        bars: merged,
        ...(coveredFrom === undefined ? {} : { coveredFrom }),
        updatedAt: at,
        usedAt: at,
      };
      remember(key, record);
      prune();
      return merged;
    },

    getLine(key) {
      const record = lines.get(key);
      if (record === undefined) return undefined;
      touch(key, false);
      return record.points;
    },

    readLine,

    async writeLine(identity, points) {
      const normalized = normalizeIdentity(identity);
      const key = normalized === undefined ? undefined : historyKeyOf(normalized);
      if (normalized === undefined || key === undefined) return;
      await ensureReady();
      const at = now();
      const record: LineRecord = {
        key,
        identity: normalized,
        points: points.map((point) => ({ ...point })),
        updatedAt: at,
        usedAt: at,
      };
      rememberLine(key, record);
      prune();
    },

    recordLine(key) {
      return lines.get(key);
    },

    markCovered(key, from) {
      const record = series.get(key);
      if (record === undefined) return;
      const coveredFrom = record.coveredFrom === undefined ? from : Math.min(record.coveredFrom, from);
      if (coveredFrom === record.coveredFrom) return;
      record.coveredFrom = coveredFrom;
      const entry = meta.get(key);
      if (entry !== undefined) meta.set(key, { ...entry, updatedAt: now() });
      dirty.add(key);
      schedule();
    },

    coveredFrom(key) {
      return series.get(key)?.coveredFrom;
    },

    record(key) {
      return series.get(key);
    },

    stats() {
      return { keys: series.size + lines.size, bytes: totalBytes };
    },

    flush,

    async clear() {
      if (writeTimer !== undefined) {
        clearTimeout(writeTimer);
        writeTimer = undefined;
      }
      series.clear();
      lines.clear();
      meta.clear();
      dirty.clear();
      dirtyLines.clear();
      metaDirty.clear();
      inflightReads.clear();
      inflightLineReads.clear();
      totalBytes = 0;
      ready = undefined;
      await enabled()?.clear();
    },
  };
}

let shared: BarsHistory | undefined;

/**
 * 页面共享的历史存储（图页、详情、订单图、昨收、预测共用的那一份）。
 * @returns 单例。
 */
export function barsHistory(): BarsHistory {
  shared ??= createBarsHistory();
  return shared;
}

/** 测试/诊断：替换单例（`undefined` 会重建）。 */
export function setBarsHistory(next: BarsHistory | undefined): void {
  shared = next;
}
