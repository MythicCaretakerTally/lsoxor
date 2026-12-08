/**
 * A 股大小盘对比：四个规模指数的同刻涨跌幅。
 *
 * 规模口径写死：沪深300（大盘）/ 中证500（中盘）/ 中证1000（小盘）/ 国证2000（微盘）。
 * 换源时只换 ticker 背后的行情，不改这四档的含义 —— 「小盘股更弱」这类判断由界面
 * 用 `large` 与 `small` 的差自己下，provider 不替它下结论。
 *
 * @module dsh-invest-market/shared/size-scene
 */

import type { SceneDeclaration } from 'dsh-invest';
import { scenePath } from './scene-title.ts';
import { isNumber, isRecord, isText, type Verdict } from './scene-validate.ts';

/** 场景 id。 */
export const SCENE_SIZE_STYLE = 'market:a-share-size';

/** 场景版本；载荷形状变化时 +1。 */
export const SIZE_STYLE_SCENE_VERSION = 1;

/** 四个规模档。 */
export const SIZE_INDEX_IDS = ['large', 'mid', 'small', 'micro'] as const;

/** 一个规模档。 */
export type SizeIndexId = (typeof SIZE_INDEX_IDS)[number];

/** 一格规模指数。 */
export interface SizeIndexQuote {
  readonly id: SizeIndexId;
  /** 行情代码（`sh000300` / `000300` 由 provider 的口径决定，界面不解析）。 */
  readonly ticker: string;
  readonly price: number;
  /** 百分数：`-1.2` 表示 −1.2%。 */
  readonly changePct: number;
}

/** `market:a-share-size` 的载荷。 */
export interface SizeStylePayload {
  readonly quotes: readonly SizeIndexQuote[];
  /** 这一帧没取到的档；其余档照常返回。 */
  readonly unavailable: readonly SizeIndexId[];
}

/**
 * 校验：每格要有 id / ticker / price / changePct。
 * @param data - 场景载荷。
 * @returns 通过或失败原因。
 */
export function validateSizeStyle(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (!Array.isArray(data['quotes'])) return 'quotes 不是数组';
  if (!Array.isArray(data['unavailable'])) return 'unavailable 不是数组';
  const seen = new Set<string>();
  for (const quote of data['quotes']) {
    if (!isRecord(quote)) return 'quotes 的元素不是对象';
    if (!isText(quote['id'])) return 'quote.id 不是字符串';
    if (!(SIZE_INDEX_IDS as readonly string[]).includes(quote['id'])) return 'quote.id 不认识';
    if (seen.has(quote['id'])) return 'quotes 里有重复的 id';
    seen.add(quote['id']);
    if (!isText(quote['ticker'])) return 'quote.ticker 不是字符串';
    if (!isNumber(quote['price'])) return 'quote.price 不是有限数';
    if (!isNumber(quote['changePct'])) return 'quote.changePct 不是有限数';
  }
  return true;
}

/** 行情页 A 股「大小盘对比」；腾讯优先，东财兜底。 */
export const SIZE_STYLE_SCENES: readonly SceneDeclaration[] = [
  {
    id: SCENE_SIZE_STYLE,
    version: SIZE_STYLE_SCENE_VERSION,
    title: scenePath('a-share', { zh: '大小盘对比', en: 'Large vs small caps' }),
    validate: validateSizeStyle,
    order: ['tencent:size-style', 'eastmoney:size-style'],
    minIntervalMs: 10_000,
    budgetMs: 5_000,
  },
];
