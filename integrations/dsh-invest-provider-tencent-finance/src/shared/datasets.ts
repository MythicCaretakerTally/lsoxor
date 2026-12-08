// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 腾讯行情 / 发现页 dataset 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 与 K 线/目录不同，这些数据没有标的与周期轴，是「某一刻的一张表」——正好是
 * `DatasetProvider` 的形状。
 *
 * 载荷是**卡片与 provider 之间的稳定契约**：不直接透传上游 `~` 分隔的位置字段。
 *
 * @module dsh-invest-provider-tencent-finance/shared/datasets
 */

/** 4 个 A 股指数的最新快照 + 交易状态。 */
export const INDEX_QUOTES_DATASET = 'tencent:index-quotes';

/** 两市成交额趋势：近 N 个交易日的每日总额。 */
export const TURNOVER_DATASET = 'tencent:turnover';

/**
 * 首页「全球机会」卡的兼容 id（seed 里就叫 `tencent:global`）。
 *
 * 卡片元数据仍由本包注册，但**数据不来自腾讯**：七个资产全部走新浪的
 * `sina:global`（见 {@link SINA_GLOBAL_DATASET}）。改 id 会让已有默认布局里的位置
 * 变成残留行，所以保留 seed 的名字，数据源单独声明。
 */
export const GLOBAL_CARD_ID = 'tencent:global';

/**
 * 「全球机会」卡订阅的 dataset id。
 *
 * 由 `dsh-invest-provider-sina` 注册，本包不提供它。它**不接受任何参数**
 * （见 sina 包的 `paramsOf`），所以注册卡片元数据时不能带 seed 写的
 * `{ limit: 20 }` —— 那会让卡片以 `bad-args` 订阅。
 */
export const SINA_GLOBAL_DATASET = 'sina:global';

/** 腾讯自己的全球快照；`market:global` 的第二家。 */
export const TENCENT_GLOBAL_DATASET = 'tencent:global';

/**
 * 腾讯能给的五个全球资产。
 *
 * 日经与韩综在腾讯没有行情，`unavailable` 里如实列出；卡片会把它们画成灰行。
 * `hf_` 是外盘期货，列序与股票指数不同，解析按前缀分派。
 */
export const TENCENT_GLOBAL_ASSETS: readonly { readonly id: GlobalAssetId; readonly symbol: string }[] = [
  { id: 'sse', symbol: 'sh000001' },
  { id: 'hangSeng', symbol: 'hkHSI' },
  { id: 'nasdaq', symbol: 'usIXIC' },
  { id: 'brent', symbol: 'hf_OIL' },
  { id: 'newYorkGold', symbol: 'hf_GC' },
];

/** 腾讯没有的全球资产；进 `market:global` 时明确标成 unavailable。 */
export const TENCENT_GLOBAL_UNAVAILABLE: readonly GlobalAssetId[] = ['kospi', 'nikkei'];

/** 新浪全球行情的七个资产 id；顺序就是界面顺序。 */
export const GLOBAL_ASSET_IDS = [
  'sse',
  'hangSeng',
  'nasdaq',
  'kospi',
  'nikkei',
  'brent',
  'newYorkGold',
] as const;

/** 一个全球资产 id。 */
export type GlobalAssetId = typeof GLOBAL_ASSET_IDS[number];

/**
 * `sina:global` 的一条行情（消费侧的读取形状）。
 *
 * 与新浪包的载荷同形，但**不 value-import** 那个包：这里是消费方自己的类型面，
 * 卡片只依赖「一份数值 + 行情时间」的契约，两边谁先发布都不影响对方。
 */
export interface GlobalQuote {
  readonly id: GlobalAssetId;
  readonly price: number;
  readonly previousClose: number | null;
  readonly open: number | null;
  readonly high: number | null;
  readonly low: number | null;
  readonly change: number;
  /** 百分数：`-0.91` 表示 −0.91%。 */
  readonly changePct: number;
  /** 上游的行情时间（时区随各自市场）；上游不给时省略。 */
  readonly marketTime?: string;
}

/** 一次全球快照：可用行情 + 这次没解析出有效行情的资产。 */
export interface GlobalSnapshot {
  readonly quotes: readonly GlobalQuote[];
  readonly unavailable: readonly GlobalAssetId[];
}

/** 行情报价端点；`q=` 后接逗号分隔的代码。 */
export const QUOTE_URL = 'https://qt.gtimg.cn/q=';

/**
 * 成交额趋势端点（新版日线）。
 *
 * **必须用 `newfqkline`，不能用 `fqkline`**：`fqkline` 的日线行只有
 * `[date, open, close, high, low, volume]`，没有成交额（`a-stock-data` §1.2 明说
 * 「本接口没有成交额」）；`newfqkline` 的行多出几列，**下标 8 是成交额，单位万元**。
 * 两个端点都在 `ifzq.gtimg.cn` / `web.ifzq.gtimg.cn` 上，主备回退与日线 K 共用。
 */
export const TURNOVER_PATH = '/appstock/app/newfqkline/get';

/** 出站 UA（腾讯对没有 UA 的请求更容易风控）。 */
export const USER_AGENT = 'dsh-invest-provider-tencent-finance/0.2.0 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 指数快照的轮询下限；交易时段沿用 5s。 */
export const INDEX_QUOTES_MIN_INTERVAL_MS = 5000;

/**
 * 成交额趋势的轮询下限 / 读缓存 TTL（60s）。
 *
 * 载荷是**日频**序列：历史 bar 收盘后不再变，只有「今天」那一根在盘中随成交
 * 累加。60s 既能让卡片在盘中跟到今日累计，又只有指数快照的 1/12 频率；每次读
 * 固定两个上游请求（沪、深各一），一分钟最多 2 次，远低于腾讯的限流。
 */
export const TURNOVER_MIN_INTERVAL_MS = 60_000;

/** 读缓存 TTL；与轮询下限一致，同一分钟内的多张卡只打一次上游。 */
export const TURNOVER_CACHE_TTL_MS = 60_000;

/** 成交额趋势最少取 1 个交易日。 */
export const TURNOVER_LIMIT_MIN = 1;

/** 成交额趋势最多取 100 个交易日；卡片/详情读不完更长的序列。 */
export const TURNOVER_LIMIT_MAX = 100;

/** 缺省交易日数（与首页期望目录里写的 `{ limit: 30 }` 一致）。 */
export const TURNOVER_DEFAULT_LIMIT = 30;

/**
 * 多取几根再截断。
 *
 * 两个指数正常同一天开市，但上游偶尔缺某一根（例如指数当日尚未出 bar）；多取
 * 几根再做交易日交集，仍能凑满用户要的 `limit`，而不是少画一天。
 */
export const TURNOVER_FETCH_SLACK = 5;

/** 4 个 A 股指数。 */
export const INDEX_CODES = [
  { id: 'sse', code: 'sh000001' },
  { id: 'szse', code: 'sz399001' },
  { id: 'chinext', code: 'sz399006' },
  { id: 'star50', code: 'sh000680' },
] as const;

/** 一个指数 id。 */
export type IndexId = typeof INDEX_CODES[number]['id'];

/** 大小盘对比：四个规模指数的同刻涨跌幅。 */
export const SIZE_STYLE_DATASET = 'tencent:size-style';

/** 四档的腾讯代码（与东财 `eastmoney:size-style` 同一套规模口径）。 */
export const SIZE_INDEX_CODES = [
  { id: 'large', ticker: '000300', code: 'sh000300' },
  { id: 'mid', ticker: '000905', code: 'sh000905' },
  { id: 'small', ticker: '000852', code: 'sh000852' },
  { id: 'micro', ticker: '399303', code: 'sz399303' },
] as const;

/** 一个规模档。 */
export type SizeIndexId = typeof SIZE_INDEX_CODES[number]['id'];

/** 一格规模指数。 */
export interface SizeIndexQuote {
  readonly id: SizeIndexId;
  readonly ticker: string;
  readonly price: number;
  /** 百分数：`-1.2` 表示 −1.2%。 */
  readonly changePct: number;
}

/** `tencent:size-style` 的载荷。 */
export interface SizeStylePayload {
  readonly quotes: readonly SizeIndexQuote[];
  readonly unavailable: readonly SizeIndexId[];
}

/**
 * 两市成交额用到的两个指数：上证综指（沪市）+ 深证成指（深市）。
 *
 * 与日线 K 线里「指数」的写法一致：`sh` / `sz` 前缀必须写全，否则裸 6 位会被
 * 当成个股或另一个市场的指数。
 */
export const TURNOVER_CODES = ['sh000001', 'sz399001'] as const;

/** 交易状态。 */
export type MarketStatus = 'preopen' | 'auction' | 'trading' | 'break' | 'closed';

/** 一个指数的最新快照。 */
export interface IndexQuote {
  readonly id: IndexId;
  readonly ticker: string;
  readonly price: number;
  readonly previousClose: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly change: number;
  /** 百分数。 */
  readonly changePct: number;
  /** 当日成交额（元）。 */
  readonly amount: number;
  /** 上游行情时间（`YYYY-MM-DD HH:MM:SS`）。 */
  readonly marketTime: string;
  readonly turnover?: number;
  readonly vr?: number;
}

/** `tencent:index-quotes` 的载荷。 */
export interface IndexQuotesPayload {
  readonly marketStatus: MarketStatus;
  readonly quotes: readonly IndexQuote[];
  readonly unavailable: readonly IndexId[];
}

// ── tencent:quotes（一页标的的批量行情） ─────────────────────────────────

/**
 * 按一页代码批量取报价。
 *
 * 成分股/持仓列表翻页时只订阅**当前页**的代码：一次上游请求、一帧载荷，
 * 不按行各发一次。参数是逗号分隔的带前缀代码（`symbols`），不是数组 ——
 * 缓存键与 URL 都只需要一个短字符串。
 */
export const QUOTES_DATASET = 'tencent:quotes';

/** 批量报价的轮询下限；与指数快照同一档（5s）。 */
export const QUOTES_MIN_INTERVAL_MS = 5000;

/**
 * 一次最多多少只。
 *
 * 100 是 URL 长度（约 1KB）与 params 上限（2KB）都留足余量后的值；一页
 * 100 行刚好一请求。更多的行继续翻页，不是把 URL 拉长。
 */
export const QUOTES_MAX_SYMBOLS = 100;

/** 批量报价里的一只。 */
export interface BatchQuote {
  /** 带市场前缀的代码（`sh600519`）。 */
  readonly symbol: string;
  readonly price: number;
  readonly previousClose: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly change: number;
  /** 百分数。 */
  readonly changePct: number;
  /** 当日成交额（元）。 */
  readonly amount: number;
  /** 上游行情时间（`YYYY-MM-DD HH:MM:SS`）。 */
  readonly marketTime: string;
}

/** `tencent:quotes` 的载荷。 */
export interface QuotesPayload {
  readonly quotes: readonly BatchQuote[];
  /** 这一批里没有有效报价的代码；上游对停牌/老号段会回空行。 */
  readonly unavailable: readonly string[];
}

/** 成交趋势的一个交易日。 */
export interface TurnoverPoint {
  /** 交易日 `YYYY-MM-DD`。 */
  readonly date: string;
  /** 当日两市成交额合计（元）。 */
  readonly amount: number;
}

/**
 * `tencent:turnover` 的载荷：按日期升序的逐日成交额。
 *
 * 载荷只有这一个字段。消费方（首页卡片与 `dsh-invest-market` 的脉搏区）都直接从
 * `points` 读「最新交易日 / 上一交易日」，不要为日频序列再造一组「今日累计 /
 * 同一分钟」的字段 —— 那组字段在日频数据上没有意义，只会把全天总额标成盘中累计。
 */
export interface TurnoverPayload {
  /** 近 N 个交易日的两市成交额，按日期升序。 */
  readonly points: readonly TurnoverPoint[];
}


/** 港股快照：15 个固定标的，供行情页港股板换源。 */
export const HK_SNAPSHOT_DATASET = 'tencent:hk-snapshot';

/** 美股快照：15 个固定标的，供行情页美股板换源。 */
export const US_SNAPSHOT_DATASET = 'tencent:us-snapshot';

/** 快照轮的轮询下限；与新浪的港美快照同一节奏。 */
export const OVERSEAS_SNAPSHOT_MIN_INTERVAL_MS = 10_000;

/** 快照读缓存 TTL；与轮询同一量级。 */
export const OVERSEAS_SNAPSHOT_CACHE_TTL_MS = 10_000;

/** 单份载荷上限；15 行只有几 KB，留出上游加字段的余量。 */
export const OVERSEAS_SNAPSHOT_MAX_BYTES = 64 * 1024;

/** 一个快照标的：应用侧 id + 腾讯代码。 */
export interface OverseasSnapshotAsset {
  /** 与新浪 `sina:hk` / `sina:us` 相同的 id；界面按它写标签。 */
  readonly id: string;
  /** 腾讯 `q=` 里的写法。 */
  readonly symbol: string;
}

/** 港股：三个指数在前，然后是 12 只个股（顺序与新浪一致）。 */
export const TENCENT_HK_ASSETS: readonly OverseasSnapshotAsset[] = [
  { id: 'hsi', symbol: 'hkHSI' },
  { id: 'hscei', symbol: 'hkHSCEI' },
  { id: 'hstech', symbol: 'hkHSTECH' },
  { id: '00700', symbol: 'hk00700' },
  { id: '09988', symbol: 'hk09988' },
  { id: '03690', symbol: 'hk03690' },
  { id: '01810', symbol: 'hk01810' },
  { id: '00939', symbol: 'hk00939' },
  { id: '02318', symbol: 'hk02318' },
  { id: '00388', symbol: 'hk00388' },
  { id: '09999', symbol: 'hk09999' },
  { id: '09618', symbol: 'hk09618' },
  { id: '00981', symbol: 'hk00981' },
  { id: '01024', symbol: 'hk01024' },
  { id: '09868', symbol: 'hk09868' },
];

/** 美股：三个指数在前，然后是 12 只个股（顺序与新浪一致）。 */
export const TENCENT_US_ASSETS: readonly OverseasSnapshotAsset[] = [
  { id: 'dji', symbol: 'usDJI' },
  { id: 'ixic', symbol: 'usIXIC' },
  { id: 'spx', symbol: 'usINX' },
  { id: 'aapl', symbol: 'usAAPL' },
  { id: 'msft', symbol: 'usMSFT' },
  { id: 'nvda', symbol: 'usNVDA' },
  { id: 'tsla', symbol: 'usTSLA' },
  { id: 'amzn', symbol: 'usAMZN' },
  { id: 'googl', symbol: 'usGOOGL' },
  { id: 'meta', symbol: 'usMETA' },
  { id: 'pdd', symbol: 'usPDD' },
  { id: 'baba', symbol: 'usBABA' },
  { id: 'jd', symbol: 'usJD' },
  { id: 'nio', symbol: 'usNIO' },
  { id: 'bidu', symbol: 'usBIDU' },
];

/** 不含 id 的一份港美行情；id 由标的表补。 */
export interface RawOverseasQuote {
  readonly price: number;
  readonly previousClose: number | null;
  readonly open: number | null;
  readonly high: number | null;
  readonly low: number | null;
  readonly change: number;
  /** 百分数：`-1.89` 表示 −1.89%。 */
  readonly changePct: number;
  /** 上游的行情时间，已把 `YYYY/MM/DD` 归一成 `YYYY-MM-DD`。 */
  readonly marketTime?: string;
}

/** 一份港美快照。数值缺失时显式 `null`，与 `sina:hk` / `sina:us` 同形。 */
export interface OverseasSnapshotQuote extends RawOverseasQuote {
  readonly id: string;
}

/** `tencent:hk-snapshot` / `tencent:us-snapshot` 的载荷。 */
export interface OverseasSnapshotPayload {
  readonly quotes: readonly OverseasSnapshotQuote[];
  /** 这次没解析出有效行情的 id；其余行照常返回。 */
  readonly unavailable: readonly string[];
}
