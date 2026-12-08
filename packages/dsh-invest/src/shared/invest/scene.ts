// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 场景契约（双半共享）。
 *
 * 场景由**消费方**（应用插件）声明：一个语义槽位 + 载荷版本 + 校验函数。核心不
 * 解释 `market:global` 的字段含义，只维护“谁能供它”和“谁供得怎么样”。这条边界
 * 是微内核判据的直接落点：核心里出现“全球快照/涨跌家数”就是缺陷。
 *
 * 绑定（provider 自荐）与场景分两张表：插件加载顺序不定，绑定可以先于场景到达，
 * join 在读时做。候选身份是 `source`（dataset id），不是 npm 包名 —— 同一个包里
 * 可以有两个 dataset，它们的表现必须分开记。
 *
 * @module dsh-invest/shared/invest/scene
 */

import type { LocalizedText } from '../locale.ts';
import { isDatasetId } from './dataset.ts';

/**
 * 场景 id：`<app>:<local>[:<plane>]`，各段小写。
 *
 * 与 dataset id 同形，但多允许后接平面段：核心自有的 K 线场景是
 * `bars:history[:<plane>]`，而平面按区域再拆（`bars:history:stock:cn`）。
 * 不在这里放开，pin / exclude 路由会把所有 K 线平面判成非法 id 回 400。
 */
const SCENE_ID = /^[a-z0-9][a-z0-9._-]*(?::[a-z0-9][a-z0-9._-]*)+$/;

/**
 * 判断一个值是不是合法的场景 id。
 * @param value - 待判定的值。
 * @returns 形如 `market:global` / `bars:history:stock:cn` 时为 true。
 */
export function isSceneId(value: unknown): value is string {
  return typeof value === 'string' && SCENE_ID.test(value);
}

/** venue id：小写单段。 */
const VENUE_SOURCE_ID = /^[a-z0-9][a-z0-9._-]*$/;

/**
 * 一个候选源的 id：dataset 平面是 `<app>:<local>`，K 线平面是 venue id。
 *
 * pin / exclude 的 body 走这一条：只认 dataset id 会把 K 线平面的全部写请求打成
 * 400 —— 那里的候选是 `tencent.sh` 这种 venue id，没有冒号。
 * @param value - 待判定的值。
 * @returns 形如 `market:global` 或 `eastmoney.sh.stock` 时为 true。
 */
export function isSceneSourceId(value: unknown): value is string {
  return typeof value === 'string' && (isDatasetId(value) || VENUE_SOURCE_ID.test(value));
}

/** 部署方的场景选择开关。 */
export const SCENE_SELECTION_MODES = ['auto', 'declared'] as const;

/** 场景选择模式：`declared` = 只按先验顺序取第一个（旧行为）。 */
export type SceneSelectionMode = (typeof SCENE_SELECTION_MODES)[number];

/** 默认模式。 */
export const DEFAULT_SCENE_SELECTION: SceneSelectionMode = 'auto';

/** 部署方字段名（与 `Config` 逐项比对）。 */
export const SCENE_SELECTION_FIELDS = ['sceneSelection'] as const;

/** 默认预算；场景可覆盖。 */
export const DEFAULT_SCENE_BUDGET_MS = 2_000;

/** 默认场景轮询下限（与 dataset 地板同值）。 */
export const DEFAULT_SCENE_MIN_INTERVAL_MS = 5_000;

/**
 * 一个场景的声明。
 *
 * `validate` 是载荷契约的唯一运行时判据：返回 `true` 才算成功，返回字符串（或
 * 抛错）都记 `malformed`。它必须纯、快、不碰 IO —— 每次读过都要跑。
 */
export interface SceneDeclaration {
  /** 稳定 id，例如 `market:global`。 */
  readonly id: string;
  /** 载荷版本；形状变了就 +1，旧绑定自动退出候选。 */
  readonly version: number;
  /** 诊断用展示名；按界面路径写，例如 `行情 > 全球 > 全球资产快照`。 */
  readonly title: LocalizedText;
  /** 载荷校验；`true` 通过，字符串是失败原因。 */
  readonly validate: (data: unknown) => true | string;
  /**
   * 允许的 source 名单；缺席 = 不限制，空数组 = 这个场景没有候选。
   *
   * 应用只能**收紧**：名单里出现没有自荐的 source 不会凭空产生候选。
   */
  readonly accept?: readonly string[];
  /** 先验顺序；缺席 = 按自荐顺序。 */
  readonly order?: readonly string[];
  /** 一次逻辑读取的预算，默认 {@link DEFAULT_SCENE_BUDGET_MS}。 */
  readonly budgetMs?: number;
  /** 轮询下限，默认 {@link DEFAULT_SCENE_MIN_INTERVAL_MS}。 */
  readonly minIntervalMs?: number;
}

/**
 * provider 的一次自荐：我能以这个版本供这个场景。
 *
 * 同一个 `source` 可以同时供多个场景；同一个场景可以有多个 source。版本必须与
 * 场景声明的 `version` 相等才成为候选。
 */
export interface SceneBinding {
  /** 场景 id。 */
  readonly scene: string;
  /** 我实现的载荷版本。 */
  readonly sceneVersion: number;
  /** 我的 dataset id，例如 `sina:global`。 */
  readonly source: string;
  /** 提供它的 npm 包名，只用于诊断。 */
  readonly plugin?: string;
  /**
   * 候选自报「现在能不能读」——典型是 Token/API Key 是否已配置。
   *
   * 返回 false 的候选**不进选择、不记样本、不触发熔断**；全部候选都 false 时
   * 场景返回 `unconfigured`，卡片据此默认隐藏。缺省 = 总是可读。
   * 允许异步（凭据域解析跨异步边界）；每次读前现问一次。
   */
  readonly available?: () => boolean | Promise<boolean>;
  /**
   * 这组参数是否归这个候选供。
   *
   * 与 `available` 分开：`available` 只回答「凭据配没配」，供诊断与全缺省判断；
   * 覆盖范围是请求相关的（例如 TuShare 的指数估值只覆盖 A 股），所以 params 进来。
   * 返回 false 的候选不进选择、不记样本。
   */
  readonly supports?: (query: {
    readonly params: unknown;
    readonly workspace?: string;
  }) => boolean | Promise<boolean>;
  /**
   * 把 dataset 的载荷映射成场景声明的形状。
   *
   * 场景的载荷契约归**应用**所有，而 dataset 的形状归 provider 自己的上游所有。
   * 同一份 dataset 供两个场景、或第二家源的字段与主源不同时，映射放在这里 ——
   * 缓存仍按原始载荷共享，映射只作用于这一次读取的返回值。
   *
   * 与 `validate` 同一条纪律：必须纯、快、不碰 IO；每次读取可能调用两次（一次在
   * 校验前、一次在返回前）。
   */
  readonly adapt?: (data: unknown) => unknown;
}

/**
 * 这些失败只说明「这组参数不归这个候选」或「凭据没配」，不是候选的质量。
 *
 * 它们仍算一次尝试（推进 `lastAttemptAt`），但不进打分窗口，也不触发熔断。
 */
export const NEUTRAL_SCENE_CODES = ['not-covered', 'bad-args', 'unavailable'] as const;

/** 这个失败码是否只表示「不覆盖 / 参数不对 / 未配置」。 */
export function isNeutralSceneCode(code: string | undefined): boolean {
  return code !== undefined && (NEUTRAL_SCENE_CODES as readonly string[]).includes(code);
}

/**
 * 一条尝试样本。
 *
 * `outcome` 只有三种：成功、失败、载荷不合格。超时是 `error`；用户取消不记账
 * （不产生样本）。`stale` 表示这次返回的是 last-good —— 它仍然是失败，只是数据
 * 还能用。
 */
export interface SceneSample {
  /** 发起时刻（epoch ms）。 */
  readonly at: number;
  /** 从发起上游到载荷通过校验的耗时。 */
  readonly ms: number;
  /** 结果。 */
  readonly outcome: 'ok' | 'error' | 'malformed';
  /** 这次返回的是 last-good。 */
  readonly stale?: true;
  /** 失败原因（诊断用）；成功时省略。属于 {@link NEUTRAL_SCENE_CODES} 时不算质量。 */
  readonly code?: string;
}

/** 诊断里的一个候选读数。 */
export interface SceneCandidateReport {
  /** 候选身份（dataset id）。 */
  readonly source: string;
  /** 展示用份额（`utility / Σutility`），只用于诊断。 */
  readonly weight: number;
  /** 窗口内样本数。 */
  readonly n: number;
  /** 窗口内成功率；没有样本时为 null。 */
  readonly okRate: number | null;
  /** 成功样本的耗时中位数；没有成功样本时为 null。 */
  readonly p50Ms: number | null;
  /** 被这个工作区排除。 */
  readonly excluded: boolean;
  /** 熔断/软降级中。 */
  readonly blocked: boolean;
  /** 硬熔断截止时刻；没有熔断时省略或为 null。 */
  readonly breakerUntil?: number | null;
  /** 候选是否通过 `available()`（Token/API Key 已配置）；未知时省略。 */
  readonly configured?: boolean;
  /** 最近一次非成功尝试。 */
  readonly lastError: { readonly code: string; readonly at: number } | null;
  /** 最近一次尝试时刻。 */
  readonly lastSampleAt: number | null;
}

/** 诊断里的一个场景读数。 */
export interface SceneReport {
  readonly id: string;
  readonly version: number;
  readonly title: LocalizedText;
  /** 一个新订阅会选谁；没有候选时为 null。 */
  readonly next: string | null;
  /** 选择理由（max-utility / probe-cold / pinned / …）。 */
  readonly reason: string | null;
  readonly candidates: readonly SceneCandidateReport[];
  /** 这个工作区手动指定的候选；`null`/缺席 = 自动调度。 */
  readonly pinned?: string | null;
}

/** 诊断用的场景投影。 */
export interface SceneInfo {
  readonly id: string;
  readonly version: number;
  readonly title: LocalizedText;
  /** 当前版本的候选 source，按先验顺序。 */
  readonly candidates: readonly string[];
  /** 这个场景的轮询下限（ms）；与 sceneRuntime 的调度同口径。 */
  readonly minIntervalMs: number;
}
