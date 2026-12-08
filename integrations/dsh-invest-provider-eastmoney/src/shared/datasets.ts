/**
 * 东财五个发现页 dataset 的身份、参数与载荷契约（纯常量与类型）。
 *
 * id 就是首页 seed 里的卡片 id：`<plugin>:<local>`。卡片按这个 id 订阅，宿主按这个
 * id 注册 —— 两边写错一个字的表现是「卡片一直在等数据」，而不是报错，所以字面量
 * 只留在这里一份。
 *
 * 载荷形状是**卡片与 provider 之间的稳定契约**，不直接透传上游的压缩字段名：
 * 上游改 `f6` 的含义时只该坏这一层，不该让每张卡各改一遍。
 *
 * @module dsh-invest-provider-eastmoney/shared/datasets
 */

import type { IndexQuote, IndexQuotesPayload } from 'dsh-invest-market/scenes';

/** 热门股票（沪深京 A 股涨幅榜）。 */
export const HOT_STOCKS_DATASET = 'eastmoney:hot-stocks';

/** 热门板块（东财行业板块涨幅榜）。 */
export const HOT_SECTORS_DATASET = 'eastmoney:hot-sectors';

/** 涨停聚焦（当日涨停池）。 */
export const LIMIT_UP_DATASET = 'eastmoney:limit-up';

/** 榜单最少要一行；更小的 `limit` 夹到这里。 */
export const DATASET_LIMIT_MIN = 1;

/** 榜单最多 100 行：再多的榜单在卡片里也读不完，且更容易触发东财风控。 */
export const DATASET_LIMIT_MAX = 100;

/**
 * 榜单的轮询下限（10s）。
 *
 * 核心自己的地板是 5s，但一台主机的配额只有 0.8 发/秒（见 `host/pacing.ts`），
 * 而这几张 5s 的榜单（热门股票、热门板块、涨停、主力资金、板块资金流）叠在一起
 * 就吃掉了整份 push2 配额 —— 图表与自选在同一台主机上就只剩排队。榜单慢一倍
 * 读起来没有区别（它本身就是十秒级的横截面），但配额的余量是留给交互式读取的。
 */
export const DATASET_MIN_INTERVAL_MS = 10_000;

/** 读缓存 TTL：与轮询下限同值，一个周期内的多张卡/多次订阅只打一次上游。 */
export const DATASET_CACHE_TTL_MS = 10_000;

/** 一行标的的结构化身份：场所由 provider 自己给，卡片不再从代码段猜。 */
export interface DatasetRowTarget {
  readonly venue?: string;
  readonly ticker: string;
}

/** 热门股票的一行。 */
export interface HotStockRow {
  /** 6 位 A 股代码。 */
  readonly ticker: string;
  /** 结构化身份（venue + 源侧 ticker）。 */
  readonly target?: DatasetRowTarget;
  readonly name: string;
  /** 最新价（元）。 */
  readonly price: number;
  /** 涨跌幅（百分数，`1.2` 即 +1.2%）。 */
  readonly changePct: number;
  /** 成交额（元）。 */
  readonly turnover: number;
}

/** `eastmoney:hot-stocks` 的载荷。 */
export interface HotStocksPayload {
  readonly rows: readonly HotStockRow[];
}

/** 热门板块的一行。 */
export interface HotSectorRow {
  /** 东财板块代码（`BK0475`），不是 6 位股票代码。 */
  readonly code: string;
  /** 有板块详情时的结构化身份；没有板块身份的源不写。 */
  readonly target?: DatasetRowTarget;
  readonly name: string;
  /** 涨跌幅（百分数）。 */
  readonly changePct: number;
  /** 领涨股名称；板块没有领涨股时不出现。 */
  readonly leader?: string;
  /** 主力净流入（元，上游 `f62`）；上游没有这一格时不出现。 */
  readonly inflow?: number;
}

/** `eastmoney:hot-sectors` 的载荷。 */
export interface HotSectorsPayload {
  readonly rows: readonly HotSectorRow[];
}

/** 港股涨跌榜的 dataset id。 */
export const HK_MOVERS_DATASET = 'eastmoney:hk-movers';

/** 美股涨跌榜的 dataset id。 */
export const US_MOVERS_DATASET = 'eastmoney:us-movers';

/** 海外个股榜单的一行（港股 5 位代码 / 美股 ticker）。 */
export interface OverseasMoverRow {
  /** 港股 5 位代码或美股 ticker。 */
  readonly code: string;
  readonly name: string;
  readonly price: number;
  /** 涨跌幅（百分数）。 */
  readonly changePct: number;
  /** 东财 `f13` 的市场号；不合法时不出现。 */
  readonly market?: number;
}

/** `eastmoney:hk-movers` / `eastmoney:us-movers` 的载荷。 */
export interface OverseasMoversPayload {
  readonly gainers: readonly OverseasMoverRow[];
  readonly losers: readonly OverseasMoverRow[];
  /** 这次没取到的榜单（另一张照常返回）。 */
  readonly unavailable: readonly ('gainers' | 'losers')[];
}

/** 涨停池的一行。 */
export interface LimitUpRow {
  /** 6 位 A 股代码。 */
  readonly ticker: string;
  readonly target?: DatasetRowTarget;
  readonly name: string;
  /** 最新价（元）—— 上游是「元×1000」，映射时已除。 */
  readonly price: number;
  /** 涨跌幅（百分数，上游已是百分数）。 */
  readonly changePct: number;
  /** 连板数；上游缺这个字段时不出现。 */
  readonly streak?: number;
  /** 首次封板时间 `HH:MM:SS`（上游 `fbt`，缺失时用 `lbt`）；上游给不出时不出现。 */
  readonly time?: string;
  /** 涨停原因（上游 `hybk`，东财把行业板块名当原因）；上游缺这个字段时不出现。 */
  readonly reason?: string;
  /** 所属行业（同样来自 `hybk`）；上游缺这个字段时不出现。 */
  readonly industry?: string;
}

/** `eastmoney:limit-up` 的载荷。 */
export interface LimitUpPayload {
  /** 当日涨停池的总只数（可能大于本次返回的 `rows.length`）。 */
  readonly count: number;
  readonly rows: readonly LimitUpRow[];
}

/*
 * 参数形状没有单独导出：这些 provider 在 `DatasetProvider.params` 里各写一次
 * （`limit`；涨停池另有 `date`），首个消费方（Task 20 的卡片）只读载荷。
 */

/*
 * ── 行情侧栏 / 9 工具用的横截面数据 ─────────────────────────────────────────
 *
 * 下面这些 id 里 `capital-flow` / `calendar` / `ma` 在首页 seed（第四、第五、第六张卡）；
 * 其余不在 seed 里，但和六张卡是同一个 `dataset` 面：一张表、一个轮询节奏、一个稳定的
 * 载荷形状。
 * 既有实现的侧栏用 9 个私有 RPC 资源表达同一批数据
 * （见 docs/architecture/23-stock-market-migration.md）。
 */

/** 涨跌家数（沪深两市）。 */
export const BREADTH_DATASET = 'eastmoney:breadth';

/** 个股排行（涨幅/跌幅/净流入/净流出）。 */
export const MOVERS_DATASET = 'eastmoney:a-share-movers';

/** 板块热点（行业/概念）。 */
export const HOTSPOTS_DATASET = 'eastmoney:hotspots';

/** 主力资金净流入榜（首页 `capital-flow` 卡）。 */
export const CAPITAL_FLOW_DATASET = 'eastmoney:capital-flow';

/** 财经日历（首页 `calendar` 卡）。 */
export const CALENDAR_DATASET = 'eastmoney:calendar';

/** A 股两融明细（沪深全市场；行情页「两融」卡的第二源）。 */
export const MARGIN_TRADING_DATASET = 'eastmoney:margin-trading';

/** 两融行数下限/上限/缺省。 */
export const MARGIN_LIMIT_MIN = 1;
export const MARGIN_LIMIT_MAX = 100;
export const MARGIN_LIMIT_DEFAULT = 50;

/** 两融每天收盘后发布；6 小时足够。 */
export const MARGIN_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 两融的一行。 */
export interface MarginTradingRow {
  readonly ticker: string;
  readonly name: string;
  /** 融资余额（元）。 */
  readonly marginBalance: number;
  /** 融资买入额（元）。 */
  readonly marginBuy?: number;
  /** 融券余额（元）。 */
  readonly shortBalance?: number;
}

/** `eastmoney:margin-trading` 的载荷（与 `market:a-share-margin` 同形）。 */
export interface MarginTradingPayload {
  readonly date: string;
  readonly rows: readonly MarginTradingRow[];
}

/** 两市成交额趋势（与腾讯 `tencent:turnover` 同义，供场景换源）。 */
export const TURNOVER_DATASET = 'eastmoney:turnover';

/** 计算两市成交额的两个指数：上证指数与深证成指。 */
export const TURNOVER_SECIDS = [
  { secid: '1.000001', label: '上证指数' },
  { secid: '0.399001', label: '深证成指' },
] as const;

/** 日频序列的下限/上限/缺省天数。 */
export const TURNOVER_LIMIT_MIN = 1;
export const TURNOVER_LIMIT_MAX = 100;
export const TURNOVER_DEFAULT_LIMIT = 30;

/** 两个指数各拉一次日线；一天一条，60s 的轮询下限够用。 */
export const TURNOVER_MIN_INTERVAL_MS = 60_000;

/** 成交趋势的一个交易日。 */
export interface TurnoverPoint {
  /** 交易日 `YYYY-MM-DD`。 */
  readonly date: string;
  /** 当日两市成交额合计（元）。 */
  readonly amount: number;
}

/** `eastmoney:turnover` 的载荷（与腾讯同形）。 */
export interface TurnoverPayload {
  readonly points: readonly TurnoverPoint[];
}

/** 并购重组（首页 `ma` 卡）。 */
export const MA_DATASET = 'eastmoney:ma';

/**
 * 数据中心（首页第 7 张卡）。
 *
 * 它是**静态入口**卡：没有 dataset，卡片 body 只画公告/研报/数据/资讯四个入口，
 * 整卡与入口都切到 {@link DATA_CENTER_PAGE_ID}。id 仍与首页 seed 对齐。
 */
export const DATA_CENTER_CARD = 'eastmoney:data-center';

/**
 * 数据中心卡打开的一级页。
 *
 * 目前注册的一级页里没有独立的数据中心页，行情页是唯一承载市场数据的页面：
 * 它由 `dsh-invest-market` 注册（nav id `market`）。以后有了专用页只改这里 ——
 * host 的 `target` 与客户端入口的 `openPage` 都读同一个常量。
 */
export const DATA_CENTER_PAGE_ID = 'market';

/** 要闻头条。 */
export const HEADLINES_DATASET = 'eastmoney:headlines';

/** 7×24 快讯。 */
export const FLASH_DATASET = 'eastmoney:flash';

/** 涨跌家数。 */
export interface MarketBreadth {
  readonly rising: number;
  readonly falling: number;
  readonly flat: number;
}

/** 全市场涨跌分布（沪深京 A 股，按涨跌幅分档）。 */
export const DISTRIBUTION_DATASET = 'eastmoney:distribution';

/**
 * 一次 `clist` 取回全市场。
 *
 * 当前沪深 A 股约 5900 只；留到 1 万给新上市与以后扩容。上游允许一次取全表
 * （`pz` 远大于总数时按总数返回），翻页反而会触发 8 秒排队上限。
 */
export const DISTRIBUTION_MARKET_SIZE = 10_000;

/** 分布一分钟一读：它是 push2 上最重的一条，而分档在盘中变化很慢。 */
export const DISTRIBUTION_MIN_INTERVAL_MS = 60_000;

/** 大小盘对比：四个规模指数的同刻涨跌幅。 */
export const SIZE_STYLE_DATASET = 'eastmoney:size-style';

/** 四档的 `secid` 与代码（与腾讯 `tencent:size-style` 同一套规模口径）。 */
export const SIZE_INDEX_SPECS: readonly {
  readonly id: 'large' | 'mid' | 'small' | 'micro';
  readonly secid: string;
  readonly ticker: string;
}[] = [
  { id: 'large', secid: '1.000300', ticker: '000300' },
  { id: 'mid', secid: '1.000905', ticker: '000905' },
  { id: 'small', secid: '1.000852', ticker: '000852' },
  { id: 'micro', secid: '0.399303', ticker: '399303' },
];

/** 分档与规模的载荷类型由行情页的场景契约拥有。 */
export type { DistributionPayload, SizeStylePayload } from 'dsh-invest-market/scenes';

/** A 股指数快照（与腾讯 `tencent:index-quotes` 同义，供场景换源）。 */
export const INDEX_QUOTES_DATASET = 'eastmoney:index-quotes';

/** 四个 A 股指数的稳定 id。 */
export type IndexQuoteId = 'sse' | 'szse' | 'chinext' | 'star50';

/** 交易状态；与腾讯快照的取值一致。 */
export type IndexMarketStatus = 'preopen' | 'auction' | 'trading' | 'break' | 'closed';

/*
 * 指数快照的载荷类型由**应用**（行情页的场景契约）拥有：
 * `import type { IndexQuotesPayload } from 'dsh-invest-market/scenes'`。
 * 这里只保留东财自己的 `secid` 表；类型不再复制一份，避免两边漂移。
 */
export type { IndexQuote, IndexQuotesPayload } from 'dsh-invest-market/scenes';

/** 四个指数在 `ulist` 里的 `secid` 与代码。 */
export const INDEX_QUOTE_SPECS: readonly {
  readonly id: IndexQuoteId;
  readonly secid: string;
  readonly ticker: string;
}[] = [
  { id: 'sse', secid: '1.000001', ticker: '000001' },
  { id: 'szse', secid: '0.399001', ticker: '399001' },
  { id: 'chinext', secid: '0.399006', ticker: '399006' },
  { id: 'star50', secid: '1.000680', ticker: '000680' },
];

/** 个股排行/资金榜的一行。 */
export interface MoverRow {
  /** 6 位 A 股代码。 */
  readonly ticker: string;
  readonly name: string;
  /** 最新价（元）。 */
  readonly price: number;
  /** 涨跌幅（百分数）。 */
  readonly changePct: number;
  /** 主力净流入（元）；净流入/净流出榜必有，涨跌幅榜可能没有。 */
  readonly netInflow?: number;
}

/** 个股排行的四个榜单。 */
export const MOVER_SECTIONS = ['gainers', 'losers', 'netInflow', 'netOutflow'] as const;

/** 一个个股榜单。 */
export type MoverSection = typeof MOVER_SECTIONS[number];

/** `eastmoney:a-share-movers` 的载荷。 */
export interface MoversPayload {
  readonly gainers: readonly MoverRow[];
  readonly losers: readonly MoverRow[];
  readonly netInflow: readonly MoverRow[];
  readonly netOutflow: readonly MoverRow[];
  /** 这次没取到的榜单（其余照常返回）。 */
  readonly unavailable: readonly MoverSection[];
}

/** 一个板块热点。 */
export interface HotspotRow {
  /** 板块代码（`BK0475`）。 */
  readonly code: string;
  readonly name: string;
  readonly changePct: number;
  /** 板块指数点位；行情卡不画，但详情页 header 需要。 */
  readonly price?: number;
}

/** 板块热点的两组。 */
export const HOTSPOT_GROUPS = ['industry', 'concept'] as const;

/** 一组板块热点。 */
export type HotspotGroup = typeof HOTSPOT_GROUPS[number];

/** `eastmoney:hotspots` 的载荷。 */
export interface HotspotsPayload {
  readonly industry: readonly HotspotRow[];
  readonly concept: readonly HotspotRow[];
  readonly unavailable: readonly HotspotGroup[];
}

/** 主力资金榜的一行。 */
export interface CapitalFlowRow {
  /** 6 位 A 股代码。 */
  readonly ticker: string;
  readonly target?: DatasetRowTarget;
  readonly name: string;
  /** 最新价（元）。 */
  readonly price: number;
  /** 涨跌幅（百分数，`1.2` 即 +1.2%）。 */
  readonly changePct: number;
  /** 主力净流入（元，上游 `f62`；净流出为负）。 */
  readonly mainNet: number;
  /** 主力净流入净占比（百分数，上游 `f184`；净流出为负）。 */
  readonly mainPct: number;
}

/** `eastmoney:capital-flow` 的载荷。 */
export interface CapitalFlowPayload {
  readonly rows: readonly CapitalFlowRow[];
}

/**
 * 财经日历的一行（一个尚未发布的事件）。
 *
 * 时间统一成北京时间：`date` 是 `YYYY-MM-DD`，`time` 是 `HH:MM`。全天事件（上游
 * 用当天 00:00 表示）不出现 `time`，否则卡片会把「开会」画成一个 00:00 的数据发布。
 * `importance` 是上游的 1–4（越大越重要；上游偶发字符串，映射时已收成数字），
 * 不是本包自己的分级；缺失就不出现。
 *
 * `actual` / `forecast` / `previous` 已经把上游的 `unit` 拼在后面（`3.1` + `%` →
 * `3.1%`），所以卡片与详情直接画就是用户看到的数；缺失（空串）时不出现。
 */
export interface CalendarRow {
  /** 北京时间 `YYYY-MM-DD`。 */
  readonly date: string;
  /** 北京时间 `HH:MM`；全天事件不出现（见上）。 */
  readonly time?: string;
  readonly event: string;
  /** 1–4，越大越重要。 */
  readonly importance?: number;
  readonly country?: string;
  /** 展示文本，已含上游单位（如 `3.15%`、`0.1万人`）。 */
  readonly previous?: string;
  /** 展示文本，已含上游单位。 */
  readonly forecast?: string;
  /** 展示文本，已含上游单位。 */
  readonly actual?: string;
  /** 华尔街见闻的日历条目页；没有原文页的事件不出现。只允许 http(s)。 */
  readonly url?: string;
  /** 上游的前瞻正文（已去空白）；卡片只画首行，详情全画。 */
  readonly foresight?: string;
}

/**
 * `eastmoney:calendar` 的载荷。
 *
 * 只含**未发布**的事件：上游窗口从北京时间今天 00:00 取 7 天（全天事件只有当天
 * 00:00 的戳），映射后按当前时刻过滤掉已发布的条目，再升序、按 `limit` 截断。
 */
export interface CalendarPayload {
  readonly rows: readonly CalendarRow[];
}

/**
 * 并购重组事件的一行。
 *
 * `name` 是**交易标的**（东财 `H_COMNAME`），不是上市公司名；`code`/`listedName` 是
 * 事件所属的上市公司（`SCODE`/`SNAME`），可能缺席（标的不是上市公司时东财也不给代码）。
 * 界面把这两个字段标成「上市公司」，不与标的混读。`acquirer` 是东财列的买方
 * （`S_COMNAME`），卖方不在载荷里 —— 卡片只需要「谁在买什么」。
 *
 * `amount` 是**人民币元**：上游 `JYJE` 是万元，host 已乘 10^4 换算。只有币种是人民币 /
 * CNY 时才输出，外币交易直接不输出 —— 载荷没有币种字段，把港元数字标成元就是假数。
 * 上游给 0 也按缺失处理（0 元不是一桩交易）。`industry` 来自上游的行业列，但这份报表
 * （`RPTA_WEB_BGCZMX`）没有该列，所以它目前从不出现；不用标的类型（`OBJTYPE`）顶替。
 */
export interface MaRow {
  /** 披露日期 `YYYY-MM-DD`（`SCGGRQ`，缺失时退到最新公告日 `ANNOUNDATE`）。 */
  readonly date: string;
  /** 6 位上市公司代码；上游没有或不合法时不出现。 */
  readonly code?: string;
  /** 上市公司名（`SNAME`）；代码与名字都缺时只画标的，不编造。 */
  readonly listedName?: string;
  /** 交易标的（`H_COMNAME`）。 */
  readonly name: string;
  /** 买方（`S_COMNAME`）；卖方的关联方常为空。 */
  readonly acquirer?: string;
  /** 最新进展（`JD`）。 */
  readonly progress: string;
  /** 交易金额（人民币元，已把上游 `JYJE` 的万元换算成元）；外币或缺失时不出现。 */
  readonly amount?: number;
  /** 上游的行业列；这份报表没有，当前从不出现。 */
  readonly industry?: string;
}

/** `eastmoney:ma` 的载荷。 */
export interface MaPayload {
  readonly rows: readonly MaRow[];
}

/** 一条财经资讯。 */
export interface NewsItem {
  readonly id: string;
  readonly title: string;
  /** 上游的发布时间原文（`YYYY-MM-DD HH:MM:SS`）。 */
  readonly time: string;
  readonly summary: string;
  /** 只允许 http(s)；没有时为 undefined。 */
  readonly url?: string;
}

/** `eastmoney:headlines` / `eastmoney:flash` 的载荷。 */
export interface NewsPayload {
  readonly items: readonly NewsItem[];
}

/** 指数分时（4 个 A 股指数）。 */
export const TRENDS_DATASET = 'eastmoney:trends';

/** 分时的一个点。 */
export interface IndexTrendPoint {
  /** 上游的 `YYYY-MM-DD HH:MM`。 */
  readonly time: string;
  readonly price: number;
  /** 均价（上游 `f58`；不是用成交量额自己算的）。 */
  readonly averagePrice: number;
}

/** 一个指数的分时。 */
export interface IndexTrend {
  readonly id: string;
  readonly previousClose: number;
  readonly points: readonly IndexTrendPoint[];
}

/** `eastmoney:trends` 的载荷。 */
export interface TrendsPayload {
  readonly series: readonly IndexTrend[];
  readonly unavailable: readonly string[];
}

/** 指数成分股（按 6 位指数代码查）。 */
export const INDEX_CONSTITUENTS_DATASET = 'eastmoney:index-constituents';

/** 一只成分股。 */
export interface IndexConstituent {
  /** 6 位证券代码。 */
  readonly code: string;
  readonly name: string;
  /** 东财的 `f13`：1 = 沪，0 = 深/北；不合法时不出现。 */
  readonly market?: number;
}

/** `eastmoney:index-constituents` 的载荷。 */
export interface IndexConstituentsPayload {
  /** 6 位指数代码。 */
  readonly index: string;
  readonly rows: readonly IndexConstituent[];
}

/** 板块成员（按 `BK` 开头的板块代码查）。 */
export const BOARD_MEMBERS_DATASET = 'eastmoney:board-members';

/** `eastmoney:board-members` 的载荷。 */
export interface BoardMembersPayload {
  /** `BK` 开头的板块代码。 */
  readonly board: string;
  readonly rows: readonly IndexConstituent[];
}

/** 个股所属板块/概念。 */
export const STOCK_SECTORS_DATASET = 'eastmoney:stock-sectors';

/** 一条所属板块。 */
export interface StockSector {
  /** `BK` 开头的板块代码。 */
  readonly code: string;
  readonly name: string;
  /** 最新价（板块指数）。 */
  readonly price?: number;
  /** 涨跌幅（%）。 */
  readonly changePct?: number;
}

/** `eastmoney:stock-sectors` 的载荷。 */
export interface StockSectorsPayload {
  readonly venue: string;
  readonly ticker: string;
  readonly sectors: readonly StockSector[];
}

/** 个股资金流（日频）。 */
export const STOCK_FUND_FLOW_DATASET = 'eastmoney:stock-fund-flow';

/** 一天的资金流。金额单位：元。 */
export interface FundFlowPoint {
  readonly date: string;
  readonly mainNet: number;
  readonly mainPct: number;
  readonly smallNet?: number;
  readonly mediumNet?: number;
  readonly largeNet?: number;
  readonly superLargeNet?: number;
}

/** `eastmoney:stock-fund-flow` 的载荷。 */
export interface StockFundFlowPayload {
  readonly venue: string;
  readonly ticker: string;
  readonly summary?: FundFlowPoint;
  readonly points: readonly FundFlowPoint[];
}

/** 个股研报。 */
export const STOCK_RESEARCH_DATASET = 'eastmoney:stock-research';

/** 一条研报。 */
export interface ResearchItem {
  readonly id: string;
  readonly title: string;
  readonly org: string;
  readonly publishedAt: string;
  readonly rating?: string;
  readonly url?: string;
  /** 机构对今年的 EPS 预测（元）。 */
  readonly epsThisYear?: number;
  /** 明年的 EPS 预测（元）。 */
  readonly epsNextYear?: number;
  /** 后年的 EPS 预测（元）。 */
  readonly epsNextTwoYears?: number;
}

/** `eastmoney:stock-research` 的载荷。 */
export interface StockResearchPayload {
  readonly venue: string;
  readonly ticker: string;
  readonly hits: number;
  readonly items: readonly ResearchItem[];
}

/** 个股资金与股东（龙虎榜/两融/股东户数/分红/大宗）。 */
export const STOCK_OWNERSHIP_DATASET = 'eastmoney:stock-ownership';

/** 一段数据的状态；单段失败不影响其它段。 */
export interface OwnershipSection<T> {
  readonly status: 'ready' | 'empty' | 'error';
  readonly rows: readonly T[];
  readonly message?: string;
}

export interface DragonTigerRow {
  readonly date: string;
  readonly reason: string;
  readonly netBuy: number;
  readonly turnover?: number;
}

export interface MarginRow {
  readonly date: string;
  readonly financingBalance?: number;
  readonly securitiesBalance?: number;
  readonly totalBalance?: number;
}

export interface HolderRow {
  readonly date: string;
  readonly holderNum: number;
  readonly changeRatio?: number;
  readonly avgShares?: number;
}

export interface DividendRow {
  readonly date: string;
  readonly bonusRmb?: number;
  readonly transferRatio?: number;
  readonly bonusRatio?: number;
  readonly plan?: string;
}

export interface BlockTradeRow {
  readonly date: string;
  readonly price?: number;
  readonly premiumPct?: number;
  readonly volume?: number;
  readonly amount?: number;
  readonly buyer?: string;
  readonly seller?: string;
}

export interface StockOwnershipPayload {
  readonly venue: string;
  readonly ticker: string;
  readonly sections: {
    readonly dragonTiger: OwnershipSection<DragonTigerRow>;
    readonly margin: OwnershipSection<MarginRow>;
    readonly holders: OwnershipSection<HolderRow>;
    readonly dividends: OwnershipSection<DividendRow>;
    readonly blockTrades: OwnershipSection<BlockTradeRow>;
  };
}

/** ETF 持仓（天天基金 F10，覆盖 A 股 ETF）。 */
export const ETF_HOLDINGS_DATASET = 'eastmoney:etf-holdings';

/** `eastmoney:etf-holdings` 的载荷。 */
export interface EtfHoldingsPayload {
  readonly venue: string;
  readonly ticker: string;
  readonly asOf?: string;
  readonly rows: readonly IndexConstituent[];
}

/** 场内 ETF 行情榜（按成交额降序；行情页「ETF」分类的榜单）。 */
export const ETF_QUOTES_DATASET = 'eastmoney:etf-quotes';

/**
 * ETF 榜单口径：成交额（默认）、涨幅、跌幅。
 *
 * 同一张 `clist` 换 `fid`/`po`：成交额用 `f6`、涨跌用 `f3`，跌幅把 `po` 反过来。
 */
export type EtfSort = 'amount' | 'gainers' | 'losers';

/** 三种口径的取值（参数校验共用）。 */
export const ETF_SORTS: readonly EtfSort[] = ['amount', 'gainers', 'losers'];

/**
 * 场内 ETF 的一行。
 *
 * `change` 是**可选的**：它的两个来源都会缺席 —— 昨收（`f18`）缺失时退到涨跌额
 * （`f4`），两者都没有就不输出。用 0 顶替会把「不知道」画成「没涨没跌」，比缺一格
 * 更糟；客户端这一行的次要值用成交额，不依赖它。
 *
 * `changePct` 是上游 `f3` 的快照，不是由 `change` 算出来的，两者精度可以不同。
 */
export interface EtfQuoteRow {
  /** 6 位场内 ETF 代码。 */
  readonly code: string;
  readonly name: string;
  /** 最新价（元）。 */
  readonly price: number;
  /** 涨跌额（元）；`f18` 或 `f4` 都给不出时不出现（见上）。 */
  readonly change?: number;
  /** 涨跌幅（百分数，`1.2` 即 +1.2%）。 */
  readonly changePct: number;
  /** 成交额（元，上游 `f6`）；上游没有这一格时不出现。 */
  readonly amount?: number;
  /** 成交量（手，上游 `f5`）；上游没有这一格时不出现。 */
  readonly volume?: number;
  /** 东财的 `f13`：1 = 沪，0 = 深；不合法时不出现。 */
  readonly market?: number;
  /** 今开（元，上游 `f17`）；上游没有这一格时不出现。 */
  readonly open?: number;
  /** 最高价（元，上游 `f15`）；上游没有这一格时不出现。 */
  readonly high?: number;
  /** 最低价（元，上游 `f16`）；上游没有这一格时不出现。 */
  readonly low?: number;
}

/** `eastmoney:etf-quotes` 的载荷。 */
export interface EtfQuotesPayload {
  readonly rows: readonly EtfQuoteRow[];
}

/**
 * 风险警示（ST / *ST）名单。
 *
 * 沪深走东财「风险警示板」过滤（含 B 股），北交所不在那个过滤里 —— 拉北交所全表
 * 按名称筛，所以两边的行同形但行数口径不同。
 */
export const ST_RISK_DATASET = 'eastmoney:st-risk';

/** 名单里的一行。 */
export interface StRiskRow {
  /** 6 位代码。 */
  readonly ticker: string;
  readonly name: string;
  /** `sh` / `sz` / `bj`。 */
  readonly market: 'sh' | 'sz' | 'bj';
  /** 最新价（元）；停牌或上游没给时不出现。 */
  readonly price?: number;
  /** 涨跌幅（百分数）。 */
  readonly changePct?: number;
}

/** `eastmoney:st-risk` 的载荷。 */
export interface StRiskPayload {
  /** 名单规模（可能大于 `rows`，`limit` 只截返回行数）。 */
  readonly count: number;
  readonly rows: readonly StRiskRow[];
}

/** 限售解禁日历（未来窗口）。 */
export const LOCKUP_DATASET = 'eastmoney:lockup';

/** 一批解禁。 */
export interface LockupRow {
  readonly ticker: string;
  readonly name: string;
  /** 解禁日 `YYYY-MM-DD`。 */
  readonly date: string;
  /** 解禁类型（首发原股东限售股份 / 定向增发机构配售股份 …）。 */
  readonly type?: string;
  /** 本次解禁股数（股）。 */
  readonly shares?: number;
  /** 实际可流通股数（股）；更贴近真实抛压。 */
  readonly ableShares?: number;
  /**
   * 占总股本比例（百分数，`15.92` 即 15.92%）。
   *
   * 取自上游 `TOTAL_RATIO`；`FREE_RATIO` 是**占流通股**比，两者可以差 3 倍以上。
   */
  readonly ratioPct?: number;
  /** 解禁市值（元）。 */
  readonly marketCap?: number;
}

/** `eastmoney:lockup` 的载荷。 */
export interface LockupPayload {
  /** 窗口起点（北京时间的今天）。 */
  readonly from: string;
  /** 窗口终点。 */
  readonly to: string;
  /** 窗口内的批次数（可能大于 `rows`）。 */
  readonly count: number;
  readonly rows: readonly LockupRow[];
}

/** 全市场龙虎榜（单日）。 */
export const LHB_DATASET = 'eastmoney:lhb';

/** 一条上榜记录；同一只票可能因多个原因各占一行。 */
export interface LhbRow {
  readonly ticker: string;
  readonly name: string;
  /** 上榜原因。 */
  readonly reason: string;
  /** 龙虎榜净买入额（元）；净卖出为负。 */
  readonly netBuy: number;
  /** 龙虎榜买入额（元）。 */
  readonly buy?: number;
  /** 龙虎榜卖出额（元）。 */
  readonly sell?: number;
  /** 收盘价（元）。 */
  readonly close?: number;
  /** 当日涨跌幅（百分数）。 */
  readonly changePct?: number;
  /** 换手率（百分数）；可转债等品种没有。 */
  readonly turnover?: number;
}

/** `eastmoney:lhb` 的载荷。 */
export interface LhbPayload {
  /** 这份榜单的交易日 `YYYY-MM-DD`。 */
  readonly date: string;
  /** A 股上榜条数（同一只票多个原因各算一条；可能大于 `rows`）。 */
  readonly count: number;
  readonly rows: readonly LhbRow[];
}

/** 交易所重点监控池（东财 App「重点监控」名单）。 */
export const MONITOR_DATASET = 'eastmoney:monitor';

/** 监控名单的一行。 */
export interface MonitorRow {
  /** 6 位代码（也可能是 ETF）。 */
  readonly ticker: string;
  readonly name: string;
  /** `sh` / `sz` / `bj`；上游给了认不出的市场号时是 `other`，不猜。 */
  readonly market: 'sh' | 'sz' | 'bj' | 'other';
  /** 监控生效起 / 止日 `YYYY-MM-DD`。 */
  readonly from: string;
  readonly to: string;
}

/** `eastmoney:monitor` 的载荷。 */
export interface MonitorPayload {
  /** 窗口内（或全部）的条数；`limit` 只截返回行数。 */
  readonly count: number;
  readonly rows: readonly MonitorRow[];
}

/** 严重异常波动（交易所口径的异动池）。 */
export const ANOMALY_DATASET = 'eastmoney:anomaly';

/** 一条异动。 */
export interface AnomalyRow {
  readonly ticker: string;
  readonly name: string;
  readonly market: 'sh' | 'sz' | 'bj';
  /** 当日涨跌幅（百分数）。 */
  readonly changePct?: number;
  /** 统计窗口内的累计偏离值（百分数）。 */
  readonly deviation?: number;
  /** 统计窗口天数。 */
  readonly days?: number;
  /** 上游规则码；`ruleText` 是它的中文解释。 */
  readonly ruleCode?: number;
  readonly ruleText?: string;
  /** 上游板块码（1 主板 / 4 创业板 / 5·6 科创板 / 8 北交所），原样带出。 */
  readonly board?: number;
}

/** `eastmoney:anomaly` 的载荷。 */
export interface AnomalyPayload {
  /** 上游的统计日 `YYYY-MM-DD`。 */
  readonly date: string;
  readonly count: number;
  readonly rows: readonly AnomalyRow[];
}

/** 新股申购日历。 */
export const IPO_DATASET = 'eastmoney:ipo-calendar';

/** 一只新股。 */
export interface IpoRow {
  readonly ticker: string;
  readonly name: string;
  /** 板块（`深交所创业板` / `北交所` …）；上游两个字段合并后的结果。 */
  readonly board?: string;
  /** 申购日 `YYYY-MM-DD`。 */
  readonly applyDate: string;
  readonly ballotDate?: string;
  readonly listingDate?: string;
  /** 发行价（元）；定价前没有。 */
  readonly issuePrice?: number;
  /** 网上中签率（百分数）。 */
  readonly winRatePct?: number;
  /** 上市首日收盘涨幅（百分数）。 */
  readonly firstDayChangePct?: number;
}

/** `eastmoney:ipo-calendar` 的载荷。 */
export interface IpoPayload {
  /** 窗口起点（申购日 ≥ 它）；缺省是北京时间的今天往前一周。 */
  readonly from: string;
  readonly count: number;
  readonly rows: readonly IpoRow[];
}

/** 东财人气榜。 */
export const HOT_RANK_DATASET = 'eastmoney:hot-rank';

/** 人气榜的一行。 */
export interface HotRankRow {
  readonly ticker: string;
  /** 名称与行情来自二次补全；补不上时不出现（排名仍然是真实的）。 */
  readonly name?: string;
  readonly price?: number;
  readonly changePct?: number;
  readonly rank: number;
  /** 名次变化（正数 = 上升）。 */
  readonly rankChange?: number;
}

/** `eastmoney:hot-rank` 的载荷。 */
export interface HotRankPayload {
  readonly count: number;
  readonly rows: readonly HotRankRow[];
  /** 名称/价格是否补全成功；false 时界面只画排名与变化。 */
  readonly enriched: boolean;
}

/** 涨停四池 + 派生情绪（打板层）。 */
export const LIMIT_POOLS_DATASET = 'eastmoney:limit-pools';

/** 炸板池的一行（涨停后开板）。 */
export interface LimitBrokenRow {
  readonly ticker: string;
  readonly name: string;
  readonly price: number;
  /** 涨停价（元）。 */
  readonly limitPrice: number;
  readonly changePct: number;
  readonly turnover?: number;
  /** 首次封板时间 `HH:MM:SS`。 */
  readonly firstSeal?: string;
  /** 当日炸板次数。 */
  readonly breakTimes?: number;
  /** 振幅（百分数）。 */
  readonly amplitude?: number;
  /** 所属行业（上游 `hybk`）。 */
  readonly industry?: string;
}

/** 跌停池的一行。 */
export interface LimitDownRow {
  readonly ticker: string;
  readonly name: string;
  readonly price: number;
  readonly changePct: number;
  readonly turnover?: number;
  /** 封单资金（元，上游 `fund`）。 */
  readonly sealFund?: number;
  /** 最后封板时间 `HH:MM:SS`。 */
  readonly lastSeal?: string;
  /** 连续跌停天数（上游 `days`）。 */
  readonly days?: number;
  /** 开板次数。 */
  readonly openTimes?: number;
  readonly industry?: string;
}

/** 昨日涨停池的一行（今日表现）。 */
export interface YesterdayLimitUpRow {
  readonly ticker: string;
  readonly name: string;
  readonly price: number;
  /** 今日涨跌幅（百分数）。 */
  readonly changePct: number;
  /** 昨日封板时间 `HH:MM:SS`。 */
  readonly yesterdaySeal?: string;
  /** 昨日连板数。 */
  readonly yesterdayStreak?: number;
  /** 今日是否仍是涨停（按板块涨跌幅上限判定）。 */
  readonly promoted: boolean;
  readonly industry?: string;
}

/** 打板情绪：由四池直接派生，不再额外请求。 */
export interface LimitSentiment {
  /** 炸板率（百分数）= 炸板数 / (涨停数 + 炸板数)。 */
  readonly breakRatePct?: number;
  /** 最高连板数（涨停池）。 */
  readonly maxStreak: number;
  /** 连板梯队：板数 → 家数。 */
  readonly ladder: Readonly<Record<string, number>>;
  /** 晋级率（百分数）= 昨日涨停今日仍涨停 / 昨日涨停数。 */
  readonly promotionPct?: number;
}

/** `eastmoney:limit-pools` 的载荷。 */
export interface LimitPoolsPayload {
  /** 交易日 `YYYY-MM-DD`。 */
  readonly date: string;
  readonly limitUp: { readonly count: number; readonly rows: readonly LimitUpRow[] };
  readonly broken: { readonly count: number; readonly rows: readonly LimitBrokenRow[] };
  readonly limitDown: { readonly count: number; readonly rows: readonly LimitDownRow[] };
  readonly yesterday: {
    readonly count: number;
    /** 今日仍涨停的家数（按返回的全部行统计，不受 `limit` 影响）。 */
    readonly promoted: number;
    /** 今日平均涨跌幅（百分数，等权，按全部行算）；没有样本时缺席。 */
    readonly avgChangePct?: number;
    /** 今日涨跌幅中位数（百分数，按全部行算）；没有样本时缺席。 */
    readonly medianChangePct?: number;
    /** 今日上涨 / 下跌 / 平盘家数（按全部行算）。 */
    readonly up: number;
    readonly down: number;
    readonly flat: number;
    readonly rows: readonly YesterdayLimitUpRow[];
  };
  readonly sentiment: LimitSentiment;
}

/** 板块级资金流（行业 / 概念 / 地域 × 今日 / 5 日 / 10 日）。 */
export const BOARD_FLOW_DATASET = 'eastmoney:board-flow';

/** 板块口径。 */
export type BoardFlowType = 'industry' | 'concept' | 'region';

/** 资金流周期。 */
export type BoardFlowPeriod = 'today' | '5d' | '10d';

/** 三种板块口径的取值（参数校验共用）。 */
export const BOARD_FLOW_TYPES: readonly BoardFlowType[] = ['industry', 'concept', 'region'];

/** 三种周期的取值。 */
export const BOARD_FLOW_PERIODS: readonly BoardFlowPeriod[] = ['today', '5d', '10d'];

/** 四档单净额（元）；只有 `today` 有，其它周期上游不给。 */
export interface BoardFlowTiers {
  readonly superLarge?: number;
  readonly large?: number;
  readonly medium?: number;
  readonly small?: number;
}

/** 一个板块的资金流。 */
export interface BoardFlowRow {
  /** 板块代码（`BK` 开头）。 */
  readonly code: string;
  readonly name: string;
  /** 该周期的涨跌幅（百分数）。 */
  readonly changePct?: number;
  /** 主力净额（元；主力 = 超大单 + 大单）。 */
  readonly mainNet?: number;
  /** 主力净占比（百分数）。 */
  readonly mainPct?: number;
  /** 领涨股；10 日周期上游不给。 */
  readonly leader?: string;
  /** 四档单净额；只有 `today` 出现。 */
  readonly tiers?: BoardFlowTiers;
}

/** `eastmoney:board-flow` 的载荷。 */
export interface BoardFlowPayload {
  readonly boardType: BoardFlowType;
  readonly period: BoardFlowPeriod;
  readonly rows: readonly BoardFlowRow[];
}

/** 行业研报（同一 reportapi，`qType=1`）。 */
export const INDUSTRY_RESEARCH_DATASET = 'eastmoney:industry-research';

/** 一条行业研报。 */
export interface IndustryResearchItem {
  /** 上游 `infoCode`，也是 PDF 文件名。 */
  readonly id: string;
  readonly title: string;
  /** 机构简称。 */
  readonly org: string;
  /** 发布日 `YYYY-MM-DD`。 */
  readonly publishedAt: string;
  /** 东财行业名（如 `保险Ⅱ`）。 */
  readonly industryName?: string;
  /** 行业评级（买入/增持/中性…）。 */
  readonly rating?: string;
  /** PDF 页数。 */
  readonly pages?: number;
  /** PDF 直链（`pdf.dfcfw.com` 的 H3 模板）。 */
  readonly url?: string;
}

/** `eastmoney:industry-research` 的载荷。 */
export interface IndustryResearchPayload {
  /** 请求的行业码；`*` 表示全行业。 */
  readonly industry: string;
  /** 上游自报的命中数（可能大于 `items`）。 */
  readonly hits: number;
  readonly items: readonly IndustryResearchItem[];
}

/** 可转债条款与行情（东财数据中心，`RPT_BOND_CB_LIST`）。 */
export const CONVERTIBLE_BONDS_DATASET = 'eastmoney:convertible-bonds';

/** 可转债状态。 */
export type ConvertibleBondStatus = 'listed' | 'upcoming' | 'delisted' | 'unknown';

/** 一只可转债。 */
export interface ConvertibleBondRow {
  readonly code: string;
  readonly name: string;
  readonly status: ConvertibleBondStatus;
  /** 正股代码。 */
  readonly stockCode?: string;
  /** 评级（AA- / AA / AAA…）。 */
  readonly rating?: string;
  /** 发行规模（亿元）。 */
  readonly sizeYi?: number;
  readonly applyDate?: string;
  readonly listingDate?: string;
  readonly delistDate?: string;
  /** 到期日。 */
  readonly expireDate?: string;
  /** 转股起始日。 */
  readonly convertStart?: string;
  /** 初始转股价。 */
  readonly initialConvertPrice?: number;
  /** 最新转股价。 */
  readonly convertPrice?: number;
  /** 当前债价（元/张）；未上市或停牌时缺席。 */
  readonly bondPrice?: number;
  /** 正股价。 */
  readonly stockPrice?: number;
  /** 转股价值（元/张）。 */
  readonly convertValue?: number;
  /** 转股溢价率（百分数）。 */
  readonly premiumPct?: number;
}

/** `eastmoney:convertible-bonds` 的载荷。 */
export interface ConvertibleBondsPayload {
  /** 过滤后的行数（上限等于单页 500）。 */
  readonly count: number;
  readonly rows: readonly ConvertibleBondRow[];
}

/** 可转债行情榜（成交额 / 涨幅 / 跌幅，push2 `clist`）。 */
export const CONVERTIBLE_QUOTES_DATASET = 'eastmoney:convertible-quotes';

/** `eastmoney:convertible-quotes` 的一行；与 ETF 榜单同形。 */
export interface ConvertibleQuoteRow {
  /** 6 位代码。 */
  readonly code: string;
  readonly name: string;
  readonly price: number;
  /** 涨跌额；昨收与涨跌额都缺时不出现。 */
  readonly change?: number;
  readonly changePct: number;
  /** 成交额（元）。 */
  readonly amount?: number;
  readonly volume?: number;
  /** 1 = 沪，0 = 深。 */
  readonly market?: number;
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
}

/** `eastmoney:convertible-quotes` 的载荷。 */
export interface ConvertibleQuotesPayload {
  readonly rows: readonly ConvertibleQuoteRow[];
}

/** 全球指数九格（id 与 `sina:world-indices` 相同，供场景换源）。 */
export const WORLD_INDICES_DATASET = 'eastmoney:world-indices';

/** 九格的稳定 id。 */
export type WorldIndexId = 'hsi' | 'hscei' | 'nikkei' | 'ftse' | 'dax' | 'cac' | 'dji' | 'nasdaq' | 'sp500';

/**
 * `ulist` 的 `100.` 代码。
 *
 * `nasdaq` 必须取**综合指数**（`IXIC`），与新浪的 `int_nasdaq` 同一条；
 * `NDX` 是纳指 100，换过去会让同一格换了个标的。
 */
export const WORLD_INDEX_SPECS: readonly {
  readonly id: WorldIndexId;
  readonly secid: string;
  /** `ulist` 回的 `f12`。 */
  readonly code: string;
}[] = [
  { id: 'hsi', secid: '100.HSI', code: 'HSI' },
  { id: 'hscei', secid: '100.HSCEI', code: 'HSCEI' },
  { id: 'nikkei', secid: '100.N225', code: 'N225' },
  { id: 'ftse', secid: '100.FTSE', code: 'FTSE' },
  { id: 'dax', secid: '100.GDAXI', code: 'GDAXI' },
  { id: 'cac', secid: '100.FCHI', code: 'FCHI' },
  { id: 'dji', secid: '100.DJIA', code: 'DJIA' },
  { id: 'nasdaq', secid: '100.IXIC', code: 'IXIC' },
  { id: 'sp500', secid: '100.SPX', code: 'SPX' },
];

/** 一格全球指数。 */
export interface WorldIndexQuote {
  readonly id: WorldIndexId;
  readonly price: number;
  readonly previousClose: number | null;
  readonly open: number | null;
  readonly high: number | null;
  readonly low: number | null;
  readonly change: number;
  /** 百分数。 */
  readonly changePct: number;
  readonly marketTime?: string;
}

/** `eastmoney:world-indices` 的载荷。 */
export interface WorldIndicesPayload {
  readonly quotes: readonly WorldIndexQuote[];
  /** 这次没取到的格；其余格照常返回。 */
  readonly unavailable: readonly WorldIndexId[];
}

/** 贷款市场报价利率（LPR）全历史。 */
export const LPR_DATASET = 'eastmoney:lpr';

/** 一期 LPR。 */
export interface LprRow {
  /** 报价日 `YYYY-MM-DD`。 */
  readonly date: string;
  /** 1 年期（百分数）。 */
  readonly lpr1y: number;
  /** 5 年期（百分数）；2019-08-20 之前没有这个品种。 */
  readonly lpr5y?: number;
}

/** `eastmoney:lpr` 的载荷。 */
export interface LprPayload {
  /** 过滤后的总条数（不只是 `rows` 那一段）。 */
  readonly count: number;
  /** 报价日倒序（最新在前）。 */
  readonly rows: readonly LprRow[];
}

/** 业绩预告（东财数据中心）。 */
export const EARNINGS_FORECAST_DATASET = 'eastmoney:earnings-forecast';

/** 一条业绩预告。一次预告按指标拆多行，所以同一只票可能出现多次。 */
export interface EarningsForecastRow {
  readonly ticker: string;
  readonly name: string;
  /** 公告日 `YYYY-MM-DD`。 */
  readonly noticeDate?: string;
  /** 报告期 `YYYY-MM-DD`。 */
  readonly reportDate?: string;
  /** 预告指标：「净利润」「扣非净利润」「营业收入」等（上游原文）。 */
  readonly indicator?: string;
  /** 预告类型：「预增」「略增」「扭亏」等（上游原文）。 */
  readonly forecastType?: string;
  /** 预计金额下限（元）。 */
  readonly amountLower?: number;
  /** 预计金额上限（元）。 */
  readonly amountUpper?: number;
  /** 同比变动下限（百分数）。 */
  readonly changePctLower?: number;
  /** 同比变动上限（百分数）。 */
  readonly changePctUpper?: number;
  /** 上年同期金额（元）。 */
  readonly priorYearAmount?: number;
  /** 变动原因（上游 `CHANGE_REASON_EXPLAIN`，很多公告不写）。 */
  readonly reason?: string;
}

/** `eastmoney:earnings-forecast` 的载荷。 */
export interface EarningsForecastPayload {
  readonly count: number;
  readonly rows: readonly EarningsForecastRow[];
}

/** 机构调研（东财数据中心）。 */
export const INSTITUTION_SURVEY_DATASET = 'eastmoney:institution-survey';

/** 一条调研记录。每家机构一行（上游 `NUMBERNEW=1` 的汇总口径也给机构名）。 */
export interface InstitutionSurveyRow {
  readonly ticker: string;
  readonly name: string;
  /** 公告日 `YYYY-MM-DD`。 */
  readonly noticeDate?: string;
  /** 接待开始日 `YYYY-MM-DD`。 */
  readonly surveyStart?: string;
  /** 接待结束日 `YYYY-MM-DD`。 */
  readonly surveyEnd?: string;
  /** 参与机构家数（上游 `SUM`）。 */
  readonly orgCount?: number;
  /** 接待方式（上游原文）。 */
  readonly way?: string;
  readonly place?: string;
  readonly receptionist?: string;
  /** 参与机构名（上游 `RECEIVE_OBJECT`）。 */
  readonly orgName?: string;
  /** 机构类型（上游原文，很多记录表不写）。 */
  readonly orgType?: string;
  /** 调研人员（很多记录表不写）。 */
  readonly investigators?: string;
}

/** `eastmoney:institution-survey` 的载荷。 */
export interface InstitutionSurveyPayload {
  readonly count: number;
  readonly rows: readonly InstitutionSurveyRow[];
}

/** 股东增减持（东财数据中心）。 */
export const HOLDER_TRADES_DATASET = 'eastmoney:holder-trades';

/** 一条股东变动公告。 */
export interface HolderTradeRow {
  readonly ticker: string;
  readonly name: string;
  readonly holder: string;
  /** 「增持」/「减持」（上游原文）。 */
  readonly direction?: string;
  /** 变动股数（万股，带符号：减持为负）。 */
  readonly changeShares10k?: number;
  /** 本次变动占总股本（百分数）。 */
  readonly changePctTotal?: number;
  /** 本次变动占流通股（百分数）。 */
  readonly changePctFloat?: number;
  /** 变动后持股（万股）。 */
  readonly afterShares10k?: number;
  /** 变动后占总股本（百分数）。 */
  readonly afterPctTotal?: number;
  /** 成交均价（元，很多公告不披露）。 */
  readonly avgPrice?: number;
  /** 变动方式：「二级市场」「大宗交易」「协议转让」等（上游原文）。 */
  readonly channel?: string;
  /** 变动区间起 `YYYY-MM-DD`。 */
  readonly startDate?: string;
  /** 变动区间止 `YYYY-MM-DD`。 */
  readonly endDate?: string;
  /** 公告日 `YYYY-MM-DD`。 */
  readonly noticeDate?: string;
}

/** `eastmoney:holder-trades` 的载荷。 */
export interface HolderTradesPayload {
  readonly count: number;
  readonly rows: readonly HolderTradeRow[];
}

/** 股票回购（东财数据中心）。 */
export const BUYBACK_DATASET = 'eastmoney:buyback';

/** 一个回购方案。 */
export interface BuybackRow {
  readonly ticker: string;
  readonly name: string;
  /** 进度名；上游另有两个未公开码，认不出时缺省、`progressCode` 保留原码。 */
  readonly progress?: string;
  readonly progressCode?: string;
  /** 方案起 `YYYY-MM-DD`。 */
  readonly planStart?: string;
  /** 方案止 `YYYY-MM-DD`。 */
  readonly planEnd?: string;
  /** 价格上限（元）。 */
  readonly priceCap?: number;
  /** 拟回购股数下限（股）。 */
  readonly sharesLower?: number;
  /** 拟回购股数上限（股）。 */
  readonly sharesUpper?: number;
  /** 拟回购金额下限（元）。 */
  readonly amountLower?: number;
  /** 拟回购金额上限（元）。 */
  readonly amountUpper?: number;
  /** 已回购股数（股）。 */
  readonly doneShares?: number;
  /** 已回购金额（元）。 */
  readonly doneAmount?: number;
  /** 最新公告日 `YYYY-MM-DD`。 */
  readonly latestNotice?: string;
  /** 回购目的（上游原文）。 */
  readonly objective?: string;
}

/** `eastmoney:buyback` 的载荷。 */
export interface BuybackPayload {
  readonly count: number;
  readonly rows: readonly BuybackRow[];
}

/**
 * 股权质押比例（中国结算周度统计，经东财数据中心转口）。
 *
 * 上游按周发布（通常周五），所以 `date` 不是统计日时是 `not-covered` —— 那不是源坏了，
 * 是那一天本来就没有数据。
 */
export const PLEDGE_DATASET = 'eastmoney:pledge';

/** 质押统计的一行。 */
export interface PledgeRow {
  /** 统计日 `YYYY-MM-DD`（周五）。 */
  readonly date: string;
  /** 6 位代码。 */
  readonly ticker: string;
  readonly name: string;
  /** 东财行业名；上游没给时不出现。 */
  readonly industry?: string;
  /** 质押股数占总股本（百分数）。 */
  readonly pledgeRatioPct?: number;
  /** 质押股数（万股）。 */
  readonly pledgedShares10k?: number;
  /** 质押市值（万元）。 */
  readonly pledgedMarketCap10k?: number;
  /** 质押笔数。 */
  readonly dealCount?: number;
  /** 无限售条件股份质押（万股）。 */
  readonly unrestrictedShares10k?: number;
  /** 有限售条件股份质押（万股）。 */
  readonly restrictedShares10k?: number;
}

/** `eastmoney:pledge` 的载荷。 */
export interface PledgePayload {
  /** 读全市场时的统计日；按个股读历史时省略。 */
  readonly date?: string;
  /** 按个股读时回显的代码。 */
  readonly ticker?: string;
  readonly rows: readonly PledgeRow[];
}

/** 筹码分布（本地推演，按换手率递推）。 */
export const CHIP_DISTRIBUTION_DATASET = 'eastmoney:chip-distribution';

/** `eastmoney:chip-distribution` 的载荷。 */
export interface ChipDistributionPayload {
  readonly venue: string;
  readonly ticker: string;
  /** 参与推演的日线区间。 */
  readonly from: string;
  readonly to: string;
  readonly days: number;
  /** 最新收盘价。 */
  readonly price: number;
  /** 现价以下的筹码占比（0–1）。 */
  readonly profitRatio: number;
  /** 加权平均成本。 */
  readonly avgCost: number;
  /** 5% / 95% 分位价格。 */
  readonly cost90: readonly [number, number];
  /** 15% / 85% 分位价格。 */
  readonly cost70: readonly [number, number];
  readonly concentration90?: number;
  readonly concentration70?: number;
  /** 筹码最密集的价位。 */
  readonly peakPrice: number;
}
