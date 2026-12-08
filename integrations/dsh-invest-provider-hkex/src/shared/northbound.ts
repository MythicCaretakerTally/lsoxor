// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `hkex:northbound` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 港交所「每日市场统计」（每日數據）里的北向表是沪深股通的权威日度口径：一天一张
 * 横截面表，没有标的与周期轴，所以只走 `ctx.invest.provideDatasets`。
 *
 * 上游只有按日发布的静态文件（官网数据栏目直链），没有 API；判据见
 * `docs/superpowers/specs/2026-11-28-cn-macro-futures-misc-source-survey.md` §12。
 *
 * @module dsh-invest-provider-hkex/shared/northbound
 */

/** 沪深股通北向日度统计。 */
export const NORTHBOUND_DATASET = 'hkex:northbound';

/** 上游主机。文件挂在中文站点下，内容是 UTF-8 的 JS 字面量（不是 JSON）。 */
export const HKEX_BASE = 'https://www.hkex.com.hk';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-hkex/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 日频数据一天只更新一次（收市后发布）；6 小时足够，也避免反复拉同一个文件。 */
export const MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * 往回退多少个自然日。
 *
 * 周末 2 天，加一天公众假期 3 天；5 天覆盖「周五收市 + 周一二连休」这类组合，
 * 再多基本都是上游还没发布，不该继续打。
 */
export const LOOKBACK_DAYS = 5;

/**
 * 额度余额高于 30% 时港交所不再披露实时余额，上游用 `999,999,999` 占位
 * （单位人民币百万元）。它不是余额，不能进载荷。
 */
export const QUOTA_BALANCE_PLACEHOLDER = 999_999_999;

/** 一条通道（沪股通 / 深股通）在某交易日的汇总。 */
export interface NorthboundMarket {
  /** 上游 `market` 原文：`SSE Northbound` / `SZSE Northbound`。 */
  readonly market: string;
  /** 买入及卖出成交额（**人民币元**）：上游是百万元，解析时已乘 100 万。 */
  readonly turnover: number;
  /** 买入及卖出的成交数目。 */
  readonly tradeCount?: number;
  /** 每日额度余额（**人民币元**）；上游不披露时这个键不出现。 */
  readonly quotaBalance?: number;
  /** ETF 成交额（**人民币元**）。 */
  readonly etfTurnover?: number;
}

/** 十大成交活跃股的一行。 */
export interface NorthboundActiveStock {
  /** 属于哪条通道：上游 `market` 原文。 */
  readonly market: string;
  /** 名次（上游 `Rank`，1–10）。 */
  readonly rank: number;
  /** 股票代码，**上游原文**：深市可能不补零（`2281`），别当 6 位代码用。 */
  readonly code: string;
  /** 股票名称，上游原文（繁体、已去掉补齐用的全角空格）。 */
  readonly name: string;
  /** 买入及卖出金额（**人民币元**）。 */
  readonly turnover: number;
}

/** 北向载荷。 */
export interface NorthboundPayload {
  /** 实际数据的交易日 `YYYY-MM-DD`（不是请求日）。 */
  readonly date: string;
  /** 各通道的汇总；上游当天有两条（沪股通 / 深股通）。 */
  readonly markets: readonly NorthboundMarket[];
  /** 十大成交活跃股，按通道与名次排列。 */
  readonly topActive: readonly NorthboundActiveStock[];
}
