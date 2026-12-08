// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * A 股全市场（沪深京）涨跌分布：按涨跌幅分档的家数。
 *
 * 分档是应用契约的一部分：界面只按 id 画柱，不再自己算边界。边界写死在这里，
 * 上游换源时只换 counts，不动标签。
 *
 * @module dsh-invest-market/shared/distribution-scene
 */

import type { SceneDeclaration } from 'dsh-invest';
import { scenePath } from './scene-title.ts';
import { isNumber, isRecord, isText, type Verdict } from './scene-validate.ts';

/** 场景 id。 */
export const SCENE_DISTRIBUTION = 'market:a-share-distribution';

/** 场景版本；载荷形状变化时 +1。 */
export const DISTRIBUTION_SCENE_VERSION = 1;

/**
 * 分档 id（左开右闭，首档含下边界、末档含上边界）。
 *
 * | id | 区间 |
 * |---|---|
 * | `down9` | ≤ −9% |
 * | `down7` | (−9%, −7%] |
 * | `down5` | (−7%, −5%] |
 * | `down3` | (−5%, −3%] |
 * | `down1` | (−3%, −1%] |
 * | `down0` | (−1%, 0) |
 * | `flat` | 0 |
 * | `up0` | (0, 1%] |
 * | `up1` | (1%, 3%] |
 * | `up3` | (3%, 5%] |
 * | `up5` | (5%, 7%] |
 * | `up7` | (7%, 9%] |
 * | `up9` | > 9% |
 */
export const DISTRIBUTION_BUCKET_IDS = [
  'down9', 'down7', 'down5', 'down3', 'down1', 'down0',
  'flat',
  'up0', 'up1', 'up3', 'up5', 'up7', 'up9',
] as const;

/** 一个分档。 */
export type DistributionBucketId = (typeof DISTRIBUTION_BUCKET_IDS)[number];

/** 一档的家数。 */
export interface DistributionBucket {
  readonly id: DistributionBucketId;
  readonly count: number;
}

/** `market:a-share-distribution` 的载荷。 */
export interface DistributionPayload {
  /** 参与统计的标的数（停牌/无涨跌幅的不计）。 */
  readonly total: number;
  readonly rising: number;
  readonly falling: number;
  readonly flat: number;
  /** 按 {@link DISTRIBUTION_BUCKET_IDS} 的顺序；13 档一个不少。 */
  readonly buckets: readonly DistributionBucket[];
}

/**
 * 校验：13 档齐全、计数非负、三面之和与总数一致。
 * @param data - 场景载荷。
 * @returns 通过或失败原因。
 */
export function validateDistribution(data: unknown): Verdict {
  if (!isRecord(data)) return '载荷不是对象';
  const total = data['total'];
  const rising = data['rising'];
  const falling = data['falling'];
  const flat = data['flat'];
  if (!isNumber(total) || !isNumber(rising) || !isNumber(falling) || !isNumber(flat)) {
    return 'total/rising/falling/flat 里有非有限数';
  }
  if (total < 0 || rising < 0 || falling < 0 || flat < 0) return '计数不能为负';
  if (!Array.isArray(data['buckets'])) return 'buckets 不是数组';
  if (data['buckets'].length !== DISTRIBUTION_BUCKET_IDS.length) return 'buckets 档数不对';
  let sum = 0;
  for (let index = 0; index < DISTRIBUTION_BUCKET_IDS.length; index += 1) {
    const bucket = data['buckets'][index] as unknown;
    const expected = DISTRIBUTION_BUCKET_IDS[index]!;
    if (!isRecord(bucket)) return 'buckets 的元素不是对象';
    if (!isText(bucket['id'])) return 'bucket.id 不是字符串';
    if (bucket['id'] !== expected) return `bucket[${index}] 的 id 应为 ${expected}`;
    const count = bucket['count'];
    if (!isNumber(count)) return `bucket.${expected}.count 不是有限数`;
    if (count < 0) return `bucket.${expected}.count 不能为负`;
    sum += count;
  }
  if (sum !== total) return 'buckets 的计数之和与 total 不一致';
  if (rising + falling + flat !== total) return 'rising/falling/flat 之和与 total 不一致';
  return true;
}

/** 行情页 A 股「全市场涨跌分布」。 */
export const DISTRIBUTION_SCENES: readonly SceneDeclaration[] = [
  {
    id: SCENE_DISTRIBUTION,
    version: DISTRIBUTION_SCENE_VERSION,
    title: scenePath('a-share', { zh: '全市场涨跌分布', en: 'Market advance/decline distribution' }),
    validate: validateDistribution,
    order: ['eastmoney:distribution'],
    minIntervalMs: 60_000,
    // 一次 clist 取全市场（约 5900 行），2s 的默认预算不够。
    budgetMs: 8_000,
  },
];
