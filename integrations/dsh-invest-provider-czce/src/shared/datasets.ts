// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `czce:*` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 三个 dataset 都是**横截面**：某交易日郑商所的全表（期货 / 期权 / 会员持仓排名）。
 *
 * 上游是按日发布的纯文本（`|` 分隔、列宽靠空格对齐），没有 API。编码会变：
 * 2026 年的文件是 UTF-8（可能带 BOM），2017 年的同一路径是 **GBK 而响应头写着
 * `charset=utf-8`** —— 解码按字节嗅探，不信响应头。
 *
 * @module dsh-invest-provider-czce/shared/datasets
 */

/** 期货日行情。 */
export const FUTURES_DAILY_DATASET = 'czce:futures-daily';

/** 期权日行情。 */
export const OPTION_DAILY_DATASET = 'czce:option-daily';

/** 会员成交量 / 持买单 / 持卖单前 20 名。 */
export const POSITION_RANK_DATASET = 'czce:position-rank';

/** 上游主机。 */
export const CZCE_BASE = 'https://www.czce.com.cn';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-czce/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 日频数据一天只更新一次。 */
export const MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 往前找多少个自然日（春节连休 9 天 + 两个周末 = 13 天，留一天余量）。 */
export const LOOKBACK_DAYS = 14;

/** 行数下限 / 上限 / 缺省。 */
export const LIMIT_MIN = 1;
export const LIMIT_MAX = 4000;
export const LIMIT_DEFAULT = 1000;

/** 郑商所现行文件路径的第一天：更早是另一套无表头的 CSV，没有接。 */
export const CZCE_FIRST_DAY = '2015-09-21';

/** 方向：看涨 / 看跌。 */
export type OptionRight = 'call' | 'put';

/** 排名口径：成交量 / 持买单 / 持卖单。 */
export type RankKind = 'volume' | 'long' | 'short';

/** 排名粒度：品种（`品种：苹果AP` 那一段）或单个合约（`合约：AP612` 那一段）。 */
export type RankLevel = 'product' | 'contract';

/** 一条期货合约的日行情。 */
export interface FuturesQuote {
  /** 合约代码（`AP612`）。 */
  readonly symbol: string;
  /** 品种（`AP`）。 */
  readonly product: string;
  /** 交割年月，上游原文（`612`，郑商所是「年份末位 + 月份」）。 */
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
  /** 上游 `DELTA`。 */
  readonly delta?: number;
  /** 上游 `隐含波动率`（百分数，`39.33` 即 39.33%）。只有郑商所给这一列。 */
  readonly impliedVolatility?: number;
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
  /** 合约（`AP612`）或品种（`AP`）。 */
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
