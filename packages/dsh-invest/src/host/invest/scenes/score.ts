// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 场景打分的纯函数。
 *
 * 输入只有样本与时钟，没有注册表、数据库或网络 —— 于是“为什么这次是它”可以被
 * 精确重放：同一批样本永远得到同一个 utility。持久化与选择策略分别在 `stats` /
 * `select` 里。
 *
 * @module dsh-invest/host/invest/scenes/score
 */

import { isNeutralSceneCode, type SceneSample } from '../../../shared/invest/scene.ts';

export type { SceneSample } from '../../../shared/invest/scene.ts';

/** 打分窗口：最近多少条样本。 */
export const SCENE_WINDOW_N = 40;

/** 样本参与打分的最大年龄；更老的样本只保留在库里供诊断。 */
export const SCENE_SAMPLE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1_000;

/** 可靠度的 Beta 先验（成功 +2、失败 +1）。 */
export const SCENE_PRIOR_ALPHA = 2;
export const SCENE_PRIOR_BETA = 1;

/** 这条样本是否只算「试过了」，不算「供得差」。 */
export function isNeutralSample(sample: SceneSample): boolean {
  return isNeutralSceneCode(sample.code);
}

/** 一个候选在当前窗口里的得分明细。 */
export interface SourceScore {
  /** 参与打分的样本数。 */
  readonly n: number;
  /** 其中成功的条数。 */
  readonly ok: number;
  /** Beta 平滑后的可靠度。 */
  readonly reliability: number;
  /** 成功样本的耗时中位数；没有成功样本时为 null。 */
  readonly p50: number | null;
  /** 按预算归一的速度，0..1。 */
  readonly speed: number;
  /** 最近一次尝试是否 stale：1 或 0.5。 */
  readonly freshness: number;
  /** `reliability × speed × freshness`。 */
  readonly utility: number;
}

/**
 * 计分。
 *
 * 窗口按 `at` 取最近 N 条，并且只收 `now - maxAge` 之后、`<= now` 的样本（未来
 * 时间戳来自时钟回拨，不能让它占住窗口）。可靠度先平滑再与速度相乘：一次失败
 * 不该因为上游恰好在 100ms 内返回而几乎不受惩罚。
 * @param samples - 该候选的全部样本（顺序不限）。
 * @param now - 当前时刻。
 * @param budgetMs - 场景声明的预算，用于速度归一。
 * @param windowN - 窗口条数，默认 40。
 * @param maxAgeMs - 样本最大年龄，默认 14 天。
 * @returns 得分明细。
 */
export function scoreOf(
  samples: readonly SceneSample[],
  now: number,
  budgetMs: number,
  windowN: number = SCENE_WINDOW_N,
  maxAgeMs: number = SCENE_SAMPLE_MAX_AGE_MS,
): SourceScore {
  const usable = samples
    .filter((sample) => !isNeutralSample(sample))
    .filter((sample) => sample.at <= now && now - sample.at <= maxAgeMs)
    .slice()
    .sort((left, right) => left.at - right.at);
  const window = windowN > 0 ? usable.slice(-windowN) : [];
  const n = window.length;
  let ok = 0;
  const latencies: number[] = [];
  for (const sample of window) {
    if (sample.outcome !== 'ok') continue;
    ok += 1;
    if (Number.isFinite(sample.ms) && sample.ms >= 0) latencies.push(sample.ms);
  }
  const reliability = (ok + SCENE_PRIOR_ALPHA) / (n + SCENE_PRIOR_ALPHA + SCENE_PRIOR_BETA);
  const p50 = median(latencies);
  const speed = p50 === null || !(budgetMs > 0)
    ? 0.5
    : budgetMs / (budgetMs + p50);
  const latest = usable[usable.length - 1];
  const freshness = latest?.stale === true ? 0.5 : 1;
  return {
    n,
    ok,
    reliability,
    p50,
    speed,
    freshness,
    utility: reliability * speed * freshness,
  };
}

/**
 * 把一组 utility 归一成展示用权重。
 *
 * 只用于诊断；归一化不改变 argmax，选择永远看 raw utility。总和为 0（或空）时
 * 返回全 0，绝不制造 NaN。
 * @param scores - 各候选的 utility。
 * @returns 与输入等长的份额，和为 1（或全 0）。
 */
export function weightsOf(scores: readonly number[]): number[] {
  const total = scores.reduce((sum, score) => sum + (Number.isFinite(score) && score > 0 ? score : 0), 0);
  if (!(total > 0)) return scores.map(() => 0);
  return scores.map((score) => (Number.isFinite(score) && score > 0 ? score / total : 0));
}

/**
 * 中位数；偶数个取中间两个的平均。
 * @param values - 数值。
 * @returns 中位数；空数组为 null。
 */
function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
