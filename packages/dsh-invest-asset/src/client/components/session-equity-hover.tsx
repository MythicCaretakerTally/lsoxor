/**
 * 交易区的权益行与 hover：权益、未实现盈亏、总收益率收成一行，
 * 左侧 hover 卡沿用标的详情的版式，曲线是会话自己的权益历史。
 * @module dsh-invest/client/components/session-equity-hover
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react';
import { HoverCard } from '@deepseek-ai/dsh-client-ui-primitives';
import type { LocaleId, WatchlistQuote } from 'dsh-invest/client/service';
import type { PositionView } from 'dsh-invest-executor-api';
import type { Translate } from '../i18n.ts';
import { equitySeriesOf, equityStartOf, readExecutorSessionEquity, type ExecutorEquityPointView } from 'dsh-invest/client';
import { currentColorScheme, subscribeColorScheme, upDownColorsOf } from 'dsh-invest/client';
import { formatMoney, formatPct } from '../format.ts';
import { sparkDataUri, type SparkPalette } from 'dsh-invest/client';
import { QuoteHoverCard, ValueHoverChart } from 'dsh-invest-ui-primitives';
import { equityWindowChartOf, equityWindowOf } from './session-equity-window.ts';

type SessionHoverCardProps = {
  readonly anchor: ReactNode;
  readonly content: ReactNode;
  readonly side?: 'start' | 'end';
  readonly gap?: number;
  readonly surface?: 'dark' | 'theme';
  readonly openDelayMs?: number;
  readonly disabled?: boolean;
  readonly grouped?: boolean;
};
const SessionHoverCard = HoverCard as unknown as (props: SessionHoverCardProps) => ReactElement;

export interface EquityPoint {
  readonly at: number;
  readonly equity: number;
}

type EquityStatus = 'idle' | 'loading' | 'ready' | 'error';

interface EquityState {
  readonly sessionId: string;
  readonly status: EquityStatus;
  readonly points: readonly EquityPoint[];
}

const SPARK_WIDTH = 96;
const SPARK_HEIGHT = 24;

export interface SessionAccountPerformance {
  readonly pnl?: number;
  readonly equity?: number;
  readonly totalReturn?: number;
}

export interface SessionEquityHoverProps {
  readonly sessionId: string | undefined;
  readonly equity: number | undefined;
  readonly accountPerformance?: SessionAccountPerformance;
  readonly currency: string;
  readonly sessionLabel: string;
  readonly t: Translate;
  readonly locale: LocaleId;
  /** 当前持仓，用来决定今日时段还是 24 小时窗口。 */
  readonly positions?: readonly PositionView[];
  readonly quotes?: ReadonlyMap<string, WatchlistQuote>;
  /** 混合币种时按账户取历史，不能取跨币种的聚合曲线。 */
  readonly accountId?: string;
  readonly label?: string;
}

function readPoints(rows: readonly ExecutorEquityPointView[]): readonly EquityPoint[] {
  const start = equityStartOf(rows);
  return equitySeriesOf(rows)
    .filter((point) => start === undefined || point.at >= start)
    .map((point) => ({ at: point.at, equity: point.equity }));
}

const EQUITY_PAGE_LIMIT = 240;
const EQUITY_MAX_PAGES = 40;

async function readEquityWindow(sessionId: string, accountId?: string): Promise<readonly ExecutorEquityPointView[]> {
  const byAt = new Map<number, ExecutorEquityPointView>();
  let before: number | undefined;
  for (let index = 0; index < EQUITY_MAX_PAGES; index += 1) {
    const page = await readExecutorSessionEquity(sessionId, {
      limit: EQUITY_PAGE_LIMIT,
      ...(before === undefined ? {} : { before }),
      ...(accountId === undefined ? {} : { account: accountId }),
    });
    for (const point of page.points) byAt.set(point.at, point);
    if (!page.hasOlder || page.points.length === 0) break;
    const earliest = page.points[0]?.at;
    if (earliest === undefined || (before !== undefined && earliest >= before)) break;
    before = earliest;
  }
  return [...byAt.values()].sort((left, right) => left.at - right.at);
}

const DAY_MS = 86_400_000;

function equity24hSeriesOf(points: readonly EquityPoint[]): readonly (number | undefined)[] {
  return points.map((point) => {
    const previous = points.filter((one) => one.at <= point.at - DAY_MS).at(-1);
    if (previous === undefined || previous.equity === 0) return undefined;
    if (point.at - previous.at > DAY_MS + 3_600_000) return undefined;
    return ((point.equity - previous.equity) / Math.abs(previous.equity)) * 100;
  });
}

function equity24hOf(points: readonly EquityPoint[]): number | undefined {
  return equity24hSeriesOf(points).at(-1);
}


export interface EquityChartWindow {
  readonly points: readonly EquityPoint[];
  readonly right: readonly (number | undefined)[];
  readonly equity24h: number | undefined;
  readonly from?: number;
  readonly to?: number;
}

/** 图表按时间取最近 24 小时的权益点；24 小时基准仍从完整历史取。 */
export function equityChartWindowOf(points: readonly EquityPoint[]): EquityChartWindow {
  const full24hSeries = equity24hSeriesOf(points);
  const last = points.at(-1);
  const from = last === undefined ? undefined : last.at - DAY_MS;
  const chartPoints = from === undefined ? [] : points.filter((point) => point.at >= from);
  return {
    points: chartPoints,
    right: full24hSeries.slice(points.length - chartPoints.length),
    equity24h: full24hSeries.at(-1),
    ...(from === undefined || last === undefined ? {} : { from, to: last.at }),
  };
}

function equity24hStartOf(points: readonly EquityPoint[]): number | undefined {
  const last = points.at(-1);
  if (last === undefined) return undefined;
  return points.filter((one) => one.at <= last.at - DAY_MS).at(-1)?.equity;
}

function moneyLabel(value: number | undefined, currency: string): string {
  if (value === undefined) return '—';
  const amount = formatMoney(value, '');
  const unit = currency.trim();
  return unit === '' ? amount : `${amount} ${unit}`;
}

function signedMoneyOf(value: number | undefined, currency: string): string {
  if (value === undefined) return '—';
  const amount = moneyLabel(value, currency);
  return value > 0 ? `+${amount}` : amount;
}

function dirOf(value: number | undefined): 'up' | 'down' | 'flat' {
  if (value === undefined || !Number.isFinite(value) || value === 0) return 'flat';
  return value > 0 ? 'up' : 'down';
}

function toneOf(value: number | undefined): 'up' | 'down' | 'flat' {
  return dirOf(value);
}

function EquitySummaryRow({ equity, pnl, totalReturn, equity24h, currency, spark, t, label }: {
  readonly equity: number | undefined;
  readonly pnl: number | undefined;
  readonly totalReturn: number | undefined;
  readonly equity24h: number | undefined;
  readonly currency: string;
  readonly spark: string | undefined;
  readonly t: Translate;
  readonly label?: string;
}): ReactElement {
  const dir = dirOf(equity24h);
  return (
    <div className="dsh-invest-asset-session-trading-position" data-testid="session-trading-metrics">
      <span className="dsh-invest-asset-session-trading-position-icon" aria-hidden="true">
        <span className="dsh-invest-asset-session-trading-position-dot" data-dir={dir} />
      </span>
      <div className="dsh-invest-asset-session-trading-position-main">
        <span className="dsh-invest-asset-session-trading-position-name">{label ?? t('trading.metric.equity')}</span>
        <span className="dsh-invest-asset-session-trading-position-detail" data-tone={toneOf(pnl)}>
          {`${formatPct(totalReturn)} ${signedMoneyOf(pnl, currency)}`}
        </span>
      </div>
      {spark === undefined ? null : (
        <span
          className="dsh-invest-asset-session-trading-position-spark"
          data-testid="session-trading-equity-spark"
          aria-hidden="true"
          style={{ backgroundImage: spark }}
        />
      )}
      <div className="dsh-invest-asset-session-trading-position-quote">
        <span className="dsh-invest-asset-session-trading-position-pct" data-dir={dir}>
          {formatPct(equity24h)}
        </span>
        <span className="dsh-invest-asset-session-trading-position-price">{moneyLabel(equity, '')}</span>
      </div>
    </div>
  );
}

function EquityCard({ state, equity, pnl, totalReturn, equity24h, from, to, xs, currency, sessionLabel, t, locale, colorScheme, label }: {
  readonly state: EquityState;
  readonly equity: number | undefined;
  readonly pnl: number | undefined;
  readonly totalReturn: number | undefined;
  readonly equity24h: number | undefined;
  readonly from?: number;
  readonly to?: number;
  readonly xs?: readonly number[];
  readonly currency: string;
  readonly sessionLabel: string;
  readonly t: Translate;
  readonly locale: LocaleId;
  readonly colorScheme: 'cn' | 'intl';
  readonly label?: string;
}): ReactElement {
  return (
    <QuoteHoverCard
      display={{ name: label ?? t('trading.metric.equity'), code: currency }}
      venue={sessionLabel}
      price={moneyLabel(equity, '')}
      pct={formatPct(equity24h)}
      direction={dirOf(equity24h)}
      colorScheme={colorScheme}
      facts={[
        { key: 'return', label: t('sessionPanel.trading.totalReturn'), value: formatPct(totalReturn) },
        { key: 'pnl', label: t('sessionPanel.trading.totalPnl'), value: signedMoneyOf(pnl, currency) },
      ]}
      testId="session-trading-equity-hover"
      priceTestId="session-trading-equity-hover-price"
    >
      <ValueHoverChart
        points={state.points.map((point) => ({ at: point.at, value: point.equity }))}
        {...(from === undefined ? {} : { from })}
        {...(to === undefined ? {} : { to })}
        {...(xs === undefined ? {} : { xs })}
        locale={locale === 'zh' ? 'zh' : 'en'}
        labels={{
          loading: t('sessionPanel.trading.equityLoading'),
          empty: t('sessionPanel.trading.equityEmpty'),
          error: t('quoteHover.chart.error'),
        }}
        formatValue={(value) => (value === undefined ? '—' : formatMoney(value, ''))}
        status={state.status === 'loading' ? 'loading' : state.status === 'error' ? 'error' : state.points.length === 0 ? 'empty' : 'ready'}
      />
    </QuoteHoverCard>
  );
}

/**
 * 权益行：左键/悬停打开左侧权益详情；迷你折线与 hover 卡共用同一条权益历史。
 * @param props - 会话、权益数值与显示文案。
 * @returns 权益行及其 hover 卡。
 */
export function SessionEquityHover(props: SessionEquityHoverProps): ReactElement {
  const scheme = useSyncExternalStore(subscribeColorScheme, currentColorScheme, currentColorScheme);
  const palette: SparkPalette = useMemo(() => upDownColorsOf(scheme), [scheme]);
  const [state, setState] = useState<EquityState>({
    sessionId: props.sessionId ?? '',
    status: 'idle',
    points: [],
  });
  const requestRef = useRef(0);
  const load = useCallback((): void => {
    const sessionId = props.sessionId;
    requestRef.current += 1;
    const request = requestRef.current;
    if (sessionId === undefined) {
      setState({ sessionId: '', status: 'idle', points: [] });
      return;
    }
    setState({ sessionId, status: 'loading', points: [] });
    void readEquityWindow(sessionId, props.accountId).then(
      (rows) => {
        if (requestRef.current !== request) return;
        setState({ sessionId, status: 'ready', points: readPoints(rows) });
      },
      () => {
        if (requestRef.current !== request) return;
        setState((current) => current.sessionId === sessionId ? { ...current, status: 'error' } : current);
      },
    );
  }, [props.sessionId, props.accountId]);
  useEffect(() => {
    load();
  }, [load]);
  // 权益历史只在账本更新时追加；当前权益按持仓报价重估后补在曲线末尾。
  const points = useMemo<readonly EquityPoint[]>(() => {
    const equity = props.equity;
    if (equity === undefined || !Number.isFinite(equity)) return state.points;
    const last = state.points.at(-1);
    if (last === undefined) return [{ at: Date.now(), equity }];
    if (last.equity === equity) return state.points;
    return [...state.points, { at: Math.max(Date.now(), last.at + 1), equity }];
  }, [props.equity, state.points]);
  const window = useMemo(() => equityWindowOf({
    points,
    positions: props.positions ?? [],
    quotes: props.quotes ?? new Map<string, WatchlistQuote>(),
    now: Date.now(),
  }), [points, props.positions, props.quotes]);
  const chart = useMemo(() => equityWindowChartOf(points, window, props.equity), [points, window, props.equity]);
  const equity24h = chart.equity24h;
  const displayState = useMemo<EquityState>(() => ({ ...state, points: chart.points }), [chart, state]);
  const values = chart.points.map((point) => point.equity);
  const startEquity = state.points.find((point) => point.equity > 0)?.equity;
  const historyPnl = startEquity !== undefined && props.equity !== undefined
    ? props.equity - startEquity
    : undefined;
  const historyReturn = startEquity !== undefined && startEquity !== 0 && props.equity !== undefined
    ? ((props.equity - startEquity) / Math.abs(startEquity)) * 100
    : undefined;
  const accountPnl = props.accountPerformance !== undefined ? props.accountPerformance.pnl : historyPnl;
  const totalReturn = props.accountPerformance !== undefined ? props.accountPerformance.totalReturn : historyReturn;
  const spark = values.length >= 2 ? (() => {
    const first = chart.points[0];
    const last = chart.points.at(-1);
    const span = chart.from !== undefined && chart.to !== undefined ? chart.to - chart.from : 0;
    const xs = chart.xs ?? (chart.from !== undefined && span > 0
      ? chart.points.map((point) => (point.at - chart.from!) / span)
      : undefined);
    return sparkDataUri(values, last !== undefined && first !== undefined
      ? last.equity >= first.equity
      : (equity24h ?? 0) >= 0, {
      width: SPARK_WIDTH,
      height: SPARK_HEIGHT,
      palette,
      reference: values[0],
      ...(xs === undefined ? {} : { xs }),
    });
  })() : undefined;
  const row = (
    <EquitySummaryRow
      equity={props.equity}
      pnl={accountPnl}
      totalReturn={totalReturn}
      equity24h={equity24h}
      currency={props.currency}
      spark={spark}
      t={props.t}
      {...(props.label === undefined ? {} : { label: props.label })}
    />
  );
  if (props.sessionId === undefined) return row;
  return (
    <SessionHoverCard
      side="start"
      gap={16}
      surface="theme"
      openDelayMs={300}
      content={(
        <EquityCard
          state={displayState}
          equity={props.equity}
          pnl={accountPnl}
          totalReturn={totalReturn}
          equity24h={equity24h}
          {...(chart.from === undefined ? {} : { from: chart.from })}
          {...(chart.to === undefined ? {} : { to: chart.to })}
          {...(chart.xs === undefined ? {} : { xs: chart.xs })}
          currency={props.currency}
          sessionLabel={props.sessionLabel}
          t={props.t}
          locale={props.locale}
          colorScheme={scheme}
          {...(props.label === undefined ? {} : { label: props.label })}
        />
      )}
      anchor={row}
    />
  );
}
