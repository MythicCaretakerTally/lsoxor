/**
 * 会话面板的「交易」区。
 *
 * 标题右侧的下拉在「实盘」与当前 agent 会话绑定的执行会话之间切换；没有绑定
 * 会话时默认落到实盘，实盘内容只读。正文给所选会话的组合指标与持仓标的，
 * 持仓行复用自选行的「名称 / 迷你走势 / 涨跌与价格」布局。
 *
 * @module dsh-invest/client/components/session-trading-section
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
import { ChevronDown, ChevronRight, LockKeyhole, TrendingUp } from 'lucide-react';
import { HoverCard, Menu } from '@deepseek-ai/dsh-client-ui-primitives';
import type { ExecutorSessionSummaryView, ExecutorSessionView, PositionView } from 'dsh-invest-executor-api';
import { instrumentRefKey, marketOfKey, MARKET_FAMILIES, type MarketFamily } from 'dsh-invest/identity';
import { LIVE_EXECUTOR_SESSION_ID } from '../constants.ts';
import type { WatchlistQuote, InvestPortfoliosApi, InvestHistoryApi } from 'dsh-invest/client/service';
import type { Translate } from '../i18n.ts';
import type { LocaleSource } from '../i18n.ts';
import type { InvestDataApi } from 'dsh-invest/client/service';
import type { InvestQuotesApi } from 'dsh-invest/client/service';
import { boundExecutorSessionsOf } from 'dsh-invest/client';
import {
  useExecutorSessionList,
  useExecutorSessionPositions,
  useExecutorSessionView,
  type ExecutorSessionListReader,
  type ExecutorSessionViewReader,
  type ExecutorSessionViewSubscriber,
} from 'dsh-invest/client';
import { currentInvestService } from 'dsh-invest/client';
import { readExecutorSessionEquity } from 'dsh-invest/client';
import { loadQuoteChartData, loadSymbolQuotes, type QuoteChartData } from 'dsh-invest/client';
import { formatMoney, formatPct } from '../format.ts';
import { currentColorScheme, subscribeColorScheme, upDownColorsOf } from 'dsh-invest/client';
import {
  hydrateQuoteSparks,
  positionValuationOf,
  quoteSparkUri,
  rememberQuoteSparks,
  sparkDataUri,
  sparkXsOfQuote,
  type SparkPalette,
} from 'dsh-invest/client';
import {
  sessionIdOfSlot,
  useSessionWorkspaceOfSlot,
  type SessionSlotProps,
} from 'dsh-invest/client';
import { openExecutorSession, openTradingWorkbench } from 'dsh-invest/client';
import { useAssetKit } from '../viewkit.ts';
import { SessionEquityHover } from './session-equity-hover.tsx';
import { markedSessionViewOf, positionPnlAt } from './session-trading-marks.ts';
import { accountPerformanceOf, accountPerformanceOfAccount } from './session-account-performance.ts';
import type { AssetPortfolio } from '../types.ts';
import { QuoteHoverCard } from 'dsh-invest-ui-primitives';
import { QuoteHoverChart, type QuoteHoverChartLabels } from 'dsh-invest/client';
import { PositionReturnChart } from './position-return-chart.tsx';
import type { QuoteChartTarget } from 'dsh-invest/client';
import {
  clearTradingProjection,
  projectTradingSession,
  selectTradingSession,
  subscribeTradingProjection,
  subscribeTradingSelection,
  tradingProjectionOf,
  tradingSelectionOf,
  type TradingSessionChoice,
} from './session-trading-store.ts';

const POSITION_SPARK_WIDTH = 96;
const POSITION_SPARK_HEIGHT = 24;
const SPARK_WINDOW_MS = 86_400_000;
/** 持仓引用的行情与自选主表同一组字段;只取展示需要的。 */
const POSITION_QUOTE_FIELDS = ['price', 'prev-close', 'pct', 'chg', 'open', 'high', 'low', 'spark'] as const;

const EMPTY_POSITIONS: readonly PositionView[] = [];

/** 会话面板席位传下来的额外 owner 值。 */
export interface SessionTradingPanelOwnerProps {
  readonly presentation?: 'docked' | 'overlay';
  readonly dismissOverlay?: () => void;
}

/** 交易区的入参。 */
export interface SessionTradingSectionProps extends SessionSlotProps, SessionTradingPanelOwnerProps {
  /** 数据面（列表推送）。 */
  readonly data?: InvestDataApi;
  readonly localeSource: LocaleSource;
  /** 持仓标的的行情；缺省用页面上的工作台报价面。 */
  readonly quotes?: InvestQuotesApi;
  /** 资产页的实盘账户组合；权益行的账户总盈亏与收益率取这一份交易所快照。 */
  readonly portfolios?: InvestPortfoliosApi;
  /** 核心行情历史库；和自选迷你走势共用 spark 补水合链路。 */
  readonly history?: InvestHistoryApi;
  /** 测试/嵌入的替身；缺省走真实 HTTP、mux 与页面导航。 */
  readonly listSessions?: ExecutorSessionListReader;
  readonly readSessionView?: ExecutorSessionViewReader;
  readonly subscribeSessionView?: ExecutorSessionViewSubscriber;
  readonly openSession?: (executorSessionId: string, title?: string) => void;
  readonly openWorkbench?: () => void;
}

/** 交易区标题右侧的选择器；正文把选项投影到同一份模块状态。 */
interface SessionTradingActionsProps extends SessionSlotProps {
  readonly localeSource: LocaleSource;
}

function sessionLabelOf(t: Translate, row: ExecutorSessionSummaryView): string {
  const title = row.title?.trim() ?? '';
  if (title !== '') return title;
  switch (row.mode) {
    case 'paper': return t('trading.mode.paper');
    case 'testnet': return t('trading.mode.testnet');
    case 'live': return t('trading.mode.live');
    case 'backtest': return t('trading.mode.backtest');
    default: return t('sessionBinding.fallback');
  }
}

function modeLabelOf(t: Translate, mode: ExecutorSessionSummaryView['mode']): string | undefined {
  switch (mode) {
    case 'paper': return t('trading.mode.paper');
    case 'testnet': return t('trading.mode.testnet');
    case 'live': return t('trading.mode.live');
    case 'backtest': return t('trading.mode.backtest');
    default: return undefined;
  }
}

function statusLabelOf(t: Translate, status: ExecutorSessionSummaryView['status']): string | undefined {
  switch (status) {
    case 'created': return t('trading.session.status.created');
    case 'running': return t('trading.session.status.running');
    case 'stopped': return t('trading.session.status.stopped');
    case 'failed': return t('trading.session.status.failed');
    default: return undefined;
  }
}

function detailOf(t: Translate, row: ExecutorSessionSummaryView, view: ExecutorSessionView | undefined): string {
  const parts: string[] = [];
  const mode = modeLabelOf(t, row.mode);
  if (mode !== undefined) parts.push(mode);
  const status = statusLabelOf(t, row.status);
  if (status !== undefined) parts.push(status);
  if (view !== undefined && view.portfolio.openOrders > 0) {
    parts.push(`${t('chart.trading.tab.orders')} ${view.portfolio.openOrders}`);
  }
  return parts.join(' · ');
}

function amountOf(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function moneyOf(value: number | undefined, currency: string | undefined): string {
  if (value === undefined) return '—';
  const unit = currency?.trim() ?? '';
  const amount = formatMoney(value, '');
  return unit === '' ? amount : `${amount} ${unit}`;
}

function signedMoneyOf(value: number | undefined, currency: string | undefined): string {
  if (value === undefined) return '—';
  const amount = moneyOf(value, currency);
  return value > 0 ? `+${amount}` : amount;
}

function toneOf(value: number | undefined): 'up' | 'down' | 'flat' {
  if (value === undefined || value === 0) return 'flat';
  return value > 0 ? 'up' : 'down';
}

function dirOf(pct: number | undefined): 'up' | 'down' | 'flat' {
  if (pct === undefined || !Number.isFinite(pct) || pct === 0) return 'flat';
  return pct > 0 ? 'up' : 'down';
}

function returnPctOf(position: PositionView): number | undefined {
  const executorReturn = amountOf(position.marginReturn);
  if (executorReturn !== undefined) return executorReturn * 100;
  const qty = amountOf(position.qty);
  const avg = amountOf(position.avg);
  const mark = amountOf(position.mark);
  if (qty === undefined || avg === undefined || qty === 0 || avg <= 0) return undefined;
  if (mark !== undefined && mark > 0) {
    const notional = amountOf(position.notional);
    const valuation = positionValuationOf({
      instrument: position.instrument,
      qty,
      avg,
      mark,
      ...(notional === undefined ? {} : { notional }),
      ...(position.leverage === undefined ? {} : { leverage: position.leverage }),
      ...(amountOf(position.margin) === undefined ? {} : { margin: amountOf(position.margin)! }),
    });
    if (valuation.marginReturn !== undefined) return valuation.marginReturn * 100;
  }
  if (position.instrument.market?.startsWith('inverse-') === true) {
    return mark === undefined || !Number.isFinite(mark) || mark <= 0
      ? undefined
      : ((mark - avg) / avg) * Math.sign(qty) * 100;
  }
  const pnl = amountOf(position.unrealizedPnl);
  const cost = Math.abs(qty) * avg;
  return pnl !== undefined && cost > 0 ? (pnl / cost) * 100 : undefined;
}

function markKeyOf(accountId: string, instrument: PositionView['instrument']): string {
  return `${accountId}\u0000${instrumentRefKey(instrument)}`;
}

/** 一行绑定的执行会话：左侧下拉切换会话，右侧打开选中的交易。 */
function SessionRow({ t, row, view, picker, onOpen }: {
  readonly t: Translate;
  readonly row: ExecutorSessionSummaryView;
  readonly view: ExecutorSessionView | undefined;
  readonly picker: ReactNode;
  readonly onOpen: () => void;
}): ReactElement {
  const detail = detailOf(t, row, view);
  return (
    <div
      data-testid="session-trading-row"
      data-executor-session-id={row.executorSessionId}
      data-session-panel-row=""
    >
      <span data-row-part="icon" aria-hidden="true">
        <TrendingUp size={16} strokeWidth={1.8} />
      </span>
      {picker}
      {detail === '' ? null : <span className="dsh-invest-asset-session-trading-selected-tag">{detail}</span>}
      <SessionOpenButton t={t} onOpen={onOpen} />
    </div>
  );
}

/** 实盘会话只读行；下拉切换会话，右侧打开交易。 */
function LiveSessionRow({ t, view, picker, onOpen }: {
  readonly t: Translate;
  readonly view: ExecutorSessionView | undefined;
  readonly picker: ReactNode;
  readonly onOpen: () => void;
}): ReactElement {
  const tag = view === undefined ? '' : [t('sessionPanel.trading.readOnly'), statusLabelOf(t, view.status)]
    .filter((part): part is string => part !== undefined && part !== '')
    .join(' · ');
  return (
    <div data-testid="session-trading-live" data-session-panel-row="">
      <span data-row-part="icon" aria-hidden="true">
        <LockKeyhole size={16} strokeWidth={1.8} />
      </span>
      {picker}
      {tag === '' ? null : (
        <span
          className="dsh-invest-asset-session-trading-selected-tag"
          data-testid="session-trading-live-tag"
        >
          {tag}
        </span>
      )}
      <SessionOpenButton t={t} onOpen={onOpen} />
    </div>
  );
}

function SessionOpenButton({ t, onOpen }: {
  readonly t: Translate;
  readonly onOpen: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      className="dsh-invest-asset-session-trading-open"
      data-testid="session-trading-open"
      onClick={onOpen}
    >
      <span>{t('sessionPanel.trading.openWorkbench')}</span>
      <ChevronRight size={12} strokeWidth={1.8} aria-hidden="true" />
    </button>
  );
}


/**
 * 持仓标的的行情。行数由所选会话的持仓决定，报价随持仓集合重新订阅。
 * @param positions - 当前持仓。
 * @param quotes - 工作台报价面。
 * @returns 以 `instrumentRefKey` 为键的报价。
 */
function useLiveAccountPortfolios(
  api: InvestPortfoliosApi | undefined,
  workspace: string | undefined,
  enabled: boolean,
): readonly AssetPortfolio[] | undefined {
  const [portfolios, setPortfolios] = useState<readonly AssetPortfolio[] | undefined>(undefined);
  useEffect(() => {
    setPortfolios(undefined);
    if (!enabled || api === undefined) return undefined;
    const subscription = api.subscribe(
      { ...(workspace === undefined ? {} : { workspace }) },
      {
        onPortfolios(frame) { setPortfolios(frame.portfolios); },
      },
    );
    return () => { subscription?.stop(); };
  }, [api, workspace, enabled]);
  return portfolios;
}

function usePositionQuotes(
  positions: readonly PositionView[],
  quotes: InvestQuotesApi | undefined,
  history: InvestHistoryApi | undefined,
): ReadonlyMap<string, WatchlistQuote> {
  const [byKey, setByKey] = useState<ReadonlyMap<string, WatchlistQuote>>(new Map());
  const slowRef = useRef<ReadonlyMap<string, WatchlistQuote>>(new Map());
  const streamRef = useRef<ReadonlyMap<string, WatchlistQuote>>(new Map());
  const rows = useMemo(() => positions.map((position) => ({
    venue: position.instrument.venue,
    ticker: position.instrument.ticker,
    ...(position.instrument.market === undefined ? {} : { market: position.instrument.market }),
  })), [positions]);
  const signature = rows.map((row) => `${row.venue}\u0000${row.ticker}\u0000${row.market ?? ''}`).join('\u0001');
  useEffect(() => {
    slowRef.current = new Map();
    streamRef.current = new Map();
    setByKey(new Map());
    if (rows.length === 0) return undefined;
    let alive = true;
    const controller = new AbortController();
    const publish = (): void => {
      const next = new Map<string, WatchlistQuote>();
      for (const [key, quote] of streamRef.current) {
        const slow = slowRef.current.get(key);
        next.set(key, slow === undefined ? quote : {
          ...slow,
          ...quote,
          ...(quote.spark === undefined && slow.spark !== undefined ? { spark: slow.spark } : {}),
          ...(quote.sparkInterval === undefined && slow.sparkInterval !== undefined ? { sparkInterval: slow.sparkInterval } : {}),
          ...(quote.sparkAverage === undefined && slow.sparkAverage !== undefined ? { sparkAverage: slow.sparkAverage } : {}),
          ...(quote.sparkTimes === undefined && slow.sparkTimes !== undefined ? { sparkTimes: slow.sparkTimes } : {}),
          ...(quote.sparkAxis === undefined && slow.sparkAxis !== undefined ? { sparkAxis: slow.sparkAxis } : {}),
          ...(quote.sparkVolume === undefined && slow.sparkVolume !== undefined ? { sparkVolume: slow.sparkVolume } : {}),
        });
      }
      for (const [key, quote] of slowRef.current) {
        if (!next.has(key)) next.set(key, quote);
      }
      setByKey(next);
    };
    const off = quotes?.subscribeRows({
      rows,
      fields: [...POSITION_QUOTE_FIELDS],
      refreshSec: 5,
    }, {
      onQuotes: (next) => {
        if (!alive) return;
        streamRef.current = new Map(next.map((quote) => [quote.key, quote]));
        if (history !== undefined) rememberQuoteSparks(next, history);
        publish();
        const missing = next.filter((quote) => quote.spark === undefined);
        if (history !== undefined && missing.length > 0) {
          void hydrateQuoteSparks(missing, history).then((patched) => {
            if (!alive) return;
            const updated = new Map(streamRef.current);
            let changed = false;
            for (const quote of patched) {
              if (quote.spark === undefined) continue;
              updated.set(quote.key, quote);
              changed = true;
            }
            if (changed) {
              streamRef.current = updated;
              publish();
            }
          });
        }
      },
    });
    const applySlow = async (snapshot: ReadonlyMap<string, WatchlistQuote>): Promise<void> => {
      if (!alive) return;
      slowRef.current = new Map(snapshot);
      if (history !== undefined) {
        rememberQuoteSparks([...snapshot.values()], history);
        const missing = [...snapshot.values()].filter((quote) => quote.spark === undefined);
        if (missing.length > 0) {
          const patched = await hydrateQuoteSparks(missing, history);
          if (!alive) return;
          const next = new Map(slowRef.current);
          for (const quote of patched) {
            if (quote.spark !== undefined) next.set(quote.key, quote);
          }
          slowRef.current = next;
        }
      }
      if (alive) publish();
    };
    // 推送帧只保证价格/涨跌；spark、名称等慢字段与自选主表同走一次 HTTP 快照，
    // 缺 spark 时再从核心历史库补齐（与自选迷你走势同一条链路）。
    void loadSymbolQuotes(rows, { signal: controller.signal }).then(applySlow, () => undefined);
    return () => {
      alive = false;
      controller.abort();
      off?.();
    };
  }, [quotes, signature, history]);
  return byKey;
}

interface PositionMark {
  readonly at: number;
  readonly mark: number;
  readonly avg: number;
  readonly qty: number;
  readonly volume: number;
}

/**
 * 会话快照里的持仓标记轨迹；行情源不可用时迷你走势仍来自持仓自己的快照。
 * @param sessionId - 所选执行会话。
 * @param positions - 当前持仓。
 * @returns 以账户 + 结构化标的为键的标记序列。
 */
function usePositionMarks(
  sessionId: string,
  positions: readonly PositionView[],
): ReadonlyMap<string, readonly PositionMark[]> {
  const [byKey, setByKey] = useState<ReadonlyMap<string, readonly PositionMark[]>>(new Map());
  const signature = positions
    .map((position) => markKeyOf(position.accountId, position.instrument))
    .join('\u0001');
  useEffect(() => {
    setByKey(new Map());
    if (positions.length === 0) return undefined;
    let alive = true;
    void readExecutorSessionEquity(sessionId, { limit: 1 }).then(
      (page) => {
        if (!alive) return;
        const next = new Map<string, readonly PositionMark[]>();
        for (const series of page.marks) {
          if (series.points.length === 0) continue;
          next.set(
            markKeyOf(series.accountId, series.instrument),
            series.points.map((point) => ({ at: point.at, mark: point.mark, avg: point.avg, qty: point.qty, volume: point.volume })),
          );
        }
        setByKey(next);
      },
      () => undefined,
    );
    return () => { alive = false; };
  }, [sessionId, signature]);
  return byKey;
}

function positionPriceOf(position: PositionView, quote: WatchlistQuote | undefined): string {
  if (quote?.price !== undefined && Number.isFinite(quote.price)) return formatMoney(quote.price, '');
  const mark = amountOf(position.mark);
  return mark === undefined ? '—' : formatMoney(mark, '');
}

type PositionHoverCardProps = {
  readonly anchor: ReactNode;
  readonly content: ReactNode;
  readonly side?: 'start' | 'end';
  readonly gap?: number;
  readonly surface?: 'dark' | 'theme';
  readonly openDelayMs?: number;
  readonly disabled?: boolean;
  readonly grouped?: boolean;
};
const PositionHoverCard = HoverCard as unknown as (props: PositionHoverCardProps) => ReactElement;



function familyOfKind(kind: string | undefined): MarketFamily | undefined {
  return kind !== undefined && (MARKET_FAMILIES as readonly string[]).includes(kind)
    ? kind as MarketFamily
    : undefined;
}

function vwapSeriesOf(prices: readonly number[], volumes: readonly number[]): readonly number[] {
  const out: number[] = [];
  let turnover = 0;
  let volume = 0;
  for (let index = 0; index < prices.length; index += 1) {
    const price = prices[index]!;
    const qty = volumes[index] ?? 0;
    if (Number.isFinite(price) && Number.isFinite(qty) && qty > 0) {
      turnover += price * qty;
      volume += qty;
    }
    out.push(volume > 0 ? turnover / volume : price);
  }
  return out;
}

function quoteHoverLabels(t: Translate): QuoteHoverChartLabels {
  return {
    loading: t('quoteHover.chart.loading'),
    empty: t('quoteHover.chart.empty'),
    error: t('quoteHover.chart.error'),
    average: t('quoteHover.chart.average'),
    prevClose: t('quoteHover.chart.prevClose'),
    open: t('quoteHover.chart.open'),
    lunch: t('quoteHover.chart.lunch'),
    intraday: t('quoteHover.chart.intraday'),
    window: t('quoteHover.chart.window'),
  };
}

export function PositionHoverContent({ t, position, quote, marks, name, target, colorScheme, locale, priceSeries }: {
  readonly t: Translate;
  readonly position: PositionView;
  readonly quote: WatchlistQuote | undefined;
  readonly marks: readonly PositionMark[] | undefined;
  readonly name: string;
  readonly target: QuoteChartTarget;
  readonly currency: string;
  readonly colorScheme: 'cn' | 'intl';
  readonly locale: 'zh' | 'en';
  readonly priceSeries?: PositionPriceSeries;
}): ReactElement {
  const returnPct = returnPctOf(position);
  const dir = dirOf(returnPct);
  const display = quote === undefined
    ? { name, code: position.instrument.market ?? position.instrument.ticker }
    : {
      name: quote.name?.trim() || quote.code?.trim() || name,
      code: quote.code?.trim() || position.instrument.ticker,
    };
  const marksValues = (marks ?? []).map((mark) => mark.mark);
  const spark = quote?.spark;
  const sparkOpen = spark?.[0];
  const sparkHigh = spark !== undefined && spark.length > 0 ? Math.max(...spark) : undefined;
  const sparkLow = spark !== undefined && spark.length > 0 ? Math.min(...spark) : undefined;
  const open = quote?.open ?? sparkOpen ?? marksValues[0];
  const high = quote?.high ?? sparkHigh ?? (marksValues.length === 0 ? undefined : Math.max(...marksValues));
  const low = quote?.low ?? sparkLow ?? (marksValues.length === 0 ? undefined : Math.min(...marksValues));
  const sparkAverage = quote?.sparkAverage ?? (
    spark !== undefined && quote?.sparkVolume !== undefined && quote.sparkVolume.length === spark.length
      ? vwapSeriesOf(spark, quote.sparkVolume)
      : undefined
  );
  const livePnl = amountOf(position.unrealizedPnl);
  const qty = amountOf(position.qty);
  const avg = amountOf(position.avg);
  const quotePnlPoints = quote?.spark !== undefined && quote.sparkTimes !== undefined
    && quote.sparkTimes.length === quote.spark.length && qty !== undefined && avg !== undefined
    ? quote.spark.map((price, index) => ({
      at: quote.sparkTimes![index]!,
      pnl: positionPnlAt(position, price) ?? 0,
    }))
    : undefined;
  const markPnlPoints = (marks ?? []).flatMap((point) => {
    const pnl = positionPnlAt({ ...position, qty: String(point.qty), avg: String(point.avg) }, point.mark);
    return pnl === undefined ? [] : [{ at: point.at, pnl }];
  });
  const seriesPnlPoints = priceSeries === undefined
    ? undefined
    : priceSeries.points.flatMap((point) => {
      const pnl = positionPnlAt(position, point.price);
      return pnl === undefined ? [] : [{ at: point.at, pnl }];
    });
  const pnlPoints = seriesPnlPoints !== undefined && seriesPnlPoints.length > 0
    ? seriesPnlPoints
    : quotePnlPoints ?? markPnlPoints;
  const lastAt = pnlPoints.at(-1)?.at;
  // 历史点停在账本/行情时刻；实时值接在最后。
  const returnPoints = [
    ...pnlPoints,
    ...(livePnl === undefined ? [] : [{
      at: Math.max(Date.now(), (lastAt ?? 0) + 1),
      pnl: livePnl,
    }]),
  ];
  const liveCost = qty === undefined || avg === undefined ? undefined : Math.abs(qty) * avg;
  const marksCost = marks?.[marks.length - 1] === undefined
    ? undefined
    : Math.abs(marks[marks.length - 1]!.qty) * marks[marks.length - 1]!.avg;
  const quoteXs = quote === undefined ? undefined : sparkXsOfQuote(quote);
  const seriesXs = priceSeries !== undefined && seriesPnlPoints !== undefined
    && seriesPnlPoints.length === priceSeries.points.length
    ? priceSeries.points.map((point) => Math.min(1, Math.max(0,
      (point.at - priceSeries.from) / Math.max(1, priceSeries.to - priceSeries.from))))
    : undefined;
  const returnXs = seriesXs !== undefined
    ? (livePnl === undefined ? seriesXs : [...seriesXs, 1])
    : quotePnlPoints !== undefined && quoteXs !== undefined && quoteXs.length === quotePnlPoints.length
      ? (livePnl === undefined ? quoteXs : [...quoteXs, quoteXs.at(-1) ?? 1])
      : undefined;
  return (
    <QuoteHoverCard
      display={display}
      venue={position.instrument.venue}
      price={quote === undefined ? formatMoney(amountOf(position.mark), '') : formatMoney(quote.price, '')}
      pct={quote === undefined ? formatPct(returnPct) : formatPct(quote.pct)}
      direction={quote === undefined ? dir : dirOf(quote.pct)}
      colorScheme={colorScheme}
      facts={[
        { key: 'high', label: t('quoteHover.high'), value: formatMoney(high, '') },
        { key: 'low', label: t('quoteHover.low'), value: formatMoney(low, '') },
        { key: 'open', label: t('quoteHover.open'), value: formatMoney(open, '') },
      ]}
      testId="session-trading-position-hover"
      priceTestId="session-trading-position-hover-price"
      secondChart={(
        <PositionReturnChart
          points={returnPoints}
          cost={liveCost ?? marksCost}
          {...(returnXs === undefined ? {} : { xs: returnXs })}
          t={t}
          locale={locale}
        />
      )}
    >
      <QuoteHoverChart
        target={target}
        locale={locale}
        colorScheme={colorScheme}
        fallback={marks}
        {...(quote?.prevClose === undefined ? {} : { previousClose: quote.prevClose })}
        openPrice={open}
        {...(quote?.price ?? amountOf(position.mark)) === undefined ? {} : { currentPrice: quote?.price ?? amountOf(position.mark) }}
        {...(quote?.spark === undefined ? {} : { spark: quote.spark })}
        {...(quote?.sparkInterval === undefined ? {} : { sparkInterval: quote.sparkInterval })}
        {...(sparkAverage === undefined ? {} : { sparkAverage })}
        {...(quote?.sparkVolume === undefined ? {} : { sparkVolume: quote.sparkVolume })}
        {...(quote?.sparkTimes === undefined ? {} : { sparkTimes: quote.sparkTimes })}
        {...(quote?.sparkAxis === undefined ? {} : { sparkAxis: quote.sparkAxis })}
        trend={quote === undefined ? dir : dirOf(quote.pct)}
        labels={quoteHoverLabels(t)}
      />
    </QuoteHoverCard>
  );
}

interface PositionPriceSeries {
  readonly from: number;
  readonly to: number;
  readonly mode: QuoteChartData['plan']['mode'];
  readonly points: readonly { readonly at: number; readonly price: number }[];
}

function quoteTargetOfPosition(position: PositionView, view: ExecutorSessionView): QuoteChartTarget {
  const executor = view.executors.find((one) => one.executorId === position.executorId);
  const market = position.instrument.market ?? executor?.marketType;
  const family = (market === undefined ? undefined : marketOfKey(market)?.family) ?? familyOfKind(executor?.kind);
  return {
    venue: position.instrument.venue,
    ticker: position.instrument.ticker,
    ...(market === undefined ? {} : { market }),
    ...(family === undefined ? {} : { family }),
  };
}

function usePositionPriceSeries(
  positions: readonly PositionView[],
  view: ExecutorSessionView,
  locale: 'zh' | 'en',
): ReadonlyMap<string, PositionPriceSeries> {
  const [byKey, setByKey] = useState<ReadonlyMap<string, PositionPriceSeries>>(new Map());
  const targets = positions.map((position) => ({
    key: instrumentRefKey(position.instrument),
    target: quoteTargetOfPosition(position, view),
  }));
  const signature = targets.map(({ key, target }) => [
    key, target.venue, target.market ?? '', target.ticker, target.family ?? '',
  ].join('\u0000')).join('\u0001');
  useEffect(() => {
    setByKey(new Map());
    if (targets.length === 0) return undefined;
    let alive = true;
    for (const { key, target } of targets) {
      void loadQuoteChartData(target, locale, Date.now(), { timeframeMs: 5 * 60_000 }).then((data) => {
        if (!alive) return;
        const barMs = 5 * 60_000;
        const points = data.bars
          .map((bar) => ({ at: bar.time + barMs, price: bar.close }))
          .filter((point) => Number.isFinite(point.at) && Number.isFinite(point.price) && point.price > 0);
        if (points.length < 2) return;
        const from = data.plan.from ?? points[0]!.at;
        const to = data.plan.to ?? points.at(-1)!.at;
        setByKey((previous) => {
          const next = new Map(previous);
          next.set(key, { from, to, mode: data.plan.mode, points });
          return next;
        });
      }).catch(() => undefined);
    }
    return () => { alive = false; };
  }, [signature, locale]);
  return byKey;
}

function positionPriceSparkOf(
  priceSeries: PositionPriceSeries | undefined,
  quote: WatchlistQuote | undefined,
  currentPrice: number | undefined,
  returnPct: number | undefined,
  palette: SparkPalette,
): string | undefined {
  if (priceSeries === undefined) return undefined;
  const points = [...priceSeries.points];
  const now = Date.now();
  if (currentPrice !== undefined && Number.isFinite(currentPrice) && currentPrice > 0
    && points.length > 0 && now > points.at(-1)!.at) {
    points.push({ at: now, price: currentPrice });
  }
  if (points.length < 2) return undefined;
  const to = Math.max(priceSeries.to, now);
  const span = to - priceSeries.from;
  if (!(span > 0)) return undefined;
  const values = points.map((point) => point.price);
  const reference = (priceSeries.mode === 'window' ? quote?.open : quote?.prevClose) ?? values[0]!;
  return sparkDataUri(values, values.at(-1)! >= reference, {
    width: POSITION_SPARK_WIDTH,
    height: POSITION_SPARK_HEIGHT,
    palette,
    reference,
    xs: points.map((point) => Math.min(1, Math.max(0, (point.at - priceSeries.from) / span))),
  });
}

function PositionRow({ t, position, quote, marks, market, family, currency, palette, colorScheme, locale, priceSeries }: {
  readonly t: Translate;
  readonly position: PositionView;
  readonly quote: WatchlistQuote | undefined;
  readonly marks: readonly PositionMark[] | undefined;
  readonly market: string | undefined;
  readonly family: MarketFamily | undefined;
  readonly currency: string;
  readonly palette: SparkPalette;
  readonly colorScheme: 'cn' | 'intl';
  readonly locale: 'zh' | 'en';
  readonly priceSeries?: PositionPriceSeries;
}): ReactElement {
  const name = quote?.name?.trim() || quote?.code?.trim() || position.instrument.ticker;
  const returnPct = returnPctOf(position);
  const dir = dirOf(returnPct);
  const cost = amountOf(position.avg);
  const sparkTo = Date.now();
  const sparkFrom = sparkTo - SPARK_WINDOW_MS;
  const sparkWindow = { from: sparkFrom, to: sparkTo };
  const sparkMarks = marks?.filter((point) => point.at >= sparkFrom && point.at <= sparkTo);
  const spark = positionPriceSparkOf(
    priceSeries,
    quote,
    quote?.price ?? amountOf(position.mark),
    returnPct,
    palette,
  ) ?? quoteSparkUri(quote, {
    width: POSITION_SPARK_WIDTH,
    height: POSITION_SPARK_HEIGHT,
    palette,
    zeroLine: true,
    window: sparkWindow,
  }) ?? (sparkMarks !== undefined && sparkMarks.length >= 2
    ? sparkDataUri(sparkMarks.map((point) => point.mark), (returnPct ?? 0) >= 0, {
      width: POSITION_SPARK_WIDTH,
      height: POSITION_SPARK_HEIGHT,
      palette,
      reference: cost ?? sparkMarks[0]?.mark,
      xs: sparkMarks.map((point) => Math.min(1, Math.max(0, (point.at - sparkFrom) / SPARK_WINDOW_MS))),
    })
    : undefined);
  const pnl = amountOf(position.unrealizedPnl);
  const rightPct = quote?.pct ?? returnPct;
  const rightDir = dirOf(rightPct);
  const detail = `${formatPct(returnPct)} ${signedMoneyOf(pnl, currency)}`;
  const target: QuoteChartTarget = {
    venue: position.instrument.venue,
    ticker: position.instrument.ticker,
    ...(market === undefined ? {} : { market }),
    ...(family === undefined ? {} : { family }),
  };
  const row = (
    <div
      className="dsh-invest-asset-session-trading-position"
      data-testid="session-trading-position"
      data-instrument-key={instrumentRefKey(position.instrument)}
    >
      <span className="dsh-invest-asset-session-trading-position-icon" aria-hidden="true">
        <span className="dsh-invest-asset-session-trading-position-dot" data-dir={dir} />
      </span>
      <div className="dsh-invest-asset-session-trading-position-main">
        <span className="dsh-invest-asset-session-trading-position-name">{name}</span>
        <span className="dsh-invest-asset-session-trading-position-detail" data-tone={toneOf(pnl)}>{detail}</span>
      </div>
      {spark === undefined ? null : (
        <span
          className="dsh-invest-asset-session-trading-position-spark"
          data-testid="session-trading-position-spark"
          aria-hidden="true"
          style={{ backgroundImage: spark }}
        />
      )}
      <div className="dsh-invest-asset-session-trading-position-quote">
        <span className="dsh-invest-asset-session-trading-position-pct" data-dir={rightDir}>{formatPct(rightPct)}</span>
        <span className="dsh-invest-asset-session-trading-position-price">{positionPriceOf(position, quote)}</span>
      </div>
    </div>
  );
  return (
    <PositionHoverCard
      side="start"
      gap={16}
      surface="theme"
      openDelayMs={300}
      content={(
        <PositionHoverContent
          t={t}
          position={position}
          quote={quote}
          marks={marks}
          name={name}
          target={target}
          currency={currency}
          colorScheme={colorScheme}
          locale={locale}
          {...(priceSeries === undefined ? {} : { priceSeries })}
        />
      )}
      anchor={row}
    />
  );
}

function Positions({ t, view, quoteByKey, palette, colorScheme, locale }: {
  readonly t: Translate;
  readonly view: ExecutorSessionView;
  readonly quoteByKey: ReadonlyMap<string, WatchlistQuote>;
  readonly palette: SparkPalette;
  readonly colorScheme: 'cn' | 'intl';
  readonly locale: 'zh' | 'en';
}): ReactElement {
  const positions = view.positions;
  const marksByKey = usePositionMarks(view.executorSessionId, positions);
  const priceSeriesByKey = usePositionPriceSeries(positions, view, locale);
  if (positions.length === 0) {
    return (
      <div className="dsh-invest-asset-session-trading-positions-empty" role="status">
        {t('sessionPanel.trading.positionsEmpty')}
      </div>
    );
  }
  return (
    <div className="dsh-invest-asset-session-trading-positions" data-testid="session-trading-positions">
      <div className="dsh-invest-asset-session-trading-positions-head">
        <span>{t('trading.positions')}</span>
        <span>{positions.length}</span>
      </div>
      {positions.map((position, index) => {
        const executor = view.executors.find((one) => one.executorId === position.executorId);
        const market = position.instrument.market ?? executor?.marketType;
        return (
          <PositionRow
            key={`${position.executorId}:${position.accountId}:${instrumentRefKey(position.instrument)}:${index}`}
            t={t}
            position={position}
            quote={quoteByKey.get(instrumentRefKey(position.instrument))}
            marks={marksByKey.get(markKeyOf(position.accountId, position.instrument))}
            market={market}
            family={(market === undefined ? undefined : marketOfKey(market)?.family) ?? familyOfKind(executor?.kind)}
            currency={view.portfolio.currency}
            palette={palette}
            colorScheme={colorScheme}
            locale={locale}
            priceSeries={priceSeriesByKey.get(instrumentRefKey(position.instrument))}
          />
        );
      })}
    </div>
  );
}

/** 骨架行；读屏通过伴随的状态文本知道正在读取。 */
function LoadingRows({ label }: { readonly label: string }): ReactElement {
  return (
    <>
      <span role="status" className="dsh-invest-asset-session-trading-sr">{label}</span>
      <div aria-hidden="true">
        {[0, 1].map((index) => (
          <div key={index} className="dsh-invest-asset-session-trading-skeleton-row">
            <span className="dsh-invest-asset-session-trading-skeleton-icon" />
            <span className="dsh-invest-asset-session-trading-skeleton-lines">
              <span className="dsh-invest-asset-session-trading-skeleton-line" />
              <span className="dsh-invest-asset-session-trading-skeleton-line is-short" />
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

function RetryNotice({ message, retryLabel, onRetry }: {
  readonly message: string;
  readonly retryLabel: string;
  readonly onRetry: () => void;
}): ReactElement {
  return (
    <div className="dsh-invest-asset-session-trading-notice" role="status">
      <span>{message}</span>
      <button type="button" className="dsh-invest-asset-session-trading-retry" onClick={onRetry}>
        {retryLabel}
      </button>
    </div>
  );
}

/**
 * 交易区。所选的执行会话由标题下拉决定；没有绑定时落到只读实盘。
 * @param props - 会话面、数据面与可替换的导航。
 * @returns 区内容；会话 id 未就绪时返回 null。
 */
export function SessionTradingSection(props: SessionTradingSectionProps): ReactElement | null {
  const kit = useAssetKit(props.localeSource);
  const t = kit.t;
  const sessionId = sessionIdOfSlot(props);
  const workspace = useSessionWorkspaceOfSlot(props.useSessions, sessionId);
  const list = useExecutorSessionList({
    ...(props.data === undefined ? {} : { data: props.data }),
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(workspace === undefined ? {} : { workspace }),
    ...(props.listSessions === undefined ? {} : { list: props.listSessions }),
  });
  const bound = useMemo(
    () => boundExecutorSessionsOf(list.rows, sessionId),
    [list.rows, sessionId],
  );
  const subscribeSelection = useCallback((listener: () => void) => subscribeTradingSelection(listener), []);
  const getSelection = useCallback(() => tradingSelectionOf(sessionId), [sessionId]);
  const explicit = useSyncExternalStore(subscribeSelection, getSelection, getSelection);
  const listReady = list.status === 'ready';
  const selectedId = explicit !== undefined
    && (explicit === LIVE_EXECUTOR_SESSION_ID || bound.some((row) => row.executorSessionId === explicit))
    ? explicit
    : listReady ? (bound[0]?.executorSessionId ?? LIVE_EXECUTOR_SESSION_ID) : undefined;
  const selectedBound = selectedId === undefined
    ? undefined
    : bound.find((row) => row.executorSessionId === selectedId);
  const liveView = useExecutorSessionView({
    ...(sessionId === undefined ? {} : { sessionId: LIVE_EXECUTOR_SESSION_ID }),
    ...(workspace === undefined ? {} : { workspace }),
    ...(props.readSessionView === undefined ? {} : { read: props.readSessionView }),
    ...(props.subscribeSessionView === undefined ? {} : { subscribe: props.subscribeSessionView }),
  });
  const boundView = useExecutorSessionView({
    ...(selectedBound === undefined ? {} : { sessionId: selectedBound.executorSessionId }),
    ...(workspace === undefined ? {} : { workspace }),
    ...(props.readSessionView === undefined ? {} : { read: props.readSessionView }),
    ...(props.subscribeSessionView === undefined ? {} : { subscribe: props.subscribeSessionView }),
  });
  const workspaceIds = useMemo(
    () => list.rows.map((row) => row.executorSessionId),
    [list.rows],
  );
  const workspacePositions = useExecutorSessionPositions({
    sessionIds: workspaceIds,
    ...(workspace === undefined ? {} : { workspace }),
    ...(props.readSessionView === undefined ? {} : { read: props.readSessionView }),
    ...(props.subscribeSessionView === undefined ? {} : { subscribe: props.subscribeSessionView }),
  });
  const showingLive = selectedId === LIVE_EXECUTOR_SESSION_ID;
  const selectedView = showingLive ? liveView : boundView;
  const selectedSessionId = selectedId ?? (showingLive ? LIVE_EXECUTOR_SESSION_ID : undefined);
  const quotes = props.quotes ?? currentInvestService()?.quotes;
  const selectedPositions = selectedView.view?.positions ?? EMPTY_POSITIONS;
  const quoteByKey = usePositionQuotes(selectedPositions, quotes, props.history);
  const pricedView = useMemo(
    () => (selectedView.view === undefined ? undefined : markedSessionViewOf(selectedView.view, quoteByKey)),
    [selectedView.view, quoteByKey],
  );
  const livePortfolios = useLiveAccountPortfolios(props.portfolios, workspace, showingLive);
  const accountPerformance = useMemo(
    () => (pricedView === undefined ? undefined : accountPerformanceOf(pricedView, showingLive ? livePortfolios : undefined, quoteByKey)),
    [pricedView, showingLive, livePortfolios, quoteByKey],
  );
  const accountsPresent = pricedView !== undefined && pricedView.accounts.length > 0;
  const equityRows = useMemo(() => {
    if (pricedView === undefined) return [];
    if (pricedView.portfolio.currency !== 'mixed') {
      return [{
        key: 'all',
        accountId: undefined,
        label: undefined,
        equity: accountPerformance?.equity ?? amountOf(pricedView.portfolio.equity),
        performance: accountPerformance ?? (accountsPresent ? {} : undefined),
        currency: pricedView.portfolio.currency,
        positions: pricedView.positions,
      }];
    }
    const portfolios = showingLive ? livePortfolios : undefined;
    return pricedView.accounts.flatMap((account) => {
      const accountId = account.accountId ?? '';
      const currency = account.currency ?? '';
      if (accountId === '' || currency.trim() === '') return [];
      const performance = accountPerformanceOfAccount(pricedView, portfolios, quoteByKey, accountId);
      return [{
        key: accountId,
        accountId,
        label: `${t('trading.metric.equity')} · ${currency}`,
        equity: performance?.equity ?? amountOf(account.equity ?? undefined),
        performance,
        currency,
        positions: pricedView.positions.filter((position) => position.accountId === accountId),
      }];
    });
  }, [pricedView, accountPerformance, accountsPresent, showingLive, livePortfolios, quoteByKey, t]);
  const scheme = useSyncExternalStore(subscribeColorScheme, currentColorScheme, currentColorScheme);
  const palette = useMemo(() => upDownColorsOf(scheme), [scheme]);
  const choices = useMemo<readonly TradingSessionChoice[]>(() => [
    { id: LIVE_EXECUTOR_SESSION_ID, label: t('trading.mode.live'), live: true },
    ...bound.map((row) => ({ id: row.executorSessionId, label: sessionLabelOf(t, row) })),
  ], [bound, t]);
  useEffect(() => {
    if (sessionId === undefined) return undefined;
    projectTradingSession(sessionId, {
      choices,
      ...(selectedId === undefined ? {} : { selectedId }),
    });
    return undefined;
  }, [sessionId, choices, selectedId]);
  useEffect(() => () => {
    if (sessionId !== undefined) clearTradingProjection(sessionId);
  }, [sessionId]);
  const open = props.openSession ?? openExecutorSession;
  const workbench = props.openWorkbench ?? openTradingWorkbench;
  const dismissOverlay = props.dismissOverlay;
  const openSession = useCallback((executorSessionId: string, title?: string): void => {
    open(executorSessionId, title);
    dismissOverlay?.();
  }, [dismissOverlay, open]);
  const openWorkbench = useCallback((): void => {
    workbench();
    dismissOverlay?.();
  }, [dismissOverlay, workbench]);
  if (sessionId === undefined) return null;
  const liveHasPositions = liveView.status === 'ready' && (liveView.view?.positions.length ?? 0) > 0;
  const liveEmpty = (liveView.status === 'ready' || liveView.status === 'error') && !liveHasPositions;
  const workspaceEmpty = listReady && workspacePositions.settled && !workspacePositions.hasPositions;
  if (liveEmpty && workspaceEmpty) return null;
  const rows = bound;
  const selectedViewReady = selectedView.status === 'ready';
  const selectedViewLoading = selectedView.status === 'loading'
    || (selectedView.status === 'idle' && (showingLive || selectedBound !== undefined));
  const picker = (
    <SessionTradingActions
      sessionId={props.sessionId}
      useSession={props.useSession}
      useSessions={props.useSessions}
      localeSource={props.localeSource}
    />
  );
  const openSelected = (): void => {
    if (showingLive) {
      if (selectedViewReady && selectedView.view !== undefined) openSession(LIVE_EXECUTOR_SESSION_ID, selectedView.view.title);
      else openWorkbench();
      return;
    }
    if (selectedBound !== undefined) {
      openSession(selectedBound.executorSessionId, selectedBound.title);
      return;
    }
    openWorkbench();
  };
  return (
    <div className="dsh-invest-asset-session-trading" data-testid="session-trading-panel">
      {list.status === 'loading' && rows.length === 0 && selectedId === undefined
        ? <LoadingRows label={t('sessionPanel.trading.loading')} />
        : null}
      {list.status === 'error' && rows.length === 0
        ? <RetryNotice message={t('sessionPanel.trading.error')} retryLabel={t('sessionPanel.trading.retry')} onRetry={list.retry} />
        : null}
      {selectedBound !== undefined
        ? (
          <SessionRow
            t={t}
            row={selectedBound}
            view={selectedViewReady ? selectedView.view : undefined}
            picker={picker}
            onOpen={openSelected}
          />
        )
        : null}
      {selectedBound === undefined
        ? (
          <LiveSessionRow
            t={t}
            view={showingLive && selectedViewReady ? selectedView.view : undefined}
            picker={picker}
            onOpen={openSelected}
          />
        )
        : null}
      {selectedViewLoading
        ? <LoadingRows label={t('sessionPanel.trading.viewLoading')} />
        : null}
      {showingLive && selectedView.status === 'error'
        ? <div className="dsh-invest-asset-session-trading-empty" role="status">{t('sessionPanel.trading.liveEmpty')}</div>
        : null}
      {!showingLive && selectedView.status === 'error'
        ? <RetryNotice message={t('sessionPanel.trading.viewError')} retryLabel={t('sessionPanel.trading.retry')} onRetry={selectedView.retry} />
        : null}
      {selectedViewReady && pricedView !== undefined
        ? (
          <>
            <div className="dsh-invest-asset-session-trading-positions">
              {equityRows.map((row) => (
                <SessionEquityHover
                  key={row.key}
                  sessionId={selectedSessionId}
                  {...(row.accountId === undefined ? {} : { accountId: row.accountId })}
                  equity={row.equity}
                  {...(row.performance === undefined ? {} : { accountPerformance: row.performance })}
                  currency={row.currency}
                  sessionLabel={showingLive ? t('trading.mode.live') : selectedBound === undefined ? '' : sessionLabelOf(t, selectedBound)}
                  {...(row.label === undefined ? {} : { label: row.label })}
                  t={t}
                  locale={kit.locale}
                  positions={row.positions}
                  quotes={quoteByKey}
                />
              ))}
            </div>
            <Positions t={t} view={pricedView} quoteByKey={quoteByKey} palette={palette} colorScheme={scheme} locale={kit.locale} />
          </>
        )
        : null}
    </div>
  );
}

/**
 * 交易区标题右侧的下拉：实盘置顶，其后是当前 agent 会话绑定的执行会话。
 * @param props - 会话面与语言。
 * @returns 下拉按钮；会话 id 未就绪时返回 null。
 */
function SessionTradingActions(props: SessionTradingActionsProps): ReactElement | null {
  const kit = useAssetKit(props.localeSource);
  const t = kit.t;
  const sessionId = sessionIdOfSlot(props);
  const subscribe = useCallback((listener: () => void) => subscribeTradingProjection(listener), []);
  const getProjection = useCallback(() => tradingProjectionOf(sessionId), [sessionId]);
  const projection = useSyncExternalStore(subscribe, getProjection, getProjection);
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement>(null);
  if (sessionId === undefined) return null;
  const choices = projection?.choices ?? [{ id: LIVE_EXECUTOR_SESSION_ID, label: t('trading.mode.live'), live: true }];
  const selectedId = projection?.selectedId ?? LIVE_EXECUTOR_SESSION_ID;
  const selected = choices.find((choice) => choice.id === selectedId);
  const label = selected?.label ?? t('trading.mode.live');
  const items = choices.map((choice) => ({ id: choice.id, label: choice.label }));
  return (
    <Menu
      className="dsh-invest-asset-session-trading-picker-root"
      open={open}
      selectedId={selectedId}
      align="end"
      portal
      anchorRef={anchorRef}
      onClose={() => { setOpen(false); }}
      onSelect={(id) => {
        selectTradingSession(sessionId, id);
        setOpen(false);
      }}
      items={items}
      anchor={(
        <button
          ref={anchorRef}
          type="button"
          className="dsh-invest-asset-session-trading-picker"
          data-testid="session-trading-picker"
          aria-label={t('sessionPanel.trading.pick')}
          aria-haspopup="menu"
          aria-expanded={open}
          title={label}
          onClick={() => { setOpen((value) => !value); }}
        >
          <span className="dsh-invest-asset-session-trading-picker-label">{label}</span>
          <ChevronDown size={10} aria-hidden="true" />
        </button>
      )}
    />
  );
}
