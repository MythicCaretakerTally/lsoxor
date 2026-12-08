// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * A 股「两融」场景：某交易日的融资/融券明细。
 *
 * 现在只有上交所官方一手口径（深交所站点本机不可达），但契约按「多交易所可各自自荐」
 * 设计：`supports` 按交易所分流，`order` 里深交所的官方源接上后直接成为第二候选。
 *
 * @module dsh-invest-market/shared/margin-scene
 */

import type { SceneDeclaration } from 'dsh-invest';
import { scenePath } from './scene-title.ts';

/** A 股两融明细。 */
export const SCENE_MARGIN = 'market:a-share-margin';

/** 场景版本；载荷形状变化时 +1。 */
export const MARGIN_SCENE_VERSION = 1;

/** 一行。 */
export interface MarginRow {
  /** 6 位代码。 */
  readonly ticker: string;
  readonly name: string;
  /** 融资余额（元）。 */
  readonly marginBalance: number;
  /** 融资买入额（元）。 */
  readonly marginBuy?: number;
  /** 融券余额（元）；交易所不披露时不出现。 */
  readonly shortBalance?: number;
}

/** `market:a-share-margin` 的载荷。 */
export interface MarginPayload {
  /** 实际数据的交易日 `YYYY-MM-DD`。 */
  readonly date: string;
  readonly rows: readonly MarginRow[];
}

/** 校验：`date` 非空、`rows` 每行 ticker/name + 有限数的融资余额。 */
export function validateMargin(data: unknown): true | string {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return '载荷不是对象';
  const payload = data as Record<string, unknown>;
  if (typeof payload['date'] !== 'string' || payload['date'].trim() === '') return 'date 不是字符串';
  if (!Array.isArray(payload['rows'])) return 'rows 不是数组';
  for (const row of payload['rows']) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) return 'rows 的元素不是对象';
    const one = row as Record<string, unknown>;
    if (typeof one['ticker'] !== 'string' || one['ticker'].trim() === '') return 'row.ticker 不是字符串';
    if (typeof one['name'] !== 'string' || one['name'].trim() === '') return 'row.name 不是字符串';
    for (const field of ['marginBalance', 'marginBuy', 'shortBalance'] as const) {
      const value = one[field];
      if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
        return `row.${field} 不是有限数`;
      }
    }
    if (typeof one['marginBalance'] !== 'number' || !Number.isFinite(one['marginBalance'])) {
      return 'row.marginBalance 不是有限数';
    }
  }
  return true;
}

/** 交易所官方一手口径在前；深交所官方源接上后加在这里。 */
export const MARGIN_SCENES: readonly SceneDeclaration[] = [
  {
    id: SCENE_MARGIN,
    version: MARGIN_SCENE_VERSION,
    title: scenePath('a-share', { zh: '两融明细', en: 'Margin trading' }),
    validate: validateMargin,
    // 上交所官方一手；东财 datacenter 覆盖沪深全市场，作为第二家。
    order: ['sse:margin-trading', 'eastmoney:margin-trading'],
  },
];
