// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 全球快照卡片的资产清单。
 *
 * 载荷来自 `market:global` 场景（新浪与腾讯两个候选），只带 id 与数值、不带中文名；
 * 资产集合与分组是这张卡自己的词汇表，标签进字典（`card.global.asset.<id>`）。
 * 认不出的 id 不画 —— 卡片按固定资产清单渲染，缺的资产标成「暂无行情」。
 *
 * @module dsh-invest-home/client/discover/cards/global-assets
 */

/** 七个固定资产，顺序就是卡片里的阅读顺序。 */
export const GLOBAL_ASSET_IDS = ['sse', 'hangSeng', 'nasdaq', 'kospi', 'nikkei', 'brent', 'newYorkGold'] as const;

/** 资产 id。 */
export type GlobalAssetId = (typeof GLOBAL_ASSET_IDS)[number];

/** 指数组（前五个）。 */
export const GLOBAL_INDEX_IDS: readonly GlobalAssetId[] = ['sse', 'hangSeng', 'nasdaq', 'kospi', 'nikkei'];

/** 商品组（后两个）。 */
export const GLOBAL_COMMODITY_IDS: readonly GlobalAssetId[] = ['brent', 'newYorkGold'];

/** 一条行情。 */
export interface GlobalQuote {
  readonly id: GlobalAssetId;
  readonly price: number;
  readonly previousClose: number | null;
  readonly open: number | null;
  readonly high: number | null;
  readonly low: number | null;
  readonly change: number;
  readonly changePct: number;
  readonly marketTime?: string;
}

/** 一份全球快照。 */
export interface GlobalSnapshot {
  readonly quotes: readonly GlobalQuote[];
  /** 上游没有这一格（或该源不覆盖）的资产。 */
  readonly unavailable: readonly GlobalAssetId[];
}

/**
 * 一个 id 是不是本卡认识的资产。
 * @param value - 载荷里的 id。
 * @returns 认识时为 true。
 */
export function isGlobalAssetId(value: unknown): value is GlobalAssetId {
  return typeof value === 'string' && (GLOBAL_ASSET_IDS as readonly string[]).includes(value);
}
