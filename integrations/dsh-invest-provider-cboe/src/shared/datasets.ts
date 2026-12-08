// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `cboe:vix` 的载荷契约（纯类型与常量）。
 *
 * 载荷是**最新截面**：每个指数一行，变化量相对它自己的第 N 个交易日前收盘。
 * 不是 K 线，所以参数里没有 `from` / `to` / `limit` —— 翻历史走 venue。
 *
 * @module dsh-invest-provider-cboe/shared/datasets
 */

/** 计算变化量的交易日回看档位。 */
export const CHANGE_DAYS = [1, 5, 20] as const;

/** 一个指数的最新截面。 */
export interface IndexQuote {
  /** 指数代码（`VIX` 等）。 */
  readonly symbol: string;
  /** 英文原名（载荷语言中立）。 */
  readonly label: string;
  /** 最新收盘。 */
  readonly close: number;
  /** 相对 1 个交易日前收盘的绝对变化；没有那一行时省略。 */
  readonly change1d?: number;
  /** 相对 5 个交易日前收盘的绝对变化；没有那一行时省略。 */
  readonly change5d?: number;
  /** 相对 20 个交易日前收盘的绝对变化；没有那一行时省略。 */
  readonly change20d?: number;
}

/** `cboe:vix` 的载荷。 */
export interface VixPayload {
  /** 这批截面的最新交易日 `YYYY-MM-DD`。 */
  readonly asOfDate: string;
  /** 按 VIX / VVIX / SKEW 的固定顺序。 */
  readonly indices: readonly IndexQuote[];
}
