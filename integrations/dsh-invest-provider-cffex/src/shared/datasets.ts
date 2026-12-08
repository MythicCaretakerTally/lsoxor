// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `cffex:*` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 三个 dataset 都是**横截面**：某交易日的中金所全表（期货 / 期权 / 会员持仓排名）。
 * 它们没有标的与周期轴，塞进 venue 会把「一张表」写成「一条序列」，所以只走
 * `ctx.invest.provideDatasets`。
 *
 * 上游只有按日的静态文件（官网「数据」栏目直链），没有 API；判据见
 * `docs/superpowers/specs/2026-11-28-cn-macro-futures-misc-source-survey.md` §12。
 *
 * @module dsh-invest-provider-cffex/shared/datasets
 */

/** 期货日行情。 */
export const FUTURES_DAILY_DATASET = 'cffex:futures-daily';

/** 期权日行情（与期货同一个 CSV，按合约代码拆分）。 */
export const OPTION_DAILY_DATASET = 'cffex:option-daily';

/** 会员成交量 / 持买单 / 持卖单前 20 名。 */
export const POSITION_RANK_DATASET = 'cffex:position-rank';

/** 上游主机。**是 http**：https 在这个站点上握手不稳，日行情文件也只挂在 http 上。 */
export const CFFEX_BASE = 'http://www.cffex.com.cn';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-cffex/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 日频数据一天只更新一次；6 小时足够，也避免一天里反复拉 63 KB / 2.9 MB 的文件。 */
export const MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * 往前找多少个自然日。
 *
 * 春节 / 国庆连休 9 天，加两个周末正好卡在 13 天；14 天留一天余量。
 */
export const LOOKBACK_DAYS = 14;

/** 行数下限 / 上限 / 缺省。上限按 512 KiB 载荷预算留足余量（一行约 200 B）。 */
export const LIMIT_MIN = 1;
export const LIMIT_MAX = 4000;
export const LIMIT_DEFAULT = 1000;

/**
 * 中金所的 11 个品种。
 *
 * 排名文件按品种分（`{product}_1.csv`）；期货 / 期权在同一个 CSV 里，靠合约代码分辨。
 * 品种上市日不写死：没上市的那天文件就是 302，跳过即可。
 */
export const CFFEX_PRODUCTS = ['IF', 'IH', 'IC', 'IM', 'T', 'TF', 'TS', 'TL', 'IO', 'MO', 'HO'] as const;

/** 品种代码。 */
export type CffexProduct = (typeof CFFEX_PRODUCTS)[number];

/** 方向：看涨 / 看跌。 */
export type OptionRight = 'call' | 'put';

/** 排名口径：成交量 / 持买单 / 持卖单。上游三组列各排各的。 */
export type RankKind = 'volume' | 'long' | 'short';

/** 一条期货合约的日行情。 */
export interface FuturesQuote {
  /** 上游合约代码（`IF2612`）。 */
  readonly symbol: string;
  /** 品种（`IF`）。 */
  readonly product: string;
  /** 交割年月，上游原文（`2612`）。 */
  readonly deliveryMonth: string;
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
  readonly close?: number;
  /** 今结算。 */
  readonly settle?: number;
  /** 前结算。 */
  readonly prevSettle?: number;
  /** 成交量（手）。 */
  readonly volume?: number;
  /** 持仓量（手）。 */
  readonly openInterest?: number;
  /** 持仓变化（手）。 */
  readonly openInterestChange?: number;
  /** 成交额（**元**，上游是万元，已在解析时换算）。 */
  readonly turnover?: number;
}

/** 一条期权合约的日行情。 */
export interface OptionQuote {
  /** 上游合约代码（`HO2612-C-2450`）。 */
  readonly symbol: string;
  readonly product: string;
  /** 标的期货合约（`HO2612`）。 */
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
  /** 上游 `Delta`。中金所只给 Delta，没有隐含波动率。 */
  readonly delta?: number;
}

/** 期货日行情载荷。 */
export interface FuturesDailyPayload {
  /** 实际数据的交易日 `YYYY-MM-DD`（不是请求日）。 */
  readonly date: string;
  /** 截断前的行数；`rows` 比它短说明撞了 `limit`。 */
  readonly total: number;
  readonly rows: readonly FuturesQuote[];
}

/** 期权日行情载荷。 */
export interface OptionDailyPayload {
  readonly date: string;
  readonly total: number;
  readonly rows: readonly OptionQuote[];
}

/** 排名的一行：某个合约在某个口径下的第 N 名。 */
export interface RankEntry {
  /** 合约代码（`IF2612`）。 */
  readonly symbol: string;
  readonly product: string;
  /**
   * 排名的粒度：期货按**合约**（`IF2612`），期权按**合约系列**（`IO2612`，同一系列的各档行权价合并）。
   * 中金所的文件就是这么分的，别把系列说成合约。
   */
  readonly level: 'contract' | 'series';
  readonly kind: RankKind;
  readonly rank: number;
  /** 会员简称，上游原文（`中信期货(代客)`）。 */
  readonly member: string;
  /** 手数。 */
  readonly value: number;
  /** 比上一交易日增减。 */
  readonly change?: number;
}

/** 持仓排名载荷。 */
export interface PositionRankPayload {
  readonly date: string;
  /** 截断前的行数。 */
  readonly total: number;
  /** 实际读到的品种（没上市的那几天会少几个）。 */
  readonly products: readonly string[];
  readonly rows: readonly RankEntry[];
}
