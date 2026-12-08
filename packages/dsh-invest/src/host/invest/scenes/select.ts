// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 从候选里选一个。
 *
 * 纯函数：样本、时钟、现任都由调用方给。策略按 `docs/algorithm/index.html` §6：
 *
 * 1. **故障过滤**：熔断（连续失败）与软降级（失败一次）中的候选先出局；
 *    全部出局时才选“最不坏”的，并给出 `all-breaker-open`。
 * 2. **冷启动配额**：`n < 3` 或刚出熔断半开的候选优先补样本，但同一候选两次探测
 *    至少间隔 30s。这是探索的全部来源 —— 没有随机项。
 * 3. **再探测**：已建立的候选每 30 分钟至少试一次，避免“一旦落后就永远翻不了身”。
 * 4. **粘滞 + 利用**：挑战者要高出 δ=0.05，且现任已驻留 60s，才换人；否则 argmax。
 *
 * @module dsh-invest/host/invest/scenes/select
 */

import {
  SCENE_SAMPLE_MAX_AGE_MS,
  SCENE_WINDOW_N,
  scoreOf,
  type SceneSample,
  type SourceScore,
} from './score.ts';

/** 冷启动要补到的样本数。 */
export const PROBE_TARGET_N = 3;
/** 同一候选两次冷探测的最小间隔。 */
export const PROBE_GAP_MS = 30_000;
/** 已建立的候选再探测间隔。 */
export const REFRESH_PROBE_MS = 30 * 60_000;
/** 挑战者要高出多少才值得换人。 */
export const SWITCH_MARGIN = 0.05;
/** 同一订阅两次换源的最小驻留。 */
export const MIN_DWELL_MS = 60_000;

/** 一个候选的输入。 */
export interface CandidateInput {
  /** 候选身份（dataset id）。 */
  readonly source: string;
  /** 场景声明里的先验顺序，越小越优先。 */
  readonly order: number;
  /** 该候选的全部样本。 */
  readonly samples: readonly SceneSample[];
  /** 质量先验乘子（catalog 用）；缺省 1，不改变 scene 的原有行为。 */
  readonly prior?: number;
  /** 硬熔断截止时刻（epoch ms）；未熔断时省略。 */
  readonly breakerUntil?: number;
  /** 软降级截止时刻；未降级时省略。 */
  readonly demoteUntil?: number;
  /** 冷却结束后等待半开探测。 */
  readonly probation?: boolean;
}

/** 选择理由。 */
export type SelectReason =
  | 'only-candidate'
  | 'probe-cold'
  | 'probe-refresh'
  | 'probe-half-open'
  | 'max-utility'
  | 'all-breaker-open'
  | 'forward-only'
  /** 用户手动指定，正常尝试。 */
  | 'pinned'
  /** 用户手动指定，但硬熔断冷却中：不试、不换源。 */
  | 'pinned-blocked';

/** 诊断视图：候选的得分与当前状态。 */
export interface CandidateView extends SourceScore {
  readonly source: string;
  readonly order: number;
  /** 当前是否被熔断/软降级挡住。 */
  readonly blocked: boolean;
  /** 最近一次尝试；没有样本时为 null。 */
  readonly lastAttemptAt: number | null;
}

/** 一次选择。 */
export interface SelectDecision {
  readonly source: string;
  readonly reason: SelectReason;
  readonly score: number;
  /** 全部候选（含被挡住的），按 utility 降序，供诊断。 */
  readonly candidates: readonly CandidateView[];
}

/** 选择上下文。 */
export interface SelectContext {
  /** 当前时刻。 */
  readonly now: number;
  /** 场景预算。 */
  readonly budgetMs: number;
  /** 这个订阅当前用的候选；没有则为空。 */
  readonly incumbent?: { readonly source: string; readonly since: number };
  /** 被用户排除的候选。 */
  readonly excluded?: readonly string[];
  /** 用户手动指定的候选；它压过排除、探测与粘滞，只在硬熔断冷却时让路。 */
  readonly pinned?: string;
  /** 回退选择：只看 utility，不探测、不粘滞。 */
  readonly forwardOnly?: boolean;
  /** 窗口条数；默认 40。 */
  readonly windowN?: number;
  /** 样本最大年龄；默认 14 天。 */
  readonly maxAgeMs?: number;
}

/**
 * 选一个候选。
 * @param candidates - 候选列表。
 * @param context - 时钟、预算、现任与排除项。
 * @returns 选择结果；没有可用候选时为 undefined。
 */
export function select(
  candidates: readonly CandidateInput[],
  context: SelectContext,
): SelectDecision | undefined {
  if (candidates.length === 0) return undefined;
  const views = candidates.map((candidate) => viewOf(candidate, context));
  const sorted = [...views].sort(byUtility);
  const viewBySource = new Map(views.map((view) => [view.source, view]));
  const pick = (source: string, reason: SelectReason): SelectDecision => ({
    source,
    reason,
    score: viewBySource.get(source)?.utility ?? 0,
    candidates: sorted,
  });

  const pinned = context.pinned === undefined
    ? undefined
    : candidates.find((candidate) => candidate.source === context.pinned);
  if (pinned !== undefined) {
    // 软降级对 pin 没有意义（没有人可换），只有硬熔断能让它停下来。
    const breakerOpen = (pinned.breakerUntil ?? Number.NEGATIVE_INFINITY) > context.now;
    return pick(pinned.source, breakerOpen ? 'pinned-blocked' : 'pinned');
  }

  const excluded = new Set(context.excluded ?? []);
  const pool = candidates.filter((candidate) => !excluded.has(candidate.source));
  if (pool.length === 0) return undefined;

  if (pool.length === 1) return pick(pool[0]!.source, 'only-candidate');

  if (context.forwardOnly === true) {
    return pick(bestOf(pool, viewBySource).source, 'forward-only');
  }

  const usable = pool.filter((candidate) => viewBySource.get(candidate.source)?.blocked !== true);
  if (usable.length === 0) {
    // 全坏了：选最不坏的，并明确说出来；不在这里探测。
    return pick(bestOf(pool, viewBySource).source, 'all-breaker-open');
  }

  const cold = usable.filter((candidate) => {
    const view = viewBySource.get(candidate.source)!;
    if (view.n >= PROBE_TARGET_N && candidate.probation !== true) return false;
    if (view.lastAttemptAt === null) return true;
    return context.now - view.lastAttemptAt >= PROBE_GAP_MS;
  });
  if (cold.length > 0) {
    const chosen = [...cold].sort((left, right) => byColdPriority(left, right, viewBySource))[0]!;
    return pick(chosen.source, chosen.probation === true ? 'probe-half-open' : 'probe-cold');
  }

  const refresh = usable.filter((candidate) => {
    const view = viewBySource.get(candidate.source)!;
    return view.n >= PROBE_TARGET_N
      && view.lastAttemptAt !== null
      && context.now - view.lastAttemptAt >= REFRESH_PROBE_MS;
  });
  if (refresh.length > 0) {
    const chosen = [...refresh].sort(byRefreshPriority)[0]!;
    return pick(chosen.source, 'probe-refresh');
  }

  const best = bestOf(usable, viewBySource);
  const bestView = viewBySource.get(best.source)!;
  const incumbent = context.incumbent;
  if (incumbent !== undefined) {
    const view = viewBySource.get(incumbent.source);
    const stillUsable = usable.some((candidate) => candidate.source === incumbent.source);
    if (view !== undefined && stillUsable) {
      // 驻留未满：先别换，哪怕挑战者明显更好（避免一次抖动把来源翻来覆去）。
      if (context.now - incumbent.since < MIN_DWELL_MS) {
        return pick(incumbent.source, 'max-utility');
      }
      if (bestView.utility - view.utility < SWITCH_MARGIN) {
        return pick(incumbent.source, 'max-utility');
      }
    }
  }
  return pick(best.source, 'max-utility');
}

/** 一个候选的视图。 */
function viewOf(candidate: CandidateInput, context: SelectContext): CandidateView {
  const score = scoreOf(
    candidate.samples,
    context.now,
    context.budgetMs,
    context.windowN ?? SCENE_WINDOW_N,
    context.maxAgeMs ?? SCENE_SAMPLE_MAX_AGE_MS,
  );
  let lastAttemptAt: number | null = null;
  for (const sample of candidate.samples) {
    if (sample.at > context.now) continue;
    if (lastAttemptAt === null || sample.at > lastAttemptAt) lastAttemptAt = sample.at;
  }
  const blocked = (candidate.breakerUntil ?? Number.NEGATIVE_INFINITY) > context.now
    || (candidate.demoteUntil ?? Number.NEGATIVE_INFINITY) > context.now;
  const prior = Number.isFinite(candidate.prior) && (candidate.prior ?? 0) > 0
    ? candidate.prior!
    : 1;
  return {
    ...score,
    utility: score.utility * prior,
    source: candidate.source,
    order: candidate.order,
    blocked,
    lastAttemptAt,
  };
}

/** utility 降序 → 先验顺序 → source。 */
function byUtility(left: CandidateView, right: CandidateView): number {
  if (right.utility !== left.utility) return right.utility - left.utility;
  if (left.order !== right.order) return left.order - right.order;
  return left.source.localeCompare(right.source);
}

/** 冷探测：窗口样本最少 → 最久没试 → 先验顺序。 */
function byColdPriority(
  left: CandidateInput,
  right: CandidateInput,
  views: ReadonlyMap<string, CandidateView>,
): number {
  const leftN = views.get(left.source)?.n ?? 0;
  const rightN = views.get(right.source)?.n ?? 0;
  if (leftN !== rightN) return leftN - rightN;
  const leftLast = lastAt(left.samples);
  const rightLast = lastAt(right.samples);
  if (leftLast !== rightLast) return leftLast - rightLast;
  if (left.order !== right.order) return left.order - right.order;
  return left.source.localeCompare(right.source);
}

/** 再探测：最久没试 → 先验顺序。 */
function byRefreshPriority(left: CandidateInput, right: CandidateInput): number {
  const leftLast = lastAt(left.samples);
  const rightLast = lastAt(right.samples);
  if (leftLast !== rightLast) return leftLast - rightLast;
  if (left.order !== right.order) return left.order - right.order;
  return left.source.localeCompare(right.source);
}

/** 最近一次样本时刻；没有样本时为 -Infinity。 */
function lastAt(samples: readonly SceneSample[]): number {
  let last = Number.NEGATIVE_INFINITY;
  for (const sample of samples) {
    if (sample.at > last) last = sample.at;
  }
  return last;
}

/** 从候选里取 utility 最高的。 */
function bestOf(
  candidates: readonly CandidateInput[],
  views: ReadonlyMap<string, CandidateView>,
): CandidateInput {
  return [...candidates].sort((left, right) => {
    const leftView = views.get(left.source)!;
    const rightView = views.get(right.source)!;
    return byUtility(leftView, rightView);
  })[0]!;
}
