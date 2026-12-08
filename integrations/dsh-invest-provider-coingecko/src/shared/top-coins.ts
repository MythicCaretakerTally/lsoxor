// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 市值榜 dataset 的载荷与出厂参数。
 *
 * 这是**横截面数据**（前 N 个币），没有标的与周期轴，所以走 dataset 而不是
 * venue：塞进 venue 会把「一张榜」写成「一条序列」。
 *
 * 数值口径全部用 USD（端点写死 `vs_currency=usd`）；缺字段的行由解析层丢弃，
 * 可选字段缺席时不补 0 —— 卡片能区分「上游没给」与「真的是 0」。
 *
 * @module dsh-invest-provider-coingecko/shared/top-coins
 */

/** dataset id：`<plugin>:<local>`，两段都小写。 */
export const TOP_COINS_DATASET = 'coingecko:top-coins';

/** 数据集的双语展示名（`/datasets` 目录与插件页状态表读它）。 */
export const TOP_COINS_TITLE = { zh: '加密市值榜', en: 'Crypto market cap ranking' } as const;

/** 一句话说明。 */
export const TOP_COINS_DESCRIPTION = {
  zh: '按市值排序的前 N 个币种（CoinGecko）',
  en: 'Top N coins by market cap (CoinGecko)',
} as const;

/** 请求行数的下界。 */
export const TOP_COINS_LIMIT_MIN = 1;

/** 请求行数的上界；CoinGecko 单页最多 250，这里按界面需要收窄到 50。 */
export const TOP_COINS_LIMIT_MAX = 50;

/** 不传 `limit` 时取几行。 */
export const TOP_COINS_DEFAULT_LIMIT = 12;

/**
 * 榜单口径：市值（默认）、成交额、24h 涨幅、24h 跌幅。
 *
 * CoinGecko 的 markets 端点不按涨跌幅排序（`order` 只认市值/成交额/id），
 * 涨跌榜是「先取一页市值前 N，再在本地按 24h 涨跌排序」——所以扫描页会比要
 * 显示的行数大（见 `TOP_COINS_SCAN`）。
 */
export type TopCoinSort = 'market_cap' | 'volume' | 'gainers' | 'losers';

/** 四种口径的取值（参数校验与错误消息共用）。 */
export const TOP_COIN_SORTS: readonly TopCoinSort[] = ['market_cap', 'volume', 'gainers', 'losers'];

/** 涨跌榜的扫描行数：市值前 100 里挑涨/跌幅最大的 N 个。 */
export const TOP_COINS_SCAN = 100;

/**
 * 轮询下限。
 *
 * 公共端点按 IP 限速，30s 与免费档的额度同一量级；再快只会换来 429，而不是
 * 更及时的数字。
 */
export const TOP_COINS_MIN_INTERVAL_MS = 30_000;

/** 读缓存 TTL；与轮询同一量级，避免同时打开两张卡各拉一次上游。 */
export const TOP_COINS_CACHE_TTL_MS = 30_000;

/** 单份载荷上限；50 行 JSON 只有几十 KB，512KB 留给上游加字段的余量。 */
export const TOP_COINS_MAX_BYTES = 512 * 1024;

/** 榜单里的一行（字段缺失的可选项不出现，而不是补 0）。 */
export interface TopCoinRow {
  /** CoinGecko 的币种 id，如 `bitcoin`。 */
  readonly id: string;
  /** 小写币种代码，如 `btc`。 */
  readonly symbol: string;
  /** 展示名，如 `Bitcoin`。 */
  readonly name: string;
  /** `market_cap_rank`；上游缺失时用本次响应里的序号。 */
  readonly rank: number;
  /** 当前价（USD）。 */
  readonly price: number;
  /** 24 小时涨跌幅（百分数，`-1.2` 表示 −1.2%）。 */
  readonly changePct24h: number;
  /** 市值（USD）；上游没给时不出现。 */
  readonly marketCap?: number;
  /** 24 小时成交额（USD）；上游没给时不出现。 */
  readonly volume24h?: number;
}

/** 一次市值榜读取的载荷。空数组是合法结果（客户端画空态）。 */
export interface TopCoinsPayload {
  readonly rows: readonly TopCoinRow[];
}


/** 全球加密市场总览的 dataset id。 */
export const GLOBAL_STATS_DATASET = 'coingecko:global-stats';

/** 总览的双语展示名。 */
export const GLOBAL_STATS_TITLE = { zh: '加密市场总览', en: 'Crypto market overview' } as const;

/** 一句话说明。 */
export const GLOBAL_STATS_DESCRIPTION = {
  zh: '总市值、24h 成交额、BTC 占比与 24h 变动（CoinGecko）',
  en: 'Total market cap, 24h volume, BTC dominance and 24h change (CoinGecko)',
} as const;

/** 总览的轮询下限；与榜单同一量级。 */
export const GLOBAL_STATS_MIN_INTERVAL_MS = 60_000;

/** 读缓存 TTL。 */
export const GLOBAL_STATS_CACHE_TTL_MS = 60_000;

/** 单份载荷上限；总览只有几 KB。 */
export const GLOBAL_STATS_MAX_BYTES = 64 * 1024;

/** 一次全球总览。 */
export interface GlobalStatsPayload {
  /** 总市值（USD）。 */
  readonly totalMarketCapUsd: number;
  /** 24h 成交额（USD）。 */
  readonly totalVolumeUsd: number;
  /** BTC 市占率（百分数，如 56.2）。 */
  readonly btcDominancePct: number;
  /** 总市值 24h 变动（百分数）。 */
  readonly marketCapChangePct24h: number;
  /** 活跃币种数。 */
  readonly activeCoins: number;
}
