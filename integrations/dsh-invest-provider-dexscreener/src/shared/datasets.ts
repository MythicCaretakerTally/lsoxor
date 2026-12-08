/**
 * `dexscreener:pairs` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 上游把「一个交易对」摊成 base / quote 两个 token 对象与几组嵌套数值；载荷折叠成
 * 一层，用符号代替 token 地址 —— 卡片与 agent 要的是「这是哪个币在哪条链上多少钱」。
 *
 * @module dsh-invest-provider-dexscreener/shared/datasets
 */

/** dataset id。 */
export const PAIRS_DATASET = 'dexscreener:pairs';

/** 社区 API 的根。非官方端点，稳定性见 README。 */
export const DEXSCREENER_BASE = 'https://api.dexscreener.com';

/**
 * 搜索路径。
 *
 * 上游只认 `q`：一次搜索固定回最多 30 对，没有 `limit` 参数，截断在本地做。
 */
export const SEARCH_PATH = '/latest/dex/search';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-dexscreener/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 关键词长度（按 trim 后的字符数算）。 */
export const QUERY_MIN = 1;
export const QUERY_MAX = 64;

/** 上游一次搜索最多给 30 对（2026-11-28 实测），`limit` 上界照着它定。 */
export const PAIRS_LIMIT_MIN = 1;
export const PAIRS_LIMIT_MAX = 30;

/** 缺省返回多少对。 */
export const PAIRS_LIMIT_DEFAULT = 10;

/**
 * 30 秒一读：价格是秒级的，而这个端点没有 SLA。
 *
 * 核心会把它抬到 `DATASET_FLOOR_MS` 以上；写出来是为了让 `/datasets` 的投影可读。
 */
export const PAIRS_MIN_INTERVAL_MS = 30_000;

/** 一个交易对的快照（只留承诺给外部的字段）。 */
export interface DexPair {
  /** 链：`ethereum` / `solana` / `base` … */
  readonly chainId: string;
  /** 交易所：`uniswap` / `raydium` / `pumpfun` … */
  readonly dexId: string;
  /** 交易对合约地址（链上口径）。 */
  readonly pairAddress: string;
  /** 上游原文的大小写（`PEPE` 与 `pepe` 都会出现），不做归一。 */
  readonly baseSymbol: string;
  readonly quoteSymbol: string;
  /** 上游给的是字符串 `"0.000003533"`，这里已转成 number。 */
  readonly priceUsd: number;
  /** 24 小时涨跌幅，百分数数值（`-1.39` 表示 -1.39%）。 */
  readonly priceChangeH24?: number;
  /** 24 小时成交额（USD）。 */
  readonly volumeH24?: number;
  /** 流动性（USD）。排序依据。 */
  readonly liquidityUsd?: number;
  /** 完全稀释估值（USD）。 */
  readonly fdv?: number;
  /** dexscreener.com 上的交易对页。 */
  readonly url?: string;
}

/** 一次搜索的载荷。 */
export interface PairsPayload {
  /** 实际发给上游的关键词（trim 后）。 */
  readonly query: string;
  /** 按 `liquidityUsd` 降序；没有流动性的排在最后。 */
  readonly pairs: readonly DexPair[];
}
