// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 周线 / 月线聚合与窗口裁剪。
 *
 * 上游只有日线(`dayk`),没有周期参数;周/月只能由本包从日线算出来。两条规则
 * 写在这里、被用例钉住,而不是藏在「上游替你做了」里:
 *
 *  · **桶的时间是周期起点**的 `00:00 UTC`(ISO 周 → 周一,自然月 → 1 日),不是
 *    桶内第一个交易日 —— 那才是「这根 K 线的开盘时间」的语义,也让同一根周/月线
 *    在整段周期内保持同一个时间戳。
 *  · **open 取桶内第一根,close 取最后一根,high 取 max,low 取 min,volume 求和**。
 *
 * 时间戳必须是 UTC 零点:核心 HostFeed 按 UTC 日界对齐,这里也按 UTC 切桶;传入
 * 带时分秒的时刻会让它跨桶。
 *
 * @module dsh-invest-provider-sse/host/aggregate
 */

import type { FeedBar } from 'dsh-invest';

/** 一天。时间戳都是 UTC 零点,所以按整天相减不会漂。 */
const DAY_MS = 86_400_000;

/** 能由日线聚合出来的周期。 */
export type AggregateTimeframe = 'W' | 'M';

/** 日线与聚合周期。 */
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
 * 一根 K 线覆盖区间的右端(开区间)。
 *
 * 选窗口用**重叠**而不是「起点落在窗口内」:核心给缺省窗口用的 7d / 30d 是按
 * epoch 对齐的(见 `host/feed/index.ts` 的 `bucketOf`),与 ISO 周 / 自然月不是
 * 同一套边界。只认 `time >= from` 会把当前正在形成的月线丢掉(它的起点 1 日
 * 可能早于窗口起点),图上就少一根;日线的右端是次日零点,所以 `time <= to`
 * 仍然包含 `to` 当天那根。
 * @param time - 周期起点(UTC 零点)。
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
 * 把日线聚合成周线 / 月线。
 *
 * 输入乱序也接受(先按时间排序再切桶);空输入返回空数组。缺成交量的那根不参与
 * 求和,整桶都没有成交量时输出不带 `volume` —— 给 0 会被画成「零成交」。
 * @param bars - 日线。
 * @param timeframe - 周或月。
 * @returns 按时间升序的聚合 K 线。
 */
export function aggregateBars(bars: readonly FeedBar[], timeframe: AggregateTimeframe): FeedBar[] {
  const out: FeedBar[] = [];
  for (const bar of [...bars].sort((a, b) => a.time - b.time)) {
    const time = bucketStartOf(bar.time, timeframe);
    const last = out[out.length - 1];
    if (last === undefined || last.time !== time) {
      out.push({
        time,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        ...(bar.volume === undefined ? {} : { volume: bar.volume }),
      });
      continue;
    }
    last.high = Math.max(last.high, bar.high);
    last.low = Math.min(last.low, bar.low);
    last.close = bar.close;
    if (bar.volume !== undefined) last.volume = (last.volume ?? 0) + bar.volume;
  }
  return out;
}

/**
 * 裁出调用方要的那一段。
 *
 * 上游一次给整段历史(实测 5271 根),不裁会把 5000 根全画到「最近 300 根」的图里。
 * 先按重叠取窗口,再留**最后** `limit` 根:窗口含正在形成的那根时,最新的一根
 * 必须在结果里。
 * @param bars - 已按时间升序的序列(日线或聚合结果)。
 * @param timeframe - 序列的周期。
 * @param from - 窗口起点(epoch 毫秒)。
 * @param to - 窗口终点(epoch 毫秒)。
 * @param limit - 最多返回几根。
 * @returns 窗口内的副本(数量 ≤ limit)。
 */
export function selectWindow(
  bars: readonly FeedBar[],
  timeframe: BarTimeframe,
  from: number,
  to: number,
  limit: number,
): FeedBar[] {
  const inside = bars.filter((bar) => bar.time <= to && bucketEndOf(bar.time, timeframe) > from);
  return inside.length > limit ? inside.slice(inside.length - limit) : inside;
}
