/**
 * 本页消费的 dataset 载荷形状（provider 与界面之间的稳定契约）。
 *
 * 这里**复制**了 provider 的载荷类型，而不是去 import 别人的源码：子插件之间不
 * 横向依赖，页面只认「dataset id + JSON 形状」。形状的来源：
 *  · `integrations/dsh-invest-provider-sina/src/shared/datasets.ts`（`sina:global`）
 *  · `integrations/dsh-invest-provider-tencent-finance/src/shared/datasets.ts`
 *    （`tencent:index-quotes` / `tencent:turnover`）
 *  · `integrations/dsh-invest-provider-eastmoney/src/shared/datasets.ts`
 *    （`eastmoney:breadth` / `movers` / `hotspots` / `trends` / `headlines` / `flash`）
 *
 * provider 改字段时这里会先红（页面渲染不出），这正是要的：不要静默画半张表。
 *
 * @module dsh-invest-market/client/market-data
 */

/*
 * 场景契约的载荷类型住在 `shared/scenes.ts`；这里保留转发，行情页的组件与测试
 * 仍可以从 `client/market-data` 取，不需要一次性改所有 import。
 */
export type {
  GlobalAssetId,
  GlobalPayload,
  GlobalQuote,
  IndexId,
  IndexQuote,
  IndexQuotesPayload,
  MarketBreadth,
  MarketStatus,
  TopCoinRow,
  TopCoinsPayload,
} from '../shared/scenes.ts';

// ── sina:global ────────────────────────────────────────────────────────────
// GlobalAssetId / GlobalQuote / GlobalPayload 在 `shared/scenes.ts`，这里只做转发。

// ── tencent:index-quotes ───────────────────────────────────────────────────
//
// IndexId / MarketStatus / IndexQuote / IndexQuotesPayload 已搬到
// `shared/scenes.ts`（应用场景契约的公开面），这里只做转发，旧 import 不受影响。

// ── tencent:turnover ───────────────────────────────────────────────────────
// TurnoverDay / TurnoverPayload 在 `shared/live-scenes.ts`，这里只做转发。

export type { MarketTurnoverDay as TurnoverDay, MarketTurnoverPayload as TurnoverPayload } from '../shared/live-scenes.ts';

// ── eastmoney:breadth ──────────────────────────────────────────────────────
// MarketBreadth 在 `shared/scenes.ts`。

// ── eastmoney:a-share-movers / capital-flow ────────────────────────────────────────

export type {
  MoverRow,
  MoverSection,
  MoversPayload,
} from '../shared/movers-scene.ts';

// ── eastmoney:hotspots ─────────────────────────────────────────────────────
// 行/载荷在 `shared/live-scenes.ts`，这里只做转发。

export type {
  MarketHotspotGroup as HotspotGroup,
  MarketHotspotRow as HotspotRow,
  MarketHotspotsPayload as HotspotsPayload,
} from '../shared/live-scenes.ts';

// ── 海外快照（sina:hk / sina:us / sina:futures / sina:metals） ────────────

/**
 * 一段海外行情。
 *
 * 载荷**不带名称**：新浪的行情端点是 GBK，名字解码必然乱码；界面按 id 自己写
 * 标签（与 `sina:global` 同一约定）。
 */
export interface OverseasQuote {
  readonly id: string;
  readonly price: number;
  readonly previousClose: number | null;
  readonly open: number | null;
  readonly high: number | null;
  readonly low: number | null;
  readonly change: number;
  /** 百分数：`-1.89` 表示 −1.89%。 */
  readonly changePct: number;
  readonly marketTime?: string;
}

/** `sina:hk` / `sina:us` / `sina:futures` / `sina:metals` 的载荷。 */
export interface OverseasPayload {
  readonly quotes: readonly OverseasQuote[];
  readonly unavailable: readonly string[];
}

// ── sina:convertibles ────────────────────────────────────────────────────

/** 可转债的一行（新浪 JSON 列表，中文名可用）。 */
export interface ConvertibleRow {
  readonly code: string;
  readonly name: string;
  readonly price: number;
  readonly change: number;
  readonly changePct: number;
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
  /** 成交额（元）。 */
  readonly amount?: number;
  readonly volume?: number;
  readonly marketTime?: string;
}

/** `sina:convertibles` 的载荷。 */
export interface ConvertiblesPayload {
  readonly rows: readonly ConvertibleRow[];
}

// ── eastmoney:etf-quotes ─────────────────────────────────────────────────

/** 场内 ETF 的一行。 */
export interface EtfQuoteRow {
  readonly code: string;
  readonly name: string;
  readonly price: number;
  /** 涨跌额；上游缺省时省略。 */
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

/** `eastmoney:etf-quotes` 的载荷。 */
export interface EtfQuotesPayload {
  readonly rows: readonly EtfQuoteRow[];
}

// ── coingecko:top-coins ──────────────────────────────────────────────────
// TopCoinRow / TopCoinsPayload 在 `shared/scenes.ts`。

// ── coingecko:global-stats ───────────────────────────────────────────────

/** 全球加密市场总览。 */
export interface GlobalStatsPayload {
  readonly totalMarketCapUsd: number;
  readonly totalVolumeUsd: number;
  readonly btcDominancePct: number;
  readonly marketCapChangePct24h: number;
  readonly activeCoins: number;
}

// ── market:index-valuation ────────────────────────────────────────────────

/**
 * 指数估值与历史分位：理杏仁/TuShare 的富字段 + 中证官方文件专有字段。
 *
 * 分位点与股息率都是**百分数**（`67.34` 表示 67.34%），由 host 半从上游的 0–1
 * 比率换算过；界面不再乘 100。官方文件只给当前值，`peTotal`/`peCalculation`/
 * `dividendYield*` 缺就是没有，不补 0。
 */
export interface IndexFundamentalPayload {
  readonly market: 'cn' | 'hk' | 'us';
  readonly index: string;
  readonly asOf?: string;
  readonly peTtm?: number;
  readonly peTtmPercentile10y?: number;
  readonly pb?: number;
  readonly pbPercentile10y?: number;
  readonly psTtm?: number;
  readonly dividendYieldPercent?: number;
  readonly dividendYieldPercentile10y?: number;
  readonly marketCap?: number;
  readonly close?: number;
  readonly changePercent?: number;
  /** 中证官方文件：市盈率1。 */
  readonly peTotal?: number;
  /** 中证官方文件：市盈率2（官方计算口径）。 */
  readonly peCalculation?: number;
  /** 中证官方文件：股息率1（百分数）。 */
  readonly dividendYieldTotalPercent?: number;
  /** 中证官方文件：股息率2（官方计算口径，百分数）。 */
  readonly dividendYieldCalculationPercent?: number;
}

// ── lixinger:fund-profile / fund-net-value ───────────────────────────────

/** 公募基金/ETF 的基础资料（理杏仁；需要 Token）。 */
export interface FundProfilePayload {
  readonly ticker: string;
  readonly name?: string;
  readonly shortName?: string;
  readonly fundType?: string;
  readonly exchange?: string;
  readonly inceptionDate?: string;
  readonly delistedDate?: string;
}

/** 一个交易日的净值。 */
export interface FundNetValuePoint {
  readonly date: string;
  readonly netValue: number;
}

/** `lixinger:fund-net-value` 的载荷。 */
export interface FundNetValuePayload {
  readonly ticker: string;
  readonly rows: readonly FundNetValuePoint[];
}

// ── eastmoney:hk-movers / us-movers ──────────────────────────────────────

/** 海外个股榜单的一行。 */
export interface OverseasMoverRow {
  readonly code: string;
  readonly name: string;
  readonly price: number;
  readonly changePct: number;
  readonly market?: number;
}

/** `eastmoney:hk-movers` / `eastmoney:us-movers` 的载荷。 */
export interface OverseasMoversPayload {
  readonly gainers: readonly OverseasMoverRow[];
  readonly losers: readonly OverseasMoverRow[];
  readonly unavailable: readonly ('gainers' | 'losers')[];
}

// ── eastmoney:hot-sectors ─────────────────────────────────────────────────
// 行/载荷在 `shared/live-scenes.ts`，这里只做转发。

export type {
  MarketHotSectorRow as HotSectorRow,
  MarketHotSectorsPayload as HotSectorsPayload,
} from '../shared/live-scenes.ts';

// ── eastmoney:capital-flow ────────────────────────────────────────────────
// 行/载荷在 `shared/live-scenes.ts`，这里只做转发。

export type {
  MarketCapitalFlowRow as CapitalFlowRow,
  MarketCapitalFlowPayload as CapitalFlowPayload,
} from '../shared/live-scenes.ts';

// ── eastmoney:limit-up ────────────────────────────────────────────────────

/**
 * 涨停池的一行 / 载荷：直接用场景契约
 * （`market:a-share-limit-up` 由东财与同花顺共同供数，形状归应用）。
 */
export type { LimitUpRow, LimitUpPayload } from '../shared/limit-up-scene.ts';

// ── eastmoney:limit-pools ────────────────────────────────────────────────

/**
 * 涨停四池的汇总面：只取界面会读的计数与情绪，不把四个池子的全部行搬进页面。
 *
 * `ladder` 的键是连板数（`'1'` 是首板），值是家数；`maxStreak` 与 `promotionPct`
 * 由 provider 在**全部行**上算，不受本次返回行数截断影响。
 */
export interface LimitPoolsPayload {
  readonly date: string;
  readonly limitUp: { readonly count: number };
  readonly broken: { readonly count: number };
  readonly limitDown: { readonly count: number };
  readonly yesterday: { readonly count: number; readonly promoted: number };
  readonly sentiment: {
    readonly breakRatePct?: number;
    readonly maxStreak: number;
    readonly ladder: Readonly<Record<string, number>>;
    readonly promotionPct?: number;
  };
}

// ── eastmoney:board-flow ─────────────────────────────────────────────────

/** 一个板块的主力资金流。 */
export interface BoardFlowRow {
  readonly code: string;
  readonly name: string;
  readonly changePct?: number;
  readonly mainNet?: number;
  readonly mainPct?: number;
  readonly leader?: string;
}

/** `eastmoney:board-flow` 的载荷。 */
export interface BoardFlowPayload {
  readonly boardType: 'industry' | 'concept' | 'region';
  readonly period: 'today' | '5d' | '10d';
  readonly rows: readonly BoardFlowRow[];
}

// ── eastmoney:trends ───────────────────────────────────────────────────────

export interface IndexTrendPoint {
  readonly time: string;
  readonly price: number;
  readonly averagePrice: number;
}

export interface IndexTrend {
  readonly id: string;
  readonly previousClose: number;
  readonly points: readonly IndexTrendPoint[];
}

export interface TrendsPayload {
  readonly series: readonly IndexTrend[];
  readonly unavailable: readonly string[];
}

// ── eastmoney:headlines / flash ────────────────────────────────────────────
// 条目/载荷在 `shared/live-scenes.ts`，这里只做转发。

export type {
  MarketNewsItem as NewsItem,
  MarketNewsPayload as NewsPayload,
} from '../shared/live-scenes.ts';

// ── eastmoney:index-constituents ───────────────────────────────────────────

/** 一只指数成分股。 */
export interface IndexConstituent {
  /** 6 位证券代码。 */
  readonly code: string;
  readonly name: string;
  /** 1 = 沪，0 = 深/北；官方来源可能只给交易所名。 */
  readonly market?: number;
  /** 交易所原文（官方来源）。 */
  readonly exchange?: string;
  /** 权重百分数（0.498 = 0.498%）。 */
  readonly weightPercent?: number;
  /** 纳入日期。 */
  readonly includedAt?: string;
}

/** `market:a-share-lhb` 的一行。 */
export interface LhbRow {
  readonly ticker: string;
  readonly name: string;
  readonly reason?: string;
  /** 净买入（元，净卖出为负）。 */
  readonly netBuy?: number;
  readonly buy?: number;
  readonly sell?: number;
  /** 成交额（元）；上交所口径没有净买额时用它。 */
  readonly amount?: number;
  readonly changePct?: number;
}

/** `market:a-share-lhb` 的载荷。 */
export interface LhbPayload {
  readonly date?: string;
  readonly rows: readonly LhbRow[];
}

/** `eastmoney:board-members` 的载荷。 */
export interface BoardMembersPayload {
  readonly board: string;
  readonly rows: readonly IndexConstituent[];
}

/** `eastmoney:index-constituents` 的载荷。 */
export interface IndexConstituentsPayload {
  readonly index: string;
  readonly asOf?: string;
  readonly source?: string;
  readonly rows: readonly IndexConstituent[];
}

// ── tencent:quotes（一页成分股的批量行情） ────────────────────────────────

/** 一条带市场前缀的批量行情（`tencent:quotes`）。 */
export interface BatchQuote {
  /** `sh600519` / `sz000001` / `bj430047`。 */
  readonly symbol: string;
  readonly price: number;
  readonly previousClose: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly change: number;
  /** 百分数：`1.2` 表示 +1.2%。 */
  readonly changePct: number;
  /** 当日成交额（元）。 */
  readonly amount: number;
  /** 上游行情时间（`YYYY-MM-DD HH:MM:SS`）。 */
  readonly marketTime: string;
}

/** `tencent:quotes` 的载荷。 */
export interface BatchQuotesPayload {
  readonly quotes: readonly BatchQuote[];
  /** 这一批里腾讯没给出有效报价的代码。 */
  readonly unavailable: readonly string[];
}


/** `eastmoney:stock-sectors` 的载荷。 */
export interface StockSectorRow {
  readonly code: string;
  readonly name: string;
  readonly price?: number;
  readonly changePct?: number;
}

export interface StockSectorsPayload {
  readonly venue: string;
  readonly ticker: string;
  readonly sectors: readonly StockSectorRow[];
}


export interface FundFlowPoint {
  readonly date: string;
  readonly mainNet: number;
  readonly mainPct: number;
  readonly smallNet?: number;
  readonly mediumNet?: number;
  readonly largeNet?: number;
  readonly superLargeNet?: number;
}

export interface FundFlowPayload {
  readonly venue: string;
  readonly ticker: string;
  readonly summary?: FundFlowPoint;
  readonly points: readonly FundFlowPoint[];
}


export interface ResearchItem {
  readonly id: string;
  readonly title: string;
  readonly org: string;
  readonly publishedAt: string;
  readonly rating?: string;
  readonly url?: string;
}

export interface StockResearchPayload {
  readonly venue: string;
  readonly ticker: string;
  readonly hits: number;
  readonly items: readonly ResearchItem[];
}


export interface OwnershipSection<T> {
  readonly status: 'ready' | 'empty' | 'error';
  readonly rows: readonly T[];
  readonly message?: string;
}

export interface StockOwnershipPayload {
  readonly venue: string;
  readonly ticker: string;
  readonly sections: {
    readonly dragonTiger: OwnershipSection<{
      date: string; reason: string; netBuy: number; turnover?: number;
    }>;
    readonly margin: OwnershipSection<{
      date: string; financingBalance?: number; securitiesBalance?: number; totalBalance?: number;
    }>;
    readonly holders: OwnershipSection<{
      date: string; holderNum: number; changeRatio?: number; avgShares?: number;
    }>;
    readonly dividends: OwnershipSection<{
      date: string; bonusRmb?: number; transferRatio?: number; bonusRatio?: number; plan?: string;
    }>;
    readonly blockTrades: OwnershipSection<{
      date: string; price?: number; premiumPct?: number; volume?: number; amount?: number; buyer?: string; seller?: string;
    }>;
  };
}


export type {
  EtfHoldingsPayload,
  ShareholderCountPayload,
  ShareholderCountRow,
} from '../shared/instrument-scenes.ts';



/** `lixinger:company-fundamental` 的载荷（同样是百分数口径）。 */
export interface LixingerCompanyFundamentalPayload {
  readonly ticker: string;
  readonly name?: string;
  readonly fsTableType?: string;
  readonly asOf?: string;
  readonly peTtm?: number;
  readonly peTtmPercentile10y?: number;
  readonly pb?: number;
  readonly pbPercentile10y?: number;
  readonly psTtm?: number;
  readonly dividendYieldPercent?: number;
  readonly dividendYieldPercentile10y?: number;
  readonly marketCap?: number;
  readonly price?: number;
}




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
  readonly ivPct?: number;
}

export interface OptionChainPayload {
  readonly underlying: string;
  readonly month: string;
  /** 本次返回了哪些月份（升序）；单月读时只有一个。 */
  readonly months: readonly string[];
  readonly rows: readonly OptionContract[];
}


export interface RelatedEtfRow {
  readonly code: string;
  readonly name: string;
  readonly shortName?: string;
  readonly market?: string;
}

export interface RelatedEtfsPayload {
  readonly index: string;
  readonly rows: readonly RelatedEtfRow[];
}

/** `lixinger:company-financials` 的一个报告期。 */
export interface FinancialPeriodRow {
  readonly period: string;
  readonly reportType?: string;
  readonly revenue?: number;
  readonly netProfit?: number;
  readonly netProfitDeducted?: number;
  readonly grossMarginPercent?: number;
  readonly roePercent?: number;
  readonly debtRatioPercent?: number;
  readonly eps?: number;
  readonly operatingCashFlow?: number;
}

/** `lixinger:company-financials` 的载荷（按报告期从新到旧）。 */
export interface CompanyFinancialsPayload {
  readonly ticker: string;
  readonly name?: string;
  readonly fsTableType?: string;
  readonly rows: readonly FinancialPeriodRow[];
}

/** `lixinger:company-dividend` 的一行（只保留界面用到的字段）。 */
export interface LixingerDividendRow {
  readonly date: string;
  readonly exDate?: string;
  readonly dividendPerShare?: number;
  readonly dividendAmount?: number;
  readonly content?: string;
}

/** `lixinger:company-dividend` 的载荷。 */
export interface LixingerDividendPayload {
  readonly market: 'cn' | 'hk' | 'us';
  readonly ticker: string;
  readonly rows: readonly LixingerDividendRow[];
}

/** `lixinger:company-equity-change` 的一行（只保留界面用到的字段）。 */
export interface LixingerEquityRow {
  readonly date: string;
  readonly changeReason?: string;
  readonly totalShares?: number;
  readonly floatSharesA?: number;
  readonly restrictedSharesA?: number;
}

/** `lixinger:company-equity-change` 的载荷。 */
export interface LixingerEquityPayload {
  readonly market: 'cn' | 'hk' | 'us';
  readonly ticker: string;
  readonly rows: readonly LixingerEquityRow[];
}


// ── 行情页新增的分类面场景（涨跌分布 / 大小盘 / 昨日涨停表现 / 跨资产） ──────

export type {
  DistributionBucket,
  DistributionBucketId,
  DistributionPayload,
} from '../shared/distribution-scene.ts';
export type {
  SizeIndexId,
  SizeIndexQuote,
  SizeStylePayload,
} from '../shared/size-scene.ts';
export type { LimitUpReviewPayload } from '../shared/limit-up-review-scene.ts';
export type { CrossAssetId, CrossAssetQuote } from '../shared/cross-asset-scenes.ts';
