// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * hover K 线 / 分时的手绘 SVG。
 *
 * 图只读：不处理鼠标，不加载 Vela。左右价格/涨跌幅刻度都在绘图区内，折线可以
 * 铺满整宽；横轴按交易窗口压缩，A 股午休在同一个横坐标上分成 11:30 / 13:00
 * 两端；底部留出分钟成交量柱。0% 是昨收/开盘参考价，左右轴都要标出这一点。
 *
 * @module dsh-invest/client/components/quote-hover-plot
 */

import { useId, type ReactElement } from 'react';
import type { OHLCV } from '@luxalgo/vela';
import { UP_DOWN_PALETTES } from '../color-scheme.ts';
import type { QuoteChartPlan } from '../quote-chart-plan.ts';
import {
  averagePriceSeries,
  priceScaleOf,
  ratioInWindows,
  sessionAxisOf,
  sessionWindowsOf,
  type HoverTrend,
  type HoverWindow,
} from '../quote-hover-chart-model.ts';

/** 图内文案；loading/empty/error 留在外层的图状态里。 */
export interface QuoteHoverPlotLabels {
  readonly average: string;
  readonly prevClose: string;
  readonly open: string;
  readonly lunch: string;
  readonly intraday: string;
  readonly window: string;
}

/** hover 图入参。 */
export interface QuoteHoverPlotProps {
  readonly bars: readonly OHLCV[];
  readonly plan: QuoteChartPlan;
  readonly origin: number;
  readonly intervalMs: number;
  readonly width: number;
  readonly height: number;
  readonly locale: 'zh' | 'en';
  readonly colorScheme: 'cn' | 'intl';
  readonly trend: HoverTrend;
  readonly currentPrice?: number;
  readonly referencePrice?: number;
  readonly referenceLabel?: string;
  /** 小走势列已经算好的均价；`null` 表示没有均价线，不要用 bar 再算一条。 */
  readonly averageValues?: readonly number[] | null;
  /** 小走势列给的整场横轴；盘中也要把未来的半场留出来。 */
  readonly sessionWindows?: readonly (readonly [number, number])[];
  /** 数据断档时是否连线。分时按交易时段压缩，理线；连续市场按真实时间断线。 */
  readonly connectGaps?: boolean;
  readonly labels: QuoteHoverPlotLabels;
}

const NEUTRAL = '#8a8f98';
const PLOT_LEFT = 0;
const PLOT_TOP = 18;
const BOTTOM_AXIS = 30;
const AXIS_INSET = 4;
const AXIS_FONT_SIZE = 8.5;
const PILL_FONT_SIZE = 8.5;

function finite(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function localeTag(locale: 'zh' | 'en'): string {
  return locale === 'zh' ? 'zh-CN' : 'en-US';
}

function browserTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && zone !== '' ? zone : 'UTC';
  } catch {
    return 'UTC';
  }
}

function partsOf(time: number, timezone: string, locale: 'zh' | 'en'): Record<string, string> {
  try {
    const formatter = new Intl.DateTimeFormat(localeTag(locale), {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    return Object.fromEntries(formatter.formatToParts(time).map((part) => [part.type, part.value]));
  } catch {
    return {};
  }
}

function formatClock(time: number, timezone: string, locale: 'zh' | 'en'): string {
  const parts = partsOf(time, timezone, locale);
  return parts.hour === undefined || parts.minute === undefined
    ? '--:--'
    : `${parts.hour}:${parts.minute}`;
}

function formatDay(time: number, timezone: string, locale: 'zh' | 'en'): string {
  const parts = partsOf(time, timezone, locale);
  return parts.month === undefined || parts.day === undefined
    ? '--'
    : `${parts.month}-${parts.day}`;
}

function formatPriceText(value: number | undefined, locale: 'zh' | 'en'): string {
  if (!finite(value)) return '—';
  const digits = value === 0 || Math.abs(value) >= 1 ? 2 : 4;
  try {
    return new Intl.NumberFormat(localeTag(locale), {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
  } catch {
    return value.toFixed(digits);
  }
}

function decimalsOfStep(step: number): number {
  if (!(step > 0) || !Number.isFinite(step)) return 0;
  return Math.min(8, Math.max(0, Math.ceil(-Math.log10(step))));
}

function formatAxisPrice(value: number, step: number, locale: 'zh' | 'en'): string {
  const digits = decimalsOfStep(step);
  try {
    return new Intl.NumberFormat(localeTag(locale), {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
  } catch {
    return value.toFixed(digits);
  }
}

function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value).toFixed(2);
  if (abs === '0.00') return '0.00%';
  return `${value > 0 ? '+' : '-'}${abs}%`;
}

function estimateWidth(text: string, size: number): number {
  let width = 0;
  for (const char of text) {
    width += (char.codePointAt(0) ?? 0) > 0x2e80 ? size : size * 0.56;
  }
  return width;
}

function linePath(points: ReadonlyArray<{ readonly x: number; readonly y: number }>): string {
  if (points.length === 0) return '';
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ');
}

function areaPath(
  points: ReadonlyArray<{ readonly x: number; readonly y: number }>,
  baseline: number,
): string {
  if (points.length < 2) return '';
  const first = points[0]!;
  const last = points[points.length - 1]!;
  return `${linePath(points)} L${last.x.toFixed(2)} ${baseline.toFixed(2)} L${first.x.toFixed(2)} ${baseline.toFixed(2)} Z`;
}

interface Priced {
  readonly ratio: number;
  readonly value: number;
}

function scaledPoints(
  points: readonly Priced[],
  xOf: (ratio: number) => number,
  yOf: (value: number) => number,
): Array<{ readonly x: number; readonly y: number }> {
  return points.map((point) => ({ x: xOf(point.ratio), y: yOf(point.value) }));
}

function contiguousSegments(
  bars: readonly OHLCV[],
  intervalMs: number,
  connect: boolean,
): readonly (readonly OHLCV[])[] {
  if (bars.length === 0) return [];
  if (connect) return [bars];
  const gap = Math.max(1, intervalMs) * 1.5;
  const segments: OHLCV[][] = [];
  let current: OHLCV[] = [];
  for (const bar of bars) {
    const previous = current[current.length - 1];
    if (previous !== undefined && bar.time - previous.time > gap) {
      if (current.length > 0) segments.push(current);
      current = [];
    }
    current.push(bar);
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

interface AxisTick {
  readonly value: number;
  readonly label: string;
  readonly pct?: string;
  readonly reference: boolean;
}

/**
 * hover K 线 / 分时。
 * @param props - 图的数据、窗口与颜色。
 * @returns SVG 节点。
 */
export function QuoteHoverPlot(props: QuoteHoverPlotProps): ReactElement {
  const {
    bars,
    labels,
    locale,
    plan,
    colorScheme,
    currentPrice,
    referenceLabel,
    referencePrice,
    trend,
    height: rawHeight,
    intervalMs,
    origin,
    width: rawWidth,
  } = props;
  const width = Math.max(160, rawWidth);
  const height = Math.max(120, rawHeight);
  const timezone = plan.clock?.timezone ?? browserTimeZone();
  const rawId = useId();
  const id = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const gradientId = `dsh-invest-quote-area-${id}`;
  const clipId = `dsh-invest-quote-clip-${id}`;
  const palette = UP_DOWN_PALETTES[colorScheme] ?? UP_DOWN_PALETTES.cn;
  const trendColor = trend === 'flat'
    ? NEUTRAL
    : trend === 'up' ? palette.up : palette.down;
  const plotHeight = Math.max(24, height - PLOT_TOP - BOTTOM_AXIS);
  const volumeHeight = Math.max(14, Math.min(30, plotHeight * 0.22));
  const priceHeight = Math.max(16, plotHeight - volumeHeight - 4);
  const priceBottom = PLOT_TOP + priceHeight;
  const plotBottom = PLOT_TOP + plotHeight;
  const last = bars[bars.length - 1];
  const lastEnd = last === undefined ? origin : last.time + intervalMs;
  const domainTo = plan.to === undefined ? lastEnd : Math.min(lastEnd, plan.to);
  const hasBars = bars.length > 0 && Number.isFinite(origin) && domainTo > origin;
  const suppliedWindows: HoverWindow[] | undefined = props.sessionWindows?.map(([from, to]) => ({ from, to }));
  const windows: HoverWindow[] = suppliedWindows ?? (plan.mode === 'intraday'
    ? sessionWindowsOf(plan.clock, origin, domainTo)
    : []);
  const sessionMode = plan.mode === 'intraday' && windows.length > 0;
  const ratioOf = (time: number): number => {
    if (!hasBars) return 0;
    if (sessionMode) return ratioInWindows(time, windows);
    return clamp((time - origin) / (domainTo - origin), 0, 1);
  };
  const average = props.averageValues === null
    ? undefined
    : props.averageValues !== undefined
      ? (props.averageValues.length === bars.length ? props.averageValues : undefined)
      : plan.mode === 'intraday' && hasBars ? averagePriceSeries(bars) : undefined;
  const lastClose = last?.close;
  const current = finite(currentPrice) ? currentPrice : lastClose;
  const reference = finite(referencePrice) ? referencePrice : undefined;
  const values: number[] = [];
  for (const bar of bars) values.push(bar.high, bar.low);
  if (average !== undefined) values.push(...average);
  if (finite(current)) values.push(current);
  if (reference !== undefined) values.push(reference);
  const valueMin = values.length === 0 ? 0 : Math.min(...values);
  const valueMax = values.length === 0 ? 1 : Math.max(...values);
  const valueSpan = valueMax - valueMin;
  const valuePad = valueSpan > 0
    ? valueSpan * 0.06
    : Math.max(Math.abs(valueMax), 1) * 0.01;
  const domainMin = valueMin - valuePad;
  const domainMax = valueMax + valuePad;
  const niceScale = priceScaleOf(domainMin, domainMax, clamp(Math.round(priceHeight / 20), 3, 5));
  const scale = {
    ...niceScale,
    min: domainMin,
    max: domainMax,
    ticks: niceScale.ticks.filter((tick) => tick >= domainMin && tick <= domainMax),
  };
  const currentLabel = formatPriceText(current, locale);
  const first = bars[0];
  const percentBase = reference !== undefined && reference > 0
    ? reference
    : finite(first?.open) && first.open > 0
      ? first.open
      : finite(current) && current > 0 ? current : undefined;
  const tickMap = new Map<number, AxisTick>();
  for (const tick of scale.ticks) {
    tickMap.set(tick, {
      value: tick,
      label: formatAxisPrice(tick, scale.step, locale),
      reference: false,
      ...(percentBase === undefined ? {} : { pct: formatPercent(((tick - percentBase) / percentBase) * 100) }),
    });
  }
  if (percentBase !== undefined) {
    // 参考价常贴着取整刻度（例如 44,038 贴 44,000）。两者都画会重叠，0% 会被
    // 旁边的 pct 标签盖住；这里用参考价替换 11px 内最近的整刻度。
    const minGap = (scale.max - scale.min) * (11 / Math.max(1, priceHeight));
    let nearest: number | undefined;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const value of tickMap.keys()) {
      const distance = Math.abs(value - percentBase);
      if (distance < nearestDistance) {
        nearest = value;
        nearestDistance = distance;
      }
    }
    if (nearest !== undefined && nearestDistance < minGap) tickMap.delete(nearest);
    tickMap.set(percentBase, {
      value: percentBase,
      label: formatPriceText(percentBase, locale),
      reference: true,
      pct: '0.00%',
    });
  }
  const priceTicks = [...tickMap.values()].sort((left, right) => left.value - right.value);
  const leftLabelWidth = Math.max(0, ...priceTicks.map((tick) => estimateWidth(tick.label, AXIS_FONT_SIZE)));
  const currentPillWidth = Math.max(30, estimateWidth(currentLabel, PILL_FONT_SIZE) + 10);
  /*
   * 最新行情总在最右边。当前价标签压在右侧就会盖住最近几根，贴着左轴放，
   * 让近期走势整段留在视线里。
   */
  const currentPillX = clamp(
    leftLabelWidth + 12,
    0,
    Math.max(0, width - currentPillWidth),
  );
  const plotRight = width;
  const plotWidth = width;
  const xOf = (ratio: number): number => PLOT_LEFT + clamp(ratio, 0, 1) * plotWidth;
  const yOf = (value: number): number => {
    const span = scale.max - scale.min || 1;
    return priceBottom - ((value - scale.min) / span) * priceHeight;
  };
  const currentY = finite(current) ? yOf(current) : undefined;
  const tickYs = priceTicks.map((tick) => ({ ...tick, y: yOf(tick.value) }));
  const axis = sessionMode ? sessionAxisOf(windows) : undefined;
  const linearTicks = sessionMode
    ? []
    : [0, 0.5, 1].map((ratio) => ({
      ratio,
      time: origin + (domainTo - origin) * ratio,
    }));
  const axisY = height - 8;
  const dateY = height - 19;
  const rangeLabel = plan.mode === 'intraday'
    ? `${formatDay(sessionMode ? windows[0]!.from : origin, timezone, locale)} · ${labels.intraday}`
    : plan.mode === 'window' ? labels.window : '';

  const connectGaps = props.connectGaps ?? plan.mode === 'intraday';
  const segments = contiguousSegments(bars, intervalMs, connectGaps);
  const pricePaths: Array<{ readonly line: string; readonly area: string }> = [];
  if (hasBars) {
    for (const segment of segments) {
      const segmentFirst = segment[0];
      if (segmentFirst === undefined) continue;
      const points: Priced[] = [{ ratio: ratioOf(segmentFirst.time), value: segmentFirst.open }];
      for (const bar of segment) {
        points.push({ ratio: ratioOf(bar.time + intervalMs), value: bar.close });
      }
      const scaled = scaledPoints(points, xOf, yOf);
      pricePaths.push({
        line: linePath(scaled),
        area: areaPath(scaled, priceBottom),
      });
    }
  }
  const averagePoints: Priced[] = [];
  if (average !== undefined && hasBars) {
    bars.forEach((bar, index) => {
      averagePoints.push({ ratio: ratioOf(bar.time + intervalMs), value: average[index] ?? bar.close });
    });
  }
  const averageScaled = scaledPoints(averagePoints, xOf, yOf);
  const clipIdRef = `url(#${clipId})`;
  const gradientRef = `url(#${gradientId})`;
  const averageLine = linePath(averageScaled);
  const candlesUpWicks: string[] = [];
  const candlesDownWicks: string[] = [];
  const candlesUpBodies: string[] = [];
  const candlesDownBodies: string[] = [];
  if (hasBars && plan.priceStyle !== 'line') {
    for (const bar of bars) {
      const xStart = xOf(ratioOf(bar.time));
      const xEnd = xOf(ratioOf(bar.time + intervalMs));
      const x = (xStart + xEnd) / 2;
      const bodyWidth = Math.max(0.5, (xEnd - xStart) * 0.68);
      const yHigh = yOf(bar.high);
      const yLow = yOf(bar.low);
      const yOpen = yOf(bar.open);
      const yClose = yOf(bar.close);
      const bodyTop = Math.min(yOpen, yClose);
      const bodyHeight = Math.max(0.6, Math.abs(yOpen - yClose));
      const up = bar.close >= bar.open;
      const wick = `M${x.toFixed(2)} ${yHigh.toFixed(2)} L${x.toFixed(2)} ${yLow.toFixed(2)}`;
      const body = `M${(x - bodyWidth / 2).toFixed(2)} ${bodyTop.toFixed(2)} h${bodyWidth.toFixed(2)} v${bodyHeight.toFixed(2)} h${(-bodyWidth).toFixed(2)} Z`;
      (up ? candlesUpWicks : candlesDownWicks).push(wick);
      (up ? candlesUpBodies : candlesDownBodies).push(body);
    }
  }
  const volumeBars: ReactElement[] = [];
  let maxVolume = 0;
  for (const bar of bars) {
    if (finite(bar.volume) && bar.volume > maxVolume) maxVolume = bar.volume;
  }
  if (maxVolume > 0 && hasBars) {
    bars.forEach((bar, index) => {
      const volume = bar.volume;
      if (!finite(volume) || volume <= 0) return;
      const xStart = xOf(ratioOf(bar.time));
      const xEnd = xOf(ratioOf(bar.time + intervalMs));
      const barWidth = Math.max(0.45, (xEnd - xStart) * 0.68);
      const height = (volume / maxVolume) * volumeHeight;
      const previousClose = index > 0 ? bars[index - 1]?.close : percentBase;
      const up = bar.close >= (previousClose ?? bar.open);
      volumeBars.push(
        <rect
          key={`volume-${index}-${bar.time}`}
          x={(xStart + xEnd) / 2 - barWidth / 2}
          y={plotBottom - height}
          width={barWidth}
          height={Math.max(0.4, height)}
          fill={up ? palette.up : palette.down}
          fillOpacity={0.26}
        />,
      );
    });
  }
  const legendNodes: ReactElement[] = [];
  let cursor = PLOT_LEFT;
  let legendKey = 0;
  const addLegendText = (text: string): void => {
    legendNodes.push(
      <text key={`legend-text-${legendKey}`} x={cursor} y={11} className="dsh-invest-quote-hover-legend-text">
        {text}
      </text>,
    );
    legendKey += 1;
    cursor += estimateWidth(text, 7.5) + 2;
  };
  const addLegendSwatch = (color: string, dashed: boolean): void => {
    legendNodes.push(
      <line
        key={`legend-line-${legendKey}`}
        x1={cursor}
        x2={cursor + 7}
        y1={8}
        y2={8}
        stroke={color}
        strokeWidth={1}
        strokeDasharray={dashed ? '2 2' : undefined}
      />,
    );
    legendKey += 1;
    cursor += 11;
  };
  if (rangeLabel !== '') {
    addLegendText(rangeLabel);
    cursor += 6;
  }
  if (average !== undefined) {
    addLegendSwatch(trendColor, true);
    addLegendText(labels.average);
    cursor += 6;
  }
  if (reference !== undefined) {
    addLegendSwatch(NEUTRAL, true);
    addLegendText(`${referenceLabel ?? labels.prevClose} ${formatPriceText(reference, locale)}`);
  }
  const xLabels: ReactElement[] = [];
  if (axis !== undefined) {
    for (const tick of axis.ticks) {
      const x = xOf(tick.ratio) + (tick.align === 'end' ? -2 : tick.align === 'start' ? 2 : 0);
      xLabels.push(
        <text
          key={`time-${tick.ratio}-${tick.align}`}
          x={x}
          y={axisY}
          textAnchor={tick.align === 'start' ? 'start' : tick.align === 'end' ? 'end' : 'middle'}
          className="dsh-invest-quote-hover-axis-text"
        >
          {formatClock(tick.time, timezone, locale)}
        </text>,
      );
    }
  } else {
    for (const tick of linearTicks) {
      const x = xOf(tick.ratio);
      xLabels.push(
        <text
          key={`date-${tick.ratio}`}
          x={x}
          y={dateY}
          textAnchor={tick.ratio === 0 ? 'start' : tick.ratio === 1 ? 'end' : 'middle'}
          className="dsh-invest-quote-hover-date-text"
        >
          {formatDay(tick.time, timezone, locale)}
        </text>,
        <text
          key={`time-${tick.ratio}`}
          x={x}
          y={axisY}
          textAnchor={tick.ratio === 0 ? 'start' : tick.ratio === 1 ? 'end' : 'middle'}
          className="dsh-invest-quote-hover-axis-text"
        >
          {formatClock(tick.time, timezone, locale)}
        </text>,
      );
    }
  }
  return (
    <svg
      className="dsh-invest-quote-hover-svg"
      data-testid="quote-hover-chart-svg"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <rect x={PLOT_LEFT} y={PLOT_TOP} width={plotWidth} height={priceHeight} />
        </clipPath>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={trendColor} stopOpacity={plan.priceStyle === 'line' ? 0.2 : 0.11} />
          <stop offset="100%" stopColor={trendColor} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <g>{legendNodes}</g>
      {tickYs.map((one) => (
        <line
          key={`grid-${one.value}`}
          x1={PLOT_LEFT}
          x2={plotRight}
          y1={one.y}
          y2={one.y}
          className="dsh-invest-quote-hover-grid"
        />
      ))}
      <line
        x1={PLOT_LEFT}
        x2={plotRight}
        y1={plotBottom}
        y2={plotBottom}
        className="dsh-invest-quote-hover-axis"
      />
      <line
        x1={PLOT_LEFT}
        x2={PLOT_LEFT}
        y1={PLOT_TOP}
        y2={plotBottom}
        className="dsh-invest-quote-hover-axis"
      />
      <line
        x1={plotRight}
        x2={plotRight}
        y1={PLOT_TOP}
        y2={plotBottom}
        className="dsh-invest-quote-hover-axis"
      />
      {sessionMode
        ? axis?.ticks.map((tick) => (
          <line
            key={`vgrid-${tick.ratio}-${tick.align}`}
            x1={xOf(tick.ratio)}
            x2={xOf(tick.ratio)}
            y1={PLOT_TOP}
            y2={plotBottom}
            className="dsh-invest-quote-hover-grid"
          />
        ))
        : linearTicks.map((tick) => (
          <line
            key={`vgrid-${tick.ratio}`}
            x1={xOf(tick.ratio)}
            x2={xOf(tick.ratio)}
            y1={PLOT_TOP}
            y2={plotBottom}
            className="dsh-invest-quote-hover-grid"
          />
        ))}
      <g data-testid="quote-hover-volume">{volumeBars}</g>
      <g clipPath={clipIdRef}>
        {reference !== undefined ? (
          <line
            x1={PLOT_LEFT}
            x2={plotRight}
            y1={yOf(reference)}
            y2={yOf(reference)}
            className="dsh-invest-quote-hover-reference"
          />
        ) : null}
        {pricePaths.map((path, index) => (
          path.area === '' ? null : <path key={`area-${index}`} d={path.area} fill={gradientRef} />
        ))}
        {plan.priceStyle === 'line'
          ? pricePaths.map((path, index) => (
            path.line === ''
              ? null
              : (
                <path
                  key={`line-${index}`}
                  d={path.line}
                  fill="none"
                  stroke={trendColor}
                  strokeWidth={1.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )
          ))
          : null}
        {averageLine !== '' ? (
          <path
            d={averageLine}
            fill="none"
            stroke={trendColor}
            strokeWidth={1}
            strokeOpacity={0.55}
            strokeDasharray="3 2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}
        {plan.priceStyle !== 'line' ? (
          <g>
            <path
              d={candlesUpWicks.join(' ')}
              fill="none"
              stroke={palette.up}
              strokeWidth={0.6}
            />
            <path
              d={candlesDownWicks.join(' ')}
              fill="none"
              stroke={palette.down}
              strokeWidth={0.6}
            />
            <path d={candlesUpBodies.join(' ')} fill={palette.up} />
            <path d={candlesDownBodies.join(' ')} fill={palette.down} />
          </g>
        ) : null}
        {currentY !== undefined ? (
          <line
            x1={PLOT_LEFT}
            x2={plotRight}
            y1={currentY}
            y2={currentY}
            stroke={trendColor}
            strokeOpacity={0.85}
            strokeWidth={1}
            strokeDasharray="3 2"
          />
        ) : null}
        {axis?.breaks.map((ratio) => (
          <line
            key={`break-${ratio}`}
            x1={xOf(ratio)}
            x2={xOf(ratio)}
            y1={PLOT_TOP}
            y2={priceBottom}
            className="dsh-invest-quote-hover-reference"
          />
        ))}
      </g>
      {axis?.breaks.map((ratio) => (
        <text
          key={`lunch-${ratio}`}
          x={xOf(ratio)}
          y={dateY}
          textAnchor="middle"
          className="dsh-invest-quote-hover-date-text"
        >
          {labels.lunch}
        </text>
      ))}
      {tickYs.map((one) => (
        <text
          key={`price-${one.value}`}
          x={AXIS_INSET}
          y={one.y + 3}
          textAnchor="start"
          data-axis="price"
          className="dsh-invest-quote-hover-axis-text"
        >
          {one.label}
        </text>
      ))}
      {tickYs.map((one) => (
        one.pct === undefined
          ? null
          : (
            <text
              key={`pct-${one.value}`}
              x={width - AXIS_INSET}
              y={one.y + 3}
              textAnchor="end"
              data-axis="pct"
              className="dsh-invest-quote-hover-axis-text"
            >
              {one.pct}
            </text>
          )
      ))}
      {currentY !== undefined ? (
        <g data-testid="quote-hover-current-pill">
          <rect
            x={currentPillX}
            y={currentY - 7}
            width={currentPillWidth}
            height={14}
            rx={2}
            fill={trendColor}
          />
          <text
            data-testid="quote-hover-chart-current-price"
            x={currentPillX + currentPillWidth / 2}
            y={currentY + 3}
            textAnchor="middle"
            className="dsh-invest-quote-hover-pill-text"
          >
            {currentLabel}
          </text>
        </g>
      ) : null}
      {xLabels}
    </svg>
  );
}
