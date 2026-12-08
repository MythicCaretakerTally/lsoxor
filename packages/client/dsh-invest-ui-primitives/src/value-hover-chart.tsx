// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 权益 / 持仓标记这类单值序列的只读走势图。
 *
 * 版式与标的详情的 hover K 线共用一组稿：左值轴、右涨跌轴、参考线、
 * 当前价标签与时间轴；当前价标签放在左侧，避开最右边的最新走势。
 * @module dsh-invest-ui-primitives/value-hover-chart
 */

import { useId, type ReactElement } from 'react';
import { useQuoteHoverStyles } from './quote-hover-styles.ts';

export interface ValueHoverPoint {
  readonly at: number;
  readonly value: number;
}

export interface ValueHoverChartLabels {
  readonly loading: string;
  readonly empty: string;
  readonly error: string;
}

export interface ValueHoverChartProps {
  readonly points: readonly ValueHoverPoint[];
  readonly locale: 'zh' | 'en';
  readonly labels: ValueHoverChartLabels;
  readonly formatValue: (value: number | undefined) => string;
  /** 与 points 同长的成交量；有值时在价格区下方画柱，价格区相应收窄。 */
  readonly volumes?: readonly number[];
  /** 与 points 同长的横轴比例（0–1）；有交易时段的行情把休市段压掉时用它。 */
  readonly xs?: readonly number[];
  /** 横轴时间范围起点；缺省用第一个点。 */
  readonly from?: number;
  /** 横轴时间范围终点；缺省用最后一个点。 */
  readonly to?: number;
  /** 右轴的 0% 对应左轴的值；缺省为第一个点。 */
  readonly rightReference?: number;
  /** 右轴 1% 对应的左轴步长；缺省为第一个点的绝对值。 */
  readonly rightBase?: number;
  /** 与 points 同长的右轴独立序列（例如权益的总收益率）；有值时右轴不再由左值推导。 */
  readonly rightValues?: readonly (number | undefined)[];
  readonly rightFormat?: (value: number) => string;
  /** 平坦序列的最小纵向留白，避免把小额成本放大成夸张的右轴涨跌。 */
  readonly minPad?: number;
  readonly testId?: string;
  readonly status?: 'ready' | 'loading' | 'empty' | 'error';
}

const VIEW_WIDTH = 212;
const VIEW_HEIGHT = 156;
const AXIS_INSET = 4;
const TOP = 8;
const BOTTOM = 24;

function timeText(at: number, locale: 'zh' | 'en', span: number): string {
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', span >= 86_400_000
    ? { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }
    : { hour: '2-digit', minute: '2-digit' }).format(at);
}

function estimateWidth(text: string): number {
  return text.length * 5.2;
}

export function ValueHoverChart(props: ValueHoverChartProps): ReactElement {
  useQuoteHoverStyles();
  const gradientId = `dsh-invest-value-${useId().replace(/[^\w-]/g, '')}`;
  const status = props.status ?? (props.points.length === 0 ? 'empty' : 'ready');
  if (status !== 'ready' || props.points.length === 0) {
    const text = status === 'loading' ? props.labels.loading : status === 'error' ? props.labels.error : props.labels.empty;
    return (
      <div className="dsh-invest-ui-value-hover-state" role="status">{text}</div>
    );
  }
  const first = props.points[0]!;
  const last = props.points[props.points.length - 1]!;
  const current = last.value;
  const reference = props.rightReference !== undefined && Number.isFinite(props.rightReference)
    ? props.rightReference
    : first.value;
  const base = props.rightBase !== undefined && Number.isFinite(props.rightBase) && props.rightBase !== 0
    ? Math.abs(props.rightBase)
    : Math.abs(first.value);
  const rightSeries = props.rightValues !== undefined && props.rightValues.length === props.points.length
    ? props.rightValues
    : undefined;
  const rightDefined = rightSeries === undefined ? [] : rightSeries.filter((value): value is number => value !== undefined);
  const values = [...props.points.map((point) => point.value), reference];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = Math.max((max - min) * 0.08, Math.abs(max) * 0.002, props.minPad ?? 0.0001);
  const low = min - pad;
  const high = max + pad;
  const plotWidth = VIEW_WIDTH;
  const plotHeight = VIEW_HEIGHT - TOP - BOTTOM;
  const volumes = props.volumes !== undefined && props.volumes.length === props.points.length
    ? props.volumes
    : undefined;
  const volumeHeight = volumes === undefined ? 0 : Math.min(28, plotHeight * 0.28);
  const priceHeight = plotHeight - (volumes === undefined ? 0 : volumeHeight + 4);
  const priceBottom = TOP + priceHeight;
  const volumeBottom = TOP + plotHeight;
  const span = high - low;
  const from = props.from !== undefined && Number.isFinite(props.from) ? props.from : first.at;
  const to = props.to !== undefined && Number.isFinite(props.to) ? props.to : last.at;
  const timeSpan = to - from;
  const xs = props.xs !== undefined && props.xs.length === props.points.length ? props.xs : undefined;
  const xOfIndex = (index: number): number => {
    if (xs !== undefined) return Math.min(1, Math.max(0, xs[index]!)) * plotWidth;
    const point = props.points[index]!;
    return timeSpan <= 0 ? plotWidth / 2 : ((point.at - from) / timeSpan) * plotWidth;
  };
  const xOf = (at: number): number => {
    if (xs !== undefined) {
      const index = props.points.findIndex((point) => point.at === at);
      if (index !== -1) return xOfIndex(index);
    }
    return timeSpan <= 0 ? plotWidth / 2 : ((at - from) / timeSpan) * plotWidth;
  };
  const yOf = (value: number): number => TOP + (1 - (value - low) / span) * priceHeight;
  const line = props.points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${xOfIndex(index).toFixed(2)} ${yOf(point.value).toFixed(2)}`).join(' ');
  const area = `${line} L ${xOfIndex(props.points.length - 1).toFixed(2)} ${priceBottom.toFixed(2)} L ${xOfIndex(0).toFixed(2)} ${priceBottom.toFixed(2)} Z`;
  const up = last.value >= reference;
  const color = up ? 'var(--dsh-invest-up, #f6465d)' : 'var(--dsh-invest-down, #0ecb81)';
  const pctOf = (value: number): number => base === 0 ? 0 : ((value - reference) / base) * 100;
  const tickValues = [...new Set([high, (high + low) / 2, low, reference])];
  const labels = tickValues.map((value) => ({ value, label: props.formatValue(value) }));
  const formatRight = props.rightFormat ?? ((value: number): string => `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`);
  const rightMinValue = rightDefined.length === 0 ? 0 : Math.min(0, ...rightDefined);
  const rightMaxValue = rightDefined.length === 0 ? 0 : Math.max(0, ...rightDefined);
  const rightPad = Math.max((rightMaxValue - rightMinValue) * 0.06, 0.0001);
  const rightLow = rightMinValue - rightPad;
  const rightHigh = rightMaxValue + rightPad;
  const rightSpan = rightHigh - rightLow;
  const rightYOf = (value: number): number => TOP + (1 - (value - rightLow) / rightSpan) * priceHeight;
  const rightTicks = rightSeries === undefined ? [] : [...new Set([rightHigh, 0, rightLow])];
  let rightLine = '';
  let rightPen = false;
  if (rightSeries !== undefined) {
    rightSeries.forEach((value, index) => {
      if (value === undefined) {
        rightPen = false;
        return;
      }
      const command = rightPen ? 'L' : 'M';
      rightLine += `${command} ${xOfIndex(index).toFixed(2)} ${rightYOf(value).toFixed(2)} `;
      rightPen = true;
    });
  }
  const leftLabelWidth = Math.max(0, ...labels.map((tick) => estimateWidth(tick.label)));
  const currentLabel = props.formatValue(current);
  const currentPillWidth = Math.max(30, estimateWidth(currentLabel) + 10);
  const currentPillX = Math.min(
    leftLabelWidth + 12,
    VIEW_WIDTH - currentPillWidth - AXIS_INSET,
  );
  const currentY = yOf(current);
  const startY = yOf(reference);
  const startLabel = timeText(from, props.locale, timeSpan);
  const endLabel = timeText(to, props.locale, timeSpan);
  return (
    <svg
      className="dsh-invest-ui-quote-hover-svg"
      data-testid={props.testId ?? 'value-hover-chart'}
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      role="img"
      aria-label={props.formatValue(current)}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.18" />
          <stop offset="100%" stopColor={color} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      {labels.map((tick) => (
        <g key={tick.value}>
          <line
            className="dsh-invest-ui-quote-hover-grid"
            x1={0}
            x2={VIEW_WIDTH}
            y1={yOf(tick.value)}
            y2={yOf(tick.value)}
          />
          <text
            className="dsh-invest-ui-quote-hover-axis-text"
            x={AXIS_INSET}
            y={yOf(tick.value) + 3}
            textAnchor="start"
          >
            {tick.label}
          </text>
          {rightSeries === undefined ? (
            <text
              className="dsh-invest-ui-quote-hover-axis-text"
              x={VIEW_WIDTH - AXIS_INSET}
              y={yOf(tick.value) + 3}
              textAnchor="end"
            >
              {`${pctOf(tick.value) >= 0 ? '+' : ''}${pctOf(tick.value).toFixed(2)}%`}
            </text>
          ) : null}
        </g>
      ))}
      {rightTicks.map((tick) => (
        <text
          key={`right-${tick}`}
          className="dsh-invest-ui-quote-hover-axis-text"
          x={VIEW_WIDTH - AXIS_INSET}
          y={rightYOf(tick) + 3}
          textAnchor="end"
        >
          {formatRight(tick)}
        </text>
      ))}
      <line
        className="dsh-invest-ui-quote-hover-axis"
        x1={0}
        x2={0}
        y1={TOP}
        y2={priceBottom}
      />
      <line
        className="dsh-invest-ui-quote-hover-axis"
        x1={VIEW_WIDTH}
        x2={VIEW_WIDTH}
        y1={TOP}
        y2={priceBottom}
      />
      <line
        className="dsh-invest-ui-quote-hover-reference"
        x1={0}
        x2={VIEW_WIDTH}
        y1={startY}
        y2={startY}
      />
      <path d={area} fill={`url(#${gradientId})`} />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth="1.4"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {rightLine === '' ? null : (
        <path
          d={rightLine}
          fill="none"
          stroke="var(--dsh-invest-up, #f6465d)"
          strokeWidth="1.2"
          strokeLinejoin="round"
          strokeLinecap="round"
          data-testid="value-hover-right-line"
        />
      )}
      <line
        className="dsh-invest-ui-quote-hover-reference"
        x1={0}
        x2={VIEW_WIDTH}
        y1={currentY}
        y2={currentY}
        stroke={color}
        strokeDasharray="3 2"
      />
      <circle cx={xOfIndex(props.points.length - 1)} cy={currentY} r="2.2" fill={color} />
      <g data-testid="value-hover-current-pill">
        <rect x={currentPillX} y={currentY - 7} width={currentPillWidth} height="14" rx="2" fill={color} />
        <text
          className="dsh-invest-ui-quote-hover-pill-text"
          x={currentPillX + currentPillWidth / 2}
          y={currentY + 3}
          textAnchor="middle"
        >
          {currentLabel}
        </text>
      </g>
      {volumes === undefined ? null : (
        <g data-testid="value-hover-volume">
          {props.points.map((point, index) => {
            const maxVolume = Math.max(1, ...volumes);
            const height = (volumes[index]! / maxVolume) * volumeHeight;
            const width = Math.max(1, (plotWidth / Math.max(1, props.points.length)) * 0.55);
            return (
              <rect
                key={`vol-${point.at}-${index}`}
                x={xOfIndex(index) - width / 2}
                y={volumeBottom - height}
                width={width}
                height={Math.max(0.5, height)}
                fill={color}
                opacity={0.32}
              />
            );
          })}
        </g>
      )}
      <text className="dsh-invest-ui-quote-hover-date-text" x={AXIS_INSET} y={VIEW_HEIGHT - 6} textAnchor="start">
        {startLabel}
      </text>
      {startLabel === endLabel ? null : (
        <text className="dsh-invest-ui-quote-hover-date-text" x={VIEW_WIDTH - AXIS_INSET} y={VIEW_HEIGHT - 6} textAnchor="end">
          {endLabel}
        </text>
      )}
    </svg>
  );
}
