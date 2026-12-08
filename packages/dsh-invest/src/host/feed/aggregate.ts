// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 本地 K 线聚合：把细周期序列折成粗周期。
 *
 * 行情湖按 provider 的驱动周期归档（多数只有日线，加密还有分钟/小时）。图表要
 * 的周期未必在盘上，但往往能由更细的那条算出来——没有这一步，上游一断，本地
 * 历史再全也画不出来。
 *
 * 桶的规则只有一套：
 *  · `D` / `W` / `M` 用日历桶（UTC 零点 / ISO 周一 / 自然月 1 日）；
 *  · 其它周期用 epoch 对齐的固定时长桶（`floor(t / ms) * ms`）。这适用于连续
 *    市场；有交易时段的市场，交易所的 60 分线从 09:30 起算，按整点切会切错，
 *    所以调用方不给这类市场做日内聚合（见 `shared-feed` 的候选筛选）。
 *
 * open/close 取桶内首尾，high/low 取极值，volume/成交额求和；缺成交量的桶不补 0。
 *
 * @module dsh-invest/host/feed/aggregate
 */

import type { FeedBar } from './index.ts';
import { timeframeMsOf } from '../../shared/timeframe.ts';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/**
 * Vela 周期 → 毫秒。
 * @param timeframe - Vela 写法（`60` / `D` / `W` / `M` / `Y`）。
 * @returns 毫秒；认不出时 undefined。
 */
export function durationOf(timeframe: string): number | undefined {
  return timeframeMsOf(timeframe);
}

/**
 * 周期起点。
 * @param time - 桶内任意时刻。
 * @param timeframe - Vela 周期。
 * @returns 该周期的起点。
 */
export function bucketStartOf(time: number, timeframe: string): number {
  if (timeframe === 'M') {
    const date = new Date(time);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  }
  if (timeframe === 'Y') {
    const date = new Date(time);
    return Date.UTC(date.getUTCFullYear(), 0, 1);
  }
  if (timeframe === 'W') {
    // ISO 周从周一开始:getUTCDay() 的 0 是周日。
    const daysSinceMonday = (new Date(time).getUTCDay() + 6) % 7;
    return Math.floor(time / DAY_MS) * DAY_MS - daysSinceMonday * DAY_MS;
  }
  const duration = durationOf(timeframe);
  if (duration === undefined) throw new TypeError(`聚合周期 ${timeframe} 没有对应时长。`);
  return Math.floor(time / duration) * duration;
}

/**
 * 一根 K 线覆盖区间的右端（开区间）。
 * @param time - 周期起点。
 * @param timeframe - Vela 周期。
 * @returns 下一个周期的起点。
 */
export function bucketEndOf(time: number, timeframe: string): number {
  if (timeframe === 'M') {
    const date = new Date(time);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  }
  if (timeframe === 'Y') {
    const date = new Date(time);
    return Date.UTC(date.getUTCFullYear() + 1, 0, 1);
  }
  const duration = durationOf(timeframe);
  if (duration === undefined) throw new TypeError(`聚合周期 ${timeframe} 没有对应时长。`);
  return time + (timeframe === 'W' ? WEEK_MS : duration);
}

/**
 * 把细周期 K 线聚合成粗周期。
 *
 * 输入乱序也接受（先按时间排序再切桶）；空输入返回空数组。
 * @param bars - 细周期 K 线。
 * @param timeframe - 目标周期。
 * @returns 按时间升序的聚合 K 线。
 */
export function aggregateBars(bars: readonly FeedBar[], timeframe: string): FeedBar[] {
  const out: FeedBar[] = [];
  for (const bar of [...bars].sort((left, right) => left.time - right.time)) {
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
 * 聚合后按窗口裁剪。
 *
 * 用**重叠**而不是「起点落在窗口内」：月线起点是 1 日，调用方从 10-20 起读时，
 * 10 月那根仍然覆盖这个窗口。再留最后 `limit` 根，保证正在形成的那根在结果里。
 * @param bars - 已按时间升序的聚合 K 线。
 * @param timeframe - 目标周期。
 * @param from - 窗口起点（闭）。
 * @param to - 窗口终点（闭）。
 * @param limit - 最多返回几根。
 * @returns 窗口内的副本。
 */
export function selectAggregatedWindow(
  bars: readonly FeedBar[],
  timeframe: string,
  from: number,
  to: number,
  limit: number,
): FeedBar[] {
  const inside = bars.filter((bar) => bar.time <= to && bucketEndOf(bar.time, timeframe) > from);
  const capped = inside.length > limit ? inside.slice(inside.length - limit) : inside;
  return capped.map((bar) => ({ ...bar }));
}
