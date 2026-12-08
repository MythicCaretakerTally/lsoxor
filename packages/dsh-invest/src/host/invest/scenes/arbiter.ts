// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 场景仲裁器：把「候选源 + 样本 + 熔断/粘滞状态」接成一次选择、一次记账与一份诊断。
 *
 * `select` 只做纯排序；这里负责它周围的**有状态**部分。dataset / 详情 / bars 三个
 * 平面共用它，所以熔断与现任的口径只有一份。
 *
 * @module dsh-invest/host/invest/scenes/arbiter
 */

import type { LocalizedText } from '../../../shared/locale.ts';
import {
  DEFAULT_SCENE_BUDGET_MS,
  type SceneCandidateReport,
  type SceneReport,
  type SceneSample,
  type SceneSelectionMode,
} from '../../../shared/invest/scene.ts';
import { SCENE_SAMPLE_MAX_AGE_MS, isNeutralSample, weightsOf } from './score.ts';
import {
  select,
  type CandidateInput,
  type SelectDecision,
  type SelectReason,
} from './select.ts';
import { SCENE_KEEP_PER_PAIR, type SceneStatsStore } from './stats.ts';
import type { SceneRegistry } from './registry.ts';

/** 连续失败几次硬熔断。 */
export const SCENE_BREAKER_FAILS = 2;
/** 首次冷却。 */
export const SCENE_BREAKER_BASE_MS = 60_000;
/** 冷却上限。 */
export const SCENE_BREAKER_MAX_MS = 600_000;
/** 失败一次后的软降级。 */
export const SCENE_SOFT_DEMOTE_MS = 30_000;
/** 剩余预算低于它就不值得再试一个候选。 */
export const SCENE_MIN_ATTEMPT_MS = 300;

/** 一个平面（dataset / detail / bars）里的一次选择。 */
export interface ScenePlane {
  readonly id: string;
  readonly version: number;
  readonly budgetMs?: number;
  /** 诊断标题；缺省用 id 占位。 */
  readonly title?: LocalizedText;
  /** core-owned 平面可选的载荷校验；dataset 用 SceneDeclaration.validate。 */
  readonly validate?: (data: unknown) => true | string;
}

/** 一个候选源。 */
export interface SceneSourceInput {
  readonly source: string;
  /** 平面自己的先验顺序（越小越优先）。 */
  readonly order: number;
}

/** 一个候选的熔断/降级状态（只在内存）。 */
interface BreakerState {
  failures: number;
  cooldownMs: number;
  breakerUntil?: number;
  demoteUntil?: number;
  probation?: boolean;
}

/** 订阅级的现任。 */
interface Incumbent {
  readonly source: string;
  readonly since: number;
}

/** 构造参数。 */
export interface SceneArbiterOptions {
  readonly stats: SceneStatsStore;
  /** dataset 平面的场景注册表；详情/bars 由调用方给候选，不需要它。 */
  readonly registry?: SceneRegistry;
  readonly now?: () => number;
  readonly warn?: (message: string) => void;
  readonly event?: (name: string, fields: Readonly<Record<string, string | number | boolean | null>>) => void;
  readonly excludedOf?: (workspace: string | undefined, scene: string) => readonly string[];
  /** 按工作区读用户手动指定的候选。 */
  readonly pinnedOf?: (workspace: string | undefined, scene: string) => string | undefined;
  /** `declared` = 按平面给的顺序取第一个，不探测、不熔断、不回退。 */
  readonly mode?: SceneSelectionMode;
}

/** 选择选项。 */
export interface ChooseOptions {
  readonly topic: string;
  readonly workspace?: string;
  /** 回退选择：只看 utility，不探测、不粘滞。 */
  readonly forwardOnly?: boolean;
  /** 这次是回退后的第二次选择；只影响遥测的 `fallback`。 */
  readonly fallback?: boolean;
  /** 额外排除（回退时把首选排掉）。 */
  readonly exclude?: readonly string[];
}

/** 仲裁器面。 */
export interface SceneArbiter {
  /** 为一次选择排序；`order[0]` 就是 `choose` 的结果。pin 时只返回它（冷却中返回空）。 */
  order(plane: ScenePlane, sources: readonly SceneSourceInput[], options: ChooseOptions): readonly string[];
  /** 这个工作区手动指定的候选；没有时 undefined。 */
  pinned(plane: ScenePlane, workspace?: string): string | undefined;
  choose(plane: ScenePlane, sources: readonly SceneSourceInput[], options: ChooseOptions): SelectDecision | undefined;
  /** 记一次上游尝试；`retryAfterMs` 只影响熔断冷却。 */
  record(plane: ScenePlane, source: string, sample: SceneSample, retryAfterMs?: number): void;
  /** 设置订阅现任；同一源不重置 since。 */
  setIncumbent(topic: string, source: string, at?: number): void;
  /** 回退成功后的遥测；失败链不在 select 里，所以由平面调用。 */
  failover(scene: string, from: string, to: string, code: string): void;
  /** 当前候选视图（诊断用）。 */
  inputs(plane: ScenePlane, sources: readonly SceneSourceInput[], workspace?: string): readonly CandidateInput[];
  /** 一个平面的读数。 */
  report(plane: ScenePlane, sources: readonly SceneSourceInput[], workspace?: string): SceneReport;
}

/**
 * 造一个仲裁器。
 * @param options - 账本、时钟与遥测。
 * @returns 仲裁器。
 */
export function createSceneArbiter(options: SceneArbiterOptions): SceneArbiter {
  const nowOf = options.now ?? ((): number => Date.now());
  const warn = options.warn ?? ((): void => {});
  const event = options.event ?? ((): void => {});
  const mode = options.mode ?? 'auto';
  const breakers = new Map<string, BreakerState>();
  const incumbents = new Map<string, Incumbent>();
  /** “排除光了”的 warn 只发一次；否则 5s 轮询会刷屏。 */
  const warnedAllExcluded = new Set<string>();

  const keyOf = (plane: ScenePlane, source: string): string =>
    [plane.id, String(plane.version), source].join('\u0000');

  /** 懒建状态；重启后用库里的连续失败重建熔断/降级。 */
  const stateOf = (
    plane: ScenePlane,
    source: string,
    samples: readonly SceneSample[],
    now: number,
  ): BreakerState => {
    const key = keyOf(plane, source);
    let state = breakers.get(key);
    if (state === undefined) {
      state = { failures: 0, cooldownMs: SCENE_BREAKER_BASE_MS };
      const tail = trailingFailures(samples);
      const last = lastAttemptAt(samples);
      if (tail >= SCENE_BREAKER_FAILS && last !== null) {
        const cooldown = Math.min(
          SCENE_BREAKER_BASE_MS * 2 ** (tail - SCENE_BREAKER_FAILS),
          SCENE_BREAKER_MAX_MS,
        );
        state.cooldownMs = Math.min(cooldown * 2, SCENE_BREAKER_MAX_MS);
        state.breakerUntil = last + cooldown;
      } else if (tail >= 1 && last !== null) {
        state.demoteUntil = last + SCENE_SOFT_DEMOTE_MS;
      }
      breakers.set(key, state);
    }
    if (state.breakerUntil !== undefined && state.breakerUntil <= now) {
      state.breakerUntil = undefined;
      state.probation = true;
    }
    return state;
  };

  /** 记一次尝试后的熔断/降级状态。 */
  const noteResult = (
    plane: ScenePlane,
    source: string,
    sample: SceneSample,
    at: number,
    retryAfterMs: number | undefined,
  ): void => {
    // 「不覆盖 / 参数不对 / 凭据没配」不是源的质量问题，不参与熔断与降级。
    if (isNeutralSample(sample)) return;
    const key = keyOf(plane, source);
    const state = breakers.get(key) ?? { failures: 0, cooldownMs: SCENE_BREAKER_BASE_MS };
    if (sample.outcome === 'ok') {
      const wasOpen = state.failures > 0 || state.breakerUntil !== undefined || state.probation === true;
      state.failures = 0;
      state.cooldownMs = SCENE_BREAKER_BASE_MS;
      state.breakerUntil = undefined;
      state.demoteUntil = undefined;
      state.probation = undefined;
      breakers.set(key, state);
      if (wasOpen) {
        event('scene.breaker', { scene: plane.id, source, state: 'close', cooldownMs: 0 });
      }
      return;
    }
    if (state.probation === true) {
      state.cooldownMs = Math.min(state.cooldownMs * 2, SCENE_BREAKER_MAX_MS);
      state.breakerUntil = at + state.cooldownMs;
      state.probation = undefined;
      state.failures = 0;
      state.demoteUntil = undefined;
      event('scene.breaker', { scene: plane.id, source, state: 'open', cooldownMs: state.cooldownMs });
      breakers.set(key, state);
      return;
    }
    state.failures += 1;
    state.demoteUntil = at + SCENE_SOFT_DEMOTE_MS;
    if (state.failures >= SCENE_BREAKER_FAILS) {
      const cooldown = Math.min(
        Math.max(SCENE_BREAKER_BASE_MS, retryAfterMs ?? 0),
        SCENE_BREAKER_MAX_MS,
      );
      state.breakerUntil = at + cooldown;
      state.cooldownMs = Math.min(cooldown * 2, SCENE_BREAKER_MAX_MS);
      state.failures = 0;
      state.demoteUntil = undefined;
      event('scene.breaker', { scene: plane.id, source, state: 'open', cooldownMs: cooldown });
    }
    breakers.set(key, state);
  };

  /** 把候选 + 样本 + 状态折成选择器的输入。 */
  const inputsOf = (
    plane: ScenePlane,
    sources: readonly SceneSourceInput[],
    now: number,
  ): readonly CandidateInput[] => sources.map((source) => {
    const samples = options.stats.window(
      plane.id,
      plane.version,
      source.source,
      SCENE_KEEP_PER_PAIR,
      now - SCENE_SAMPLE_MAX_AGE_MS,
    );
    const state = stateOf(plane, source.source, samples, now);
    return {
      source: source.source,
      order: source.order,
      samples,
      ...(state.breakerUntil === undefined ? {} : { breakerUntil: state.breakerUntil }),
      ...(state.demoteUntil === undefined ? {} : { demoteUntil: state.demoteUntil }),
      ...(state.probation === true ? { probation: true as const } : {}),
    };
  });

  /** 排除项；全被排除时忽略并 warn 一次。 */
  const exclusionOf = (
    plane: ScenePlane,
    sources: readonly SceneSourceInput[],
    workspace: string | undefined,
    extra: readonly string[] = [],
  ): readonly string[] => {
    const declared = new Set([
      ...(options.excludedOf?.(workspace, plane.id) ?? []),
      ...extra,
    ]);
    const remaining = sources.filter((source) => !declared.has(source.source));
    if (remaining.length === 0) {
      const key = [workspace ?? '', plane.id].join('\u0000');
      if (!warnedAllExcluded.has(key)) {
        warnedAllExcluded.add(key);
        warn(`scene '${plane.id}': 候选被排除光了，已忽略排除`);
      }
      return [];
    }
    return [...declared];
  };

  /** 选中的理由要能被诊断读出。 */
  const emitSelect = (plane: ScenePlane, decision: SelectDecision, fallback: boolean): void => {
    event('scene.select', {
      scene: plane.id,
      source: decision.source,
      reason: decision.reason,
      score: decision.score,
      fallback,
    });
    if (
      decision.reason === 'probe-cold'
      || decision.reason === 'probe-refresh'
      || decision.reason === 'probe-half-open'
    ) {
      const kind = decision.reason === 'probe-cold'
        ? 'cold'
        : decision.reason === 'probe-refresh' ? 'refresh' : 'half-open';
      event('scene.probe', { scene: plane.id, source: decision.source, kind });
    }
  };

  const choose = (
    plane: ScenePlane,
    sources: readonly SceneSourceInput[],
    chooseOptions: ChooseOptions,
  ): SelectDecision | undefined => {
    if (sources.length === 0) return undefined;
    if (mode === 'declared') {
      return {
        source: sources[0]!.source,
        reason: 'max-utility' as SelectReason,
        score: 0,
        candidates: [],
      };
    }
    const now = nowOf();
    const excluded = exclusionOf(plane, sources, chooseOptions.workspace, chooseOptions.exclude ?? []);
    const budgetMs = plane.budgetMs ?? DEFAULT_SCENE_BUDGET_MS;
    const incumbent = incumbents.get(chooseOptions.topic);
    const pinned = options.pinnedOf?.(chooseOptions.workspace, plane.id);
    const decision = select(inputsOf(plane, sources, now), {
      now,
      budgetMs,
      excluded,
      ...(incumbent === undefined ? {} : { incumbent }),
      ...(pinned === undefined ? {} : { pinned }),
      ...(chooseOptions.forwardOnly === true ? { forwardOnly: true } : {}),
    });
    if (decision !== undefined) emitSelect(plane, decision, chooseOptions.fallback === true);
    return decision;
  };

  return {
    choose,
    order(plane, sources, chooseOptions) {
      if (sources.length === 0) return [];
      if (mode === 'declared') return sources.map((source) => source.source);
      const pinned = options.pinnedOf?.(chooseOptions.workspace, plane.id);
      if (pinned !== undefined) {
        // pin 是排他的：详情/bars 的调用方会把「没返回的」补在后面，所以这里只给 pin 或不给。
        const blocked = (breakers.get(keyOf(plane, pinned))?.breakerUntil ?? Number.NEGATIVE_INFINITY) > nowOf();
        return blocked || !sources.some((source) => source.source === pinned) ? [] : [pinned];
      }
      const decision = choose(plane, sources, chooseOptions);
      if (decision === undefined) return [];
      const rest = [...decision.candidates]
        .filter((view) => view.source !== decision.source)
        .sort((left, right) => right.utility - left.utility || left.source.localeCompare(right.source))
        .map((view) => view.source);
      return [decision.source, ...rest];
    },

    pinned(plane, workspace) {
      return options.pinnedOf?.(workspace, plane.id);
    },

    record(plane, source, sample, retryAfterMs) {
      options.stats.record(plane.id, plane.version, source, sample);
      noteResult(plane, source, sample, nowOf(), retryAfterMs);
    },

    setIncumbent(topic, source, at) {
      const previous = incumbents.get(topic);
      const now = at ?? nowOf();
      incumbents.set(topic, {
        source,
        since: previous?.source === source ? previous.since : now,
      });
    },

    failover(scene, from, to, code) {
      event('scene.failover', { scene, from, to, code });
    },

    inputs: (plane, sources, workspace) => {
      void workspace;
      return inputsOf(plane, sources, nowOf());
    },

    report(plane, sources, workspace) {
      const now = nowOf();
      const declared = new Set(options.excludedOf?.(workspace, plane.id) ?? []);
      const remaining = sources.filter((source) => !declared.has(source.source));
      const excluded = remaining.length === 0 ? [] : [...declared];
      const pinned = options.pinnedOf?.(workspace, plane.id);
      const decision = select(inputsOf(plane, sources, now), {
        now,
        budgetMs: plane.budgetMs ?? DEFAULT_SCENE_BUDGET_MS,
        excluded,
        ...(pinned === undefined ? {} : { pinned }),
      });
      const views = decision?.candidates ?? [];
      const weights = weightsOf(views.map((view) => view.utility));
      const candidates: SceneCandidateReport[] = views
        .map((view, index) => {
          const samples = options.stats.window(
            plane.id,
            plane.version,
            view.source,
            SCENE_KEEP_PER_PAIR,
            now - SCENE_SAMPLE_MAX_AGE_MS,
          );
          const last = samples[samples.length - 1];
          const lastError = [...samples].reverse().find((sample) => sample.outcome !== 'ok');
          const breakerUntil = breakers.get(keyOf(plane, view.source))?.breakerUntil ?? null;
          return {
            source: view.source,
            weight: weights[index] ?? 0,
            n: view.n,
            okRate: view.n > 0 ? view.ok / view.n : null,
            p50Ms: view.p50,
            excluded: declared.has(view.source),
            // pin 时软降级不再改变选择，只有硬熔断算「挡住」。
            blocked: view.source === pinned ? breakerUntil !== null && breakerUntil > now : view.blocked,
            breakerUntil,
            lastError: lastError === undefined
              ? null
              : { code: lastError.code ?? lastError.outcome, at: lastError.at },
            lastSampleAt: last?.at ?? null,
          };
        })
        .sort((left, right) => right.weight - left.weight || left.source.localeCompare(right.source));
      return {
        id: plane.id,
        version: plane.version,
        title: plane.title ?? { zh: plane.id, en: plane.id },
        next: decision?.source ?? null,
        reason: decision?.reason ?? null,
        candidates,
        pinned: pinned ?? null,
      };
    },
  };
}

/** 末尾连续失败数；「不覆盖 / 参数不对 / 未配置」不算失败。 */
function trailingFailures(samples: readonly SceneSample[]): number {
  let count = 0;
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    const sample = samples[index]!;
    if (isNeutralSample(sample)) continue;
    if (sample.outcome === 'ok') break;
    count += 1;
  }
  return count;
}

/** 最近一次真正计质量的尝试；中性样本不算。 */
function lastAttemptAt(samples: readonly SceneSample[]): number | null {
  let last: number | null = null;
  for (const sample of samples) {
    if (isNeutralSample(sample)) continue;
    if (last === null || sample.at > last) last = sample.at;
  }
  return last;
}
