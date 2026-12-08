/**
 * hover 图的纯几何：交易时段压缩、价格轴与分时均价。
 *
 * 时段压缩与自选走势列同一口径：午休、收盘集合竞价和缺分钟不摊平，按真实
 * 交易窗口累计时间；连续市场退化成一段完整窗口。
 *
 * @module dsh-invest/client/quote-hover-chart-model
 */

import type { OHLCV } from '@luxalgo/vela';
import { openWindows } from '../shared/venue-session.ts';
import type { VenueClock } from '../shared/venue-clock.ts';

/** 一段绘图窗口，升序、半开。 */
export interface HoverWindow {
  readonly from: number;
  readonly to: number;
}

/** 图表涨跌方向。 */
export type HoverTrend = 'up' | 'down' | 'flat';

/** 时间轴上的一个标签。 */
export interface HoverTimeTick {
  readonly ratio: number;
  readonly time: number;
  readonly align: 'start' | 'middle' | 'end';
}

/** 分时时间轴。 */
export interface HoverSessionAxis {
  readonly ticks: readonly HoverTimeTick[];
  /** 午休等休市段在压缩轴上的位置。 */
  readonly breaks: readonly number[];
}

/** 价格轴。 */
export interface HoverPriceScale {
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly ticks: readonly number[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * 交易窗口。连续市场（没有 clock）退化成 [from, to]。
 * @param clock - 交易所时钟；连续市场 undefined。
 * @param from - 起始时间。
 * @param to - 结束时间。
 * @returns 升序半开窗口。
 */
export function sessionWindowsOf(
  clock: VenueClock | undefined,
  from: number,
  to: number,
): HoverWindow[] {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return [];
  if (clock === undefined) return [{ from, to }];
  return openWindows(clock, { from, to }, 'regular').map(([start, end]) => ({ from: start, to: end }));
}

function totalOf(windows: readonly HoverWindow[]): number {
  return windows.reduce((sum, window) => sum + Math.max(0, window.to - window.from), 0);
}

/**
 * 一个时刻在交易窗口里的横坐标比例（0..1）。
 * @param time - epoch 毫秒。
 * @param windows - 升序交易窗口。
 * @returns 比例；窗口为空时为 0。
 */
export function ratioInWindows(time: number, windows: readonly HoverWindow[]): number {
  const total = totalOf(windows);
  if (!(total > 0)) return 0;
  let elapsed = 0;
  for (const window of windows) {
    if (time >= window.to) {
      elapsed += window.to - window.from;
      continue;
    }
    if (time > window.from) elapsed += time - window.from;
    break;
  }
  return clamp(elapsed / total, 0, 1);
}

/**
 * 分时轴：一段窗口给起/中/止，多段窗口在休市处拆成出/入两个标签。
 * @param windows - 升序交易窗口。
 * @returns 时间标签与休市段位置。
 */
export function sessionAxisOf(windows: readonly HoverWindow[]): HoverSessionAxis {
  const total = totalOf(windows);
  if (!(total > 0) || windows.length === 0) return { ticks: [], breaks: [] };
  if (windows.length === 1) {
    const only = windows[0]!;
    return {
      ticks: [
        { ratio: 0, time: only.from, align: 'start' },
        { ratio: 0.5, time: only.from + (only.to - only.from) / 2, align: 'middle' },
        { ratio: 1, time: only.to, align: 'end' },
      ],
      breaks: [],
    };
  }
  const ticks: HoverTimeTick[] = [{ ratio: 0, time: windows[0]!.from, align: 'start' }];
  const breaks: number[] = [];
  let elapsed = 0;
  for (let index = 0; index < windows.length; index += 1) {
    const window = windows[index]!;
    elapsed += window.to - window.from;
    const ratio = clamp(elapsed / total, 0, 1);
    const next = windows[index + 1];
    if (next === undefined) {
      ticks.push({ ratio: 1, time: window.to, align: 'end' });
      break;
    }
    ticks.push({ ratio, time: window.to, align: 'end' });
    ticks.push({ ratio, time: next.from, align: 'start' });
    breaks.push(ratio);
  }
  return { ticks, breaks };
}

/**
 * 价格轴：取整到 1 / 2 / 5 × 10^n，ticks 落在取整后的域内。
 * @param min - 最小值。
 * @param max - 最大值。
 * @param target - 期望的刻度数。
 * @returns 域的上下界与刻度。
 */
export function priceScaleOf(min: number, max: number, target = 4): HoverPriceScale {
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return { min: 0, max: 1, step: 0.25, ticks: [0, 0.25, 0.5, 0.75, 1] };
  }
  let low = Math.min(min, max);
  let high = Math.max(min, max);
  if (high - low <= 0) {
    const pad = Math.max(Math.abs(high), 1) * 0.01;
    low -= pad;
    high += pad;
  }
  const rough = (high - low) / Math.max(1, target);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const residual = rough / magnitude;
  const step = (residual <= 1 ? 1 : residual <= 2 ? 2 : residual <= 5 ? 5 : 10) * magnitude;
  const niceMin = Math.floor(low / step) * step;
  const niceMax = Math.ceil(high / step) * step;
  const count = Math.max(1, Math.round((niceMax - niceMin) / step));
  const ticks = Array.from({ length: count + 1 }, (_, index) => niceMin + index * step);
  return { min: niceMin, max: niceMax, step, ticks };
}

/**
 * 分时均价：成交量加权典型价；没有成交量时用典型价的累计均值。
 * @param bars - 升序 bar。
 * @returns 与 bars 等长的均价序列。
 */
export function averagePriceSeries(bars: readonly OHLCV[]): number[] {
  let weighted = 0;
  let volume = 0;
  let plain = 0;
  let count = 0;
  return bars.map((bar) => {
    const typical = (bar.high + bar.low + bar.close) / 3;
    const size = bar.volume ?? 0;
    if (size > 0) {
      weighted += typical * size;
      volume += size;
    } else {
      plain += typical;
      count += 1;
    }
    if (volume > 0) return weighted / volume;
    return count > 0 ? plain / count : typical;
  });
}
