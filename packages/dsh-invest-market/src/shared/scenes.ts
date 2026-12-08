// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 行情页的场景声明。
 *
 * 场景是**应用拥有**的契约：id、载荷版本与校验都在这里；provider 只自荐“我能以
 * 版本 1 供这个场景”。核心不认识“全球行情/涨跌家数”的含义，只按 id join。
 *
 * 第一版迁五个场景（A 股指数、涨跌家数、加密市值榜、全球快照、指数估值）。其余 dataset 仍按
 * 旧 id 直连，页面行为不变；等第二个源出现再迁，避免为了迁移而迁移。
 *
 * ⚠️ provider 侧的绑定（`integrations/dsh-invest-provider-*`）把
 * `sceneVersion: 1` 写死在自己的源码里。改载荷形状必须同时升这里的 `version`
 * 与 provider 的绑定版本，否则旧绑定自动退出候选（页面会显示 not-covered）。
 *
 * @module dsh-invest-market/shared/scenes
 */

import type { SceneDeclaration } from 'dsh-invest';
import { BOARD_SCENES } from './board-scenes.ts';
import { CROSS_ASSET_SCENES } from './cross-asset-scenes.ts';
import { DISTRIBUTION_SCENES } from './distribution-scene.ts';
import { INSTRUMENT_SCENES } from './instrument-scenes.ts';
import { LHB_SCENES } from './lhb-scene.ts';
import { LIMIT_UP_SCENES } from './limit-up-scene.ts';
import { LIMIT_UP_REVIEW_SCENES } from './limit-up-review-scene.ts';
import { LIVE_SCENES } from './live-scenes.ts';
import { MARGIN_SCENES } from './margin-scene.ts';
import { MOVERS_SCENES } from './movers-scene.ts';
import { SIZE_STYLE_SCENES } from './size-scene.ts';
import { scenePath } from './scene-title.ts';
import { SURFACE_SCENES } from './surface-scenes.ts';
import { isNumber, isRecord, isText, type Verdict } from './scene-validate.ts';

export type {
  DistributionBucket,
  DistributionBucketId,
  DistributionPayload,
} from './distribution-scene.ts';
export { DISTRIBUTION_BUCKET_IDS, validateDistribution } from './distribution-scene.ts';
export type { LimitUpReviewPayload } from './limit-up-review-scene.ts';
export { validateLimitUpReview } from './limit-up-review-scene.ts';
export type { SizeIndexId, SizeIndexQuote, SizeStylePayload } from './size-scene.ts';
export { SIZE_INDEX_IDS, validateSizeStyle } from './size-scene.ts';
export type { CrossAssetId, CrossAssetQuote } from './cross-asset-scenes.ts';
export { CROSS_ASSET_IDS, crossAssetSceneId } from './cross-asset-scenes.ts';

/*
 * 载荷类型的公开面。定义就在这里（应用拥有契约）；`client/market-data` 转发它们，
 * 旧 import 不受影响。provider 作者用
 * `import type { IndexQuotesPayload } from 'dsh-invest-market/scenes'` 对齐。
 */

export type GlobalAssetId =
  | 'sse' | 'hangSeng' | 'nasdaq' | 'kospi' | 'nikkei' | 'brent' | 'newYorkGold';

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

export interface GlobalPayload {
  readonly quotes: readonly GlobalQuote[];
  readonly unavailable: readonly GlobalAssetId[];
}

export type IndexId = 'sse' | 'szse' | 'chinext' | 'star50';

export type MarketStatus = 'preopen' | 'auction' | 'trading' | 'break' | 'closed';

export interface IndexQuote {
  readonly id: IndexId;
  readonly ticker: string;
  readonly price: number;
  readonly previousClose: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly change: number;
  readonly changePct: number;
  readonly amount: number;
  readonly marketTime: string;
}

export interface IndexQuotesPayload {
  readonly marketStatus: MarketStatus;
  readonly quotes: readonly IndexQuote[];
  readonly unavailable: readonly IndexId[];
}

export interface MarketBreadth {
  readonly rising: number;
  readonly falling: number;
  readonly flat: number;
}

/** 市值榜的一行。 */
export interface TopCoinRow {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly rank: number;
  readonly price: number;
  readonly changePct24h: number;
  readonly marketCap?: number;
  readonly volume24h?: number;
}

/** `coingecko:top-coins` 的载荷。 */
export interface TopCoinsPayload {
  readonly rows: readonly TopCoinRow[];
}

/** 场景版本；形状变化时 +1。 */
export const MARKET_SCENE_VERSION = 1;

export const SCENE_GLOBAL = 'market:global';
export const SCENE_INDEX_VALUATION = 'market:index-valuation';
export const SCENE_A_SHARE_INDICES = 'market:a-share-indices';
export const SCENE_BREADTH = 'market:breadth';
export const SCENE_CRYPTO_TOP = 'market:crypto-top';

/** 校验结果。 */

/** 首页/全球资产的快照。 */
export function validateGlobal(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (!Array.isArray(data['quotes'])) return 'quotes 不是数组';
  for (const quote of data['quotes']) {
    if (!isRecord(quote)) return 'quotes 的元素不是对象';
    if (!isText(quote['id'])) return 'quote.id 不是字符串';
    for (const field of ['price', 'change', 'changePct'] as const) {
      if (!isNumber(quote[field])) return `quote.${field} 不是有限数`;
    }
  }
  return true;
}

/** 指数估值（理杏仁等 token 源的横向表）。 */
export function validateIndexFundamental(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (!isText(data['market'])) return 'market 不是字符串';
  if (!isText(data['index'])) return 'index 不是字符串';
  for (const field of [
    'peTtm', 'peTtmPercentile10y', 'pb', 'pbPercentile10y', 'psTtm',
    'dividendYieldPercent', 'dividendYieldPercentile10y', 'marketCap', 'close', 'changePercent',
    // 中证官方文件专有的两个计算口径值；其他候选源不提供。
    'peTotal', 'peCalculation', 'dividendYieldTotalPercent', 'dividendYieldCalculationPercent',
  ] as const) {
    if (data[field] !== undefined && !isNumber(data[field])) return `${field} 不是有限数`;
  }
  return true;
}

/** `tencent:index-quotes` 的载荷。 */
export function validateIndexQuotes(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (!isText(data['marketStatus'])) return 'marketStatus 不是字符串';
  if (!Array.isArray(data['quotes'])) return 'quotes 不是数组';
  for (const quote of data['quotes']) {
    if (!isRecord(quote)) return 'quotes 的元素不是对象';
    if (!isText(quote['id'])) return 'quote.id 不是字符串';
    if (!isText(quote['ticker'])) return 'quote.ticker 不是字符串';
    if (!isNumber(quote['price'])) return 'quote.price 不是有限数';
    if (!isNumber(quote['changePct'])) return 'quote.changePct 不是有限数';
  }
  return true;
}

/** `coingecko:top-coins` 的载荷。 */
export function validateTopCoins(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (!Array.isArray(data['rows'])) return 'rows 不是数组';
  for (const row of data['rows']) {
    if (!isRecord(row)) return 'rows 的元素不是对象';
    if (!isText(row['id'])) return 'row.id 不是字符串';
    if (!isText(row['symbol'])) return 'row.symbol 不是字符串';
    if (!isNumber(row['rank'])) return 'row.rank 不是有限数';
    if (!isNumber(row['price'])) return 'row.price 不是有限数';
    if (!isNumber(row['changePct24h'])) return 'row.changePct24h 不是有限数';
  }
  return true;
}

/** `eastmoney:breadth` 的载荷。 */
export function validateBreadth(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  for (const field of ['rising', 'falling', 'flat'] as const) {
    if (!isNumber(data[field])) return `${field} 不是有限数`;
  }
  return true;
}

/** 行情页第一版接的场景。 */
export const MARKET_SCENES: readonly SceneDeclaration[] = [
  {
    id: SCENE_GLOBAL,
    version: MARKET_SCENE_VERSION,
    title: scenePath('global', { zh: '全球资产快照', en: 'Global asset snapshot' }),
    validate: validateGlobal,
    // 新浪覆盖七个资产；腾讯只有五个（缺韩综/日经），所以排在它后面做兜底。
    order: ['sina:global', 'tencent:global'],
  },
  {
    id: SCENE_INDEX_VALUATION,
    version: MARKET_SCENE_VERSION,
    title: scenePath('index', { zh: '指数估值', en: 'Index valuation' }),
    validate: validateIndexFundamental,
    // 富字段（PB/分位/市值）优先；官方文件只有当前值，不需要凭据，排最后兜底。
    order: ['lixinger:index-fundamental', 'tushare:index-valuation', 'cnindex:index-valuation'],
  },
  {
    id: SCENE_A_SHARE_INDICES,
    version: MARKET_SCENE_VERSION,
    title: scenePath('a-share', { zh: 'A 股指数快照', en: 'A-share index snapshot' }),
    validate: validateIndexQuotes,
    // 腾讯是原有主源；东财是本轮补的第二源，失败时自动接。
    order: ['tencent:index-quotes', 'eastmoney:index-quotes'],
  },
  {
    id: SCENE_BREADTH,
    version: MARKET_SCENE_VERSION,
    title: scenePath('a-share', { zh: '涨跌家数', en: 'Market breadth' }),
    validate: validateBreadth,
  },
  {
    id: SCENE_CRYPTO_TOP,
    version: MARKET_SCENE_VERSION,
    title: scenePath('crypto', { zh: '加密市值榜', en: 'Crypto market-cap ranking' }),
    validate: validateTopCoins,
  },
  ...BOARD_SCENES,
  ...INSTRUMENT_SCENES,
  ...LHB_SCENES,
  ...MARGIN_SCENES,
  ...LIMIT_UP_SCENES,
  ...LIMIT_UP_REVIEW_SCENES,
  ...MOVERS_SCENES,
  ...SIZE_STYLE_SCENES,
  ...DISTRIBUTION_SCENES,
  ...CROSS_ASSET_SCENES,
  ...LIVE_SCENES,
  ...SURFACE_SCENES,
];
