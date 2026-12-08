// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行器注册表。
 *
 * 核心只内置 paper；testnet/live 由插件注册。这张表是「谁能真正 place」的唯一
 * 入口 —— Executor Session 的账户 `executorId` 决定它用哪一个，缺失时启动 Executor Session 直接失败，
 * 不会静默退回 paper。
 *
 * @module dsh-invest/host/trading/executors
 */

import type { DepthSnapshot } from '../../shared/detail.ts';
import type { StreamTrade } from '../../shared/invest/stream.ts';
import type { LocalizedText } from '../../shared/locale.ts';
import type { AccountState, CredentialField, ExecutionMode, OrderEntryType, OrderIntent, OrderSide, OrderInstrumentRef, OrderStatusView, OrderType, HoldingView, RestingOrder, TimeInForce, TradingAccount } from '../../shared/trading/index.ts';
import type { LiveSocket } from '../feed/live.ts';
import type { CredentialStoreOptions, ProviderCredentials } from './credentials.ts';
import { describeError } from '../../shared/errors.ts';
import type { EgressFetch } from '../feed/egress.ts';
import type {
  ExecutorAccountEvent, ExecutorText, OrderForm, OrderFormEntry, OrderFormField, OrderFormFeed, OrderFormPreview,
  OrderFormPreviewRequest, OrderFormPrice, OrderFormQuantity, OrderFormSettlement,
} from 'dsh-invest-executor';
export type {
  ExecutorText, OrderForm, OrderFormEntry, OrderFormField, OrderFormFeed, OrderFormPreview,
  OrderFormPreviewRequest, OrderFormPrice, OrderFormQuantity, OrderFormSettlement,
};

/* 执行器 id 的构造与解析只有一份实现，host 半与浏览器半共用。 */

/**
 * 执行器自己完成、但**不是用户动作**引起的账户事件。
 *
 * 第一个成员是强制平仓；以后 ADL/到期结算可以加到同一个判别联合里，核心只按
 * `kind` 分派。金额单位由 `currency` 标明（USDⓈ-M 是 USDT，COIN-M 是币）。
 */
export interface TradingEffectLiquidation {
  readonly kind: 'liquidation';
  /** 稳定 id，也是合成订单的 `clientOrderId`；同一笔持仓重放时不变。 */
  readonly effectId: string;
  readonly accountId: string;
  readonly instrument: OrderInstrumentRef;
  readonly side: OrderSide;
  readonly qty: number;
  readonly price: number;
  /** 合约面名义；COIN-M 是 USD，USDⓈ-M 是 USDT。 */
  readonly notional: number;
  readonly currency: string;
  readonly feeNotional?: number;
  readonly at: number;
  readonly reason: 'maintenance-margin' | 'adl' | 'settlement';
  /** 强平同时撤掉的挂单 id；适配器据此写 `order/canceled`。 */
  readonly canceledOrderIds?: readonly string[];
  readonly detail: {
    readonly markPrice: number;
    readonly equity: number;
    readonly maintenanceMargin: number;
    readonly liquidationPrice?: number;
    readonly badDebt?: number;
  };
}

export type TradingEffect = TradingEffectLiquidation;

/**
 * 原生改单的修改量。
 *
 * `qty` 是改单后的**总**数量（含已成交），与交易所 replace/amend 的语义一致；
 * 未给出的字段沿用原订单。`price` / `triggerPrice` 分别对应限价与条件触发价。
 */
export interface OrderModification {
  readonly qty?: number;
  readonly price?: number;
  readonly triggerPrice?: number;
  readonly timeInForce?: TimeInForce;
  readonly postOnly?: boolean;
}

/**
 * 交易所账户快照。
 *
 * 能读到的字段才出现：没读到（或该市场不提供）的保持 undefined，不写成 0。
 * `cash` 是账户现金，`equity` 是总权益；`availableCash` 是可用现金，`buyingPower`
 * 是购买力（可能含融资额度），两者不是一回事。
 */
export interface TradingAccountSnapshot {
  readonly cash: number;
  readonly positions: readonly HoldingView[];
  readonly equity?: number;
  readonly availableCash?: number;
  /** 购买力：券商允许动用的总额度（可能大于可用现金）。 */
  readonly buyingPower?: number;
  /** 已冻结（挂单占用）的现金。 */
  readonly frozenCash?: number;
  /** 已用保证金（初始/占用）。 */
  readonly margin?: number;
  /** 维持保证金。 */
  readonly maintenanceMargin?: number;
  /** 未实现盈亏（账户币种）。 */
  readonly unrealizedPnl?: number;
  /** 已实现盈亏（账户币种）。 */
  readonly realizedPnl?: number;
  /** 当日盈亏（账户币种）。 */
  readonly dayPnl?: number;
  /** 风险率：交易所口径，0–1 或百分比均按原样报告。 */
  readonly riskRatio?: number;
}

/** 执行器最小面。 */
export interface TradingExecutor {
  /** 合约面值、互补结果等由执行场所定价。数量为交易单位，返回风控计价币金额。 */
  riskNotional?(ticker: string, side: 'buy' | 'sell', qty: number, price: number, account: TradingAccount): number | Promise<number>;
  readonly id: string;
  /** 这个执行器支持哪些执行模式；新 id 只支持一个 mode。 */
  readonly modes: readonly ExecutionMode[];
  /** 执行模式；与 id 前缀一致，但读它，不从 id 推。 */
  readonly mode?: ExecutionMode;
  /** 这个执行器支持的订单类型；缺省只有 limit，旧插件不受影响。 */
  readonly orderTypes?: readonly OrderType[];
  /** 人读的下单类型；缺省回落到 orderTypes。 */
  readonly orderEntryTypes?: readonly OrderEntryType[];
  readonly timeInForces?: readonly TimeInForce[];
  readonly postOnly?: boolean;
  /** 账户页按提供商协议渲染的凭据字段；不声明表示不需要密钥。 */
  readonly credentialFields?: readonly CredentialField[];
  /**
   * 这个执行器自己的凭据读写面。
   *
   * 有它，核心就**不再**替 provider 存取密钥：创建/修改账户时把用户填的值交给
   * {@link ProviderCredentials.write}，下单/快照/探测时由执行器自己
   * {@link ProviderCredentials.read}。没有它 = 这个执行器不需要密钥。
   */
  readonly credentials?: ProviderCredentials;
  /** 这个执行器是现货还是衍生品；界面据此决定要不要显示杠杆/保证金字段。 */
  readonly market?: 'spot' | 'perp';
  /**
   * 这个执行器属于哪个行情 venue。paper 执行器按 venue 拆分时必须声明它；
   * 旧执行器不关心 venue，保持 undefined。
   */
  readonly venue?: string;
  /**
   * 这个执行器交易的**规范市场键**（湖的身份：`spot` / `linear-usdt` / `inverse-btc` / `stock` / `etf` …）。
   *
   * 自定义 id 不一定是 `<mode>:<venue>:<marketType>`：例如日线变体是
   * `paper:tencent:stock:1d`，id 里切不出可靠的市场段。执行器与工厂都自带它，
   * 不从 id 推导。
   */
  readonly marketType?: string;
  /**
   * 这个执行器只读的数据周期（例如日线变体是 `1d`）。
   *
   * 它同时是「为什么这个执行器 exist」的说明：同一个市场可以有全周期与只吃日线
   * 的两个执行器，消费方不必从 id 后缀猜。
   */
  readonly timeframe?: string;
  /** 记账币（`USDT` / `BTC` / `CNY` / `HKD` / `USD` …）；现货账户显示余额/费用时不用再猜。 */
  readonly settleCurrency?: string;
  /** 账户性质：现金、保证金还是衍生品。缺省按 `market` 推断（spot=cash / perp=derivative）。 */
  readonly accountKind?: 'cash' | 'margin' | 'derivative';
  /** 是否支持杠杆。不声明时按 `market === 'perp'` 兜底。 */
  readonly supportsLeverage?: boolean;
  /** 最大杠杆；未知时缺省。 */
  readonly maxLeverage?: number;
  /** 是否允许做空（现金现货/ETF 不行，永续可以）。 */
  readonly supportsShort?: boolean;
  /** 是否支持止盈止损；现金股票/ETF 不声明保护单。 */
  readonly supportsTpSl?: boolean;
  /** 手续费（基点）；给界面估算与 agent 说明用，不参与撮合。 */
  readonly fees?: { readonly makerBps?: number; readonly takerBps?: number };
  /**
   * 费用明细；下单票据用它估算佣金/印花税/过户费。
   *
   * `fees` 只有一个 bps，表达不了「佣金最低 5 元、卖出才收印花税」这类现金账户
   * 的真实口径。两者可以并存：`fees` 是给通用展示的简写。
   */
  readonly feeSchedule?: {
    readonly commissionBps: number;
    readonly commissionMin: number;
    readonly transferBps?: number;
    readonly stampDutyBps?: number;
    readonly stampDutyOnSellOnly?: boolean;
    readonly handlingBps?: number;
    readonly regulatoryBps?: number;
  };
  /** 一手多少股/张；给下单数量提示用。 */
  readonly lotSize?: number;
  /** 涨跌停幅度（基点，1000 = 10%）；给票据提示用，不参与撮合。 */
  readonly priceLimitBps?: number;
  /** 结算周期：成交后几个交易日可用（`0` = T+0，`1` = T+1，`2` = T+2）。 */
  readonly settlementDays?: number;
  /** 人读说明（双语）；执行器 id 不好看的地方用它。 */
  readonly description?: LocalizedText;
  /**
   * 是否出现在 `/executors` 的“可新建”列表里。
   *
   * 插件可以用它把执行器从可新建列表里隐藏，但保留给已有账户/历史 Executor Session ——
   * runtime 仍然要能找到它，所以不能从注册表删掉，只能由路由过滤。
   */
  readonly selectable?: boolean;
  /**
   * 按账户与标的产出的下单表单。
   *
   * 只含规则，不含账户状态（现金、可卖、持仓）。抛 `not-covered` 表示这个标的
   * 不能下单；返回 undefined 表示执行器不提供表单，界面显示「没有下单界面」。
   */
  orderForm?(input: { readonly account: TradingAccount; readonly ticker: string }): Promise<OrderForm | undefined>;
  /**
   * 只算不下的预演。
   *
   * 用执行器自己的步长/最小名义/取整规则算一遍，回答「这单会变成什么样」；
   * 不占额度、不写日志、不碰交易所。
   */
  previewOrder?(intent: OrderIntent, account: TradingAccount): Promise<OrderPreview | undefined>;
  /**
   * 提交订单。
   *
   * 返回 {@link RestingOrder} 表示「已受理但没完全成交」，其余返回值按成交处理
   * （旧插件只实现后者）。未成交不再是异常 —— 挂单是实盘的正常状态。
   */
  place(intent: OrderIntent, account: TradingAccount): Promise<unknown>;
  /**
   * 可选：改账户级的保证金/持仓模式（衍生品）。
   *
   * 票据的 account.setMarginMode / account.setPositionMode 走这里；paper 可以不实现。
   * 实现方要保证下一笔 place 用同一份账户事实（适配层会把更新后的 TradingAccount 传回来）。
   */
  configureAccount?(account: TradingAccount, settings: {
    readonly instrument?: string;
    readonly marginMode?: 'cross' | 'isolated';
    readonly positionMode?: 'one-way' | 'hedge';
  }): Promise<void>;
  /**
   * 可选：查一张挂单现在怎么样了。
   *
   * 没有这个方法的执行器只会产生「立即成交或失败」，与加挂单之前完全一样。
   * 成交量/成交额都是**累计**值，同步侧只写差额。
   */
  orderStatus?(account: TradingAccount, order: RestingOrder): Promise<OrderStatusView>;
  /**
   * 可选：原生改单。
   *
   * 只修改给出的字段，返回交易所对这张单的**最新累计状态**；不知道结果时抛错，由
   * 适配层记成未知并交给对账，不能盲目撤单重发。交易所如果通过「替换」实现改单
   * （换一个新的 venue 单号），返回的 `venueOrderId` 就是新单号。
   */
  modify?(account: TradingAccount, order: RestingOrder, change: OrderModification): Promise<OrderStatusView>;
  /**
   * 真实账户的现金与持仓。testnet/live **必须**实现它：账户页、组合与风控都读
   * 这一份。不实现时 `snapshotOf` 会明确失败（`snapshot-unavailable`），而不会
   * 回落到 paper 的 10_000。
   *
   * `equity` 是给**衍生品**账户的口子：它们的权益不等于 `cash + Σ notional`（仓位是
   * 敞口，不是买下的资产）。缺省时运行时按现货口径 `cash + Σ notional` 汇总。
   */
  snapshot?(account: TradingAccount): Promise<TradingAccountSnapshot>;
  /**
   * 可选：**某一条 Executor Session** 的账户快照。
   *
   * 有些执行器的账本按 Executor Session 存（例如 paper），而 `snapshot` 只答「账户当前状态」。
   * 当宿主明确点名一条 Executor Session（Executor Session 详情页、`result.json` 采样）时优先用它。
   * testnet/live 不需要实现：交易所的账户状态不分 Executor Session。
   */
  snapshotExecutorSession?(account: TradingAccount, executorSessionId: string): Promise<TradingAccountSnapshot>;
  /**
   * 可选：账本由执行器持有时，返回一条 Executor Session 的**当前状态**（可 JSON 序列化）。
   *
   * 核心不解释这个 blob，只把它写进该 Executor Session 的 `checkpoint.json` 的 `state`；
   * 恢复时原样交回 {@link restoreState}。这就是「账本在 Executor Session 目录、计算在执行器」
   * 的接缝：paper 的现金/持仓/资金费游标都归执行器，落盘归核心。
   *
   * 只给按 Executor Session 记账的执行器（paper）实现；live/testnet 的状态在交易所。
   * @param executorSessionId - 要读的 Executor Session。
   * @returns 可序列化状态；还没有账本时 `undefined`。
   */
  readState?(executorSessionId: string): unknown;
  /**
   * 可选：恢复 {@link readState} 写下的状态。
   *
   * 宿主重启后、Executor Session 处于 `interrupted` 时调用；实现方应当只接受自己写过的形状，
   * 坏数据必须抛错，不能静默清空一本可能有仓位的账。
   */
  restoreState?(executorSessionId: string, state: unknown): void;
  /** 可选：真实账户的未成交订单。 */
  openOrders?(account: TradingAccount): Promise<readonly unknown[]>;
  /** 撤单。已排队的模拟委托先结算撤单前收到的成交，只撤剩余量。 */
  cancel?(account: TradingAccount, clientOrderId: string, venueOrderId?: string): Promise<boolean>;
  /** 可选：启动/恢复前与交易所对账；paper 无外部状态，默认一致。 */
  reconcile?(account: TradingAccount): Promise<{ ok: boolean; message?: string }>;
  /** 可选：人类点「测试」时探测连接；不实现则视为不支持测试。 */
  probe?(account: TradingAccount): Promise<{ state: AccountState; message?: string }>;
  /**
   * 可选：订阅**账户私有推送**（交易所的用户数据流）。
   *
   * 这是「别人在远程下的单我们也看得见」的唯一低延迟通道：`snapshot` /
   * `openOrders` 都是拉取，靠它们只能定期发现变化。用户数据流是推的 ——
   * 余额变动、仓位变动、订单成交都会立刻到。
   *
   * 返回值是**退订函数**：runtime 在 dispose / 账户移除时调用它。
   * 实现方负责重连；这里不要求调用方兜住网络错误。
   */
  watch?(account: TradingAccount, onEvent: (event: ExecutorAccountEvent) => void): () => void;
  /**
   * 可选：让执行器推进自己的账本（估值、资金费、维持保证金检查），返回本次发生的
   * **非用户动作**账户事件。核心只负责把它们写进 journal。
   *
   * `acknowledged` 是宿主已经写进 journal 的 effect id；执行器据此清掉待发队列。
   * 只有 paper 执行器实现；live/testnet 由交易所侧事件另行处理。
   */
  advance?(
    account: TradingAccount,
    executorSessionId: string,
    input: { readonly acknowledged: readonly string[] },
  ): Promise<readonly TradingEffect[]>;
}

export type { ExecutorAccountEvent };

/** 一根已安装的历史 bar（paper 撮合与估值用）。 */
export interface PaperBar {
  readonly at: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  /**
   * 上一根已安装 bar 的收盘价（交易所的「昨收」）。
   *
   * 没有它时涨跌停只能拿当日开盘价近似；有它时撮合能判「一字板不能成交」，
   * 并让限价单的涨跌停校验有正确分母。
   */
  readonly prevClose?: number;
}

/** 一个标的的交易精度/最小下单约束（湖的 `instrument.json`）。 */
export interface PaperInstrument {
  /** 展示名（湖里的中文简称）；ST 判定等交易所规则会用到。 */
  readonly name?: string;
  readonly tickSize?: number;
  readonly stepSize?: number;
  readonly minQty?: number;
  readonly minNotional?: number;
  readonly pricePrecision?: number;
  readonly quantityPrecision?: number;
  /** 上市时刻（epoch 毫秒）；新股前几日的涨跌停规则用它。 */
  readonly listedAt?: number;
  /** 反向合约每张多少 USD（COIN-M）；缺省时由执行器按 100 兜底。 */
  readonly contractSize?: number;
}

/** 一条资金费结算记录（线上 fundingRate 或湖的 funding 序列）。 */
export interface PaperFundingRecord {
  readonly at: number;
  readonly rate: number;
  readonly markPrice?: number;
}

/**
 * 一次 paper/replay 行情读取的身份。
 *
 * 四个字段都是结构化的：`venue`/`marketType` 定位行情源的市场（线上 feed 或湖），
 * `exchange`/`ticker` 定位标的（`exchange` 是湖里的交易所前缀，线上读忽略）。
 * **不要**把交易面的 `instrumentId` 直接传进来再让核心拆字符串 —— 各 provider 的
 * `instrumentId` 语法不同（`tencent:sh600519`、`BINANCE:BTCUSDT`、`polymarket:0x…`），
 * 拆法属于 provider 自己的协议知识。
 */
/** 预演结果：这笔单被规整成什么样。 */
export interface OrderPreview {
  /** 规整后的数量。 */
  readonly qty: number;
  /** 规整后的价格（限价单是限价，市价单是参考价）。 */
  readonly price: number;
  /** 名义价值 = qty × price。 */
  readonly notional: number;
  /** 预估手续费（计价币）。 */
  readonly fee?: number;
  /** 交易所的最小名义；低于它会拒单。 */
  readonly minNotional?: number;
  /** 最小下单量。 */
  readonly minQty?: number;
  /** 数量步长。 */
  readonly stepSize?: number;
  /** 预演发现的问题（会被拒的理由）。 */
  readonly issues?: readonly string[];
}

export interface PaperMarketRef {
  /** 行情 venue（线上 feed 的 venue，也是湖的一级身份）。 */
  readonly venue: string;
  /** 市场键：`spot` / `linear-usdt` / `stock` / `etf` / `prediction` … */
  readonly marketType: string;
  /** 湖里的交易所/驱动 id：`sh` / `sz` / `bj` / `hk` / `binance` / `coinbase` …；线上读忽略。 */
  readonly exchange: string;
  /** 交易面 ticker（不含 venue 段；`600519` / `BTCUSDT` / `0x…`）。 */
  readonly ticker: string;
}

/** 读一根 paper bar 的查询。 */
export interface PaperBarQuery extends PaperMarketRef {
  /**
   * 只认这个周期（日线执行器必须钉死 `1d`，不能因为源同时提供 `1m` 就悄悄用
   * 分钟线撮合）。
   *
   * 省略时 paper 取 venue 声明里**最细**的一档：撮合粒度由数据源自己的能力决定，
   * 不由本地下载过什么决定（replay 才按冻结窗口的周期读湖）。
   */
  readonly timeframe?: string;
}

/** 读 paper instrument 元数据的查询。 */
export type PaperInstrumentQuery = PaperMarketRef;

/** 读 paper 资金费记录的查询。 */
export interface PaperFundingQuery extends PaperMarketRef {
  readonly from: number;
  readonly to: number;
}

/** 一个标的所在市场的当前交易时段。 */
export interface PaperMarketSession {
  /** 现在是否在连续交易时段内。 */
  readonly open: boolean;
  /** 本交易日第一段开盘（epoch 毫秒）；闭市/连续市场缺省。 */
  readonly start?: number;
  /** 下一次开盘（epoch 毫秒）；盘中缺省。 */
  readonly nextOpenAt?: number;
}

/**
 * paper 执行器的**数据面**。
 *
 * 价格（{@link PaperMarketData.bar}）**只读线上**：paper 撮合要的是交易所此刻
 * 的真实价，湖里那份下载好的历史可能停在下单前的几分钟甚至几天，拿它算成交价
 * 就是拿历史价成交。本地价格只属于 replay（冻结窗口的回放），由 replay 自己的
 * 数据面提供。
 *
 * `instrument` 不是撮合价：它是静态的合约规格。宿主优先用线上目录能给的
 * `tickSize` / `name` 覆盖湖，湖再补 `stepSize` / `minQty` / `minNotional` /
 * `contractSize`；两边都没有时返回 undefined，由执行器降级（不取整）。
 *
 * `funding` 是**已经发生**的资金费结算记录。paper 的 binance 永续在 provider 内
 * 直接读线上 `fundingRate` 端点；宿主注入的这个面是本地历史面，留给 replay 与
 * 尚未线上化的 provider。读不到时返回 undefined，由执行器保留游标重试。
 *
 * 为什么由宿主提供而不是执行器自己读：行情面/湖的寻址、缓存与降级规则属于
 * 数据平面；执行器只该关心「这个标的最后一根 bar 是什么」「这段时间结算了几笔
 * 资金费」。
 */
export interface PaperMarketData {
  /** 未支持双通道返回 undefined，已支持但尚无可靠盘口返回 null。回放不连接实时流。 */
  orderFlow?(query: PaperMarketRef): Promise<PaperOrderFlow | null | undefined>;
  /** 线上最后一根 trade bar；读不到新鲜数据时 undefined（不回退本地历史）。 */
  bar(query: PaperBarQuery): Promise<PaperBar | undefined>;
  /** 标的的 tick/step/minNotional；没有 instrument.json 时 undefined（不做取整）。 */
  instrument(query: PaperInstrumentQuery): Promise<PaperInstrument | undefined>;
  /** 已发生的资金费结算记录；没有驱动/未回填时 undefined。 */
  funding(query: PaperFundingQuery): Promise<readonly PaperFundingRecord[] | undefined>;
  /**
   * 标的所在市场的交易时段；`undefined` = 连续市场（币安、外汇）。
   *
   * 由 venue 的时钟（时区、时段、节假日）算出来。闭市时现金账户引擎不能用旧
   * bar 撮合，市价单要明确拒绝，限价单挂到下一交易时段。
   */
  session?(query: PaperMarketRef, at: number): Promise<PaperMarketSession | undefined>;
}

/**
 * 纸面订单流的行情等级。
 *
 * `depth-trades`：盘口 + 逐笔，按排队估算撮合；
 * `depth`：只有盘口快照，按可见深度做保守撮合；
 * `trades`：只有逐笔成交，按严格穿越限价的成交驱动撮合。
 */
export type PaperOrderFlowTier = 'depth-trades' | 'depth' | 'trades';

/** 同一条订阅内的单调序号。断流或重订阅换 epoch，旧队列必须重新定位。 */
export interface PaperOrderFlow {
  /** 稳定的行情身份，跨重连识别同一盘口。epoch 只用于检测逐笔断流。 */
  readonly streamKey?: string;
  readonly epoch: string;
  /** 缺省按 `depth-trades` 解释（旧生产者与测试）。 */
  readonly tier?: PaperOrderFlowTier;
  /** 盘口快照；`trades` 档没有。 */
  readonly depth?: DepthSnapshot;
  readonly seq: number;
  /** 逐笔成交；`depth` 档是空数组。 */
  readonly trades: readonly (StreamTrade & { readonly seq: number })[];
}

/** 一个标的的实际费率（基点）。 */
export interface PaperAccountFees {
  readonly makerBps: number;
  readonly takerBps: number;
}

/** 一个标的的杠杆/维持保证金档位。 */
export interface PaperLeverageBracket {
  readonly maxLeverage?: number;
  /** 维持保证金率（基点，100 = 1%）。 */
  readonly maintenanceMarginBps?: number;
}

/**
 * paper 的**账户级**数据面：费率档位、杠杆档位、维持保证金档位。
 *
 * 这些不是公开行情：交易所通常要签名接口。`source: 'preset'` 是显式近似，
 * `source: 'live'` 表示读的是只读凭据/连接。执行器只读它，绝不下单。
 */
export interface PaperAccountData {
  readonly source: 'preset' | 'live';
  fees(symbol: string): Promise<PaperAccountFees | undefined>;
  leverageBracket(symbol: string): Promise<PaperLeverageBracket | undefined>;
}

/**
 * 一个显式的 preset 账户数据面。
 *
 * 没有只读凭据时的默认：所有标的使用同一组费率/杠杆/维持保证金，界面上必须
 * 标成「按 preset 估算」，不能假装是用户账户的真实档位。
 * @param input - 费率与可选的杠杆/保证金档位。
 * @returns 只读的 `PaperAccountData`。
 */
export function paperPresetAccountData(input: {
  readonly makerBps: number;
  readonly takerBps: number;
  readonly maxLeverage?: number;
  readonly maintenanceMarginBps?: number;
}): PaperAccountData {
  const fees: PaperAccountFees = { makerBps: input.makerBps, takerBps: input.takerBps };
  const bracket: PaperLeverageBracket = {
    ...(input.maxLeverage === undefined ? {} : { maxLeverage: input.maxLeverage }),
    ...(input.maintenanceMarginBps === undefined ? {} : { maintenanceMarginBps: input.maintenanceMarginBps }),
  };
  return {
    source: 'preset',
    async fees() { return fees; },
    async leverageBracket() { return bracket; },
  };
}

/**
 * 一个工作区的执行器作用域。
 *
 * 代理是用户随时会改的设置,而执行器按工作区常驻 —— 所以出站面必须是**函数**,
 * 每次请求时按该工作区当前设置解析,不能在建执行器时定死。
 */
export interface ExecutorScope {
  readonly root: string;
  /** 按账户所属连接(或全局)解析出站面。 */
  egress(connectionId?: string): Promise<EgressFetch>;
  readonly now: () => number;
  /**
   * 执行器的诊断出口；缺省静默。
   *
   * provider 自己知道「有持仓但资金费记录读不到」这类业务事实，核心不该替它
   * 猜；宿主把 `log.warn` 挂在这里，警告就只报一次、带进程级命名空间。
   */
  readonly warn?: (message: string) => void;
  /**
   * paper 执行器的数据面。缺省市面上没有行情时由执行器逐次降级。
   *
   * 价格走线上；标的规格走本地湖；资金费由 provider 决定（binance 永续走线上，
   * 其余回落到这里）。这里是**数据**不是计算：宿主只回答「最后一根 bar、哪几条
   * 资金费」，手续费、保证金、资金费怎么入账仍然在 paper 执行器里。
   */
  readonly paper?: PaperMarketData;
  /**
   * 建一条 WebSocket（已按工作区设置应用代理）。
   *
   * 执行器要跑交易所的用户数据流就得自己开连接，而「代理怎么走」是宿主的设置，
   * 不在插件里 —— 所以由宿主注入。缺省时执行器可以退回 `ws` 直连。
   */
  connect?(url: string): Promise<LiveSocket>;
  /**
   * 造一份 provider 自己的凭据存储（默认实现 = 官方凭据域 + 启动环境兜底）。
   *
   * provider 不该 value-import 核心，所以默认实现由宿主通过作用域注入；执行器
   * 在自己的工厂里调用它，核心只负责把读写委托回去。
   */
  credentialStore(options: CredentialStoreOptions): ProviderCredentials;
}

/**
 * 执行器工厂。
 *
 * 微内核只认识这张表:核心在自己每个工作区的 registry 里用 {@link ExecutorScope}
 * 调用工厂,插件因此不需要知道工作区、设置或代理怎么读。
 */
export interface ExecutorFactory {
  /** 与 `TradingExecutor.id` 同一份取值(注册表用它去重)。 */
  readonly id: string;
  /** 行情 venue;见 {@link TradingExecutor.venue}。 */
  readonly venue?: string;
  /** 工厂只产出一个 mode；id 必须是 `<mode>:<venue>:<marketType>`。 */
  readonly mode?: ExecutionMode;
  /**
   * 这个工厂交易的规范市场键；见 {@link TradingExecutor.marketType}。
   *
   * id 里的市场段不一定读得回来（日线变体是 `paper:binance:spot:1d`），所以工厂要
   * 自带它；不从 id 推导。
   */
  readonly marketType?: string;
  create(scope: ExecutorScope): TradingExecutor;
}

/** 注册表。 */
export interface ExecutorRegistry {
  register(executor: TradingExecutor): () => void;
  /**
   * 注册一个按工作区实例化的执行器工厂。
   * @param factory - 工厂;核心在每次建工作区 registry 时调用它。
   * @returns 撤销注册。
   */
  registerFactory(factory: ExecutorFactory): () => void;
  /** 当前注册的工厂(快照)。 */
  factories(): readonly ExecutorFactory[];
  get(id: string): TradingExecutor | undefined;
  list(): readonly TradingExecutor[];
}

/** 构造参数。 */
export interface ExecutorRegistryOptions {
  /**
   * 后备表:本表没有的 id 从这里找。
   *
   * 按工作区建的那张表用它挂到全局插件表上:核心执行器是**每工作区一份**(它们
   * 要按该工作区的代理设置出站),而插件执行器仍然只有一份。`list` 会合并两张
   * 表并按 id 去重(本表先到先得)。
   */
  readonly fallback?: ExecutorRegistry;
}

/**
 * 造一个执行器注册表。
 * @param options - 后备表(可选)。
 * @returns 空表。
 */
export function createExecutorRegistry(options: ExecutorRegistryOptions = {}): ExecutorRegistry {
  const entries = new Map<string, TradingExecutor>();
  const factoryEntries = new Map<string, ExecutorFactory>();
  const fallback = options.fallback;
  return {
    register(executor) {
      if (executor.id.trim() === '') throw new Error('executor id is required');
      if (entries.has(executor.id)) throw new Error(`duplicate executor: ${executor.id}`);
      entries.set(executor.id, executor);
      return () => {
        if (entries.get(executor.id) === executor) entries.delete(executor.id);
      };
    },
    registerFactory(factory) {
      if (factory.id.trim() === '') throw new Error('executor factory id is required');
      if (factoryEntries.has(factory.id)) throw new Error(`duplicate executor factory: ${factory.id}`);
      factoryEntries.set(factory.id, factory);
      return () => {
        if (factoryEntries.get(factory.id) === factory) factoryEntries.delete(factory.id);
      };
    },
    factories() {
      // 插件工厂挂在全局表上;工作区表只做实例化,不复制工厂。
      return [...factoryEntries.values(), ...(fallback?.factories() ?? [])];
    },
    get: (id) => entries.get(id) ?? fallback?.get(id),
    list: () => {
      const merged = new Map<string, TradingExecutor>();
      for (const executor of entries.values()) merged.set(executor.id, executor);
      for (const executor of fallback?.list() ?? []) {
        if (!merged.has(executor.id)) merged.set(executor.id, executor);
      }
      return [...merged.values()];
    },
  };
}


/** 懒实例化执行器注册表的构造面。 */
export interface LazyExecutorRegistryOptions {
  readonly scope: ExecutorScope;
  /** 工厂来源（通常是全局插件表）；每次 get/list 都重新读，晚到的工厂也能生效。 */
  readonly factories: () => readonly ExecutorFactory[];
  readonly fallback?: ExecutorRegistry;
  /** 外部持有的失败表（factory id → message）；缺省内部新建。 */
  readonly failures?: Map<string, string>;
  readonly warn?: (message: string) => void;
}

/** 懒实例化注册表；额外暴露失败表供 `/health` 与 `executor-missing` 使用。 */
export interface LazyExecutorRegistry extends ExecutorRegistry {
  failures(): ReadonlyMap<string, string>;
}

/**
 * 造一个**按需实例化**的执行器注册表。
 *
 * 为什么不能构造时只实例化一次：插件可能在工作区 runtime 建好之后才 apply 或
 * 重新 apply。那样后到的工厂永远进不了实例表，`get()` 返回 undefined，界面只看到
 * `executor-missing`，而日志里只有一行没人看得见的 warn。这里在每次 `get`/`list`
 * 前按工厂签名补实例化；工厂集合变了（注册/卸载/重载）才清掉失败并重试。
 * @param options - 构造面。
 * @returns 注册表。
 */
export function createLazyExecutorRegistry(options: LazyExecutorRegistryOptions): LazyExecutorRegistry {
  const registry = createExecutorRegistry(options.fallback === undefined ? {} : { fallback: options.fallback });
  const failures = options.failures ?? new Map<string, string>();
  /*
   * 用**工厂对象身份**而不是 id 记录「试过」：provider 重新 apply 时会注册一个新的
   * 工厂对象，即使 id 不变也要重试；同一个失败对象不会被每次 get 反复实例化。
   */
  const attempted = new WeakSet<ExecutorFactory>();
  const instantiate = (factory: ExecutorFactory): void => {
    attempted.add(factory);
    try {
      registry.register(factory.create(options.scope));
      failures.delete(factory.id);
    } catch (error) {
      const message = describeError(error);
      failures.set(factory.id, message);
      options.warn?.(`执行器工厂 ${factory.id} 实例化失败:${message}`);
    }
  };
  const ensure = (onlyId?: string): void => {
    for (const factory of options.factories()) {
      if (onlyId !== undefined && factory.id !== onlyId) continue;
      if (attempted.has(factory)) continue;
      if (registry.get(factory.id) !== undefined) continue;
      instantiate(factory);
    }
  };
  ensure();
  return {
    ...registry,
    get: (id) => { ensure(id); return registry.get(id); },
    list: () => { ensure(); return registry.list(); },
    failures: () => failures,
  };
}
