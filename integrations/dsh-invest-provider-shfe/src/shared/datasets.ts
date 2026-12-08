// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `shfe:*` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 三个 dataset 都是**横截面**：某交易日上期所的全表（期货 / 期权 / 会员持仓排名）。
 *
 * 上期所的数据文件里**混着上期能源（INE）的品种**（`sc` / `lu` / `nr` / `bc` / `ec`）。
 * 不剔除就会与 `provider-ine` 重复计数 —— 剔除的方向由 {@link INE_PRODUCTS} 决定，
 * 两家各用一半。
 *
 * @module dsh-invest-provider-shfe/shared/datasets
 */

/** 期货日行情。 */
export const FUTURES_DAILY_DATASET = 'shfe:futures-daily';

/** 期权日行情。 */
export const OPTION_DAILY_DATASET = 'shfe:option-daily';

/** 会员成交量 / 持买单 / 持卖单前 20 名。 */
export const POSITION_RANK_DATASET = 'shfe:position-rank';

/** 上游主机。 */
export const SHFE_BASE = 'https://www.shfe.com.cn';

/** 出站 UA。上期所对没有 UA 的请求偶发空回复。 */
export const USER_AGENT = 'dsh-invest-provider-shfe/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 日频数据一天只更新一次。 */
export const MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 往前找多少个自然日（春节连休 9 天 + 两个周末 = 13 天，留一天余量）。 */
export const LOOKBACK_DAYS = 14;

/** 行数下限 / 上限 / 缺省。 */
export const LIMIT_MIN = 1;
export const LIMIT_MAX = 4000;
export const LIMIT_DEFAULT = 1000;

/**
 * 上期能源的 5 个品种。
 *
 * 上期所的期货 / 期权 / 排名三个文件里都混着它们的行；`provider-shfe` 按这张表剔除，
 * `provider-ine` 按这张表保留。上新品种时两个包都要改 —— 这是「混文件」的代价，
 * 换来的是不必跨域读对方文件（少一条失败路径）。
 */
export const INE_PRODUCTS = ['bc', 'ec', 'lu', 'nr', 'sc'] as const;

/** 方向：看涨 / 看跌。 */
export type OptionRight = 'call' | 'put';

/** 排名口径：成交量 / 持买单 / 持卖单。 */
export type RankKind = 'volume' | 'long' | 'short';

/** 排名粒度：品种合计（`cuall`）或单个合约（`cu2612`）。 */
export type RankLevel = 'product' | 'contract';

/** 一条期货合约的日行情。 */
export interface FuturesQuote {
  /** 合约代码（`cu2612`）。 */
  readonly symbol: string;
  /** 品种（`cu`）。 */
  readonly product: string;
  /** 交割年月，上游原文（`2612`）。 */
  readonly deliveryMonth: string;
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
  readonly close?: number;
  readonly settle?: number;
  readonly prevSettle?: number;
  readonly volume?: number;
  readonly openInterest?: number;
  readonly openInterestChange?: number;
  /** 成交额（**元**，上游是万元）。 */
  readonly turnover?: number;
}

/** 一条期权合约的日行情。 */
export interface OptionQuote {
  readonly symbol: string;
  readonly product: string;
  readonly underlying: string;
  readonly right: OptionRight;
  readonly strike: number;
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
  readonly close?: number;
  readonly settle?: number;
  readonly prevSettle?: number;
  readonly volume?: number;
  readonly openInterest?: number;
  readonly openInterestChange?: number;
  readonly turnover?: number;
  /** 上游 `DELTA`。上期所不给隐含波动率。 */
  readonly delta?: number;
}

/** 期货日行情载荷。 */
export interface FuturesDailyPayload {
  readonly date: string;
  readonly total: number;
  readonly rows: readonly FuturesQuote[];
}

/** 期权日行情载荷。 */
export interface OptionDailyPayload {
  readonly date: string;
  readonly total: number;
  readonly rows: readonly OptionQuote[];
}

/** 排名的一行。 */
export interface RankEntry {
  /** 合约（`cu2612`）或品种合计（`cu`）。 */
  readonly symbol: string;
  readonly product: string;
  readonly level: RankLevel;
  readonly kind: RankKind;
  readonly rank: number;
  readonly member: string;
  readonly value: number;
  readonly change?: number;
}

/** 持仓排名载荷。 */
export interface PositionRankPayload {
  readonly date: string;
  readonly total: number;
  readonly rows: readonly RankEntry[];
}
