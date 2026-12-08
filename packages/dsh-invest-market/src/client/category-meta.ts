// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 行情页十个分类的**纯数据**（不含 React 组件）。
 *
 * 与 `categories.tsx` 分开，是为了让「全部分类」页与单测能只读这份表，而不把
 * 十个页面组件（以及它们背后的 dataset 订阅）一起拖进来 —— 也避免
 * 注册表 → 全部分类页 → 注册表 的循环 import。
 *
 * `coverage` 是**诚实**的一部分：它说明这个分类当前能画多少，不是「规划」。
 * 只有 provider 真的供数了才写 `full` / `partial`；没有就写 `none`。
 *
 * @module dsh-invest-market/client/category-meta
 */

import type { CategoryMeta, MarketCategoryId } from './types.ts';

/** 十个分类的 id，顺序就是 tablist 与全部分类页的顺序。 */
export const MARKET_CATEGORY_IDS: readonly MarketCategoryId[] = [
  'global',
  'a-share',
  'hk',
  'us',
  'crypto',
  'etf',
  'futures',
  'gold',
  'convertible',
  'all',
];

/** 首次打开落在哪一页（与 tab 顺序一致）。 */
export const DEFAULT_CATEGORY_ID: MarketCategoryId = 'global';

/** 分类注册表的纯数据部分。 */
export const CATEGORY_META: readonly CategoryMeta[] = [
  {
    id: 'global',
    titleKey: 'category.global',
    summaryKey: 'category.global.summary',
    coverage: 'full',
    datasets: [
      'market:world-indices',
      'market:futures',
      'market:us-movers',
      'market:hk-movers',
      'market:headlines',
      'market:flash',
    ],
  },
  {
    id: 'a-share',
    titleKey: 'category.a-share',
    summaryKey: 'category.a-share.summary',
    coverage: 'full',
    datasets: [
      'market:a-share-indices',
      'market:intraday-trends',
      'market:breadth',
      'market:turnover',
      'market:capital-flow',
      'market:a-share-limit-up',
      'market:a-share-movers',
      'market:hotspots',
      'market:hot-sectors',
      'market:limit-pools',
      'market:sector-flow',
    ],
  },
  {
    id: 'hk',
    titleKey: 'category.hk',
    summaryKey: 'category.hk.summary',
    coverage: 'partial',
    datasets: ['market:hk-quotes'],
  },
  {
    id: 'us',
    titleKey: 'category.us',
    summaryKey: 'category.us.summary',
    coverage: 'partial',
    datasets: ['market:us-quotes'],
  },
  {
    id: 'crypto',
    titleKey: 'category.crypto',
    summaryKey: 'category.crypto.summary',
    coverage: 'full',
    datasets: ['market:crypto-top', 'market:crypto-global'],
  },
  {
    id: 'etf',
    titleKey: 'category.etf',
    summaryKey: 'category.etf.summary',
    coverage: 'partial',
    datasets: ['market:etf-ranking'],
  },
  {
    id: 'futures',
    titleKey: 'category.futures',
    summaryKey: 'category.futures.summary',
    coverage: 'partial',
    datasets: ['market:futures'],
  },
  {
    id: 'gold',
    titleKey: 'category.gold',
    summaryKey: 'category.gold.summary',
    coverage: 'full',
    datasets: ['market:metals'],
  },
  {
    id: 'convertible',
    titleKey: 'category.convertible',
    summaryKey: 'category.convertible.summary',
    coverage: 'partial',
    datasets: ['market:convertible-ranking'],
  },
  {
    id: 'all',
    titleKey: 'category.all',
    summaryKey: 'category.all.summary',
    coverage: 'full',
    datasets: [],
  },
];
