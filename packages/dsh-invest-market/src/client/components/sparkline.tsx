/**
 * 一条分时线：最新价实线、均价虚线、昨收基线。
 *
 * 没有坐标轴与刻度：它是「一眼看形状」的微型图，精确数值在标题行与指数卡里。
 * 用 `preserveAspectRatio="none"` 拉伸到容器宽度，`vectorEffect` 保证线宽不被拉粗。
 *
 * @module dsh-invest-market/client/components/sparkline
 */

import type { ReactElement } from 'react';

/** 微型分时。 */
export interface SparklineProps {
  /** 最新价序列（按时间升序）。 */
  readonly points: readonly number[];
  /** 均价序列；长度与 `points` 相同。 */
  readonly averages?: readonly number[];
  /** 昨收；画一条虚线基线。 */
  readonly baseline?: number;
  /** 无障碍名称。 */
  readonly label: string;
  /** 价格线方向（最后价 vs 昨收）。 */
  readonly tone: 'up' | 'down' | 'flat';
  /** 线下补一块同色面积：指数卡里当面积图用，纯文字列表里保持细线。 */
  readonly area?: boolean;
}

/** 画布尺寸（viewBox；实际宽度由 CSS 决定）。 */
const WIDTH = 240;
const HEIGHT = 56;
const PAD = 4;

/**
 * 把数值映射成坐标。
 * @param values - 数值。
 * @param min - 下界。
 * @param max - 上界。
 * @returns 每个点的 `[x, y]`。
 */
function pointsOf(values: readonly number[], min: number, max: number): Array<[number, number]> {
  const span = max - min;
  return values.map((value, index) => {
    const x = values.length <= 1 ? WIDTH / 2 : PAD + (index / (values.length - 1)) * (WIDTH - PAD * 2);
    const ratio = span <= 0 ? 0.5 : (value - min) / span;
    const y = HEIGHT - PAD - ratio * (HEIGHT - PAD * 2);
    return [x, y];
  });
}

/** `polyline` 的点串。 */
function pathOf(points: ReadonlyArray<readonly [number, number]>): string {
  return points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
}

/**
 * 折线下方的面积路径：首尾各自落到画布底边再闭合。
 * @param points - 折线点。
 * @returns `d` 属性；没有点时为空串。
 */
function areaOf(points: ReadonlyArray<readonly [number, number]>): string {
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) return '';
  const line = points.map(([x, y]) => `L ${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
  return `M ${first[0].toFixed(2)},${HEIGHT} ${line} L ${last[0].toFixed(2)},${HEIGHT} Z`;
}

/**
 * 分时缩略图。
 * @param props - 序列与基线。
 * @returns SVG。
 */
export function Sparkline(props: SparklineProps): ReactElement {
  const { points, averages, baseline, label, tone, area } = props;
  if (points.length < 2) {
    return <div className="dsh-invest-market-chart-empty" aria-hidden="true" />;
  }
  const values = [
    ...points,
    ...(averages ?? []),
    ...(baseline === undefined || !Number.isFinite(baseline) ? [] : [baseline]),
  ];
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return <div className="dsh-invest-market-chart-empty" aria-hidden="true" />;
  }
  if (max - min < 1e-9) {
    min -= 1;
    max += 1;
  }
  const baselineY = baseline === undefined || !Number.isFinite(baseline)
    ? undefined
    : HEIGHT - PAD - ((baseline - min) / (max - min)) * (HEIGHT - PAD * 2);
  const pricePoints = pointsOf(points, min, max);

  return (
    <svg
      className={`dsh-invest-market-chart is-${tone}${area === true ? ' is-area' : ''}`}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      {area === true ? (
        <path className="dsh-invest-market-chart-area" d={areaOf(pricePoints)} />
      ) : null}
      {baselineY === undefined ? null : (
        <line
          className="dsh-invest-market-chart-baseline"
          x1={PAD}
          x2={WIDTH - PAD}
          y1={baselineY}
          y2={baselineY}
          vectorEffect="non-scaling-stroke"
        />
      )}
      {averages !== undefined && averages.length >= 2 ? (
        <polyline
          className="dsh-invest-market-chart-average"
          points={pathOf(pointsOf(averages, min, max))}
          fill="none"
          vectorEffect="non-scaling-stroke"
        />
      ) : null}
      <polyline
        className="dsh-invest-market-chart-price"
        points={pathOf(pricePoints)}
        fill="none"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
