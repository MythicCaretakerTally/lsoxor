// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 投影的派生视图类型。
 *
 * 这里不复制 事件载荷的形状，只保留读侧真的会用到的字段：事件省略的可选字段
 * 在投影里也保持可选，跨事件的合并规则属于 `snapshot.ts`。状态类型直接复用
 * `dsh-invest-executor-session` 的 状态机，避免两套取值漂移。
 *
 * @module dsh-invest-executor-session-projection/types
 */

import type { ExecutorSessionState } from 'dsh-invest-executor-session';

export type { ExecutorSessionState };

export type OrderStatus =
  | 'intent'
  | 'ack'
  | 'partial'
  | 'filled'
  | 'canceled'
  | 'rejected'
  | 'unknown'
  | 'adopted';

export type Mode = 'paper' | 'live' | 'testnet' | 'backtest';
export type OrderKind = 'standard' | 'protective' | 'liquidation';
export type OrderSide = 'buy' | 'sell';
export type OrderType = 'market' | 'limit' | 'stop-limit' | 'stop-market' | 'take-profit-limit' | 'take-profit-market' | 'trailing-stop' | 'notional' | 'bracket' | 'oco' | 'oto';
export type OrderSource = 'session' | 'external' | 'reconciled';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';
export type ApprovalDecider = 'policy' | 'human' | 'timeout';
export type ReconcileDecision = 'adopt' | 'ignore' | 'halt' | 'escalate';
export type ReconcileStatus = 'drift' | 'resolved';
export type InjectStatus = 'prepared' | 'sent' | 'delivered' | 'failed';

/** 订阅由 `action/call subscribe` 开、accepted result 落成 open；没有独立事件。 */
export interface Subscription {
  readonly actionId: string;
  /** accepted result 才带；pending 行没有。 */
  readonly subscriptionId?: string;
  readonly agentSessionId: string;
  readonly kind: string;
  readonly key: unknown;
  readonly status: 'pending' | 'open' | 'closed';
  readonly requestedAt: number;
  readonly openedAt?: number;
  readonly closedAt?: number;
  readonly asOfSeq: number;
}

export interface Approval {
  readonly approvalId: string;
  readonly actionId: string;
  readonly policyId: string;
  readonly dueAt: number;
  readonly status: ApprovalStatus;
  readonly outcome?: 'approved' | 'rejected';
  /** decided 是枚举、withdrawn 是自由文本，两者都落在这里。 */
  readonly by?: string;
  readonly policyVersion?: number;
  readonly reason?: string;
  readonly requestedAt: number;
  /** decided/withdrawn 事件的 at；还停在 pending 时没有。 */
  readonly closedAt?: number;
  readonly asOfSeq: number;
}

export interface Reconcile {
  readonly driftId: string;
  readonly status: ReconcileStatus;
  readonly decision: ReconcileDecision;
  readonly policyId: string;
  readonly executorId?: string;
  readonly accountId?: string;
  readonly class?: string;
  readonly field?: string;
  readonly local?: unknown;
  readonly venue?: unknown;
  readonly instrument?: InstrumentRef;
  readonly severity?: string;
  readonly resolvedBy?: string;
  readonly resultingSeqs?: readonly number[];
  readonly outstanding?: boolean;
  /** drift 事件的 at；attention 排序用。 */
  readonly at?: number;
  readonly asOfSeq: number;
}

/** order/* 八个状态共用一个形状：后到的事件只覆盖它自己带的字段。 */
/** 结构化标的身份（与交易面的 `OrderInstrumentRef` 同形）。 */
export interface InstrumentRef {
  readonly venue: string;
  readonly market?: string;
  readonly ticker: string;
}

export interface Order {
  readonly clientOrderId: string;
  readonly status: OrderStatus;
  readonly executorId?: string;
  readonly accountId?: string;
  readonly mode?: Mode;
  readonly orderId?: string;
  readonly venueOrderId?: string;
  readonly qty?: number;
  readonly price?: number;
  readonly kind?: OrderKind;
  readonly instrument?: InstrumentRef;
  readonly side?: OrderSide;
  readonly orderType?: OrderType;
  readonly reduceOnly?: boolean;
  readonly leverage?: number;
  readonly filledQty?: number;
  readonly source?: OrderSource;
  /** 最近一次改单前这张单的数量 / 价格；改单成功时写入，之后的同步不清掉。 */
  readonly previousQty?: number;
  readonly previousPrice?: number;
  readonly asOfSeq: number;
}

export interface Fill {
  readonly fillId: string;
  /** venue 单号；只有恰好等于某订单的 clientOrderId 时才归到那张订单。 */
  readonly orderId: string;
  readonly qty: number;
  readonly price: number;
  readonly source: OrderSource;
  /** 执行器给出的报价币成交额。反向合约不能用张数乘以成交价补算。 */
  readonly notional?: number;
  readonly fee?: number;
  readonly executorId?: string;
  readonly accountId?: string;
  readonly mode?: Mode;
  /** 执行器写在成交上的标的；组合视图要用它，不能靠订单反查。 */
  readonly instrument?: InstrumentRef;
  /** 下单方 id；订单行按它对齐，比 venue 单号稳。 */
  readonly clientOrderId?: string;
  /** 成交方向；没有对应订单行时（外部采纳）只能写在成交上。 */
  readonly side?: OrderSide;
  readonly asOfSeq: number;
}

/** book/snapshot 只认交易所原话；持仓/余额是不透明 JSON。 */
export interface Book {
  readonly executorId: string;
  readonly accountId: string;
  readonly source: 'venue';
  readonly positions?: unknown;
  readonly balances?: unknown;
  readonly at?: number;
  readonly asOfSeq: number;
}

export interface InjectSource {
  readonly kind: string;
  readonly key: string;
  readonly at?: number;
}

export interface Inject {
  readonly injectionId: string;
  readonly subscriptionId: string;
  readonly agentSessionId: string;
  readonly source: InjectSource;
  readonly messageId: string;
  readonly digest: string;
  readonly text: string;
  readonly status: InjectStatus;
  readonly agentSeq?: number;
  readonly reason?: string;
  readonly preparedAt: number;
  readonly asOfSeq: number;
}

/** 需要人注意的未决项：审批 / 未决差异 / 失败注入。 */
export interface Attention {
  readonly kind: 'approval' | 'drift' | 'inject';
  readonly id: string;
  /** 该事项出现的时间（approval.requestedAt / drift.at / inject.preparedAt）。 */
  readonly since: number;
  readonly actionId?: string;
}

/** 读侧连通性：只从日志事实推，不落盘。 */
export interface Connectivity {
  readonly scheduler: 'running' | 'stopped' | 'unknown';
  readonly venue: 'ok' | 'error' | 'unknown';
  readonly watch: 'open' | 'closed' | 'unknown';
}

/** 出生后修改过的账户级设置；header 只记出生那一刻。 */
export interface AccountConfig {
  readonly marginMode?: 'cross' | 'isolated';
  readonly positionMode?: 'one-way' | 'hedge';
  readonly asOfSeq: number;
}

export interface ExecutorSessionSnapshot {
  readonly asOfSeq: number;
  readonly state: ExecutorSessionState;
  readonly title?: string;
  /** 当前仍打开的 agent session；出生名单（header.agents）起手，之后由 link/agent-opened|closed 改。 */
  readonly agents: readonly string[];
  readonly subscriptions: readonly Subscription[];
  readonly approvals: readonly Approval[];
  readonly reconcile: readonly Reconcile[];
  readonly orders: Readonly<Record<string, Order>>;
  readonly fills: Readonly<Record<string, Fill>>;
  /** 最后写入的那一帧；多账户会话用它拿不到全部账户，按账户读 `books`。 */
  readonly book?: Book;
  /** 每个账户各自的最新 book/snapshot；键是 accountId。 */
  readonly books?: Readonly<Record<string, Book>>;
  /** 每个账户各自最新的保证金/持仓模式；键是 accountId。 */
  readonly accountConfigs?: Readonly<Record<string, AccountConfig>>;
  readonly injects: readonly Inject[];
  readonly attention: readonly Attention[];
  readonly connectivity: Connectivity;
}
