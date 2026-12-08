// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * DeFiLlama 三个 dataset 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 三个都只有横截面/序列，没有标的与周期轴：TVL 是链维度的锁仓额，稳定币是资产维度的
 * 流通量。上游字段名（`peggedAssets` / `historicalChainTvl`）留在 host 侧，这里只承诺
 * 外部形状。
 *
 * @module dsh-invest-provider-defillama/shared/datasets
 */

/** dataset id：按 TVL 降序的链清单。 */
export const CHAINS_DATASET = 'defillama:chains';

/** dataset id：单条链的逐日 TVL。 */
export const CHAIN_TVL_DATASET = 'defillama:chain-tvl';

/** dataset id：按流通量降序的稳定币。 */
export const STABLECOINS_DATASET = 'defillama:stablecoins';

/** 链与历史 TVL 的站点。 */
export const LLAMA_BASE = 'https://api.llama.fi';

/** 稳定币的站点（与主站分开）。 */
export const STABLECOINS_BASE = 'https://stablecoins.llama.fi';

/** 全部链的当前 TVL。 */
export const CHAINS_PATH = '/v2/chains';

/** 单链历史 TVL 的前缀，后面接链名。 */
export const CHAIN_TVL_PATH = '/v2/historicalChainTvl';

/** 稳定币清单；必须带 `includePrices=true`，否则上游不收 `price`。 */
export const STABLECOINS_PATH = '/stablecoins?includePrices=true';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-defillama/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/**
 * 三个 dataset 共用的轮询下限与缓存 TTL：5 分钟。
 *
 * 上游是聚合数据，日更；比这更快只会把同一天的数重读一遍。
 */
export const INTERVAL_MS = 5 * 60 * 1000;

/** `defillama:chains` 的 `limit` 范围与缺省值。 */
export const CHAINS_LIMIT_MIN = 1;
export const CHAINS_LIMIT_MAX = 200;
export const CHAINS_LIMIT_DEFAULT = 50;

/** `defillama:chain-tvl` 的 `limit`（取尾部最近 N 天）与缺省值。 */
export const CHAIN_TVL_LIMIT_MIN = 1;
export const CHAIN_TVL_LIMIT_MAX = 2000;
export const CHAIN_TVL_LIMIT_DEFAULT = 365;

/** `defillama:stablecoins` 的 `limit` 范围与缺省值。 */
export const STABLECOINS_LIMIT_MIN = 1;
export const STABLECOINS_LIMIT_MAX = 100;
export const STABLECOINS_LIMIT_DEFAULT = 30;

/** `chain` 参数的缺省值。 */
export const CHAIN_DEFAULT = 'Ethereum';

/**
 * 链名只允许字母、数字、空格、`-`、`.`，1–40 字符。
 *
 * 链名会拼进 URL 路径，也会被上游当作文件名；用白名单挡住 `/`、`%`、`..` 这类
 * 路径改写面，剩下的一律 `bad-args`。
 */
export const CHAIN_PATTERN = /^[A-Za-z0-9 .-]{1,40}$/;

/** 一条链的当前 TVL。 */
export interface ChainRow {
  /** 上游 `name`（如 `Ethereum`、`OP Mainnet`）。 */
  readonly name: string;
  /** 锁仓总额（美元）。 */
  readonly tvl: number;
  /** 上游 `tokenSymbol`；上游对没有原生代币的链给 `null`，这里省略。 */
  readonly tokenSymbol?: string;
  /** 上游 `chainId`；非 EVM 链为 `null`，这里省略。 */
  readonly chainId?: number;
}

/** `defillama:chains` 的载荷。 */
export interface ChainsPayload {
  /** 按 TVL 降序的前 N 条。 */
  readonly chains: readonly ChainRow[];
  /**
   * 全部链的 TVL 合计（不只是 `chains` 那 N 条）。
   *
   * 截断前的合计才是「DeFi 总 TVL」；切片自己的和调用方加一遍就有。
   */
  readonly totalTvl: number;
}

/** 某一天的 TVL。 */
export interface ChainTvlPoint {
  /** `YYYY-MM-DD`（UTC）。上游给的是 epoch 秒，按 UTC 折算。 */
  readonly date: string;
  /** 当日 TVL（美元）。 */
  readonly tvl: number;
}

/** `defillama:chain-tvl` 的载荷。 */
export interface ChainTvlPayload {
  /** 请求的链名，原样回显（用户给什么就是什么）。 */
  readonly chain: string;
  /** 升序（旧 → 新）；`limit` 截的是尾部最近 N 天。 */
  readonly points: readonly ChainTvlPoint[];
}

/** 一种稳定币。 */
export interface StablecoinRow {
  /** 上游 `name`（如 `Tether`）。 */
  readonly name: string;
  /** 上游 `symbol`（如 `USDT`）。 */
  readonly symbol: string;
  /** 上游 `pegType`（如 `peggedUSD`）。 */
  readonly pegType: string;
  /** 流通量（按 `peggedUSD` 计，美元）。 */
  readonly circulating: number;
  /** 前一日流通量；上游对部分资产不给，这里省略。 */
  readonly circulatingPrevDay?: number;
}

/** `defillama:stablecoins` 的载荷。 */
export interface StablecoinsPayload {
  /** 按流通量降序的前 N 条。 */
  readonly stablecoins: readonly StablecoinRow[];
  /** 全部资产（USD 口径）的流通量合计，不只是 `stablecoins` 那 N 条。 */
  readonly totalCirculating: number;
}
