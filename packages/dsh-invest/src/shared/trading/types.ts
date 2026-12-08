// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 交易领域共享类型。host 与 client 只共享形状，不共享实现。
 * @module dsh-invest/shared/trading/types
 */

import { instrumentSymbolOf } from '../invest/identity.ts';

/** 执行模式。 */
export type ExecutionMode = 'paper' | 'testnet' | 'live';

/** 风险判定。 */
export type RiskDecision = 'allow' | 'deny' | 'ask';

/** Executor Session 状态。 */
export type ExecutorSessionStatus = 'created' | 'running' | 'stopped' | 'failed';

/**
 * 一次运行的执行目标。
 *
 * 回测**没有账户**：它的账本是 Executor Session 自己的模拟账本，起始资金是 `initialCash`。
 * 只有 paper/testnet/live 才落在一个真实的资金边界上。
 */
/** 一条 paper Executor Session 里某个市场的内部账户；随 Executor Session 的 checkpoint 持久化。 */
export interface PaperAccountSpec {
  readonly accountId: string;
  readonly executorId: string;
  readonly initialCash: number;
  readonly leverage?: number;
  /** 人类可读的市场名（例如 现货 / 永续），只用于展示。 */
  readonly label?: string;
}

export type ExecutorSessionExecution =
  | { readonly kind: 'backtest'; readonly initialCash: number; readonly engineId?: string }
  /*
   * paper 账户不落 accounts.json：一个 Executor Session 可以同时交易多个市场，所以这里是
   * **列表**；每个元素是一本独立账。
   */
  | {
    readonly kind: 'paper';
    readonly accounts: readonly PaperAccountSpec[];
  }
  | { readonly kind: 'testnet' | 'live'; readonly accountId: string };

/**
 * 新建 Executor Session 时的执行目标。
 *
 * paper 不再要求一个**全局**账户：每条 Executor Session 自带起始资金与执行器，运行时就地生成
 * 该 Executor Session 自己的隐藏账户（`paper:<executorSessionId>`）。testnet/live 仍然绑定既有账户。
 */
/** 新建会话时的 paper 账户；比 {@link PaperAccountSpec} 多三个建会话时已知的身份字段。 */
export interface CreatePaperAccountSpec {
  readonly accountId?: string;
  readonly executorId: string;
  readonly initialCash: number;
  readonly leverage?: number;
  /** 浏览器已知的 venue；host 只在注册表也查不到时才需要它兜底。 */
  readonly venue?: string;
  readonly kind?: string;
  readonly pluginId?: string;
}

export type CreateExecutorSessionExecution =
  | Exclude<ExecutorSessionExecution, { readonly kind: 'paper' }>
  | { readonly kind: 'paper'; readonly accounts: readonly CreatePaperAccountSpec[] };

/** 既有账户 → 新建 Executor Session 的执行目标。paper 账户按它自己的一条市场列表生成。 */
export function executionForAccount(account: TradingAccount): CreateExecutorSessionExecution {
  if (account.mode === 'paper') {
    return {
      kind: 'paper',
      accounts: [{
        executorId: account.executorId,
        initialCash: account.balance ?? 10_000,
        ...(account.leverage === undefined ? {} : { leverage: account.leverage }),
      }],
    };
  }
  return { kind: account.mode, accountId: account.id };
}

/**
 * 账户探活态。
 *
 * 只有「连得上/连不上、有没有交易权限」这几种;**没有「降级」** —— 一把还能
 * 提现的 Key 交易照常可用,那不是一种降级态。
 */
export type AccountState = 'connected' | 'unauthorized' | 'unreachable' | 'read-only';

/** 硬上限；规则配置里的 `limits`。 */
export interface RiskLimits {
  readonly maxOrderNotional: number;
  readonly maxDailyNotional: number;
  readonly maxDailyOrders: number;
  readonly maxPositionNotional: number;
  /** 允许交易的标的；每项是结构化身份，比较走 `instrumentKeyOf`。空表 = 不限制。 */
  readonly symbolAllowlist: readonly OrderInstrumentRef[];
  readonly maxLeverage?: number;
  readonly reduceOnlyWhenStale: boolean;
  readonly maxDailyLoss: number;
  readonly maxDrawdownPct: number;
  readonly pauseAfterConsecutiveLosses: number;
  readonly maxSlippageBps: number;
}

/** 规则的配置：硬上限 + 规则自己的字段。插件可读 `limits`，也可放自己的键。 */
export interface RiskRuleConfig {
  readonly limits: RiskLimits;
  /** 这条规则的审批呈现；规则自己决定用不用。 */
  readonly approval?: {
    readonly header?: string;
    readonly question?: string;
    readonly detail?: string;
    readonly approveLabel?: string;
    readonly rejectLabel?: string;
    readonly fallback?: 'approval' | 'deny';
    readonly timeoutMs?: number;
  };
  readonly [key: string]: unknown;
}

/** 对账差异交给谁处理。 */
export type ReconcilePolicyTarget = 'current' | 'new';

/**
 * 对账策略配置。
 *
 * 与风控规则配置同一路线：策略上选一个 id，配置随策略落盘；对账时由策略
 * 决定「只记录 / 叫 agent / 暂停等人」。
 */
export interface ReconcilePolicyConfig {
  /**
   * auto-review 把差异交给谁：`current` 是这条执行会话绑定的 agent 会话，
   * `new` 是后台新起一个 agent 会话（同一个执行会话复用同一个，避免每次差异都爆一堆会话）。
   */
  readonly target?: ReconcilePolicyTarget;
  /** 交给 agent 处理的时间预算；超时后差异仍然保持 open。 */
  readonly timeoutMs?: number;
  readonly [key: string]: unknown;
}

/** 默认值：paper 可直接跑；live 必须在规则配置里显式收紧。 */
export const DEFAULT_RISK_LIMITS: RiskLimits = {
  maxOrderNotional: 100,
  maxDailyNotional: 1000,
  maxDailyOrders: 20,
  maxPositionNotional: 300,
  symbolAllowlist: [],
  reduceOnlyWhenStale: true,
  maxDailyLoss: 100,
  maxDrawdownPct: 10,
  pauseAfterConsecutiveLosses: 3,
  maxSlippageBps: 50,
};

/** 默认 rules 配置；策略没写时用它，保证仍然有硬上限。 */
export const DEFAULT_RISK_RULE_CONFIG: RiskRuleConfig = { limits: DEFAULT_RISK_LIMITS };

/** 取规则配置里的硬上限；没有配置时回落到默认值。 */
export function riskLimitsOf(config: RiskRuleConfig | undefined): RiskLimits {
  return config?.limits ?? DEFAULT_RISK_LIMITS;
}

/** 凭据引用：只存名字。 */
export interface CredentialRefs {
  readonly testnet?: string;
  readonly live?: string;
}

/** 执行器声明的凭据字段（由提供商协议决定）。 */
export interface CredentialField {
  readonly key: string;
  readonly label: string;
  readonly secret?: boolean;
  readonly required?: boolean;
  readonly placeholder?: string;
  /**
   * 启动环境里的默认值引用名（也走官方凭据域的 `resolve`）。
   *
   * provider 声明它，默认实现就用它兜底：用户没在界面上配过 Key 时，启动环境
   * 或 `.env` 里的同名变量仍能让连接跑起来；在界面上保存的值优先。
   */
  readonly env?: string;
}

/**
 * 交易账户：资金与权限的边界。
 *
 * 它属于外部世界（券商/交易所）那一侧的事实，所以**不携带数据源**、**不反向引用
 * 策略或 Executor Session**。账户与策略之间没有边：一次 Executor Session 才把两者绑在一起。
 */
export interface TradingAccount {
  readonly id: string;
  readonly label: string;
  readonly executorId: string;
  readonly mode: ExecutionMode;
  readonly credentialRef?: CredentialRefs;
  /** 新 Executor Session 在策略没写 riskRuleId 时用的默认规则 id。 */
  readonly defaultRiskRuleId: string;
  /** 衍生品账户的杠杆倍数；现货账户不用它。 */
  readonly leverage?: number;
  /** 衍生品账户的保证金模式；缺省沿用交易所现状。 */
  readonly marginMode?: 'cross' | 'isolated';
  /**
   * 衍生品账户的持仓模式；缺省沿用交易所现状。
   *
   * 双向(hedge)下多空是两条独立持仓，订单必须带 `positionSide`，而 `reduceOnly`
   * 反而会被交易所拒。把它记在账户上而不是让执行器去猜：猜错的表现是每张单都被
   * 拒（`-4061`）。
   */
  readonly positionMode?: 'one-way' | 'hedge';
  readonly balance?: number;
  readonly state?: AccountState;
  /**
   * 这张账户卡由哪个交易所 Key 连接派生。
   *
   * 有它就是**受管账户**:卡片不可编辑/单独删除,只能连同连接一起移除。没有它的
   * 账户(paper、手工 testnet/live)行为与过去完全一样。
   */
  readonly connectionId?: string;
  /** 受管账户对应的市场(由交易所适配器定义);手工账户不填。 */
  readonly market?: string;
  /**
   * 行情 venue;`/trading/state` 按执行器注册表派生，不落 `accounts.json`。
   *
   * 没有它说明执行器已卸载，界面退到 label；不从 `executorId` 推导。
   */
  readonly venue?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/**
 * 单个标的的执行杠杆。
 *
 * `leverage` 是期望值，`maxLeverage` 是这条策略自己设的硬上限 —— 两者都在
 * 交易前收敛到交易所该标的允许的最高档位。分开记是因为「我想用 20x」与
 * 「我最多接受 20x」在行情剧烈时不是同一句话：前者可以被降，后者不该被抬。
 */
export interface SymbolLeverage {
  readonly leverage?: number;
  readonly maxLeverage?: number;
}

/** 策略：可版本化的决策者，不知道自己会在哪种执行里跑。 */
export interface Strategy {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  /** 策略说明；缺省时详情页不画说明块（不编一段假简介）。 */
  readonly description?: string;
  /** 自由标签；缺省时详情页不画标签行。 */
  readonly tags?: readonly string[];
  /** 这个策略消费哪些数据源；缺省时由它的 Executor Session 推导。 */
  readonly sourceIds?: readonly string[];
  /**
   * 单选的风控规则 id（`full-access` / `human-approval` / 插件规则）。
   * 缺省时回落到 Executor Session / 账户的默认规则。
   */
  readonly riskRuleId?: string;
  /** 这条规则的配置：硬上限与规则自己的字段。Executor Session 创建时冻结。 */
  readonly riskRuleConfig?: RiskRuleConfig;
  /**
   * 单选的对账策略 id（`record` / `auto-review` / `halt` / 插件策略）。
   * 缺省 `record`：差异照常落盘，但不叫醒任何人。
   */
  readonly reconcilePolicyId?: string;
  /** 对账策略自己的配置；目前只有 auto-review 的 target 与 timeoutMs。 */
  readonly reconcilePolicyConfig?: ReconcilePolicyConfig;
  /**
   * 按标的的执行杠杆；键是 instrumentId（`BTC/USDT`）。
   *
   * 账户上的 `leverage` 只是**建议值**：这条映射优先，它没写的标的才回落到账户。
   */
  readonly symbolLeverage?: Readonly<Record<string, SymbolLeverage>>;
  /** 挂到哪个 agent 会话；这是工作区绑定，不是账户或 Executor Session 的所有权。 */
  readonly attachedSessionId?: string;
  /**
   * 这条策略创建过的执行会话 id，按创建顺序。
   *
   * 会话 header 里的 `strategy.strategyId` 是同一事实的反向读法；这里留一份正向
   * 索引，重启后不必扫全部会话库就能答出「这条策略跑过什么」。
   */
  readonly executorSessionIds?: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** Executor Session 的执行方式；回测是 `backtest`。 */
export function executionModeOf(executorSession: ExecutorSession): ExecutionMode | 'backtest' {
  return executorSession.execution.kind;
}

/**
 * 一批 Executor Session 涉及哪些账户（回测不占账户）。
 *
 * 这是「策略用过哪些账户」的唯一答案：账户不是策略的属性，从 Executor Session 反查才是视图。
 * @param executorSessions - 候选 Executor Session。
 * @param strategyId - 只算这个策略的 Executor Session；缺省算全部。
 * @returns 去重并按字典序排列的账户 id。
 */
export function accountIdsOfExecutorSessions(executorSessions: readonly ExecutorSession[], strategyId?: string): string[] {
  const ids = new Set<string>();
  for (const executorSession of executorSessions) {
    if (strategyId !== undefined && executorSession.strategyId !== strategyId) continue;
    for (const id of accountIdsOfExecutorSession(executorSession)) ids.add(id);
  }
  return [...ids].sort();
}

/** 一条 Executor Session 的全部账户 id；paper 多市场时是列表，回测为空。 */
export function accountIdsOfExecutorSession(executorSession: ExecutorSession): readonly string[] {
  if (executorSession.execution.kind === 'backtest') return [];
  if (executorSession.execution.kind === 'paper') return executorSession.execution.accounts.map((account) => account.accountId);
  return [executorSession.execution.accountId];
}

/** 主账户 id（多市场 paper 取第一个）；回测没有账户。 */
export function accountIdOfExecutorSession(executorSession: ExecutorSession): string | undefined {
  return accountIdsOfExecutorSession(executorSession)[0];
}

/** 一次交易运行。 */
export interface ExecutorSession {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly strategyId: string;
  readonly execution: ExecutorSessionExecution;
  readonly sessionId: string;
  readonly status: ExecutorSessionStatus;
  /** 这条 Executor Session 生效的风控规则；规则缺失时启动会被拒绝，除非用户显式降级。 */
  readonly riskRuleId: string;
  readonly riskRuleConfigSnapshot?: RiskRuleConfig;
  /**
   * 数据来源快照（provender id）。只用于「这次看的是哪个源」，不参与任何账本计算。
   */
  readonly provenance?: { readonly providerId?: string };
  /** 订单门 latch；持久化在 checkpoint，宿主重启后仍生效。 */
  readonly killSwitch?: boolean;
  readonly createdAt: number;
  readonly startedAt?: number;
  readonly stoppedAt?: number;
}

/** 一次人机审批的结论。 */
export type ApprovalOutcome = 'allowed-once' | 'rejected' | 'unavailable';

/** 规则请求审批时给宿主的最小描述；宿主只负责呈现与收口。 */
export interface RiskApprovalRequest {
  readonly kind: 'order' | 'session-start' | 'protective';
  readonly executorSessionId: string;
  /** 人读的 Executor Session 名;审批卡片的明细用它,不把内部 id 当标题。 */
  readonly executorSessionName?: string;
  /** 执行目标的人读名字;没有账户(回测)时缺席。 */
  readonly accountLabel?: string;
  /** 冻结在这条 Executor Session 上的风控规则 id;审批卡片翻成人话。 */
  readonly riskRuleId?: string;
  readonly instrument?: OrderInstrumentRef;
  readonly side?: string;
  readonly qty?: number;
  readonly type?: 'limit' | 'market';
  readonly limitPrice?: number;
  readonly referencePrice?: number;
  readonly notional?: number;
  readonly stopPrice?: number;
  readonly stopKind?: StopKind;
  readonly timeInForce?: TimeInForce;
  readonly postOnly?: boolean;
  readonly trailingStop?: TrailingStop;
  readonly execution?: string;
  /** 问题呈现；缺省由宿主补。 */
  readonly header?: string;
  readonly question?: string;
  readonly detail?: string;
  readonly approveLabel?: string;
  readonly rejectLabel?: string;
  /** 没有 userQuestions answerer 时是否回退到 ctx.approval；缺省回退。 */
  readonly fallback?: 'approval' | 'deny';
  /** 没有回答时最多等多久；超时按 unavailable 处理。 */
  readonly timeoutMs?: number;
}

/**
 * 列表/详情页用的 Executor Session 聚合指标。
 *
 * 全部是数字而不是可空字段：缺失的数据在 host 侧就是 0（没有推算），界面靠
 * “有没有这一行”区分“0”与“读不到”。
 */
export interface ExecutorSessionSummary {
  readonly executorSessionId: string;
  readonly pnl: number;
  readonly pnlPct: number;
  readonly orders: number;
  readonly trades: number;
  readonly fees: number;
  readonly durationMs: number;
}

/** 订单方向。 */
export type OrderSide = 'buy' | 'sell';

/** 执行语义：交易所侧只区分限价与市价；条件性由修饰字段表达。 */
export type OrderType = 'limit' | 'market';

/** 人读的下单类型；执行时折成 `OrderIntent.type` + 修饰字段。 */
export const ORDER_ENTRY_TYPES = [
  'limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market', 'trailing-stop', 'notional',
  'bracket', 'oco', 'oto',
] as const;

export type OrderEntryType = typeof ORDER_ENTRY_TYPES[number];

export const TIME_IN_FORCES = ['GTC', 'IOC', 'FOK'] as const;

/** 限价单的生效时间。 */
export type TimeInForce = typeof TIME_IN_FORCES[number];

/** 条件单的触发方向：止损或止盈。 */
export type StopKind = 'stop' | 'take-profit';

/** 追踪止损：百分比 + 可选激活价。 */
export interface TrailingStop {
  readonly percent: number;
  readonly activationPrice?: number;
}

/** 订单标的的结构化身份：`venue` + 源侧 `ticker`（不含 venue/市场段）。 */
export interface OrderInstrumentRef {
  readonly venue: string;
  readonly ticker: string;
  /** 规范市场键（`spot` / `linear-usdt` / …）；单市场 venue 可缺省。 */
  readonly market?: string;
}

/** 止盈腿的限价。 */
export interface TakeProfitPrice {
  readonly limitPrice: number;
}

/** 止损腿的触发价；`limitPrice` 给出时是止损限价单。 */
export interface StopLossPrice {
  readonly stopPrice: number;
  readonly limitPrice?: number;
}

/** 平台原生条件单组：括号单 / 二选一（OCO） / 一触发一。 */
export type OrderClass = 'bracket' | 'oco' | 'oto';

/** 订单意图的公共字段。 */
export interface OrderIntentBase {
  readonly clientOrderId: string;
  readonly executorSessionId: string;
  readonly accountId: string;
  /**
   * 标的的结构化身份。
   *
   * 下单链路的上游（图表、票据、执行器适配层）本来就知道 venue 与源侧 ticker；
   * 一路带下来，provider 的 paper/live 适配器只读这里。
   */
  readonly instrument: OrderInstrumentRef;
  readonly side: OrderSide;
  readonly qty: number;
  /**
   * 以计价币金额下单，仅声明 `notional` 订单类型的执行器才接受。
   * 给出时 `qty` 是按参考价折算的估算量，实际成交数量由交易所按金额决定。
   */
  readonly notional?: number;
  readonly basis: string;
  /**
   * 平台原生条件单组（Alpaca bracket / oco / oto）：与 `takeProfit` / `stopLoss` 一起给出。
   *
   * 订单组由交易所托管：入场成交后腿单才生效，OCO 一边成交另一边自动撤。
   * 不支持订单组的执行器必须拒绝，不能把它当普通单提交。
   */
  readonly orderClass?: OrderClass;
  /** 止盈腿（限价）；`orderClass` 为 bracket / oto / oco 时按组规则给出。 */
  readonly takeProfit?: TakeProfitPrice;
  /** 止损腿（触发价，可带限价）；`orderClass` 为 bracket / oto / oco 时按组规则给出。 */
  readonly stopLoss?: StopLossPrice;
  /**
   * 下单时的参考价（最新价/昨收）。
   *
   * 市价单用它兜底成交价；限价单用它做涨跌停校验 —— 限价本身不能拿来做
   * 「相对昨收涨了多少」的分母，否则任何价格都等于 0% 波动。
   */
  readonly referencePrice?: number;
  /**
   * 人读的退出计划(何时止损/止盈/离场);缺省表示这一笔没写。
   *
   * 与 `basis` 分开:开仓理由回答「为什么现在做」,退出计划回答「什么条件下不再持有」。
   * 两者都进决策流;机器触发原因不该挤占这两段自然语言。
   */
  readonly exitPlan?: string;
  readonly reduceOnly?: boolean;
  /** 这张单实际用的杠杆（策略的逐标的设置已经解析并收敛过）。 */
  readonly leverage?: number;
  /** 条件单触发价；限价分支的旧写法也放这里。 */
  readonly stopPrice?: number;
  /** 触发方向；缺省按止损。 */
  readonly stopKind?: StopKind;
  /** 限价单生效时间；缺省 GTC。 */
  readonly timeInForce?: TimeInForce;
  /** 只做 maker；只对限价有意义。 */
  readonly postOnly?: boolean;
  /** 追踪止损；与 `stopPrice` 互斥。 */
  readonly trailingStop?: TrailingStop;
  /**
   * 交易时段：取值来自该执行器 OrderForm 的 `entry.sessions[].value`（缺省 = 常规）。
   *
   * 只带声明过的值；不认识的 provider 应拒绝，不能静默降级成常规时段。
   */
  readonly session?: string;
}

/**
 * 订单意图：限价带限价，市价带参考价；条件性走公共修饰字段。
 *
 * `stopPrice` 把限价单变成**交易所侧的止损限价单**（币安 `type: 'STOP'`）：
 * 价格穿过 `stopPrice` 后，这张限价单才在交易所撮合。它仍然是**限价单**，
 * 因此不违反 D-25（live 禁市价）—— 但它与「宿主侧保护单」有本质区别：
 *
 * - 宿主侧保护单靠 `observePrice` 触发，**网络断了就不触发**（2026-11-01 实测
 *   断了 8.5 小时，恢复后 8 秒才成交，滑点 0.123%）。
 * - 交易所侧止损单**托管在币安**，与 agent 的进程和网络都无关。
 */
export type OrderIntent = OrderIntentBase & (
  | { readonly type: 'limit'; readonly limitPrice: number }
  | { readonly type: 'market'; readonly referencePrice: number }
);

/**
 * 这张限价单是不是「等价格穿过 stopPrice 才生效」的止损限价单。
 * @param intent - 订单意图。
 * @returns 带合法 `stopPrice` 的限价单返回 true。
 */
export function isStopLimit(intent: OrderIntent): intent is Extract<OrderIntent, { type: 'limit' }> & { stopPrice: number } {
  return intent.type === 'limit' && Number.isFinite(intent.stopPrice) && (intent.stopPrice ?? 0) > 0;
}

/** 有没有触发条件（含追踪止损）。 */
export function isConditionalOrder(intent: OrderIntent): boolean {
  return Number.isFinite(intent.stopPrice) && (intent.stopPrice ?? 0) > 0
    ? true
    : intent.trailingStop !== undefined;
}

/** 把执行意图折回人读类型。 */
export function orderEntryTypeOf(intent: OrderIntent): OrderEntryType {
  if (intent.orderClass !== undefined) return intent.orderClass;
  if (intent.trailingStop !== undefined) return 'trailing-stop';
  const conditional = Number.isFinite(intent.stopPrice) && (intent.stopPrice ?? 0) > 0;
  if (intent.notional !== undefined && intent.type === 'market' && !conditional) return 'notional';
  if (intent.type === 'market') {
    if (!conditional) return 'market';
    return intent.stopKind === 'take-profit' ? 'take-profit-market' : 'stop-market';
  }
  if (!conditional) return 'limit';
  return intent.stopKind === 'take-profit' ? 'take-profit-limit' : 'stop-limit';
}

/**
 * 比较用的标的键：venue、市场键与归一后的 ticker 一起进键。
 * @param instrument - 结构化标的。
 * @returns 归一后的比较键。
 */
export function instrumentKeyOf(instrument: OrderInstrumentRef): string {
  const ticker = instrument.ticker.replace(/[^a-z0-9]/gi, '').toUpperCase();
  return `${instrument.venue.toLowerCase()}\u0000${(instrument.market ?? '').toLowerCase()}\u0000${ticker}`;
}

/** 人读的标的标签，只用于展示与诊断；多市场 venue 带上市场键，否则现货与永续同名。 */
export function instrumentLabelOf(instrument: OrderInstrumentRef): string {
  return instrumentSymbolOf({
    venue: instrument.venue,
    ticker: instrument.ticker,
    ...(instrument.market === undefined || instrument.market === '' ? {} : { market: instrument.market }),
  });
}

/** 执行/风控使用的价格：限价取限价，市价取参考价。 */
export function orderPrice(intent: OrderIntent): number {
  return intent.type === 'limit' ? intent.limitPrice : intent.referencePrice;
}

/**
 * 算出某个标的这次该用的杠杆。
 *
 * 优先级是「策略的逐标的设置 > 账户建议值」，再被策略的 `maxLeverage` 压住。
 * 交易所该标的的档位在更下一层收敛（执行器读 `leverageBracket`），因为那需要
 * 网络，而这里是纯函数。
 * @param strategy - 当前策略。
 * @param instrumentId - 下单标的。
 * @param fallback - 策略没写这个标的时的杠杆（通常是账户上的）。
 * @returns 要用的杠杆；三者都没有时 undefined（由执行器沿用交易所现状）。
 */
export function leverageFor(
  strategy: Strategy,
  instrumentId: string,
  fallback?: number,
): number | undefined {
  const plan = strategy.symbolLeverage?.[instrumentId];
  const desired = plan?.leverage ?? fallback;
  const capped = plan?.maxLeverage === undefined || desired === undefined
    ? desired
    : Math.min(desired, plan.maxLeverage);
  return capped;
}

/**
 * 一笔成交。同一张单可以有多笔（部分成交），所以 `clientOrderId` 不是唯一键，
 * `fillId` 才是；缺省时按数组位置区分。
 */
export interface OrderFill {
  readonly clientOrderId: string;
  readonly fillId?: string;
  readonly venueOrderId?: string;
  readonly accountId: string;
  readonly instrument: OrderInstrumentRef;
  readonly side: OrderSide;
  readonly qty: number;
  readonly price: number;
  readonly notional: number;
  /** 手续费折成计价币；读不到时缺省，不编 0。 */
  readonly feeNotional?: number;
  readonly at: number;
}

/**
 * 已被交易所受理、但还没有完全成交的订单。
 *
 * 它刻意不是 {@link OrderFill} 的变体：成交进 `fill` 记录，挂单进 `order-accepted`，
 * 两条路径写进 journal 的东西不同，读侧才不会把「在挂」当成交去算 PnL。
 */
export interface RestingOrder {
  readonly resting: true;
  readonly clientOrderId: string;
  readonly accountId: string;
  /** 结构化标的身份；执行器据它定位上游标的。 */
  readonly instrument: OrderInstrumentRef;
  readonly side: OrderSide;
  readonly type: OrderType;
  /** 人读类型；旧记录可能没有。 */
  readonly entryType?: OrderEntryType;
  readonly qty: number;
  readonly price: number;
  readonly triggerPrice?: number;
  readonly timeInForce?: TimeInForce;
  readonly postOnly?: boolean;
  readonly trailingStop?: TrailingStop;
  /** 受理时已经成交的数量（部分成交），剩余部分仍在挂。 */
  readonly filledQty: number;
  /** 受理时已成交部分的成交额；与 `filledQty` 一起算出均价。 */
  readonly filledNotional?: number;
  /** 受理时的实际成交均价。合约面值记账时，成交额 / 张数不等于交易价格。 */
  readonly filledPrice?: number;
  /** 受理时已成交部分的手续费（折计价币）；折不出来时缺省。 */
  readonly feeNotional?: number;
  readonly venueOrderId?: string;
  readonly createdAt: number;
  /** 平台原生条件单组带出的附属腿单（各自有 clientOrderId）；入场单不填。 */
  readonly legs?: readonly RestingOrder[];
}

/**
 * 交易所对一张单的当前说法。
 *
 * `filledQty` / `filledNotional` 是**累计**值，不是增量 —— 同步只写差额。
 */
export interface OrderStatusView {
  /** 仅在本次新增成交有确定执行价时提供。排队的被动成交按挂单价记账。 */
  readonly incrementalPrice?: number;
  readonly status: 'open' | 'partial' | 'filled' | 'canceled' | 'expired' | 'rejected' | 'unknown';
  readonly filledQty: number;
  readonly filledNotional: number;
  readonly feeNotional?: number;
  readonly venueOrderId?: string;
}

/** 一张单在 journal 里的终态。 */
export type OrderTerminal = 'filled' | 'canceled' | 'expired' | 'rejected';

/**
 * 挂单表的一行：本地账本与交易所两边都折成这个形状。
 *
 * `status: 'venue'` 表示这条只在交易所侧看到（可能是别的系统下的单），我们不认领它。
 */
export interface OpenOrderView {
  readonly clientOrderId: string;
  readonly instrument?: OrderInstrumentRef;
  readonly side?: OrderSide;
  readonly qty?: number;
  readonly price?: number;
  readonly filledQty: number;
  readonly status: OrderStatusView['status'] | 'venue';
  readonly venueOrderId?: string;
  readonly type?: OrderType;
  readonly triggerPrice?: number;
  /**
   * 这一行**没有经过交易所核对**：交易所读不到，给出的是本地账本的原样。
   *
   * 必须显式标出来。静默返回本地账本，会让一张交易所早已没有的单看起来还在挂着
   * —— `coid_543f5c4a34e5` 就是这样在挂单表里活了三天。
   */
  readonly stale?: boolean;
}

/**
 * 账户持仓视图：**适配器的输出**，不是组合行。
 *
 * 场所（paper 账本或执行器快照）用这个形状交付持仓；组合行是
 * {@link PortfolioPosition}（多一列权重与敞口口径）。两者不要互相替代 ——
 * 组合的唯一形状只有一份。
 */
export interface HoldingView {
  readonly instrument: OrderInstrumentRef;
  readonly qty: number;
  readonly avgPrice: number;
  /** 最近观察价；没有行情时等于 avgPrice。 */
  readonly markPrice: number;
  readonly notional: number;
  /**
   * 当前可卖数量（已扣 T+1 锁定与挂着的卖单）。
   *
   * 现金账户专用；衍生品不填。缺席表示这个场所不提供，不是 0。
   */
  readonly sellableQty?: number;
  /** 今天买入、受 T+1 锁定、今天不能卖的数量。 */
  readonly todayQty?: number;
  /** 被挂着的卖单冻结的数量。 */
  readonly frozenQty?: number;
  /** 交易所给的强平价；没有这个字段表示这个场所不提供，不是 0。 */
  readonly liquidationPrice?: number;
  /** 这个仓位当前的杠杆倍数（衍生品）。 */
  readonly leverage?: number;
  /** 这个仓位的保证金模式（衍生品）。 */
  readonly marginMode?: 'cross' | 'isolated';
}

/** 账户聚合视图。 */
export interface AccountSummary {
  readonly cash: number;
  readonly positionsValue: number;
  readonly equity: number;
  readonly pnl: number;
  /** 当日盈亏，按 UTC 日切。 */
  readonly dayPnl: number;
  /**
   * 这次 Executor Session 的初始资金(权益口径)。
   *
   * live/testnet 用 Executor Session 启动时账户里**真实**的权益,paper 用账户上配置的起始现金,
   * 回测用 `execution.initialCash`。缺失(旧 host / 读不到)时界面画 `—`,
   * 不拿 10_000 之类的常量冒充。
   */
  readonly startingEquity?: number;
}

/**
 * Executor Session 的账户权益曲线上的一个点。
 *
 * 由宿主从会话日志里的 venue 快照（book/reconcile）与成交重放合成，快照之间用
 * 持仓标的的历史收盘价标市值；不是按读取时刻采的样。
 */
export interface EquityPoint {
  /** 采样时刻(epoch 毫秒)。 */
  readonly at: number;
  /** 账户权益:现货是现金 + 持仓市值,衍生品用执行器给出的权益。 */
  readonly equity: number;
  /** 当时的现金。 */
  readonly cash: number;
  /** 当时的持仓市值。 */
  readonly positionsValue: number;
  /**
   * 这一条是**每次请求现算的"现在"**，不是台账里写下的采样。
   *
   * 它存在的理由是：`position.csv` 只在仓位变化时写，曲线否则会停在最后一次
   * 写盘的价格上。但它每被请求一次 `at` 就是新的 `now()`，客户端若按 `at`
   * 去重就会**每轮多留一个点、永不回收** —— 长时间挂着的页面里那条曲线会
   * 以每 5 秒一个点的速度无限长下去。所以它必须带这个标记：客户端在合并新
   * 一帧前先丢掉上一帧的合成点，同一个时刻只留一份。
   */
  readonly live?: boolean;
}

/**
 * 策略目录里的一项。
 *
 * `kind` 是必需的:目录行的「大小」是条目数而不是字节数,界面据此换一种读法,
 * 不能靠名字以 `/` 结尾来猜。
 */
export interface StrategyFileEntry {
  readonly name: string;
  readonly kind: 'file' | 'directory';
  /** 文件字节数;目录为 0(见 `entries`)。 */
  readonly size: number;
  /** 目录直接子项数;文件没有。 */
  readonly entries?: number;
  /** 最后修改时间(epoch 毫秒);读不到时为 0。 */
  readonly updatedAt: number;
}

/** 策略目录的真实清单。 */
export interface StrategyFiles {
  /** 相对工作区的目录,例如 `strategies/btc-breakout`。 */
  readonly path: string;
  /** 同一目录的绝对路径;交给 agent 直接读文件。旧 host 不返回。 */
  readonly absolutePath?: string;
  readonly files: readonly StrategyFileEntry[];
}
