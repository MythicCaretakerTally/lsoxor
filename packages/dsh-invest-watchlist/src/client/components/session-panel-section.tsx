// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 会话面板的「自选」区。
 *
 * 读当前会话工作区的自选文档，只取最靠前的五只（置顶优先、按分组树与组内顺序，
 * 同一标的只留一行），行情复用自选 store 的订阅面；spark / 开高低这些慢字段走
 * store 的一次性快照，本区不新增定时器。每行带迷你走势与两行报价，hover 出只读
 * K 线卡；点击一行进投资 tab 的标的页，底部进自选页。
 *
 * @module dsh-invest-watchlist/client/components/session-panel-section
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
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react';
import { HoverCard, HoverCardGroup } from '@deepseek-ai/dsh-client-ui-primitives';
import { instrumentRefKey } from 'dsh-invest/identity';
import { preloadQuoteHoverChart, QuoteHoverChart, type QuoteChartTarget } from 'dsh-invest/client';
import { QuoteHoverCard } from 'dsh-invest-ui-primitives';
import type {
  InvestWorkbenchServiceLike,
  WatchlistChartTarget,
  WatchlistDocument,
  WatchlistItem,
  WatchlistQuote,
} from 'dsh-invest/client/service';
import {
  boundTranslate,
  DEFAULT_LOCALE,
  type LocaleSource,
  type Translate,
} from '../i18n.ts';
import type { LocaleFace, SessionsSnapshotLike, TabSessionProps } from '../types.ts';
import { createWatchlistApi, type FetchLike } from '../api.ts';
import { createWatchlistChanges } from '../changes.ts';
import {
  DEFAULT_SPARK_PALETTE,
  INTL_SPARK_PALETTE,
  formatPrice,
  formatSigned,
  sparkDataUri,
  sparkXsOfQuote,
  sparkUpOf,
  type SparkPalette,
} from '../grid.ts';
import { displayNameOf, groupTreeRows, type DisplayName } from '../query.ts';
import { quotesStreamOf } from '../quotes-window.ts';
import {
  useWatchlistSettings,
  type WatchlistSettingsStore,
} from '../settings.ts';
import {
  createWatchlistStore,
  type WatchlistStore,
  type WatchlistSnapshot,
} from '../store.ts';
import { observePanelVisibility } from '../visibility.ts';

/**
 * 会话面板行使用的 HoverCard 形态（`side="start"` 等）与 0.3.0-rc.2 的会话面板
 * 席位一起提供。当前类型包可能还停在更早的版本，所以这里按运行时形状收窄一次；
 * 老宿主没有这个席位，这段代码也不会被挂载。
 */
type PanelHoverCardProps = {
  readonly anchor: ReactNode;
  readonly content: ReactNode;
  readonly grouped?: boolean;
  readonly disabled?: boolean;
  readonly openDelayMs?: number;
  readonly side?: 'start' | 'end';
  readonly gap?: number;
  readonly surface?: 'dark' | 'theme';
};
const PanelHoverCard = HoverCard as unknown as (props: PanelHoverCardProps) => ReactElement;

/** 面板里最多列出来的标的数。 */
const PANEL_ITEM_LIMIT = 5;

/** 自选区整页轮换间隔。 */
const PANEL_ROTATION_MS = 20_000;

/** 当前会话工作区的自选；未到时作为稳定回退。 */
const EMPTY_ITEMS: readonly WatchlistItem[] = [];
const EMPTY_QUOTES: ReadonlyMap<string, WatchlistQuote> = new Map();
const EMPTY_SNAPSHOT: WatchlistSnapshot = {
  status: 'loading',
  quotes: EMPTY_QUOTES,
  lastUpdated: 0,
  stale: false,
  selected: null,
  refreshing: false,
  visible: false,
};

const browserFetch: FetchLike = (input, init) => (globalThis.fetch as unknown as FetchLike)(input, init);

const panelCounts = new Map<string, number>();
const panelCountListeners = new Set<() => void>();

function panelCountOf(sessionId: string | undefined): number | undefined {
  return sessionId === undefined ? undefined : panelCounts.get(sessionId);
}

function setPanelCount(sessionId: string, count: number | undefined): void {
  if (panelCounts.get(sessionId) === count) return;
  if (count === undefined) panelCounts.delete(sessionId);
  else panelCounts.set(sessionId, count);
  for (const listener of panelCountListeners) listener();
}

function subscribePanelCount(listener: () => void): () => void {
  panelCountListeners.add(listener);
  return () => { panelCountListeners.delete(listener); };
}

/** 工作台服务面的可观察持有者（核心的 `ctx.invest` 可能晚到）。 */
export interface WatchPanelInvestSource {
  subscribe(listener: () => void): () => void;
  getSnapshot(): InvestWorkbenchServiceLike | undefined;
}

/** 会话面板观察组件拿到的 owner 值与额外能力。 */
export interface WatchPanelSectionProps extends TabSessionProps {
  readonly presentation?: 'docked' | 'overlay';
  readonly dismissOverlay?: () => void;
  readonly localeSource: LocaleSource;
  readonly settings: WatchlistSettingsStore;
  readonly investSource: WatchPanelInvestSource;
  /** 打开自选一级页（投资 tab）。 */
  readonly openWatchlist: () => void;
  /** 在投资 tab 打开一只标的。 */
  readonly openInstrument: (target: WatchlistChartTarget) => void;
}

/** 自选会话面板的纯排序：置顶、分组树顺序、组内顺序；同一标的去重。 */
export function watchlistPanelItemsOf(
  document: Pick<WatchlistDocument, 'groups' | 'items'>,
  limit = PANEL_ITEM_LIMIT,
): readonly WatchlistItem[] {
  if (limit <= 0) return [];
  const groupIndex = new Map(
    groupTreeRows(document.groups).map((row, index) => [row.group.id, index] as const),
  );
  const pinned = new Map<string, boolean>();
  for (const item of document.items) {
    const key = instrumentRefKey(item);
    pinned.set(key, pinned.get(key) === true || item.pinned === true);
  }
  const sorted = [...document.items].sort((left, right) => {
    const leftKey = instrumentRefKey(left);
    const rightKey = instrumentRefKey(right);
    const leftPinned = pinned.get(leftKey) === true ? 1 : 0;
    const rightPinned = pinned.get(rightKey) === true ? 1 : 0;
    if (leftPinned !== rightPinned) return rightPinned - leftPinned;
    const leftGroup = groupIndex.get(left.groupId) ?? Number.MAX_SAFE_INTEGER;
    const rightGroup = groupIndex.get(right.groupId) ?? Number.MAX_SAFE_INTEGER;
    if (leftGroup !== rightGroup) return leftGroup - rightGroup;
    if (left.order !== right.order) return left.order - right.order;
    return left.id.localeCompare(right.id);
  });
  const seen = new Set<string>();
  const picked: WatchlistItem[] = [];
  for (const item of sorted) {
    const key = instrumentRefKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(item);
    if (picked.length >= limit) break;
  }
  return picked;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function sessionIdOf(props: TabSessionProps): string | undefined {
  const direct = textOf(props.sessionId);
  if (direct !== undefined) return direct;
  if (typeof props.useSession !== 'function') return undefined;
  return textOf(props.useSession((snapshot: { sessionId?: unknown }) => snapshot.sessionId));
}

export interface WatchPanelCountProps extends TabSessionProps {
  readonly localeSource: LocaleSource;
}

/** 分区标题尾部的标的计数；按会话跟随自选文档去重后的总数。 */
export function WatchPanelCount(props: WatchPanelCountProps): ReactElement | null {
  const face = useSyncExternalStore(props.localeSource.subscribe, props.localeSource.getSnapshot, props.localeSource.getSnapshot);
  const locale = useActiveLocale(face);
  const t = useMemo(() => boundTranslate(face), [face, locale]);
  const sessionId = sessionIdOf(props);
  const subscribe = useCallback((listener: () => void) => subscribePanelCount(listener), []);
  const getSnapshot = useCallback(() => panelCountOf(sessionId), [sessionId]);
  const count = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const section = ref.current?.closest<HTMLElement>('[data-session-panel-section]');
    if (section === null || section === undefined) return;
    const mark = (): void => { section.classList.add('dsh-invest-watchlist-section-counted'); };
    mark();
    const observer = new MutationObserver(() => { if (!section.classList.contains('dsh-invest-watchlist-section-counted')) mark(); });
    observer.observe(section, { attributes: true, attributeFilter: ['class'] });
    return () => {
      observer.disconnect();
      section.classList.remove('dsh-invest-watchlist-section-counted');
    };
  }, [count]);
  if (count === undefined) return null;
  return (
    <span ref={ref} className="dsh-invest-watchlist-panel-count" data-testid="watchlist-panel-count">
      <span aria-hidden="true" data-testid="watchlist-panel-count-value">{count}</span>
      <span className="dsh-invest-watchlist-panel-sr">{t('panel.watch.count', { count })}</span>
    </span>
  );
}

function useSessionWorkspace(
  useSessions: TabSessionProps['useSessions'],
  sessionId: string | undefined,
): string | undefined {
  const selector = useMemo(
    () => (snapshot: SessionsSnapshotLike) => (sessionId === undefined ? undefined : snapshot.byId?.[sessionId]?.cwd),
    [sessionId],
  );
  if (typeof useSessions !== 'function') return undefined;
  return textOf(useSessions(selector));
}

function useActiveLocale(face: LocaleFace | undefined): string {
  const subscribe = useMemo(
    () => (onChange: () => void) => (face === undefined ? () => undefined : face.subscribe(onChange)),
    [face],
  );
  const getSnapshot = useMemo(
    () => () => face?.getSnapshot().active ?? DEFAULT_LOCALE,
    [face],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function directionOf(quote: WatchlistQuote | undefined): 'up' | 'down' | 'flat' {
  const pct = quote?.pct;
  if (pct === undefined || !Number.isFinite(pct) || pct === 0) return 'flat';
  return pct > 0 ? 'up' : 'down';
}

function sparkImageOf(quote: WatchlistQuote | undefined, palette: SparkPalette): string | undefined {
  const values = quote?.spark;
  if (values === undefined || values.length < 2) return undefined;
  const zero = quote?.sparkInterval === '1d' ? undefined : quote?.prevClose;
  const up = sparkUpOf(values, zero);
  const xs = sparkXsOfQuote(quote);
  return sparkDataUri(values, up, {
    width: 96,
    height: 24,
    palette,
    area: false,
    ...(quote?.sparkAverage === undefined ? {} : { average: quote.sparkAverage }),
    ...(xs === undefined ? {} : { xs }),
    reference: zero ?? values[0],
  });
}

interface WatchPanelHoverContentProps {
  readonly display: DisplayName;
  readonly venue: string;
  readonly quote: WatchlistQuote | undefined;
  readonly target: QuoteChartTarget;
  readonly locale: string;
  readonly colorScheme: 'cn' | 'intl';
  readonly active: boolean;
  readonly t: Translate;
}

/**
 * hover 卡的正文：标的 header + 一张只读 K 线。
 *
 * 这里没有按钮/切换，复杂操作留给点击行进入的标的详情页。
 */
export function WatchPanelHoverContent(props: WatchPanelHoverContentProps): ReactElement {
  const { active, colorScheme, display, locale, quote, t, target, venue } = props;
  const dir = directionOf(quote);
  const chartLocale = locale === 'zh' ? 'zh' : 'en';
  const facts = [
    { key: 'high', label: t('panel.watch.high'), value: formatPrice(quote?.high, locale) },
    { key: 'low', label: t('panel.watch.low'), value: formatPrice(quote?.low, locale) },
    { key: 'open', label: t('panel.watch.openPrice'), value: formatPrice(quote?.open, locale) },
  ] as const;
  return (
    <QuoteHoverCard
      display={display}
      venue={venue}
      price={formatPrice(quote?.price, locale)}
      pct={formatSigned(quote?.pct, locale, '%')}
      direction={dir}
      colorScheme={colorScheme}
      facts={facts}
      testId="watchlist-panel-hover"
      priceTestId="watchlist-panel-hover-price"
    >
      <QuoteHoverChart
          target={target}
          locale={chartLocale}
          colorScheme={colorScheme}
          active={active}
          {...(quote?.prevClose === undefined ? {} : { previousClose: quote.prevClose })}
          {...(quote?.open === undefined ? {} : { openPrice: quote.open })}
          {...(quote?.price === undefined ? {} : { currentPrice: quote.price })}
          {...(quote?.spark === undefined ? {} : { spark: quote.spark })}
          {...(quote?.sparkInterval === undefined ? {} : { sparkInterval: quote.sparkInterval })}
          {...(quote?.sparkAverage === undefined ? {} : { sparkAverage: quote.sparkAverage })}
          {...(quote?.sparkVolume === undefined ? {} : { sparkVolume: quote.sparkVolume })}
          {...(quote?.sparkTimes === undefined ? {} : { sparkTimes: quote.sparkTimes })}
          {...(quote?.sparkAxis === undefined ? {} : { sparkAxis: quote.sparkAxis })}
          trend={dir}
          labels={{
            loading: t('panel.watch.chart.loading'),
            empty: t('panel.watch.chart.empty'),
            error: t('panel.watch.chart.error'),
            average: t('panel.watch.chart.average'),
            prevClose: t('panel.watch.chart.prevClose'),
            open: t('panel.watch.chart.open'),
            lunch: t('panel.watch.chart.lunch'),
            intraday: t('panel.watch.chart.intraday'),
            window: t('panel.watch.chart.window'),
          }}
        />
    </QuoteHoverCard>
  );
}

interface WatchPanelRowProps {
  readonly item: WatchlistItem;
  readonly quote: WatchlistQuote | undefined;
  readonly display: DisplayName;
  readonly target: QuoteChartTarget;
  readonly locale: string;
  readonly colorScheme: 'cn' | 'intl';
  readonly palette: SparkPalette;
  readonly panelVisible: boolean;
  readonly t: Translate;
  readonly openInstrument: (target: WatchlistChartTarget) => void;
}

function WatchPanelRow(props: WatchPanelRowProps): ReactElement {
  const {
    colorScheme, display, item, locale, openInstrument, palette, panelVisible, quote, t, target,
  } = props;
  const preloadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dir = directionOf(quote);
  const spark = sparkImageOf(quote, palette);

  useEffect(() => () => {
    if (preloadTimer.current !== undefined) clearTimeout(preloadTimer.current);
  }, []);
  useEffect(() => {
    if (panelVisible || preloadTimer.current === undefined) return;
    clearTimeout(preloadTimer.current);
    preloadTimer.current = undefined;
  }, [panelVisible]);

  const cancelPreload = (): void => {
    if (preloadTimer.current === undefined) return;
    clearTimeout(preloadTimer.current);
    preloadTimer.current = undefined;
  };
  const schedulePreload = (event: ReactPointerEvent<HTMLDivElement>): void => {
    // 分时直接吃行情 spark（与迷你走势同一份数据），不要再预取一条历史。
    if (quote?.sparkAxis !== undefined) return;
    if (!panelVisible || event.pointerType === 'touch' || preloadTimer.current !== undefined) return;
    preloadTimer.current = setTimeout(() => {
      preloadTimer.current = undefined;
      void preloadQuoteHoverChart(target, locale === 'zh' ? 'zh' : 'en');
    }, 120);
  };

  return (
    <PanelHoverCard
      grouped
      side="start"
      gap={16}
      surface="theme"
      openDelayMs={300}
      disabled={!panelVisible}
      content={(
        <WatchPanelHoverContent
          display={display}
          venue={item.venue}
          quote={quote}
          target={target}
          locale={locale}
          colorScheme={colorScheme}
          active={panelVisible}
          t={t}
        />
      )}
      anchor={(
        <div
          className="dsh-invest-watchlist-panel-row"
          data-testid="watchlist-panel-row"
          data-session-panel-row=""
          data-instrument-key={instrumentRefKey(item)}
          onPointerEnter={schedulePreload}
          onPointerLeave={cancelPreload}
        >
          <button
            type="button"
            data-row-part="body"
            aria-label={t('panel.watch.openInstrument', { name: display.name })}
            onClick={() => { openInstrument(target); }}
          >
            <span data-row-part="icon" aria-hidden="true">
              <span className="dsh-invest-watchlist-panel-dot" data-dir={dir} />
            </span>
            <span data-row-part="content">{display.name}</span>
            <span
              className="dsh-invest-watchlist-panel-spark"
              data-testid="watchlist-panel-spark"
              data-spark={spark === undefined ? 'none' : 'ready'}
              aria-hidden="true"
              style={spark === undefined ? undefined : { backgroundImage: spark }}
            />
          </button>
          <span data-row-part="trailing" className="dsh-invest-watchlist-panel-quote">
            <span className="dsh-invest-watchlist-panel-pct" data-dir={dir} data-testid="watchlist-panel-pct">
              {formatSigned(quote?.pct, locale, '%')}
            </span>
            <span className="dsh-invest-watchlist-panel-price">
              {formatPrice(quote?.price, locale)}
            </span>
          </span>
        </div>
      )}
    />
  );
}

function LoadingRows({ label }: { readonly label: string }): ReactElement {
  return (
    <>
      <span role="status" className="dsh-invest-watchlist-panel-sr">{label}</span>
      <div aria-hidden="true">
        {[0, 1, 2].map((index) => (
          <div key={index} className="dsh-invest-watchlist-panel-skeleton-row">
            <span className="dsh-invest-watchlist-panel-skeleton-icon" />
            <span className="dsh-invest-watchlist-panel-skeleton-line" />
            <span className="dsh-invest-watchlist-panel-skeleton-spark" />
            <span className="dsh-invest-watchlist-panel-skeleton-quote">
              <span />
              <span />
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

function RetryNotice({ t, onRetry }: { readonly t: Translate; readonly onRetry: () => void }): ReactElement {
  return (
    <div className="dsh-invest-watchlist-panel-notice" role="status">
      <span>{t('panel.watch.error')}</span>
      <button type="button" className="dsh-invest-watchlist-panel-retry" onClick={onRetry}>
        {t('panel.watch.retry')}
      </button>
    </div>
  );
}

function WatchPanelFooter({
  t,
  expanded,
  showToggle,
  onToggle,
  onOpen,
}: {
  readonly t: Translate;
  readonly expanded: boolean;
  readonly showToggle: boolean;
  readonly onToggle: () => void;
  readonly onOpen: () => void;
}): ReactElement {
  return (
    <div className="dsh-invest-watchlist-panel-footer" data-testid="watchlist-panel-footer">
      {showToggle ? (
        <div data-testid="watchlist-panel-toggle" data-session-panel-row="">
          <button type="button" className="dsh-invest-watchlist-panel-footer-toggle" data-row-part="body" aria-expanded={expanded} onClick={onToggle}>
            <span data-row-part="icon" aria-hidden="true">
              {expanded
                ? <ChevronUp size={12} strokeWidth={1.8} />
                : <ChevronDown size={12} strokeWidth={1.8} />}
            </span>
            <span data-row-part="content">{t(expanded ? 'panel.watch.collapse' : 'panel.watch.expand')}</span>
          </button>
        </div>
      ) : null}
      <div data-testid="watchlist-panel-open" data-session-panel-row="">
        <button type="button" className="dsh-invest-watchlist-panel-open" aria-label={t('panel.watch.open')} onClick={onOpen}>
          <span>{t('panel.watch.open')}</span>
          <ChevronRight size={12} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/**
 * 「自选」区。工作台服务缺席、会话未就绪或工作区自选为空时返回 null（宿主会连标题一起隐藏）。
 * @param props - 会话面、工作台服务持有者与工作台落点。
 * @returns 区内容。
 */
export function WatchlistPanelSection(props: WatchPanelSectionProps): ReactElement | null {
  const face = useSyncExternalStore(props.localeSource.subscribe, props.localeSource.getSnapshot, props.localeSource.getSnapshot);
  const locale = useActiveLocale(face);
  const t = useMemo(() => boundTranslate(face), [face, locale]);
  const invest = useSyncExternalStore(
    props.investSource.subscribe,
    props.investSource.getSnapshot,
    props.investSource.getSnapshot,
  );
  const prefs = useWatchlistSettings(props.settings);
  const sessionId = sessionIdOf(props);
  const workspace = useSessionWorkspace(props.useSessions, sessionId);
  const sessionKey = sessionId ?? '';
  const workspaceKey = workspace ?? '';
  const api = useMemo(() => createWatchlistApi({
    fetcher: browserFetch,
    sessionId: () => sessionId,
    workspace: () => workspace,
  }), [sessionId, workspace]);
  const quotesStream = useMemo(() => quotesStreamOf(invest?.quotes, invest?.features), [invest]);
  const changesStream = useMemo(() => (invest === undefined ? undefined : createWatchlistChanges({
    ...(invest.watchlistDocument === undefined ? {} : { document: invest.watchlistDocument }),
    scope: 'workspace',
    ...(workspace === undefined ? {} : { workspace }),
    delta: invest.features.includes('tableDelta'),
  })), [invest, workspace]);
  const cacheKey = workspaceKey !== ''
    ? `workspace:${workspaceKey}`
    : sessionKey !== '' ? `session:${sessionKey}` : 'workspace';
  const store = useMemo<WatchlistStore | undefined>(() => {
    if (invest === undefined || sessionId === undefined) return undefined;
    return createWatchlistStore({
      api,
      refreshSec: prefs.refreshSec,
      scope: 'workspace',
      cacheKey,
      ...(quotesStream === undefined ? {} : { quotesStream }),
      ...(changesStream === undefined ? {} : { changesStream }),
    });
  }, [invest, sessionId, api, prefs.refreshSec, cacheKey, quotesStream, changesStream]);
  const subscribeStore = useMemo(
    () => (listener: () => void) => (store === undefined ? () => undefined : store.subscribe(listener)),
    [store],
  );
  const getStoreSnapshot = useMemo(
    () => () => store?.getSnapshot() ?? EMPTY_SNAPSHOT,
    [store],
  );
  const snapshot = useSyncExternalStore(subscribeStore, getStoreSnapshot, getStoreSnapshot);
  const rootRef = useRef<HTMLDivElement>(null);
  const [panelVisible, setPanelVisible] = useState(true);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (store === undefined) return undefined;
    const visibility = observePanelVisibility(() => rootRef.current);
    const off = visibility.subscribe((visible) => {
      setPanelVisible(visible);
      store.setVisible(visible);
    });
    return () => {
      off();
      visibility.dispose();
      store.dispose();
    };
  }, [store]);
  const document = snapshot.document;
  const orderedItems = useMemo(
    () => (document === undefined ? EMPTY_ITEMS : watchlistPanelItemsOf(document, Number.MAX_SAFE_INTEGER)),
    [document],
  );
  useEffect(() => {
    if (sessionId === undefined) return;
    setPanelCount(sessionId, document === undefined ? undefined : orderedItems.length);
  }, [sessionId, document, orderedItems.length]);
  useEffect(() => () => {
    if (sessionId !== undefined) setPanelCount(sessionId, undefined);
  }, [sessionId]);
  const pageCount = Math.max(1, Math.ceil(orderedItems.length / PANEL_ITEM_LIMIT));
  const [page, setPage] = useState(0);
  const safePage = page % pageCount;
  /*
   * 超过一页时整页轮换；最后一页用环形窗口补足到 5 行，避免面板高度每 20 秒
   * 跳一次。轮换只换可见页，行情订阅跟着新页走，不把整本自选都挂上去。
   */
  const items = useMemo(() => {
    if (expanded) {
      const pctOf = (item: WatchlistItem): number => {
        const quote = snapshot.quotes.get(instrumentRefKey(item));
        return quote?.pct ?? Number.NEGATIVE_INFINITY;
      };
      return [...orderedItems].sort((left, right) => pctOf(right) - pctOf(left));
    }
    if (orderedItems.length <= PANEL_ITEM_LIMIT) return orderedItems;
    const start = (safePage * PANEL_ITEM_LIMIT) % orderedItems.length;
    return Array.from(
      { length: PANEL_ITEM_LIMIT },
      (_, index) => orderedItems[(start + index) % orderedItems.length]!,
    );
  }, [expanded, orderedItems, safePage, snapshot.quotes]);
  useEffect(() => {
    if (!panelVisible || expanded || pageCount <= 1) return undefined;
    const timer = setInterval(() => {
      setPage((value) => (value + 1) % pageCount);
    }, PANEL_ROTATION_MS);
    return () => clearInterval(timer);
  }, [pageCount, panelVisible, expanded]);
  useEffect(() => {
    if (store === undefined) return;
    store.setQuotesVisible(items.map((item) => ({
      venue: item.venue,
      ticker: item.ticker,
      ...(item.market === undefined ? {} : { market: item.market }),
    })));
  }, [store, items]);
  useEffect(() => {
    if (store === undefined) return;
    /*
     * spark 与开高低是行情面里的慢字段：订阅负责价格，store 按可见字段补一次
     * HTTP 快照并在推送帧里保留它。这里没有本地的定时器。
     */
    store.setQuotesFields(['price', 'prev-close', 'pct', 'chg', 'open', 'high', 'low', 'spark']);
  }, [store]);
  const retry = useCallback(() => { void store?.refresh(); }, [store]);
  const openWatchlist = useCallback(() => {
    props.openWatchlist();
    props.dismissOverlay?.();
  }, [props.dismissOverlay, props.openWatchlist]);
  const openInstrument = useCallback((target: WatchlistChartTarget) => {
    props.openInstrument(target);
    props.dismissOverlay?.();
  }, [props.dismissOverlay, props.openInstrument]);
  if (invest === undefined || sessionId === undefined) return null;
  if (document !== undefined && orderedItems.length === 0) return null;
  const state = snapshot.status;
  const hasDocument = document !== undefined;
  const palette = prefs.colorScheme === 'intl' ? INTL_SPARK_PALETTE : DEFAULT_SPARK_PALETTE;
  return (
    <div
      ref={rootRef}
      className={`dsh-invest-watchlist-panel${prefs.colorScheme === 'intl' ? ' is-intl' : ''}`}
      data-testid="watchlist-panel"
    >
      {state === 'loading' && !hasDocument
        ? <LoadingRows label={t('panel.watch.loading')} />
        : null}
      {state === 'unavailable' && !hasDocument
        ? <RetryNotice t={t} onRetry={retry} />
        : null}
      {hasDocument
        ? (
          <HoverCardGroup className="dsh-invest-watchlist-panel-rows">
            {items.map((item) => {
              const quote = snapshot.quotes.get(instrumentRefKey(item));
              const display = displayNameOf(item, quote);
              const target: QuoteChartTarget = {
                venue: item.venue,
                ticker: item.ticker,
                ...(item.market === undefined ? {} : { market: item.market }),
                ...(display.name === display.code ? {} : { name: display.name }),
                ...(item.family === undefined ? {} : { family: item.family }),
              };
              return (
                <WatchPanelRow
                  key={item.id}
                  item={item}
                  quote={quote}
                  display={display}
                  target={target}
                  locale={locale}
                  colorScheme={prefs.colorScheme}
                  palette={palette}
                  panelVisible={panelVisible}
                  t={t}
                  openInstrument={openInstrument}
                />
              );
            })}
          </HoverCardGroup>
        )
        : null}
      {hasDocument && snapshot.error !== undefined
        ? <RetryNotice t={t} onRetry={retry} />
        : null}
      {state !== 'loading' || hasDocument
        ? (
          <WatchPanelFooter
            t={t}
            expanded={expanded}
            showToggle={hasDocument && orderedItems.length >= PANEL_ITEM_LIMIT}
            onToggle={() => { setExpanded((value) => !value); }}
            onOpen={openWatchlist}
          />
        )
        : null}
    </div>
  );
}
