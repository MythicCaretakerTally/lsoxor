// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * A 股「涨停池」场景：东财结构化口径 + 同花顺涨停揭秘。
 *
 * 两家的形状差得远：东财给 `{count, rows}`，连板是**数字**、原因是行业板块名；
 * 同花顺给 `{date, stats, rows}`，连板是**字符串**（`2天2板`）、另有封单额与板型。
 * 场景契约只要求 `ticker`/`name`，连板写成联合类型 —— 缺的列界面留空，不编 0。
 *
 * @module dsh-invest-market/shared/limit-up-scene
 */

import type { SceneDeclaration } from 'dsh-invest';
import { scenePath } from './scene-title.ts';

/** A 股涨停池。 */
export const SCENE_LIMIT_UP = 'market:a-share-limit-up';

/** 场景版本；载荷形状变化时 +1。 */
export const LIMIT_UP_SCENE_VERSION = 1;

/** 一行。 */
export interface LimitUpRow {
  readonly ticker: string;
  readonly name: string;
  readonly price?: number;
  readonly changePct?: number;
  /** 连板：东财给数字（3 = 三连板），同花顺给原文（`2天2板`）。 */
  readonly streak?: number | string;
  /** 首次封板时间 `HH:MM:SS`。 */
  readonly time?: string;
  readonly reason?: string;
  readonly industry?: string;
  /** 封单额（元）；东财没有这个字段。 */
  readonly sealAmount?: number;
  /** 板型（`换手板` / `一字板` / `T字板`），同花顺独有。 */
  readonly boardType?: string;
}

/** `market:a-share-limit-up` 的载荷。 */
export interface LimitUpPayload {
  /** 交易日；东财的 `eastmoney:limit-up` 不带日期。 */
  readonly date?: string;
  /** 当日涨停总只数（可能大于 `rows.length`）。 */
  readonly count?: number;
  readonly rows: readonly LimitUpRow[];
}

/** 校验：`rows` 每行 ticker/name；可选数值有限、连板是数字或字符串。 */
export function validateLimitUp(data: unknown): true | string {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return '载荷不是对象';
  const payload = data as Record<string, unknown>;
  if (payload['date'] !== undefined && typeof payload['date'] !== 'string') return 'date 不是字符串';
  if (payload['count'] !== undefined
    && (typeof payload['count'] !== 'number' || !Number.isFinite(payload['count']))) {
    return 'count 不是有限数';
  }
  if (!Array.isArray(payload['rows'])) return 'rows 不是数组';
  for (const row of payload['rows']) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) return 'rows 的元素不是对象';
    const one = row as Record<string, unknown>;
    if (typeof one['ticker'] !== 'string' || one['ticker'].trim() === '') return 'row.ticker 不是字符串';
    if (typeof one['name'] !== 'string' || one['name'].trim() === '') return 'row.name 不是字符串';
    for (const field of ['price', 'changePct', 'sealAmount'] as const) {
      const value = one[field];
      if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
        return `row.${field} 不是有限数`;
      }
    }
    for (const field of ['time', 'reason', 'industry', 'boardType'] as const) {
      const value = one[field];
      if (value !== undefined && typeof value !== 'string') return `row.${field} 不是字符串`;
    }
    const streak = one['streak'];
    if (streak !== undefined && typeof streak !== 'number' && typeof streak !== 'string') {
      return 'row.streak 不是数字或字符串';
    }
  }
  return true;
}

/** 东财结构化口径在前（有涨跌幅与封板时间），同花顺的题材归因在后。 */
export const LIMIT_UP_SCENES: readonly SceneDeclaration[] = [
  {
    id: SCENE_LIMIT_UP,
    version: LIMIT_UP_SCENE_VERSION,
    title: scenePath('a-share', { zh: '涨停池', en: 'Limit-up pool' }),
    validate: validateLimitUp,
    order: ['eastmoney:limit-up', 'ths:limit-up'],
  },
];
