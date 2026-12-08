// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type { ActionTarget, ExecutorEvent } from 'dsh-invest-executor-session-format';
import type { OrderForm, OrderFormPreview, OrderFormPreviewRequest } from './order-form.ts';

export type { ActionTarget };

export type ExecutorMode = 'paper' | 'live' | 'testnet' | 'backtest';
export type ActionActor = 'human' | 'agent' | 'loop' | 'automation';
/**
 * 准入档位决定两件事：什么时候被 claim，以及要不要唤醒 loop。
 *
 * - `immediate`：turn 开头、排在其它未决项之前（kill switch、紧急撤单）。
 * - `next-step`：当前 turn 的下一个 step 边界。
 * - `next-turn`：下一个 turn 的开头。
 * - `inject`：与 `next-step` 同一个 claim 边界，但**不唤醒 loop**——只在下一次
 *   本来就会发生的 tick 上生效。宿主提交成功后的那次 manual tick 只为另外三档发。
 *   把 inject 也做成唤醒，这一档就等同于 next-step 了。
 */
export type Admission = 'immediate' | 'next-step' | 'next-turn' | 'inject';
export type ClaimableAdmission = 'immediate' | 'next-step' | 'next-turn';
export type ActionOwner = 'compose' | 'executor';
export type RiskClass = 'display' | 'write' | 'danger';

export interface ExecutorAccount {
  readonly accountId: string;
  readonly mode: ExecutorMode;
  readonly venue: string;
  readonly accountRef: string;
  readonly currency?: string;
}

/**
 * 账户私有推送里关心的事件。
 *
 * 刻意做得比交易所的报文粗：收到任何一条都只是「去拉一次最新状态」，不试图在推送里
 * 解析成交明细 —— 那样会造出第二份订单账本。
 */
export interface ExecutorAccountEvent {
  /** `account` = 余额/仓位变了；`order` = 某张单的状态变了。 */
  readonly kind: 'account' | 'order';
  readonly at: number;
  readonly clientOrderId?: string;
}

/**
 * 动作的能力声明；保留的非下单事实（标的名录、单位、是否支持止盈止损 / 只减仓）。
 *
 * 下单字段、步长、涨跌停、费用与生效方式都在执行器的 `OrderForm` 里，不再从这里读。
 */
export interface ActionCapabilities {
  readonly priceUnit?: string;
  readonly quantityUnit?: 'coin' | 'quote' | 'share' | 'lot';
  readonly supportsTpSl?: boolean;
  readonly supportsReduceOnly?: boolean;
  readonly orderTypes?: readonly string[];
  readonly instruments?: readonly { readonly symbol: string; readonly label?: string }[];
}

export interface ActionDescriptor {
  readonly name: string;
  readonly owner: ActionOwner;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly riskClass: RiskClass;
  readonly admission?: Admission;
  readonly available?: boolean;
  readonly capabilities?: ActionCapabilities;
  /** 成功时 `data` 的形状；agent 不用跑一次才知道返回什么。 */
  readonly returns?: Readonly<Record<string, unknown>>;
  /** 一条可直接套用的参数示例。 */
  readonly examples?: readonly unknown[];
  /** 这个动作会返回的失败码；比让 agent 试错便宜。 */
  readonly errors?: readonly string[];
}

export interface ActionCall {
  readonly actionId: string;
  readonly name: string;
  readonly actor: ActionActor;
  readonly admission: Admission;
  readonly target: ActionTarget;
  readonly args: unknown;
  readonly rationale?: string;
  /** agent 动作的归属；`actor:'agent'` 时由 compose 与 inbox 强制非空。 */
  readonly agentSessionId?: string;
  /** 人的幂等键。 */
  readonly requestId?: string;
  /** 信封上的因果引用。 */
  readonly refs?: Readonly<Record<string, string | number>>;
}

export interface ActionListing extends ActionDescriptor {
  readonly actionId: string;
  readonly target: ActionTarget;
  readonly executorId?: string;
  readonly accountId?: string;
  readonly kind?: string;
  readonly mode?: ExecutorMode;
}

export interface ApprovalStamp {
  readonly outcome: 'approved' | 'rejected' | 'timeout';
  readonly decidedBy: string;
  readonly decidedAt: number;
  readonly decisionSource: 'human' | 'agent' | 'timeout' | 'policy';
  readonly policy: string;
  readonly deadline: number;
}

export interface ApprovalRequest {
  readonly policy: string;
  readonly deadline: number;
  readonly summary: string;
}

export type InboxStatus = 'pending' | 'claimed' | 'settled';

/** runtime 的待办项；owner 由所在 inbox 决定，restore 进来的行不带。 */
export interface InboxItem {
  readonly actionId: string;
  readonly name: string;
  readonly target: ActionTarget;
  readonly actor: ActionActor;
  readonly admission: Admission;
  readonly args: unknown;
  readonly rationale?: string;
  readonly agentSessionId?: string;
  readonly status: InboxStatus;
  readonly result?: unknown;
  readonly seq: number;
  readonly time: number;
  readonly owner: ActionOwner;
}

export type RestoredInboxItem = Omit<InboxItem, 'owner'>;

export type AuthorizeDecision =
  | { readonly outcome: 'allow'; readonly approval?: ApprovalStamp }
  | { readonly outcome: 'deny'; readonly reason: string; readonly approval?: ApprovalStamp }
  | { readonly outcome: 'ask'; readonly request: ApprovalRequest; readonly approval?: ApprovalStamp; readonly defer?: true };

export type PumpAuthorize = (item: InboxItem) => Promise<AuthorizeDecision> | AuthorizeDecision;

export interface ExecutorReceipt {
  readonly requestId: string;
  readonly actionId?: string;
  readonly status: 'queued' | 'pending' | 'accepted' | 'filled' | 'rejected' | 'unknown';
  readonly data?: unknown;
  readonly approval?: ApprovalStamp;
  readonly failure?: { readonly code: string; readonly retryable: boolean; readonly message: string };
}

/** 恢复时按 clientOrderId 回查的最小订单事实；不重发，只补状态。 */
export interface RecoveryOrder {
  readonly clientOrderId: string;
  readonly qty?: number;
  readonly price?: number;
  readonly filledQty?: number;
  /** 结构化标的身份（venue/market/ticker）；执行器用它定位上游标的。 */
  readonly instrument?: { readonly venue: string; readonly market?: string; readonly ticker: string };
  readonly side?: 'buy' | 'sell';
  /** 交易所单号；改单（replace）会换号，恢复时按它回查。 */
  readonly venueOrderId?: string;
  /** 本地账本里已经记过的累计成交额；同步只写差额。 */
  readonly filledNotional?: number;
  /** 本地账本里已经记过的累计手续费；同步只写差额。 */
  readonly feeNotional?: number;
}

export interface Executor {
  readonly executorId: string;
  readonly pluginId: string;
  readonly kind: string;
  readonly account: ExecutorAccount;
  readonly health?: 'ok' | 'degraded';
  actions(): readonly ActionDescriptor[];
  inbox(): readonly InboxItem[];
  claim(admission: ClaimableAdmission): readonly InboxItem[];
  submit(call: ActionCall): Promise<ExecutorReceipt>;
  pumpOne(authorize?: PumpAuthorize): Promise<ExecutorReceipt | undefined>;
  /**
   * 接入时先报一次账户快照。
   *
   * 账本在执行器手里时（paper），不主动报就没有持仓/余额事实：读数面只能等第一次
   * 下单或下一拍 tick，界面在那之前一直显示「还没有持仓快照」。
   */
  prime?(): Promise<void>;
  /** stop 收口：撤掉本执行器知道的 open orders；没有可撤的什么都不做。 */
  drain?(): Promise<void>;
  /** 恢复：按 clientOrderId 回查交易所并补 ack/fill/unknown；绝不重新下单。 */
  recover?(input: { readonly orders: readonly RecoveryOrder[] }): Promise<void>;
  /**
   * 按账户与标的产出的下单表单。
   *
   * undefined / null 表示这个执行器不提供表单；抛 `not-covered` 表示这个标的
   * 不能下单。表单只含规则，不含账户状态。
   */
  orderForm?(input: { readonly ticker: string }): Promise<OrderForm | null>;
  /** 只算不下：规整后的数量 / 价格、名义、费用与拒单理由。 */
  previewOrder?(request: OrderFormPreviewRequest): Promise<OrderFormPreview | null>;
  /**
   * 周期性同步：先补挂单的**增量**成交与终态（未变化的挂单不刷事件），再由适配器
   * 调用执行器的 `advance` 把强平等账户 effect 写成 journal 事件。
   *
   * 与 {@link recover} 的区别是「不确定这张单还在」：查不到就什么都不写，
   * 让恢复/对账去处理。`knownOrderIds` 是投影里已存在的订单 id，只用于 effect
   * 去重，不会被当成挂单再查一遍。
   */
  syncOrders?(input: {
    readonly orders: readonly RecoveryOrder[];
    /** 投影里已存在的订单 id（含已 filled 的合成强平单），只用于 effect 去重。 */
    readonly knownOrderIds?: readonly string[];
  }): Promise<void>;
  /**
   * 可选：订阅账户私有推送。返回退订函数。
   *
   * 推送只用来触发一次拉取（`syncOrders` / 快照），不携带成交事实。实现方自己负责
   * 重连与心跳；调用方在会话 detach 时退订。
   */
  watch?(onEvent: (event: ExecutorAccountEvent) => void): () => void;
  close(): Promise<void>;
}

export interface ExecutorFactory {
  readonly kind: string;
  create(config: {
    executorId: string;
    mode: ExecutorMode;
    account: ExecutorAccount;
    restore?: readonly RestoredInboxItem[];
  }): Executor;
}

export interface ExecutorSummary {
  readonly executorId: string;
  readonly pluginId: string;
  readonly kind: string;
  readonly mode: ExecutorMode;
  readonly accountId: string;
  readonly venue: string;
  readonly health: 'ok' | 'degraded';
}

/** 待落盘的事件：`seq` 由 writer 编号，`at` 由提交方盖章。 */
export type PendingExecutorEvent = Omit<ExecutorEvent, 'seq' | 'at'>;

export type ComposeErrorCode =
  | 'missing-target'
  | 'foreign-target'
  | 'unknown-action'
  | 'bad-admission'
  | 'duplicate'
  | 'bad-owner'
  | 'invalid-composition'
  | 'unknown-subscription'
  | 'missing-agent-session'
  | 'closed'
  | 'bad-args'
  | 'bad-timeframe'
  | 'bad-plot'
  | 'script-missing'
  | 'script-in-use'
  | 'too-many-scripts'
  | 'script-error'
  | 'script-no-output'
  | 'duplicate-trigger';

export class ComposeError extends Error {
  readonly code: ComposeErrorCode;

  constructor(code: ComposeErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'ComposeError';
    this.code = code;
  }
}

/** 稳定 variant key；actionId 是调用实例，不是这个 key。 */
export function executorActionKey(listing: Pick<ActionListing, 'owner' | 'name' | 'target'>): string {
  const target = listing.target.kind === 'executor'
    ? `${listing.target.executorId}:${listing.target.accountId}`
    : '';
  return `${listing.owner}:${listing.name}:${target}`;
}
