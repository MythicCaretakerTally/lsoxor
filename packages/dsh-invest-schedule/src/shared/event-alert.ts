// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 事件提醒（event-alert）的持久化契约：订阅 spec、候选、命中与任务 payload。
 *
 * 这是本包**唯一**留下的处理器。spec 落在任务的 `payload.spec`，服务再往
 * `payload.state` 写 cursor 与最近命中的 `occurrenceKey`；两者都由这里的 schema
 * 校验，动作面与界面共用同一份。
 *
 * @module dsh-invest-schedule/shared/event-alert
 */

import { z } from 'zod';
import { INSTANT_RE } from './schedule.ts';
import {
  agentSessionIdsSchema,
  deliveryTargetResultSchema,
  legacyDeliverySchema,
  normalizeAgentSessionIds,
} from './delivery.ts';

/** 处理器 id。旧任务里的兼容 id 不再注册，见 `RETIRED_HANDLERS`。 */
export const EVENT_ALERT_HANDLER = 'event-alert';

/** 订阅的最短节奏；与 `every` 任务的下限一致。 */
export const EVENT_MIN_EVERY_MS = 60_000;
/** 订阅的最长节奏。 */
export const EVENT_MAX_EVERY_MS = 86_400_000;
/** 首跑（没有 cursor）最多回看这么久。 */
export const EVENT_MAX_LOOKBACK_MS = 30 * 24 * 60 * 60_000;
/** 每个任务保留的命中记录数；与状态里的 occurrenceKey 窗口同值。 */
export const EVENT_HIT_RETENTION = 200;
/** 一次运行最多送进模型的候选数。 */
export const EVENT_MAX_JUDGE_BATCH = 20;
/** 一次判定（单条）的超时。 */
export const EVENT_JUDGE_TIMEOUT_MS = 20_000;

const instant = z.string().regex(INSTANT_RE, 'expected a canonical millisecond UTC instant');

function text(max: number): z.ZodString {
  return z.string().min(1).max(max);
}

/** 一个标的的结构化身份；不解析 instrument 串。 */
export const eventSubjectSchema = z.object({
  venue: text(64),
  ticker: text(128),
  market: text(64).optional(),
  assetClass: text(32).optional(),
  family: text(32).optional(),
}).strict();

/** 一条订阅。 */
export const eventWatchSpecSchema = z.object({
  /** 提醒标题；投递正文的第一行。 */
  title: text(120),
  /** 结构化标的；事件源可以只用 query（例如全市场公告检索）。 */
  subjects: z.array(eventSubjectSchema).max(50).optional(),
  /** 自然语言查询；关键词与 LLM 判定的主输入。 */
  query: text(2_000),
  /** 只跑这些源；缺省 = 全部已注册源。 */
  sources: z.array(text(64)).max(24).optional(),
  /** 轮询节奏（毫秒，≥60s，整分钟）。 */
  every: z.number().int().min(EVENT_MIN_EVERY_MS).max(EVENT_MAX_EVERY_MS).multipleOf(60_000),
  /** 首跑回看窗口。 */
  lookbackMs: z.number().int().min(EVENT_MIN_EVERY_MS).max(EVENT_MAX_LOOKBACK_MS),
  /** detail 源取数时用的界面语言；缺省 zh。 */
  locale: z.enum(['zh', 'en']).optional(),
  /** 判定。keywords 先过滤；prompt 给了才进模型。 */
  judge: z.object({
    keywords: z.array(text(64)).max(64).optional(),
    prompt: text(4_000).optional(),
    model: z.object({ provider: text(64), model: text(128) }).strict().optional(),
  }).strict().optional(),
  /** 投递目标；空数组表示只记录命中，供用户在页面里查看。 */
  agentSessionIds: agentSessionIdsSchema.optional(),
  /** 仅用于解码旧 payload；新写入只产生 agentSessionIds。 */
  delivery: z.enum(['inbox', 'host']).optional(),
}).strict();

/** 一条订阅。 */
export type EventWatchSpec = z.infer<typeof eventWatchSpecSchema>;

/**
 * 订阅的投递目标。
 *
 * 旧 payload 没有 `agentSessionIds`：`delivery: 'host'` 用任务上那个创建者会话
 * 作为唯一目标，`inbox` 没有目标。新 payload 直接读列表。
 * @param spec - 订阅。
 * @param taskSessionId - 任务上记录的创建者会话。
 * @returns 去重后的目标列表。
 */
export function eventTargetsOf(spec: EventWatchSpec, taskSessionId?: string): string[] {
  if (spec.agentSessionIds !== undefined) return normalizeAgentSessionIds(spec.agentSessionIds);
  return spec.delivery === 'host' && taskSessionId !== undefined && taskSessionId !== ''
    ? [taskSessionId]
    : [];
}

/** 源产出的候选；`id` 只需在源内稳定。 */
export const eventCandidateSchema = z.object({
  id: text(256),
  at: instant,
  title: text(1_000),
  summary: z.string().max(8_000).optional(),
  url: z.string().max(2_000).optional(),
  subjects: z.array(eventSubjectSchema).max(50).optional(),
}).strict();

/** 候选。 */
export type EventCandidate = z.infer<typeof eventCandidateSchema>;

/** 判定结果。`miss` 不写进 hits；`unknown` 写但不投递。 */
export const eventVerdictSchema = z.enum(['keyword', 'llm', 'unknown']);

/** 判定结果。 */
export type EventVerdict = z.infer<typeof eventVerdictSchema>;

/** 命中记录。 */
export const eventHitSchema = z.object({
  id: text(256),
  taskId: text(256),
  /** `${source}:${candidate.id}`；去重与 cursor 的键。 */
  occurrenceKey: text(512),
  source: text(128),
  candidateId: text(512),
  at: instant,
  title: text(1_000),
  summary: z.string().max(8_000).optional(),
  url: z.string().max(2_000).optional(),
  verdict: eventVerdictSchema,
  /** 模型给的一句理由；关键词命中时是命中的关键词。 */
  reason: z.string().max(2_000).optional(),
  /** 每个目标会话的投递结果；空数组表示只记录命中。 */
  deliveries: z.array(deliveryTargetResultSchema).max(16).optional(),
  /** 旧命中记录的解码字段；新命中只写 deliveries。 */
  delivery: legacyDeliverySchema.optional(),
  deliveryRef: z.string().max(256).optional(),
  deliveryError: z.string().max(2_000).optional(),
  createdAt: instant,
}).strict();

/** 一条命中。 */
export type EventHit = z.infer<typeof eventHitSchema>;

/** 服务写入 `payload.state` 的游标。 */
export const eventWatchStateSchema = z.object({
  /** 上次处理到的时刻；重启从这里续。 */
  cursor: instant.optional(),
  /** 最近处理过的 occurrenceKey（去重窗口）。 */
  recent: z.array(z.string().min(1).max(512)).max(1_000).optional(),
  /** 上次运行的时刻，诊断用。 */
  lastRunAt: instant.optional(),
  /** 上次运行没有覆盖到的标的/源；不静默丢。 */
  notCovered: z.array(z.string().max(512)).max(128).optional(),
  /** 上次运行的错误摘要（不阻止下一次）。 */
  lastError: z.string().max(2_000).optional(),
}).strict();

/** 状态。 */
export type EventWatchState = z.infer<typeof eventWatchStateSchema>;

/** 任务 payload：spec 是订阅，state 是服务写的游标。 */
export const eventAlertPayloadSchema = z.object({
  spec: eventWatchSpecSchema,
  state: eventWatchStateSchema.optional(),
}).strict();

/** payload。 */
export type EventAlertPayload = z.infer<typeof eventAlertPayloadSchema>;

/** 源的展示信息（`ctx.investEventSources.list()` 与 `/tasks` 的 `sources`）。 */
export interface EventSourceInfo {
  readonly id: string;
  readonly title: { readonly zh: string; readonly en: string };
  /** 源自己声明的回看上限；服务会取 `min(spec.lookbackMs, windowMs)`。 */
  readonly windowMs?: number;
}

/** 订阅句柄。`subscribe` 同步返回；持久化失败通过 `ready` 暴露。 */
export interface EventWatchHandle {
  readonly id: string;
  /** 任务写入结果；失败时 reject。方法会先等它。 */
  readonly ready: Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  dispose(): Promise<void>;
}

/** 订阅列表里的一行。 */
export interface EventWatchInfo {
  readonly id: string;
  readonly title: string;
  readonly spec: EventWatchSpec;
  readonly status: 'active' | 'paused' | 'ended' | 'disabled';
  readonly nextAt?: string;
  readonly cursor?: string;
  readonly lastRunAt?: string;
}
