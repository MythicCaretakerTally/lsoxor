// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `gfex:*` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 两个 dataset 都是**横截面**：某交易日的广期所全表（期货 / 商品期权）。它们没有
 * 标的与周期轴，塞进 venue 会把「一张表」写成「一条序列」，所以只走
 * `ctx.invest.provideDatasets`。
 *
 * @module dsh-invest-provider-gfex/shared/datasets
 */

/** 期货日行情。 */
export const FUTURES_DAILY_DATASET = 'gfex:futures-daily';

/** 商品期权日行情（与期货同一个端点，靠 `trade_type` 区分）。 */
export const OPTION_DAILY_DATASET = 'gfex:option-daily';

/** 上游主机。**是 http**：该站点不提供 https 的日行情接口。 */
export const GFEX_BASE = 'http://www.gfex.com.cn';

/** 日行情接口。 */
export const DAILY_ENDPOINT = `${GFEX_BASE}/u/interfacesWebTiDayQuotes/loadList`;

/** 上游要求的来源页；不带它接口不回数据。 */
export const DAILY_REFERER = `${GFEX_BASE}/gfex/rihq/hqsj_tjsj.shtml`;

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-gfex/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 日频数据一天只更新一次。 */
export const MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * 单份载荷上限。
 *
 * 一个交易日的商品期权全表实测约 1.4 MB（2026-12-04：5030 个合约），超过缺省的
 * 512 KiB；这里压在 mux 单帧 2 MiB 之下，给信封留出余量。
 */
export const MAX_BYTES = 1_900 * 1024;

/** 交易类型：0 期货 / 1 期权（上游 `trade_type` 原值）。 */
export type TradeType = 0 | 1;

/**
 * 价格。
 *
 * 上游用 **0** 表示「当天没有成交」，载荷里折成 null —— 0 是一个看起来像行情的
 * 缺省值，留着它会让「没有成交」和「成交价为零」变成同一件事。
 */
export type Price = number | null;

/** 一条期货合约的日行情。 */
export interface FuturesQuote {
  /** 合约代码：品种 + 交割年月（`ps2612`）。 */
  readonly symbol: string;
  /** 品种代码，上游 `varietyOrder`（`ps` / `si` / `lc` / `li` / `pd` / `pt`）。 */
  readonly product: string;
  /** 交割年月，上游原文（`2612`）。 */
  readonly deliveryMonth: string;
  readonly open: Price;
  readonly high: Price;
  readonly low: Price;
  readonly close: Price;
  /** 今结算（上游 `clearPrice`）。 */
  readonly settle: Price;
  /** 昨结算（上游 `lastClear`）。 */
  readonly prevSettle: Price;
  /** 成交量（手）。 */
  readonly volume: number | null;
  /** 持仓量（手）。 */
  readonly openInterest: number | null;
  /** 持仓变化（手）。 */
  readonly openInterestChange: number | null;
  /** 成交额（**元**，上游 `turnover` 是万元，已在解析时换算）。 */
  readonly turnover: number | null;
}

/** 一条商品期权合约的日行情。 */
export interface OptionQuote {
  /** 上游合约代码（`ps2701-C-27000`）。 */
  readonly symbol: string;
  readonly product: string;
  /** 标的期货合约（`ps2701`）。 */
  readonly underlying: string;
  /** 方向：看涨 / 看跌。 */
  readonly right: 'call' | 'put';
  readonly strike: number;
  readonly open: Price;
  readonly high: Price;
  readonly low: Price;
  readonly close: Price;
  readonly settle: Price;
  readonly prevSettle: Price;
  readonly volume: number | null;
  readonly openInterest: number | null;
  readonly openInterestChange: number | null;
  readonly turnover: number | null;
  /** 上游 `delta`。 */
  readonly delta: number | null;
  /**
   * 上游 `impliedVolatility`。
   *
   * 不是每天都给：2026-12-04 的响应里没有这个键（只有 `delta`）。缺就是缺，载荷里
   * 也就没有这个键。
   */
  readonly impliedVolatility?: number | null;
}

/** 期货日行情载荷。 */
export interface FuturesDailyPayload {
  /** 请求的交易日 `YYYY-MM-DD`；上游行里没有日期，只有 `param` 回显。 */
  readonly date: string;
  /** 行数。 */
  readonly total: number;
  /** 非交易日 / 尚未发布时是空数组，不是错误。 */
  readonly rows: readonly FuturesQuote[];
}

/** 期权日行情载荷。 */
export interface OptionDailyPayload {
  readonly date: string;
  readonly total: number;
  readonly rows: readonly OptionQuote[];
}
