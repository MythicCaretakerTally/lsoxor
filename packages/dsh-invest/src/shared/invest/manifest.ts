// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * venue manifest：一个身份 + 可选切面。
 *
 * 七个切面（`catalog` / `history` / `snapshot` / `stream` / `lake` /
 * `execution` / `detail`）都在类型里；生命周期由切面种类决定，不是由插件作者决定
 * （回填归湖、执行按工作区实例化、stream 的账本在 Hub）。
 *
 * 身份（`markets`）与能力（每个切面的 `caps`）都在这里，但两者是分开的:
 * `caps.markets` 省略时表示「全部声明市场」，由 `projection.ts` 补齐。
 *
 * @module dsh-invest/shared/invest/manifest
 */

import type { Bar } from '../market/series.ts';
import type { AssetClass } from '../market/ids.ts';
import type { InstrumentRef } from './identity.ts';
import type { DataKind, MarketCalendar, VenueDriver } from '../lake/driver.ts';
import type { ExchangeCredentialField } from '../exchanges.ts';
import type { ExecutionMode } from '../trading/types.ts';
/* type-only：执行器契约仍在 host，等 shared 化后再撤掉这条依赖。 */
import type { ExecutorScope, TradingExecutor } from '../../host/trading/executors.ts';
import type { ExchangeAdapter } from '../../host/trading/exchange-registry.ts';
import type { DetailLive, DetailLivePorts, DetailPorts } from '../../shared/detail.ts';
import type { LocalizedText } from '../locale.ts';
import type { CatalogErrorCode, CatalogField } from './catalog.ts';
import type {
  DepthSnapshot,
  DetailQuery,
  DetailResult,
  DetailSection,
  NewsFeed,
  ProfileDocument,
} from '../detail.ts';
import type { DefaultInstrument, PluginIcon, PluginLink } from '../sources.ts';
import type { VenueClock } from '../venue-clock.ts';
import type {
  Adjust,
  ContractSpec,
  MarketFamily,
  MarketKey,
  SeriesKey,
  VenueId,
} from './identity.ts';
import type { QuoteBatch, QuoteCaps, QuoteReadOptions, QuoteTarget } from './quote.ts';
import type { TimeframeInput } from './timeframe.ts';
import type { ConnectionDriver, ConnectionInit, StreamChannel, StreamSpec } from './stream.ts';

/** 一条可枚举的标的（宿主自己的形状，客户端再映射成 Vela 的 SymbolDescriptor）。 */
export interface SymbolRow {
  /** 路由的 `ticker` / 上游认的写法。 */
  readonly ticker: string;
  /** 人类可读的一行。 */
  readonly description?: string;
  /** 资产类别 / 市场类型。 */
  readonly type?: string;
  /**
   * 基础/计价资产。provider 知道时给了最好；不知道时目录按 ticker 推
   * （`splitCatalogSymbol`）。给了就优先，展示层不再从字符串里剥后缀。
   */
  readonly base?: string;
  readonly quote?: string;
  /** 最小价格变动。 */
  readonly mintick?: number;
  /** 上游状态词（TRADING/ACTIVE/HALTED…）。 */
  readonly status?: string;
  /** 目录里的最新价（预测市场是事件价格）。 */
  readonly price?: number;
  /** 总市值（上游的计价币种，基本单位）；排序用，展示层不必画。 */
  readonly marketCap?: number;
  /** 流通市值；单位同 {@link marketCap}。 */
  readonly floatMarketCap?: number;
  /** 成交额（基本单位）。 */
  readonly turnover?: number;
  /** 成交量（上游口径）。 */
  readonly volume?: number;
  /** 涨跌幅（百分数）。 */
  readonly changePct?: number;
  /** 多 outcome 事件 id（预测市场）。 */
  readonly eventId?: string;
  /** 事件标题（多 outcome 分组标题）。 */
  readonly eventTitle?: string;
  /** outcome 在事件/市场里的下标。 */
  readonly outcomeIndex?: number;
}

/**
 * 标的判定的请求侧上下文。
 *
 * 目录行与请求能给出的身份不止 ticker：市场键能分开同符号的 spot / perp，资产
 * 类别能分开同名的股票与指数。把它们带到这里，语法谓词才不必靠字符形状猜。
 */
export interface SymbolMatchContext {
  /** 请求显式指定的市场键；缺省时由 ticker 前缀或唯一市场推。 */
  readonly market?: MarketKey;
  /** 目录行的资产类别 / 市场类型（`equity` / `prediction` / `forex` …）。 */
  readonly type?: string;
}

/**
 * 标的语法：显式枚举，或一个纯谓词。
 *
 * 长尾交易所的符号不可能全量枚举，所以允许 `matches`；它必须是纯函数（注册期会
 * 抽样调用），不得打网络。`context` 是请求侧已经知道的身份，缺席时谓词仍要能
 * 单凭 ticker 回答。
 */
export type SymbolGrammar =
  | readonly string[]
  | { readonly matches: (symbol: string, context?: SymbolMatchContext) => boolean };

/** 一个市场的声明。 */
export interface MarketDecl {
  readonly family: MarketFamily;
  /** perp / future / option 必填；其余家族不允许出现。 */
  readonly contract?: ContractSpec;
  /**
   * 这个市场的品种类别；缺省沿用 venue 的 `assetClass`。
   *
   * 一个 venue 可以同时提供多个市场（腾讯的 stock + etf），venue 级 `assetClass`
   * 说不清 ETF 那一格，所以按市场覆盖。
   */
  readonly assetClass?: AssetClass;
  readonly display: LocalizedText;
  readonly symbols: SymbolGrammar;
  /** 市场级时钟；缺省 = 连续市场。 */
  readonly clock?: VenueClock;
  /** 最小价格/数量变动；纯数据，给下单与图表刻度用。 */
  readonly tick?: { readonly price: number; readonly amount: number };
  /**
   * 按标的后缀分派的时钟（长桥的 `.HK` / `.US` / `.SG`）。
   *
   * 一个市场覆盖多个交易所时，venue 级 `clock` 表达不了；key 带不带点都认，
   * 大小写不敏感。投影成 `Venue.clockOf`，仍然只是数据。
   */
  readonly clocks?: Readonly<Record<string, VenueClock>>;
}

/**
 * 出站面：provider 不自己造 `fetch`，只从这里取。
 *
 * 结构类型，`shared/` 因此不 import `host/`；宿主把它的 `FetchJson` 传进来，
 * 形状兼容。
 */
export interface EgressPort {
  readonly fetchJson: (
    url: string,
    init?: {
      readonly method?: string;
      readonly headers?: Readonly<Record<string, string>>;
      readonly body?: string;
      /**
       * 只要原始字节，不解析 JSON。
       *
       * 官方文件（xls/xlsx/GBK HTML）不是 JSON，`body` 会按 UTF-8 解码而丢字节；
       * 需要二进制解析的 provider 显式打开它，拿到 `bytes` 后自己解码。
       */
      readonly binary?: true;
    },
  ) => Promise<{
    readonly status: number;
    readonly body: unknown;
    /** `binary: true` 时的原始字节；其它情况不出现。 */
    readonly bytes?: Uint8Array;
  }>;
  /**
   * 可选：打开一条**本机** WebSocket 会话。
   *
   * 只有本机网关类数据源（Futu）需要；没有它的部署里该端点不存在（不是报错）。
   * 实现必须只允许 loopback。
   */
  readonly openWebSocket?: (url: string) => Promise<SocketLike>;
}

/** 一条本机会话式连接（当前只有 Futu 的 WebSocket 用到）。 */
export interface SocketLike {
  /** 发一帧。 */
  send(bytes: Uint8Array): void;
  /** 收下一帧；超时或关闭时 reject。 */
  receive(): Promise<Uint8Array>;
  /** 关闭。 */
  close(): void;
}

/** 标的目录的能力。 */
export interface CatalogCaps {
  /** 支持的市场；缺省 = manifest 声明的全部市场。 */
  readonly markets?: readonly MarketKey[];
  /**
   * 目录行能提供的字段；缺省按 `ticker/assetClass`（带 `names` 时再加 name/description）推断。
   * 只用于多源选择的硬过滤，不是行校验的替代。
   */
  readonly provides?: readonly CatalogField[];
  /** 静态种子目录：不联网，cadence 用 static。 */
  readonly static?: boolean;
  /**
   * 目录行带展示名(`description` 不只是 ticker)。
   *
   * 有行情湖的源默认先读湖(本地、与 K 线同源);湖只存代码。声明了 `names` 的源
   * 在湖没有名字时改走目录切面,否则 A 股/ETF 的选标的列表里只剩代码。
   */
  readonly names?: boolean;
  /**
   * 整次目录读取的超时(毫秒)。
   *
   * 缺省由协调器决定。分页很深的全量目录需要显式声明 —— 它比一条
   * `/markets?limit=100` 慢一个量级,用缺省值会在走完之前被掐断。
   */
  readonly timeoutMs?: number;
  /**
   * 同一上游交易所的分组名。
   *
   * 缺省按市场时钟推导；`binance` 与 `ccxt.binance` 这类同一家交易所的两个源
   * 声明同一个值，协调器会让它们共享刷新窗口并串行读取。
   */
  readonly group?: string;
  /** 基础刷新间隔下限(毫秒)；缺省按市场时钟与支持的周期推导。 */
  readonly minRefreshIntervalMs?: number;
  /** 内容长期未变时两次刷新之间的绝对上限(毫秒)；缺省 30 天。 */
  readonly maxRefreshGapMs?: number;
}

/** 历史 K 线的能力。 */
export interface HistoryCaps {
  /** 支持的市场；缺省 = manifest 声明的全部市场。 */
  readonly markets?: readonly MarketKey[];
  /** 支持的周期；接受 N+单位与 Vela 写法，注册后归一为 N+单位。 */
  readonly timeframes: readonly TimeframeInput[];
  /** 上游单页上限（不是路由的 5000 上限）。 */
  readonly pageSize: number;
  readonly adjust: readonly Adjust[];
  /** 这些 HTTP 状态表示「上游没有这个标的」，不是故障。 */
  readonly notCoveredStatus?: readonly number[];
  /**
   * 市场 → 「可互换分组」（K 线场景 `bars:history:<plane>`）。缺省 = 市场键。
   *
   * 分组的语义是**同一份数据的不同供应商**：组内任一源都能回答组内任一请求，
   * 于是成功率/耗时可以互相比较、失败可以换源。同一市场键下覆盖不同标的的源
   * 不能同组 —— A 股的源答不了美股、指数的源答不了个股，把它们放进同一组会让
   * 「谁质量高」变成跨流量比较。所以按区域 × 品种拆：`stock:cn`、`stock:us`、
   * `etf:cn`、`index:cn`。
   */
  readonly planes?: Readonly<Partial<Record<MarketKey, string>>>;
  /**
   * 上游是测试网 / 模拟环境，K 线不是真实市场行情。
   *
   * 它退出 K 线场景与裸标的的自动选源（显式 `VENUE:TICKER` 仍能读）：把测试网
   * 与真实交易所放进同一组，冷探测会把真实读判给测试网，画出来的是假价格。
   */
  readonly synthetic?: true;
}

/** 列标的。 */
export interface CatalogFacet {
  readonly caps: CatalogCaps;
  list(market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]>;
  /**
   * 把 provider 的异常折成目录错误码。
   *
   * 缺凭据 / 凭据无效 / 无权限要显式说出来：宿主据此暂停自动刷新。缺省时宿主按
   * 错误上的 `code` 与 HTTP 状态兜底（401/403/402/404 与常见的 token 文案）。
   */
  classifyError?(error: unknown): CatalogErrorCode | undefined;
}

/** 一次历史读取。 */
export interface HistoryQuery {
  readonly series: SeriesKey;
  readonly from?: number;
  readonly to?: number;
  readonly limit?: number;
  /**
   * 交易时段。缺省 = 常规时段；只有声明了 `clock.sessions` 的源才需要关心它。
   * Router 从查询串透传到这里，provider 不认识就忽略。
   */
  readonly session?: 'regular' | 'extended';
  /**
   * 嵌入方显式注入的凭据（字段名由 provider 决定）。
   *
   * @deprecated 默认装配**不填**：核心不再按工作区读 provider 密钥。要 Key 就在
   * facet 里用 `ctx.invest.credentials.resolve(ref)`（工作区 `.env` → 启动环境 →
   * 官方凭据域）；这里只有嵌入方/旧测试会传。
   */
  readonly credentials?: Readonly<Record<string, string>>;
}

/** 一页历史 K 线。 */
export interface BarPage {
  readonly bars: readonly Bar[];
}

/** 历史 K 线。 */
export interface HistoryFacet {
  readonly caps: HistoryCaps;
  fetch(q: HistoryQuery, port: EgressPort): Promise<BarPage>;
  /** 把 provider 的异常折成数据面错误码；返回 undefined 按 `upstream-error`。 */
  classifyError?(error: unknown): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined;
}

/** 长连接切面的能力（M3）。 */
export interface StreamCaps {
  /** 支持的通道；至少一个。 */
  readonly channels: readonly StreamChannel[];
  /** 支持的市场；缺省 = manifest 声明的全部市场（同其它切面的 caps 约定）。 */
  readonly markets?: readonly MarketKey[];
  /** bars 通道支持的周期；接受 N+单位与 Vela 写法，缺省 = 声明市场支持的全部周期。 */
  readonly timeframes?: readonly TimeframeInput[];
  /**
   * 单个通道的市场范围；缺省 = `markets` 的全部。
   *
   * `channels` 是 venue 级粗粒度能力；有些通道只在部分市场存在（Binance 的
   * `markPrice/fundingRate/liquidations` 只在永续/币本位有），用这张表把拒绝提前到
   * 订阅入口，避免一条不支持的 spec 把同一 slot 的支持通道一起拖垮。
   */
  readonly channelMarkets?: Readonly<Partial<Record<StreamChannel, readonly MarketKey[]>>>;
  /** 驱动能否真的发退订帧；`false` 时 Hub 不调 `driver.unsubscribe`，只能靠关连接退订。 */
  readonly unwatch: boolean;
  /**
   * 驱动是不是**真推送**（而不是自己的定时器轮询）。
   *
   * 缺省 false。轮询型驱动声明 true 会把「一条批量请求」放大成 N 条单标的 HTTP
   * 请求 —— 自选的 ticker 快路径只认真推送。
   */
  readonly push?: boolean;
  /**
   * 按通道覆盖 `push`；缺省用整体 `push`。
   *
   * 混合驱动用它：新浪 A 股的 `ticker` 是上游 WS 真推送，`bars` 是 provider
   * 自己的 1m 轮询，不能用同一个布尔值。
   */
  readonly channelPush?: Readonly<Partial<Record<StreamChannel, boolean>>>;
  /**
   * 哪些 spec 共用一条物理连接；必须对 caps 覆盖的 spec 返回非空字符串。
   * 不能合并的源返回 `${venue}#${symbol}`，能合并的返回 `${venue}#public`。
   */
  connKey(spec: StreamSpec): string;
}

/** 长连接切面：provider 只描述「怎么连」，生命周期在 Hub。 */
export interface StreamFacet {
  readonly caps: StreamCaps;
  connect(init: ConnectionInit): Promise<ConnectionDriver>;
}

/** 24 小时快照里的一行。 */
export interface SnapshotTicker {
  readonly ticker: string;
  readonly price: number;
  /** 24 小时涨跌幅（百分数）。 */
  readonly changePct?: number;
  /** 24 小时计价成交额。 */
  readonly quoteVolume?: number;
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
  readonly prevClose?: number;
  /** 24 小时基础货币成交量。 */
  readonly volume?: number;
}

/** 一次快照读取。 */
export interface SnapshotPage {
  readonly tickers: readonly SnapshotTicker[];
  /** 拿到这份快照的时刻（epoch ms）。 */
  readonly asOf: number;
}

/** 快照能力。 */
export interface SnapshotCaps {
  /** 支持的市场；缺省 = manifest 声明的全部市场。 */
  readonly markets?: readonly MarketKey[];
}

/** 24 小时快照切面。 */
export interface SnapshotFacet {
  readonly caps: SnapshotCaps;
  read(port: EgressPort): Promise<SnapshotPage>;
  /** 把 provider 的异常折成数据面错误码；返回 undefined 按 `upstream-error`。 */
  classifyError?(error: unknown): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined;
}

/** 标的详情的能力。 */
export interface DetailCaps {
  /** 这个 provider 提供哪些 section；必须与下面的方法一一对应。 */
  readonly sections: readonly DetailSection[];
  /**
   * 这个详情源能服务的平面（`stock:cn` / `stock:us` / `crypto:spot` …）。
   *
   * 平面不是 manifest 的 `markets`：资讯源没有市场轴，同一份资讯可以服务多个
   * 市场。缺省 = 不参与平面拆分（旧 provider 落在 `detail:<section>`）。
   */
  readonly planes?: readonly string[];
}

/** 标的详情切面：一个 venue 的新闻/简况/盘口。 */
/**
 * 详情切面认领的标的。
 *
 * 没有 family/contract：详情通常只按 `venue + symbol` 决定（资讯源甚至只看 venue）。
 * 用 `InstrumentRef` 会逼 provider 猜市场，而详情切面的 caps 本来就没有市场轴。
 */
export interface DetailTarget {
  readonly venue: string;
  readonly symbol: string;
  /** 品种类别；调用方已知时直传，不再由 provider 从 ticker 猜。 */
  readonly assetClass?: AssetClass;
  /** 规范市场键。 */
  readonly market?: string;
  /** 市场家族。 */
  readonly family?: MarketFamily;
}

export interface DetailFacet {
  readonly caps: DetailCaps;
  /** 同一 section 多个 provider 时的排序，小的先；缺省 100。 */
  readonly priority?: number;
  /**
   * 这个标的落在哪个平面；缺省 = `caps.planes` 的唯一值。
   *
   * 一个源覆盖多个平面时（A 股/ETF、现货/永续）必须给，否则读路径只能落到
   * 未分平面。纯函数；抛错按 undefined。
   */
  planeOf?(ref: DetailTarget): string | undefined;
  /** 纯函数；抛错按 false。 */
  accepts(ref: DetailTarget): boolean;
  news?(q: DetailQuery, ports: DetailPorts): Promise<DetailResult<NewsFeed>>;
  /** 公告/披露。形状与 `news` 相同，但走独立 section。 */
  announcements?(q: DetailQuery, ports: DetailPorts): Promise<DetailResult<NewsFeed>>;
  profile?(q: DetailQuery, ports: DetailPorts): Promise<DetailResult<ProfileDocument>>;
  live?(
    section: 'news' | 'announcements' | 'profile',
    q: DetailQuery,
    ports: DetailLivePorts,
    onResult: (result: DetailResult<unknown>) => void,
  ): Promise<DetailLive | undefined>;
}

/** 湖回填的能力。 */
export interface LakeCaps {
  readonly markets: readonly MarketKey[];
  readonly kinds: readonly DataKind[];
  readonly weightPerMinute: number;
  /**
   * 每个湖市场一份交易日历；`markets` 里的每一项都必须有。
   *
   * 24x7 市场也要显式给（UTC 全天开市），不要靠核心补缺省 —— 缺省会让
   * 「忘了配」与「真的 24x7」不可区分，空页结算与回填排期都会失去依据。
   */
  readonly calendars: Readonly<Record<MarketKey, MarketCalendar>>;
  /**
   * 显式声明「这些市场只回填、没有可读的 history 切面」。
   * 只有确实只采集不读的场景才该打开；它让 V7（lake ⊆ history）放行。
   */
  readonly backfillOnly?: boolean;
  /** 只对这些市场豁免 V7（多市场切面里只有部分市场没有公开历史）。 */
  readonly backfillOnlyMarkets?: readonly MarketKey[];
}

/** 一个市场在湖里的读身份。 */
export interface LakeMap {
  /** 湖驱动的 id（`VenueDriver.id`）。 */
  readonly venue: string;
  /** 湖里的 marketType（`VenueDriver.marketTypes` 的成员）。 */
  readonly marketType: string;
  /** 行情面 ticker → 湖里的 symbol；缺省原样。 */
  readonly ticker?: (ticker: string) => string;
  /**
   * 湖里的 symbol → 行情面 ticker；缺省原样。
   *
   * 湖按驱动自己的上游写法落盘（币安 `BTCUSDT`），而目录、图表与交易用规范标的
   * （`BTC/USDT`）。目录把湖名录当第一手来源，缺了这条反变换，同一只标的会以两种
   * ticker 各占一行 —— overlay 按 ticker 精确匹配，provider 的规范行整批被丢掉。
   */
  readonly canonical?: (symbol: string) => string;
}

/** 长任务切面：`create()` 返回一个驱动，生命周期归湖同步器。 */
export interface LakeFacet {
  readonly caps: LakeCaps;
  create(port: EgressPort): VenueDriver | readonly VenueDriver[];
  /**
   * 热读路径（`shared-feed`）把一次 K 线读翻成湖里序列键所需的映射。
   *
   * 这是「读写同一份身份」的唯一来源:湖驱动按 `create()` 落盘,读取按这份 map 反查;
   * 两者必须指向同一个 `venue/marketType`。缺席 = 这个切面只回填、不供热读
   * （例如 COIN-M 只有采集驱动）。
   *
   * `Venue` 还没有市场轴,所以一个 manifest 只允许一个映射 —— 多市场 manifest
   * 要等多市场 `Venue` 落地后再扩。
   */
  readonly map?: LakeMap;
  /** 多市场切面：每个市场一份湖身份（与 `map` 二选一）。 */
  readonly maps?: Readonly<Record<MarketKey, LakeMap>>;
}

/** 执行面支持的方法。 */
export type ExecutionMethod =
  | 'createOrder' | 'cancelOrder' | 'fetchBalance' | 'fetchPositions'
  | 'fetchOrders' | 'fetchMyTrades' | 'setLeverage' | 'setMarginMode';

/** 执行切面的能力。 */
export interface ExecutionCaps {
  readonly modes: readonly ExecutionMode[];
  readonly markets: readonly MarketKey[];
  readonly methods: readonly ExecutionMethod[];
}

/** 带凭据的执行切面：按工作区 × 账户实例化。 */
export interface ExecutionFacet {
  readonly caps: ExecutionCaps;
  readonly credential: readonly ExchangeCredentialField[];
  /** 凭据/探针/账户卡；与执行器工厂一起构成一个交易 venue。 */
  readonly adapter?: ExchangeAdapter;
  /** 覆盖派生出的 executor id（旧 id 语法不同的 provider 用）。 */
  readonly executorId?: (mode: ExecutionMode, market: MarketKey) => string;
  /** 一个切面按 market 拆多个执行器（CCXT 这种一 venue 多市场的源）。 */
  readonly perMarket?: boolean;
  /**
   * 某个市场真正支持的模式；缺省 = `caps.modes`。
   *
   * 契约是「caps 是注册期数据」，所以这里只能返回静态集合，不能看设置/探测结果。
   * 多市场 manifest 里模式常常不同（Binance 的 COIN-M 没有 paper），用全局
   * `caps.modes` 会投影出点不动的执行器。
   */
  readonly modesFor?: (market: MarketKey) => readonly ExecutionMode[];
  create?(mode: ExecutionMode, scope: ExecutorScope): TradingExecutor;
  /** `perMarket: true` 时使用；market 是 caps.markets 里的规范键。 */
  createIn?(mode: ExecutionMode, market: MarketKey, scope: ExecutorScope): TradingExecutor;
}

/** 批量报价切面；按 venue 声明。 */
export interface QuoteFacet {
  readonly caps: QuoteCaps;
  /**
   * 读一批标的的报价。
   *
   * `targets` 已按 venue（与显式 market）分组，且 `ticker` 是源侧写法 —— 直接用它，
   * 不要从 `instrumentId` 里剥前缀。
   * 未覆盖的标的放 `missing`，不要抛整批错误；整批失败才 reject。
   */
  quote(targets: readonly QuoteTarget[], port: EgressPort, options?: QuoteReadOptions): Promise<QuoteBatch>;
}

/** 可选的切面集合。 */
export interface Facets {
  readonly catalog?: CatalogFacet;
  readonly history?: HistoryFacet;
  readonly snapshot?: SnapshotFacet;
  readonly stream?: StreamFacet;
  readonly detail?: DetailFacet;
  readonly quote?: QuoteFacet;
  readonly lake?: LakeFacet;
  readonly execution?: ExecutionFacet;
}

/** 一份 venue manifest。 */
export interface VenueManifest {
  readonly id: VenueId;
  /**
   * 提供它的 npm 包名（`dsh-invest-provider-fmp` 这类）。
   *
   * 核心**不解释**它，只用于归属：插件页的行页据此找到「这个包注册了哪些
   * venue」，`/provider-status` 与「被几张图使用」都读这一份。可选 —— 老插件
   * 不带它时，那个 venue 只是没有归属，不会被拒绝。
   */
  readonly plugin?: string;
  readonly display: LocalizedText;
  readonly description?: LocalizedText;
  readonly icon?: PluginIcon;
  readonly links?: readonly PluginLink[];
  /**
   * 标的图标 URL 模板，占位符 `{ticker}` / `{base}`；缺省无图标。
   *
   * 模板而非常量：每个标的各有 logo，宿主只在 `/sources` 投影一次。
   */
  readonly symbolIcon?: string;
  /** 这条源是否需要宿主按工作区注入凭据（`HistoryQuery.credentials`）。 */
  readonly requiresApiKey?: boolean;
  /** 展示/筛股用；与 `markets[].family` 不是同一个轴。 */
  readonly assetClass?: 'crypto' | 'equity' | 'etf' | 'fund' | 'index' | 'bond'
    | 'convertible' | 'future' | 'option' | 'fx' | 'macro' | 'prediction';
  readonly marketType?: 'spot' | 'perp' | 'future' | 'option' | 'stock' | 'fx';
  readonly order?: number;
  readonly dynamicScreen?: boolean;
  readonly defaultInstrument?: DefaultInstrument;
  readonly aliases?: readonly string[];
  /** 未限定市场时用哪个市场解析 `VENUE:TICKER`；缺省 = 唯一匹配（多匹配则 bad-args）。 */
  readonly defaultMarket?: MarketKey;
  /** 至少一个；`marketKey()` 不得重复。 */
  /**
   * 声明的市场；`marketKey` 不得重复。
   *
   * **允许为空**：只提供 `detail` 的源（RSS / 币种资料）没有市场轴，硬塞一个假市场
   * 会把「不知道」写成「知道」。空 markets 只允许与 `detail` 切面同时出现，
   * 且不允许任何带市场轴的切面（见 `validation.ts`）。
   */
  readonly markets: readonly MarketDecl[];
  readonly facets: Facets;
}
