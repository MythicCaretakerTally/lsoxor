// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 行情页之前直连的卡片：快讯、热点、成交额与资金流。
 *
 * 这些卡片原本各自订阅一个 dataset；同一个槽位已经有第二家时，主源故障只能整块
 * 变错误卡。这里把它们提到场景层，载荷保持原来的形状。
 *
 * @module dsh-invest-market/shared/live-scenes
 */

import type { SceneDeclaration } from 'dsh-invest';
import { scenePath } from './scene-title.ts';
import { isNumber, isRecord, isText, type Verdict } from './scene-validate.ts';

export const SCENE_MARKET_HEADLINES = 'market:headlines';
export const SCENE_MARKET_FLASH = 'market:flash';
export const SCENE_MARKET_HOTSPOTS = 'market:hotspots';
export const SCENE_MARKET_HOT_SECTORS = 'market:hot-sectors';
export const SCENE_MARKET_TURNOVER = 'market:turnover';
export const SCENE_MARKET_CAPITAL_FLOW = 'market:capital-flow';

/** 场景版本；形状变化时 +1。 */
export const LIVE_SCENE_VERSION = 1;

export interface MarketNewsItem {
  readonly id: string;
  readonly title: string;
  readonly time: string;
  readonly summary: string;
  readonly url?: string;
}

export interface MarketNewsPayload {
  readonly items: readonly MarketNewsItem[];
}

export interface MarketHotspotRow {
  readonly code: string;
  readonly name: string;
  readonly changePct: number;
  readonly price?: number;
}

export type MarketHotspotGroup = 'industry' | 'concept';

export interface MarketHotspotsPayload {
  readonly industry: readonly MarketHotspotRow[];
  readonly concept: readonly MarketHotspotRow[];
  readonly unavailable: readonly MarketHotspotGroup[];
}

export interface MarketHotSectorRow {
  readonly code: string;
  readonly name: string;
  readonly changePct: number;
  readonly leader?: string;
  readonly inflow?: number;
}

export interface MarketHotSectorsPayload {
  readonly rows: readonly MarketHotSectorRow[];
}

export interface MarketTurnoverDay {
  readonly date: string;
  readonly amount: number;
}

export interface MarketTurnoverPayload {
  /** 近 N 个交易日的两市成交额，按日期升序。 */
  readonly points: readonly MarketTurnoverDay[];
}

export interface MarketCapitalFlowRow {
  readonly ticker: string;
  readonly name: string;
  readonly price: number;
  readonly changePct: number;
  /** 东财「主力净额」（元）。 */
  readonly mainNet?: number;
  /** 东财「主力净占比」（百分数）。 */
  readonly mainPct?: number;
  /** 新浪「全单净额」（元）。 */
  readonly netAmount?: number;
  /** 新浪「全单净占比」（百分数）。 */
  readonly netPct?: number;
}

export interface MarketCapitalFlowPayload {
  readonly rows: readonly MarketCapitalFlowRow[];
  /** 这张表的口径；缺省按主力净额。 */
  readonly basis?: 'main' | 'net';
}

function optionalNumber(record: Record<string, unknown>, key: string): Verdict {
  const value = record[key];
  return value === undefined || isNumber(value) ? true : `${key} 不是有限数`;
}

/** 快讯/要闻：`items` 每行都有 id/title/time/summary。 */
export function validateMarketNews(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (!Array.isArray(data['items'])) return 'items 不是数组';
  for (const item of data['items']) {
    if (!isRecord(item)) return 'items 的元素不是对象';
    for (const key of ['id', 'title', 'time'] as const) {
      if (!isText(item[key])) return `item.${key} 不是字符串`;
    }
    if (typeof item['summary'] !== 'string') return 'item.summary 不是字符串';
    if (item['url'] !== undefined && typeof item['url'] !== 'string') return 'item.url 不是字符串';
  }
  return true;
}

/** 板块热点：行业/概念两组，`unavailable` 标出这次没取到的组。 */
export function validateMarketHotspots(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  for (const group of ['industry', 'concept'] as const) {
    const rows = data[group];
    if (!Array.isArray(rows)) return `${group} 不是数组`;
    for (const row of rows) {
      if (!isRecord(row)) return `${group} 的元素不是对象`;
      if (!isText(row['code'])) return 'row.code 不是字符串';
      if (!isText(row['name'])) return 'row.name 不是字符串';
      if (!isNumber(row['changePct'])) return 'row.changePct 不是有限数';
    }
  }
  if (!Array.isArray(data['unavailable'])) return 'unavailable 不是数组';
  for (const group of data['unavailable']) {
    if (group !== 'industry' && group !== 'concept') return 'unavailable 的元素不是 industry/concept';
  }
  return true;
}

/** 热门板块：`rows` 每行 code/name/changePct。 */
export function validateMarketHotSectors(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (!Array.isArray(data['rows'])) return 'rows 不是数组';
  for (const row of data['rows']) {
    if (!isRecord(row)) return 'rows 的元素不是对象';
    if (!isText(row['code'])) return 'row.code 不是字符串';
    if (!isText(row['name'])) return 'row.name 不是字符串';
    if (!isNumber(row['changePct'])) return 'row.changePct 不是有限数';
    const problem = optionalNumber(row, 'inflow');
    if (problem !== true) return problem;
  }
  return true;
}

/** 成交额：`points` 每行 YYYY-MM-DD + 非负金额。 */
export function validateMarketTurnover(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (!Array.isArray(data['points'])) return 'points 不是数组';
  for (const point of data['points']) {
    if (!isRecord(point)) return 'points 的元素不是对象';
    if (!isText(point['date']) || !/^\d{4}-\d{2}-\d{2}$/u.test(point['date'])) return 'point.date 不是 YYYY-MM-DD';
    if (!isNumber(point['amount']) || point['amount'] < 0) return 'point.amount 不是有限非负数';
  }
  return true;
}

/** 资金流：至少有一种净额口径；金额与占比有值时必须有限。 */
export function validateMarketCapitalFlow(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (data['basis'] !== undefined && data['basis'] !== 'main' && data['basis'] !== 'net') {
    return 'basis 不是 main/net';
  }
  if (!Array.isArray(data['rows'])) return 'rows 不是数组';
  for (const row of data['rows']) {
    if (!isRecord(row)) return 'rows 的元素不是对象';
    if (!isText(row['ticker'])) return 'row.ticker 不是字符串';
    if (!isText(row['name'])) return 'row.name 不是字符串';
    for (const key of ['price', 'changePct'] as const) {
      if (!isNumber(row[key])) return `row.${key} 不是有限数`;
    }
    if (!isNumber(row['mainNet']) && !isNumber(row['netAmount'])) return 'row 缺少净额';
    for (const key of ['mainNet', 'mainPct', 'netAmount', 'netPct'] as const) {
      const problem = optionalNumber(row, key);
      if (problem !== true) return problem;
    }
  }
  return true;
}

/** 行情页直连卡片迁入的场景。 */
export const LIVE_SCENES: readonly SceneDeclaration[] = [
  {
    id: SCENE_MARKET_HEADLINES,
    version: LIVE_SCENE_VERSION,
    title: scenePath('global', { zh: '要闻', en: 'Headlines' }),
    validate: validateMarketNews,
    order: ['eastmoney:headlines', 'sina:news-roll'],
  },
  {
    id: SCENE_MARKET_FLASH,
    version: LIVE_SCENE_VERSION,
    title: scenePath('global', { zh: '7×24 快讯', en: '7×24 wire' }),
    validate: validateMarketNews,
    order: ['eastmoney:flash', 'sina:news-roll'],
  },
  {
    id: SCENE_MARKET_HOTSPOTS,
    version: LIVE_SCENE_VERSION,
    title: scenePath('a-share', { zh: '板块热点', en: 'Sector hotspots' }),
    validate: validateMarketHotspots,
    order: ['eastmoney:hotspots', 'sina:sector-boards', 'sina:concept-boards'],
  },
  {
    id: SCENE_MARKET_HOT_SECTORS,
    version: LIVE_SCENE_VERSION,
    title: scenePath('a-share', { zh: '热门板块', en: 'Hot sectors' }),
    validate: validateMarketHotSectors,
    order: ['eastmoney:hot-sectors', 'sina:sector-boards'],
  },
  {
    id: SCENE_MARKET_TURNOVER,
    version: LIVE_SCENE_VERSION,
    title: scenePath('a-share', { zh: '成交趋势', en: 'Turnover trend' }),
    validate: validateMarketTurnover,
    order: ['tencent:turnover', 'eastmoney:turnover'],
  },
  {
    id: SCENE_MARKET_CAPITAL_FLOW,
    version: LIVE_SCENE_VERSION,
    title: scenePath('a-share', { zh: '资金流', en: 'Fund flow' }),
    validate: validateMarketCapitalFlow,
    order: ['eastmoney:capital-flow', 'sina:a-share-inflow'],
  },
];
