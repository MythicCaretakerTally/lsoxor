// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 周线 / 月线聚合与窗口裁剪。
 *
 * FMP 的 EOD 只有日线,没有周期参数;周/月只能由本包从日线算出来。两条规则写在
 * 这里、被用例钉住,而不是藏在「上游替你做了」里:
 *
 *  · **桶的时间是周期起点**的 00:00 UTC(ISO 周 → 周一,自然月 → 1 日),不是
 *    桶内第一个交易日 —— 那才是「这根 K 线的开盘时间」的语义。
 *  · **open 取桶内第一根,close 取最后一根,high 取 max,low 取 min,volume 求和**。
 *
 * @module dsh-invest-provider-fmp/host/aggregate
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
 * 选窗口用**重叠**而不是「起点落在窗口内」:Vela 的 `W`/`M` 窗口是按固定毫秒数
 * 往前推的(7d / 30d),与 ISO 周 / 自然月不是同一套边界。只认 `time >= from`
 * 会把当前正在形成的月线丢掉(它的起点 1 日可能早于窗口起点)。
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
 * 计价成交额同样求和(它是上游的 VWAP×成交量,聚合后仍然可加)。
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
        ...(bar.quoteVolume === undefined ? {} : { quoteVolume: bar.quoteVolume }),
      });
      continue;
    }
    last.high = Math.max(last.high, bar.high);
    last.low = Math.min(last.low, bar.low);
    last.close = bar.close;
    if (bar.volume !== undefined) last.volume = (last.volume ?? 0) + bar.volume;
    if (bar.quoteVolume !== undefined) last.quoteVolume = (last.quoteVolume ?? 0) + bar.quoteVolume;
  }
  return out;
}

/**
 * 裁出调用方要的那一段。
 *
 * 上游按 `from/to` 给整段(可能几千根),不裁会把整段历史画进「最近 300 根」的图里。
 * 先按重叠取窗口,再留**最后** `limit` 根:窗口含正在形成的那根时,最新的一根必须
 * 在结果里。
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
