// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 跨资产条：VIX、美元指数、美债 10Y、原油与黄金的最新报价。
 *
 * 每一格一个场景，因为每一格的源与节奏都不同：VIX 是 Cboe 的日收盘，10Y 是美联储
 * H.15 的日频序列，美元指数/原油/黄金是新浪的实时报价。合成一个场景会把它们的
 * 轮询下限拉到最慢的那一格（美联储一小时），实时报价就白白变成一小时一更。
 *
 * 载荷只有一格报价；`id` 与场景一一对应，换源时由绑定方映射，界面不解析来源。
 *
 * @module dsh-invest-market/shared/cross-asset-scenes
 */

import type { SceneDeclaration } from 'dsh-invest';
import { scenePath } from './scene-title.ts';
import { isNumber, isRecord, isText, type Verdict } from './scene-validate.ts';

/** 跨资产条的资产 id。 */
export const CROSS_ASSET_IDS = ['vix', 'dxy', 'us10y', 'wti', 'brent', 'gold'] as const;

/** 一个资产。 */
export type CrossAssetId = (typeof CROSS_ASSET_IDS)[number];

/** 场景版本；载荷形状变化时 +1。 */
export const CROSS_ASSET_SCENE_VERSION = 1;

/** 一格跨资产报价。 */
export interface CrossAssetQuote {
  readonly id: CrossAssetId;
  readonly price: number;
  readonly previousClose: number;
  readonly change: number;
  /** 百分数；美债 10Y 的 `price` 是收益率，`change` 是百分点差。 */
  readonly changePct: number;
  /** 上游的行情日期或时间；放原样，界面只显示不解析。 */
  readonly marketTime?: string;
}

/** 一个资产对应的场景 id。 */
export function crossAssetSceneId(id: CrossAssetId): string {
  return `market:cross-asset:${id}`;
}

/**
 * 校验一格报价，`id` 必须与场景一致。
 * @param expected - 这个场景的资产 id。
 * @param data - 场景载荷。
 * @returns 通过或失败原因。
 */
function validateQuote(expected: CrossAssetId, data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (!isText(data['id'])) return 'id 不是字符串';
  if (data['id'] !== expected) return `id 应为 ${expected}`;
  for (const field of ['price', 'previousClose', 'change', 'changePct'] as const) {
    if (!isNumber(data[field])) return `${field} 不是有限数`;
  }
  if (data['marketTime'] !== undefined && !isText(data['marketTime'])) return 'marketTime 不是字符串';
  return true;
}

/** 六格：展示名与先验顺序。 */
const ASSETS: readonly {
  readonly id: CrossAssetId;
  readonly title: { readonly zh: string; readonly en: string };
  readonly order: readonly string[];
}[] = [
  { id: 'vix', title: { zh: 'VIX 波动率', en: 'VIX' }, order: ['cboe:vix'] },
  { id: 'dxy', title: { zh: '美元指数', en: 'US dollar index' }, order: ['sina:cross-asset'] },
  { id: 'us10y', title: { zh: '美债 10Y 收益率', en: 'US 10Y Treasury yield' }, order: ['fed:h15'] },
  { id: 'wti', title: { zh: 'WTI 原油', en: 'WTI crude' }, order: ['sina:cross-asset'] },
  { id: 'brent', title: { zh: '布伦特原油', en: 'Brent crude' }, order: ['sina:cross-asset'] },
  { id: 'gold', title: { zh: 'COMEX 黄金', en: 'COMEX gold' }, order: ['sina:cross-asset'] },
];

/** 行情页「跨资产条」的六格。
 *
 * 订阅方要带 `{ asset: '<id>' }`：新浪那份数据集一次只取一格，`supports` 按这个
 * 参数把读请求分给对应候选。VIX 来自 Cboe、10Y 来自美联储 H.15（都是日频），
 * 美元指数与原油/黄金来自新浪（ICE / CME 报价的转口，标注在数据集描述里）。
 */
export const CROSS_ASSET_SCENES: readonly SceneDeclaration[] = ASSETS.map((asset) => ({
  id: crossAssetSceneId(asset.id),
  version: CROSS_ASSET_SCENE_VERSION,
  title: scenePath('global', { zh: `跨资产条 · ${asset.title.zh}`, en: `Cross-asset · ${asset.title.en}` }),
  validate: (data: unknown) => validateQuote(asset.id, data),
  order: asset.order,
  // VIX 要拉三份 Cboe CSV、10Y 要拉 H.15，2s 默认预算不够。
  budgetMs: 8_000,
}));
