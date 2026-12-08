/**
 * 收盘价序列 → 内联 SVG 的 data URI(列表行里的迷你走势)。
 *
 * 用 `background-image` 而不是 `<svg>` 元素:列表每行一个,几百个 DOM 节点会让
 * 滚动明显掉帧。低于两个点时返回 undefined(一个点画不出走势)。
 *
 * 画法与自选表的走势列同一套:涨跌按 spark 最后一点对昨收(零点)定,可选一条
 * 均价线,面积层可以关掉(表格里关,弹窗行里留着)。SVG 走 data URI,读不到
 * CSS 变量,所以配色只能以字面量传进来 —— 由 {@link quoteSparkUri} 按全局涨跌
 * 配色取。
 *
 * @module dsh-invest/client/spark
 */

import type { WatchlistQuote } from '../shared/watchlist.ts';
import { upDownColorsOf } from './color-scheme.ts';

/** 配色:涨/跌两条线。 */
export interface SparkPalette {
  readonly up: string;
  readonly down: string;
}

/** 尺寸与配色。 */
export interface SparkOptions {
  readonly width?: number;
  readonly height?: number;
  readonly palette?: SparkPalette;
  /** 均价线(与 values 同长);缺省不画。 */
  readonly average?: readonly number[];
  /**
   * 每个点的横坐标比例(0..1),由分时时间与本场交易窗口算出。
   *
   * 给了它,盘中只占「开盘到此刻」,右边留白;缺省按点数铺满。
   */
  readonly xs?: readonly number[];
  /** 线下面积;缺省画。 */
  readonly area?: boolean;
  /** 零点的纵坐标值:画一条横虚线(昨收、持仓成本或窗口起点);缺省不画。 */
  readonly reference?: number;
}

const DEFAULT_PALETTE: SparkPalette = { up: '#16a34a', down: '#dc2626' };

/**
 * 造一张迷你走势图的 data URI。
 * @param values - 收盘价(按时间升序)。
 * @param up - 是否按涨(向上)配色。
 * @param options - 宽高、配色、均价线与面积层。
 * @returns `url("data:image/svg+xml,…")`;数据不足时 undefined。
 */
export function sparkDataUri(
  values: readonly number[] | undefined,
  up: boolean,
  options: SparkOptions = {},
): string | undefined {
  const width = options.width ?? 120;
  const height = options.height ?? 26;
  if (values === undefined || values.length < 2) return undefined;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (!Number.isFinite(value)) return undefined;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const average = options.average === undefined || options.average.length !== values.length
    ? undefined
    : options.average;
  if (average !== undefined) {
    for (const value of average) {
      if (!Number.isFinite(value)) continue;
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  const reference = options.reference !== undefined && Number.isFinite(options.reference) ? options.reference : undefined;
  if (reference !== undefined) {
    if (reference < min) min = reference;
    if (reference > max) max = reference;
  }
  const span = max - min || 1;
  const xs = options.xs !== undefined && options.xs.length === values.length ? options.xs : undefined;
  const xOf = (index: number): number => {
    const ratio = xs?.[index];
    if (ratio === undefined) return (index / (values.length - 1)) * width;
    return Math.min(1, Math.max(0, ratio)) * width;
  };
  const points = values.map((value, index) => {
    const x = xOf(index);
    const y = height - ((value - min) / span) * height;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');
  const palette = options.palette ?? DEFAULT_PALETTE;
  const color = up ? palette.up : palette.down;
  const last = points.split(' ').at(-1) ?? `0,${height}`;
  const [lastX, lastY] = last.split(',');
  const averagePoints = average === undefined
    ? undefined
    : average.map((value, index) => {
      const x = xOf(index);
      const y = height - ((value - min) / span) * height;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    }).join(' ');
  const area = options.area === false
    ? ''
    : '<polygon points="0,' + height + ' ' + points + ' ' + lastX + ',' + height + '" fill="' + color + '" fill-opacity="0.12"/>';
  const averageLine = averagePoints === undefined
    ? ''
    : '<polyline points="' + averagePoints + '" fill="none" stroke="' + color
      + '" stroke-opacity="0.5" stroke-width="1" stroke-dasharray="3 3" stroke-linecap="round" stroke-linejoin="round"/>';
  const referenceLine = reference === undefined
    ? ''
    : '<line x1="0" y1="' + (height - ((reference - min) / span) * height).toFixed(2)
      + '" x2="' + width + '" y2="' + (height - ((reference - min) / span) * height).toFixed(2)
      + '" stroke="#8f959e" stroke-width="1" stroke-dasharray="3 3"/>';
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height
    + '" viewBox="0 0 ' + width + ' ' + height + '">' + area + referenceLine + '<polyline points="' + points
    + '" fill="none" stroke="' + color + '" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>'
    + averageLine
    + '<circle cx="' + lastX + '" cy="' + lastY + '" r="1.6" fill="' + color + '"/></svg>';
  return 'url("data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) + '")';
}

/**
 * 分时点在本场里的横坐标比例(0..1)。
 *
 * 按点的真实时间落进绝对交易窗口:午休、收盘集合竞价、上游缺分钟都不会被
 * 「按点数平均」摊平。窗口之外的点夹到两端。
 * @param times - 与 `spark` 同长的点时间(epoch ms)。
 * @param windows - 升序、半开的交易窗口。
 * @returns 与 times 等长的比例;缺数据时 undefined。
 */
export function sparkXsOf(
  times: readonly number[] | undefined,
  windows: ReadonlyArray<readonly [number, number]> | undefined,
): number[] | undefined {
  if (times === undefined || windows === undefined || windows.length === 0 || times.length < 2) {
    return undefined;
  }
  const total = windows.reduce((sum, [start, end]) => sum + Math.max(0, end - start), 0);
  if (!(total > 0)) return undefined;
  return times.map((time) => {
    let elapsed = 0;
    for (const [start, end] of windows) {
      if (time >= end) {
        elapsed += end - start;
        continue;
      }
      if (time > start) elapsed += time - start;
      break;
    }
    return Math.min(1, Math.max(0, elapsed / total));
  });
}

/**
 * 报价 → 每个点的横坐标比例。
 *
 * 运行中的旧宿主只发 `{ start, minutes }`（分钟轴），新宿主发 `sparkTimes` +
 * `{ windows }`。两种都认，宿主重启后自动走真实时间。
 */
export function sparkXsOfQuote(quote: {
  readonly spark?: readonly number[];
  readonly sparkTimes?: readonly number[];
  readonly sparkAxis?: unknown;
} | undefined): number[] | undefined {
  const axis = quote?.sparkAxis as {
    readonly windows?: ReadonlyArray<readonly [number, number]>;
    readonly start?: number;
    readonly minutes?: number;
  } | undefined;
  if (axis?.windows !== undefined) return sparkXsOf(quote?.sparkTimes, axis.windows);
  const count = quote?.spark?.length ?? 0;
  if (axis?.start === undefined || axis.minutes === undefined || count < 2) return undefined;
  const total = Math.max(1, axis.minutes - 1);
  return Array.from({ length: count }, (_, index) =>
    Math.min(1, Math.max(0, (axis.start! + index) / total)));
}

/** 一条报价的走势图宽度(与 `.dsh-invest-watchlist-add-spark` 的盒子一致)。 */
const QUOTE_SPARK_WIDTH = 96;

/**
 * 一条报价的迷你走势:与自选表的走势列同一套画法。
 *
 * 涨跌按 spark 最后一点对昨收(零点)定；日线退路没有「昨收零点」，看首尾方向。
 * 配色跟随全局涨跌配色,所以 Intl 部署里不会出现「红色上涨的单元格 + 绿色上涨的
 * 走势」。均价线只在宿主给得出时画(1 分钟线那条路径);横坐标按报价的
 * `sparkTimes` 与本场 `sparkAxis.windows` 算,盘中只占「开盘到此刻」。
 *
 * @param quote - 带 `spark` / `sparkInterval` / `sparkAverage` / `sparkTimes` / `sparkAxis` 的报价。
 * @param options - 宽高;缺省 96×26。
 * @returns data URI;没有分时或点数不足时 undefined。
 */
export function quoteSparkUri(
  quote: (Pick<WatchlistQuote, 'spark' | 'sparkInterval' | 'sparkAverage' | 'sparkTimes' | 'sparkAxis'> & {
    readonly prevClose?: number;
  }) | undefined,
  options: {
    readonly width?: number;
    readonly height?: number;
    readonly palette?: SparkPalette;
    /** 画零点横虚线(昨收;1 日走势退回起点)。 */
    readonly zeroLine?: boolean;
    /** 把 spark 放到固定的时间窗口里；缺省按 spark 自己的窗口铺满。 */
    readonly window?: { readonly from: number; readonly to: number };
  } = {},
): string | undefined {
  const values = quote?.spark;
  if (values === undefined || values.length < 2) return undefined;
  const last = values[values.length - 1];
  const zero = quote?.sparkInterval === '1d' ? undefined : quote?.prevClose;
  const up = last !== undefined && zero !== undefined && Number.isFinite(last) && Number.isFinite(zero)
    ? last >= zero
    : (last ?? 0) >= (values[0] ?? 0);
  const window = options.window;
  const sparkTimes = quote?.sparkTimes;
  const xs = window !== undefined && window.to > window.from
    && sparkTimes !== undefined && sparkTimes.length === values.length
    ? sparkTimes.map((at) => Math.min(1, Math.max(0, (at - window.from) / (window.to - window.from))))
    : sparkXsOfQuote(quote);
  return sparkDataUri(values, up, {
    width: options.width ?? QUOTE_SPARK_WIDTH,
    height: options.height ?? 26,
    palette: options.palette ?? upDownColorsOf(),
    area: false,
    ...(quote?.sparkAverage === undefined ? {} : { average: quote.sparkAverage }),
    ...(xs === undefined ? {} : { xs }),
    ...(options.zeroLine === true ? { reference: zero ?? values[0]! } : {}),
  });
}
