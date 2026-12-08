// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 行情页「单源板」的场景声明：全球指数、港股、美股、ETF 榜、可转债榜。
 *
 * 与 `shared/scenes.ts` 里的第一批场景分开放，因为这些板的载荷是**位置无关的
 * 横截面**（`quotes` / `rows`），换源时 id 表由应用拥有，provider 只做映射。
 *
 * 版本与第一批一样是 1；改载荷形状要同时升 `version` 与各 provider 的绑定。
 *
 * @module dsh-invest-market/shared/board-scenes
 */

import type { SceneDeclaration } from 'dsh-invest';
import { scenePath } from './scene-title.ts';
import { isNumber, isRecord, isText, type Verdict } from './scene-validate.ts';

/** 全球指数九格。 */
export const SCENE_WORLD_INDICES = 'market:world-indices';
/** 港股十五行。 */
export const SCENE_HK_QUOTES = 'market:hk-quotes';
/** 美股十五行。 */
export const SCENE_US_QUOTES = 'market:us-quotes';
/** 场内 ETF 三榜（`{ limit, sort }`）。 */
export const SCENE_ETF_RANKING = 'market:etf-ranking';
/** 可转债三榜（`{ limit, sort }`）。 */
export const SCENE_CONVERTIBLE_RANKING = 'market:convertible-ranking';

/** 场景版本；形状变化时 +1。 */
export const BOARD_SCENE_VERSION = 1;

/** 一份海外快照的一行（`sina:hk` / `sina:us` / `sina:world-indices` 与腾讯快照同形）。 */
export interface OverseasQuote {
  readonly id: string;
  readonly price: number;
  readonly previousClose: number | null;
  readonly open: number | null;
  readonly high: number | null;
  readonly low: number | null;
  readonly change: number;
  /** 百分数：`-1.89` 表示 −1.89%。 */
  readonly changePct: number;
  readonly marketTime?: string;
}

/** 海外快照的载荷。 */
export interface OverseasPayload {
  readonly quotes: readonly OverseasQuote[];
  /** 这次没取到的 id；不是故障。 */
  readonly unavailable: readonly string[];
}

/** 榜单的一行（ETF / 可转债）。 */
export interface RankingRow {
  readonly code: string;
  readonly name: string;
  readonly price: number;
  readonly change?: number;
  readonly changePct: number;
  readonly amount?: number;
  readonly volume?: number;
  readonly market?: number;
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
}

/** 榜单的载荷。 */
export interface RankingPayload {
  readonly rows: readonly RankingRow[];
}

/** 校验结果。 */

/** 海外快照：`quotes` 每行必有 id/price/change/changePct，可选格有值必须是有限数。 */
export function validateOverseasPayload(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (!Array.isArray(data['quotes'])) return 'quotes 不是数组';
  if (data['unavailable'] !== undefined) {
    if (!Array.isArray(data['unavailable'])) return 'unavailable 不是数组';
    for (const id of data['unavailable']) {
      if (!isText(id)) return 'unavailable 的元素不是字符串';
    }
  }
  for (const quote of data['quotes']) {
    if (!isRecord(quote)) return 'quotes 的元素不是对象';
    if (!isText(quote['id'])) return 'quote.id 不是字符串';
    for (const field of ['price', 'change', 'changePct'] as const) {
      if (!isNumber(quote[field])) return `quote.${field} 不是有限数`;
    }
    for (const field of ['previousClose', 'open', 'high', 'low'] as const) {
      const value = quote[field];
      if (value !== null && value !== undefined && !isNumber(value)) {
        return `quote.${field} 不是有限数`;
      }
    }
  }
  return true;
}

/** 榜单：`rows` 每行必有 code/name/price/changePct，可选格有值必须是有限数。 */
export function validateRankingPayload(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (!Array.isArray(data['rows'])) return 'rows 不是数组';
  for (const row of data['rows']) {
    if (!isRecord(row)) return 'rows 的元素不是对象';
    if (!isText(row['code'])) return 'row.code 不是字符串';
    if (!isText(row['name'])) return 'row.name 不是字符串';
    for (const field of ['price', 'changePct'] as const) {
      if (!isNumber(row[field])) return `row.${field} 不是有限数`;
    }
    for (const field of ['change', 'amount', 'volume', 'market', 'open', 'high', 'low'] as const) {
      const value = row[field];
      if (value !== undefined && !isNumber(value)) return `row.${field} 不是有限数`;
    }
  }
  return true;
}

/**
 * 五张板的场景声明。
 *
 * `order` 是「先验顺序」：原主源在前，第二家只在失败时接。ETF / 可转债的参数是
 * `{ limit, sort }`，两家 dataset 必须接受同一套参数。
 */
export const BOARD_SCENES: readonly SceneDeclaration[] = [
  {
    id: SCENE_WORLD_INDICES,
    version: BOARD_SCENE_VERSION,
    title: scenePath('global', { zh: '全球指数九格', en: 'World indices' }),
    validate: validateOverseasPayload,
    order: ['sina:world-indices', 'eastmoney:world-indices'],
  },
  {
    id: SCENE_HK_QUOTES,
    version: BOARD_SCENE_VERSION,
    title: scenePath('hk', { zh: '港股快照', en: 'Hong Kong snapshot' }),
    validate: validateOverseasPayload,
    order: ['sina:hk', 'tencent:hk-snapshot'],
  },
  {
    id: SCENE_US_QUOTES,
    version: BOARD_SCENE_VERSION,
    title: scenePath('us', { zh: '美股快照', en: 'US snapshot' }),
    validate: validateOverseasPayload,
    order: ['sina:us', 'tencent:us-snapshot'],
  },
  {
    id: SCENE_ETF_RANKING,
    version: BOARD_SCENE_VERSION,
    title: scenePath('etf', { zh: 'ETF 榜单', en: 'ETF ranking' }),
    validate: validateRankingPayload,
    order: ['eastmoney:etf-quotes', 'sina:etf-quotes'],
  },
  {
    id: SCENE_CONVERTIBLE_RANKING,
    version: BOARD_SCENE_VERSION,
    title: scenePath('convertible', { zh: '可转债榜单', en: 'Convertible bond ranking' }),
    validate: validateRankingPayload,
    order: ['sina:convertibles', 'eastmoney:convertible-quotes'],
  },
];
