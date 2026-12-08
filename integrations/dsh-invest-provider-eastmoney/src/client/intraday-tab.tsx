// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情页的「分时」tab：读 `eastmoney:symbol-trends`，画成一张分时图。
 *
 * 与行情页指数卡的分时同一个上游（`trends2` 的 `f58` 均价），区别是这里按标的
 * 取一次读取，而指数卡是四个指数一份载荷。
 *
 * 三条画法（不做就成了「连点折线」，不是分时图）：
 * 1. **昨收居中**：纵轴以昨收为中轴、上下等距，涨 2% 的线在上半部、跌 2% 在下半部，
 *    两条相反方向的走势视觉可直接比较；
 * 2. **横轴按交易时段铺**：位置是「第 i 分钟 / 该市场的连续竞价分钟数」，所以上午
 *    10:00 的图只画左边四分之一，午休按 A 股惯例压缩；
 * 3. **带量与刻度**：下方两成高度是分钟量柱；左侧价格、右侧涨跌幅、底部时间刻度。
 *
 * 界面纪律：每个状态都有可断言的文本（加载中 / 今日暂无分时 / 分时不可用 + 重试），
 * 失败自带重试，隐藏时退订。
 *
 * @module dsh-invest-provider-eastmoney/client/intraday-tab
 */

import { useCallback, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import type {
  DatasetEvent,
  DetailContext,
  DetailTabContribution,
  InstrumentDetailFace,
  InvestDataApi,
} from 'dsh-invest/client/service';
import {
  symbolTrendParams,
  SYMBOL_TRENDS_DATASET,
  tickerOfTarget,
  trendTickerOf,
  type SymbolTrendPayload,
  type TrendMarket,
  type TrendPoint,
} from '../shared/trends.ts';
import { translateNow, translator, type Translate } from './locale.ts';

/** 第一帧的等待上限；超时转失败并给重试。 */
const FIRST_FRAME_TIMEOUT_MS = 12_000;

/** tab id（`<plugin>:<local>`）。 */
export const INTRADAY_TAB_ID = 'eastmoney:intraday';

/** 各市场连续竞价的分钟数：满幅时正好是这么多根 1 分钟点。 */
const SESSION_MINUTES: Readonly<Record<TrendMarket, number>> = { cn: 240, hk: 330, us: 390 };

/** 画布尺寸（viewBox；实际宽高由 CSS 决定）。 */
const VIEW_W = 640;
const VIEW_H = 200;
/** 价格区占的高度，其余是量柱区。 */
const PRICE_H = 152;
const PAD_X = 2;
const PAD_Y = 8;

/** 订阅折出来的三态。 */
type TrendState =
  | { readonly status: 'loading' }
  | {
    readonly status: 'ready';
    readonly payload: SymbolTrendPayload;
    readonly stale: boolean;
  }
  | { readonly status: 'error'; readonly reason: 'timeout' | 'upstream'; readonly message: string };

/** 一帧的载荷；形状不符时当作还没到（不把半张图当数据）。 */
function payloadOf(value: unknown): SymbolTrendPayload | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const points = record['points'];
  const previousClose = record['previousClose'];
  const ticker = record['ticker'];
  const market = record['market'];
  if (!Array.isArray(points)) return undefined;
  if (previousClose !== undefined && typeof previousClose !== 'number') return undefined;
  if (typeof ticker !== 'string' || typeof market !== 'string') return undefined;
  return value as SymbolTrendPayload;
}

/**
 * 订阅一只标的的当天分时。
 * @param data - 浏览器数据面。
 * @param ticker - 归一前的代码。
 * @param visible - 面板可见性；false 时退订。
 * @returns 三态与重试。
 */
function useTrend(
  data: InvestDataApi,
  ticker: string,
  visible: boolean,
): { readonly state: TrendState; readonly retry: () => void } {
  const [state, setState] = useState<TrendState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!visible) return;
    // 换标的时先回到加载态：否则上一只票的线会挂在新标的下直到下一帧。
    setState({ status: 'loading' });
    const params = symbolTrendParams(ticker);
    let alive = true;
    let settled = false;
    const accept = (event: DatasetEvent): void => {
      const payload = payloadOf(event.data);
      if (payload === undefined) return;
      settled = true;
      setState({ status: 'ready', payload, stale: event.stale === true });
    };
    const cached = data.peek(SYMBOL_TRENDS_DATASET, params);
    if (cached !== undefined) accept(cached);
    const off = data.subscribe(
      SYMBOL_TRENDS_DATASET,
      params,
      (event) => { if (alive) accept(event); },
      (error) => {
        if (!alive) return;
        settled = true;
        setState({ status: 'error', reason: 'upstream', message: error.message });
      },
    );
    const timer = window.setTimeout(() => {
      if (!alive || settled) return;
      setState({ status: 'error', reason: 'timeout', message: '' });
    }, FIRST_FRAME_TIMEOUT_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      off();
    };
  }, [data, ticker, visible, attempt]);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((value) => value + 1);
  }, []);
  return { state, retry };
}

/** 数字：两位小数，缺失给破折号。 */
function priceOf(value: number | undefined): string {
  return value === undefined || !Number.isFinite(value)
    ? '—'
    : value.toFixed(2);
}

/** 一个百分比刻度：`+1.85%`。 */
function percentOf(value: number, base: number): string {
  const pct = ((value - base) / base) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
}

/** `a,b` 串的坐标。 */
function polylineOf(points: ReadonlyArray<readonly [number, number]>): string {
  return points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

/** 纵轴：以昨收为中轴；没有昨收时退回数据范围。 */
interface Scale {
  readonly min: number;
  readonly max: number;
}

/**
 * 算纵轴范围。
 * @param values - 价格与均价。
 * @param previousClose - 昨收。
 * @returns 上下界（含留白）。
 */
function scaleOf(values: readonly number[], previousClose: number | undefined): Scale {
  const low = Math.min(...values);
  const high = Math.max(...values);
  if (previousClose !== undefined && previousClose > 0) {
    const half = Math.max(high - previousClose, previousClose - low, previousClose * 0.001) * 1.06;
    return { min: previousClose - half, max: previousClose + half };
  }
  const pad = (high - low || Math.max(high, 1) * 0.01) * 0.06;
  return { min: low - pad, max: high + pad };
}

/** 刻度上的三个价格：上 / 中 / 下。 */
function ticksOf(scale: Scale): readonly number[] {
  return [scale.max, (scale.max + scale.min) / 2, scale.min];
}

/** 时间戳里的 `HH:MM`（上游给的是市场本地时间串，原样取出来）。 */
function clockOf(stamp: string): string {
  const at = stamp.indexOf(' ');
  return at === -1 ? stamp : stamp.slice(at + 1);
}

/**
 * 分时图。
 * @param props - 点、昨收、市场、方向与无障碍名。
 * @returns 图（左价格轴 / 右涨跌幅轴 / 底部时间轴 / 量柱）。
 */
function TrendChart(props: {
  readonly points: readonly TrendPoint[];
  readonly previousClose?: number;
  readonly market: TrendMarket;
  readonly tone: 'up' | 'down' | 'flat';
  readonly label: string;
}): ReactElement {
  const { points, previousClose, market, tone, label } = props;
  const prices = points.map((point) => point.price);
  const averages = points.map((point) => point.averagePrice);
  const scale = scaleOf([...prices, ...averages], previousClose);
  const span = scale.max - scale.min || 1;
  const total = Math.max(SESSION_MINUTES[market] ?? points.length, 1);
  const maxVolume = Math.max(0, ...points.map((point) => point.volume ?? 0));

  const xOf = (index: number): number => Math.min(VIEW_W, ((index + 1) / total) * VIEW_W);
  const yOf = (value: number): number => PAD_Y + (1 - (value - scale.min) / span) * (PRICE_H - PAD_Y * 2);
  const pricePoints = points.map((point, index) => [xOf(index), yOf(point.price)] as const);
  const averagePoints = points.map((point, index) => [xOf(index), yOf(point.averagePrice)] as const);

  const first = points[0];
  const last = points[points.length - 1];
  const areaPath = (() => {
    const head = pricePoints[0];
    const tail = pricePoints[pricePoints.length - 1];
    if (head === undefined || tail === undefined) return '';
    const line = pricePoints.map(([x, y]) => `L ${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    return `M ${head[0].toFixed(1)},${PRICE_H} ${line} L ${tail[0].toFixed(1)},${PRICE_H} Z`;
  })();

  // 时间刻度固定五档：首、25%、50%、75%、末——按点在序列里的位置取，不做时区换算。
  const timeLabels = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const point = points[Math.min(points.length - 1, Math.round(ratio * (points.length - 1)))];
    return point === undefined ? '' : clockOf(point.time);
  });
  const ticks = ticksOf(scale);

  return (
    <div className="dsh-invest-eastmoney-chart">
      <div className="dsh-invest-eastmoney-chart-plot">
        <div className="dsh-invest-eastmoney-chart-axis is-price" aria-hidden="true">
          {ticks.map((value) => <span key={value}>{priceOf(value)}</span>)}
        </div>
        <svg
          className={`dsh-invest-eastmoney-trend is-${tone}`}
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={label}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => (
            <line
              key={`grid-${ratio}`}
              className={`dsh-invest-eastmoney-trend-grid${ratio === 0.5 ? ' is-mid' : ''}`}
              x1={0}
              x2={VIEW_W}
              y1={PAD_Y + ratio * (PRICE_H - PAD_Y * 2)}
              y2={PAD_Y + ratio * (PRICE_H - PAD_Y * 2)}
            />
          ))}
          <path className="dsh-invest-eastmoney-trend-area" d={areaPath} />
          {previousClose === undefined ? null : (
            <line
              className="dsh-invest-eastmoney-trend-baseline"
              x1={0}
              x2={VIEW_W}
              y1={yOf(previousClose)}
              y2={yOf(previousClose)}
            />
          )}
          {maxVolume <= 0 ? null : points.map((point, index) => {
            const volume = point.volume ?? 0;
            if (volume <= 0) return null;
            const height = (volume / maxVolume) * (VIEW_H - PRICE_H - 3);
            const x = xOf(index);
            const width = Math.max(0.6, VIEW_W / total * 0.7);
            return (
              <rect
                key={`vol-${index}`}
                className="dsh-invest-eastmoney-trend-volume"
                x={x - width / 2}
                y={VIEW_H - height}
                width={width}
                height={height}
              />
            );
          })}
          <polyline className="dsh-invest-eastmoney-trend-average" points={polylineOf(averagePoints)} />
          <polyline className="dsh-invest-eastmoney-trend-price" points={polylineOf(pricePoints)} />
          {pricePoints.length === 1 ? (
            <circle
              className="dsh-invest-eastmoney-trend-dot"
              cx={pricePoints[0]![0]}
              cy={pricePoints[0]![1]}
              r={2.5}
            />
          ) : null}
        </svg>
        <div className="dsh-invest-eastmoney-chart-axis is-percent" aria-hidden="true">
          {ticks.map((value) => (
            <span key={value}>
              {previousClose === undefined || previousClose <= 0 ? '' : percentOf(value, previousClose)}
            </span>
          ))}
        </div>
      </div>
      <div className="dsh-invest-eastmoney-chart-time" aria-hidden="true">
        {timeLabels.map((text, index) => <span key={`${text}-${index}`}>{text}</span>)}
      </div>
      <span className="dsh-invest-eastmoney-visually-hidden">
        {first === undefined || last === undefined ? '' : `${clockOf(first.time)}–${clockOf(last.time)}`}
      </span>
    </div>
  );
}

/** 一条事实（标签 + 数值）。 */
function fact(t: Translate, label: string, value: string, tone?: 'up' | 'down' | 'flat'): ReactElement {
  return (
    <div className="dsh-invest-eastmoney-trend-fact">
      <dt>{label}</dt>
      <dd className={tone === undefined ? undefined : `is-${tone}`}>{value}</dd>
    </div>
  );
}

/** 加载/失败态；失败自带重试，重试换一条订阅。 */
function placeholder(
  t: Translate,
  state: Exclude<TrendState, { status: 'ready' }>,
  retry: () => void,
): ReactElement {
  if (state.status === 'loading') {
    return (
      <div className="dsh-invest-eastmoney-detail">
        <div className="dsh-invest-eastmoney-state" role="status">
          {t('intraday.loading')}
        </div>
      </div>
    );
  }
  return (
    <div className="dsh-invest-eastmoney-detail">
      <div className="dsh-invest-eastmoney-state dsh-invest-eastmoney-state-error" role="alert">
        <span>{t('intraday.unavailable')}</span>
        <span className="dsh-invest-eastmoney-error-message">
          {state.reason === 'timeout'
            ? t('intraday.timeout', { seconds: FIRST_FRAME_TIMEOUT_MS / 1000 })
            : state.message}
        </span>
        <button type="button" className="dsh-invest-eastmoney-retry" onClick={retry}>
          {t('state.retry')}
        </button>
      </div>
    </div>
  );
}

/**
 * 分时 tab 的正文。
 * @param props - 详情 context 与浏览器数据面。
 * @returns React 节点。
 */
export function IntradayTab(props: { readonly ctx: DetailContext; readonly data: InvestDataApi }): ReactElement {
  const { ctx, data } = props;
  const t = translator(ctx.locale);
  const raw = tickerOfTarget(ctx.target) ?? '';
  const { state, retry } = useTrend(data, raw, ctx.visible);

  if (state.status !== 'ready') return placeholder(t, state, retry);
  const points = state.payload.points;
  if (points.length === 0) {
    return (
      <div className="dsh-invest-eastmoney-detail">
        <div className="dsh-invest-eastmoney-state" role="status">{t('intraday.empty')}</div>
      </div>
    );
  }

  const last = points[points.length - 1]!;
  const previousClose = state.payload.previousClose;
  const change = previousClose === undefined ? undefined : last.price - previousClose;
  const pct = change === undefined || previousClose === undefined || previousClose === 0
    ? 0
    : (change / previousClose) * 100;
  const tone = change === undefined || change === 0 ? 'flat' : change > 0 ? 'up' : 'down';

  return (
    <div className="dsh-invest-eastmoney-detail dsh-invest-eastmoney-trend-panel">
      {state.stale ? (
        <div className="dsh-invest-eastmoney-stale" role="status">{t('state.stale')}</div>
      ) : null}
      <dl className="dsh-invest-eastmoney-trend-facts">
        {fact(t, t('intraday.price'), priceOf(last.price), tone)}
        {change === undefined ? null : fact(
          t,
          t('intraday.change'),
          `${change >= 0 ? '+' : ''}${change.toFixed(2)} ${pct.toFixed(2)}%`,
          tone,
        )}
        {fact(t, t('intraday.average'), priceOf(last.averagePrice))}
        {fact(t, t('intraday.prevClose'), priceOf(previousClose))}
      </dl>
      <TrendChart
        points={points}
        previousClose={previousClose}
        market={state.payload.market}
        tone={tone}
        label={t('intraday.aria', { ticker: state.payload.ticker })}
      />
    </div>
  );
}

/**
 * 注册分时 tab。
 *
 * 只在「代码像 A/港/美股」的个股与 ETF 上出现：指数有自己的模板与分时卡，加密
 * 代码折不出 `secid`。`when` 是纯函数，不发请求。
 * @param detail - 核心的详情面。
 * @param data - 浏览器数据面。
 * @returns 撤销函数。
 */
export function registerIntradayTab(detail: InstrumentDetailFace, data: InvestDataApi): () => void {
  const contribution: DetailTabContribution = {
    id: INTRADAY_TAB_ID,
    title: () => translateNow()('intraday.title'),
    order: 5,
    templates: ['stock', 'etf', 'market:etf'],
    when: (ctx) => {
      const ticker = tickerOfTarget(ctx.target);
      return ticker !== undefined && trendTickerOf(ticker) !== undefined;
    },
    render: (ctx) => <IntradayTab ctx={ctx} data={data} />,
  };
  return detail.slots.registerTab(contribution);
}
