// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `hkex:southbound` 的身份与载荷契约（纯常量与类型）。
 *
 * 与北向**同一个日度文件**（`data_tab_daily_YYYYMMDDc.js`）：一天有四块市场，
 * 北向两块、南向两块（港股通沪 / 港股通深）。南向的成交额单位是**港元**，
 * 北向是人民币 —— 两张表不能混成一个序列。
 *
 * @module dsh-invest-provider-hkex/shared/southbound
 */

/** 港股通南向日度统计。 */
export const SOUTHBOUND_DATASET = 'hkex:southbound';

/** 一条通道（港股通沪 / 港股通深）在某交易日的汇总。 */
export interface SouthboundMarket {
  /** 上游 `market` 原文：`SSE Southbound` / `SZSE Southbound`。 */
  readonly market: string;
  /** 买入及卖出成交额（**港元**）：上游是百万元，解析时已乘 100 万。 */
  readonly turnover: number;
  /** 买入成交额（**港元**）。 */
  readonly buyTurnover?: number;
  /** 卖出成交额（**港元**）。 */
  readonly sellTurnover?: number;
  /** 买入及卖出的成交数目。 */
  readonly tradeCount?: number;
  readonly buyTradeCount?: number;
  readonly sellTradeCount?: number;
  /** ETF 成交额（**港元**）。 */
  readonly etfTurnover?: number;
}

/** 十大成交活跃股的一行（南向表比北向多买/卖两列）。 */
export interface SouthboundActiveStock {
  /** 属于哪条通道：上游 `market` 原文。 */
  readonly market: string;
  /** 名次（上游 `Rank`，1–10）。 */
  readonly rank: number;
  /** 股票代码，**上游原文**：可能不补零，别当 6 位代码用。 */
  readonly code: string;
  /** 股票名称，上游原文（繁体、已去掉补齐用的全角空格）。 */
  readonly name: string;
  /** 买入金额（**港元**）。 */
  readonly buyTurnover?: number;
  /** 卖出金额（**港元**）。 */
  readonly sellTurnover?: number;
  /** 买入及卖出金额（**港元**）。 */
  readonly turnover: number;
}

/** 南向载荷。 */
export interface SouthboundPayload {
  /** 实际数据的交易日 `YYYY-MM-DD`（不是请求日）。 */
  readonly date: string;
  /** 各通道的汇总；上游当天有两条（港股通沪 / 港股通深）。 */
  readonly markets: readonly SouthboundMarket[];
  /** 十大成交活跃股，按通道与名次排列。 */
  readonly topActive: readonly SouthboundActiveStock[];
}
