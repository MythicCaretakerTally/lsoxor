// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `tdx:daily-package` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 通达信官网按日发布**全市场**盘后包（一个 zip 含沪深京三套代码表与行情块），
 * 是横截面而不是某个标的的序列，所以只走 `ctx.invest.provideDatasets`。
 *
 * @module dsh-invest-provider-tdx/shared/datasets
 */

/** 全市场日行情。 */
export const DAILY_PACKAGE_DATASET = 'tdx:daily-package';

/** 上游主机。 */
export const TDX_BASE = 'https://www.tdx.com.cn';

/** 每日盘后包的目录。 */
export const PACKAGE_DIR = '/products/data/data/g4day';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-tdx/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 盘后包一天只发布一次；6 小时足够，也避免反复拉 2.7 MB。 */
export const MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * 单份载荷上限。
 *
 * 全市场约 5.3 万行（`close > 0` 之后）；`limit` 上限 6000 时实测 1.05 MiB。
 * 6 MiB 是兜底：核心按它拒绝超限载荷，不是让调用方一次读全表。
 */
export const MAX_BYTES = 6 * 1024 * 1024;

/** 行数：缺省 / 上限。上限按 6 MiB 预算留足余量。 */
export const LIMIT_DEFAULT = 200;
export const LIMIT_MAX = 6000;

/** 三个市场。 */
export const MARKETS = ['sh', 'sz', 'bj'] as const;

/** 市场代码。 */
export type Market = (typeof MARKETS)[number];

/**
 * 每个市场的最低**有价**行数（`close > 0`）。
 *
 * 实测 2026-12-04：沪 27880 / 深 24753 / 京 392。下限只用于识别残缺包：
 * 低于它说明下载或解压出了问题，不是「这一天真的只有这么多票」。
 */
export const MARKET_MIN_ROWS: Readonly<Record<Market, number>> = {
  sh: 10_000,
  sz: 3_000,
  bj: 50,
};

/**
 * 京市从这一天起进盘后包。
 *
 * 实测 2022-05-05 的包只有沪深四个文件，2022-05-06 起多出 `bj*.cod` / `bj*.md1`；
 * 之后的包再缺 bj 就是包残缺，不是「那天京市没开」。
 */
export const BJ_FIRST_DATE = '2022-05-06';

/** `.cod` 每条 150 字节；`.md1` 每块 512 字节。 */
export const COD_ENTRY_BYTES = 150;
export const MD1_BLOCK_BYTES = 512;

/** 排序口径：成交额降序 / 代码升序。 */
export type DailyOrder = 'amount' | 'code';

/** 一条全市场日行情。 */
export interface DailyRow {
  /** 6 位代码。 */
  readonly code: string;
  /** GBK 名称，已按 `\0` 截断。 */
  readonly name: string;
  readonly market: Market;
  /** 昨收。 */
  readonly prevClose: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  /** 成交量（股）。 */
  readonly volume: number;
  /** 成交额（元）。 */
  readonly amount: number;
  /** 涨跌幅（百分数）；`prevClose` 为 0 时没有这个键。 */
  readonly changePct?: number;
}

/** 盘后包载荷。 */
export interface DailyPackagePayload {
  /** 请求的交易日 `YYYY-MM-DD`。 */
  readonly date: string;
  /** 截断前的行数；`rows` 比它短说明撞了 `limit`。 */
  readonly total: number;
  readonly rows: readonly DailyRow[];
}
