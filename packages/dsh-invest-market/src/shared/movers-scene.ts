// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * A 股「个股四榜」场景：东财四榜 + 新浪涨幅榜。
 *
 * 东财与新浪的载荷形状不同：东财一个 dataset 给四张榜，新浪只给涨幅榜。场景契约
 * 由应用拥有，绑定把新浪映射成同一形状，另三榜标 `unavailable`；界面据此画重试
 * 入口，不把「这家源没有」画成「今天没有数据」。
 *
 * @module dsh-invest-market/shared/movers-scene
 */

import type { SceneDeclaration } from 'dsh-invest';
import { scenePath } from './scene-title.ts';
import { isNumber, isRecord, isText } from './scene-validate.ts';

/** A 股个股四榜。 */
export const SCENE_A_SHARE_MOVERS = 'market:a-share-movers';

/** 场景版本；载荷形状变化时 +1。 */
export const MOVERS_SCENE_VERSION = 1;

/** 四个榜单。 */
export const MOVER_SECTIONS = ['gainers', 'losers', 'netInflow', 'netOutflow'] as const;

/** 一个榜单。 */
export type MoverSection = (typeof MOVER_SECTIONS)[number];

/** 榜单的一行。 */
export interface MoverRow {
  readonly ticker: string;
  readonly name: string;
  readonly price: number;
  /** 百分数：`3.5` 表示 +3.5%。 */
  readonly changePct: number;
  /** 主力净流入（元）；涨跌幅榜可能没有。 */
  readonly netInflow?: number;
}

/** `market:a-share-movers` 的载荷。 */
export interface MoversPayload {
  readonly gainers: readonly MoverRow[];
  readonly losers: readonly MoverRow[];
  readonly netInflow: readonly MoverRow[];
  readonly netOutflow: readonly MoverRow[];
  /** 这次没取到的榜（其余照常返回）。 */
  readonly unavailable: readonly MoverSection[];
}

/** 校验一个榜单的行。 */
function validateRows(rows: unknown): true | string {
  if (!Array.isArray(rows)) return 'rows 不是数组';
  for (const row of rows) {
    if (!isRecord(row)) return 'rows 的元素不是对象';
    if (!isText(row['ticker'])) return 'row.ticker 不是字符串';
    if (!isText(row['name'])) return 'row.name 不是字符串';
    for (const field of ['price', 'changePct'] as const) {
      if (!isNumber(row[field])) return `row.${field} 不是有限数`;
    }
    if (row['netInflow'] !== undefined && !isNumber(row['netInflow'])) return 'row.netInflow 不是有限数';
  }
  return true;
}

/**
 * 校验载荷。
 * @param data - 场景载荷。
 * @returns `true` 或失败原因。
 */
export function validateMoversPayload(data: unknown): true | string {
  if (!isRecord(data)) return '载荷不是对象';
  for (const section of MOVER_SECTIONS) {
    const verdict = validateRows(data[section]);
    if (verdict !== true) return `${section}: ${verdict}`;
  }
  if (data['unavailable'] !== undefined) {
    if (!Array.isArray(data['unavailable'])) return 'unavailable 不是数组';
    for (const section of data['unavailable']) {
      if (typeof section !== 'string' || !(MOVER_SECTIONS as readonly string[]).includes(section)) {
        return 'unavailable 的元素不是合法榜名';
      }
    }
  }
  return true;
}

/** 东财结构化四榜在前；新浪只供涨幅榜，作为部分兜底。 */
export const MOVERS_SCENES: readonly SceneDeclaration[] = [
  {
    id: SCENE_A_SHARE_MOVERS,
    version: MOVERS_SCENE_VERSION,
    title: scenePath('a-share', { zh: '个股涨跌与资金榜', en: 'Stock movers and fund flows' }),
    validate: validateMoversPayload,
    order: ['eastmoney:a-share-movers', 'sina:a-share-movers'],
  },
];
