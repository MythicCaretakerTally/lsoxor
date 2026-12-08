// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 场景展示名的路径式命名：`行情 > 全球 > 全球资产快照`。
 *
 * 场景选择列表里只有标题是给人看的；光写槽位名看不出它属于行情页的哪一类。
 * 分类文案与客户端字典的 `category.*` 同一份措辞，由 `tests/host/scene-title.spec.ts` 对齐。
 *
 * @module dsh-invest-market/shared/scene-title
 */

import type { LocalizedText } from 'dsh-invest';

/** 行情页（与 `nav.title` 同文案）。 */
const PAGE: LocalizedText = { zh: '行情', en: 'Market' };

/** 场景归到行情页的哪个类目；`index` 是跨市场的，港股/美股的报价页也有。 */
export type SceneCategoryId =
  | 'global'
  | 'a-share'
  | 'index'
  | 'hk'
  | 'us'
  | 'crypto'
  | 'etf'
  | 'futures'
  | 'gold'
  | 'convertible';

/** 类目文案；与客户端字典 `category.<id>` 同一份措辞（`index` 除外，页面没有这个 tab）。 */
export const SCENE_CATEGORY_LABELS: Record<SceneCategoryId, LocalizedText> = {
  global: { zh: '全球', en: 'Global' },
  'a-share': { zh: 'A 股', en: 'A-shares' },
  index: { zh: '指数', en: 'Indices' },
  hk: { zh: '港股', en: 'Hong Kong' },
  us: { zh: '美股', en: 'US' },
  crypto: { zh: '加密货币', en: 'Crypto' },
  etf: { zh: 'ETF', en: 'ETF' },
  futures: { zh: '期货', en: 'Futures' },
  gold: { zh: '黄金', en: 'Gold' },
  convertible: { zh: '可转债', en: 'Convertibles' },
};

/**
 * 拼出场景展示名。
 * @param category - 行情页类目。
 * @param title - 槽位名。
 * @returns 形如 `行情 > 全球 > 全球资产快照`。
 */
export function scenePath(category: SceneCategoryId, title: LocalizedText): LocalizedText {
  const prefix = SCENE_CATEGORY_LABELS[category];
  return {
    zh: `${PAGE.zh} > ${prefix.zh} > ${title.zh}`,
    en: `${PAGE.en} > ${prefix.en} > ${title.en}`,
  };
}
