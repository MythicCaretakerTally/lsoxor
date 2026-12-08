// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ActionCall, ExecutorSessionView, ExecutorView, InstrumentRef } from 'dsh-invest-executor-api';
import { ChevronUp, Clock, TrendingUp } from 'lucide-react';
import { createConversationController, createJournalSupervisor, createJournalWindow, createSessionUiState, executorLabel, linkedAgentSessionIds, reduceSessionUi, type ApprovalDecisionError, type OrderChartSubject, type SessionUiAction, type SessionUiState, type TradeAccountStat } from 'dsh-invest-executor-session-ui';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import type { EquityPoint } from '../shared/trading/index.ts';
import { currentInvestService } from './invest/current.ts';
import { orderChartRef } from './chart/order-chart-model.ts';
import { ExecutorOrderChart } from './components/executor-order-chart.tsx';
import { ExecutorSessionEquityChart } from './components/session-equity-chart.tsx';
import { ExecutorSessionSurface } from './executor-session.tsx';
import type { ExecutorEquityPointView } from './executor-session-api.ts';
import { controlExecutorSession, decideExecutorSessionApproval, equitySeriesOf, equityStartOf, linkExecutorSession, previewExecutorOrder, readExecutorOrderForm, readExecutorSessionEquity, readExecutorSessionHistory, readExecutorSessionView, setExecutorSessionApprovalPolicy, submitExecutorSessionAction, subscribeExecutorEquity, subscribeExecutorJournal, subscribeExecutorSessionView } from './executor-session-api.ts';
import { Button, IconGaugeOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives';
import { ExecutorSessionErrorDialog } from './components/executor-session-error-dialog.tsx';
import { createBookFeed, createMarketFactsFeed } from './executor-depth.ts';
import { ticketInstrumentsOf, type CatalogInstrumentRow, type TicketInstrument, type TicketInstrumentRef } from './executor-instruments.ts';
import { readTicketInstrument, rememberTicketInstrument } from './executor-ticket-prefs.ts';
import { sharedMarketStream } from './chart/market-stream.ts';
import { fallbackTranslate, type Translate } from './i18n.ts';
import { isLiveExecutorSession } from '../shared/session.ts';
import { getRequestWorkspace, getSessionId, subscribeSessionId, subscribeWorkspace, withSessionHeader } from './session.ts';
import { readChatDisplayPrefs, writeChatDisplayPrefs } from './chat-prefs.ts';
import { readEquityCache, writeEquityCache } from './equity-cache.ts';
import { agentSessionInfos, subscribeAgentSessions } from './session-directory.ts';

/* 轮/步复用宿主的 gauge 图标;时钟和趋势用 lucide(第三方),1.75 描边在 13px 下更轻。 */
function FootClock({ size }: { readonly size?: number }): ReactElement { return <Clock size={size} strokeWidth={1.75} />; }
function FootTrend({ size }: { readonly size?: number }): ReactElement { return <TrendingUp size={size} strokeWidth={1.75} />; }
const FOOT_ICONS = { gauge: IconGaugeOutlineRegular, clock: FootClock, trend: FootTrend };
function FoldChevron({ size }: { readonly size?: number }): ReactElement { return <ChevronUp size={size} strokeWidth={1.75} />; }
import { getOpenSession, subscribeNavigation } from './navigation.ts';
import { getShell } from './shell.ts';
import type { ExecutorInfo } from './trading-api.ts';
import { openPluginList, startCreatorSession } from './navigation.ts';
import { openSymbolPicker } from './symbol-picker.ts';
import { downloadCsv, positionCsv, transactionCsv } from './session-exports.ts';

/**
 * 票据标的清单的键：请求身份（agent session + 工作区）+ 插件 + 市场。
 *
 * 宿主解析工作区时 session 优先、workspace 头兜底：会话刚切过来时工作区头可能
 * 还停在上一个值，那一帧的目录要算在自己的身份上，不能复用别的工作区的结果。
 * 同一插件不同市场（现货 / U 本位 / 币本位）的目录也不一样，一并进键。
 */
function instrumentsKeyOf(sessionId: string | undefined, workspace: string | undefined, pluginId: string, marketType: string | undefined): string {
  return [sessionId ?? '', workspace ?? '', pluginId, marketType ?? ''].join('\u0000');
}

export interface ExecutorSessionPageProps {
  readonly executorSessionId: string;
  /** 页面栈里的返回键；局部视图（底页/面板）不传。 */
  onBack?(): void;
  /** 渲染失败时回首页（清页面栈 + 切导航首页）；局部视图不传。 */
  onHome?(): void;
  /** 标的搜索弹窗的文案；缺省用字典回退（英文）。 */
  readonly t?: Translate;
  /** 页面栈会传入的语言；盘口走 Hub，宿主深度读固定中文，这里只保留调用面。 */
  readonly locale?: 'zh' | 'en';
}

/**
 * 首次读取会话的骨架。页面栈的背景是宿主 elevated surface，旧实现只画一行
 * 继承色的文字，深色主题下会变成白底白字。骨架沿用会话自己的布局与主题令牌，
 * 让「正在加载」看起来是页面正在成形，而不是空白。
 */
function ExecutorSessionLoading({ t, onBack }: { readonly t: Translate; readonly onBack?: (() => void) | undefined }): ReactElement {
  const label = t('executor.page.loading');
  return (
    <div className="dsh-invest-executor-session-loading" data-executor-session-loading aria-busy="true">
      <header className="dsh-invest-executor-session-loading-header">
        <div className="dsh-invest-executor-session-loading-title-row">
          {onBack === undefined ? null : (
            <button className="dsh-invest-executor-session-loading-back" type="button" data-loading-back onClick={onBack} aria-label={t('back')} title={t('back')}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M19 12H5M11 18l-6-6 6-6" />
              </svg>
            </button>
          )}
          <span className="dsh-invest-executor-session-loading-title" aria-hidden="true" />
          <span className="dsh-invest-executor-session-loading-pill is-short" aria-hidden="true" />
          <span className="dsh-invest-executor-session-loading-pill" aria-hidden="true" />
        </div>
        <div className="dsh-invest-executor-session-loading-tabs" aria-hidden="true">
          <span className="dsh-invest-executor-session-loading-tab is-active" />
          <span className="dsh-invest-executor-session-loading-tab is-wide" />
          <span className="dsh-invest-executor-session-loading-tab" />
          <span className="dsh-invest-executor-session-loading-tab is-narrow" />
        </div>
      </header>
      <div className="dsh-invest-executor-session-loading-body">
        <div className="dsh-invest-executor-session-loading-status" role="status" aria-live="polite">
          <span className="dsh-invest-executor-session-loading-dot" aria-hidden="true" />
          <span>{label}</span>
        </div>
        <div className="dsh-invest-executor-session-loading-flow" aria-hidden="true">
          <span className="dsh-invest-executor-session-loading-bubble is-start is-tall" />
          <span className="dsh-invest-executor-session-loading-bubble is-end" />
          <span className="dsh-invest-executor-session-loading-bubble is-start is-wide" />
        </div>
      </div>
      <div className="dsh-invest-executor-session-loading-dock" aria-hidden="true">
        <span className="dsh-invest-executor-session-loading-dock-chip is-active" />
        <span className="dsh-invest-executor-session-loading-dock-chip" />
        <span className="dsh-invest-executor-session-loading-dock-chip is-short" />
        <span className="dsh-invest-executor-session-loading-dock-tail" />
      </div>
    </div>
  );
}

/**
 * 这条 `display` 通知要不要让执行会话页重读。
 *
 * 后台 agent 通过 `invest_action` 连上/停掉/改这条会话时，宿主只推一条 `display`
 * （见 broker 的 `notifyDisplay`）。不接住它，标题末尾的连接状态与状态标签就会停在
 * 动作之前 —— 而「连接成功」正是用户此刻在等的那个变化。别的动作（图表、自选）
 * 由各自的页面订阅同一个事件，不该在这里多读一次。
 * @param action - 刚执行完的宿主动作名。
 * @returns 是否属于执行会话。
 */
export function refreshesExecutorSession(action: string): boolean {
  // `session.*` 是旧名字，但它对 JSONL 会话同样会真的改状态（session.stop / start）。
  return action.startsWith('executor.') || action.startsWith('session.');
}

/** `executor-session-api` 的 `call` 在非 2xx 时抛的就是这个形状；`:` 后是宿主给的细节。 */
const HTTP_FAILURE = /^executor-session-http-(\d{3})(?::|$)/;

/**
 * 把某次**写动作**的失败折成用户能读的一句话。
 *
 * 接口抛的是 `executor-session-http-<status>` 这种诊断标识，原样塞进弹窗等于让
 * 用户读代码。网络层的原文（断网、超时）留着 —— 它本来就是人话。
 * @param reason - 抛出的值。
 * @param t - 翻译函数。
 * @returns 一句可直接显示的说明。
 */
function actionFailureText(reason: unknown, t: Translate): string {
  const raw = reason instanceof Error ? reason.message : String(reason);
  const status = HTTP_FAILURE.exec(raw)?.[1];
  if (status === undefined) return raw;
  return t('executor.page.httpFailed', { status });
}

/** 读整条会话失败的两种结局；`missing` 的失败重试不会变好。 */
interface ReadFailure {
  readonly text: string;
  /** 404：这条会话已经被删掉/从未落盘 —— 只能离开这一页。 */
  readonly missing: boolean;
}

/**
 * 把首次读取的失败折成文案，并说明它是不是「会话不在了」。
 *
 * 分开这一位是因为两种失败的动作不同：一般失败可以原地重试，而 404 重试永远
 * 不会成功，页面必须给一条退出的路，否则整页覆盖住工作台，用户连导航都点不到。
 * @param reason - 抛出的值。
 * @param t - 翻译函数。
 * @returns 文案与是否属于会话缺失。
 */
function readFailureOf(reason: unknown, t: Translate): ReadFailure {
  const raw = reason instanceof Error ? reason.message : String(reason);
  const status = HTTP_FAILURE.exec(raw)?.[1];
  if (status === undefined) return { text: raw, missing: false };
  if (status === '404') return { text: t('executor.page.readFailedMissing'), missing: true };
  return { text: t('executor.page.httpFailed', { status }), missing: false };
}

/**
 * 从视图算账户事实（权益、盈亏、持仓市值、现金、起始权益）。
 *
 * 直接读取按结算币投影的账户切片。未读到的账户保留未知，不能把面值当成权益。
 * - 有起始资金（paper）：`权益 - 起始资金`，包含已实现盈亏与手续费；
 * - 没有起始资金（live/testnet）：持仓的未实现盈亏之和。拿 `权益 - 0` 会得到
 *   「总资产」，把本金报成盈利。
 *
 * @param view - 当前会话视图；首帧之前是 undefined。
 * @param dayPnl - 账户 id → 今日权益变化；由权益序列算，缺失时不给当日数字。
 * @returns 账户 id → 统计。
 */
export function accountStatsOf(
  view: ExecutorSessionView | undefined,
  dayPnl?: ReadonlyMap<string, number>,
): Readonly<Record<string, TradeAccountStat>> {
  if (view === undefined) return {};
  const stats: Record<string, TradeAccountStat> = {};
  for (const account of view.accounts) {
    const slice = view.portfolio.byAccount.find((row) => row.accountId === account.accountId);
    const starting = account.initialCash;
    if (slice === undefined || slice.equity === null || slice.equity === '' || slice.exposure === ''
      || (starting === undefined && slice.unrealizedPnl === '')) continue;
    const equity = Number(slice.equity);
    const positionsValue = Number(slice.exposure);
    const pnl = starting === undefined ? Number(slice.unrealizedPnl) : equity - starting;
    if (![equity, positionsValue, pnl].every(Number.isFinite)) continue;
    const cash = account.cash === undefined ? Number.NaN : Number(account.cash);
    const available = account.availableCash === undefined ? Number.NaN : Number(account.availableCash);
    const buyingPower = account.buyingPower === undefined ? Number.NaN : Number(account.buyingPower);
    const frozen = account.frozenCash === undefined ? Number.NaN : Number(account.frozenCash);
    const realized = account.realizedPnl === undefined ? Number.NaN : Number(account.realizedPnl);
    const margin = account.margin === undefined ? Number.NaN : Number(account.margin);
    const maintenance = account.maintenanceMargin === undefined ? Number.NaN : Number(account.maintenanceMargin);
    const riskRatio = account.riskRatio === undefined ? Number.NaN : Number(account.riskRatio);
    const snapshotDay = account.dayPnl === undefined ? Number.NaN : Number(account.dayPnl);
    const today = dayPnl?.get(account.accountId) ?? (Number.isFinite(snapshotDay) ? snapshotDay : undefined);
    stats[account.accountId] = {
      equity,
      positionsValue,
      pnl,
      ...(Number.isFinite(cash) ? { cash } : {}),
      ...(Number.isFinite(available) ? { availableCash: available } : {}),
      ...(Number.isFinite(buyingPower) ? { buyingPower } : {}),
      ...(Number.isFinite(frozen) ? { frozenCash: frozen } : {}),
      ...(Number.isFinite(realized) ? { realizedPnl: realized } : {}),
      ...(Number.isFinite(margin) ? { margin } : {}),
      ...(Number.isFinite(maintenance) ? { maintenanceMargin: maintenance } : {}),
      ...(Number.isFinite(riskRatio) ? { riskRatio } : {}),
      ...(today === undefined ? {} : { dayPnl: today }),
      ...(starting === undefined ? {} : { startingEquity: starting }),
    };
  }
  return stats;
}

/**
 * 今日权益变化：本地零点之后，每个账户第一条与最后一条权益点之差。
 *
 * 用权益序列而不是账户快照，是因为快照只有「现在」，没有「今天开盘」。不足两条
 * 当天采样时返回空（未知），不拿 0 冒充「今天没赚没亏」。
 * @param points - 宿主推来的权益点。
 * @param now - 当前时刻（测试可注入）。
 * @returns 账户 id → 今日变化。
 */
export function dayPnlByAccount(
  points: readonly ExecutorEquityPointView[],
  now: number = Date.now(),
): ReadonlyMap<string, number> {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const from = start.getTime();
  const first = new Map<string, number>();
  const last = new Map<string, number>();
  for (const point of points) {
    if (point.accountId === undefined || !Number.isFinite(point.at) || !Number.isFinite(point.equity)) continue;
    if (point.at < from || point.at > now) continue;
    if (!first.has(point.accountId)) first.set(point.accountId, point.equity);
    last.set(point.accountId, point.equity);
  }
  const changes = new Map<string, number>();
  for (const [accountId, firstEquity] of first) {
    const lastEquity = last.get(accountId);
    if (lastEquity === undefined) continue;
    changes.set(accountId, lastEquity - firstEquity);
  }
  return changes;
}

/** 点分页的大小；首屏的窗口由宿主决定（`exec-equity` 的 recent window）。 */
const EQUITY_PAGE_LIMIT = 600;

/**
 * 合并两段权益点：同一时刻只留一条，新的一段优先。
 * @param older - 已加载的更早分页。
 * @param recent - 实时窗口/当前账户汇总。
 * @returns 升序的点。
 */
function mergeEquity(older: readonly EquityPoint[], recent: readonly EquityPoint[]): readonly EquityPoint[] {
  const byAt = new Map<number, EquityPoint>();
  for (const point of older) byAt.set(point.at, point);
  for (const point of recent) byAt.set(point.at, point);
  return [...byAt.values()].sort((left, right) => left.at - right.at);
}

/** A 股 ETF 的深度/报价：上交所/深交所/Infoway 没有盘口通道时借腾讯同代码的行情面。 */
function ashareMarketSourceOf(query: { readonly venue: string; readonly ticker: string; readonly market: string }): { venue: string; ticker: string } {
  if (query.venue === 'sse' || query.venue === 'szse' || query.venue === 'infoway.cn'
    || (query.venue === 'eastmoney' && query.market !== 'etf')) {
    return { venue: 'tencent', ticker: query.ticker.replace(/\.(?:SH|SZ)$/i, '') };
  }
  return { venue: query.venue, ticker: query.ticker };
}

export function ExecutorSessionPage({ executorSessionId, onBack, onHome, t, locale }: ExecutorSessionPageProps): ReactElement {
  /* 下面这三条文案是页面外壳的；正文的 t 由 SessionShell 再收一次并下传。 */
  const translate = t ?? fallbackTranslate;
  const [view, setView] = useState<ExecutorSessionView | undefined>(undefined);
  const conversationController = useMemo(() => createConversationController(), [executorSessionId]);
  const conversationSnapshot = useSyncExternalStore(conversationController.subscribe, conversationController.snapshot, conversationController.snapshot);
  const journalWindow = useMemo(() => createJournalWindow({
    fetchPage: (request) => readExecutorSessionHistory(executorSessionId, request),
  }), [executorSessionId]);
  const journalSnapshot = useSyncExternalStore(journalWindow.subscribe, journalWindow.snapshot, journalWindow.snapshot);
  const chatHistory = useMemo(() => ({
    activity: journalSnapshot.entries,
    firstSeq: journalSnapshot.firstSeq,
    hasMore: journalSnapshot.hasMore,
    totalEvents: Math.max(view?.history?.totalEvents ?? 0, journalSnapshot.lastSeq),
    loadedEvents: journalSnapshot.entries.length,
    historyWasPartial: journalSnapshot.historyWasPartial,
    status: journalSnapshot.status,
    ...(journalSnapshot.error === undefined ? {} : { error: journalSnapshot.error }),
    loadOlder: () => journalWindow.loadOlder(),
    loadThrough: (targetSeq: number) => journalWindow.loadThrough(targetSeq),
    consumeOlder: () => true,
    retry: () => journalWindow.retry(),
  }), [journalSnapshot, journalWindow, view?.history?.totalEvents]);
  const [ui, setUi] = useState<SessionUiState | undefined>(undefined);
  /* 显示偏好是全局的，不跟 session 走；读不到就按默认值开局。 */
  const chatPrefs = useMemo(() => readChatDisplayPrefs(), []);
  const chatPrefsRef = useRef(chatPrefs.prefs);
  /*
   * 两类失败分开存：`readFailure` 让整页进入「读不到」的兜底态（会话不存在时还带
   * 一个退出口）；`actionError` 只在弹窗里说一句，页面与会话原样留在屏幕上。
   */
  const [readFailure, setReadFailure] = useState<ReadFailure | undefined>(undefined);
  /** 用户关掉读失败弹窗后，页内兜底还留着；下一次读取再失败时重新弹。 */
  const [readErrorDismissed, setReadErrorDismissed] = useState(false);
  const [actionError, setActionError] = useState<string | undefined>(undefined);
  const [approvalError, setApprovalError] = useState<ApprovalDecisionError | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [joining, setJoining] = useState(false);
  /*
   * 标题末尾的「已连接」要能列出**每一条**连着这条执行会话的 agent session。
   * 目录在宿主 `sessions` 里（标题/运行状态/最近活动），只读快照，不发请求。
   */
  const linkedAgentIds = linkedAgentSessionIds(view?.link);
  const agentSessions = useSyncExternalStore(
    subscribeAgentSessions,
    () => agentSessionInfos(linkedAgentIds),
    () => agentSessionInfos(linkedAgentIds),
  );
  const currentSessionId = useSyncExternalStore(subscribeSessionId, getSessionId, getSessionId);
  const workspace = useSyncExternalStore(subscribeWorkspace, getRequestWorkspace, getRequestWorkspace);
  /** 宿主的「切会话」能力可能晚到/缺席；缺席时徽标只报状态，不做一次空点击。 */
  const openSession = useSyncExternalStore(subscribeNavigation, getOpenSession, getOpenSession);
  const [equityAll, setEquityAll] = useState<readonly ExecutorEquityPointView[]>([]);
  const [equityLoading, setEquityLoading] = useState(true);
  const [equityError, setEquityError] = useState<string | undefined>(undefined);
  const [equityAttempt, setEquityAttempt] = useState(0);
  /* 账户筛选：空 = 全部（客户端按账户汇总，宿主只推一份序列）。 */
  const [equityAccount, setEquityAccount] = useState<string | undefined>(undefined);
  /* 换账户/工作区时读对应的一条缓存；只是首屏加速，读不到就从实时窗口开始翻。 */
  const cachedOlder = useMemo(
    () => readEquityCache(workspace, executorSessionId, equityAccount),
    [workspace, executorSessionId, equityAccount],
  );
  /** 实时窗口之前还有更早的点；具体以已加载分页的 `hasOlder` 为准。 */
  const [equityLiveHasOlder, setEquityLiveHasOlder] = useState(false);
  /** 已翻出来的更早分页（按账户汇总后）。 */
  const [equityOlder, setEquityOlder] = useState<readonly EquityPoint[]>(() => cachedOlder?.points ?? []);
  const [equityOlderHasOlder, setEquityOlderHasOlder] = useState(() => cachedOlder?.hasOlder ?? false);
  const [equityOlderLoaded, setEquityOlderLoaded] = useState(() => cachedOlder !== undefined);
  const [equityLoadingOlder, setEquityLoadingOlder] = useState(false);
  const loadingOlderRef = useRef(false);
  const olderRef = useRef(equityOlder);
  olderRef.current = equityOlder;
  const olderHasOlderRef = useRef(equityOlderHasOlder);
  olderHasOlderRef.current = equityOlderHasOlder;
  /*
   * 多账户的首帧不是同时到的：现货先报 0，永续下一秒才报余额。只在所有账户都
   * 报过快照之后才画，否则曲线会从 0 跳到真实权益，区间变化也被算成「全部资金」。
   * 已加载的更早分页本来就跨过了那一刻，原样保留。
   */
  const equityStart = equityStartOf(equityAll, equityAccount);
  const equityPoints: readonly EquityPoint[] = useMemo(() => {
    const live = equitySeriesOf(equityAll, equityAccount);
    const complete = equityStart === undefined ? live : live.filter((point) => point.at >= equityStart);
    return mergeEquity(equityOlder, complete);
  }, [equityOlder, equityAll, equityAccount, equityStart]);
  const equityHasOlder = equityOlderLoaded ? equityOlderHasOlder : equityLiveHasOlder;
  /* 今日盈亏只能从权益序列算：账户快照只有「现在」，没有「今天开盘」。 */
  const dayPnl = useMemo(() => dayPnlByAccount(equityAll), [equityAll]);
  /* 账户事实由视图派生：与权益曲线同一条订阅，不再为每个账户多发一次 HTTP。 */
  const tradeStats = useMemo(() => accountStatsOf(view, dayPnl), [view, dayPnl]);
  const [instruments, setInstruments] = useState<Readonly<Record<string, readonly TicketInstrument[]>>>({});
  const [executorInfos, setExecutorInfos] = useState<Readonly<Record<string, ExecutorInfo>>>({});
  /* 首屏快照与推送共用同一条查询；盘口随页面挂载，不需要按 instrument 重建。 */
  const bookFeed = useMemo(() => createBookFeed(sharedMarketStream(), undefined, ashareMarketSourceOf), []);
  const factsFeed = useMemo(() => createMarketFactsFeed(sharedMarketStream(), { sourceOf: ashareMarketSourceOf }), []);

  useEffect(() => {
    if (view === undefined) return;
    conversationController.replace(journalSnapshot.entries, view.turns ?? [], {
      executorSessionId: view.executorSessionId,
      status: view.status,
      clock: view.clock,
      approvals: view.approvals,
      accounts: view.accounts,
      ...(journalSnapshot.baseline === undefined ? {} : { baseline: journalSnapshot.baseline }),
    });
  }, [conversationController, journalSnapshot.entries, view]);

  /*
   * 后台 agent 的动作（连接/停止/下单）是 display 类：宿主推一条 `display`，这里
   * 重读一次快照。SSE 也会带着新事件到，但那条流可能在断线重连里慢一拍 —— 用户点了
   * 「连接」之后标题末尾还写着「未连接」，是比多读一次严重得多的错。
   */
  useEffect(() => {
    const shell = getShell();
    if (shell === undefined) return undefined;
    return shell.onDisplayApplied((action) => {
      if (refreshesExecutorSession(action)) setNonce((value) => value + 1);
    });
  }, [executorSessionId]);

  useEffect(() => {
    let alive = true;
    setReadFailure(undefined);
    readExecutorSessionView(executorSessionId).then((next) => {
      if (!alive) return;
      journalWindow.open({ entries: next.activity, hasMore: next.history?.hasMore === true });
      setView(next);
      setUi((current) => current ?? createSessionUiState({
        executorIds: next.executors.map((entry) => entry.executorId),
        accountIds: next.accounts.map((entry) => entry.accountId),
        pendingApprovalIds: next.approvals.filter((entry) => entry.outcome === undefined).map((entry) => entry.actionId),
        chatMode: chatPrefs.prefs.mode,
        collapseTiming: chatPrefs.prefs.collapseTiming,
      }));
    }).catch((reason: unknown) => {
      if (!alive) return;
      setReadErrorDismissed(false);
      setReadFailure(readFailureOf(reason, translate));
    });
    return () => { alive = false; };
  }, [executorSessionId, nonce]);

  useEffect(() => {
    if (view === undefined || view.asOfSeq === 0) return undefined;
    const supervisor = createJournalSupervisor({
      startFrom: view.asOfSeq + 1,
      cursor: () => Math.max(view.asOfSeq + 1, journalWindow.snapshot().lastSeq + 1),
      connect: (fromSeq, sink) => subscribeExecutorJournal(
        executorSessionId,
        fromSeq,
        { onFrame: sink.frame, onError: sink.error },
        workspace,
      ),
      onFrame: (frame) => {
        if (frame.type === 'opened') journalWindow.open({ entries: frame.entries, hasMore: frame.hasMore, baseline: frame.chatBaseline });
        else journalWindow.append(frame.entry);
      },
    });
    supervisor.start();
    return () => { supervisor.stop(); };
  }, [executorSessionId, journalWindow, view === undefined, view?.asOfSeq === 0, workspace]);

  /*
   * 主视图的增量流：从首帧 asOfSeq 之后开始读。断流归订阅层（宿主重开上游、
   * 连接层原地重放），页面不另造轮询。空日志（asOfSeq=0）不连 —— 没有事件
   * 可推，首帧快照就够。
   */
  useEffect(() => {
    if (view === undefined || view.asOfSeq === 0) return undefined;
    let alive = true;
    const stop = subscribeExecutorSessionView(
      executorSessionId,
      view.asOfSeq + 1,
      {
        onView: (next) => {
          if (alive) setView(next);
        },
        onPatch: (patch) => {
          if (alive) {
            setView((current) => current === undefined ? current : ({ ...current, ...patch } as ExecutorSessionView));
          }
        },
      },
      workspace,
    );
    return () => {
      alive = false;
      stop();
    };
  }, [executorSessionId, view === undefined, view?.asOfSeq === 0, workspace]);

  /* 换账户/工作区时切到对应的缓存；没有缓存就清空，从实时窗口重新翻。 */
  useEffect(() => {
    setEquityOlder(cachedOlder?.points ?? []);
    setEquityOlderHasOlder(cachedOlder?.hasOlder ?? false);
    setEquityOlderLoaded(cachedOlder !== undefined);
  }, [cachedOlder]);

  /*
   * 缓存的更早页面和新的实时窗口之间可能隔了一段（上次离开后又产生了事件）。
   * 用 `before` 从实时窗口的最老点往回补，直到接上缓存；最多补 5 页，接不上
   * 就丢掉旧缓存，从补出来的那段重新开始。
   */
  const bridgeOlderEquity = useCallback((liveOldest: number): void => {
    const cachedNewest = olderRef.current.at(-1)?.at;
    if (cachedNewest === undefined || cachedNewest >= liveOldest - 1) return;
    if (loadingOlderRef.current) return;
    loadingOlderRef.current = true;
    setEquityLoadingOlder(true);
    void (async () => {
      let bridged: readonly EquityPoint[] = [];
      let cursor = liveOldest + 1;
      try {
        for (let index = 0; index < 5; index += 1) {
          const page = await readExecutorSessionEquity(executorSessionId, {
            before: cursor,
            limit: EQUITY_PAGE_LIMIT,
            ...(equityAccount === undefined ? {} : { account: equityAccount }),
          });
          if (page.points.length === 0) break;
          bridged = mergeEquity(bridged, page.points);
          const oldest = page.points[0]!.at;
          if (oldest <= cachedNewest || !page.hasOlder) break;
          cursor = oldest + 1;
        }
        if (bridged.length === 0) return;
        const connected = bridged[0]!.at <= cachedNewest;
        const next = connected ? mergeEquity(olderRef.current, bridged) : bridged;
        setEquityOlder(next);
        setEquityOlderLoaded(true);
        if (!connected) setEquityOlderHasOlder(true);
        writeEquityCache(
          workspace,
          executorSessionId,
          equityAccount,
          next,
          connected ? olderHasOlderRef.current : true,
        );
      } catch (reason: unknown) {
        setEquityError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        loadingOlderRef.current = false;
        setEquityLoadingOlder(false);
      }
    })();
  }, [executorSessionId, equityAccount, workspace]);
  const bridgeRef = useRef(bridgeOlderEquity);
  bridgeRef.current = bridgeOlderEquity;

  /* 权益曲线由宿主按会话日志合成，日志变化后推一帧窗口；页面不轮询。 */
  useEffect(() => {
    let alive = true;
    setEquityLoading(true);
    setEquityError(undefined);
    const stop = subscribeExecutorEquity(executorSessionId, {
      onPoints: (points, hasOlder) => {
        if (!alive) return;
        setEquityAll(points);
        setEquityLiveHasOlder(hasOlder);
        setEquityError(undefined);
        setEquityLoading(false);
        let oldest = Number.POSITIVE_INFINITY;
        for (const point of points) if (point.at < oldest) oldest = point.at;
        if (Number.isFinite(oldest)) bridgeRef.current(oldest);
      },
      onError: (error) => { if (alive) setEquityError(error.message); },
    }, workspace);
    return () => { alive = false; stop(); };
  }, [executorSessionId, equityAttempt, workspace]);

  /** 图表拖到最左缘时向宿主翻一页更早的权益点。 */
  const loadOlderEquity = useCallback((): void => {
    if (loadingOlderRef.current || !equityHasOlder) return;
    const before = equityPoints[0]?.at;
    if (before === undefined) return;
    loadingOlderRef.current = true;
    setEquityLoadingOlder(true);
    void readExecutorSessionEquity(executorSessionId, {
      // 游标带 +1：把当前最老点也收回这一页，实时窗口往前滑时边界不会留洞。
      before: before + 1,
      limit: EQUITY_PAGE_LIMIT,
      ...(equityAccount === undefined ? {} : { account: equityAccount }),
    }).then((page) => {
      const next = mergeEquity(equityOlder, page.points);
      setEquityOlder(next);
      setEquityOlderHasOlder(page.hasOlder);
      setEquityOlderLoaded(true);
      setEquityError(undefined);
      writeEquityCache(workspace, executorSessionId, equityAccount, next, page.hasOlder);
    }).catch((reason: unknown) => {
      setEquityError(reason instanceof Error ? reason.message : String(reason));
    }).finally(() => {
      loadingOlderRef.current = false;
      setEquityLoadingOlder(false);
    });
  }, [executorSessionId, equityAccount, equityHasOlder, equityPoints, equityOlder, workspace]);

  useEffect(() => {
    let alive = true;
    const trading = getShell()?.trading;
    if (trading === undefined) return () => { alive = false; };
    void trading.listExecutors().then((rows) => {
      if (!alive) return;
      setExecutorInfos(Object.fromEntries(rows.map((row) => [row.id, row])));
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [executorSessionId]);

  useEffect(() => {
    if (view === undefined) return;
    for (const executor of view.executors) {
      const account = view.accounts.find((entry) => entry.executorId === executor.executorId);
      const settle = account?.currency ?? executorInfos[executor.executorId]?.settleCurrency ?? undefined;
      const key = instrumentsKeyOf(currentSessionId, workspace, executor.pluginId, executor.marketType);
      if (instruments[key] !== undefined) continue;
      const restore = readTicketInstrument(currentSessionId, workspace, executorSessionId, executor.executorId);
      void (async () => {
        const headers = withSessionHeader();
        const search = async (market: string | undefined): Promise<readonly CatalogInstrumentRow[]> => {
          const params = new URLSearchParams({ venues: executor.pluginId, limit: '200' });
          if (market !== undefined) params.set('market', market);
          return fetch(`/dsh-invest/catalog/search?${params.toString()}`, { headers, signal: AbortSignal.timeout(10_000) })
            .then(async (response) => response.ok ? await response.json() as { rows?: readonly CatalogInstrumentRow[] } : { rows: [] })
            .catch(() => ({ rows: [] as readonly CatalogInstrumentRow[] }))
            .then((body) => body.rows ?? []);
        };
        /*
         * 目录是 venue 级的一份，混着现货与各合约市场；执行器只能交易自己市场的标的。
         * 收窄后为空说明这个市场的目录还没索引，退回不按市场收窄，别让票据没有选择。
         */
        let rows = await search(executor.marketType);
        if (rows.length === 0 && executor.marketType !== undefined) rows = await search(undefined);
        /*
         * `/data/:venue/symbols` 是**整份 venue 代码表**：没有市场轴，混着现货与
         * 各合约市场。只给没有市场身份的执行器（老会话）兜底 —— 合约票据拿到它
         * 会默选到本市场不存在的标的（实测选中了只有现货的 BTC/ARS），盘口按
         * `family=perp` 拼出一个上游没有的频道，首帧永远不来，而同一张票的报价
         * 还活着。宁可在目录冷启动时显示手输框，也不订阅一个假标的。
         */
        if (rows.length === 0 && executor.marketType === undefined) {
          rows = await fetch(`/dsh-invest/data/${encodeURIComponent(executor.pluginId)}/symbols`, { headers })
            .then(async (response) => response.ok ? await response.json() as { symbols?: readonly CatalogInstrumentRow[] } : { symbols: [] })
            .catch(() => ({ symbols: [] as readonly CatalogInstrumentRow[] }))
            .then((body) => body.symbols ?? []);
        }
        setInstruments((current) => current[key] !== undefined ? current : {
          ...current,
          [key]: ticketInstrumentsOf({
            venue: executor.pluginId,
            rows,
            ...(executor.marketType === undefined ? {} : { marketType: executor.marketType }),
            ...(settle === undefined ? {} : { settleCurrency: settle }),
            ...(account?.instruments === undefined ? {} : { preferred: account.instruments }),
            ...(restore === undefined ? {} : { restore }),
          }),
        });
      })();
    }
  }, [view, instruments, executorInfos, currentSessionId, workspace, executorSessionId]);

  if (readFailure !== undefined) {
    const retryRead = (): void => { setNonce((value) => value + 1); };
    /*
     * 会话不存在时重试永远读不回来，主按钮改成「返回」；其它读失败（断网、超时、
     * 5xx）仍然以重试为主。两条路都给：整页盖着工作台，关掉弹窗后也必须退得出去。
     */
    const canRetry = !readFailure.missing || (onBack === undefined && onHome === undefined);
    return (
      <div className="dsh-invest-executor-session-error" data-executor-session-error>
        {/* 弹窗之外留同义的入口：关掉弹窗也不会落到一块没有出路的空白上。 */}
        <div className="dsh-invest-executor-session-error-card">
          <h2 className="dsh-invest-executor-session-error-title">{translate('executor.page.readFailedTitle')}</h2>
          <p className="dsh-invest-executor-session-error-message" data-executor-session-read-error>{readFailure.text}</p>
          <div className="dsh-invest-executor-session-error-actions">
            {canRetry ? <Button variant="primary" onClick={retryRead}>{translate('retry')}</Button> : null}
            {onHome === undefined ? (onBack === undefined ? null : (
              <Button
                variant={canRetry ? 'ghost' : 'primary'}
                data-executor-session-error-back
                onClick={onBack}
              >
                {translate('back')}
              </Button>
            )) : (
              <Button
                variant={canRetry ? 'ghost' : 'primary'}
                data-executor-session-error-home
                onClick={onHome}
              >
                {translate('error.backHome')}
              </Button>
            )}
          </div>
        </div>
        {readErrorDismissed ? null : (
          <ExecutorSessionErrorDialog
            t={translate}
            title={translate('executor.page.readFailedTitle')}
            message={readFailure.text}
            onClose={() => { setReadErrorDismissed(true); }}
            {...(canRetry ? { onRetry: retryRead } : {})}
            {...(onHome === undefined ? (onBack === undefined ? {} : { onLeave: onBack }) : { onHome })}
          />
        )}
      </div>
    );
  }

  if (view === undefined || ui === undefined) {
    return <ExecutorSessionLoading t={translate} onBack={onBack} />;
  }

  const onUi = (action: SessionUiAction): void => {
    setUi((current) => current === undefined ? current : reduceSessionUi(current, action));
    if (action.type !== 'set-chat-mode' && action.type !== 'set-collapse-timing') return;
    const next = action.type === 'set-chat-mode'
      ? { ...chatPrefsRef.current, mode: action.mode }
      : { ...chatPrefsRef.current, collapseTiming: action.timing };
    chatPrefsRef.current = next;
    writeChatDisplayPrefs(next);
  };
  const onSubmitTicket = (call: ActionCall): void => {
    setBusy(true);
    void submitExecutorSessionAction(executorSessionId, call)
      .then(() => setNonce((value) => value + 1))
      .catch((reason: unknown) => {
        setActionError(translate('executor.page.submitFailed', { error: actionFailureText(reason, translate) }));
      })
      .finally(() => setBusy(false));
  };
  const instrumentListOf = (executor: ExecutorView | undefined): readonly TicketInstrument[] | undefined =>
    executor === undefined ? undefined : instruments[instrumentsKeyOf(currentSessionId, workspace, executor.pluginId, executor.marketType)];
  /*
   * 票据报回的是串；清单里能对上就记它的结构化身份，对不上（图表种子/手输）
   * 就用执行器自己的 venue 与市场补一份，不从串里反解。
   */
  const rememberInstrument = (next: { readonly executorId: string; readonly instrument: string; readonly instrumentRef?: InstrumentRef }): void => {
    const executor = view.executors.find((entry) => entry.executorId === next.executorId);
    if (executor === undefined || next.instrument.trim() === '') return;
    const entry = instrumentListOf(executor)?.find((instrument) => instrument.symbol === next.instrument);
    const instrument: TicketInstrumentRef = next.instrumentRef !== undefined
      ? {
        venue: next.instrumentRef.venue,
        ...(next.instrumentRef.market === undefined ? {} : { market: next.instrumentRef.market }),
        ticker: next.instrumentRef.ticker,
      }
      : entry === undefined
        ? {
          venue: executor.pluginId,
          ...(executor.marketType === undefined ? {} : { market: executor.marketType }),
          ticker: next.instrument,
        }
        : {
          venue: entry.venue,
          ...(entry.market === undefined ? {} : { market: entry.market }),
          ticker: entry.ticker,
        };
    rememberTicketInstrument(currentSessionId, workspace, executorSessionId, executor.executorId, instrument);
  };
  const selectedExecutor = ui.selectedExecutorIds.length === 1
    ? view.executors.find((entry) => entry.executorId === ui.selectedExecutorIds[0])
    : undefined;
  const instrumentsLoading = selectedExecutor !== undefined && instrumentListOf(selectedExecutor) === undefined;
  const surfaceView = {
    ...view,
    actions: view.actions.map((action) => {
      if (action.target.kind !== 'executor') return action;
      const targetId = action.target.executorId;
      const executor = view.executors.find((entry) => entry.executorId === targetId);
      const list = instrumentListOf(executor);
      const capabilities = {
        ...action.capabilities,
        ...(list === undefined || list.length === 0 ? {} : { instruments: list }),
      };
      return Object.keys(capabilities).length === 0 ? action : { ...action, capabilities };
    }),
  };
  const onDecideApproval = (actionId: string, outcome: 'approved' | 'rejected'): void => {
    setApprovalError(undefined);
    setBusy(true);
    void decideExecutorSessionApproval(executorSessionId, actionId, outcome)
      .then(() => setNonce((value) => value + 1))
      .catch((reason: unknown) => setApprovalError({ actionId, message: reason instanceof Error ? reason.message : String(reason) }))
      .finally(() => setBusy(false));
  };
  const onApprovalPolicy = (actionId: string, policy: 'auto-reject' | 'auto-accept' | 'agent'): Promise<void> => {
    setApprovalError(undefined);
    return setExecutorSessionApprovalPolicy(executorSessionId, actionId, policy)
      .then(() => { setNonce((value) => value + 1); })
      .catch((reason: unknown) => {
        setApprovalError({ actionId, message: reason instanceof Error ? reason.message : String(reason) });
        throw reason;
      });
  };
  const control = (action: 'stop'): void => {
    setBusy(true);
    void controlExecutorSession(executorSessionId, action)
      .then(() => setNonce((value) => value + 1))
      .catch((reason: unknown) => {
        setActionError(translate('executor.page.stopFailed', { error: actionFailureText(reason, translate) }));
      })
      .finally(() => setBusy(false));
  };
  const pickSymbol = (venue: string, current: string, _kind: string): Promise<string | undefined> =>
    openSymbolPicker({ venue, current, t: t ?? fallbackTranslate }).then((pick) => pick?.ticker);
  const onBrowsePlugins = (): void => { openPluginList(); };
  const onCreatePlugin = (): void => {
    const started = startCreatorSession('Create a DSH Invest plugin: first ask what data or page it should provide, then implement and test it following the repository conventions.');
    if (!started) openPluginList();
  };
  const onDownloadTransactions = (): void => { downloadCsv(`transaction-${executorSessionId}.csv`, transactionCsv(view)); };
  const onDownloadPositions = (): void => { downloadCsv(`position-${executorSessionId}.csv`, positionCsv(view)); };
  /*
   * 当前会话就在连接里时，徽标不提供跳转；菜单里点它也只是关掉菜单。
   * 没有 `openSession` 的部署传 undefined —— 徽标不假装可点。
   */
  const onOpenAgentSession = openSession === undefined
    ? undefined
    : (sessionId: string): void => {
      if (sessionId === currentSessionId) return;
      openSession(sessionId);
    };
  /*
   * 终态会话没有「加入」这回事：service 的 link 对 created/running 以外的会话一律
   * 返回 false（见 executor-session-service 的 link），留着按钮只会点出一句错误。
   */
  const joinable = view.status === 'created' || view.status === 'running';
  /*
   * 把当前会话接进这条执行会话。HTTP 的 link 对「已经连着」回 404（写侧不重复 opened），
   * 所以失败时重读一次：只要当前会话已经在 sessionIds 里，就当成功，不把重复点击报成错。
   */
  const onJoinAgentSession = currentSessionId === undefined || !joinable
    ? undefined
    : (): void => {
      setJoining(true);
      void linkExecutorSession(executorSessionId, currentSessionId)
        .then(() => { setNonce((value) => value + 1); })
        .catch(async () => {
          const next = await readExecutorSessionView(executorSessionId).catch(() => undefined);
          if (next?.link.sessionIds?.includes(currentSessionId) === true) {
            setView(next);
            return;
          }
          // 只有「加入」这一步失败：会话还在屏幕上，所以只弹一句，不换掉整页。
          setActionError(translate('executor.page.joinFailed'));
        })
        .finally(() => { setJoining(false); });
    };
  const equityAccounts = view.accounts.map((account) => {
    const fees = view.fills.reduce((sum, fill) => {
      if (fill.accountId !== account.accountId) return sum;
      const fee = fill.fee === undefined ? Number.NaN : Number(fill.fee);
      return Number.isFinite(fee) ? sum + fee : sum;
    }, 0);
    const executor = view.executors.find((entry) => entry.executorId === account.executorId);
    return {
      accountId: account.accountId,
      label: executor === undefined ? account.label : executorLabel(translate, executor),
      ...(account.initialCash === undefined ? {} : { initialCash: account.initialCash }),
      fees,
    };
  });
  return (
    <div className="dsh-invest-session-page dsh-invest-executor-session-page" data-executor-session-page data-executor-session-id={executorSessionId}>
      <ExecutorSessionSurface t={translate} view={surfaceView} renderOrderChart={(subject: OrderChartSubject) => <ExecutorOrderChart t={translate} locale={locale ?? (t?.locale === 'en' ? 'en' : 'zh')} view={surfaceView} subject={subject} />} onOpenInstrument={(subject: OrderChartSubject) => { const ref = orderChartRef(subject); if (ref === undefined) return; currentInvestService()?.openInstrument({ venue: ref.venue, ticker: ref.ticker, ...(ref.market === undefined ? {} : { market: ref.market }) }); }} onDownloadTransactions={onDownloadTransactions} onDownloadPositions={onDownloadPositions} agentSessions={agentSessions} {...(currentSessionId === undefined ? {} : { currentSessionId })} {...(onOpenAgentSession === undefined ? {} : { onOpenAgentSession })} {...(onJoinAgentSession === undefined ? {} : { onJoinAgentSession })} joining={joining} ui={ui} onUi={onUi} chatHistory={chatHistory} chatConversation={conversationSnapshot} {...(onBack === undefined ? {} : { onBack })} {...(onHome === undefined ? {} : { onHome })} tradeStats={tradeStats} equityCard={<ExecutorSessionEquityChart
      t={t ?? fallbackTranslate}
      accounts={equityAccounts}
      {...(equityAccount === undefined ? {} : { account: equityAccount })}
      onAccountChange={(value: string) => { setEquityAccount(value === '' ? undefined : value); }}
      points={equityPoints}
      loading={equityLoading}
      backfilling={equityLoadingOlder}
      hasOlder={equityHasOlder}
      onLoadOlder={loadOlderEquity}
      {...(equityError === undefined ? {} : { error: equityError })}
      status={view.status}
      onRetry={() => { setEquityAttempt((value) => value + 1); }}
    />} foldIcon={FoldChevron} footIcons={FOOT_ICONS} approvalError={approvalError} onDecideApproval={onDecideApproval} onApprovalPolicy={onApprovalPolicy} onStop={view.status === 'running' && !isLiveExecutorSession(executorSessionId) ? () => control('stop') : undefined} onSubmitTicket={onSubmitTicket} busy={busy} now={() => Date.now()} instrumentsLoading={instrumentsLoading} onOrderInstrumentChange={rememberInstrument} loadOrderForm={(accountId: string, ticker: string) => readExecutorOrderForm(executorSessionId, { accountId, ticker }).then((read) => read.form)} loadOrderPreview={(request) => previewExecutorOrder(executorSessionId, request).then((read) => read.preview)} loadBook={bookFeed.loadBook} subscribeBook={bookFeed.subscribeBook} subscribeTicker={factsFeed.subscribeTicker} subscribeMarkPrice={factsFeed.subscribeMarkPrice} subscribeFundingRate={factsFeed.subscribeFundingRate} pickSymbol={pickSymbol} onBrowsePlugins={onBrowsePlugins} onCreatePlugin={onCreatePlugin} />
      {actionError === undefined ? null : (
        <ExecutorSessionErrorDialog
          t={translate}
          title={translate('executor.page.actionFailedTitle')}
          message={actionError}
          onClose={() => { setActionError(undefined); }}
        />
      )}
    </div>
  );
}
