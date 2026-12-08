// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 把引擎产出投影成 agent 读得懂的摘要(双半共享)。
 *
 * 放在 shared 而不是客户端:同一份投影现在**两半都要用** —— 图表页在浏览器里算
 * (数据就是画布上的那一段),宿主动作在后台算(数据来自宿主行情面)。复制一份的
 * 后果是「同一个脚本在页面里和后台给出两份不同的摘要」,
 * 而 agent 只会看到它碰巧调的那一份。
 *
 * @module dsh-invest/shared/chart-projection
 */

import type { IndicatorBar, IndicatorOutput, IndicatorPlot, IndicatorWarning } from './indicator/engine.ts';

/** 一条投影出来的指标线。 */
export interface ChartProjectionSeries {
  title: string;
  /** 最后一个有限值;没有有限值时为 null。 */
  last: number | null;
  min: number | null;
  max: number | null;
  /** 相对第一个有限值的百分比变化;首值为 0 或没有有限值时 null。 */
  changePct: number | null;
  /** 这条线的点数(通常等于 bar 数;脚本多给/少给时以值为准)。 */
  bars: number;
  /** 最后 N 个原始值(含 null:对齐比填补更重要)。 */
  tail: (number | null)[];
}

/** 相邻两条线在某一根 bar 上的穿越。 */
export interface ChartProjectionCrossing {
  /** 穿越发生的 bar 时间(epoch 毫秒)。 */
  time: number;
  kind: 'up' | 'down';
  titles: [string, string];
}

/** `run_script` / `apply_script` 的返回形状。 */
export interface ChartProjection {
  series: ChartProjectionSeries[];
  crossings: ChartProjectionCrossing[];
  warnings: IndicatorWarning[];
}

/** 默认取最后 3 个值;上限 500 与参数 schema 的上限一致。 */
const DEFAULT_TAIL = 3;
/** `tail` 的上限:与动作参数 schema 里 `last` 的上限一致。 */
const MAX_TAIL = 500;

/** 只认有限的数:null、NaN、±Infinity 都不参与统计。 */
function isFiniteNumber(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * 把 `last` 收进 [1, 500]。
 *
 * 非有限值按缺省处理:`slice(-NaN)` 在 JS 里等于 `slice(0)` —— 一个坏参数会
 * 静默把整条线塞进 tail,而这是 JSON 响应里最容易没人发现的那种膨胀。
 * @param last - 调用方给的尾长。
 * @returns 夹过的尾长。
 */
function tailCount(last: number | undefined): number {
  if (last === undefined || !Number.isFinite(last)) return DEFAULT_TAIL;
  return Math.max(1, Math.min(MAX_TAIL, Math.floor(last)));
}

/** 一条线的统计量。 */
function summarize(finite: readonly number[]): Pick<ChartProjectionSeries, 'last' | 'min' | 'max' | 'changePct'> {
  const first = finite[0];
  // 没有有限值表示"统计不可用" —— 两者在 JSON 里长得一样,
  // 但 null 会让上层的「有数据吗」判断成立,NaN 会让所有比较静默为假。
  if (first === undefined) return { last: null, min: null, max: null, changePct: null };
  let min = first;
  let max = first;
  let latest = first;
  for (const value of finite) {
    min = Math.min(min, value);
    max = Math.max(max, value);
    latest = value;
  }
  return {
    last: latest,
    min,
    max,
    // 首值为 0 时百分比没有定义:给 0 会被读成"没涨",给 Infinity 会进 JSON 变成 null。
    changePct: first === 0 ? null : ((latest - first) / Math.abs(first)) * 100,
  };
}

/** 相邻两条线在每根 bar 上的符号翻转。 */
function projectCrossings(
  plots: readonly IndicatorPlot[],
  bars: readonly IndicatorBar[],
): ChartProjectionCrossing[] {
  const crossings: ChartProjectionCrossing[] = [];
  let previous: IndicatorPlot | undefined;
  for (const plot of plots) {
    if (previous !== undefined) {
      const length = Math.min(previous.values.length, plot.values.length);
      // 0 表示"还没有方向":相等或缺失点不改变方向,所以它们不重置 previousSign。
      let previousSign = 0;
      for (let index = 0; index < length; index += 1) {
        const left = previous.values[index];
        const right = plot.values[index];
        if (!isFiniteNumber(left) || !isFiniteNumber(right)) continue;
        const sign = Math.sign(left - right);
        if (sign === 0) continue;
        const bar = bars[index];
        if (previousSign !== 0 && sign !== previousSign && bar !== undefined) {
          crossings.push({
            time: bar.time,
            kind: sign > 0 ? 'up' : 'down',
            titles: [previous.title, plot.title],
          });
        }
        previousSign = sign;
      }
    }
    previous = plot;
  }
  return crossings;
}

/**
 * 把引擎产出投影成 agent 读得懂的形状。
 * @param output - 引擎产出。
 * @param bars - 与产出对齐的 bars(只用来给穿越打时间)。
 * @param opts - `last` 决定 tail 长度,缺省 3,上限 500。
 * @returns 投影。
 */
export function projectOutput(
  output: IndicatorOutput,
  bars: readonly IndicatorBar[],
  opts: { last?: number } = {},
): ChartProjection {
  const tailLength = tailCount(opts.last);
  return {
    series: output.plots.map((plot) => ({
      title: plot.title,
      ...summarize(plot.values.filter(isFiniteNumber)),
      bars: plot.values.length,
      tail: plot.values.slice(-tailLength),
    })),
    crossings: projectCrossings(output.plots, bars),
    warnings: output.warnings ?? [],
  };
}
