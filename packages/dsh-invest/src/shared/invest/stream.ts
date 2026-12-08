// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 长连接契约：provider 描述**一条连接**，核心拥有它的生命周期。
 *
 * 这里只有类型，没有定时器、没有重连循环。provider 实现 `connect(init)` 返回
 * 一个 `ConnectionDriver`；Hub（`host/invest/hub/`）负责 0→1 建连、1→0 宽限、
 * 退避重连、引用计数与扇出。
 *
 * @module dsh-invest/shared/invest/stream
 */

import { marketKey } from './identity.ts';
import type { EgressPort } from './manifest.ts';
import type { SeriesKey } from './identity.ts';

/** 一条流的通道。 */
export type StreamChannel =
  | 'bars' | 'ticker' | 'orderbook' | 'trades'
  | 'markPrice' | 'fundingRate' | 'liquidations' | 'bidsAsks'
  | 'balance' | 'orders' | 'positions' | 'myTrades';

/** 需要凭据轴的通道；topic 键会多一段 credentialRef。 */
export const PRIVATE_STREAM_CHANNELS: readonly StreamChannel[] = [
  'balance', 'orders', 'positions', 'myTrades',
];

/** 这个通道是不是账户私有流。 */
export function isPrivateStreamChannel(channel: StreamChannel): boolean {
  return PRIVATE_STREAM_CHANNELS.includes(channel);
}

/**
 * 一个订阅里**由调用方决定**的部分：身份 + 通道 + 可选参数。
 *
 * 不含 key —— key 由 Hub 从身份派生，调用方（浏览器请求 id、页面局部 id）不能
 * 参与，否则两个标签页的第一条订阅会撞成同一个 topic。
 */
export interface StreamRequest {
  readonly series: SeriesKey;
  readonly channel: StreamChannel;
  /** 服务端盯盘所属工作区；浏览器订阅可缺省。 */
  readonly workspace?: string;
  /** 常规/扩展时段；缺省 regular。同一标的的不同时段是不同的 topic。 */
  readonly session?: 'regular' | 'extended';
  /** 盘口档数；只对 `orderbook` 有意义。 */
  readonly depth?: number;
  /** 成交/bar 的条数上限。 */
  readonly limit?: number;
  /**
   * 私有流的凭据引用（连接 id，或 `testnet:<连接 id>`）；公共流不带。
   *
   * 它是**不透明引用**，不是密钥；宿主按工作区校验归属，provider 再按它读凭据商店。
   */
  readonly credentialRef?: string;
}

/** 一条实时报价；topic 已经带标的，payload 不再重复 symbol。 */
export interface StreamTicker {
  /** 最新成交价；源只给收盘价时由驱动回填。 */
  readonly last?: number;
  readonly bid?: number;
  readonly ask?: number;
  /** 开盘价；加密是 24 小时滚动窗口，股票是当日。 */
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
  /** 昨收；加密的 24 小时窗口没有这个口径时缺省。 */
  readonly prevClose?: number;
  /** 24 小时涨跌幅（百分数，`1.5` = +1.5%）。 */
  readonly changePct?: number;
  readonly baseVolume?: number;
  readonly quoteVolume?: number;
  /** 上游事件时间；源没给时用收到它的时刻。 */
  readonly timestamp: number;
}

/** 一笔公开成交。 */
export interface StreamTrade {
  /** 上游成交 id；没有时缺省。 */
  readonly id?: string;
  readonly price: number;
  readonly amount: number;
  readonly side?: 'buy' | 'sell';
  /** 上游成交时间（epoch ms）；源没给时用收到它的时刻。 */
  readonly timestamp: number;
}

/** 标记价格（衍生品）。 */
export interface StreamMarkPrice {
  readonly markPrice: number;
  readonly indexPrice?: number;
  /** 上游事件时间；源没给时用收到它的时刻。 */
  readonly timestamp: number;
}

/** 资金费率（衍生品）。 */
export interface StreamFundingRate {
  /** 本期费率；`0.0001` = 0.01%。 */
  readonly fundingRate: number;
  /** 下次结算时间（epoch ms）；源没给时缺省。 */
  readonly nextFundingTime?: number;
  readonly timestamp: number;
}

/** 一笔强平。 */
export interface StreamLiquidation {
  readonly id?: string;
  /** 强平标的；`liquidations` 通道按全市场订阅时用它区分。 */
  readonly symbol?: string;
  readonly side: 'buy' | 'sell';
  readonly price: number;
  readonly amount: number;
  readonly timestamp: number;
}

/** 最优买卖档（比 ticker 更轻）。 */
export interface StreamBidAsk {
  readonly bid?: number;
  readonly bidVolume?: number;
  readonly ask?: number;
  readonly askVolume?: number;
  readonly timestamp: number;
}

/** 账户余额快照；键是币种，值是该币种的总额/可用/占用。 */
export interface StreamBalance {
  readonly total: Readonly<Record<string, number>>;
  readonly free?: Readonly<Record<string, number>>;
  readonly used?: Readonly<Record<string, number>>;
  readonly timestamp: number;
}

/** 一笔订单（统一形状；私有流）。 */
export interface StreamOrder {
  readonly id?: string;
  /** 会话账户通道的账户归属；交易所私有流没有这一层。 */
  readonly executorId?: string;
  readonly accountId?: string;
  readonly clientOrderId?: string;
  readonly symbol: string;
  readonly type?: string;
  readonly side?: 'buy' | 'sell';
  readonly price?: number;
  readonly amount?: number;
  readonly filled?: number;
  readonly remaining?: number;
  readonly status?: string;
  readonly timestamp?: number;
}

/** 一条持仓（统一形状；私有流）。 */
export interface StreamPosition {
  readonly symbol: string;
  /** 会话账户通道的账户归属；交易所私有流没有这一层。 */
  readonly executorId?: string;
  readonly accountId?: string;
  readonly side?: 'long' | 'short';
  readonly contracts?: number;
  readonly contractSize?: number;
  readonly entryPrice?: number;
  readonly markPrice?: number;
  readonly liquidationPrice?: number;
  readonly unrealizedPnl?: number;
  readonly leverage?: number;
  readonly timestamp?: number;
}

/** 一笔私有成交（统一形状；`myTrades`）。 */
export interface StreamMyTrade {
  readonly id?: string;
  /** 会话账户通道的账户归属；交易所私有流没有这一层。 */
  readonly executorId?: string;
  readonly accountId?: string;
  readonly orderId?: string;
  readonly symbol: string;
  readonly side?: 'buy' | 'sell';
  readonly price: number;
  readonly amount: number;
  readonly fee?: number;
  readonly timestamp?: number;
}

/** Hub 的订阅单位（不含页面 / 客户端 / 请求 id）。 */
export interface StreamSpec extends StreamRequest {
  /** 核心分配（{@link streamTopicKey}）；帧必须原样带回。 */
  readonly key: string;
}

/**
 * topic 键：工作区 + 市场身份 + 周期 + 通道（+ 时段/盘口档数/条数）。
 *
 * 这是**唯一**的拼法。页面 id、WS 请求 id、连接序号都不进这个键 —— 两个标签页
 * 订阅同一个标的必须命中同一个 topic，订阅不同标的绝不能共用。
 * @param spec - 至少带身份、通道与工作区。
 * @returns 稳定的 topic 键。
 */
export function streamTopicKey(spec: StreamRequest): string {
  const series = spec.series;
  return [
    spec.workspace ?? '',
    series.venue,
    marketOf(series),
    series.symbol,
    series.timeframe,
    spec.channel,
    /*
     * 与 Router/feed 的归一化一致：缺省 session 就是 `regular`。写成空串会让
     * 「没传 session」和「显式 regular」落成两个 topic —— 同一个订阅在两个页面
     * 里各建一条上游连接，`peek`/状态也各看各的。
     */
    spec.session ?? 'regular',
    spec.depth ?? '',
    spec.limit ?? '',
    isPrivateStreamChannel(spec.channel) ? spec.credentialRef ?? '' : '',
  ].join('\u0000');
}

/** 市场轴；合约家族缺 contract 时保留一个「不完整」段，避免不同合约悄悄合并。 */
function marketOf(series: SeriesKey): string {
  try {
    return marketKey(series.family, series.contract);
  } catch {
    return `${series.family}\u0001incomplete`;
  }
}

/** 流的状态；`down` 只在宽限关停或失败放弃时出现。 */
export type StreamState = 'live' | 'retrying' | 'down';

/** provider 推给 Hub 的一帧。 */
export type StreamFrame =
  | { readonly kind: 'frame'; readonly key: string; readonly payload: unknown; readonly closed?: boolean }
  | { readonly kind: 'status'; readonly state: 'live' | 'retrying' };

/**
 * provider 能用的最小 socket 面（由核心创建，代理/UA/超时归核心）。
 *
 * 结构类型，不 import `ws`，因此 shared 层不绑定 Node 的 WebSocket 实现。
 */
export interface ConnectionSocket {
  /** 握手成功；driver 的 `ready` 在它之后解析。 */
  onOpen(handler: () => void): void;
  send(data: string): void;
  close(): void;
  onMessage(handler: (data: string) => void): void;
  onClose(handler: () => void): void;
  onError(handler: (error: unknown) => void): void;
}

/** 建连入参。 */
export interface ConnectionInit {
  /** 物理连接单位：`(venue, connKey)` 里的后半段。 */
  readonly connKey: string;
  /**
   * 这个 connKey 属于哪个 venue。
   *
   * 核心用它把「同 connKey、不同 venue」的两条连接分开（`venue#public` 这种写法
   * 在两个交易所之间会撞）。provider 不需要读它，写进类型只是让 Hub 能原样带回。
   */
  readonly venue?: string;
  /** 建连时一起上路的订阅集合。 */
  readonly specs: readonly StreamSpec[];
  readonly port: EgressPort;
  readonly signal: AbortSignal;
  /**
   * 开一条 WebSocket；核心已经应用好代理/UA/超时。缺席时 facet 只能回 not-covered。
   */
  readonly openSocket?: (url: string, opts?: { readonly workspace?: string; readonly headers?: Readonly<Record<string, string>> }) => Promise<ConnectionSocket> | ConnectionSocket;
  /**
   * 这个工作区当前生效的 HTTP(S) 代理 URL；没有代理时缺席。
   *
   * 给**自己建 WS**、不走 `openSocket` 的驱动用（目前是 CCXT Pro 的
   * `watchOHLCV` / `watchOrderBook`）。`openSocket` 路径不需要读它 —— 代理已经
   * 在核心那一层应用过了。
   */
  readonly proxyUrl?: string;
}

/**
 * 一条连接的驱动。
 *
 * `ready` 解析 = 连上且首批订阅被上游确认；`subscribe` 幂等，只在 topic 0→1 时调；
 * `close` 幂等；`frames` 结束时 Hub 负责决定「重连还是放弃」。
 */
export interface ConnectionDriver {
  readonly ready: Promise<void>;
  subscribe(spec: StreamSpec): void;
  unsubscribe?(spec: StreamSpec): void;
  readonly frames: AsyncIterable<StreamFrame>;
  close(): Promise<void>;
}
