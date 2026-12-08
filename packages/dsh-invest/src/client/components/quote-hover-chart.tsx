// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 会话面板 hover 里的轻量 K 线 / 分时。
 *
 * 图用 SVG 直接画，只保留数据、视口与实时订阅；组件卸载、卡片收起或页面不可见
 * 时退订。分时的取数直接复用自选行的行情 `spark`（与迷你走势列同一条数据），
 * 只有连续市场/分钟线不可用时才读历史并订阅实时 bar。
 *
 * @module dsh-invest/client/components/quote-hover-chart
 */

import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { OHLCV } from '@luxalgo/vela';
import { sharedMarketStream } from '../chart/market-stream.ts';
import {
  loadQuoteChartContext,
  loadQuoteChartData,
  type QuoteChartContext,
  type QuoteChartData,
  type QuoteChartTarget,
} from '../quote-chart-data.ts';
import type { QuoteChartPlan } from '../quote-chart-plan.ts';
import type { SparkInterval } from '../../shared/watchlist.ts';
import { timeframeMsOf } from '../../shared/timeframe.ts';
import type { HoverTrend } from '../quote-hover-chart-model.ts';
import { QuoteHoverPlot, type QuoteHoverPlotLabels } from './quote-hover-plot.tsx';

/** 图表状态；e2e 用 `data-status` 断言。 */
export type QuoteHoverChartStatus = 'loading' | 'ready' | 'empty' | 'error';

/** 行情历史不可用时，用会话持仓的标记价轨迹补出的折线点。 */
export interface QuoteHoverFallbackPoint {
  readonly at: number;
  readonly mark: number;
  readonly volume?: number;
}

/** 卡片传入的文案；核心不拥有这些键。 */
export interface QuoteHoverChartLabels extends QuoteHoverPlotLabels {
  readonly loading: string;
  readonly empty: string;
  readonly error: string;
}

/** hover K 线入参。 */
export interface QuoteHoverChartProps {
  readonly target: QuoteChartTarget;
  readonly locale: 'zh' | 'en';
  readonly colorScheme?: 'cn' | 'intl';
  /** 卡片收起/面板隐藏时停订阅。 */
  readonly active?: boolean;
  /** 分时/回退窗口的昨收参考线。 */
  readonly previousClose?: number;
  /** 连续市场 24h 窗口的开盘参考线。 */
  readonly openPrice?: number;
  /** 卡片头部的当前价；缺省取最后一根 close。 */
  readonly currentPrice?: number;
  /** 没有 spark/参考窗口时的兜底涨跌方向；线色优先取最后一点对参考价。 */
  readonly trend?: HoverTrend;
  /** 自选行迷你走势列的当日 spark；分时图直接用它，不再另取一条历史。 */
  readonly spark?: readonly number[];
  /** 这份 spark 的粒度；缺省 1m，5m 走势的横轴和间隔按 5 分钟算。 */
  readonly sparkInterval?: SparkInterval;
  /** 自选行已经算好的 VWAP；没有就给 undefined，不要重算。 */
  readonly sparkAverage?: readonly number[];
  /** 与 spark 同长的分钟成交量。 */
  readonly sparkVolume?: readonly number[];
  readonly sparkTimes?: readonly number[];
  /** 整场交易窗口（含尚未走完的半场），和迷你走势列的横轴一致。 */
  readonly sparkAxis?: { readonly windows: readonly (readonly [number, number])[] };
  /** 行情历史读不到时，用会话标记价轨迹画折线。 */
  readonly fallback?: readonly QuoteHoverFallbackPoint[];
  readonly labels: QuoteHoverChartLabels;
}

function finiteNumber(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function sameBar(left: OHLCV, right: OHLCV): boolean {
  return left.time === right.time
    && left.open === right.open
    && left.high === right.high
    && left.low === right.low
    && left.close === right.close
    && left.volume === right.volume;
}

function mergeBar(bars: readonly OHLCV[], incoming: OHLCV): OHLCV[] {
  const last = bars[bars.length - 1];
  if (last === undefined || incoming.time > last.time) {
    return [...bars, incoming];
  }
  if (incoming.time === last.time) {
    if (sameBar(last, incoming)) return [...bars];
    return [...bars.slice(0, -1), incoming];
  }
  const next = bars.slice();
  const index = next.findIndex((bar) => bar.time >= incoming.time);
  if (index === -1) {
    next.push(incoming);
  } else if (next[index]!.time === incoming.time) {
    if (sameBar(next[index]!, incoming)) return next;
    next[index] = incoming;
  } else {
    next.splice(index, 0, incoming);
  }
  return next;
}

function trendOfBars(bars: readonly OHLCV[], reference: number | undefined): HoverTrend {
  const last = bars[bars.length - 1]?.close;
  if (!finiteNumber(last)) return 'flat';
  if (finiteNumber(reference) && reference > 0) {
    return last > reference ? 'up' : last < reference ? 'down' : 'flat';
  }
  const first = bars[0];
  if (first === undefined) return 'flat';
  const start = first.open ?? first.close;
  return last > start ? 'up' : last < start ? 'down' : 'flat';
}

/** 迷你走势列的颜色规则：spark 最后一点对 0% 参考价(零点)。 */
function trendOfSpark(values: readonly number[] | undefined, reference: number | undefined): HoverTrend {
  const first = values?.[0];
  const last = values?.[values.length - 1];
  if (!finiteNumber(first) || !finiteNumber(last)) return 'flat';
  if (finiteNumber(reference) && reference > 0) {
    return last > reference ? 'up' : last < reference ? 'down' : 'flat';
  }
  return last > first ? 'up' : last < first ? 'down' : 'flat';
}

/**
 * 把行情 spark 变成 OHLC 条,供现有面积线/纵轴使用。
 * `shift` 为真时把 bar 时间往前挪一格,让收盘点落在 sparkTimes 上,和迷你走势一致。
 */
function sparkBarsOf(
  values: readonly number[],
  times: readonly number[],
  intervalMs: number,
  shift: boolean,
  volumes?: readonly number[],
): OHLCV[] {
  const bars: OHLCV[] = [];
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    const time = times[index];
    if (!finiteNumber(value) || !finiteNumber(time)) continue;
    bars.push({
      time: shift ? time - intervalMs : time,
      open: value,
      high: value,
      low: value,
      close: value,
      volume: volumes?.[index] ?? 0,
    });
  }
  return bars.sort((left, right) => left.time - right.time);
}

function sparkPatch(
  plan: QuoteChartPlan,
  values: readonly number[],
  times: readonly number[],
  volumes?: readonly number[],
): OHLCV[] {
  const intervalMs = timeframeMsOf(plan.timeframe) ?? 60_000;
  return sparkBarsOf(values, times, intervalMs, false, volumes).filter((bar) => (
    (plan.from === undefined || bar.time >= plan.from)
    && (plan.to === undefined || bar.time <= plan.to)
  ));
}

function patchBars(
  history: readonly OHLCV[],
  patch: readonly OHLCV[],
  plan: QuoteChartPlan,
): OHLCV[] {
  const byTime = new Map<number, OHLCV>();
  for (const bar of history) byTime.set(bar.time, bar);
  for (const bar of patch) {
    if (!byTime.has(bar.time)) byTime.set(bar.time, bar);
  }
  const merged = [...byTime.values()].sort((left, right) => left.time - right.time);
  return merged.length > plan.limit ? merged.slice(-plan.limit) : merged;
}

interface HoverChartState {
  readonly plan: QuoteChartPlan;
  readonly bars: readonly OHLCV[];
  readonly origin: number;
  readonly intervalMs: number;
  readonly source: 'quote' | 'history';
}

/**
 * 轻量 hover K 线 / 分时。
 * @param props - 标的、语言、配色、参考价与状态文案。
 * @returns 图表容器与加载/空/失败文案。
 */
export function QuoteHoverChart(props: QuoteHoverChartProps): ReactElement {
  const [status, setStatus] = useState<QuoteHoverChartStatus>('loading');
  const [mode, setMode] = useState<QuoteChartPlan['mode'] | undefined>(undefined);
  const [chart, setChart] = useState<HoverChartState | undefined>(undefined);
  const [size, setSize] = useState({ width: 240, height: 156 });
  const containerRef = useRef<HTMLDivElement>(null);
  const {
    active = true,
    colorScheme = 'cn',
    currentPrice,
    fallback,
    labels,
    locale,
    openPrice,
    previousClose,
    spark,
    sparkInterval,
    sparkAverage,
    sparkAxis,
    sparkTimes,
    sparkVolume,
    target,
    trend,
  } = props;
  const windows = sparkAxis?.windows;
  const hasQuoteSeries = windows !== undefined
    && windows.length > 0
    && (spark?.length ?? 0) > 1
    && sparkTimes?.length === spark?.length;

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return undefined;
    let disposed = false;
    const applySize = (width: number, height: number): void => {
      if (disposed || !(width > 0) || !(height > 0)) return;
      setSize((previous) => Math.abs(previous.width - width) < 0.5 && Math.abs(previous.height - height) < 0.5
        ? previous
        : { width, height });
    };
    const measure = (): void => {
      const rect = container.getBoundingClientRect();
      applySize(rect.width, rect.height);
    };
    container.inert = true;
    measure();
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (rect !== undefined) applySize(rect.width, rect.height);
      });
      observer.observe(container);
      return () => {
        disposed = true;
        observer.disconnect();
        container.inert = false;
      };
    }
    window.addEventListener('resize', measure);
    return () => {
      disposed = true;
      window.removeEventListener('resize', measure);
      container.inert = false;
    };
  }, []);

  useEffect(() => {
    if (active !== true) return undefined;
    const container = containerRef.current;
    if (container === null) return undefined;
    let disposed = false;
    let liveData: QuoteChartData | undefined;
    let stopLive: (() => void) | undefined;
    let sourceBars: OHLCV[] = [];
    let liveTimer: ReturnType<typeof setTimeout> | undefined;

    const stopLiveNow = (): void => {
      stopLive?.();
      stopLive = undefined;
    };

    const startLive = (): void => {
      if (disposed || liveData === undefined || stopLive !== undefined) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const data = liveData;
      const identity = data.identity;
      stopLive = sharedMarketStream().subscribe({
        venue: target.venue,
        ticker: target.ticker,
        timeframe: data.plan.timeframe,
        ...(identity === undefined
          ? {}
          : {
            family: identity.family,
            ...(identity.contract === undefined ? {} : { contract: identity.contract }),
          }),
      }, (bar) => {
        if (disposed) return;
        sourceBars = mergeBar(sourceBars, bar);
        if (sourceBars.length > data.plan.limit) sourceBars = sourceBars.slice(-data.plan.limit);
        container.dataset.sourceBars = String(sourceBars.length);
        container.dataset.chartBars = String(sourceBars.length);
        if (liveTimer !== undefined) return;
        liveTimer = setTimeout(() => {
          liveTimer = undefined;
          if (disposed) return;
          setChart({
            plan: data.plan,
            bars: sourceBars,
            origin: data.plan.from ?? sourceBars[0]?.time ?? 0,
            intervalMs: timeframeMsOf(data.plan.timeframe) ?? 60_000,
            source: 'history',
          });
        }, 160);
      }, () => {
        // 实时失败保留已有历史；下一次订阅由宿主的连接状态自己接回。
      });
    };

    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'hidden') stopLiveNow();
      else startLive();
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    setStatus('loading');
    setMode(undefined);
    setChart(undefined);
    container.dataset.sourceBars = '0';
    container.dataset.chartBars = '0';
    container.dataset.interval = '';

    const applyFallback = async (): Promise<boolean> => {
      if (fallback === undefined || fallback.length === 0) return false;
      let context: QuoteChartContext | undefined;
      try {
        context = await loadQuoteChartContext(target, locale);
      } catch {
        context = undefined;
      }
      if (disposed) return false;
      const plan = context?.plan ?? {
        mode: 'window' as const,
        timeframe: '1',
        priceStyle: 'candles' as const,
        from: fallback[0]!.at,
        to: fallback[fallback.length - 1]!.at,
        limit: fallback.length,
      };
      const points = fallback.filter((point) => Number.isFinite(point.at)
        && Number.isFinite(point.mark)
        && (plan.from === undefined || point.at >= plan.from)
        && (plan.to === undefined || point.at <= plan.to))
        .sort((left, right) => left.at - right.at);
      if (points.length === 0) return false;
      const bars = points.map((point) => ({
        time: point.at,
        open: point.mark,
        high: point.mark,
        low: point.mark,
        close: point.mark,
        volume: point.volume ?? 0,
      }));
      const fallbackPlan: QuoteChartPlan = { ...plan, priceStyle: 'line' };
      const identity = context?.identity ?? (target.family === undefined ? undefined : { family: target.family });
      sourceBars = bars;
      liveData = { plan: fallbackPlan, bars, ...(identity === undefined ? {} : { identity }) };
      container.dataset.sourceBars = String(bars.length);
      container.dataset.chartBars = String(bars.length);
      container.dataset.interval = fallbackPlan.timeframe;
      setChart({
        plan: fallbackPlan,
        bars,
        origin: fallbackPlan.from ?? bars[0]?.time ?? 0,
        intervalMs: timeframeMsOf(fallbackPlan.timeframe) ?? 60_000,
        source: 'history',
      });
      setMode(fallbackPlan.mode);
      setStatus('ready');
      startLive();
      return true;
    };

    const run = async (): Promise<void> => {
      if (hasQuoteSeries) {
        try {
          const context = await loadQuoteChartContext(target, locale);
          if (disposed) return;
          const axis = props.sparkAxis;
          const values = props.spark;
          if (context.plan.mode === 'intraday' && context.plan.clock !== undefined
            && axis !== undefined && values !== undefined) {
            const sparkTimeframe = sparkInterval === '5m' ? '5'
              : sparkInterval === '15m' ? '15'
                : sparkInterval === '30m' ? '30'
                  : sparkInterval === '1h' ? '60'
                    : '1';
            const plan: QuoteChartPlan = {
              mode: 'intraday',
              timeframe: sparkTimeframe,
              priceStyle: 'line',
              from: axis.windows[0]![0],
              to: axis.windows[axis.windows.length - 1]![1],
              limit: Math.max(2, values.length),
              clock: context.plan.clock,
            };
            container.dataset.sourceBars = String(values.length);
            container.dataset.chartBars = String(values.length);
            container.dataset.interval = sparkTimeframe;
            setChart({
              plan,
              bars: [],
              origin: plan.from ?? 0,
              intervalMs: timeframeMsOf(sparkTimeframe) ?? 60_000,
              source: 'quote',
            });
            setMode(plan.mode);
            setStatus('ready');
            return;
          }
        } catch {
          // 计划拿不到时按历史走，仍能把图落到数据/失败态。
        }
      }
      try {
        const data = await loadQuoteChartData(target, locale);
        if (disposed) return;
        if (data.bars.length === 0) {
          if (await applyFallback()) return;
          if (disposed) return;
          setStatus('empty');
          return;
        }
        const intervalMs = timeframeMsOf(data.plan.timeframe) ?? 60_000;
        const patch = data.plan.mode !== 'intraday'
          && props.spark !== undefined
          && props.sparkTimes !== undefined
          && props.sparkTimes.length === props.spark.length
          ? sparkPatch(data.plan, props.spark, props.sparkTimes, props.sparkVolume)
          : [];
        sourceBars = patch.length === 0 ? [...data.bars] : patchBars(data.bars, patch, data.plan);
        liveData = data;
        container.dataset.sourceBars = String(sourceBars.length);
        container.dataset.chartBars = String(sourceBars.length);
        container.dataset.interval = data.plan.timeframe;
        setChart({
          plan: data.plan,
          bars: sourceBars,
          origin: data.plan.from ?? sourceBars[0]?.time ?? 0,
          intervalMs,
          source: 'history',
        });
        setMode(data.plan.mode);
        setStatus('ready');
        startLive();
      } catch {
        if (disposed) return;
        if (await applyFallback()) return;
        if (disposed) return;
        setStatus('error');
      }
    };
    void run();

    return () => {
      disposed = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      stopLiveNow();
      if (liveTimer !== undefined) clearTimeout(liveTimer);
    };
    // hasQuoteSeries 只表示「行情已经带整场 spark」这一事实,spark 数组本身频繁刷新时不能重建历史。
  }, [
    active,
    fallback,
    hasQuoteSeries,
    locale,
    target.family,
    target.market,
    target.ticker,
    target.venue,
  ]);

  const quoteSource = chart?.source === 'quote';
  const quoteSpark = quoteSource ? spark : undefined;
  const quoteTimes = quoteSource ? sparkTimes : undefined;
  const quoteAverage = quoteSource ? sparkAverage : undefined;
  const quoteVolumes = quoteSource ? sparkVolume : undefined;
  const quoteWindows = quoteSource ? windows : undefined;
  const displayedBars: readonly OHLCV[] = quoteSource && quoteSpark !== undefined && quoteTimes !== undefined
    ? sparkBarsOf(quoteSpark, quoteTimes, 60_000, true, quoteVolumes)
    : chart?.bars ?? [];
  const plan = chart?.plan;
  const referencePrice = plan === undefined
    ? undefined
    : plan.mode === 'window' ? openPrice : previousClose;
  const referenceLabel = plan?.mode === 'window' ? labels.open : labels.prevClose;
  const trendSpark = spark !== undefined && spark.length > 1 ? spark : quoteSpark;
  const resolvedTrend = trendSpark !== undefined
    ? trendOfSpark(trendSpark, referencePrice)
    : plan !== undefined && referencePrice !== undefined
      ? trendOfBars(displayedBars, referencePrice)
      : trend ?? 'flat';
  const averageValues = quoteSource
    ? (quoteSpark !== undefined && quoteAverage !== undefined && quoteAverage.length === quoteSpark.length
      ? quoteAverage
      : null)
    : undefined;
  const stateLabel = status === 'loading'
    ? labels.loading
    : status === 'empty'
      ? labels.empty
      : status === 'error' ? labels.error : undefined;
  return (
    <div
      className={`dsh-invest-quote-chart${status === 'ready' ? ' is-ready' : ''}`}
      data-testid="quote-hover-chart"
      data-status={status}
      data-mode={mode}
    >
      <div ref={containerRef} className="dsh-invest-quote-chart-canvas" aria-hidden="true">
        {chart === undefined || plan === undefined ? null : (
          <QuoteHoverPlot
            bars={displayedBars}
            plan={plan}
            origin={quoteSource ? (quoteWindows?.[0]?.[0] ?? plan.from ?? 0) : chart.origin}
            intervalMs={quoteSource ? 60_000 : chart.intervalMs}
            width={size.width}
            height={size.height}
            locale={locale}
            colorScheme={colorScheme}
            trend={resolvedTrend}
            {...(finiteNumber(currentPrice) ? { currentPrice } : {})}
            {...(finiteNumber(referencePrice) ? { referencePrice } : {})}
            {...(referenceLabel === undefined ? {} : { referenceLabel })}
            {...(quoteSource ? { averageValues: averageValues ?? null } : {})}
            {...(quoteSource && quoteWindows !== undefined ? { sessionWindows: quoteWindows } : {})}
            connectGaps={quoteSource ? true : undefined}
            labels={labels}
          />
        )}
      </div>
      {stateLabel === undefined ? null : (
        <div className="dsh-invest-quote-chart-state" role="status">
          {status === 'loading' ? <span className="dsh-invest-quote-chart-spinner" aria-hidden="true" /> : null}
          <span>{stateLabel}</span>
        </div>
      )}
    </div>
  );
}
