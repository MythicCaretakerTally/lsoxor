/**
 * 场景 runtime：选择 → 尝试 → 记账 → 回退。
 *
 * 它把注册表（谁能供）、账本（供得怎么样）与仲裁器（这次选谁）接起来，自己只做
 * impure 的部分：打上游、折样本、按预算决定是否回退。熔断/粘滞/诊断在
 * {@link createSceneArbiter}，dataset / 详情 / bars 共用同一份。
 *
 * 三条边界：
 *
 * 1. **失败是返回值**，永不 reject；一次坏 provider 不该把轮询链打断。
 * 2. **有 last-good 就不现场回退**：旧值已经能显示，再花一次上游时间不划算。
 * 3. **预算约束回退，不约束第一次尝试**：第一次的 8s 超时由 reader 管，这里只在
 *    剩余预算不够一次尝试时放弃第二个候选。
 *
 * @module dsh-invest/host/invest/scenes/runtime
 */

import { describeError } from '../../../shared/errors.ts';
import { dataError, type DataError } from '../../../shared/market/result.ts';
import {
  DEFAULT_SCENE_BUDGET_MS,
  type SceneBinding,
  type SceneDeclaration,
  type SceneReport,
  type SceneSample,
  type SceneSelectionMode,
} from '../../../shared/invest/scene.ts';
import { datasetMinIntervalMs } from '../datasets/registry.ts';
import { sceneFloorMs } from './floor.ts';
import type { DatasetReadResult, DatasetReader } from '../datasets/read.ts';
import type { DatasetProvider } from '../../../shared/invest/dataset.ts';
import {
  createSceneArbiter,
  SCENE_MIN_ATTEMPT_MS,
  type SceneArbiter,
  type ScenePlane,
  type SceneSourceInput,
} from './arbiter.ts';
import type { CandidateInput } from './select.ts';
import type { SceneStatsStore } from './stats.ts';
import type { SceneCandidate, SceneRegistry } from './registry.ts';
import type { SceneReadOptions, SceneReadPort } from './port.ts';

export {
  SCENE_BREAKER_BASE_MS,
  SCENE_BREAKER_FAILS,
  SCENE_BREAKER_MAX_MS,
  SCENE_MIN_ATTEMPT_MS,
  SCENE_SOFT_DEMOTE_MS,
} from './arbiter.ts';

/** runtime 构造参数。 */
export interface SceneRuntimeOptions {
  readonly registry: SceneRegistry;
  readonly stats: SceneStatsStore;
  readonly reader: Pick<DatasetReader, 'read'>;
  /** 按 candidate source 取 provider；撤销后返回 undefined。 */
  providerOf(source: string): DatasetProvider | undefined;
  readonly now?: () => number;
  readonly warn?: (message: string) => void;
  /** 按工作区读排除项。 */
  excludedOf?(workspace: string | undefined, scene: string): readonly string[];
  /** 按工作区读用户手动指定的候选。 */
  pinnedOf?(workspace: string | undefined, scene: string): string | undefined;
  /** 低基数遥测出口。 */
  event?(name: string, fields: Readonly<Record<string, string | number | boolean | null>>): void;
  /** `declared` = 只按先验顺序取第一个（部署保险丝）；默认 `auto`。 */
  readonly mode?: SceneSelectionMode;
  /** 凭据/覆盖检查的上限；卡住的 credentials 服务不能把整次读挂死。默认 2000ms。 */
  readonly availabilityTimeoutMs?: number;
}

/** 场景 runtime 面（同时就是 hub 要的场景端口）。 */
export interface SceneRuntime extends SceneReadPort {
  /** 诊断：当前这个场景的候选与得分视图（不含粘滞）。 */
  candidates(sceneId: string): readonly CandidateInput[];
  /** 诊断：一个场景的完整读数。 */
  report(sceneId: string, workspace?: string): SceneReport | undefined;
  /** 诊断：全部场景。 */
  reports(workspace?: string): readonly SceneReport[];
}

/**
 * 造一个场景 runtime。
 * @param options - 注册表、账本、reader 与诊断。
 * @returns runtime。
 */
export function createSceneRuntime(options: SceneRuntimeOptions): SceneRuntime {
  const { registry, stats, reader } = options;
  const nowOf = options.now ?? ((): number => Date.now());
  const mode = options.mode ?? 'auto';
  const arbiter: SceneArbiter = createSceneArbiter({
    stats,
    registry,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.warn === undefined ? {} : { warn: options.warn }),
    ...(options.event === undefined ? {} : { event: options.event }),
    ...(options.excludedOf === undefined ? {} : { excludedOf: options.excludedOf }),
    ...(options.pinnedOf === undefined ? {} : { pinnedOf: options.pinnedOf }),
    mode,
  });

  /** 一个已注册场景 → 平面。 */
  const planeOf = (scene: SceneDeclaration): ScenePlane => ({
    id: scene.id,
    version: scene.version,
    ...(scene.budgetMs === undefined ? {} : { budgetMs: scene.budgetMs }),
    title: scene.title,
  });

  /** 一个场景的候选（注册顺序 / 先验顺序）；诊断用，不滤可用性。 */
  const sourcesOf = (sceneId: string): readonly SceneSourceInput[] =>
    registry.candidatesOf(sceneId).map((candidate) => ({
      source: candidate.source,
      order: candidate.order,
    }));

  /** `available()` 抛错的告警只发一次，避免每 5s 刷屏。 */
  const warnedAvailability = new Set<string>();
  /** 最近一次可用性结果，供同步诊断读数使用（读路径仍是唯一真相）。 */
  const availability = new Map<string, boolean>();
  const availabilityKey = (sceneId: string, source: string): string => `${sceneId}\u0000${source}`;

  /**
   * 候选用前先问 `available()`（Token / API Key 是否配置）。
   *
   * 不可用的候选**不进选择、不记样本、不触发熔断**；否则“用户没配 Key”会被记成
   * “源坏了”，两次后熔断，补完 Key 还要等冷却。
   */
  const availabilityTimeoutMs = options.availabilityTimeoutMs ?? 2_000;
  const TIMED_OUT = Symbol('availability-timeout');
  const withDeadline = async <T>(task: Promise<T>): Promise<T | typeof TIMED_OUT> => {
    // 不能让一个卡住的凭据服务把整次读挂死：超时按“这次不可用”处理，下一拍再问。
    void task.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        task,
        new Promise<typeof TIMED_OUT>((resolve) => {
          timer = setTimeout(() => resolve(TIMED_OUT), availabilityTimeoutMs);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  const usableCandidates = async (
    sceneId: string,
    params: unknown,
    workspace?: string,
  ): Promise<readonly SceneCandidate[]> => {
    const candidates = registry.candidatesOf(sceneId);
    const usable = await Promise.all(candidates.map(async (candidate) => {
      const available = candidate.binding.available;
      let configured = true;
      if (typeof available === 'function') {
        try {
          const verdict = await withDeadline(Promise.resolve().then(() => available()));
          configured = verdict !== TIMED_OUT && verdict !== false;
          if (verdict === TIMED_OUT) {
            const key = `${sceneId}\u0000timeout\u0000${candidate.source}`;
            if (!warnedAvailability.has(key)) {
              warnedAvailability.add(key);
              options.warn?.(`场景 '${sceneId}' 的候选 '${candidate.source}' 可用性检查超时(${availabilityTimeoutMs}ms)`);
            }
          }
        } catch (error) {
          const key = `${sceneId}\u0000${candidate.source}`;
          if (!warnedAvailability.has(key)) {
            warnedAvailability.add(key);
            options.warn?.(`场景 '${sceneId}' 的候选 '${candidate.source}' 可用性检查失败：${describeError(error)}`);
          }
          configured = false;
        }
      }
      availability.set(availabilityKey(sceneId, candidate.source), configured);
      if (!configured) return false;
      const supports = candidate.binding.supports;
      if (typeof supports !== 'function') return true;
      try {
        const verdict = await withDeadline(Promise.resolve().then(() => supports({
          params,
          ...(workspace === undefined ? {} : { workspace }),
        })));
        if (verdict === TIMED_OUT) {
          const key = `${sceneId}\u0000supports-timeout\u0000${candidate.source}`;
          if (!warnedAvailability.has(key)) {
            warnedAvailability.add(key);
            options.warn?.(`场景 '${sceneId}' 的候选 '${candidate.source}' 覆盖检查超时(${availabilityTimeoutMs}ms)`);
          }
          return false;
        }
        return verdict !== false;
      } catch (error) {
        const key = `${sceneId}\u0000supports\u0000${candidate.source}`;
        if (!warnedAvailability.has(key)) {
          warnedAvailability.add(key);
          options.warn?.(`场景 '${sceneId}' 的候选 '${candidate.source}' 覆盖检查失败：${describeError(error)}`);
        }
        return false;
      }
    }));
    return candidates.filter((_, index) => usable[index] === true);
  };

  /**
   * 应用绑定声明的映射。映射器抛错折成一次可重试的失败，不让它打穿读路径。
   * @param adapt - 绑定声明的映射；缺省原样返回。
   * @param data - dataset 的原始载荷。
   * @returns 映射后的载荷，或一条带 code 的失败。
   */
  const applyAdapt = (
    adapt: SceneBinding['adapt'],
    data: unknown,
  ): { readonly ok: true; readonly data: unknown } | { readonly ok: false; readonly error: DataError } => {
    if (adapt === undefined) return { ok: true, data };
    try {
      return { ok: true, data: adapt(data) };
    } catch (error) {
      return { ok: false, error: dataError('upstream-error', `场景载荷映射失败：${describeError(error)}`) };
    }
  };

  /** 记一次 attempt 并返回带 source/floorMs 的结果。 */
  const attempt = async (
    scene: SceneDeclaration,
    source: string,
    params: unknown,
    readOptions: SceneReadOptions,
    degraded: boolean,
    adapt: SceneBinding['adapt'],
  ): Promise<DatasetReadResult> => {
    const provider = options.providerOf(source);
    const started = nowOf();
    if (provider === undefined) {
      const sample: SceneSample = {
        at: started,
        ms: 0,
        outcome: 'error',
        code: 'not-covered',
      };
      arbiter.record(planeOf(scene), source, sample);
      return {
        ok: false,
        error: dataError('not-covered', `场景 '${scene.id}' 的候选 '${source}' 没有注册 provider`, {
          providerId: source,
        }),
      };
    }

    let verdict: string | undefined;
    const result = await reader.read(provider, params, {
      ...(readOptions.workspace === undefined ? {} : { workspace: readOptions.workspace }),
      ...(readOptions.signal === undefined ? {} : { signal: readOptions.signal }),
      ...(readOptions.force === true ? { force: true } : {}),
      accept: (data) => {
        try {
          const mapped = applyAdapt(adapt, data);
          if (!mapped.ok) {
            verdict = mapped.error.message;
            return mapped.error.message;
          }
          const checked = scene.validate(mapped.data);
          if (checked !== true) verdict = checked;
          return checked;
        } catch (error) {
          verdict = describeError(error);
          throw error;
        }
      },
    });
    // 调用方取消（退订/卸载/切页）不是上游失败：不记账、不降级。
    if (readOptions.signal?.aborted === true) return result;
    const floorMs = datasetMinIntervalMs(provider);
    const mapped = result.ok ? applyAdapt(adapt, result.data) : result;
    if (result.cached === true) {
      if (!result.ok) return result;
      return mapped.ok
        ? { ...result, data: mapped.data, source, floorMs, ...(degraded ? { degraded: true as const } : {}) }
        : mapped;
    }
    const settled: DatasetReadResult = result.ok
      ? (mapped.ok ? { ...result, data: mapped.data } : mapped)
      : result;
    const at = nowOf();
    const outcome: SceneSample['outcome'] = verdict !== undefined
      ? 'malformed'
      : settled.ok && settled.stale !== true ? 'ok' : 'error';
    const sample: SceneSample = {
      at,
      ms: Math.max(0, at - started),
      outcome,
      ...(settled.ok && settled.stale === true ? { stale: true as const } : {}),
      ...(settled.ok || settled.error.code === undefined ? {} : { code: settled.error.code }),
    };
    arbiter.record(planeOf(scene), source, sample, settled.ok ? undefined : settled.error.retryAfterMs);
    return settled.ok
      ? { ...settled, source, floorMs, ...(degraded ? { degraded: true as const } : {}) }
      : settled;
  };

  /**
   * 诊断读数：优先只列已确认可用的候选；全部不可用时保留候选但 next=null。
   * 可用性来自读路径的最近一次检查；未知（还没读过）按可用处理。
   */
  const reportOf = (scene: SceneDeclaration, workspace?: string): SceneReport => {
    const all = sourcesOf(scene.id);
    const usable = all.filter((source) =>
      availability.get(availabilityKey(scene.id, source.source)) !== false);
    const report = arbiter.report(planeOf(scene), usable.length > 0 ? usable : all, workspace);
    const candidates = report.candidates.map((candidate) => ({
      ...candidate,
      configured: availability.get(availabilityKey(scene.id, candidate.source)) ?? true,
    }));
    const allUnconfigured = candidates.length > 0
      && candidates.every((candidate) => candidate.configured === false);
    return allUnconfigured
      ? { ...report, candidates, next: null, reason: 'unconfigured' }
      : { ...report, candidates };
  };

  return {
    has: (sceneId) => registry.scene(sceneId) !== undefined,

    version: (sceneId) => registry.scene(sceneId)?.version,

    floorMs(sceneId) {
      return sceneFloorMs(
        registry.scene(sceneId),
        registry.candidatesOf(sceneId),
        options.providerOf,
      );
    },

    candidates(sceneId) {
      const scene = registry.scene(sceneId);
      return scene === undefined ? [] : arbiter.inputs(planeOf(scene), sourcesOf(sceneId));
    },

    report(sceneId, workspace) {
      const scene = registry.scene(sceneId);
      if (scene === undefined) return undefined;
      return reportOf(scene, workspace);
    },

    reports: (workspace) => registry.list().map((scene) => reportOf(scene, workspace)),

    async configured(sceneId, params, workspace) {
      if (registry.scene(sceneId) === undefined) return undefined;
      if (registry.candidatesOf(sceneId).length === 0) return undefined;
      const usable = await usableCandidates(sceneId, params, workspace);
      return usable.length > 0;
    },

    async read(sceneId, params, readOptions) {
      const scene = registry.scene(sceneId);
      if (scene === undefined) {
        return {
          ok: false,
          error: dataError('not-covered', `没有注册场景 '${sceneId}'`),
        };
      }
      const candidates = registry.candidatesOf(sceneId);
      if (candidates.length === 0) {
        return {
          ok: false,
          error: dataError('not-covered', `场景 '${sceneId}' 没有候选`),
        };
      }
      const bindingOf = new Map(candidates.map((candidate) => [candidate.source, candidate.binding]));
      const usable = await usableCandidates(sceneId, params, readOptions.workspace);
      /*
       * 手动指定优先于「可用性过滤」：钉了一个没配 Key 的源，要如实说它没配，
       * 而不是悄悄换一个源继续跑。`declared` 不参与选择，也就不看 pin。
       */
      const pinned = mode === 'declared'
        ? undefined
        : options.pinnedOf?.(readOptions.workspace, scene.id);
      if (pinned !== undefined && candidates.some((candidate) => candidate.source === pinned)
        && !usable.some((candidate) => candidate.source === pinned)) {
        return {
          ok: false,
          error: dataError(
            'unconfigured',
            `场景 '${scene.id}' 手动指定的源 '${pinned}' 还没有完成配置（Token / API Key 缺失）`,
          ),
        };
      }
      if (usable.length === 0) {
        options.event?.('scene.unconfigured', { scene: scene.id });
        return {
          ok: false,
          error: dataError(
            'unconfigured',
            `场景 '${scene.id}' 的候选都没有完成配置（Token / API Key 缺失）`,
          ),
        };
      }
      const sources: readonly SceneSourceInput[] = usable.map((candidate) => ({
        source: candidate.source,
        order: candidate.order,
      }));

      if (mode === 'declared') {
        // 旧行为：只按先验顺序取第一个，不探测、不熔断、不回退、不记账。
        const first = sources[0]!;
        const provider = options.providerOf(first.source);
        if (provider === undefined) {
          return {
            ok: false,
            error: dataError('not-covered', `场景 '${sceneId}' 的首选 '${first.source}' 没有注册 provider`, {
              providerId: first.source,
            }),
          };
        }
        const adapt = bindingOf.get(first.source)?.adapt;
        const result = await reader.read(provider, params, {
          ...(readOptions.workspace === undefined ? {} : { workspace: readOptions.workspace }),
          ...(readOptions.signal === undefined ? {} : { signal: readOptions.signal }),
          ...(readOptions.force === true ? { force: true } : {}),
          accept: (data) => {
            const mapped = applyAdapt(adapt, data);
            return mapped.ok ? scene.validate(mapped.data) : mapped.error.message;
          },
        });
        if (readOptions.signal?.aborted === true) return result;
        if (!result.ok) return result;
        const mapped = applyAdapt(adapt, result.data);
        return mapped.ok
          ? { ...result, data: mapped.data, source: first.source, floorMs: datasetMinIntervalMs(provider) }
          : mapped;
      }

      const plane = planeOf(scene);
      const decision = arbiter.choose(plane, sources, {
        topic: readOptions.topic,
        ...(readOptions.workspace === undefined ? {} : { workspace: readOptions.workspace }),
      });
      if (decision === undefined) {
        return {
          ok: false,
          error: dataError('not-covered', `场景 '${sceneId}' 没有可用候选`),
        };
      }
      if (decision.reason === 'pinned-blocked') {
        // 硬熔断期间不试上游；这就是「钉死的源」此时能给的最诚实的回答。
        return {
          ok: false,
          error: dataError(
            'upstream-error',
            `场景 '${scene.id}' 手动指定的源 '${decision.source}' 连续失败，暂停尝试至冷却结束`,
          ),
        };
      }

      const budgetMs = scene.budgetMs ?? DEFAULT_SCENE_BUDGET_MS;
      const started = nowOf();
      const first = await attempt(scene, decision.source, params, readOptions, false, bindingOf.get(decision.source)?.adapt);
      if (first.ok) {
        arbiter.setIncumbent(readOptions.topic, first.source ?? decision.source, nowOf());
        return first;
      }
      // 手动指定不换源：失败就是失败。
      if (decision.reason === 'pinned') return first;

      if (nowOf() - started + SCENE_MIN_ATTEMPT_MS > budgetMs) return first;

      const second = arbiter.choose(plane, sources, {
        topic: readOptions.topic,
        ...(readOptions.workspace === undefined ? {} : { workspace: readOptions.workspace }),
        forwardOnly: true,
        fallback: true,
        exclude: [decision.source],
      });
      if (second === undefined) return first;
      const retried = await attempt(scene, second.source, params, readOptions, true, bindingOf.get(second.source)?.adapt);
      if (retried.ok) {
        arbiter.setIncumbent(readOptions.topic, retried.source ?? second.source, nowOf());
        options.event?.('scene.failover', {
          scene: scene.id,
          from: decision.source,
          to: retried.source ?? second.source,
          code: first.error?.code ?? '',
        });
      }
      return retried;
    },
  };
}
