// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ActionCall, ExecutorSessionView, InstrumentRef, OrderForm, OrderFormPreview, OrderFormPreviewRequest, PositionView } from 'dsh-invest-executor-api';
import type { OrderBookLevel } from 'dsh-invest-executor-ticket';
import type { TicketFundingRate, TicketMarkPrice, TicketTicker } from 'dsh-invest-executor-ui';
import type { ApprovalPolicy } from 'dsh-invest-executor-action-ui';
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from 'react';
import { ComposerDock } from './ComposerDock.tsx';
import { ChatView } from './ChatView.tsx';
import { RecordsView, type RecordFilters } from './RecordsView.tsx';
import { resolveActiveSessionView, SESSION_VIEW_PANEL_ID, sessionTabDomId, useSessionTabs } from './session-tabs.ts';
import { useTradeSections } from './trade-sections.ts';
import { SessionHeader } from './SessionHeader.tsx';
import type { AgentSessionLink } from './AgentLinkBadge.tsx';
import { SessionApprovalComposer, type ApprovalDecisionError } from './SessionApprovalComposer.tsx';
import { SessionStatusLine, type SessionFootIcons } from './SessionStatusLine.tsx';
import { TradeView, type TradeAccountStat } from './TradeView.tsx';
import { TrajectoryView } from './TrajectoryView.tsx';
import { ViewTabs } from './ViewTabs.tsx';
import type { CollapseTiming, SessionUiAction, SessionUiState } from './state.ts';
import { buildDockViews, pendingApprovalOf, type OrderChartSubject, type TicketSeed } from './views.tsx';
import { translatorFor, type Translate } from './i18n.ts';

export interface SessionShellProps {
  readonly view: ExecutorSessionView;
  readonly ui: SessionUiState;
  /** Host-backed activity window; absent for legacy/local surfaces. */
  readonly chatHistory?: import('./ChatView.tsx').ChatHistoryView;
  readonly chatConversation?: import('./conversation-core/index.ts').ExecutorConversationSnapshot;
  onUi(action: SessionUiAction): void;
  onDecideApproval?(actionId: string, outcome: 'approved' | 'rejected'): void;
  onSubmitTicket?(call: ActionCall): void;
  readonly busy?: boolean;
  readonly now?: () => number;
  readonly t?: Translate;
  /** 完成轮次何时收起（核心半的显示偏好）。 */
  readonly collapseTiming?: CollapseTiming;
  /** 宿主读到的账户汇总（旧详情页统计卡口径）。 */
  readonly tradeStats?: Readonly<Record<string, TradeAccountStat>>;
  /** 审批决定/策略更新的失败；只显示在当前审批卡里，不替换整页。 */
  readonly approvalError?: ApprovalDecisionError;
  /** composer 下方统计行的第三方图标；由核心注入，展示包不绑定图标库。 */
  readonly footIcons?: SessionFootIcons;
  /** 折叠/展开图标由核心注入(lucide)。 */
  readonly foldIcon?: import('react').ComponentType<{ readonly size?: number }>;
  /** 交易详情里的账户市值曲线卡；宿主渲染（Vela 不进入本包）。 */
  readonly equityCard?: ReactNode;
  onDownloadTransactions?(): void;
  onDownloadPositions?(): void;
  /** 仍连着的 agent session 的补充信息（标题/运行状态/最近活动）。 */
  readonly agentSessions?: readonly AgentSessionLink[];
  /** 当前页面所属的 agent session。 */
  readonly currentSessionId?: string;
  onOpenAgentSession?(sessionId: string): void;
  /** 当前会话还没连上时，标题末尾的「加入」。 */
  onJoinAgentSession?(): void;
  /** 加入请求在途。 */
  readonly joining?: boolean;
  onStop?(): void;
  /** 页面栈里的返回键；局部视图（底页/面板）不传。 */
  onBack?(): void;
  loadOrderForm?: (accountId: string, ticker: string) => Promise<OrderForm | null>;
  loadOrderPreview?: (request: OrderFormPreviewRequest) => Promise<OrderFormPreview | null>;
  loadBook?: (venue: string, instrument: string, market: string) => Promise<readonly OrderBookLevel[]>;
  /** 盘口推送；首屏仍由 loadBook，后续更新走订阅（market 的 `orderbook` 通道）。 */
  subscribeBook?: (venue: string, instrument: string, market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => () => void;
  /** 最新价/24h 涨跌推送；provider 票据可选用。 */
  subscribeTicker?: (venue: string, instrument: string, market: string, onTick: (tick: TicketTicker) => void) => () => void;
  /** 标记价推送；衍生品 provider 票据可选用。 */
  subscribeMarkPrice?: (venue: string, instrument: string, market: string, onPrice: (price: TicketMarkPrice) => void) => () => void;
  /** 资金费率/下次结算推送；衍生品 provider 票据可选用。 */
  subscribeFundingRate?: (venue: string, instrument: string, market: string, onRate: (rate: TicketFundingRate) => void) => () => void;
  /** 标的搜索入口；缺席时票据保留原生 select。 */
  pickSymbol?(venue: string, current: string, kind: string): Promise<string | undefined>;
  onApprovalPolicy?(actionId: string, policy: ApprovalPolicy): void | Promise<void>;
  onSimulateApprovalTimeout?(actionId: string): void;
  /** More 菜单里的插件入口；核心负责接到宿主导航。 */
  onBrowsePlugins?(): void;
  onCreatePlugin?(): void;
  /** 下单 dock 左侧的走势图；Vela 留在核心，展示包只给位置。 */
  renderOrderChart?(subject: OrderChartSubject): ReactNode;
  /** 打开标的详情（宿主页面栈）。 */
  onOpenInstrument?(subject: OrderChartSubject): void;
  /** 选中执行器的标的清单还在读取；dock 先给一句「正在读取」，不挂空标的的票。 */
  readonly instrumentsLoading?: boolean;
  /** 票据当前标的变了；核心据此按 agent session 记住选择。 */
  onOrderInstrumentChange?(next: { readonly executorId: string; readonly instrument: string; readonly instrumentRef?: InstrumentRef }): void;
}

export function SessionShell(props: SessionShellProps): ReactElement {
  const { view, ui, onUi } = props;
  const t = props.t ?? translatorFor('zh');
  const [approvalPolicies, setApprovalPolicies] = useState<Readonly<Record<string, ApprovalPolicy>>>({});
  const [orderFilters, setOrderFilters] = useState<RecordFilters>({});
  const [fillFilters, setFillFilters] = useState<RecordFilters>({});
  const [ticketSeed, setTicketSeed] = useState<TicketSeed | undefined>(undefined);
  const [orderInstrument, setOrderInstrument] = useState<{ readonly executorId: string; readonly instrument: string; readonly instrumentRef?: InstrumentRef } | undefined>(undefined);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const seatRef = useRef<HTMLDivElement | null>(null);
  const orderWideRef = useRef<HTMLDivElement | null>(null);
  const orderChartRef = useRef<HTMLDivElement | null>(null);
  const resizeDrag = useRef<{ readonly startX: number; readonly startWidth: number } | null>(null);
  const [orderChartWidth, setOrderChartWidth] = useState<number | undefined>(undefined);
  const [resizingChart, setResizingChart] = useState(false);
  const pendingApprovals = pendingApprovalOf(view, ui);
  /** 决定失败时卡片要留在原地；不在这里乐观地写 approval-decided。 */
  const decideApproval = (actionId: string, outcome: 'approved' | 'rejected'): void => {
    props.onDecideApproval?.(actionId, outcome);
  };
  const onPositionAction = (position: PositionView, action: 'close' | 'protect'): void => {
    const qty = Math.abs(Number(position.qty));
    if (!Number.isFinite(qty) || qty <= 0) return;
    const executor = view.executors.find((entry) => entry.executorId === position.executorId);
    const orderAction = view.actions.find((entry) => entry.name === 'order.place'
      && entry.available
      && entry.target.kind === 'executor'
      && entry.target.executorId === position.executorId);
    const reduceOnly = orderAction?.capabilities?.supportsReduceOnly ?? executor?.kind === 'perp';
    onUi({ type: 'select-executor', id: position.executorId });
    onUi({ type: 'select-tab', tab: 'order' });
    setTicketSeed({
      executorId: position.executorId,
      instrument: position.instrument.ticker,
      side: Number(position.qty) > 0 ? 'sell' : 'buy',
      type: action === 'close' ? 'market' : 'limit',
      qty: String(qty),
      ...(action === 'protect' && position.mark !== undefined ? { price: position.mark } : {}),
      ...(reduceOnly ? { reduceOnly: true } : {}),
      ...(action === 'protect' ? { tpSlOpen: true } : {}),
      nonce: Date.now(),
    });
  };
  const dock = buildDockViews({
    t,
    view,
    ui,
    loadOrderForm: props.loadOrderForm,
    loadOrderPreview: props.loadOrderPreview,
    loadBook: props.loadBook,
    ...(props.subscribeBook === undefined ? {} : { subscribeBook: props.subscribeBook }),
    ...(props.subscribeTicker === undefined ? {} : { subscribeTicker: props.subscribeTicker }),
    ...(props.subscribeMarkPrice === undefined ? {} : { subscribeMarkPrice: props.subscribeMarkPrice }),
    ...(props.subscribeFundingRate === undefined ? {} : { subscribeFundingRate: props.subscribeFundingRate }),
    ...(props.pickSymbol === undefined ? {} : { pickSymbol: props.pickSymbol }),
    ticketSeed,
    onPositionAction,
    onCancelAmend: () => {
      setTicketSeed(undefined);
      onUi({ type: 'select-tab', tab: 'orders' });
    },
    onAmendOrder: (order) => {
      const side = order.side === 'sell' ? 'sell' : 'buy';
      onUi({ type: 'select-executor', id: order.executorId });
      onUi({ type: 'select-tab', tab: 'order' });
      const modify = view.actions.find((entry) => entry.name === 'order.modify'
        && entry.available
        && entry.target.kind === 'executor'
        && entry.target.executorId === order.executorId
        && entry.target.accountId === order.accountId);
      const limitLike = order.orderType === undefined || order.orderType === 'limit';
      if (modify !== undefined && limitLike && order.instrument !== undefined) {
        setTicketSeed({
          executorId: order.executorId,
          instrument: order.instrument.ticker,
          side,
          type: 'limit',
          qty: order.qty,
          ...(order.price === '' ? {} : { price: order.price }),
          amendClientOrderId: order.clientOrderId,
          nonce: Date.now(),
        });
        return;
      }
      const cancel = view.actions.find((entry) => entry.name === 'order.cancel'
        && entry.available
        && entry.target.kind === 'executor'
        && entry.target.executorId === order.executorId);
      if (cancel !== undefined && cancel.target.kind === 'executor' && props.onSubmitTicket !== undefined) {
        props.onSubmitTicket({
          actionId: `amend-${order.clientOrderId}-${String(Date.now())}`,
          name: cancel.name,
          actor: 'human',
          admission: 'next-step',
          target: cancel.target,
          args: { clientOrderId: order.clientOrderId },
        });
      }
      setTicketSeed({
        executorId: order.executorId,
        instrument: order.instrument?.ticker ?? '',
        side,
        type: 'limit',
        qty: order.qty,
        ...(order.price === '' ? {} : { price: order.price }),
        nonce: Date.now(),
      });
    },
    onOrderInstrumentChange: (next) => {
      setOrderInstrument((current) => current?.executorId === next.executorId
        && current.instrument === next.instrument
        && current.instrumentRef?.venue === next.instrumentRef?.venue
        && current.instrumentRef?.market === next.instrumentRef?.market
        && current.instrumentRef?.ticker === next.instrumentRef?.ticker
        ? current
        : next);
      props.onOrderInstrumentChange?.(next);
    },
    ...(props.onOpenInstrument === undefined ? {} : { onOpenInstrument: props.onOpenInstrument }),
    ...(props.currentSessionId === undefined ? {} : { sessionId: props.currentSessionId }),
    ...(props.instrumentsLoading === undefined ? {} : { instrumentsLoading: props.instrumentsLoading }),
    onSubmitTicket: (call) => {
      props.onSubmitTicket?.(call);
      /*
       * 只有真正下单才收起票据；账户级设置（保证金/持仓模式）改完还要继续看票据，
       * 收起会让票据和那两个下拉一起消失，用户以为没生效。
       */
      if (call.name === 'order.place' || call.name === 'order.modify') {
        onUi({ type: 'order-submitted' });
        setTicketSeed(undefined);
      }
    },
  });
  /*
   * 页签表 = 内建五页 + 下游插件注入的页。活动 id 可能来自一个已经被撤销的
   * 插件页签（注册表晚到/撤走都是正常时序），所以先回退，再决定正文。
   */
  const tabs = useSessionTabs();
  const tradeSections = useTradeSections();
  const activeView = resolveActiveSessionView(tabs, ui.activeView);
  /*
   * composer 覆盖在滚动视口上，不再挤占 chat 的高度；把它的实测高度写给
   * `.session-pane` 的底部留白和「回到底部」按钮，滚到底时最后一行与按钮
   * 都停在 composer 上方。ResizeObserver 负责折叠/展开、审批卡切换和内容变高。
   */
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const seat = seatRef.current;
    if (stage === null || seat === null) return;
    const sync = (): void => { stage.style.setProperty('--ex-composer-height', `${seat.offsetHeight}px`); };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(seat);
    return () => observer.disconnect();
  }, [pendingApprovals.length, ui.collapsed, ui.dockTab, activeView]);
  const PluginTab = tabs.find((tab) => tab.id === activeView && tab.component !== undefined)?.component;
  const chat = (
    <ChatView t={t} view={view} mode={ui.chatMode} onMode={(mode) => onUi({ type: 'set-chat-mode', mode })} collapseTiming={props.collapseTiming ?? ui.collapseTiming} selectedAccountIds={ui.selectedAccountIds} {...(props.chatHistory === undefined ? {} : { chatHistory: props.chatHistory })} {...(props.chatConversation === undefined ? {} : { conversation: props.chatConversation })} {...(props.onOpenAgentSession === undefined ? {} : { onOpenAgentSession: props.onOpenAgentSession })} onOpenDock={(tab) => { onUi({ type: 'open' }); onUi({ type: 'select-tab', tab }); window.requestAnimationFrame(() => { const seat = seatRef.current; const target = seat?.querySelector<HTMLElement>(tab === 'order' ? '[data-ticket] input, [data-ticket] button' : `[data-dock-tab=\"${tab}\"]`); target?.focus({ preventScroll: true }); }); }} onFocusApproval={() => { const seat = seatRef.current; const composer = seat?.querySelector<HTMLElement>('[data-approval-composer]'); if (composer === null || composer === undefined) return; composer.scrollIntoView({ block: 'nearest' }); const target = composer.querySelector<HTMLElement>('[data-approval-action="allow"]') ?? composer.querySelector<HTMLElement>('[data-approval-panel]'); target?.focus({ preventScroll: true }); }} />
  );
  const body = activeView === 'chat' ? (
    chat
  ) : activeView === 'trajectory' ? (
    <TrajectoryView t={t} view={view} />
  ) : activeView === 'trade' ? (
    <TradeView
      t={t}
      view={view}
      selectedAccountIds={ui.selectedAccountIds}
      {...(props.tradeStats === undefined ? {} : { tradeStats: props.tradeStats })}
      {...(props.equityCard === undefined ? {} : { equityCard: props.equityCard })}
      {...(props.onDownloadTransactions === undefined ? {} : { onDownloadTransactions: props.onDownloadTransactions })}
      {...(props.onDownloadPositions === undefined ? {} : { onDownloadPositions: props.onDownloadPositions })}
      {...(tradeSections.length === 0 ? {} : {
        sections: tradeSections.map((entry) => {
          const Section = entry.component;
          return <Section key={entry.id} view={view} selectedAccountIds={ui.selectedAccountIds} {...(props.tradeStats === undefined ? {} : { stats: props.tradeStats })} />;
        }),
      })}
    />
  ) : activeView === 'history' ? (
    <RecordsView t={t} view={view} kind="orders" filters={orderFilters} onFilters={setOrderFilters} visibleAccountIds={ui.orderAccountIds} />
  ) : activeView === 'fills' ? (
    <RecordsView t={t} view={view} kind="fills" filters={fillFilters} onFilters={setFillFilters} visibleAccountIds={ui.orderAccountIds} />
  ) : PluginTab === undefined ? (
    chat
  ) : (
    <div className="dsh-invest-executor-session-plugin-pane" data-plugin-pane>
      <PluginTab view={view} selectedAccountIds={ui.selectedAccountIds} {...(props.tradeStats === undefined ? {} : { stats: props.tradeStats })} />
    </div>
  );
  const chartSubject: OrderChartSubject | undefined = (() => {
    const base = dock.orderSubject;
    if (base === undefined) return undefined;
    const selected = orderInstrument?.executorId === base.executorId ? orderInstrument : undefined;
    const instrumentRef = selected === undefined ? base.instrumentRef : selected.instrumentRef;
    return {
      executorId: base.executorId,
      accountId: base.accountId,
      instrument: selected?.instrument ?? base.instrument,
      pluginId: base.pluginId,
      venue: base.venue,
      ...(base.marketType === undefined ? {} : { marketType: base.marketType }),
      ...(instrumentRef === undefined ? {} : { instrumentRef }),
    };
  })();
  /*
   * 收起 dock、切到别的 dock tab、审批接管 composer 时都不留图：图槽不在 DOM，
   * 核心的 bars 订阅也就跟着退掉。
   */
  const orderChart = ui.dockTab === 'order' && !ui.collapsed && pendingApprovals.length === 0
    && chartSubject !== undefined && props.renderOrderChart !== undefined
    ? props.renderOrderChart(chartSubject)
    : undefined;
  const clampChartWidth = (width: number): number => {
    const total = orderWideRef.current?.getBoundingClientRect().width ?? 0;
    const max = Math.max(260, total - 420);
    return Math.min(max, Math.max(260, Math.round(width)));
  };
  const startChartResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    const chart = orderChartRef.current;
    if (chart === null) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeDrag.current = { startX: event.clientX, startWidth: chart.getBoundingClientRect().width };
    setResizingChart(true);
  };
  const moveChartResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = resizeDrag.current;
    if (drag === null) return;
    setOrderChartWidth(clampChartWidth(drag.startWidth + event.clientX - drag.startX));
  };
  const endChartResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (resizeDrag.current === null) return;
    resizeDrag.current = null;
    setResizingChart(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const keyChartResize = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Home') {
      event.preventDefault();
      setOrderChartWidth(undefined);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      setOrderChartWidth(clampChartWidth(1e6));
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const current = orderChartWidth ?? orderChartRef.current?.getBoundingClientRect().width ?? 315;
    setOrderChartWidth(clampChartWidth(current + (event.key === 'ArrowRight' ? 16 : -16)));
  };
  const dockBody = ui.dockTab === 'order'
    ? orderChart === undefined
      ? dock.order
      : (
        <div
          ref={orderWideRef}
          className="dsh-invest-executor-session-order-wide"
          data-order-wide
          data-resizing={resizingChart ? 'true' : undefined}
          style={orderChartWidth === undefined ? undefined : { '--ex-order-chart-width': `${orderChartWidth}px` } as CSSProperties}
        >
          <div ref={orderChartRef} className="dsh-invest-executor-session-order-chart" data-order-chart>{orderChart}</div>
          <div
            className="dsh-invest-executor-session-order-split"
            data-order-split
            role="separator"
            aria-orientation="vertical"
            aria-label={t('executor.dock.resizeChart')}
            tabIndex={0}
            onPointerDown={startChartResize}
            onPointerMove={moveChartResize}
            onPointerUp={endChartResize}
            onPointerCancel={endChartResize}
            onKeyDown={keyChartResize}
          />
          <div className="dsh-invest-executor-session-order-main" data-order-main>{dock.order}</div>
        </div>
      )
    : ui.dockTab === 'positions' ? dock.positions : dock.orders;
  useLayoutEffect(() => {
    const element = orderWideRef.current;
    if (element === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      setOrderChartWidth((current) => current === undefined ? current : clampChartWidth(current));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [orderChart !== undefined]);
  return (
    <section className="dsh-invest-executor-session" data-session-shell>
      <SessionHeader
        t={t}
        view={view}
        {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
        {...(props.agentSessions === undefined ? {} : { agentSessions: props.agentSessions })}
        {...(props.currentSessionId === undefined ? {} : { currentSessionId: props.currentSessionId })}
        {...(props.onOpenAgentSession === undefined ? {} : { onOpenAgentSession: props.onOpenAgentSession })}
        {...(props.onJoinAgentSession === undefined ? {} : { onJoinAgentSession: props.onJoinAgentSession })}
        joining={props.joining === true}
      >
        <div className="dsh-invest-executor-session-tabs-row">
          <ViewTabs
            t={t}
            tabs={tabs}
            active={activeView}
            chatMode={ui.chatMode}
            collapseTiming={props.collapseTiming ?? ui.collapseTiming}
            onView={(next) => onUi({ type: 'select-view', view: next })}
            onChatMode={(mode) => onUi({ type: 'set-chat-mode', mode })}
            onCollapseTiming={(timing) => onUi({ type: 'set-collapse-timing', timing })}
            {...(props.onBrowsePlugins === undefined ? {} : { onBrowsePlugins: props.onBrowsePlugins })}
            {...(props.onCreatePlugin === undefined ? {} : { onCreatePlugin: props.onCreatePlugin })}
          />
          {/*
            * 终止是 running 才能做的命令：终态会话没有可点的 Stop，created 也不是
            * running → stopped 的合法迁移。没有命令时整颗按钮都不画 —— 留一颗永远
            * 灰着的红按钮，看起来像是停止功能坏了。
            */}
          {props.onStop === undefined ? null : (
            <div className="dsh-invest-executor-session-tabs-actions">
              <button
                className="dsh-invest-executor-session-action-button dsh-invest-executor-session-action-danger"
                type="button"
                data-session-stop
                title={t('executor.shell.stopTitle')}
                aria-label={t('executor.shell.stopTitle')}
                onClick={props.onStop}
                disabled={props.busy === true}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5" /></svg>
                <span>{t('executor.shell.stop')}</span>
              </button>
            </div>
          )}
        </div>
      </SessionHeader>
      <div className="dsh-invest-executor-session-stage" data-session-stage ref={stageRef}>
        <main
          id={SESSION_VIEW_PANEL_ID}
          role="tabpanel"
          aria-labelledby={sessionTabDomId(activeView)}
          className="dsh-invest-executor-session-body"
          data-session-body
          key={activeView}
        >{body}</main>
        <div className="dsh-invest-executor-session-composer-seat" data-composer-seat ref={seatRef}>
          {pendingApprovals.length === 0 ? null : (
            <SessionApprovalComposer
              t={t}
              approvals={pendingApprovals}
              view={view}
              busy={props.busy}
              {...(props.approvalError === undefined ? {} : { error: props.approvalError })}
              policies={approvalPolicies}
              onDecide={decideApproval}
              onPolicyChange={(actionId, policy) => {
                const commit = (): void => setApprovalPolicies((previous) => ({ ...previous, [actionId]: policy }));
                let result: void | Promise<void>;
                try { result = props.onApprovalPolicy?.(actionId, policy); } catch { return; }
                if (result instanceof Promise) void result.then(commit).catch(() => { /* 错误由页面内联显示；不要把失败的乐观值留下 */ });
                else commit();
              }}
              {...(props.onSimulateApprovalTimeout === undefined ? {} : { onSimulateTimeout: props.onSimulateApprovalTimeout })}
            />
          )}
          {/* 对齐 DSH composer chain 的 overlay:true —— 正常 dock 保持挂载、只 display:none 隐藏,草稿/盘口/页签状态不丢。 */}
          <div className="dsh-invest-executor-session-composer-dock" data-composer-dock hidden={pendingApprovals.length > 0}>
            <ComposerDock
              t={t}
              executors={view.executors}
              accounts={view.accounts}
              ui={ui}
              pendingApproval={pendingApprovals.length > 0}
              onUi={onUi}
              onToggleExecutor={(id) => onUi({ type: 'toggle-executor', id })}
              onAllExecutors={() => onUi({ type: 'select-all-executors' })}
              onClearExecutors={() => onUi({ type: 'clear-all-executors' })}
              onSelectOrderAccount={(accountId) => {
                const executor = view.executors.find((entry) => entry.accountId === accountId);
                if (executor !== undefined) onUi({ type: 'select-executor', id: executor.executorId });
              }}
              onSetPositionAccounts={(ids) => onUi({ type: 'set-position-accounts', ids })}
              onSetOrderAccounts={(ids) => onUi({ type: 'set-order-accounts', ids })}
              {...(props.foldIcon === undefined ? {} : { foldIcon: props.foldIcon })}
            >
              {dockBody}
            </ComposerDock>
          </div>
        </div>
      </div>
      <SessionStatusLine
        t={t}
        view={view}
        {...(props.tradeStats === undefined ? {} : { tradeStats: props.tradeStats })}
        {...(props.now === undefined ? {} : { now: props.now })}
        {...(props.footIcons === undefined ? {} : { icons: props.footIcons })}
      />
    </section>
  );
}
