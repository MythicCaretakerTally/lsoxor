// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 「这条历史够不够回答这次请求」的判据：覆盖、新鲜度、切片。
 *
 * 只认**已收盘**的 bar。调用方拿到的缓存里没有形成中的那一根，所以按 `limit`
 * 判断时允许少一根（与 Vela 的 `CachingDataFeed` 同义）；回补窗口（带 `to`）
 * 则要求窗口里的根数够。
 *
 * @module dsh-invest/client/history/query
 */

import type { BarRange, OHLCV } from '@luxalgo/vela';
import type { BarsHistory } from './bars-store.ts';
import { historyKeyOf, historyTimeframeMs, type HistoryIdentity, type HistoryRecord } from './types.ts';

/** 回答一次请求的选项。 */
export interface CachedBarsOptions {
  /** 现在（测试注入）。 */
  readonly now?: number;
  /** 缓存存储；缺省调用方自己的单例。 */
  readonly store: BarsHistory;
}

/** 一次请求要的最少根数：缺省按 Vela 的 500。 */
function limitOf(range: BarRange): number {
  const limit = range.limit;
  return limit === undefined || !Number.isFinite(limit) || limit <= 0 ? 500 : Math.floor(limit);
}

/**
 * 缓存能不能回答这次请求。
 * @param record - 缓存记录。
 * @param range - Vela 的 range。
 * @param timeframe - 周期。
 * @param now - 当前时间。
 * @returns 能回答时为 true。
 */
export function coversRange(
  record: HistoryRecord,
  range: BarRange,
  timeframe: string,
  now: number,
): boolean {
  const bars = record.bars;
  if (bars.length === 0) return false;
  const limit = limitOf(range);

  if (range.to !== undefined) {
    const upper = bars.filter((bar) => bar.time <= range.to!);
    if (upper.length === 0) return false;
    if (range.from !== undefined) {
      const coveredFrom = record.coveredFrom ?? bars[0]!.time;
      if (coveredFrom > range.from) return false;
      const window = upper.filter((bar) => bar.time >= range.from!);
      return window.length >= limit;
    }
    return upper.length >= limit;
  }

  const newest = bars[bars.length - 1]!;
  const fresh = now - newest.time <= 2 * historyTimeframeMs(timeframe);
  if (!fresh) return false;

  if (range.from !== undefined) {
    const coveredFrom = record.coveredFrom ?? bars[0]!.time;
    if (coveredFrom > range.from) return false;
    const window = bars.filter((bar) => bar.time >= range.from!);
    return window.length >= limit;
  }
  return bars.length >= limit - 1;
}

/**
 * 按请求切片；返回新数组，调用方改不到缓存。
 * @param bars - 已收盘的升序 bar。
 * @param range - Vela 的 range。
 * @returns 升序切片。
 */
export function sliceRange(bars: readonly OHLCV[], range: BarRange): OHLCV[] {
  let out = bars.map((bar) => ({ ...bar }));
  if (range.from !== undefined) out = out.filter((bar) => bar.time >= range.from!);
  if (range.to !== undefined) out = out.filter((bar) => bar.time <= range.to!);
  const limit = range.limit;
  if (limit !== undefined && Number.isFinite(limit) && limit > 0 && out.length > limit) {
    out = out.slice(-Math.floor(limit));
  }
  return out;
}

/**
 * 读缓存回答一次 bars 请求。
 *
 * 不满足（没覆盖到、最新一根太旧、根数不够）就返回 undefined，由调用方打上游。
 * @param identity - 序列身份。
 * @param range - Vela 的 range。
 * @param options - 存储与时钟。
 * @returns 升序缓存切片；不适合回答时 undefined。
 */
export async function cachedBarsFor(
  identity: HistoryIdentity,
  range: BarRange,
  options: CachedBarsOptions,
): Promise<OHLCV[] | undefined> {
  const key = historyKeyOf(identity);
  if (key === undefined) return undefined;
  const record = options.store.record(key) ?? await options.store.read(key);
  if (record === undefined) return undefined;
  if (!coversRange(record, range, identity.timeframe, options.now ?? Date.now())) return undefined;
  return sliceRange(record.bars, range);
}
