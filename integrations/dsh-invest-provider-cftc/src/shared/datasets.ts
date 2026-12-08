// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `cftc:cot` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 载荷把上游那张宽表折成「一个合约 × 若干分类」：上游每份报表的列名各不相同
 * （`swap__positions_short_all` 的双下划线、`noncomm_postions_spread_all` 的拼写错误
 * 都是上游原文），列名映射留在 host 侧，这里只承诺外部形状。
 *
 * @module dsh-invest-provider-cftc/shared/datasets
 */

/** dataset id。 */
export const COT_DATASET = 'cftc:cot';

/** 支持的三份报表。 */
export const COT_REPORTS = ['legacy', 'disaggregated', 'tff'] as const;

/** 报表种类。 */
export type CotReport = (typeof COT_REPORTS)[number];

/**
 * 报表 id。
 *
 * 只接 futures-only 的三份：`jun7-fc8e` 是 futures + options 合并口径，
 * `4zgm-a668` 是补充报告，两者的「持仓」与期货本身不是同一个东西。
 */
export const COT_RESOURCE: Readonly<Record<CotReport, string>> = {
  legacy: '6dca-aqww',
  disaggregated: '72hh-3qpy',
  tff: 'gpe5-46if',
};

/** Socrata 的公开报表站点。 */
export const COT_BASE = 'https://publicreporting.cftc.gov';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-cftc/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 最少一个合约；更小的 `limit` 夹到这里。 */
export const COT_LIMIT_MIN = 1;

/** 最多 100 个合约：一份报表一周也只有几十个合约能匹配一个市场名。 */
export const COT_LIMIT_MAX = 100;

/** 缺省返回多少个合约。 */
export const COT_LIMIT_DEFAULT = 20;

/** 市场名片段的最大长度。 */
export const COT_MARKET_MAX = 64;

/**
 * 周报，一小时一读足够。
 *
 * 核心会把它抬到 `DATASET_FLOOR_MS` 以上；写出来是为了让 `/datasets` 的投影可读。
 */
export const COT_MIN_INTERVAL_MS = 60 * 60 * 1000;

/** 一个分类的多空（以及可能的价差与周变化）。 */
export interface CotPosition {
  /** 分类：`non-commercial` / `commercial` / `managed-money` 等。 */
  readonly category: string;
  readonly long?: number;
  readonly short?: number;
  readonly spread?: number;
  readonly changeLong?: number;
  readonly changeShort?: number;
}

/** 一个合约在某一周的持仓。 */
export interface CotMarket {
  /** 上游 `market_and_exchange_names` 原文（含交易所后缀）。 */
  readonly market: string;
  /** 上游 `contract_market_name`。 */
  readonly contract?: string;
  /** 上游 `cftc_contract_market_code`。 */
  readonly code?: string;
  /** 总持仓（合约数）。 */
  readonly openInterest?: number;
  readonly categories: readonly CotPosition[];
}

/** 一份报表的一周切片。 */
export interface CotPayload {
  readonly report: CotReport;
  /** 报告日（周二）`YYYY-MM-DD`；上游没有行时不出现。 */
  readonly date?: string;
  readonly markets: readonly CotMarket[];
}
