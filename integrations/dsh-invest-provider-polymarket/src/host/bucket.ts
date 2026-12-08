/**
 * 概率点 → K 线桶。
 *
 * 上游 `prices-history` 没有 OHLC:它给的是「某一刻的中间价」。所以 K 线是**聚**
 * 出来的 —— open 取桶内第一个点、close 取最后一个点、high/low 取极值。这不是
 * 「上游 K 线的替代品」,而是概率序列的忠实画法;成交量留 `undefined`(上游没有
 * 这个数,补 0 会被画成「零成交」)。
 *
 * 三个时间约定(与核心一致,并且被用例钉住):
 *  · 分钟/小时/4h 桶按 epoch 毫秒向下取整,天然是 UTC;
 *  · 日线桶是 `00:00 UTC`(不是任何市场的本地零点);
 *  · 周线桶是**周一** `00:00 UTC`,月线桶是 1 日 `00:00 UTC`。
 *
 * @module dsh-invest-provider-polymarket/host/bucket
 */

import type { Bar, Resolution } from 'dsh-invest';
import type { PricePoint } from './parse.ts';

/** 一小时。 */
const HOUR_MS = 3_600_000;

/** 一天。 */
const DAY_MS = 86_400_000;

/**
 * 周期的名义长度(只用来**回推**窗口和判断「一页够不够」)。
 *
 * 月按 30 天算:它是回推窗口的近似,不参与切桶(月桶按日历在
 * {@link bucketStartOf} 里算)。
 */
const NOMINAL_MS: Readonly<Record<string, number>> = Object.freeze({
  '1h': HOUR_MS,
  '4h': 4 * HOUR_MS,
  '1d': DAY_MS,
  '1w': 7 * DAY_MS,
  '1M': 30 * DAY_MS,
});

/**
 * 周期的名义长度。
 * @param timeframe - 契约周期。
 * @returns 毫秒;未知周期 undefined。
 */
export function barMsOf(timeframe: Resolution): number | undefined {
  return NOMINAL_MS[timeframe];
}

/**
 * 一刻属于哪个桶(桶的起始时刻,epoch 毫秒,UTC)。
 * @param timeMs - 点/bar 的时刻。
 * @param timeframe - 契约周期。
 * @returns 桶起点;未知周期 undefined。
 */
export function bucketStartOf(timeMs: number, timeframe: Resolution): number | undefined {
  switch (timeframe) {
    case '1h':
      return Math.floor(timeMs / HOUR_MS) * HOUR_MS;
    case '4h':
      return Math.floor(timeMs / (4 * HOUR_MS)) * (4 * HOUR_MS);
    case '1d':
      return Math.floor(timeMs / DAY_MS) * DAY_MS;
    case '1w': {
      const day = Math.floor(timeMs / DAY_MS);
      // 1970-01-01 是周四;`(day + 4) % 7` 的 0 是周日。
      const weekday = (day + 4) % 7;
      return (day - ((weekday + 6) % 7)) * DAY_MS;
    }
    case '1M': {
      const date = new Date(timeMs);
      return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    }
    default:
      return undefined;
  }
}

/**
 * 一个桶在聚合中的状态。
 *
 * `open` 只在第一次遇到该桶时写;后面的点只更新 high/low/close。
 */
interface Bucket {
  readonly time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

/**
 * 把价格点聚成 K 线。
 *
 * 输入可以乱序(先按时间排序);同一时刻的重复点保留**最后**一个 —— 上游偶尔
 * 回两个同秒的点,先到的那条不该决定 open。
 * @param points - 概率点。
 * @param timeframe - 契约周期。
 * @returns 按 `eventTime` 升序的 K 线;没有点时为空数组。
 */
export function barsOfPoints(points: readonly PricePoint[], timeframe: Resolution): Bar[] {
  const sorted = [...points].sort((a, b) => a.time - b.time);
  const buckets = new Map<number, Bucket>();
  let previousTime = Number.NaN;

  for (const point of sorted) {
    // 同刻去重:后到的覆盖先到的 close,并且**不**再参与 open/high/low。
    if (point.time === previousTime) {
      const bucketTime = bucketStartOf(point.time, timeframe);
      const existing = bucketTime === undefined ? undefined : buckets.get(bucketTime);
      if (existing !== undefined) {
        existing.high = Math.max(existing.high, point.price);
        existing.low = Math.min(existing.low, point.price);
        existing.close = point.price;
      }
      continue;
    }
    previousTime = point.time;
    const bucketTime = bucketStartOf(point.time, timeframe);
    if (bucketTime === undefined) continue;
    const existing = buckets.get(bucketTime);
    if (existing === undefined) {
      buckets.set(bucketTime, {
        time: bucketTime,
        open: point.price,
        high: point.price,
        low: point.price,
        close: point.price,
      });
      continue;
    }
    existing.high = Math.max(existing.high, point.price);
    existing.low = Math.min(existing.low, point.price);
    existing.close = point.price;
  }

  return [...buckets.values()]
    .sort((a, b) => a.time - b.time)
    .map((bucket) => ({
      eventTime: bucket.time as Bar['eventTime'],
      open: bucket.open,
      high: bucket.high,
      low: bucket.low,
      close: bucket.close,
    }));
}

/**
 * 裁出一页。
 *
 * 三条 P0:
 *  · 只看 `eventTime` 落在 `[from, to]` 内的 bar(闭区间);
 *  · 按 `eventTime` 去重,同刻留**最后**一条;
 *  · 超过 `limit` 时留 **tail**(紧邻 `to` 的那一段),不是 head —— 图表的回溯
 *    分页靠这一条才能一页页往前接。
 * @param bars - 升序 K 线(允许有重复时刻)。
 * @param from - 窗口起点(含)。
 * @param to - 窗口终点(含)。
 * @param limit - 最多返回几根。
 * @returns 一页(可能只有几根,也可能是空页)。
 */
export function pageOfBars(
  bars: readonly Bar[],
  from: number,
  to: number,
  limit: number,
): Bar[] {
  const inside = bars.filter((bar) => bar.eventTime >= from && bar.eventTime <= to);
  if (inside.length === 0) return [];
  // 同刻留最后一条:上游的价格序列是「后到的覆盖先到的」。
  const deduped = new Map<number, Bar>();
  for (const bar of inside) deduped.set(bar.eventTime, bar);
  const ordered = [...deduped.values()].sort((a, b) => a.eventTime - b.eventTime);
  const capped = Math.max(1, Math.floor(limit));
  return ordered.length > capped ? ordered.slice(ordered.length - capped) : ordered;
}
