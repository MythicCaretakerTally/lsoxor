// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 周线 / 月线聚合。
 *
 * 深交所 K 线接口只有日线(`cycleType=32`);虽然它也有 `cycleType=33/34` 的周/月
 * 端点(实测 2012 年起的周线、2011-12 起的月线),本包仍**从日线聚合**:
 *
 *  · 一条代码路径、一份去重与窗口规则 —— 两个端点会给两份口径不同的 OHLC
 *    (周线端点的首根可能落在窗口外),同一只 ETF 在日线与周线上看出不一致;
 *  · 聚合规则写在这里、被用例钉住,而不是藏在「上游替你做了」里。
 *
 * 规则:open 取桶内**第一根**,close 取**最后一根**,high 取 max,low 取 min,
 * volume(与成交额,若每根都有)求和。桶的时间是**周期起点**的 `00:00 UTC`
 * (ISO 周 → 周一,自然月 → 1 日),不是桶内第一个交易日 —— 那才是「这根 K 线
 * 的开盘时间」的语义,也让同一根周/月线在整段周期内保持同一个时间戳。
 *
 * 时间戳必须是 UTC 零点:调用方(核心 HostFeed)按 UTC 日界对齐,`aggregateBars`
 * 也按 UTC 切桶;传入带时分秒的时刻会让它跨桶。
 *
 * @module dsh-invest-provider-szse/host/aggregate
 */

import type { FeedBar } from 'dsh-invest';

/** 一天。时间戳都是 UTC 零点,所以按整天相减不会漂。 */
const DAY_MS = 86_400_000;

/** 能由日线聚合出来的周期。 */
export type AggregateTimeframe = 'W' | 'M';

/** 日 / 周 / 月；窗口裁剪需要日线也能算右端。 */
export type BarTimeframe = 'D' | AggregateTimeframe;

/**
 * 周期起点。
 * @param time - 交易日(UTC 零点)。
 * @param timeframe - 周或月。
 * @returns 该周期的起点(UTC 零点)。
 */
export function bucketStartOf(time: number, timeframe: AggregateTimeframe): number {
  if (timeframe === 'M') {
    const date = new Date(time);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  }
  // ISO 周从周一开始:`getUTCDay()` 的 0 是周日,换算成「距周一几天」。
  const daysSinceMonday = (new Date(time).getUTCDay() + 6) % 7;
  return time - daysSinceMonday * DAY_MS;
}

/**
 * 一根 K 线覆盖区间的右端（开区间）。
 *
 * 选窗口用**重叠**而不是「起点落在窗口内」：月线的起点是 1 日，调用方从 10-20
 * 起读时，10 月那根月线仍然覆盖 10-20，不能丢。日线的右端是次日零点。
 * @param time - 周期起点（UTC 零点）。
 * @param timeframe - 日 / 周 / 月。
 * @returns 下一个周期的起点。
 */
export function bucketEndOf(time: number, timeframe: BarTimeframe): number {
  if (timeframe === 'D') return time + DAY_MS;
  if (timeframe === 'W') return time + 7 * DAY_MS;
  const date = new Date(time);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

/**
 * 裁出调用方要的那一段。
 *
 * 先按桶重叠取窗口，再留**最后** `limit` 根；窗口含正在形成的那根时，最新的一根
 * 必须在结果里（与上交所同一个规则）。
 * @param bars - 已按时间升序的日线或聚合结果。
 * @param timeframe - 序列的周期。
 * @param from - 窗口起点（epoch 毫秒）。
 * @param to - 窗口终点（epoch 毫秒）。
 * @param limit - 最多返回几根。
 * @returns 窗口内的副本（数量 ≤ limit）。
 */
export function selectWindow(
  bars: readonly FeedBar[],
  timeframe: BarTimeframe,
  from: number,
  to: number,
  limit: number,
): FeedBar[] {
  const inside = bars.filter((bar) => bar.time <= to && bucketEndOf(bar.time, timeframe) > from);
  const capped = inside.length > limit ? inside.slice(inside.length - limit) : inside;
  return capped.map((bar) => ({ ...bar }));
}

/** 聚合中的一根。`hasVolume` 用来看「这个桶里到底有没有成交量」。 */
interface Bucket {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  hasVolume: boolean;
  quoteVolume: number;
  hasQuoteVolume: boolean;
}

/**
 * 把日线聚合成周线 / 月线。
 *
 * 输入乱序也接受(按时间排序后再切桶);空输入返回空数组。缺成交量的那根不参与
 * 求和,整桶都没有成交量时输出不带 `volume` —— 给 0 会被画成「零成交」。
 * @param bars - 日线。
 * @param timeframe - 周或月。
 * @returns 按时间升序的聚合 K 线。
 */
export function aggregateBars(bars: readonly FeedBar[], timeframe: AggregateTimeframe): FeedBar[] {
  const sorted = [...bars].sort((a, b) => a.time - b.time);
  const buckets = new Map<number, Bucket>();

  for (const bar of sorted) {
    const time = bucketStartOf(bar.time, timeframe);
    const existing = buckets.get(time);
    if (existing === undefined) {
      buckets.set(time, {
        time,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume ?? 0,
        hasVolume: bar.volume !== undefined,
        quoteVolume: bar.quoteVolume ?? 0,
        hasQuoteVolume: bar.quoteVolume !== undefined,
      });
      continue;
    }
    existing.high = Math.max(existing.high, bar.high);
    existing.low = Math.min(existing.low, bar.low);
    existing.close = bar.close;
    if (bar.volume !== undefined) {
      existing.volume += bar.volume;
      existing.hasVolume = true;
    }
    if (bar.quoteVolume !== undefined) {
      existing.quoteVolume += bar.quoteVolume;
      existing.hasQuoteVolume = true;
    }
  }

  return [...buckets.values()]
    .sort((a, b) => a.time - b.time)
    .map((bucket) => ({
      time: bucket.time,
      open: bucket.open,
      high: bucket.high,
      low: bucket.low,
      close: bucket.close,
      ...(bucket.hasVolume ? { volume: bucket.volume } : {}),
      ...(bucket.hasQuoteVolume ? { quoteVolume: bucket.quoteVolume } : {}),
    }));
}
