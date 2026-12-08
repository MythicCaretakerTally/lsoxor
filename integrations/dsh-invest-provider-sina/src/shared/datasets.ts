// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `sina:*` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 载荷形状是**卡片与 provider 之间的稳定契约**：不直接透传上游按逗号分隔的
 * 位置字段，上游改列序时只该坏这一层。
 *
 * 行情类 dataset（`global` / `hk` / `us` / `futures` / `metals`）刻意**不认识中文名**：
 * `hq.sinajs.cn` 是 GBK，而宿主出站口按 UTF-8 解码，中文名必然乱码。标签由界面按
 * `id` 自己写，本包只回数值与行情时间。`convertibles` 走的是 UTF-8 JSON，中文名可用。
 *
 * @module dsh-invest-provider-sina/shared/datasets
 */

/** dataset id（`<plugin>:<local>`）。 */
export const SINA_GLOBAL_DATASET = 'sina:global';

/** 行情端点前缀；`list=` 后面接逗号分隔的上游代码。 */
export const SINA_QUOTES_URL = 'https://hq.sinajs.cn/list=';

/** 上游要求带 Referer，否则会回空/风控。 */
export const SINA_REFERER = 'https://finance.sina.com.cn/';

/** 出站 UA（上游对没有 UA 的请求更容易风控）。 */
export const USER_AGENT = 'dsh-invest-provider-sina/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 新浪 WS 握手需要的头；缺 Referer/Origin 会 403。 */
export const SINA_WS_HEADERS: Readonly<Record<string, string>> = {
  referer: SINA_REFERER,
  origin: 'https://finance.sina.com.cn',
  'user-agent': USER_AGENT,
};

/** 全球快照的轮询下限；全球行情卡按 10s 节奏。 */
export const GLOBAL_MIN_INTERVAL_MS = 10_000;

/** 读缓存 TTL；与轮询同一量级，不让两张卡各拉一次。 */
export const GLOBAL_CACHE_TTL_MS = 10_000;

/** 单份载荷上限；这份响应只有 1KB 量级，给 64KB 足够并留出上游加字段的余量。 */
export const GLOBAL_MAX_BYTES = 64 * 1024;

/** 七个资产的稳定 id。顺序就是界面上的顺序，也是载荷里的顺序。 */
export const GLOBAL_ASSET_IDS = [
  'sse',
  'hangSeng',
  'nasdaq',
  'kospi',
  'nikkei',
  'brent',
  'newYorkGold',
] as const;

/** 一个资产的 id。 */
export type GlobalAssetId = typeof GLOBAL_ASSET_IDS[number];

/** 一个资产在上游的代码。 */
export interface GlobalAsset {
  readonly id: GlobalAssetId;
  /** 上游 `list=` 里的写法。 */
  readonly symbol: string;
}

/**
 * 资产表。
 *
 * 整张卡只用一个源：腾讯 `qt.gtimg.cn` 实测能取恒生/纳指/道指/布伦特/纽约金，
 * 但取不到 KOSPI/日经；混两个源会让同一张卡里两个数字口径不一致。所以七个
 * 资产全部走新浪。
 */
export const GLOBAL_ASSETS: readonly GlobalAsset[] = [
  { id: 'sse', symbol: 'sh000001' },
  { id: 'hangSeng', symbol: 'int_hangseng' },
  { id: 'nasdaq', symbol: 'int_nasdaq' },
  { id: 'kospi', symbol: 'b_KOSPI' },
  { id: 'nikkei', symbol: 'b_NKY' },
  { id: 'brent', symbol: 'hf_OIL' },
  { id: 'newYorkGold', symbol: 'hf_GC' },
];

/** 跨资产条里由新浪供的几格。 */
export const SINA_CROSS_ASSET_DATASET = 'sina:cross-asset';

/** 四格的稳定 id。 */
export const SINA_CROSS_ASSET_IDS = ['dxy', 'wti', 'brent', 'gold'] as const;

/** 一格。 */
export type SinaCrossAssetId = (typeof SINA_CROSS_ASSET_IDS)[number];

/** 一个资产与它的上游代码。 */
export interface SinaCrossAssetAsset {
  readonly id: SinaCrossAssetId;
  readonly symbol: string;
}

/**
 * 上游代码。
 *
 * `DINIW` 是新浪的美元指数（ICE DXY 的报价），字段序与 `hf_` 不同；另三个是外盘
 * 期货，走与 `sina:global` 相同的 `hf_` 解析。
 */
export const SINA_CROSS_ASSET_ASSETS: readonly SinaCrossAssetAsset[] = [
  { id: 'dxy', symbol: 'DINIW' },
  { id: 'wti', symbol: 'hf_CL' },
  { id: 'brent', symbol: 'hf_OIL' },
  { id: 'gold', symbol: 'hf_GC' },
];

/** 一格报价。 */
export interface SinaCrossAssetQuote {
  readonly id: SinaCrossAssetId;
  readonly price: number;
  readonly previousClose: number;
  readonly change: number;
  readonly changePct: number;
  /** 上游的日期与时间（原样拼接，可能缺）。 */
  readonly marketTime?: string;
}


/** 一份行情。数值缺失时显式 `null`，不是省略键。 */
export interface GlobalQuote {
  readonly id: GlobalAssetId;
  readonly price: number;
  /** 昨收；上游没给且无法从涨跌推出来时 `null`。 */
  readonly previousClose: number | null;
  readonly open: number | null;
  readonly high: number | null;
  readonly low: number | null;
  readonly change: number;
  /** 百分数：`-0.91` 表示 −0.91%。 */
  readonly changePct: number;
  /** 上游的行情时间（原样拼接，可能为空）。 */
  readonly marketTime?: string;
}

/** 一次全球快照。 */
export interface GlobalPayload {
  readonly quotes: readonly GlobalQuote[];
  /** 这次没解析出有效行情的资产；不是故障，界面照样画其余行。 */
  readonly unavailable: readonly GlobalAssetId[];
}

/** 港股快照。 */
export const SINA_HK_DATASET = 'sina:hk';

/** 美股快照。 */
export const SINA_US_DATASET = 'sina:us';

/** 期货快照（国内商品 + 外盘）。 */
export const SINA_FUTURES_DATASET = 'sina:futures';

/** 期货榜第二源：同一份快照，带 `limit` 以便榜单场景复用。 */
export const SINA_FUTURES_MOVERS_DATASET = 'sina:futures-movers';

/** 全球指数（行情页「全球」页的三区域九格；与首页的 `sina:global` 不是同一份）。 */
export const SINA_WORLD_INDICES_DATASET = 'sina:world-indices';

/** 黄金 / 白银快照。 */
export const SINA_METALS_DATASET = 'sina:metals';

/** 可转债列表。 */
export const SINA_CONVERTIBLES_DATASET = 'sina:convertibles';

/** 快照轮的轮询下限；与 `sina:global` 同一节奏。 */
export const QUOTE_MIN_INTERVAL_MS = 10_000;

/** 快照读缓存 TTL；与轮询同一量级，不让两张卡各拉一次。 */
export const QUOTE_CACHE_TTL_MS = 10_000;

/** 可转债列表变化慢：30s 一次足够，也避开列表接口的风控。 */
export const LIST_MIN_INTERVAL_MS = 30_000;

/** 列表读缓存 TTL；跟着轮询走。 */
export const LIST_CACHE_TTL_MS = 30_000;

/** 单份载荷上限；这些响应都是几十 KB 以内，给 64KB 足够并留出上游加字段的余量。 */
export const SNAPSHOT_MAX_BYTES = 64 * 1024;

/**
 * 一个快照标的：载荷里的稳定 id + 上游代码。
 *
 * id 只在自己的表内唯一；界面按 id 写标签，所以同一张表里不能重名。
 */
export interface SinaQuoteAsset {
  readonly id: string;
  /** 上游 `list=` 里的写法；前缀决定字段列序。 */
  readonly symbol: string;
}

/** 港股：三个指数在前，然后是个股。 */
export const SINA_HK_ASSETS: readonly SinaQuoteAsset[] = [
  { id: 'hsi', symbol: 'rt_hkHSI' },
  { id: 'hscei', symbol: 'rt_hkHSCEI' },
  { id: 'hstech', symbol: 'rt_hkHSTECH' },
  { id: '00700', symbol: 'rt_hk00700' },
  { id: '09988', symbol: 'rt_hk09988' },
  { id: '03690', symbol: 'rt_hk03690' },
  { id: '01810', symbol: 'rt_hk01810' },
  { id: '00939', symbol: 'rt_hk00939' },
  { id: '02318', symbol: 'rt_hk02318' },
  { id: '00388', symbol: 'rt_hk00388' },
  { id: '09999', symbol: 'rt_hk09999' },
  { id: '09618', symbol: 'rt_hk09618' },
  { id: '00981', symbol: 'rt_hk00981' },
  { id: '01024', symbol: 'rt_hk01024' },
  { id: '09868', symbol: 'rt_hk09868' },
];

/** 美股：三个指数在前，然后是个股。 */
export const SINA_US_ASSETS: readonly SinaQuoteAsset[] = [
  { id: 'dji', symbol: 'gb_$dji' },
  { id: 'ixic', symbol: 'gb_ixic' },
  { id: 'spx', symbol: 'gb_$inx' },
  { id: 'aapl', symbol: 'gb_aapl' },
  { id: 'msft', symbol: 'gb_msft' },
  { id: 'nvda', symbol: 'gb_nvda' },
  { id: 'tsla', symbol: 'gb_tsla' },
  { id: 'amzn', symbol: 'gb_amzn' },
  { id: 'googl', symbol: 'gb_googl' },
  { id: 'meta', symbol: 'gb_meta' },
  { id: 'pdd', symbol: 'gb_pdd' },
  { id: 'baba', symbol: 'gb_baba' },
  { id: 'jd', symbol: 'gb_jd' },
  { id: 'nio', symbol: 'gb_nio' },
  { id: 'bidu', symbol: 'gb_bidu' },
];

/**
 * 全球指数：亚太（恒生 / 国企 / 日经）、欧非中东（富时 / DAX / CAC）、美洲（道指 / 纳指 / 标普）。
 *
 * 九行来自三种上游形状：`int_`（亚太与美股指数）、`b_`（欧洲指数）、`rt_hk`（国企指数）。
 * 按 symbol 前缀分派解析，不按「第几列涨跌」猜。
 */
export const SINA_WORLD_INDICES: readonly SinaQuoteAsset[] = [
  { id: 'hsi', symbol: 'int_hangseng' },
  { id: 'hscei', symbol: 'rt_hkHSCEI' },
  { id: 'nikkei', symbol: 'int_nikkei' },
  { id: 'ftse', symbol: 'int_ftse' },
  { id: 'dax', symbol: 'b_DAX' },
  { id: 'cac', symbol: 'b_CAC' },
  { id: 'dji', symbol: 'int_dji' },
  { id: 'nasdaq', symbol: 'int_nasdaq' },
  { id: 'sp500', symbol: 'int_sp500' },
];

/**
 * 期货：股指期货在前（中金所 `nf_` 与外盘 `hf_`），然后国内商品（`nf_`）、外盘商品（`hf_`）。
 *
 * 中金所的 `nf_*` 与商品列序不同（字段 0 就是开盘价），解析按「字段 0 是否纯数字」分派。
 */
export const SINA_FUTURES_ASSETS: readonly SinaQuoteAsset[] = [
  { id: 'a50', symbol: 'hf_CHA50CFD' },
  { id: 'hsiF', symbol: 'hf_HSI' },
  { id: 'ym', symbol: 'hf_YM' },
  { id: 'nkF', symbol: 'hf_NK' },
  { id: 'if', symbol: 'nf_IF0' },
  { id: 'ic', symbol: 'nf_IC0' },
  { id: 'ih', symbol: 'nf_IH0' },
  { id: 'im', symbol: 'nf_IM0' },
  { id: 't', symbol: 'nf_T0' },
  { id: 'tf', symbol: 'nf_TF0' },
  { id: 'ts', symbol: 'nf_TS0' },
  { id: 'tl', symbol: 'nf_TL0' },
  { id: 'au', symbol: 'nf_AU0' },
  { id: 'ag', symbol: 'nf_AG0' },
  { id: 'cu', symbol: 'nf_CU0' },
  { id: 'rb', symbol: 'nf_RB0' },
  { id: 'i', symbol: 'nf_I0' },
  { id: 'sc', symbol: 'nf_SC0' },
  { id: 'ru', symbol: 'nf_RU0' },
  { id: 'm', symbol: 'nf_M0' },
  // 郑商所主力连续：新浪的 `nf_` 行情同样覆盖，补上后期货榜四家都能有第二源。
  { id: 'ta', symbol: 'nf_TA0' },
  { id: 'ma', symbol: 'nf_MA0' },
  { id: 'sr', symbol: 'nf_SR0' },
  { id: 'cf', symbol: 'nf_CF0' },
  { id: 'fg', symbol: 'nf_FG0' },
  { id: 'rm', symbol: 'nf_RM0' },
  { id: 'oi', symbol: 'nf_OI0' },
  { id: 'sa', symbol: 'nf_SA0' },
  { id: 'gc', symbol: 'hf_GC' },
  { id: 'si', symbol: 'hf_SI' },
  { id: 'cl', symbol: 'hf_CL' },
  { id: 'oil', symbol: 'hf_OIL' },
];

/** 黄金 / 白银：伦敦现货在前，纽约期货与沪金沪银在后。 */
export const SINA_METALS_ASSETS: readonly SinaQuoteAsset[] = [
  { id: 'xau', symbol: 'hf_XAU' },
  { id: 'xag', symbol: 'hf_XAG' },
  { id: 'gc', symbol: 'hf_GC' },
  { id: 'si', symbol: 'hf_SI' },
  { id: 'au', symbol: 'nf_AU0' },
  { id: 'ag', symbol: 'nf_AG0' },
  { id: '518880', symbol: 'sh518880' },
  { id: '161226', symbol: 'sz161226' },
];

/** 港股 / 美股 / 期货 / 黄金的一段行情。数值缺失时显式 `null`，不是省略键。 */
export interface SinaQuote {
  readonly id: string;
  readonly price: number;
  /** 昨收；解析要求它有值，否则这行进 `unavailable`。 */
  readonly previousClose: number | null;
  readonly open: number | null;
  readonly high: number | null;
  readonly low: number | null;
  readonly change: number;
  /** 百分数：`-1.89` 表示 −1.89%。 */
  readonly changePct: number;
  /** 上游的行情时间（原样拼接，可能为空）。 */
  readonly marketTime?: string;
}

/** 一次快照。 */
export interface SinaQuotesPayload {
  readonly quotes: readonly SinaQuote[];
  /** 这次没解析出有效行的 id；不是故障，界面照样画其余行。 */
  readonly unavailable: readonly string[];
}

/**
 * 新浪的「列表」端点（UTF-8 JSON）；可转债与场内 ETF 共用，靠 `node` 区分。
 */
export const SINA_LIST_URL =
  'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData';

/** 旧名；可转债的调用点与测试还在用。 */
export const SINA_CONVERTIBLES_URL = SINA_LIST_URL;

/** 首页 A 股涨跌两榜。 */
export const SINA_A_SHARE_MOVERS_DATASET = 'sina:a-share-movers';

/** 可转债缺省条数。 */
export const CONVERTIBLES_DEFAULT_LIMIT = 20;

/** 可转债单次条数上限；上游列表一页给得动，再大也没人看。 */
export const CONVERTIBLES_MAX_LIMIT = 100;

/** 可转债榜单的排序：成交额（默认）、涨幅、跌幅。上游换 `sort`/`asc` 参数，不需要第二条 dataset。 */
export type ConvertibleSort = 'amount' | 'gainers' | 'losers';

/** 三种排序的取值（参数校验与错误消息共用）。 */
export const CONVERTIBLE_SORTS: readonly ConvertibleSort[] = ['amount', 'gainers', 'losers'];

/**
 * 列表接口的一行。可转债与场内 ETF 的字段完全相同（`trade`/`pricechange`/
 * `changepercent`/`amount`），只是 `node` 不同。
 */
export interface SinaListRow {
  /** 6 位代码。 */
  readonly code: string;
  readonly name: string;
  readonly price: number;
  /** 价格差。 */
  readonly change: number;
  /** 百分数：`2.351` 表示 +2.351%。 */
  readonly changePct: number;
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
  /** 成交额（元）。 */
  readonly amount?: number;
  /** 成交量（张）。 */
  readonly volume?: number;
  /** 上游 `ticktime`，如 `15:00:00`。 */
  readonly marketTime?: string;
}

/** 可转债的一行。 */
export type SinaConvertibleRow = SinaListRow;

/** `sina:convertibles` 的载荷。 */
export interface SinaConvertiblesPayload {
  readonly rows: readonly SinaConvertibleRow[];
}

/** 场内 ETF 榜单（成交额 / 涨幅 / 跌幅）。 */
export const SINA_ETF_QUOTES_DATASET = 'sina:etf-quotes';

/** 场内 ETF 的一行；字段与可转债同形（同一个列表端点）。 */
export type SinaEtfQuoteRow = SinaListRow;

/** `sina:etf-quotes` 的载荷。 */
export interface SinaEtfQuotesPayload {
  readonly rows: readonly SinaEtfQuoteRow[];
}

/** 指数成分（GBK HTML 回退源）。 */
export const SINA_INDEX_CONSTITUENTS_DATASET = 'sina:index-constituents';

/** 成分页的基础 URL；`indexid=` 后面接 6 位指数代码。 */
export const SINA_COMPONENT_URL =
  'https://vip.stock.finance.sina.com.cn/corp/view/vII_NewestComponent.php';

/** 一份成分行。 */
export interface SinaConstituentRow {
  readonly code: string;
  readonly name: string;
  /** 1 = 沪，0 = 深；JSON 接口给 symbol 前缀。 */
  readonly market?: number;
  /** 纳入日期 `YYYY-MM-DD`；页面没给时不出现。 */
  readonly includedAt?: string;
}

/** `sina:index-constituents` 的载荷。 */
export interface SinaIndexConstituentsPayload {
  readonly index: string;
  readonly rows: readonly SinaConstituentRow[];
}

/** ETF 期权链（新浪；含希腊字母与隐含波动率，可点名月份或一次取全部）。 */
export const SINA_OPTION_CHAIN_DATASET = 'sina:option-chain';

/** `month` 取 `all` 时最多返回几个月：每多一个月是 3 次上游请求。 */
export const OPTION_MONTHS_ALL_MAX = 8;

/** 一个期权合约的 T 型报价；希腊字母来自同一条链的 `CON_SO_`。 */
export interface OptionContract {
  readonly code: string;
  readonly name: string;
  /** 所属月份 `YYYY-MM`。 */
  readonly month: string;
  readonly type: 'call' | 'put';
  readonly strike: number;
  readonly last?: number;
  readonly changePct?: number;
  readonly openInterest?: number;
  readonly volume?: number;
  readonly delta?: number;
  readonly gamma?: number;
  readonly theta?: number;
  readonly vega?: number;
  /** 隐含波动率（百分数，`10.67` 即 10.67%）。 */
  readonly ivPct?: number;
}

/** `sina:option-chain` 的载荷。 */
export interface OptionChainPayload {
  readonly underlying: string;
  /** 本次返回的第一个月份（单月读时就是它）；保留它是为了旧消费方不破。 */
  readonly month: string;
  /** 本次返回了哪些月份，升序。 */
  readonly months: readonly string[];
  readonly rows: readonly OptionContract[];
}

/**
 * 复权因子序列（qfq / hfq）。
 *
 * 上游是 `realstock/company/<symbol>/<kind>.js`，形如 `var sh600519qfq={…}`，末尾还挂着
 * 一段 base64 块注释 —— 整个文件不是合法 JSON，所以按「第一个 `{` 起到配平处」截。
 */
export const SINA_ADJUST_FACTOR_DATASET = 'sina:adjust-factor';

/** 上游主机。 */
export const ADJUST_FACTOR_BASE = 'https://finance.sina.com.cn/realstock/company';

/** 两种口径。 */
export const ADJUST_KINDS = ['qfq', 'hfq'] as const;

/** 口径：qfq 前复权 / hfq 后复权。 */
export type AdjustKind = (typeof ADJUST_KINDS)[number];

/**
 * 除权除息一天至多变一次；6 小时足够，且不会在一天里反复打同一个文件。
 */
export const ADJUST_FACTOR_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 因子表的一行。 */
export interface SinaAdjustFactorRow {
  /** 生效日 `YYYY-MM-DD`。 */
  readonly date: string;
  /** 比例因子（个股）：qfq 是除数、hfq 是乘数。 */
  readonly factor: number;
  /** 份额折算比例（基金才有，`s`）。 */
  readonly split?: number;
  /** 每份累计分红（基金才有，`u`）。 */
  readonly dividend?: number;
}

/** `sina:adjust-factor` 的载荷。 */
export interface SinaAdjustFactorPayload {
  /** 上游代码，`sh600519`。 */
  readonly symbol: string;
  readonly kind: AdjustKind;
  /**
   * 换算口径：`stock` 是比例因子（qfq 除、hfq 乘）；`fund` 是份额折算 + 分红
   * （qfq `v / split - dividend`，hfq `(v + dividend) * split`）。
   */
  readonly mode: 'stock' | 'fund';
  /** 升序；一天至多一行。 */
  readonly rows: readonly SinaAdjustFactorRow[];
}

/*
 * ── 首页第二源：新闻、A 股资金流、行业板块 ─────────────────────────────────
 *
 * 这几个 dataset 的载荷就是首页卡片/榜单的形状（`{ items }` 或 `{ rows }`），
 * 由场景绑定直接交给消费方，不再多一层映射。它们只做**第二源**，字段口径与
 * 东财不同时用载荷里的可选键表达（例如资金流的 `netAmount` 对东财的 `mainNet`）。
 */

/** 财经滚动新闻（首页要闻卡的第二源）。 */
export const SINA_NEWS_ROLL_DATASET = 'sina:news-roll';

/** 新浪滚动新闻的频道；2517 是财经股市滚动。 */
export const SINA_NEWS_ROLL_URL =
  'https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2517&k=&page=1&num=';

/** 一条滚动新闻。 */
export interface SinaNewsItem {
  readonly id: string;
  readonly title: string;
  /** 北京时间 `YYYY-MM-DD HH:MM:SS`。 */
  readonly time: string;
  readonly summary: string;
  readonly url?: string;
}

/** `sina:news-roll` 的载荷。 */
export interface SinaNewsPayload {
  readonly items: readonly SinaNewsItem[];
}

/** A 股跌幅榜。 */
export const SINA_A_SHARE_LOSERS_DATASET = 'sina:a-share-losers';

/** A 股主力净流入榜。 */
export const SINA_A_SHARE_INFLOW_DATASET = 'sina:a-share-inflow';

/** A 股主力净流出榜。 */
export const SINA_A_SHARE_OUTFLOW_DATASET = 'sina:a-share-outflow';

/** 资金流列表端点。 */
export const SINA_MONEY_FLOW_URL =
  'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_ssggzj';

/** 资金流的一行。金额单位元，比例为百分数。 */
export interface SinaFlowRow {
  readonly ticker: string;
  /** 结构化身份：新浪自己的场所 + 带交易所前缀的写法。 */
  readonly target?: { readonly venue: string; readonly ticker: string };
  readonly name: string;
  readonly price: number;
  readonly changePct: number;
  /** 全单净额（元）。东财的「主力净额」是另一个口径。 */
  readonly netAmount: number;
  /** 全单净额占成交额的比例（百分数）。 */
  readonly netPct: number;
}

/** 三个资金流榜共用的载荷。 */
export interface SinaFlowPayload {
  readonly rows: readonly SinaFlowRow[];
}

/** 行业板块（新浪的行业聚合，没有东财的 BK 代码）。 */
export const SINA_SECTOR_BOARDS_DATASET = 'sina:sector-boards';

/** 行业板块汇总文件（GBK）。 */
export const SINA_SECTOR_BOARDS_URL = 'https://vip.stock.finance.sina.com.cn/q/view/newSinaHy.php';

/** 概念板块（同一套字段，换一个汇总文件）。 */
export const SINA_CONCEPT_BOARDS_DATASET = 'sina:concept-boards';

/** 概念板块汇总文件（GBK）。 */
export const SINA_CONCEPT_BOARDS_URL = 'https://vip.stock.finance.sina.com.cn/q/view/newFLJK.php?param=class';

/** 一个行业板块。 */
export interface SinaSectorRow {
  /** 新浪的行业代码（如 `new_blhy`）；不是 `BKxxxx`，不能打开东财板块详情。 */
  readonly code: string;
  readonly name: string;
  readonly changePct: number;
  /** 领涨股名称。 */
  readonly leader?: string;
  /** 板块成交额（元）。 */
  readonly amount?: number;
}

/** `sina:sector-boards` 的载荷。 */
export interface SinaSectorPayload {
  readonly rows: readonly SinaSectorRow[];
}

/*
 * ── 港股涨跌榜 ─────────────────────────────────────────────────────────────
 *
 * 新浪的全量港股行情列表（`node=qbgg_hk`）支持按涨跌幅排序，和东财的港股
 * 涨跌榜是同一个语义。行只留代码/名称/价格/涨跌幅；东财的 `market` 字段不要。
 */

/** 港股涨幅榜。 */
export const SINA_HK_GAINERS_DATASET = 'sina:hk-gainers';

/** 港股跌幅榜。 */
export const SINA_HK_LOSERS_DATASET = 'sina:hk-losers';

/** 全量港股行情列表端点。 */
export const SINA_HK_LIST_URL =
  'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHKStockData';

/** 港股涨跌榜的一行。 */
export interface SinaHkMoverRow {
  /** 5 位港股代码。 */
  readonly code: string;
  readonly name: string;
  readonly price: number;
  /** 百分数；上游已经是百分数（`1.21` 表示 +1.21%）。 */
  readonly changePct: number;
}

/** `sina:hk-gainers` / `sina:hk-losers` 的载荷。 */
export interface SinaHkMoversPayload {
  readonly rows: readonly SinaHkMoverRow[];
}
