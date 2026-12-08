// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 行情页各分类面的场景声明。
 *
 * 这里放「页面上一块板」的槽位：分时、涨停四池、板块资金流、期货/黄金快照、
 * 加密总览、港美涨跌榜。原来它们都按 dataset id 直连，单源也一样；现在统一走
 * 场景，单源只是候选只有一个，换源/熔断/降级的记账与多源完全一致。
 *
 * @module dsh-invest-market/shared/surface-scenes
 */

import type { SceneDeclaration } from 'dsh-invest';
import { validateOverseasPayload } from './board-scenes.ts';
import { scenePath } from './scene-title.ts';

/** A 股指数分时（画进指数卡）。 */
export const SCENE_INTRADAY_TRENDS = 'market:intraday-trends';
/** 涨停四池 + 打板情绪。 */
export const SCENE_LIMIT_POOLS = 'market:limit-pools';
/** 板块资金流（行业 / 概念 / 地域 × 今日 / 5 日 / 10 日）。 */
export const SCENE_SECTOR_FLOW = 'market:sector-flow';
/** 期货快照（股指 / 国债 / 商品主连 / 外盘）。 */
export const SCENE_FUTURES = 'market:futures';
/** 黄金快照（伦敦/纽约/上海金银 + 场内基金）。 */
export const SCENE_METALS = 'market:metals';
/** 加密市场总览。 */
export const SCENE_CRYPTO_GLOBAL = 'market:crypto-global';
/** 港股涨跌榜。 */
export const SCENE_HK_MOVERS = 'market:hk-movers';
/** 美股涨跌榜。 */
export const SCENE_US_MOVERS = 'market:us-movers';

/** 场景版本；载荷形状变化时 +1。 */
export const SURFACE_SCENE_VERSION = 1;

type Verdict = true | string;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function optionalNumber(record: Record<string, unknown>, key: string): Verdict {
  const value = record[key];
  return value === undefined || isNumber(value) ? true : `${key} 不是有限数`;
}

/** 一行的 code/name 是字符串。 */
function checkLabelledRow(row: unknown): Verdict {
  if (!isRecord(row)) return 'rows 的元素不是对象';
  if (!isText(row['code'])) return 'row.code 不是字符串';
  if (!isText(row['name'])) return 'row.name 不是字符串';
  return true;
}

/** `market:intraday-trends`：`series` 每条有 id / previousClose / points。 */
export function validateIntradayTrends(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (!Array.isArray(data['series'])) return 'series 不是数组';
  if (!Array.isArray(data['unavailable'])) return 'unavailable 不是数组';
  for (const series of data['series']) {
    if (!isRecord(series)) return 'series 的元素不是对象';
    if (!isText(series['id'])) return 'series.id 不是字符串';
    if (!isNumber(series['previousClose'])) return 'series.previousClose 不是有限数';
    if (!Array.isArray(series['points'])) return 'series.points 不是数组';
    for (const point of series['points']) {
      if (!isRecord(point)) return 'point 不是对象';
      if (!isText(point['time'])) return 'point.time 不是字符串';
      if (!isNumber(point['price'])) return 'point.price 不是有限数';
      if (!isNumber(point['averagePrice'])) return 'point.averagePrice 不是有限数';
    }
  }
  return true;
}

/** `market:limit-pools`：四池计数 + 情绪（ladder 的家数）。 */
export function validateLimitPools(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (!isText(data['date'])) return 'date 不是字符串';
  for (const key of ['limitUp', 'broken', 'limitDown'] as const) {
    const pool = data[key];
    if (!isRecord(pool)) return `${key} 不是对象`;
    if (!isNumber(pool['count'])) return `${key}.count 不是有限数`;
  }
  const yesterday = data['yesterday'];
  if (!isRecord(yesterday)) return 'yesterday 不是对象';
  if (!isNumber(yesterday['count'])) return 'yesterday.count 不是有限数';
  if (!isNumber(yesterday['promoted'])) return 'yesterday.promoted 不是有限数';
  const sentiment = data['sentiment'];
  if (!isRecord(sentiment)) return 'sentiment 不是对象';
  if (!isNumber(sentiment['maxStreak'])) return 'sentiment.maxStreak 不是有限数';
  const ladder = sentiment['ladder'];
  if (!isRecord(ladder)) return 'sentiment.ladder 不是对象';
  for (const value of Object.values(ladder)) {
    if (!isNumber(value)) return 'sentiment.ladder 的值不是有限数';
  }
  for (const key of ['breakRatePct', 'promotionPct'] as const) {
    const problem = optionalNumber(sentiment, key);
    if (problem !== true) return `sentiment.${problem}`;
  }
  return true;
}

/** `market:sector-flow`：口径 + 每行代码/名称。 */
export function validateSectorFlow(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (data['boardType'] !== 'industry' && data['boardType'] !== 'concept' && data['boardType'] !== 'region') {
    return 'boardType 不是 industry/concept/region';
  }
  if (data['period'] !== 'today' && data['period'] !== '5d' && data['period'] !== '10d') {
    return 'period 不是 today/5d/10d';
  }
  if (!Array.isArray(data['rows'])) return 'rows 不是数组';
  for (const row of data['rows']) {
    const verdict = checkLabelledRow(row);
    if (verdict !== true) return verdict;
    if (!isRecord(row)) continue;
    for (const key of ['changePct', 'mainNet', 'mainPct'] as const) {
      const problem = optionalNumber(row, key);
      if (problem !== true) return problem;
    }
  }
  return true;
}

/** `market:crypto-global`：五个总览数。 */
export function validateCryptoGlobal(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  for (const key of ['totalMarketCapUsd', 'totalVolumeUsd', 'btcDominancePct', 'marketCapChangePct24h', 'activeCoins'] as const) {
    if (!isNumber(data[key])) return `${key} 不是有限数`;
  }
  return true;
}

/** `market:hk-movers` / `market:us-movers`：涨跌两组 + 本次缺的组。 */
export function validateOverseasMovers(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  for (const group of ['gainers', 'losers'] as const) {
    const rows = data[group];
    if (!Array.isArray(rows)) return `${group} 不是数组`;
    for (const row of rows) {
      const verdict = checkLabelledRow(row);
      if (verdict !== true) return verdict;
      if (!isRecord(row)) continue;
      for (const key of ['price', 'changePct'] as const) {
        if (!isNumber(row[key])) return `row.${key} 不是有限数`;
      }
    }
  }
  if (!Array.isArray(data['unavailable'])) return 'unavailable 不是数组';
  return true;
}

/** 行情页分类面的场景声明。 */
export const SURFACE_SCENES: readonly SceneDeclaration[] = [
  {
    id: SCENE_INTRADAY_TRENDS,
    version: SURFACE_SCENE_VERSION,
    title: scenePath('a-share', { zh: '指数分时', en: 'Index intraday' }),
    validate: validateIntradayTrends,
    // 四条分时是四个并行上游；2s 的默认预算在慢网/限流下会先判超时。
    budgetMs: 8_000,
  },
  {
    id: SCENE_LIMIT_POOLS,
    version: SURFACE_SCENE_VERSION,
    title: scenePath('a-share', { zh: '涨停四池', en: 'Limit pools' }),
    validate: validateLimitPools,
    // 四个池子一次取回，按最慢的那个算预算。
    budgetMs: 8_000,
  },
  {
    id: SCENE_SECTOR_FLOW,
    version: SURFACE_SCENE_VERSION,
    title: scenePath('a-share', { zh: '板块资金流', en: 'Sector fund flow' }),
    validate: validateSectorFlow,
    budgetMs: 5_000,
  },
  {
    id: SCENE_FUTURES,
    version: SURFACE_SCENE_VERSION,
    title: scenePath('global', { zh: '期货快照', en: 'Futures snapshot' }),
    validate: validateOverseasPayload,
    budgetMs: 5_000,
  },
  {
    id: SCENE_METALS,
    version: SURFACE_SCENE_VERSION,
    title: scenePath('gold', { zh: '黄金快照', en: 'Metals snapshot' }),
    validate: validateOverseasPayload,
    budgetMs: 5_000,
  },
  {
    id: SCENE_CRYPTO_GLOBAL,
    version: SURFACE_SCENE_VERSION,
    title: scenePath('crypto', { zh: '加密市场总览', en: 'Crypto market overview' }),
    validate: validateCryptoGlobal,
  },
  {
    id: SCENE_HK_MOVERS,
    version: SURFACE_SCENE_VERSION,
    title: scenePath('hk', { zh: '港股涨跌榜', en: 'Hong Kong movers' }),
    validate: validateOverseasMovers,
  },
  {
    id: SCENE_US_MOVERS,
    version: SURFACE_SCENE_VERSION,
    title: scenePath('us', { zh: '美股涨跌榜', en: 'US movers' }),
    validate: validateOverseasMovers,
  },
];
