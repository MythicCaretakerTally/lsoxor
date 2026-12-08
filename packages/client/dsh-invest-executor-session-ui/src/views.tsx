import type { AccountView, ActionCall, ApprovalView, ExecutorSessionView, InstrumentRef, OrderForm, OrderFormPreview, OrderFormPreviewRequest, PositionView } from 'dsh-invest-executor-api';
import { PositionCardFrame, resolveExecutorUi } from 'dsh-invest-executor-ui';
import type { OrderBookLevel } from 'dsh-invest-executor-ticket';
import { OrderFormFor } from './OrderFormFor.tsx';
import type { ReactNode } from 'react';
import { LOCAL_TRANSLATE, money, type Translate } from './i18n.ts';
import { executorOrderCard, isShareMarket } from './executor-order-card.tsx';
import { executorLabel, executorName, kindLabel, modeLabel, orderStatusLabel } from './labels.ts';
import { venueColor, venueGlyph } from './venue.ts';
import type { SessionUiState } from './state.ts';

export type DockOrderKind = 'ticket' | 'prompt' | 'hidden';
export type DockPromptReason =
  | 'multi-executor'
  | 'select-account'
  | 'no-executor'
  /** 会话已停止/失败：执行器不再接入，没有可提交的动作。 */
  | 'stopped'
  /** 会话还没启动：执行器尚未接入。 */
  | 'created'
  /** 运行中但动作目录还没到（会话恢复在途）；页面会在目录到达时重画。 */
  | 'restoring'
  /** 动作在，但票据建不起来（执行器没给出可用的下单参数）。 */
  | 'ticket-unavailable'
  | 'loading-instruments';

export interface DockViews {
  readonly orderKind: DockOrderKind;
  readonly orderPrompt?: DockPromptReason;
  readonly order: ReactNode;
  readonly positions: ReactNode;
  readonly orders: ReactNode;
  /** 下单表单当前作用的执行器/标的；有它才画左侧图。 */
  readonly orderSubject?: OrderChartSubject;
}

/** 下单 dock 左侧图的作用域。 */
export interface OrderChartSubject {
  readonly executorId: string;
  readonly accountId: string;
  readonly instrument: string;
  /** 结构化标的；有它时 `instrument` 只用于显示。 */
  readonly instrumentRef?: InstrumentRef;
  readonly pluginId: string;
  readonly venue: string;
  readonly marketType?: string;
}

/** 票据标的的扁平形状；结构化身份随行一起带，不再从 `symbol` 拆。 */
type TicketInstrumentRow = {
  readonly symbol: string;
  readonly label?: string;
  readonly instrumentRef?: InstrumentRef;
};

/** 从持仓跳到下单时带过去的一份草稿；nonce 变了就重挂表单。 */
export interface TicketSeed {
  readonly executorId: string;
  readonly instrument: string;
  readonly side: 'buy' | 'sell';
  readonly type: 'limit' | 'market';
  readonly qty: string;
  readonly price?: string;
  readonly reduceOnly?: boolean;
  readonly tpSlOpen?: boolean;
  /** 点「改单」进来的原生改单目标；票据提交时改发 `order.modify`。 */
  readonly amendClientOrderId?: string;
  readonly nonce: number;
}

/**
 * 归一比较两份标的写法：`BTC/USDT`、`BTCUSDT`、`BTC-USD` 是同一只。
 *
 * 分隔符与大小写是**各 provider 自己的书写习惯**，不是身份；图表给的 ticker 与
 * 执行器清单里的写法只要归一后相等，就选清单里的那个（票据必须提交 provider 认的写法）。
 */
function looseSymbolKey(symbol: string): string {
  return symbol.replace(/[^a-z0-9]/gi, '').toUpperCase();
}

/**
 * 在 provider 声明的清单里找图表那只标的。
 * @param list - 执行器报的 instrument 清单。
 * @param wanted - 图表给的 ticker。
 * @returns 清单里的写法；没有匹配时 undefined（**不**凭空加一条）。
 */
function declaredInstrumentOf(list: readonly { readonly symbol: string }[], wanted: string): string | undefined {
  const text = wanted.trim();
  if (text === '') return undefined;
  const exact = list.find((entry) => entry.symbol === text);
  if (exact !== undefined) return exact.symbol;
  const key = looseSymbolKey(text);
  if (key === '') return undefined;
  return list.find((entry) => looseSymbolKey(entry.symbol) === key)?.symbol;
}

export function pendingApprovalOf(view: ExecutorSessionView, ui: SessionUiState): readonly ApprovalView[] {
  return view.approvals.filter((approval) => approval.outcome === undefined && !ui.decidedApprovalIds.includes(approval.actionId));
}

function numberOrUndefined(value: string | number | null | undefined): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function nextActionId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ?? `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 账户条的名字：合约/现货带品种后缀（Binance Perp），股票类只用 venue 名。 */
function accountNameOf(t: Translate, executor: { readonly pluginId: string; readonly kind: string } | undefined, fallback: string): string {
  if (executor === undefined) return fallback;
  return executor.kind === 'perp' || executor.kind === 'spot'
    ? `${executorName(executor.pluginId)} ${kindLabel(t, executor.kind)}`
    : executorName(executor.pluginId);
}

/**
 * 这个账户报过 book 快照没有。
 *
 * 只有 `book/snapshot` 才带现金/可用资金字段；`equity` 会在没有快照时回落到
 * 会话出生时的 `initialCash`，不能拿它判断「执行器回报过持仓」。
 */
function bookReported(account: AccountView | undefined): boolean {
  return account !== undefined && (account.cash !== undefined || account.availableCash !== undefined);
}

function positionRows(view: ExecutorSessionView, ui: SessionUiState, t: Translate, onPositionAction?: (position: PositionView, action: 'close' | 'protect') => void): ReactNode {
  /* 持仓页的账户过滤在 dock 顶部的卡片行里；缺省（undefined）表示不过滤。 */
  const visibleAccounts = ui.positionAccountIds ?? view.accounts.map((account) => account.accountId);
  if (visibleAccounts.length === 0) {
    return (
      <div className="dsh-invest-executor-session-pos-empty-block" data-pos-empty>
        <b>{t('executor.positions.emptyNoAccountTitle')}</b>
        <span>{t('executor.positions.emptyNoAccountBody')}</span>
      </div>
    );
  }
  /*
   * `positions` 为空有两种事实：执行器还没回报过快照，或快照说「没有持仓」。
   * 后者不该再说「执行器回报持仓后」—— 现金账户刚开出来就是后一种。
   */
  const reported = view.accounts.some((account) => visibleAccounts.includes(account.accountId) && bookReported(account));
  if (view.positions.length === 0 && !reported) {
    return (
      <div className="dsh-invest-executor-session-pos-empty-block" data-pos-empty>
        <b>{t('executor.positions.emptyNoSnapshotTitle')}</b>
        <span>{t('executor.positions.emptyNoSnapshotBody')}</span>
      </div>
    );
  }
  return (
    <div className="dsh-invest-executor-session-pos-ledger">
      <div className="dsh-invest-executor-session-pos-ledger-head">
        <b>{t('executor.positions.ledger')}</b>
        <span>{t('executor.positions.ledgerSub')}</span>
      </div>
      {view.executors.filter((entry) => visibleAccounts.includes(entry.accountId)).map((executor) => {
        const executorId = executor.executorId;
        const account = view.accounts.find((entry) => entry.accountId === executor?.accountId);
        const rows = view.positions.filter((position) => position.executorId === executorId && position.accountId === executor.accountId);
        const notionals = rows.map((row) => numberOrUndefined(row.notional));
        const notional = notionals.some((value) => value !== undefined)
          ? notionals.reduce<number>((sum, value) => sum + (value ?? 0), 0)
          : undefined;
        const pnls = rows.map((row) => numberOrUndefined(row.unrealizedPnl));
        const pnl = pnls.some((value) => value !== undefined)
          ? pnls.reduce<number>((sum, value) => sum + (value ?? 0), 0)
          : undefined;
        const equity = numberOrUndefined(account?.equity);
        /* 反向合约：名义是 USD、权益是结算币，两个量纲不能直接相除。 */
        const inverse = executor?.marketType?.startsWith('inverse-') === true;
        const slice = view.portfolio.byAccount.find((row) => row.accountId === executor.accountId);
        const exposure = inverse ? numberOrUndefined(slice?.exposure) : notional;
        const ratio = exposure !== undefined && equity !== undefined && equity > 0
          ? Math.min(100, (exposure / equity) * 100)
          : undefined;
        return (
          <section key={executor.accountId} className="dsh-invest-executor-session-pos-group" data-pos-group data-executor={executorId}>
            <header className="dsh-invest-executor-session-pos-account">
              <span className="dsh-invest-executor-session-venue" style={{ color: venueColor(executor?.pluginId ?? '') }} aria-hidden="true">{venueGlyph(executor?.pluginId ?? executorId)}</span>
              <span className="dsh-invest-executor-session-pos-account-main">
                <span className="dsh-invest-executor-session-pos-account-name">
                  <b>{accountNameOf(t, executor, executorId)}</b>
                  <span className="dsh-invest-executor-session-pos-account-id">{account?.accountId ?? t('executor.dash')}</span>
                </span>
                <span className="dsh-invest-executor-session-pos-account-sub">
                  {kindLabel(t, executor?.kind ?? '')} · {modeLabel(t, executor?.mode)} · {account?.currency ?? t('executor.currency.unknown')}
                </span>
              </span>
              <span className="dsh-invest-executor-session-pos-account-balances">
                <span className="dsh-invest-executor-session-pos-account-balance"><small>{t('executor.positions.equity')}</small><b>{equity === undefined ? t('executor.unread') : money(t, equity)}</b></span>
                <span className="dsh-invest-executor-session-pos-account-balance"><small>{t('executor.positions.notional')}</small><b>{money(t, notional)}</b></span>
              </span>
            </header>
            <div className="dsh-invest-executor-session-pos-ribbon">
              <div className="dsh-invest-executor-session-pos-metric"><span>{t('executor.positions.totalNotional')}</span><b>{money(t, notional)}</b></div>
              <div className="dsh-invest-executor-session-pos-metric"><span>{t('executor.positions.unrealizedPnl')}</span><b className={pnl === undefined || pnl === 0 ? '' : pnl < 0 ? 'dsh-invest-executor-session-pos-down' : 'dsh-invest-executor-session-pos-up'}>{pnl === undefined ? t('executor.dash') : `${pnl > 0 ? '+' : ''}${money(t, pnl)}`}</b></div>
              <div className="dsh-invest-executor-session-pos-metric"><span>{t('executor.positions.exposure')}</span><b>{money(t, exposure)}</b></div>
              <div className="dsh-invest-executor-session-pos-metric">
                <span>{t('executor.positions.share')}</span>
                <b>{ratio === undefined ? t('executor.dash') : `${ratio.toFixed(1)}%`}</b>
                <div className="dsh-invest-executor-session-pos-ratio" aria-hidden="true">
                  <i style={{ width: `${ratio === undefined ? 0 : ratio}%` }} />
                </div>
              </div>
            </div>
            {rows.length === 0 ? (
              <p className="dsh-invest-executor-session-pos-empty" data-pos-group-empty>
                {bookReported(account) ? t('executor.positions.emptyForExecutor') : t('executor.positions.emptyAccountNoSnapshot')}
              </p>
            ) : rows.map((position) => {
              const orderAction = view.actions.find((action) => action.name === 'order.place'
                && action.available
                && action.target.kind === 'executor'
                && action.target.executorId === position.executorId && action.target.accountId === position.accountId);
              const plugin = executor === undefined ? undefined : resolveExecutorUi(executor.pluginId, executor.kind).PositionCard;
              if (plugin !== undefined && executor !== undefined && account !== undefined) {
                const PositionCard = plugin;
                return (
                  <PositionCard
                    key={`${position.executorId}-${position.instrument.venue}-${position.instrument.market ?? ''}-${position.instrument.ticker}`}
                    t={t}
                    executor={executor}
                    account={account}
                    position={position}
                    {...(onPositionAction === undefined || orderAction === undefined
                      ? {}
                      : { onAction: (intent: { readonly kind: 'close' | 'protect' }) => onPositionAction(position, intent.kind) })}
                  />
                );
              }
              const cashEquity = isShareMarket(executor.kind);
              return (
                <PositionCardFrame
                  key={`${position.executorId}-${position.instrument.venue}-${position.instrument.market ?? ''}-${position.instrument.ticker}`}
                  t={t}
                  executor={executor}
                  account={account ?? {
                    accountId: position.accountId,
                    executorId: position.executorId,
                    label: position.accountId,
                    mode: position.mode,
                    venue: executor.venue,
                    equity: null,
                    currency: null,
                  }}
                  position={position}
                  provider={executor.pluginId}
                  venue={{ mark: venueGlyph(executor.pluginId), accent: venueColor(executor.pluginId), name: executorName(executor.pluginId) }}
                  {...(cashEquity ? { quantityUnit: 'shares' as const } : {})}
                  {...(onPositionAction === undefined || orderAction === undefined
                    ? {}
                    : { onAction: (intent: { readonly kind: 'close' | 'protect' }) => onPositionAction(position, intent.kind) })}
                  {...(orderAction?.capabilities?.supportsTpSl === false ? { canProtect: false } : {})}
                />
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

/**
 * 挂单 tab 只列还可能成交的单：终态（已成交/已撤/拒单/过期）留在订单历史，
 * 继续画在这里会给出一个对已结束订单的撤单按钮。
 */
const TERMINAL_ORDER_STATUSES: ReadonlySet<string> = new Set(['filled', 'canceled', 'cancelled', 'rejected', 'expired']);

function orderRows(view: ExecutorSessionView, ui: SessionUiState, t: Translate, onSubmitTicket?: (call: ActionCall) => void, onAmendOrder?: (order: import('dsh-invest-executor-api').OrderView) => void): ReactNode {
  /* 挂单页的账户过滤同样在 dock 顶部；缺省（undefined）表示不过滤。 */
  const visibleAccounts = ui.orderAccountIds ?? view.accounts.map((account) => account.accountId);
  const rows = view.orders.filter((order) => visibleAccounts.includes(order.accountId)
    && !TERMINAL_ORDER_STATUSES.has(order.status));
  if (visibleAccounts.length === 0) {
    return (
      <div className="dsh-invest-executor-session-dock-empty" data-orders-empty>
        <b>{t('executor.orders.emptyNoAccountTitle')}</b>
        <span>{t('executor.orders.emptyNoAccountBody')}</span>
      </div>
    );
  }
  if (rows.length === 0) {
    /* 会话结束后不会再有新委托；「暂无挂单」要说明是收口后的空，不是没上报。 */
    const settled = view.status === 'stopped' || view.status === 'failed';
    return (
      <div className="dsh-invest-executor-session-dock-empty" data-orders-empty data-orders-empty-status={view.status}>
        <b>{t('executor.orders.emptyTitle')}</b>
        <span>{settled
          ? t('executor.orders.emptyStoppedBody')
          : view.status === 'created'
            ? t('executor.orders.emptyCreatedBody')
            : t('executor.orders.emptyBody')}</span>
      </div>
    );
  }
  return (
    <div className="dsh-invest-executor-session-order-list">
      <div className="dsh-invest-executor-session-order-list-head">
        <b>{t('executor.orders.listTitle')}</b>
        <span>{t('executor.orders.listSub', { count: rows.length })}</span>
      </div>
      {rows.map((order) => {
        const executor = view.executors.find((entry) => entry.executorId === order.executorId && entry.accountId === order.accountId);
        const cancelAction = view.actions.find((action) => action.name === 'order.cancel'
          && action.available
          && action.target.kind === 'executor'
          && action.target.executorId === order.executorId
          && action.target.accountId === order.accountId);
        const syncAction = view.actions.find((action) => action.name === 'order.sync'
          && action.available
          && action.target.kind === 'executor'
          && action.target.executorId === order.executorId
          && action.target.accountId === order.accountId);
        const modifyAction = view.actions.find((action) => action.name === 'order.modify'
          && action.available
          && action.target.kind === 'executor'
          && action.target.executorId === order.executorId
          && action.target.accountId === order.accountId);
        const submitOrderAction = (
          fallback: typeof cancelAction,
          intent: { readonly kind: 'cancel' | 'sync'; readonly actionName?: string; readonly args?: Readonly<Record<string, unknown>> },
        ): void => {
          if (onSubmitTicket === undefined || fallback === undefined || fallback.target.kind !== 'executor') return;
          const name = intent.actionName ?? fallback.name;
          const selected = name === fallback.name
            ? fallback
            : view.actions.find((entry) => entry.name === name && entry.available
              && entry.target.kind === 'executor' && entry.target.executorId === order.executorId && entry.target.accountId === order.accountId);
          if (selected === undefined || selected.target.kind !== 'executor') return;
          onSubmitTicket({
            actionId: nextActionId(),
            name,
            actor: 'human',
            admission: 'next-step',
            target: selected.target,
            args: intent.args ?? (intent.kind === 'cancel' ? { clientOrderId: order.clientOrderId } : {}),
          });
        };
        const availableActions = onSubmitTicket === undefined ? [] : [
          ...((modifyAction ?? cancelAction) && onAmendOrder ? ['amend' as const] : []),
          ...(syncAction ? ['sync' as const] : []),
          ...(cancelAction ? ['cancel' as const] : []),
        ];
        const card = executorOrderCard({
          t, view, order, availableActions,
          onAction: availableActions.length === 0 ? undefined : (intent) => {
            if (intent.kind === 'amend') onAmendOrder?.(order);
            else submitOrderAction(intent.kind === 'sync' ? syncAction : cancelAction, intent);
          },
        });
        if (card) return card;
        return (
          <div key={order.clientOrderId} className="dsh-invest-executor-session-order-row" data-dock-order-row>
            <span className="dsh-invest-executor-session-venue" aria-hidden="true">{venueGlyph(executor?.pluginId ?? order.executorId)}</span>
            <span className="dsh-invest-executor-session-order-main">
              <b>{order.instrument?.ticker ?? t('executor.orders.fallback')} · {order.qty} @ {order.price}</b>
              <span>{order.clientOrderId} · {executor === undefined ? order.executorId : executorLabel(t, executor)} · {modeLabel(t, order.mode)}</span>
            </span>
            <span className="dsh-invest-executor-session-order-status" data-order-status={order.status}>{orderStatusLabel(t, order.status)}</span>
          </div>
        );
      })}
    </div>
  );
}

function promptOf(t: Translate, reason: DockPromptReason): ReactNode {
  const copy = reason === 'no-executor'
    ? { title: t('executor.prompt.noExecutor.title'), sub: t('executor.prompt.noExecutor.sub') }
    : reason === 'multi-executor'
      ? { title: t('executor.prompt.multiExecutor.title'), sub: t('executor.prompt.multiExecutor.sub') }
      : reason === 'loading-instruments'
        ? { title: t('executor.prompt.loadingInstruments.title'), sub: t('executor.prompt.loadingInstruments.sub') }
        : reason === 'stopped'
          ? { title: t('executor.prompt.stopped.title'), sub: t('executor.prompt.stopped.sub') }
          : reason === 'created'
            ? { title: t('executor.prompt.created.title'), sub: t('executor.prompt.created.sub') }
            : reason === 'ticket-unavailable'
              ? { title: t('executor.prompt.ticketUnavailable.title'), sub: t('executor.prompt.ticketUnavailable.sub') }
              : reason === 'select-account'
                ? { title: t('executor.prompt.selectAccount.title'), sub: t('executor.prompt.selectAccount.sub') }
                : { title: t('executor.prompt.restoring.title'), sub: t('executor.prompt.restoring.sub') };
  return (
    <div className="dsh-invest-executor-session-order-prompt" data-dock-prompt data-dock-prompt-reason={reason}>
      <b>{copy.title}</b>
      <span>{copy.sub}</span>
    </div>
  );
}

/**
 * 会停在哪一档没有下单动作的提示。
 *
 * 会话停止/未启动时执行器**本来就没有动作**，那不是「执行器不支持下单」；
 * 运行中缺动作只能是接入还没完成，页面会在动作目录到达时重画。
 */
function unavailablePromptOf(view: ExecutorSessionView): DockPromptReason {
  if (view.status === 'stopped' || view.status === 'failed') return 'stopped';
  if (view.status === 'created') return 'created';
  return 'restoring';
}

export function buildDockViews(input: {
  t?: Translate;
  view: ExecutorSessionView;
  ui: SessionUiState;
  onSubmitTicket(call: ActionCall): void;
  /** 当前 agent session；票据重挂的身份之一，切会话时回到各自的选择。 */
  readonly sessionId?: string;
  /** 选中执行器的标的清单还在读取：先给一句「正在读取」，别挂一张空标的的票。 */
  readonly instrumentsLoading?: boolean;
  readonly ticketSeed?: TicketSeed;
  onPositionAction?(position: PositionView, action: 'close' | 'protect'): void;
  onAmendOrder?(order: import('dsh-invest-executor-api').OrderView): void;
  /** 改单态里点取消：收起改单票，回到挂单列表。 */
  onCancelAmend?(): void;
  pickSymbol?(venue: string, current: string, kind: string): Promise<string | undefined>;
  loadOrderForm?: (accountId: string, ticker: string) => Promise<OrderForm | null>;
  loadOrderPreview?: (request: OrderFormPreviewRequest) => Promise<OrderFormPreview | null>;
  loadBook?: (venue: string, instrument: string, market: string) => Promise<readonly OrderBookLevel[]>;
  subscribeBook?: (venue: string, instrument: string, market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => () => void;
  subscribeTicker?: (venue: string, instrument: string, market: string, onTick: (tick: import('dsh-invest-executor-ui').TicketTicker) => void) => () => void;
  subscribeMarkPrice?: (venue: string, instrument: string, market: string, onPrice: (price: import('dsh-invest-executor-ui').TicketMarkPrice) => void) => () => void;
  subscribeFundingRate?: (venue: string, instrument: string, market: string, onRate: (rate: import('dsh-invest-executor-ui').TicketFundingRate) => void) => () => void;
  onOrderInstrumentChange?(next: { readonly executorId: string; readonly instrument: string; readonly instrumentRef?: InstrumentRef }): void;
  onOpenInstrument?(subject: OrderChartSubject): void;
}): DockViews {
  const t = input.t ?? LOCAL_TRANSLATE;
  const { view, ui } = input;
  let order: ReactNode = null;
  let orderKind: DockOrderKind = 'hidden';
  let orderPrompt: DockPromptReason | undefined;
  let orderSubject: OrderChartSubject | undefined;
  if (ui.collapsed) {
    orderKind = 'hidden';
  } else if (ui.selectedExecutorIds.length === 0) {
    orderKind = 'prompt'; orderPrompt = 'no-executor';
    order = promptOf(t, 'no-executor');
  } else if (ui.selectedExecutorIds.length > 1) {
    orderKind = 'prompt'; orderPrompt = 'multi-executor';
    order = promptOf(t, 'multi-executor');
  } else {
    const executorId = ui.selectedExecutorIds[0]!;
    // 同一执行器挂了多个账户时，不能默认向第一户下单。
    const accounts = view.accounts.filter((entry) => entry.executorId === executorId);
    const selected = accounts.filter((entry) => ui.selectedAccountIds.includes(entry.accountId));
    const ambiguous = accounts.length > 1 && selected.length !== 1;
    const action = view.actions.find((entry) => entry.name === 'order.place' && entry.available
      && entry.target.kind === 'executor' && entry.target.executorId === executorId
      && (accounts.length <= 1 || entry.target.accountId === selected[0]?.accountId));
    if (ambiguous || action === undefined) {
      const reason = ambiguous ? 'select-account' : unavailablePromptOf(view);
      orderKind = 'prompt'; orderPrompt = reason;
      order = promptOf(t, reason);
    } else if (input.instrumentsLoading === true) {
      orderKind = 'prompt'; orderPrompt = 'loading-instruments';
      order = promptOf(t, 'loading-instruments');
    } else {
      const accountId = action.target.kind === 'executor' ? action.target.accountId : undefined;
      const known: TicketInstrumentRow[] = [];
      for (const existing of view.orders) {
        if (existing.executorId !== executorId || existing.accountId !== accountId) continue;
        const symbol = existing.instrument?.ticker;
        if (symbol === undefined || symbol === '') continue;
        known.push({ symbol, ...(existing.instrument === undefined ? {} : { instrumentRef: existing.instrument }) });
      }
      for (const position of view.positions) {
        if (position.executorId !== executorId || position.accountId !== accountId) continue;
        const symbol = position.instrument.ticker;
        if (symbol === '') continue;
        known.push({ symbol, instrumentRef: position.instrument });
      }
      const capabilityInstruments = action.capabilities?.instruments ?? [];
      /*
       * 能力清单常常只是目录的一页（执行会话页取前 80 行），而持仓/挂单里的标的是
       * 事实：BTC/USDT 不在那一页时，平仓 seed 会匹配不到、票据回落到清单第一行，
       * 把一张 BTC 的卖单发成别的票。事实标的必须并进清单，图表 ticker 才不并。
       */
      const instruments: TicketInstrumentRow[] = capabilityInstruments.length > 0
        ? [...capabilityInstruments]
        : [];
      for (const row of known) {
        const index = instruments.findIndex((entry) => looseSymbolKey(entry.symbol) === looseSymbolKey(row.symbol));
        if (index < 0) {
          instruments.push(row);
        } else if (instruments[index]!.instrumentRef === undefined && row.instrumentRef !== undefined) {
          instruments[index] = { ...instruments[index]!, instrumentRef: row.instrumentRef };
        }
      }
      const rawSeed = input.ticketSeed?.executorId === executorId ? input.ticketSeed : undefined;
      /*
       * 图表给的 ticker 与 provider 的写法未必一样（`BTCUSDT` vs `BTC/USDT`）。按清单
       * 归一匹配，选清单里的那个；清单非空又匹配不到时不往清单里塞一条编出来的标的
       * —— 那正是「点进票据就选中一只执行器不认识的票」的来源。
       */
      let seeded = rawSeed === undefined ? undefined : declaredInstrumentOf(instruments, rawSeed.instrument);
      if (rawSeed !== undefined && seeded === undefined && instruments.length === 0) {
        instruments.push({ symbol: rawSeed.instrument });
        seeded = rawSeed.instrument;
      }
      const seed = rawSeed === undefined || seeded === undefined || seeded === rawSeed.instrument
        ? rawSeed
        : { ...rawSeed, instrument: seeded };
      const enriched = { ...action, capabilities: { ...action.capabilities, instruments } };
      const executor = view.executors.find((entry) => entry.executorId === executorId && entry.accountId === accountId);
      const account = view.accounts.find((entry) => entry.accountId === accountId);
      const subjectInstrument = seeded ?? instruments[0]?.symbol ?? '';
      const refOf = (symbol: string): InstrumentRef | undefined =>
        instruments.find((entry) => entry.symbol === symbol)?.instrumentRef;
      const subjectRef = refOf(subjectInstrument);
      orderSubject = {
        executorId,
        accountId: accountId ?? executor?.accountId ?? '',
        instrument: subjectInstrument,
        ...(subjectRef === undefined ? {} : { instrumentRef: subjectRef }),
        pluginId: executor?.pluginId ?? enriched.pluginId,
        venue: executor?.venue ?? enriched.pluginId,
        ...(executor?.marketType === undefined ? {} : { marketType: executor.marketType }),
      };
      const notifyInstrument = input.onOrderInstrumentChange === undefined
        ? undefined
        : (instrument: string, instrumentRef?: InstrumentRef): void => {
          input.onOrderInstrumentChange!({ executorId, instrument, ...(instrumentRef === undefined ? {} : { instrumentRef }) });
        };
      const openInstrument = input.onOpenInstrument === undefined
        ? undefined
        : (instrument: string): void => {
          const instrumentRef = refOf(instrument);
          input.onOpenInstrument!({ ...orderSubject!, instrument, ...(instrumentRef === undefined ? {} : { instrumentRef }) });
        };
      const notifyTicketInstrument = notifyInstrument === undefined
        ? undefined
        : (instrument: string): void => { notifyInstrument(instrument, refOf(instrument)); };
      /*
       * 标的目录是异步到的；把它拼进 key 会在目录到达时重挂票据，把用户刚在弹窗里
       * 选好的标的丢回目录第一行。执行器/品种/种子变化才需要重置。
       */
      const ticketKey = `${input.sessionId ?? ''}:${executorId}:${accountId ?? ''}:${enriched.pluginId}:${action.kind}:${seed?.nonce === undefined ? '' : String(seed.nonce)}`;
      if (executor !== undefined && account !== undefined) {
        orderKind = 'ticket';
        order = (
          <OrderFormFor
            key={ticketKey}
            t={t}
            view={view}
            {...(input.sessionId === undefined ? {} : { sessionId: input.sessionId })}
            executor={executor}
            account={account}
            action={enriched}
            instruments={instruments}
            positions={view.positions}
            {...(seed === undefined ? {} : { seed })}
            onSubmitTicket={input.onSubmitTicket}
            {...(input.loadOrderForm === undefined ? {} : { loadOrderForm: input.loadOrderForm })}
            {...(input.loadOrderPreview === undefined ? {} : { loadOrderPreview: input.loadOrderPreview })}
            {...(input.pickSymbol === undefined ? {} : { pickSymbol: input.pickSymbol })}
            {...(input.loadBook === undefined ? {} : { loadBook: input.loadBook })}
            {...(input.subscribeBook === undefined ? {} : { subscribeBook: input.subscribeBook })}
            {...(input.subscribeTicker === undefined ? {} : { subscribeTicker: input.subscribeTicker })}
            {...(input.subscribeMarkPrice === undefined ? {} : { subscribeMarkPrice: input.subscribeMarkPrice })}
            {...(input.subscribeFundingRate === undefined ? {} : { subscribeFundingRate: input.subscribeFundingRate })}
            {...(input.onCancelAmend === undefined ? {} : { onCancelAmend: input.onCancelAmend })}
            {...(notifyTicketInstrument === undefined ? {} : { onInstrumentChange: notifyTicketInstrument })}
            {...(openInstrument === undefined ? {} : { onOpenInstrument: openInstrument })}
          />
        );
      } else {
        orderKind = 'prompt'; orderPrompt = 'ticket-unavailable';
        order = promptOf(t, 'ticket-unavailable');
      }
    }
  }
  return {
    orderKind,
    ...(orderPrompt === undefined ? {} : { orderPrompt }),
    order,
    ...(orderSubject === undefined ? {} : { orderSubject }),
    positions: positionRows(view, ui, t, input.onPositionAction),
    orders: orderRows(view, ui, t, input.onSubmitTicket, input.onAmendOrder),
  };
}

