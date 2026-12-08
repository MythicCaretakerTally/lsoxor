// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 页面推送面的类型：行情订阅、私有流与 dataset 句柄。
 *
 * W7 之后只保留 mux 传输；这些类型仍被图表门面、dataset store 与 mux 端口共用。
 *
 * @module dsh-invest/client/stream-types
 */

import type { OHLCV } from '@luxalgo/vela';
import type { ContractSpec, MarketFamily } from '../shared/invest/identity.ts';
import type { DatasetEvent, DatasetVia } from '../shared/invest/dataset.ts';
import type { DepthSnapshot } from '../shared/detail.ts';
import type { StreamBalance, StreamBidAsk, StreamFundingRate, StreamLiquidation, StreamMarkPrice, StreamMyTrade, StreamOrder, StreamPosition, StreamTicker, StreamTrade } from '../shared/invest/stream.ts';
import type { DataError } from '../shared/market/result.ts';

/**
 * 页面连接的状态。
 *
 * `retrying` 与 `down` 都让 `connected` 为 false：区分它们是为了让卡片能说
 * 「正在重连」还是「上游不可用」，而不是让上层换一套轮询策略。
 */
export type StreamStatus = 'live' | 'retrying' | 'down';

/** 浏览器 `WebSocket` 的最小面(测试注入替身)。 */
export interface DataSocketLike {
  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: any) => void): void;
  send(data: string): void;
  close(): void;
}

/** 一次行情订阅的查询。字段含义见宿主 Hub 的 subscribe 帧。 */
export interface SeriesQuery {
  readonly venue: string;
  readonly ticker: string;
  readonly timeframe: string;
  /** 交易时段；缺省 = `regular`。宿主按它分开上游订阅。 */
  readonly session?: 'regular' | 'extended';
  /** Hub 协议要的市场族；缺省 `spot`。来自 `venue-market.ts` 的市场键推导。 */
  readonly family?: MarketFamily;
  /** 合约条款（linear/inverse 与结算币）；`perp`/`future`/`option` 才有。 */
  readonly contract?: ContractSpec;
}

/** 非 bars 推送（盘口/报价/成交）的公共查询；周期不属于它们的订阅身份。 */
export interface PushQuery {
  readonly venue: string;
  readonly ticker: string;
  /** 交易时段；缺省 = `regular`。 */
  readonly session?: 'regular' | 'extended';
  readonly family?: MarketFamily;
  readonly contract?: ContractSpec;
}

/** 一次盘口订阅的查询。 */
export interface BookQuery extends PushQuery {
  /** 盘口档数；宿主按源的实际能力处理，缺省由源决定。 */
  readonly depth?: number;
}

/** 一次实时报价订阅的查询。 */
export type TickerQuery = PushQuery;
/** 一次逐笔成交订阅的查询。 */
export type TradeQuery = PushQuery;
/** 标记价 / 资金费率 / 最优买卖档的查询。 */
export type MarkPriceQuery = PushQuery;
export type FundingRateQuery = PushQuery;
export type BidsAsksQuery = PushQuery;
/** 全市场强平没有标的；服务端用 `*` 当身份。 */
export interface LiquidationQuery {
  readonly venue: string;
  readonly session?: 'regular' | 'extended';
  readonly family?: MarketFamily;
  readonly contract?: ContractSpec;
}

/** 私有流查询；`credentialRef` 是连接 id（或 `testnet:<id>`），不是密钥。 */
export interface PrivateQuery {
  readonly venue: string;
  readonly credentialRef: string;
  /** 订单/持仓/成交的标的；缺省 `*` = 该账户全部。 */
  readonly ticker?: string;
  readonly session?: 'regular' | 'extended';
  readonly family?: MarketFamily;
  readonly contract?: ContractSpec;
}

/** 一条 dataset 订阅的句柄：`stop` 之后句柄失效，`refresh` 不再发帧。 */
export interface DatasetStreamHandle {
  /** 退订（发 `unsubscribe`）；幂等。 */
  stop(): void;
  /** 让宿主重读一次上游；连接没开时丢弃（重连会重放订阅，不必补发）。 */
  refresh(): void;
  /**
   * 这条订阅自己的状态变化；立即回调一次当前值。
   *
   * 与页面级 `onStatus` 刻意分开：一张卡片的上游 `down` 不该让整页的图表回退轮询，
   * 反之页面的 `retrying` 也不代表这份数据一定是旧的。
   */
  onStatus(callback: (status: StreamStatus) => void): () => void;
  /** 此刻这条订阅的状态；`stop()` 之后是 `down`。 */
  readonly status: StreamStatus;
}

/** 行情帧的处理器：每根形成中/刚收盘的 K 线（epoch ms，与宿主一致）。 */
export type SeriesBarHandler = (bar: OHLCV) => void;
/** 盘口快照的处理器：每次都是完整五档（源的档数不足时数组更短，不补 0）。 */
export type BookHandler = (book: DepthSnapshot) => void;
/** 实时报价的处理器。 */
export type TickerHandler = (ticker: StreamTicker) => void;
/** 逐笔成交的处理器：一次一笔。 */
export type TradeHandler = (trade: StreamTrade) => void;
export type MarkPriceHandler = (price: StreamMarkPrice) => void;
export type FundingRateHandler = (rate: StreamFundingRate) => void;
export type LiquidationHandler = (liquidation: StreamLiquidation) => void;
export type BidsAsksHandler = (quote: StreamBidAsk) => void;
export type BalanceHandler = (balance: StreamBalance) => void;
export type OrderHandler = (order: StreamOrder) => void;
export type PositionHandler = (position: StreamPosition) => void;
export type MyTradeHandler = (trade: StreamMyTrade) => void;

/**
 * 行情订阅被宿主明确拒绝时调用一次。
 *
 * 保留 `(code, message)` 而不是折成 `DataError`：行情路径的失败文案由图表的状态行
 * 自己决定，改成对象会改掉 `market-stream.ts` 的既有语义。
 */
export type SeriesErrorHandler = (code: string, message: string) => void;

/** dataset 帧的处理器。 */
export type DatasetDataHandler = (event: DatasetEvent) => void;

/** dataset 订阅失败时调用一次。 */
export type DatasetErrorHandler = (error: DataError) => void;

/** 页面级推送面：一条 socket，两种订阅。 */
export interface DataStream {
  /**
   * 订阅一条行情 `(venue, ticker, timeframe)`;返回退订。
   * @param query - 标的与周期。
   * @param onBar - 每根形成中/刚收盘的 K 线。
   * @param onError - 宿主明确拒绝这条订阅时(源不可用/参数不合法)调用一次。
   * @returns 退订函数。
   */
  subscribeSeries(query: SeriesQuery, onBar: SeriesBarHandler, onError?: SeriesErrorHandler): () => void;
  /**
   * 订阅一份盘口快照；与 K 线共用同一条页面连接与 Hub 的 `orderbook` 通道。
   * @param query - 标的（周期由宿主归一，不进订阅身份）。
   * @param onBook - 每次完整快照；不是增量。
   * @param onError - 宿主明确拒绝这条订阅时调用一次。
   * @returns 退订函数。
   */
  subscribeBook(query: BookQuery, onBook: BookHandler, onError?: SeriesErrorHandler): () => void;
  /**
   * 订阅实时报价；与 K 线共用同一条页面连接与 Hub 的 `ticker` 通道。
   * @param query - 标的。
   * @param onTicker - 每次上游报价快照。
   * @param onError - 宿主明确拒绝这条订阅时调用一次。
   * @returns 退订函数。
   */
  subscribeTicker(query: TickerQuery, onTicker: TickerHandler, onError?: SeriesErrorHandler): () => void;
  /**
   * 订阅逐笔成交；与 K 线共用同一条页面连接与 Hub 的 `trades` 通道。
   * @param query - 标的。
   * @param onTrade - 每笔成交（源一次回多笔时逐笔回调）。
   * @param onError - 宿主明确拒绝这条订阅时调用一次。
   * @returns 退订函数。
   */
  subscribeTrades(query: TradeQuery, onTrade: TradeHandler, onError?: SeriesErrorHandler): () => void;
  /** 订阅标记价（衍生品）。 */
  subscribeMarkPrice(query: MarkPriceQuery, onPrice: MarkPriceHandler, onError?: SeriesErrorHandler): () => void;
  /** 订阅资金费率（衍生品）。 */
  subscribeFundingRate(query: FundingRateQuery, onRate: FundingRateHandler, onError?: SeriesErrorHandler): () => void;
  /** 订阅全市场强平；服务端按 venue 收一条流。 */
  subscribeLiquidations(query: LiquidationQuery, onLiquidation: LiquidationHandler, onError?: SeriesErrorHandler): () => void;
  /** 订阅最优买卖档。 */
  subscribeBidsAsks(query: BidsAsksQuery, onQuote: BidsAsksHandler, onError?: SeriesErrorHandler): () => void;
  /** 订阅账户余额（私有流）。 */
  subscribeBalance(query: PrivateQuery, onBalance: BalanceHandler, onError?: SeriesErrorHandler): () => void;
  /** 订阅账户订单（私有流）。 */
  subscribeOrders(query: PrivateQuery, onOrder: OrderHandler, onError?: SeriesErrorHandler): () => void;
  /** 订阅账户持仓（私有流）。 */
  subscribePositions(query: PrivateQuery, onPosition: PositionHandler, onError?: SeriesErrorHandler): () => void;
  /** 订阅账户成交（私有流）。 */
  subscribeMyTrades(query: PrivateQuery, onTrade: MyTradeHandler, onError?: SeriesErrorHandler): () => void;
  /**
   * 订阅一份 dataset 或场景;返回可以 `stop` / `refresh` 的句柄。
   * @param dataset - dataset id，或（`via: 'scene'` 时）场景 id。
   * @param params - 参数；由宿主规范化，这里原样放进订阅帧。
   * @param via - 来源；缺省 dataset。
   * @param onData - 每帧数据；`stale` 表示上游这次没刷新成功。
   * @param onError - 宿主拒绝这条订阅时调用一次。
   * @returns 订阅句柄。
   */
  subscribeDataset(
    dataset: string,
    params: unknown,
    via: DatasetVia,
    onData: DatasetDataHandler,
    onError?: DatasetErrorHandler,
  ): DatasetStreamHandle;
  /** 连接状态变化;立即回调一次当前值。 */
  onStatus(callback: (connected: boolean) => void): () => void;
  /** 此刻连接是否打开且上游可用。 */
  readonly connected: boolean;
  /**
   * 此刻页面的状态。
   *
   * `connected` 只能回答「能不能推」，这里额外区分「正在重连」与「已经断了」。
   * **只有行情的 `status` 帧会驱动它**；dataset 的状态在各自句柄上（见
   * {@link DatasetStreamHandle.status}），一张卡片的上游故障不该让图表回退轮询。
   */
  readonly status: StreamStatus;
  /** 关连接并清所有定时器;之后不再重连。 */
  dispose(): void;
}

/** 构造选项。 */
export interface DataStreamOptions {
  /** 端点;**函数**形式是为了每次(重)连都读当时的会话 id。 */
  readonly url: () => string;
  /** 可注入的 socket 实现(测试用替身)。 */
  readonly WebSocketImpl?: new (url: string) => DataSocketLike;
  /** 重连参数;缺省 500 ms → 30 s,±20% 抖动。 */
  readonly reconnect?: { baseMs?: number; maxMs?: number; jitter?: number };
  /**
   * `dispose()` 之后的钩子。
   *
   * 单例用它把自己从模块变量上摘掉：否则 `sharedDataStream()` 会继续返回一个
   * 已销毁的实例（`disposed` 之后不再建连接），页面从此永远拿不到推送。
   */
  readonly onDispose?: () => void;
}
