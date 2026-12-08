// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 昨日涨停今日平均表现：昨日涨停池的等权平均涨跌幅与晋级情况。
 *
 * 东财的涨停四池本来就有完整的昨日涨停行（`eastmoney:limit-pools` 在截断前算
 * `promoted`），这里只把同一批行折成一个数：页面上的「昨日涨停表现 −2.02%」看的是
 * 全部昨日涨停，不受 `limit` 返回行数影响。
 *
 * @module dsh-invest-market/shared/limit-up-review-scene
 */

import type { SceneDeclaration } from 'dsh-invest';
import { scenePath } from './scene-title.ts';
import { isNumber, isRecord, isText, type Verdict } from './scene-validate.ts';

/** 场景 id。 */
export const SCENE_LIMIT_UP_REVIEW = 'market:a-share-limit-up-review';

/** 场景版本；载荷形状变化时 +1。 */
export const LIMIT_UP_REVIEW_SCENE_VERSION = 1;

/** `market:a-share-limit-up-review` 的载荷。 */
export interface LimitUpReviewPayload {
  /** 交易日 `YYYY-MM-DD`。 */
  readonly date: string;
  /** 昨日涨停只数。 */
  readonly count: number;
  /** 今日仍涨停的只数。 */
  readonly promoted: number;
  /** 晋级率（百分数）；没有样本时缺席。 */
  readonly promotionPct?: number;
  /** 今日平均涨跌幅（百分数，等权）；没有样本时缺席。 */
  readonly avgChangePct?: number;
  /** 今日涨跌幅中位数（百分数）；没有样本时缺席。 */
  readonly medianChangePct?: number;
  readonly up: number;
  readonly down: number;
  readonly flat: number;
}

/**
 * 校验：日期与计数必需，其余指标有值必须是有限数。
 * @param data - 场景载荷。
 * @returns 通过或失败原因。
 */
export function validateLimitUpReview(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  if (!isText(data['date'])) return 'date 不是字符串';
  for (const field of ['count', 'promoted', 'up', 'down', 'flat'] as const) {
    if (!isNumber(data[field])) return `${field} 不是有限数`;
  }
  for (const field of ['promotionPct', 'avgChangePct', 'medianChangePct'] as const) {
    if (data[field] !== undefined && !isNumber(data[field])) return `${field} 不是有限数`;
  }
  return true;
}

/** 行情页 A 股「昨日涨停表现」。 */
export const LIMIT_UP_REVIEW_SCENES: readonly SceneDeclaration[] = [
  {
    id: SCENE_LIMIT_UP_REVIEW,
    version: LIMIT_UP_REVIEW_SCENE_VERSION,
    title: scenePath('a-share', { zh: '昨日涨停表现', en: 'Yesterday limit-up performance' }),
    validate: validateLimitUpReview,
    order: ['eastmoney:limit-pools'],
    minIntervalMs: 60_000,
    // 涨停四池一次取回，按最慢的池子算预算。
    budgetMs: 8_000,
  },
];
