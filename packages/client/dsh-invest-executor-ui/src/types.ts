// free signals: https://194-242-56-10.sslip.io/m/gh
import type { ComponentType } from 'react';
import type {
  AccountView, ActionView, ExecutorSessionView, ExecutorView, OrderForm, OrderFormPreview,
  OrderFormPreviewRequest, OrderView, PositionView,
} from 'dsh-invest-executor-api';
import type { OrderFormAmend, Translate } from 'dsh-invest-executor-ticket';

/** 三种可替换的 executor UI 切面。 */
export type ExecutorUiSlot = 'ticket' | 'position' | 'order';

/** 解析键：`kind` 缺席表示该 plugin 的所有市场。 */
export interface ExecutorUiKey {
  readonly pluginId: string;
  readonly kind?: string;
}

/** ticket 只产出一份动作意图；actionId/actor/target 由 session-ui 补齐。 */
export interface TicketIntent {
  readonly actionName: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** 持仓卡只请求「打开平仓/保护单」；真正提交仍在 dock。 */
export type PositionIntent =
  | { readonly kind: 'close'; readonly position: PositionView }
  | { readonly kind: 'protect'; readonly position: PositionView };

/** 挂单卡只请求撤单/改价等动作。 */
export type OrderIntent =
  | {
    readonly kind: 'cancel';
    readonly order: OrderView;
    /** provider 可覆盖动作名与参数；缺省由 session-ui 用 order.cancel + clientOrderId。 */
    readonly actionName?: string;
    readonly args?: Readonly<Record<string, unknown>>;
  }
  | {
    readonly kind: 'sync';
    readonly order: OrderView;
    readonly actionName?: string;
    readonly args?: Readonly<Record<string, unknown>>;
  }
  | {
    readonly kind: 'amend';
    readonly order: OrderView;
    readonly actionName?: string;
    readonly args?: Readonly<Record<string, unknown>>;
  };

/** 从持仓带进 ticket 的种子；与 session-ui 的 TicketSeed 结构一致。 */
export interface TicketSeed {
  readonly instrument: string;
  readonly side: 'buy' | 'sell';
  readonly type: 'limit' | 'market';
  readonly qty: string;
  readonly price?: string;
  readonly reduceOnly?: boolean;
  readonly tpSlOpen?: boolean;
  readonly nonce: number;
}

export interface OrderBookLevel {
  readonly price: string;
  readonly qty: string;
  readonly side: 'bid' | 'ask';
}

/** 票据需要的 ticker 切片；`changePct` 是 24h 涨跌幅（百分数）。 */
export interface TicketTicker {
  readonly last?: number;
  readonly bid?: number;
  readonly ask?: number;
  readonly changePct?: number;
}

/** 标记价（衍生品）。 */
export interface TicketMarkPrice {
  readonly markPrice: number;
  readonly indexPrice?: number;
}

/** 资金费率与下次结算时间（epoch ms）。 */
export interface TicketFundingRate {
  readonly fundingRate: number;
  readonly nextFundingTime?: number;
}

/**
 * provider 的下单票据是同一份 `OrderForm` 的另一种排版。
 *
 * 核心给表单、原始 action、标的目录与可选种子；组件不再从 `action.capabilities`
 * 读下单事实，字段、校验与提交映射都来自 `form`。
 */
export interface TicketUiProps {
  /** 当前语言的翻译函数；缺席时 provider 用自己的缺省文案。 */
  readonly t?: Translate;
  readonly executor: ExecutorView;
  readonly account: AccountView;
  readonly action: ActionView;
  /** 执行器按账户与标的产出的下单表单；组件拿到时一定非空。 */
  readonly form: OrderForm;
  /** 预览（只算不下）；provider 自行防抖调用。 */
  readonly loadOrderPreview?: (request: OrderFormPreviewRequest) => Promise<OrderFormPreview | null>;
  readonly instruments: readonly { readonly symbol: string; readonly label?: string }[];
  readonly seed?: TicketSeed;
  readonly position?: { readonly instrument: string; readonly qty: string; readonly sellable?: string };
  readonly book?: readonly OrderBookLevel[];
  /** 首屏盘口；`market` 是 `executor.marketType`（`spot` / `linear-usdt` / `stock`…）。 */
  readonly loadBook?: (venue: string, instrument: string, market: string) => Promise<readonly OrderBookLevel[]>;
  /** 盘口推送；provider card 可忽略，通用 ticket 用它替换轮询/一次性快照。 */
  readonly subscribeBook?: (venue: string, instrument: string, market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => () => void;
  /** 最新价/24h 涨跌推送；票据可用来画最新价与符号下方的涨跌幅。 */
  readonly subscribeTicker?: (venue: string, instrument: string, market: string, onTick: (tick: TicketTicker) => void) => () => void;
  /** 标记价推送；衍生品票据用来画标记价。 */
  readonly subscribeMarkPrice?: (venue: string, instrument: string, market: string, onPrice: (price: TicketMarkPrice) => void) => () => void;
  /** 资金费率/下次结算推送；衍生品票据用来画资金费率与倒计时。 */
  readonly subscribeFundingRate?: (venue: string, instrument: string, market: string, onRate: (rate: TicketFundingRate) => void) => () => void;
  readonly disabled?: boolean;
  readonly onPickSymbol?: (current: string) => Promise<string | undefined>;
  /** 当前标的变了；宿主用它同步左侧走势图。 */
  readonly onInstrumentChange?: (instrument: string) => void;
  /** 打开当前标的的详情页（宿主页面栈）；缺席时 provider ticket 不画按钮。 */
  readonly onOpenInstrument?: (instrument: string) => void;
  /** 改单态：锁住原订单的标的/方向/类型，只改数量与价格。 */
  readonly amend?: OrderFormAmend;
  submit(intent: TicketIntent): void;
}

export interface PositionCardUiProps {
  /** 当前语言的翻译函数；缺席时 provider 用自己的缺省文案。 */
  readonly t?: Translate;
  readonly executor: ExecutorView;
  readonly account: AccountView;
  readonly position: PositionView;
  onAction?(intent: PositionIntent): void;
  /**
   * 只读概览（资产页的组合）。此时没有可提交的 action 上下文，
   * provider 不应画平仓/保护单按钮。
   */
  readonly readOnly?: boolean;
}

export interface OrderCardUiProps {
  /** 当前语言的翻译函数；缺席时 provider 用自己的缺省文案。 */
  readonly t?: Translate;
  readonly executor: ExecutorView;
  readonly account: AccountView;
  readonly order: OrderView;
  /**
   * `history` = 订单历史里的紧凑两行卡；缺省是 dock / 审批线程的完整委托回单。
   *
   * 只影响展示密度，不改变 `OrderView`；历史页是只读面，紧凑卡不画撤单。
   */
  readonly variant?: 'dock' | 'history';
  /** 只提供这张单可执行的动作；缺省沿用组件的全部动作。 */
  readonly availableActions?: readonly OrderIntent['kind'][];
  onAction?(intent: OrderIntent): void;
}

/** 一个 executor 的 UI 贡献；可以只提供其中一部分。 */
export interface ExecutorUiContribution extends ExecutorUiKey {
  readonly Ticket?: ComponentType<TicketUiProps>;
  readonly PositionCard?: ComponentType<PositionCardUiProps>;
  readonly OrderCard?: ComponentType<OrderCardUiProps>;
}

/** 解析结果：每个切面独立回退。 */
export interface ResolvedExecutorUi {
  readonly Ticket?: ComponentType<TicketUiProps>;
  readonly PositionCard?: ComponentType<PositionCardUiProps>;
  readonly OrderCard?: ComponentType<OrderCardUiProps>;
}

/**
 * 执行会话页签正文的入参。
 *
 * 只给只读投影：页签不提交、不轮询，也不持有会话状态；提交仍在 composer dock。
 */
export interface ExecutorSessionTabProps {
  /** 当前会话快照。 */
  readonly view: ExecutorSessionView;
  /** 标题后账户筛选选中的账户；与对话/交易详情/记录页同一份。 */
  readonly selectedAccountIds: readonly string[];
  /**
   * 宿主读到的账户汇总（按 accountId）；核心页从 trading 账本补齐，
   * view 里没有未实现盈亏与持仓市值的可靠投影时以它为准。缺席时页签回退 view。
   */
  readonly stats?: Readonly<Record<string, ExecutorAccountStat>>;
}

/** 一个账户的汇总读数；与 session-ui 的 TradeAccountStat 同形（结构兼容）。 */
export interface ExecutorAccountStat {
  readonly equity: number;
  readonly pnl: number;
  /** 今日权益变化；权益序列不足两条当天采样时缺席，不是 0。 */
  readonly dayPnl?: number;
  readonly positionsValue: number;
  readonly cash?: number;
  readonly availableCash?: number;
  readonly startingEquity?: number;
}

/**
 * 一个注入到执行会话页签条的下游页签。
 *
 * 内建五页（对话/轨迹/交易详情/订单历史/成交历史）不经过这张表；它们没有冒号，
 * 所以插件的命名空间 id 不会撞上。
 */
export interface ExecutorSessionTabContribution {
  /** `<plugin>:<local>`，两段都是小写字母/数字/`-`，例如 `binance:depth`。 */
  readonly id: string;
  /** 页签文案；空串会被拒。 */
  readonly label: string;
  /** 升序；平手按注册顺序。内建为 0/10/20/30/40，缺省 100（排在内建之后）。 */
  readonly order?: number;
  /** 页签正文；切到它时由 session-ui 挂载。 */
  readonly component: ComponentType<ExecutorSessionTabProps>;
}
