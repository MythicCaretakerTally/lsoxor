// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ActionCall, ActionListing, ActionTarget, ExecutorMode } from 'dsh-invest-executor';
import { positionValuationOf } from 'dsh-invest-executor';
export type { ActionCall } from 'dsh-invest-executor';
import type {
  ClockSchedule,
  ComposedAccount,
  ExecutorEvent,
  ExecutorSessionHeader,
  SessionInstrument,
} from 'dsh-invest-executor-session-format';
import type { ExecutorSessionSnapshot, InstrumentRef, OrderKind } from 'dsh-invest-executor-session-projection';
export type { InstrumentRef } from 'dsh-invest-executor-session-projection';
import { actionFactsOf, type ActionFact } from './action-facts.ts';
import { EMPTY_SCHEDULER, schedulerFactsOf, schedulerStateOf, type SchedulerState } from './scheduler-facts.ts';

export type ExecutorSessionStatus = 'created' | 'running' | 'stopped' | 'failed';
export type ActionActor = ActionCall['actor'];
export type ActionAdmission = ActionCall['admission'];

export type { ActionCapabilities } from 'dsh-invest-executor';
export type {
  ExecutorText, OrderForm, OrderFormEntry, OrderFormField, OrderFormFeed, OrderFormPreview,
  OrderFormPreviewRequest, OrderFormPrice, OrderFormQuantity, OrderFormSettlement,
} from 'dsh-invest-executor';

export type ActionListingWithCapabilities = ActionListing;

export interface ExecutorView {
  readonly executorId: string;
  readonly pluginId: string;
  readonly kind: string;
  readonly mode: ExecutorMode;
  readonly accountId: string;
  readonly venue: string;
  readonly health: 'ok' | 'degraded';
  /**
   * 执行器自带的市场身份（`TradingExecutor.marketType`：`spot` / `linear-usdt`…）。
   *
   * 读视图时从注册表注入；执行器不在注册表时缺席，票据因此不订盘口。
   */
  readonly marketType?: string;
}

export interface AccountView {
  readonly accountId: string;
  readonly executorId: string;
  readonly label: string;
  readonly mode: ExecutorMode;
  readonly venue: string;
  /**
   * 建会话时声明的标的（header 的出生名单）。
   *
   * 票据的默认标的一直取自目录；目录冷启动/未索引时名单为空，票据会默选到一个
   * 本市场不存在的标的，盘口订阅静默无帧。账户自带的这份名单永远属于本执行器
   * 的市场，可以给默认值兜底。
   */
  readonly instruments?: readonly SessionInstrument[];
  readonly equity: string | null;
  readonly currency: string | null;
  /** 现金账户的现金。 */
  readonly cash?: string;
  /** 现金账户的可用现金（扣掉挂单冻结）。 */
  readonly availableCash?: string;
  /** 购买力（券商口径，可能含融资额度；不等于可用现金）。 */
  readonly buyingPower?: string;
  /** 已冻结现金。 */
  readonly frozenCash?: string;
  /** 已用保证金。 */
  readonly margin?: string;
  /** 维持保证金。 */
  readonly maintenanceMargin?: string;
  /** 未实现盈亏（账户币种）。 */
  readonly unrealizedPnl?: string;
  /** 已实现盈亏（账户币种）。 */
  readonly realizedPnl?: string;
  /** 当日盈亏（账户币种）。 */
  readonly dayPnl?: string;
  /** 风险率（交易所口径原样）。 */
  readonly riskRatio?: string;
  /**
   * 会话冻结的起始资金（只从 header 来：paper 是创建时填的现金，live/testnet 没有）。
   *
   * 页面用它算「起始权益 / 收益率」；账户汇总接口的同一字段也只读 header 的
   * `initialCash`，所以视图里带上它之后，页面不必再为这几项多发一次 HTTP。
   */
  readonly initialCash?: number;
  /**
   * 衍生品账户的杠杆/保证金模式/持仓模式，只从 header 的出生事实来。
   * live/testnet 的账户配置在建会话时被写进 header；没有写就是执行器沿用
   * 交易所现状，界面不要拿 `maxLeverage` 或别的字段猜。
   */
  readonly leverage?: number;
  readonly marginMode?: 'cross' | 'isolated';
  readonly positionMode?: 'one-way' | 'hedge';
}

export interface ActionView extends ActionListingWithCapabilities {
  readonly available: boolean;
  readonly kind: string;
  readonly pluginId: string;
  readonly mode: ExecutorMode;
}

export interface InboxView {
  readonly actionId: string;
  readonly name: string;
  readonly target: ActionTarget;
  readonly status: 'pending' | 'claimed' | 'settled';
  readonly result?: 'accepted' | 'rejected' | 'unknown';
  /** 被拒的码/说明；人处理待审批时不必再翻事件日志。 */
  readonly reason?: string;
  /** 执行器回执里的具体原因（`data.message`）。 */
  readonly message?: string;
  readonly actor: ActionActor;
  readonly admission: ActionAdmission;
  readonly mode: ExecutorMode;
  readonly kind: string;
  readonly pluginId: string;
  readonly executorId?: string;
  readonly accountId?: string;
  readonly time: number;
  readonly rationale?: string;
}

export interface OrderView {
  readonly clientOrderId: string;
  readonly executorId: string;
  readonly accountId: string;
  readonly mode: ExecutorMode;
  readonly status: string;
  readonly qty: string;
  readonly price: string;
  readonly filledQty?: string;
  readonly venueOrderId?: string;
  /** 最近一次改单前的数量 / 价格（改单成功后写入）；界面用它们展示改动摘要。 */
  readonly previousQty?: string;
  readonly previousPrice?: string;
  /** 结构化标的；标识、组合与跳转都读它。 */
  readonly instrument?: InstrumentRef;
  readonly side?: 'buy' | 'sell';
  readonly orderType?: string;
  readonly kind?: OrderKind;
  readonly reduceOnly?: boolean;
  readonly leverage?: number;
  readonly time?: number;
  readonly source?: 'session' | 'external' | 'reconciled';
}

export interface FillView {
  readonly fillId: string;
  readonly orderId?: string;
  readonly executorId: string;
  readonly accountId: string;
  readonly mode: ExecutorMode;
  readonly qty: string;
  readonly price: string;
  /** 执行器给出的报价币成交额。 */
  readonly notional?: string;
  readonly fee?: string;
  /** 结构化标的；组合与跳转都读它。 */
  readonly instrument?: InstrumentRef;
  readonly side?: 'buy' | 'sell';
  readonly source: 'session' | 'external' | 'reconciled';
  readonly time?: number;
  readonly seq?: number;
}

export interface PositionView {
  readonly executorId: string;
  readonly accountId: string;
  readonly instrument: InstrumentRef;
  readonly mode: ExecutorMode;
  readonly qty: string;
  readonly avg: string;
  readonly mark?: string;
  readonly unrealizedPnl?: string;
  readonly notional?: string;
  /**
   * 执行器/交易所给出的强平价。缺席表示这个场所不提供，不是 0；
   * 0 也不写（Binance 用 0 表示「没有强平风险」）。
   */
  readonly liquidationPrice?: string;
  /** 这个仓位的杠杆倍数；执行器没给就缺席，不要用账户的 maxLeverage 冒充。 */
  readonly leverage?: number;
  /** 这个仓位的保证金模式；没有就沿用账户级 header。 */
  readonly marginMode?: 'cross' | 'isolated';
  /** 仓位保证金，按结算币。 */
  readonly margin?: string;
  /** 未实现盈亏 / 保证金，带方向。 */
  readonly marginReturn?: string;
  /** 现金账户的可卖数量（已扣 T+1 与挂单冻结）。 */
  readonly sellable?: string;
  /** 今天买入、受 T+1 锁定、不能卖的数量。 */
  readonly todayQty?: string;
  /** 被挂着的卖单冻结的数量。 */
  readonly frozenQty?: string;
}

export interface PortfolioSlice {
  readonly executorId: string;
  readonly accountId: string;
  /** 执行模式；paper 的 accountId 是本次会话生成的，界面不该拿它当账户名。 */
  readonly mode: ExecutorMode;
  readonly currency: string | null;
  readonly equity: string | null;
  readonly unrealizedPnl: string;
  readonly exposure: string;
}

export interface PortfolioView {
  readonly asOfSeq: number;
  readonly currency: string;
  readonly equity: string;
  readonly unrealizedPnl: string;
  readonly exposure: string;
  readonly openOrders: number;
  readonly pendingApprovals: number;
  readonly byAccount: readonly PortfolioSlice[];
}

export interface ApprovalView {
  readonly actionId: string;
  readonly target: ActionTarget;
  readonly order?: string;
  /** 审批对应的结构化订单（拟下单）；有 provider OrderCard 时用它渲染。 */
  readonly orderView?: OrderView;
  readonly notional?: string;
  readonly reason?: string;
  readonly remainingMs: number;
  readonly policy: string;
  readonly outcome?: 'approved' | 'rejected' | 'timeout';
  readonly decidedBy?: string;
  readonly decisionSource?: string;
  readonly deadline?: number;
}

export interface ReconcileView {
  readonly status: 'drift' | 'resolved';
  readonly driftId: string;
  readonly decision: 'adopt' | 'ignore' | 'halt' | 'escalate';
  readonly policyId: string;
  readonly executorId?: string;
  readonly accountId?: string;
  readonly diff: readonly { readonly field: string; readonly local: string; readonly external: string }[];
  /**
   * 差异种类：`missing-order` / `external-order` / `external-position` / `venue-mismatch`。
   *
   * 界面靠它把「本地 = 单号、交易所 = missing」翻成人话；旧日志没有这个字段。
   */
  readonly driftClass?: string;
  /** 持仓差异的标的；挂单差异由消费方拿本地单号去订单里找。 */
  readonly instrument?: InstrumentRef;
  /** 差异第一次被发现的时刻；卡片正文的时间是最近一次事件，不是它。 */
  readonly detectedAt?: number;
  readonly outstanding?: boolean;
  readonly resolvedBy?: string;
  readonly seq: number;
}

export interface SubscriptionView {
  readonly subscriptionId: string;
  readonly agentSessionId: string;
  readonly kind: string;
  readonly key: unknown;
  readonly status: 'pending' | 'open' | 'closed';
  readonly requestedAt: number;
  readonly openedAt?: number;
  readonly closedAt?: number;
}

export interface InjectView {
  readonly injectionId: string;
  readonly subscriptionId: string;
  readonly agentSessionId: string;
  readonly source: { readonly kind: string; readonly key: string };
  readonly messageId: string;
  readonly status: 'prepared' | 'sent' | 'delivered' | 'failed';
  readonly agentSeq?: number;
  readonly reason?: string;
  readonly preparedAt: number;
}

export type ClockScheduleKind = 'every' | 'cron' | 'rrule';

/** 调度参数；详情弹层要显示具体周期/表达式，不能只给 kind。 */
export type ClockScheduleView =
  | { readonly kind: 'every'; readonly everyMs: number }
  | { readonly kind: 'cron'; readonly expression: string; readonly timeZone: string }
  | { readonly kind: 'rrule'; readonly rrule: string };

export interface ClockView {
  readonly status: 'idle' | 'running' | 'stopped';
  readonly scheduleKind: ClockScheduleKind | null;
  readonly schedule?: ClockScheduleView;
  readonly nextAt: number | null;
  readonly lastTickAt: number | null;
  readonly lastCause: 'schedule' | 'bar' | 'restart' | 'manual' | null;
  readonly coalescedCount: number;
  readonly barCount: number;
}

export interface ActivityEventView {
  readonly seq: number;
  readonly time: number;
  readonly type: string;
  readonly data: unknown;
}

/**
 * 诊断用的原始事件读取参数（不是 activity 那条展示通道）。
 *
 * 默认只回尾页；`types` 是精确名或 `order/*` 这类前缀；`includeData:false`
 * 只回信封（seq/type/time），供先看清单再决定读哪段。
 */
export interface ExecutorEventRequest {
  /** 起点（含）；省略时按 toSeq/limit 取尾页。 */
  readonly fromSeq?: number;
  /** 终点（含）；省略时取日志末条。 */
  readonly toSeq?: number;
  /** 最多几条；缺省 50，上限 200。 */
  readonly limit?: number;
  /** 只保留这些 type；`foo/*` 按前缀匹配。省略 = 全部。 */
  readonly types?: readonly string[];
  /** 是否带 `data`；缺省 true。 */
  readonly includeData?: boolean;
}

/** 一条诊断事件；`data` 已脱敏（`action/call.args` 永远不出现）。 */
export interface ExecutorEventView {
  readonly seq: number;
  readonly type: string;
  readonly time: number;
  readonly data?: unknown;
}

export interface ExecutorEventPage {
  readonly executorSessionId: string;
  /** 读这一页时的日志末条 seq。 */
  readonly asOfSeq: number;
  readonly firstSeq: number;
  readonly lastSeq: number;
  readonly events: readonly ExecutorEventView[];
}

export interface ExecutorSessionSummaryView {
  readonly executorSessionId: string;
  readonly createdAt: number;
  readonly lastSeq: number;
  readonly title?: string;
  readonly status?: ExecutorSessionStatus;
  readonly strategyId?: string;
  /** 第一执行器的 mode；列表的「类型」列用。 */
  readonly mode?: 'paper' | 'live' | 'testnet' | 'backtest';
  /** 冻结的风控模式。 */
  readonly riskRuleId?: string;
  /** link/agent 的会话 id（按 opened 顺序），以及执行会话所属策略挂载的会话。 */
  readonly sessionIds?: readonly string[];
  /** header 里声明的账户 id。 */
  readonly accountIds?: readonly string[];
  /** 首次 running 的时间。 */
  readonly startedAt?: number;
}

export interface ExecutorSessionLinkView {
  readonly status: 'none' | 'linked' | 'broken';
  /**
   * 仍连着的全部 agent session（按 opened 顺序）。
   *
   * 一个执行会话本来就有 N 个平等操作者；标题末尾的「已连接」要能列出并跳到每一条。
   * 缺席 = 空。
   */
  readonly sessionIds?: readonly string[];
}

export interface ExecutorReconcileReport {
  readonly checked: number;
  readonly drift: number;
  readonly resolved: number;
  readonly failed: number;
}

/** 一条回测结果落成终态 Executor Session 的输入；不经过执行器下单链。 */
export interface ExecutorBacktestCreateInput {
  readonly name: string;
  readonly strategyId?: string;
  readonly engineId: string;
  readonly initialCash: number;
  readonly finalEquity: number;
  readonly pnl: number;
  readonly pnlPct: number;
  readonly maxDrawdownPct: number;
  readonly instrument?: SessionInstrument;
  readonly trades?: readonly {
    readonly side: 'buy' | 'sell';
    readonly time: number;
    readonly price: number;
    readonly qty: number;
    readonly fee: number;
  }[];
}

/** 创建会话要的账户出生事实；`instruments` 缺省为空（订阅不改变出生名单）。 */
export interface ExecutorSessionAccountInput {
  readonly executorId: string;
  readonly pluginId: string;
  readonly kind: string;
  readonly mode: ExecutorMode;
  readonly venue: string;
  readonly accountId: string;
  readonly accountRef: string;
  readonly instruments?: readonly SessionInstrument[];
  readonly initialCash?: number;
  readonly leverage?: number;
  readonly marginMode?: 'cross' | 'isolated';
  readonly positionMode?: 'one-way' | 'hedge';
}

/**
 * 创建一条会话的输入。宿主负责把这里的事实组装成 header（agents、strategy、
 * scheduler/risk policy 与 generation 都是宿主的默认值，不是客户端知识）。
 */
export interface ExecutorSessionCreateInput {
  /** 省略时由宿主生成（agent 不需要自己编 id）。 */
  readonly sessionId?: string;
  readonly accounts: readonly ExecutorSessionAccountInput[];
  readonly by?: string;
  readonly timezone?: string;
  /** 创建它的 agent session；写进 header.agents。 */
  readonly agentSessionId?: string;
  /** 创建它的策略；写进 header.strategy。 */
  readonly strategyId?: string;
  /** 会话目的；缺省是普通执行会话，`live` 是工作区级实盘会话。 */
  readonly purpose?: 'strategy' | 'live';
  readonly scheduler?: ClockSchedule;
  readonly riskMode?: string;
  readonly policies?: Readonly<Record<string, { readonly version: number; readonly value: unknown }>>;
}

export type ExecutorTurnStatus = 'open' | 'closed' | 'error' | 'aborted' | 'interrupted';

export interface ExecutorTurnView {
  readonly turn: number;
  /** Turn header anchor: the scheduler tick that opens this Turn. */
  readonly anchorSeq: number;
  /** Actual cycle/start seq. */
  readonly turnSeq: number;
  /** tickSeq from cycle/start; absent when the log cannot pair it. */
  readonly tickSeq: number | null;
  readonly endSeq?: number;
  readonly time: number;
  /** cycle/end 落下的时刻；进行中的 Turn 没有。 */
  readonly endTime?: number;
  /** cycle/end 报告的步数；进行中的 Turn 与旧日志没有。 */
  readonly steps?: number;
  readonly status: ExecutorTurnStatus;
  readonly reason?: string;
}

export interface ExecutorHistoryWindow {
  readonly firstSeq: number;
  readonly hasMore: boolean;
  readonly totalEvents: number;
  readonly loadedEvents: number;
}

export interface AttentionView {
  readonly kind: 'approval' | 'drift' | 'inject';
  readonly id: string;
  readonly since: number;
  readonly actionId?: string;
}

export interface ConnectivityView {
  readonly scheduler: 'running' | 'stopped' | 'unknown';
  readonly venue: 'ok' | 'error' | 'unknown';
  readonly watch: 'open' | 'closed' | 'unknown';
}

/** 冻结的风控策略：出生时写进 header，之后改策略不影响这条会话。 */
export interface ExecutorSessionPolicyView {
  /** 选中的风控规则（`full-access` / `human-approval` / 插件规则）。 */
  readonly mode: string;
  /** 硬上限原文；`symbolAllowlist` 是结构化标的。 */
  readonly limits: Readonly<Record<string, unknown>>;
}

export interface ExecutorSessionView {
  readonly executorSessionId: string;
  readonly asOfSeq: number;
  readonly status: ExecutorSessionStatus;
  readonly title: string;
  readonly clock: ClockView;
  readonly accounts: readonly AccountView[];
  readonly executors: readonly ExecutorView[];
  readonly actions: readonly ActionView[];
  readonly inbox: readonly InboxView[];
  readonly orders: readonly OrderView[];
  readonly fills: readonly FillView[];
  readonly positions: readonly PositionView[];
  readonly portfolio: PortfolioView;
  readonly approvals: readonly ApprovalView[];
  readonly reconcile: readonly ReconcileView[];
  readonly subscriptions: readonly SubscriptionView[];
  readonly injects: readonly InjectView[];
  readonly attention: readonly AttentionView[];
  readonly connectivity: ConnectivityView;
  readonly link: ExecutorSessionLinkView;
  /** 这条会话冻结的风控策略；下单前按它自查限额与白名单。 */
  readonly policy?: ExecutorSessionPolicyView;
  /** 日志里的展示事件序列；对话/轨迹的事实源。 */
  readonly activity: readonly ActivityEventView[];
  /** 完整日志里的 Turn 轮廓；TurnNavigator 需要在未加载页时仍知道目标 seq。 */
  readonly turns?: readonly ExecutorTurnView[];
  /** activity 窗口在完整事件日志里的位置；老 fixture 可缺省。 */
  readonly history?: ExecutorHistoryWindow;
}

export class ExecutorApiError extends Error {
  constructor(readonly code: 'not-found' | 'missing-target' | 'bad-body' | 'foreign-action-target' | 'bad-from-seq' | 'bad-to-seq', message: string) {
    super(`${code}: ${message}`);
    this.name = 'ExecutorApiError';
  }
}

/* ------------------------------------------------------------------ */
/* 从日志折叠出的 view                                                  */
/* ------------------------------------------------------------------ */

function plain(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** 线上/日志里的结构字段；缺 venue 或 ticker 时当作没有。 */
function instrumentOf(value: unknown): InstrumentRef | undefined {
  const row = plain(value);
  if (row === undefined) return undefined;
  const venue = textOf(row['venue']);
  const ticker = textOf(row['ticker']);
  if (venue === undefined || ticker === undefined) return undefined;
  const market = textOf(row['market']);
  return { venue, ticker, ...(market === undefined ? {} : { market }) };
}

function decimalOf(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value)) return value;
  return '';
}

// 输入都是有限数的十进制表示，可能含科学计数法。对齐小数位后求和，最后才舍入。
function sumAmounts(values: readonly (string | null | undefined)[], digits?: number): string {
  let total = 0n;
  let scale = 0;
  for (const value of values) {
    if (!value) return '';
    const [mantissa, exp = '0'] = value.split('e');
    const [whole, fraction = ''] = mantissa!.split('.');
    const places = fraction.length - Number(exp);
    const next = Math.max(scale, places);
    total = total * 10n ** BigInt(next - scale) + BigInt(whole! + fraction) * 10n ** BigInt(next - places);
    scale = next;
  }
  const precision = digits ?? scale;
  const divisor = 10n ** BigInt(Math.max(0, scale - precision));
  const magnitude = (total < 0n ? -total : total) * 10n ** BigInt(Math.max(0, precision - scale));
  const rounded = (magnitude + divisor / 2n) / divisor;
  const sign = total < 0n && rounded !== 0n ? '-' : '';
  const text = String(rounded).padStart(precision + 1, '0');
  if (precision === 0) return sign + text;
  const result = sign + text.slice(0, -precision) + '.' + text.slice(-precision);
  return digits === undefined ? result.replace(/0+$/, '').replace(/\.$/, '') : result;
}

function numberField(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** opaque JSON 的展示文本：对象摊成 JSON，不做结构猜测。 */
function displayText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null || value === undefined) return '';
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

/**
 * 给 header 里缺 `venue` / `pluginId` 的账户补上注册表里的行情身份。
 *
 * 旧 provider 的执行器没有声明 `venue`，那时建下的会话把空串写进了 header；
 * header 是出生事实、不改写，所以读侧用执行器注册表补。补回来的身份同时供
 * 票据选型（`pluginId`）与目录/盘口订阅（`venue`）使用。
 * @param entry - header 里的账户。
 * @param venueOf - 执行器 id → 它自带的 venue。
 * @returns 可能补全过的账户；字段本来就齐时原样返回。
 */
function hydrateAccount(
  entry: ComposedAccount,
  venueOf: ((executorId: string) => string | undefined) | undefined,
): ComposedAccount {
  const fallback = entry.venue.trim() === '' ? (venueOf?.(entry.executorId)?.trim() ?? '') : '';
  const venue = fallback === '' ? entry.venue : fallback;
  const pluginId = entry.pluginId.trim() === '' ? venue : entry.pluginId;
  return venue === entry.venue && pluginId === entry.pluginId ? entry : { ...entry, venue, pluginId };
}

function accountRefOf(
  accounts: readonly ComposedAccount[],
  target: ActionTarget,
): ComposedAccount | undefined {
  if (target.kind !== 'executor') return undefined;
  return accounts.find((entry) =>
    entry.executorId === target.executorId && entry.accountId === target.accountId);
}

function accountOf(
  entry: ComposedAccount,
  marketTypeOf: ((executorId: string) => string | undefined) | undefined,
): ExecutorView {
  const marketType = marketTypeOf?.(entry.executorId);
  return {
    executorId: entry.executorId,
    pluginId: entry.pluginId,
    kind: entry.kind,
    mode: entry.mode,
    accountId: entry.accountId,
    venue: entry.venue,
    health: 'ok',
    ...(marketType === undefined ? {} : { marketType }),
  };
}

function scheduleFromHeader(header: ExecutorSessionHeader): ClockSchedule | undefined {
  const value = plain(header.policies['scheduler']?.value);
  if (value === undefined) return undefined;
  const kind = value['kind'];
  if (kind === 'every' && typeof value['everyMs'] === 'number') return { kind: 'every', everyMs: value['everyMs'] };
  if (kind === 'cron' && typeof value['expression'] === 'string' && typeof value['timeZone'] === 'string') {
    return { kind: 'cron', expression: value['expression'], timeZone: value['timeZone'] };
  }
  if (kind === 'rrule' && typeof value['rrule'] === 'string') return { kind: 'rrule', rrule: value['rrule'] };
  return undefined;
}

interface BookBalance {
  currency: string | null;
  cash: string | null;
  equity: string | null;
  availableCash?: string | null;
  buyingPower?: string | null;
  frozenCash?: string | null;
  margin?: string | null;
  maintenanceMargin?: string | null;
  unrealizedPnl?: string | null;
  realizedPnl?: string | null;
  dayPnl?: string | null;
  riskRatio?: string | null;
}

/** book/snapshot 的仓位/余额是本仓写入的已知形状（adapter 侧），坏行只丢自己。 */
interface BookFacts {
  readonly positions: readonly PositionView[];
  readonly balances: ReadonlyMap<string, BookBalance>;
  /** 有快照但没有完整仓位列表时记 null；空列表记 0。 */
  readonly positionCounts: ReadonlyMap<string, number | null>;
}

function bookOf(
  snapshot: ExecutorSessionSnapshot,
  accounts: readonly ComposedAccount[],
  marketTypeOf: ExecutorSessionViewInput['executorMarketTypeOf'],
): BookFacts {
  /*
   * 一条会话可以有多个账户（实盘会话同时挂现货与永续）。只读 `snapshot.book`
   * 会把最后写入的那一个账户当成全部，其他账户的持仓在对账里就成了「本地没有」。
   */
  const books = snapshot.books === undefined
    ? (snapshot.book === undefined ? [] : [snapshot.book])
    : Object.values(snapshot.books);
  const positions: PositionView[] = [];
  const balances = new Map<string, BookBalance>();
  const positionCounts = new Map<string, number | null>();
  for (const book of books) {
    const account = accounts.find((entry) => entry.accountId === book.accountId && entry.executorId === book.executorId);
    if (account === undefined) continue;
    const rows = Array.isArray(book.positions) ? book.positions : undefined;
    positionCounts.set(book.accountId, rows?.length ?? null);
    for (const row of rows ?? []) {
      const position = plain(row);
      if (position === undefined) continue;
      const instrument = instrumentOf(position['instrument']);
      if (instrument === undefined) continue;
      const qty = numberField(position['qty']);
      const avg = numberField(position['avg']);
      const mark = numberField(position['mark']) ?? numberField(position['markPrice']);
      // 反向合约的 qty 是张数，notional 是报价币面值，浮盈用结算币表示。
      const market = instrument.market ?? marketTypeOf?.(book.executorId);
      const inverse = market?.startsWith('inverse-');
      const reported = numberField(position['notional']);
      const notional = inverse
        ? (reported === 0 ? undefined : reported)
        : reported ?? (qty === undefined || mark === undefined || mark <= 0 ? undefined : numberField(qty * mark));
      const liquidationPrice = numberField(position['liquidationPrice']);
      const leverage = numberField(position['leverage']);
      const valuation = qty !== undefined && avg !== undefined && mark !== undefined
        ? positionValuationOf({
          instrument: { ...instrument, ...(market === undefined ? {} : { market }) },
          qty,
          avg,
          mark,
          ...(notional === undefined ? {} : { notional }),
          ...(leverage === undefined ? {} : { leverage }),
        })
        : {};
      const unrealized = numberField(valuation.unrealizedPnl);
      const sellable = numberField(position['sellable']);
      const todayQty = numberField(position['today']);
      const frozenQty = numberField(position['frozen']);
      const marginMode = position['marginMode'] === 'isolated'
        ? 'isolated' as const
        : position['marginMode'] === 'cross' ? 'cross' as const : undefined;
      positions.push({
        executorId: book.executorId,
        accountId: book.accountId,
        instrument: market === undefined ? instrument : { ...instrument, market },
        mode: account.mode,
        qty: decimalOf(position['qty']),
        avg: decimalOf(position['avg']),
        ...(mark === undefined ? {} : { mark: String(mark) }),
        ...(notional === undefined ? {} : { notional: String(notional) }),
        ...(unrealized === undefined ? {} : { unrealizedPnl: String(unrealized) }),
        ...(liquidationPrice === undefined || liquidationPrice <= 0 ? {} : { liquidationPrice: String(liquidationPrice) }),
        ...(leverage === undefined || leverage <= 0 ? {} : { leverage }),
        ...(marginMode === undefined ? {} : { marginMode }),
        ...(valuation.margin === undefined ? {} : { margin: String(valuation.margin) }),
        ...(valuation.marginReturn === undefined ? {} : { marginReturn: String(valuation.marginReturn) }),
        ...(sellable === undefined ? {} : { sellable: String(Math.max(0, sellable)) }),
        ...(todayQty === undefined ? {} : { todayQty: String(Math.max(0, todayQty)) }),
        ...(frozenQty === undefined ? {} : { frozenQty: String(Math.max(0, frozenQty)) }),
      });
    }
    const raw = plain(book.balances);
    if (raw !== undefined) {
      const money = (key: string): string | null => decimalOf(numberField(raw[key])) || null;
      balances.set(book.accountId, {
        currency: textOf(raw['currency'])?.trim() || null,
        cash: money('cash'),
        equity: money('equity'),
        availableCash: money('availableCash'),
        buyingPower: money('buyingPower'),
        frozenCash: money('frozenCash'),
        margin: money('margin'),
        maintenanceMargin: money('maintenanceMargin'),
        unrealizedPnl: money('unrealizedPnl'),
        realizedPnl: money('realizedPnl'),
        dayPnl: money('dayPnl'),
        riskRatio: money('riskRatio'),
      });
    }
  }
  return { positions, balances, positionCounts };
}

/** 一条 `action/call` 里的下单参数 → 审批卡上的拟下单行；只读，不写入任何事实。 */
function approvalOrderView(
  action: ActionFact,
  approvalId: string,
  fallbackMode: ExecutorMode,
): OrderView | undefined {
  if (action.target.kind !== 'executor') return undefined;
  const args = plain(action.args);
  const instrument = instrumentOf(args?.['instrument']);
  const side = args?.['side'];
  if (instrument === undefined || (side !== 'buy' && side !== 'sell')) return undefined;
  const type = args?.['type'] ?? args?.['orderType'];
  return {
    clientOrderId: approvalId,
    executorId: action.target.executorId,
    accountId: action.target.accountId,
    mode: fallbackMode,
    status: 'intent',
    qty: decimalOf(args?.['qty']) || '0',
    price: decimalOf(args?.['price']),
    instrument,
    side,
    ...(typeof type === 'string' && type !== '' ? { orderType: type } : {}),
    ...(typeof args?.['reduceOnly'] === 'boolean' ? { reduceOnly: args['reduceOnly'] } : {}),
    ...(typeof args?.['leverage'] === 'number' ? { leverage: args['leverage'] } : {}),
    time: action.time,
  };
}

export interface ExecutorSessionViewInput {
  readonly executorSessionId: string;
  readonly header: ExecutorSessionHeader;
  readonly snapshot: ExecutorSessionSnapshot;
  /** 完整日志；与 eventTimes/actionFacts/scheduler 互斥，后三者给了就不再折它。 */
  readonly events?: readonly ExecutorEvent[];
  readonly eventTimes?: ReadonlyMap<number, number>;
  readonly actionFacts?: ReadonlyMap<string, ActionFact>;
  readonly scheduler?: SchedulerState;
  readonly actions: readonly ActionListingWithCapabilities[];
  readonly now: number;
  readonly labels?: Readonly<Record<string, string>>;
  readonly executorHealth?: Readonly<Record<string, 'ok' | 'degraded'>>;
  /** 执行器 id → 它自带的市场身份；视图不落盘，每次投影现取。 */
  readonly executorMarketTypeOf?: (executorId: string) => string | undefined;
  /**
   * 执行器 id → 它的行情 venue。只在 header 的 `venue` 为空时使用（旧 provider
   * 没有声明 venue，那时的会话把空串写进了出生事实），补上后票据才能选对 provider
   * UI、目录与盘口订阅才有 venue。
   */
  readonly executorVenueOf?: (executorId: string) => string | undefined;
  /** 执行器 id → 记账币；账户还没有 book 快照时用它给 currency 兜底。 */
  readonly executorSettleCurrencyOf?: (executorId: string) => string | undefined;
  readonly activity?: readonly ActivityEventView[];
  readonly turns?: readonly ExecutorTurnView[];
  readonly history?: ExecutorHistoryWindow;
}

export function createExecutorSessionView(input: ExecutorSessionViewInput): ExecutorSessionView {
  const { header, snapshot } = input;
  const eventTimes = input.eventTimes ?? new Map((input.events ?? []).map((event) => [event.seq, event.at]));
  const book = bookOf(snapshot, header.accounts, input.executorMarketTypeOf);
  const actionsFacts = input.actionFacts ?? actionFactsOf(input.events ?? []);
  const modeOf = (target: ActionTarget): ExecutorMode => target.kind === 'executor'
    ? header.accounts.find((entry) => entry.executorId === target.executorId && entry.accountId === target.accountId)?.mode ?? 'paper'
    : 'paper';

  const riskPolicy = plain(header.policies['risk']?.value);
  const policy: ExecutorSessionPolicyView | undefined = riskPolicy === undefined
    ? undefined
    : {
      mode: typeof riskPolicy['mode'] === 'string' ? riskPolicy['mode'] : 'full-access',
      limits: plain(riskPolicy['limits']) ?? {},
    };

  const accountEntries = header.accounts.map((entry) => hydrateAccount(entry, input.executorVenueOf));
  const executors = accountEntries.map((entry) => accountOf(entry, input.executorMarketTypeOf));
  /* 账户级设置（保证金/持仓模式）是出生后的事实：header 只记出生那一刻，之后由 account/config 事件覆盖。 */
  const accountConfig = new Map<string, { marginMode?: 'cross' | 'isolated'; positionMode?: 'one-way' | 'hedge' }>();
  for (const event of input.events ?? []) {
    if (event.type !== 'account/config') continue;
    const data = event.data as { accountId?: unknown; marginMode?: unknown; positionMode?: unknown };
    if (typeof data.accountId !== 'string') continue;
    const previous = accountConfig.get(data.accountId);
    accountConfig.set(data.accountId, {
      ...previous,
      ...(data.marginMode === 'cross' || data.marginMode === 'isolated' ? { marginMode: data.marginMode } : {}),
      ...(data.positionMode === 'one-way' || data.positionMode === 'hedge' ? { positionMode: data.positionMode } : {}),
    });
  }
  const accounts: AccountView[] = accountEntries.map((entry) => {
    const projected = snapshot.accountConfigs?.[entry.accountId];
    const config = projected ?? accountConfig.get(entry.accountId);
    const marginMode = config?.marginMode ?? entry.marginMode;
    const positionMode = config?.positionMode ?? entry.positionMode;
    const balance = book.balances.get(entry.accountId);
    const initial = entry.mode === 'paper' && !book.positionCounts.has(entry.accountId);
    return {
      accountId: entry.accountId,
      executorId: entry.executorId,
      label: input.labels?.[entry.executorId] ?? `${entry.pluginId}/${entry.kind}`,
      mode: entry.mode,
      venue: entry.venue,
      ...(entry.instruments.length === 0 ? {} : { instruments: [...entry.instruments] }),
      equity: balance?.equity ?? (initial && entry.initialCash !== undefined ? decimalOf(entry.initialCash) : null),
      currency: balance?.currency ?? (input.executorSettleCurrencyOf?.(entry.executorId)?.trim() || null),
      ...(balance?.cash === undefined || balance.cash === null ? {} : { cash: balance.cash }),
      ...(balance?.availableCash === undefined || balance.availableCash === null ? {} : { availableCash: balance.availableCash }),
      ...(balance?.buyingPower === undefined || balance.buyingPower === null ? {} : { buyingPower: balance.buyingPower }),
      ...(balance?.frozenCash === undefined || balance.frozenCash === null ? {} : { frozenCash: balance.frozenCash }),
      ...(balance?.margin === undefined || balance.margin === null ? {} : { margin: balance.margin }),
      ...(balance?.maintenanceMargin === undefined || balance.maintenanceMargin === null ? {} : { maintenanceMargin: balance.maintenanceMargin }),
      ...(balance?.unrealizedPnl === undefined || balance.unrealizedPnl === null ? {} : { unrealizedPnl: balance.unrealizedPnl }),
      ...(balance?.realizedPnl === undefined || balance.realizedPnl === null ? {} : { realizedPnl: balance.realizedPnl }),
      ...(balance?.dayPnl === undefined || balance.dayPnl === null ? {} : { dayPnl: balance.dayPnl }),
      ...(balance?.riskRatio === undefined || balance.riskRatio === null ? {} : { riskRatio: balance.riskRatio }),
      ...(entry.initialCash === undefined ? {} : { initialCash: entry.initialCash }),
      ...(entry.leverage === undefined ? {} : { leverage: entry.leverage }),
      ...(marginMode === undefined ? {} : { marginMode }),
      ...(positionMode === undefined ? {} : { positionMode }),
    };
  });

  const actions: ActionView[] = input.actions.map((listing) => {
    const ref = accountRefOf(accountEntries, listing.target);
    if (listing.target.kind === 'executor' && ref === undefined) {
      throw new ExecutorApiError('foreign-action-target', listing.actionId);
    }
    return {
      ...listing,
      available: listing.available ?? true,
      kind: ref?.kind ?? 'compose',
      pluginId: ref?.pluginId ?? 'compose',
      mode: ref?.mode ?? 'paper',
    };
  });

  const inbox: InboxView[] = [];
  for (const [actionId, action] of actionsFacts) {
    const mode = modeOf(action.target);
    const ref = accountRefOf(accountEntries, action.target);
    inbox.push({
      actionId,
      name: action.name,
      target: action.target,
      status: action.result === undefined ? 'pending' : 'settled',
      ...(action.result === undefined ? {} : { result: action.result }),
      ...(action.reason === undefined ? {} : { reason: action.reason }),
      ...(action.message === undefined ? {} : { message: action.message }),
      actor: action.actor,
      admission: action.admission,
      mode,
      kind: ref?.kind ?? 'compose',
      pluginId: ref?.pluginId ?? 'compose',
      ...(action.target.kind === 'executor'
        ? { executorId: action.target.executorId, accountId: action.target.accountId }
        : {}),
      time: action.time,
      ...(action.rationale === undefined ? {} : { rationale: action.rationale }),
    });
  }
  inbox.sort((left, right) => right.time - left.time);

  const orders: OrderView[] = Object.values(snapshot.orders).map((order) => {
    const time = eventTimes.get(order.asOfSeq);
    return {
      clientOrderId: order.clientOrderId,
      executorId: order.executorId ?? '',
      accountId: order.accountId ?? '',
      mode: order.mode ?? 'paper',
      status: order.status,
      qty: decimalOf(order.qty),
      price: decimalOf(order.price),
      ...(order.filledQty === undefined || order.filledQty === 0 ? {} : { filledQty: decimalOf(order.filledQty) }),
      ...(order.venueOrderId === undefined && order.orderId === undefined
        ? {}
        : { venueOrderId: order.venueOrderId ?? order.orderId }),
      ...(order.previousQty === undefined ? {} : { previousQty: decimalOf(order.previousQty) }),
      ...(order.previousPrice === undefined ? {} : { previousPrice: decimalOf(order.previousPrice) }),
      ...(order.instrument === undefined ? {} : { instrument: order.instrument }),
      ...(order.side === undefined ? {} : { side: order.side }),
      ...(order.orderType === undefined ? {} : { orderType: order.orderType }),
      ...(order.kind === undefined ? {} : { kind: order.kind }),
      ...(order.reduceOnly === undefined ? {} : { reduceOnly: order.reduceOnly }),
      ...(order.leverage === undefined ? {} : { leverage: order.leverage }),
      ...(order.source === undefined ? {} : { source: order.source }),
      ...(time === undefined ? {} : { time }),
    };
  });
  const fills: FillView[] = Object.values(snapshot.fills).map((fill) => {
    const time = eventTimes.get(fill.asOfSeq);
    /*
     * 组合视图按「标的 + 方向」归集成交。成交只带 orderId（venue 单号），所以
     * 先按 clientOrderId 找订单，再按 venueOrderId / orderId 兜一次；都没有就
     * 只给成交自带的 instrument（方向仍缺，组合侧会丢弃这一条）。
     */
    const order = (fill.clientOrderId === undefined ? undefined : snapshot.orders[fill.clientOrderId])
      ?? snapshot.orders[fill.orderId]
      ?? Object.values(snapshot.orders).find((row) => row.venueOrderId === fill.orderId || row.orderId === fill.orderId);
    const instrument = fill.instrument ?? order?.instrument;
    return {
      fillId: fill.fillId,
      orderId: fill.orderId,
      executorId: fill.executorId ?? '',
      accountId: fill.accountId ?? '',
      mode: fill.mode ?? 'paper',
      qty: decimalOf(fill.qty),
      price: decimalOf(fill.price),
      ...(fill.notional === undefined ? {} : { notional: decimalOf(fill.notional) }),
      ...(fill.fee === undefined ? {} : { fee: decimalOf(fill.fee) }),
      ...(instrument === undefined ? {} : { instrument }),
      ...((fill.side ?? order?.side) === undefined ? {} : { side: fill.side ?? order?.side }),
      source: fill.source,
      seq: fill.asOfSeq,
      ...(time === undefined ? {} : { time }),
    };
  });

  /*
   * 同一 action 可能因为每个 tick 都重开审批而留下多条 request（旧日志/旧版本）。
   * 只展示**最新一条**；已经过期且没裁决的请求不再是「待审批」，不再画卡/计数。
   */
  const latestApproval = new Map<string, (typeof snapshot.approvals)[number]>();
  for (const approval of snapshot.approvals) {
    const previous = latestApproval.get(approval.actionId);
    if (previous === undefined || approval.dueAt > previous.dueAt) latestApproval.set(approval.actionId, approval);
  }
  const approvals: ApprovalView[] = [...latestApproval.values()].map((approval) => {
    const action = actionsFacts.get(approval.actionId);
    const target = action?.target ?? { kind: 'compose' };
    const decided = approval.status !== 'pending';
    const outcome = approval.status === 'approved' || approval.status === 'rejected'
      ? approval.status
      : approval.status === 'withdrawn' ? 'rejected' : undefined;
    const orderView = action === undefined ? undefined
      : approvalOrderView(action, approval.approvalId, modeOf(target));
    return {
      actionId: approval.actionId,
      target,
      ...(orderView === undefined ? {} : { orderView }),
      ...(approval.reason === undefined ? {} : { reason: approval.reason }),
      remainingMs: decided ? 0 : Math.max(0, approval.dueAt - input.now),
      policy: approval.policyId,
      ...(outcome === undefined ? {} : { outcome }),
      ...(approval.by === undefined ? {} : { decidedBy: approval.by }),
      ...(approval.status === 'withdrawn' ? { decisionSource: 'withdrawn' } : approval.by === undefined ? {} : { decisionSource: approval.by }),
      deadline: approval.dueAt,
    };
  }).filter((approval) => approval.outcome !== undefined || approval.remainingMs > 0);

  const reconcile: ReconcileView[] = snapshot.reconcile.map((row) => {
    const local = displayText(row.local);
    const external = displayText(row.venue);
    const field = row.field ?? row.class ?? '';
    return {
      status: row.status,
      driftId: row.driftId,
      decision: row.decision,
      policyId: row.policyId,
      ...(row.executorId === undefined ? {} : { executorId: row.executorId }),
      ...(row.accountId === undefined ? {} : { accountId: row.accountId }),
      diff: field === '' && local === '' && external === '' ? [] : [{ field, local, external }],
      ...(row.class === undefined ? {} : { driftClass: row.class }),
      ...(row.instrument === undefined ? {} : { instrument: row.instrument }),
      ...(row.at === undefined ? {} : { detectedAt: row.at }),
      ...(row.outstanding === undefined ? {} : { outstanding: row.outstanding }),
      ...(row.resolvedBy === undefined ? {} : { resolvedBy: row.resolvedBy }),
      seq: row.asOfSeq,
    };
  });

  const subscriptions: SubscriptionView[] = snapshot.subscriptions.map((row) => ({
    subscriptionId: row.subscriptionId ?? row.actionId,
    agentSessionId: row.agentSessionId,
    kind: row.kind,
    key: row.key,
    status: row.status,
    requestedAt: row.requestedAt,
    ...(row.openedAt === undefined ? {} : { openedAt: row.openedAt }),
    ...(row.closedAt === undefined ? {} : { closedAt: row.closedAt }),
  }));

  const injects: InjectView[] = snapshot.injects.map((row) => ({
    injectionId: row.injectionId,
    subscriptionId: row.subscriptionId,
    agentSessionId: row.agentSessionId,
    source: { kind: row.source.kind, key: row.source.key },
    messageId: row.messageId,
    status: row.status,
    ...(row.agentSeq === undefined ? {} : { agentSeq: row.agentSeq }),
    ...(row.reason === undefined ? {} : { reason: row.reason }),
    preparedAt: row.preparedAt,
  }));

  const openStatuses = new Set(['intent', 'ack', 'partial', 'unknown']);
  const openOrders = orders.filter((order) => openStatuses.has(order.status)).length;
  const pendingApprovals = approvals.filter((approval) => approval.outcome === undefined && approval.remainingMs > 0).length;
  const activeApprovalIds = new Set(approvals
    .filter((approval) => approval.outcome === undefined && approval.remainingMs > 0)
    .map((approval) => approval.orderView?.clientOrderId)
    .filter((id): id is string => id !== undefined));
  const currencies = [...new Set(accounts.flatMap((account) => account.currency === null ? [] : [account.currency]))];
  const inverse = (row: PositionView) => row.instrument.market?.startsWith('inverse-');
  const slices = accounts.map((account) => {
    const rows = book.positions.filter((position) => position.accountId === account.accountId);
    // 只有还没有第一帧快照的纸上账户可以推定空仓。解析失败的行也不能当空仓。
    const expected = book.positionCounts.get(account.accountId);
    const complete = expected === rows.length || (expected === undefined && account.mode === 'paper');
    const unrealized = account.unrealizedPnl !== undefined
      ? [account.unrealizedPnl]
      : complete ? rows.map((position) => position.unrealizedPnl) : [undefined];
    const exposure = complete ? rows.map((position) => {
      if (!inverse(position)) return position.notional;
      const mark = Number(position.mark);
      return position.notional !== undefined && mark > 0 ? decimalOf(Math.abs(Number(position.notional)) / mark) : undefined;
    }) : [undefined];
    const market = input.executorMarketTypeOf?.(account.executorId);
    const digits = market?.startsWith('inverse-') || rows.some(inverse) ? 8 : 2;
    const slice: PortfolioSlice = {
      executorId: account.executorId,
      accountId: account.accountId,
      mode: account.mode,
      currency: account.currency,
      equity: account.equity,
      unrealizedPnl: sumAmounts(unrealized, digits),
      exposure: sumAmounts(exposure, digits),
    };
    return { slice, unrealized, exposure, digits };
  });
  const comparable = accounts.length === 1 || (currencies.length === 1 && currencies[0] !== 'mixed'
    && accounts.every((account) => account.currency !== null));
  const digits = slices.some((row) => row.digits === 8) ? 8 : 2;
  const portfolio: PortfolioView = {
    asOfSeq: snapshot.asOfSeq,
    currency: currencies.length === 0 ? '' : currencies.length === 1 ? currencies[0]! : 'mixed',
    equity: comparable ? sumAmounts(accounts.map((account) => account.equity)) : '',
    unrealizedPnl: comparable ? sumAmounts(slices.flatMap((row) => row.unrealized), digits) : '',
    exposure: comparable ? sumAmounts(slices.flatMap((row) => row.exposure), digits) : '',
    openOrders,
    pendingApprovals,
    byAccount: slices.map((row) => row.slice),
  };

  const schedule = scheduleFromHeader(header);
  const scheduler = input.scheduler ?? schedulerStateOf(input.events ?? [], EMPTY_SCHEDULER);
  const clock: ClockView = {
    status: schedulerFactsOf(scheduler, snapshot.state),
    scheduleKind: schedule?.kind ?? null,
    ...(schedule === undefined ? {} : { schedule }),
    nextAt: scheduler.nextAt,
    lastTickAt: scheduler.lastTickAt,
    lastCause: scheduler.lastCause,
    coalescedCount: scheduler.coalescedCount,
    barCount: scheduler.barCount,
  };

  const agents = [...snapshot.agents];
  const link: ExecutorSessionLinkView = agents.length === 0
    ? { status: 'none' }
    : { status: 'linked', sessionIds: agents };

  return {
    executorSessionId: input.executorSessionId,
    asOfSeq: snapshot.asOfSeq,
    status: snapshot.state,
    title: snapshot.title ?? '',
    clock,
    accounts,
    executors,
    actions,
    inbox,
    orders,
    fills,
    positions: book.positions,
    portfolio,
    approvals,
    reconcile,
    subscriptions,
    injects,
    attention: snapshot.attention
      .filter((row) => row.kind !== 'approval' || activeApprovalIds.has(row.id))
      .map((row) => ({
        kind: row.kind,
        id: row.id,
        since: row.since,
        ...(row.actionId === undefined ? {} : { actionId: row.actionId }),
      })),
    connectivity: snapshot.connectivity,
    link,
    ...(policy === undefined ? {} : { policy }),
    activity: input.activity ?? [],
    turns: input.turns ?? [],
    history: input.history ?? { firstSeq: 0, hasMore: false, totalEvents: 0, loadedEvents: 0 },
  };
}
