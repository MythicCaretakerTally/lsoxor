/**
 * K 线读路径的场景接缝：在 Router 里给 `bars:history` 选 venue。
 *
 * 候选来自目录（已有 caps/covers），不新增 provider binding。湖/缓存命中不算
 * 上游尝试，所以不记样本、也不因为「另一个 venue 可能更好」去双打上游；只有
 * 实际的上游失败（rate-limited / upstream-error）且预算还够时才回退一次。
 *
 * @module dsh-invest/host/invest/bars-selection
 */

import type { FeedResult } from '../feed/index.ts';
import type { VenueCaps } from '../../shared/invest/projection.ts';
import type { SceneSample } from '../../shared/invest/scene.ts';
import type { ScenePlane, SceneSourceInput } from './scenes/arbiter.ts';

/** bars 平面的缺省场景身份（未知市场 / 未声明分组）。 */
export const BARS_SCENE: ScenePlane = {
  id: 'bars:history',
  version: 1,
  budgetMs: 5_000,
  title: { zh: 'K 线历史', en: 'Bar history' },
};

/**
 * 按「可互换分组」拆统计：同一 venue 在 A 股日线与加密分钟线上是两种表现，混在
 * 一个 `(scene, source)` 里会让「谁更可靠」失去意义（D-4 的拆细）。分组本身由
 * provider 在 `history.caps.planes` 里声明，缺省回落到市场键。
 * @param plane - 平面键，如 `stock:cn`；缺省/空串回落到 `bars:history`。
 * @returns 场景身份。
 */
export function barsSceneOf(plane: string | undefined): ScenePlane {
  if (plane === undefined || plane.trim() === '') return BARS_SCENE;
  const key = plane.trim();
  return {
    id: `bars:history:${key}`,
    version: 1,
    budgetMs: 5_000,
    title: { zh: `K 线历史 · ${key}`, en: `Bar history · ${key}` },
  };
}

/**
 * 一个候选的平面键：`history.caps.planes` 里声明的分组优先，缺省就是市场键。
 * @param market - 这次读的市场键；缺省 = 平面未知。
 * @param caps - 候选 venue 的能力投影。
 * @returns 平面键；市场未知时为 undefined。
 */
export function barPlaneKeyOf(market: string | undefined, caps: VenueCaps | undefined): string | undefined {
  const key = market?.trim();
  if (key === undefined || key === '') return undefined;
  const declared = caps?.history?.planes?.[key];
  return declared !== undefined && declared.trim() !== '' ? declared.trim() : key;
}

/** 只依赖仲裁器的三件事；测试可只给这三件。 */
export interface BarSelection {
  order(
    plane: ScenePlane,
    sources: readonly SceneSourceInput[],
    options: {
      readonly topic: string;
      readonly workspace?: string;
      readonly forwardOnly?: boolean;
      readonly exclude?: readonly string[];
    },
  ): readonly string[];
  /** 手动指定的候选；有它时不再补其余候选（pin 排他）。 */
  pinned?(plane: ScenePlane, workspace?: string): string | undefined;
  record(plane: ScenePlane, source: string, sample: SceneSample, retryAfterMs?: number): void;
  setIncumbent(topic: string, source: string, at?: number): void;
  failover?(scene: string, from: string, to: string, code: string): void;
}

/** 一个候选至少要有 venue.id。 */
export interface BarVenueLike {
  readonly venue: { readonly id: string };
}

/**
 * 按场景重排候选；没有仲裁器 / 只有一个候选时保持目录顺序。
 * @param candidates - 已解析的候选。
 * @param selection - 仲裁器。
 * @param options - topic / workspace / 回退选项。
 * @returns 重排后的候选。
 */
export function orderBarCandidates<T extends BarVenueLike>(
  candidates: readonly T[],
  selection: BarSelection | undefined,
  options: {
    readonly topic: string;
    readonly workspace?: string;
    readonly forwardOnly?: boolean;
    readonly exclude?: readonly string[];
    readonly plane?: ScenePlane;
  },
): readonly T[] {
  if (selection === undefined || candidates.length < 2) return candidates;
  const plane = options.plane ?? BARS_SCENE;
  const byId = new Map(candidates.map((candidate) => [candidate.venue.id, candidate]));
  const sources: SceneSourceInput[] = candidates.map((candidate, order) => ({
    source: candidate.venue.id,
    order,
  }));
  const ordered = selection.order(plane, sources, {
    topic: options.topic,
    ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
    ...(options.forwardOnly === true ? { forwardOnly: true } : {}),
    ...(options.exclude === undefined ? {} : { exclude: options.exclude }),
  });
  const result: T[] = [];
  for (const id of ordered) {
    const candidate = byId.get(id);
    if (candidate !== undefined && !result.includes(candidate)) result.push(candidate);
  }
  // 手动指定是排他的：冷却中 order 为空，这就是「不换源」的表达。
  if (selection.pinned?.(plane, options.workspace) !== undefined) return result;
  for (const candidate of candidates) {
    if (!result.includes(candidate)) result.push(candidate);
  }
  return result;
}

/** 一次上游尝试的样本；缓存/湖命中由调用方跳过。 */
export function barSample(
  started: number,
  at: number,
  outcome: 'ok' | 'error',
  code?: string,
  stale?: boolean,
): SceneSample {
  return {
    at: started,
    ms: Math.max(0, at - started),
    outcome,
    ...(stale === true ? { stale: true as const } : {}),
    ...(code === undefined ? {} : { code }),
  };
}

/** 记一次 bars 上游尝试。 */
export function noteBarAttempt(
  plane: ScenePlane,
  venueId: string,
  sample: SceneSample,
  selection: BarSelection | undefined,
): void {
  selection?.record(plane, venueId, sample);
}

/** 成功后的现任。 */
export function noteBarIncumbent(
  topic: string,
  venueId: string,
  selection: BarSelection | undefined,
): void {
  selection?.setIncumbent(topic, venueId);
}

/**
 * 这次失败值不值得换下一个 venue。
 *
 * `not-covered` / `bad-args` 换源也没用；`cancelled` 是调用方要求停；
 * `rate-limited` / `upstream-error` 才可能是「这个源暂时不行」。
 * @param code - FeedError 的码。
 * @returns 是否回退。
 */
export function retryableBarError(code: string): boolean {
  return code === 'rate-limited' || code === 'upstream-error';
}

/** 上游尝试的计数（缓存/湖为 0 时不算）。 */
export function attemptedUpstream(result: FeedResult): boolean {
  return (result.sources?.upstream ?? 0) > 0;
}
