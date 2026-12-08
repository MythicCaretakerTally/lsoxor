/**
 * dataset 的身份与载荷形状。
 *
 * 与核心的 `DatasetProvider` 契约分开：这里只有 id、字段名与可序列化类型，
 * 没有 `read`。解析与请求在 `host/`。
 *
 * 单位约定（跟着界面走，不跟着上游走）：
 *  · 百分比字段一律是**百分数**（`2.97` 表示 2.97%），上游的 `0.0297` 在 host 半换算；
 *  · 分位点同样折成 0–100；上游的 `cvpos` 是 0–1；
 *  · 金额是元，点位/股价是上游原值。
 *
 * @module dsh-invest-provider-lixinger/shared/dataset
 */

/** 指数 → 跟踪它的场内 ETF。 */
export const TRACKING_FUND_DATASET = 'lixinger:tracking-fund';

/** 指数估值与历史分位（PE/PB/PS/股息率）。 */
export const INDEX_FUNDAMENTAL_DATASET = 'lixinger:index-fundamental';

/** 指数成分名单。 */
export const INDEX_CONSTITUENTS_DATASET = 'lixinger:index-constituents';

/** A 股个股估值与历史分位。 */
export const COMPANY_FUNDAMENTAL_DATASET = 'lixinger:company-fundamental';

/** A 股个股的年报财务指标（多期）。 */
export const COMPANY_FINANCIALS_DATASET = 'lixinger:company-financials';

/** 公募基金/ETF 的基础信息。 */
export const FUND_PROFILE_DATASET = 'lixinger:fund-profile';

/** 指数 K 线（日频，不复权/全收益两种）。 */
export const INDEX_CANDLESTICK_DATASET = 'lixinger:index-candlestick';

/** 公司资料（A 股 / 港股）。 */
export const COMPANY_PROFILE_DATASET = 'lixinger:company-profile';

/** 公司分红历史（A 股 / 港股 / 美股）。 */
export const COMPANY_DIVIDEND_DATASET = 'lixinger:company-dividend';

/** 基金分红历史。 */
export const FUND_DIVIDEND_DATASET = 'lixinger:fund-dividend';

/** 指数基础信息（名称/编制方/类型/调样频率/计算方式）。 */
export const INDEX_PROFILE_DATASET = 'lixinger:index-profile';

/** 公司股本变动。 */
export const COMPANY_EQUITY_CHANGE_DATASET = 'lixinger:company-equity-change';

/** 公司股权质押/解除质押。 */
export const COMPANY_PLEDGE_DATASET = 'lixinger:company-pledge';

/** 公司公告。 */
export const COMPANY_ANNOUNCEMENT_DATASET = 'lixinger:company-announcement';

/** 公募基金/ETF 的净值序列。 */
export const FUND_NET_VALUE_DATASET = 'lixinger:fund-net-value';

// ── tracking-fund ──────────────────────────────────────────────────────────

/** 一只跟踪该指数的 ETF。 */
export interface TrackingFundRow {
  /** 6 位场内代码。 */
  readonly code: string;
  /** 基金全称（上游 `name`）。 */
  readonly name: string;
  /** 基金简称（上游 `shortName`）；缺省时界面用全称。 */
  readonly shortName?: string;
  /** 交易所，由上游 `exchange` 或代码前缀推断。 */
  readonly market?: 'sh' | 'sz';
}

/** `lixinger:tracking-fund` 的载荷。 */
export interface TrackingFundPayload {
  /** 请求里的 6 位指数代码，原样回显（页面按它做缓存键）。 */
  readonly index: string;
  /** 只含 ETF；上游的普通指数基金在这里被过滤掉。 */
  readonly rows: readonly TrackingFundRow[];
}

// ── index-fundamental ──────────────────────────────────────────────────────

/** `lixinger:index-fundamental`：一个指数最近一个交易日的估值与分位。 */
export interface IndexFundamentalPayload {
  readonly market: 'cn' | 'hk' | 'us';
  /** 归一后的指数代码（A 股 6 位 / 港股大写 / 美股可带前导点）。 */
  readonly index: string;
  /** 数据日期 YYYY-MM-DD（北京时间）；上游没有当日数据时缺席。 */
  readonly asOf?: string;
  /** PE-TTM（总市值加权）。 */
  readonly peTtm?: number;
  /** PE-TTM 在近 10 年里的分位（0–100，越低越便宜）。 */
  readonly peTtmPercentile10y?: number;
  /** PE-TTM 在近 5 年里的分位（0–100）。 */
  readonly peTtmPercentile5y?: number;
  readonly pb?: number;
  readonly pbPercentile10y?: number;
  readonly psTtm?: number;
  /** 股息率（百分数）。 */
  readonly dividendYieldPercent?: number;
  readonly dividendYieldPercentile10y?: number;
  /** 总市值（元）。 */
  readonly marketCap?: number;
  /** 收盘点位。 */
  readonly close?: number;
  /** 当日涨跌幅（百分数）。 */
  readonly changePercent?: number;
}

// ── index-constituents ─────────────────────────────────────────────────────

/** 成分股的一行；上游只给代码与名称，没有权重。 */
export interface ConstituentRow {
  /** 6 位证券代码。 */
  readonly code: string;
  readonly name: string;
}

/** `lixinger:index-constituents` 的载荷。 */
export interface IndexConstituentsPayload {
  readonly market: 'cn' | 'hk' | 'us';
  readonly index: string;
  /** 上游 `date: latest` 的返回没有日期字段，所以没有 `asOf`。 */
  readonly rows: readonly ConstituentRow[];
}

// ── company-fundamental ────────────────────────────────────────────────────

/** `lixinger:company-fundamental`：一只个股最近一个交易日的估值与分位。 */
export interface CompanyFundamentalPayload {
  /** 市场（`cn` / `hk` / `us`）。 */
  readonly market: 'cn' | 'hk' | 'us';
  /** 归一后的代码：A 股 6 位、港股 5 位、美股大写。 */
  readonly ticker: string;
  readonly name?: string;
  /** 上游的财报类型（`non_financial` / `bank` / `security` / `insurance` / …），诊断用。 */
  readonly fsTableType?: string;
  readonly asOf?: string;
  readonly peTtm?: number;
  readonly peTtmPercentile10y?: number;
  readonly pb?: number;
  readonly pbPercentile10y?: number;
  readonly psTtm?: number;
  readonly dividendYieldPercent?: number;
  readonly dividendYieldPercentile10y?: number;
  /** 总市值（元）。 */
  readonly marketCap?: number;
  /** 股价（元）。 */
  readonly price?: number;
}

// ── company-financials ─────────────────────────────────────────────────────

/** 一个报告期的财务指标；金额是元，比率是百分数。 */
export interface FinancialPeriodRow {
  /** 报告期 `YYYY-MM-DD`（如 `2025-12-31`）。 */
  readonly period: string;
  /** 上游的报告类型（`annual_report` 等）。 */
  readonly reportType?: string;
  /** 营业总收入。 */
  readonly revenue?: number;
  /** 归属于母公司普通股股东的净利润。 */
  readonly netProfit?: number;
  /** 扣非归母净利润。 */
  readonly netProfitDeducted?: number;
  /** 毛利率（百分数；银行/证券/保险没有这一项）。 */
  readonly grossMarginPercent?: number;
  /** 加权 ROE（百分数）。 */
  readonly roePercent?: number;
  /** 资产负债率（百分数）。 */
  readonly debtRatioPercent?: number;
  /** 基本每股收益（元）。 */
  readonly eps?: number;
  /** 经营活动产生的现金流量净额。 */
  readonly operatingCashFlow?: number;
}

/** `lixinger:company-financials` 的载荷（按报告期从新到旧）。 */
export interface CompanyFinancialsPayload {
  readonly market: 'cn' | 'hk' | 'us';
  readonly ticker: string;
  readonly name?: string;
  readonly fsTableType?: string;
  readonly rows: readonly FinancialPeriodRow[];
}

// ── fund-profile / fund-net-value ──────────────────────────────────────────

/** `lixinger:fund-profile` 的载荷。 */
export interface FundProfilePayload {
  readonly ticker: string;
  readonly name?: string;
  readonly shortName?: string;
  /** 上游 `fundSecondLevel`：`company` / `hybrid` / `bond` / `QDII` / `reit` / `fof` / `commodity`。 */
  readonly fundType?: string;
  /** `sh` / `sz` 是场内，`jj` 是场外。 */
  readonly exchange?: string;
  /** 合同生效日 `YYYY-MM-DD`。 */
  readonly inceptionDate?: string;
  /** 退市日 `YYYY-MM-DD`。 */
  readonly delistedDate?: string;
}

/** 一个交易日的净值。 */
export interface FundNetValuePoint {
  readonly date: string;
  readonly netValue: number;
}

/** `lixinger:fund-net-value` 的载荷（按日期从新到旧）。 */
export interface FundNetValuePayload {
  readonly ticker: string;
  readonly rows: readonly FundNetValuePoint[];
}

// ── index-candlestick ──────────────────────────────────────────────────────

/** 一根日 K；`change` 上游口径不稳（百分数还是小数要看接口），所以不带。 */
export interface CandlestickRow {
  readonly date: string;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  /** 成交量（股/份，上游原值）。 */
  readonly volume?: number;
  /** 成交金额（元，上游原值）。 */
  readonly amount?: number;
}

/** `lixinger:index-candlestick` 的载荷（按日期从新到旧）。 */
export interface IndexCandlestickPayload {
  readonly market: 'cn' | 'hk' | 'us';
  readonly index: string;
  /** `normal` 不复权 / `total_return` 全收益。 */
  readonly type: 'normal' | 'total_return';
  readonly rows: readonly CandlestickRow[];
}

// ── company-profile ────────────────────────────────────────────────────────

/**
 * `lixinger:company-profile`：公司资料。
 *
 * A 股与港股给的是**不同字段子集**（A 股有省市与实控人，港股有上市日、主席、
 * 注册地、摘要），所以这里全是可选字段；没有的就不出现。
 */
export interface CompanyProfilePayload {
  readonly market: 'cn' | 'hk';
  readonly ticker: string;
  readonly companyName?: string;
  readonly city?: string;
  readonly province?: string;
  readonly actualControllerName?: string;
  readonly listingDate?: string;
  readonly fiscalYearEnd?: string;
  readonly chairman?: string;
  readonly listingCategory?: string;
  readonly registeredAddress?: string;
  readonly officeAddress?: string;
  readonly summary?: string;
}

// ── company-dividend / fund-dividend ───────────────────────────────────────

/** 一次分红。不同市场给不同字段：A 股送转齐全，港股只有一条文字说明与每股股息。 */
export interface DividendRow {
  /** 公告/方案日期。 */
  readonly date: string;
  readonly fsEndDate?: string;
  readonly registerDate?: string;
  readonly exDate?: string;
  readonly paymentDate?: string;
  readonly currency?: string;
  /** 每股股息（元/港元/美元；港股有些条是 0，看 `content`）。 */
  readonly dividendPerShare?: number;
  /** 分红总额。 */
  readonly dividendAmount?: number;
  readonly bonusSharesFromProfit?: number;
  readonly bonusSharesFromCapitalReserve?: number;
  /** 港股/部分 A 股的原始说明（如「末期息HKD 5.30」）。 */
  readonly content?: string;
}

/** `lixinger:company-dividend` 的载荷（按日期从新到旧）。 */
export interface CompanyDividendPayload {
  readonly market: 'cn' | 'hk' | 'us';
  readonly ticker: string;
  readonly rows: readonly DividendRow[];
}

/** `lixinger:fund-dividend` 的载荷（按日期从新到旧）。 */
export interface FundDividendPayload {
  readonly ticker: string;
  readonly rows: readonly DividendRow[];
}

// ── index-profile ──────────────────────────────────────────────────────────

/** `lixinger:index-profile` 的载荷。 */
export interface IndexProfilePayload {
  readonly market: 'cn' | 'hk' | 'us';
  readonly index: string;
  readonly name?: string;
  /** 编制方：`csi` / `cni` / `lxri` / `hsi` / `usi`。 */
  readonly source?: string;
  /** 类型：`size` / `composite` / `sector` / `style` / `thematic` / `strategy`。 */
  readonly series?: string;
  readonly launchDate?: string;
  readonly rebalancingFrequency?: string;
  readonly calculationMethod?: string;
  readonly fsTableType?: string;
  readonly currency?: string;
}

// ── company-equity-change ──────────────────────────────────────────────────

/** 一期股本变动；三个市场给的字段不同（A 股有流通/限售拆分，港股有 H 股）。 */
export interface EquityChangeRow {
  readonly date: string;
  readonly declarationDate?: string;
  readonly changeReason?: string;
  /** 总股本。 */
  readonly totalShares?: number;
  /** A 股流通股本。 */
  readonly floatSharesA?: number;
  /** A 股限售股本。 */
  readonly restrictedSharesA?: number;
  /** 港股 H 股股本。 */
  readonly hShares?: number;
}

/** `lixinger:company-equity-change` 的载荷（按日期从新到旧）。 */
export interface CompanyEquityChangePayload {
  readonly market: 'cn' | 'hk' | 'us';
  readonly ticker: string;
  readonly rows: readonly EquityChangeRow[];
}

// ── company-pledge ─────────────────────────────────────────────────────────

/** 一笔质押/解押。 */
export interface PledgeRow {
  readonly date: string;
  readonly pledgor?: string;
  readonly pledgee?: string;
  /** 上游原文说明（「将质押给…的 4000 万股解除质押」）。 */
  readonly matters?: string;
  /** 本次质押占总股本（百分数）。 */
  readonly percentOfTotalEquity?: number;
  readonly startDate?: string;
  readonly endDate?: string;
  readonly dischargeDate?: string;
  /** 解除质押数量（股）。 */
  readonly dischargeAmount?: number;
  /** 累计质押占总股本（百分数）。 */
  readonly accumulatedPercentOfTotalEquity?: number;
}

/** `lixinger:company-pledge` 的载荷（按日期从新到旧）。 */
export interface CompanyPledgePayload {
  readonly market: 'cn' | 'hk' | 'us';
  readonly ticker: string;
  readonly rows: readonly PledgeRow[];
}

// ── company-announcement ───────────────────────────────────────────────────

/** 一条公告。 */
export interface AnnouncementRow {
  readonly date: string;
  readonly title: string;
  /** PDF 等原文链接。 */
  readonly url?: string;
  /** `pdf` / `html` 等。 */
  readonly kind?: string;
  /** 上游的分类标签（`fs` / `fs_full` / `other` …）。 */
  readonly types?: readonly string[];
}

/** `lixinger:company-announcement` 的载荷（按日期从新到旧）。 */
export interface CompanyAnnouncementPayload {
  readonly market: 'cn' | 'hk' | 'us';
  readonly ticker: string;
  readonly rows: readonly AnnouncementRow[];
}
