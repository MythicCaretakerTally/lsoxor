// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自动化任务的 zod schema 与 `z.infer` 类型。
 *
 * 这里是**唯一**的持久记录形状:宿主半用同一份 schema 校验写入与读取。常量与纯函数
 * 在 `constants.ts`,并由本文件 re-export;浏览器半只从那边取 value,避免把 zod 打进
 * 客户端产物。
 *
 * @module dsh-invest-schedule/shared/schedule
 */

import { z } from 'zod';
import { SCHEDULE_DOMAIN_VERSION, SCHEDULE_DOMAIN_NAME, SCHEDULE_NAMESPACE, SCHEDULE_ROUTE_PREFIX } from './constants.ts';

export * from './constants.ts';

/** 毫秒精度的四位数年份 UTC 时刻。 */
export const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const instant = z.string().regex(INSTANT_RE, 'expected a canonical millisecond UTC instant');

/** 五字段 cron + 显式 IANA 时区;表达式本身由 host 用共享时间工具校验。 */
export const cronTimingSchema = z.object({
  kind: z.literal('cron'),
  expression: z.string().min(1),
  timeZone: z.string().min(1),
}).strict();

/** 两行 RRULE(DTSTART + RRULE);DTSTART 提供锚点与时区。 */
export const rruleTimingSchema = z.object({
  kind: z.literal('rrule'),
  rrule: z.string().min(1),
}).strict();

/**
 * 时间规则。rrule 与 cron 都是一等:两者都保留自己的权威表达式,
 * 不互相转换。
 */
export const timingSchema = z.discriminatedUnion('kind', [cronTimingSchema, rruleTimingSchema]);

/** 一次性时刻：`at` 就是唯一的发生时点。 */
export const onceRuleSchema = z.object({
  kind: z.literal('once'),
  at: instant,
}).strict();

/** 固定间隔。`everyMs` 取整分钟（60s..24h），锚点由调用方显式给出。 */
export const everyRuleSchema = z.object({
  kind: z.literal('every'),
  everyMs: z.number().int().min(60_000).max(86_400_000).multipleOf(60_000),
  anchor: instant,
}).strict();

const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:mm');

/** 每天固定钟点；`timeZone` 是显式 IANA 时区。 */
export const dailyRuleSchema = z.object({
  kind: z.literal('daily'),
  time: clockTime,
  timeZone: z.string().min(1),
}).strict();

/** 每周固定钟点与星期（0=周日）；`weekdays` 至少一个。 */
export const weeklyRuleSchema = z.object({
  kind: z.literal('weekly'),
  time: clockTime,
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  timeZone: z.string().min(1),
}).strict();

/**
 * 新建/编辑时可接受的规则。
 *
 * 存储仍用 {@link timingSchema}（cron/rrule）——`once/every/daily/weekly` 在写入前
 * 被规范化成等价的 cron/rrule，老客户端与老记录不需要迁移。
 */
export const ruleInputSchema = z.discriminatedUnion('kind', [
  cronTimingSchema,
  rruleTimingSchema,
  onceRuleSchema,
  everyRuleSchema,
  dailyRuleSchema,
  weeklyRuleSchema,
]);

/** 用户输入的规则。 */
export type ScheduleRuleInput = z.infer<typeof ruleInputSchema>;

/** 一次执行的结果摘要;`ok` 为 false 时 `error` 一定有值。 */
export const lastResultSchema = z.object({
  at: instant,
  occurrenceAt: instant,
  ok: z.boolean(),
  durationMs: z.number().int().min(0),
  error: z.string().optional(),
}).strict();

/** 任务状态。disabled 是“有记录但不再调度”,与 ended(规则耗尽)区分。 */
export const taskStatusSchema = z.enum(['active', 'paused', 'ended', 'disabled']);

/** 停用原因。 */
export const disabledReasonSchema = z.enum(['failures', 'workspace-missing', 'handler-missing', 'invalid-timing']);

/**
 * tasks 表的一条记录。所有字段都显式写出;新增字段必须 optional 并在读取时归一化。
 */
export const taskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(120),
  handler: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
  workspace: z.string().min(1).optional(),
  sessionId: z.string().min(1).optional(),
  timing: timingSchema,
  /** 用户输入的原始规则；老记录没有它，仍按 `timing` 编辑。 */
  rule: ruleInputSchema.optional(),
  scheduledAt: instant,
  status: taskStatusSchema,
  disabledReason: disabledReasonSchema.optional(),
  failures: z.number().int().min(0),
  nextAttemptAt: instant.optional(),
  lastResult: lastResultSchema.optional(),
  createdAt: instant,
  updatedAt: instant,
}).strict();

/** 任务记录。 */
export type ScheduleTask = z.infer<typeof taskSchema>;

/** 时间规则。 */
export type ScheduleTiming = z.infer<typeof timingSchema>;

/** 最近一次执行结果。 */
export type ScheduleLastResult = z.infer<typeof lastResultSchema>;

/** 任务状态。 */
export type ScheduleStatus = z.infer<typeof taskStatusSchema>;

/** runs 表的触发方式。 */
export const runTriggerSchema = z.enum(['schedule', 'manual', 'catchup']);

/**
 * runs 表的一条记录。key 是 run.id;任务删除时由服务按任务裁剪。
 */
export const runSchema = z.object({
  id: z.string().min(1),
  taskId: z.string().min(1),
  trigger: runTriggerSchema,
  occurrenceAt: instant,
  startedAt: instant,
  finishedAt: instant,
  ok: z.boolean(),
  durationMs: z.number().int().min(0),
  error: z.string().optional(),
}).strict();

/** 一次运行记录。 */
export type ScheduleRun = z.infer<typeof runSchema>;

/** 触发方式。 */
export type ScheduleRunTrigger = z.infer<typeof runTriggerSchema>;

/** 列表筛选。ended 同时包含 disabled,使停用任务不会从界面消失。 */
export type ScheduleFilter = 'active' | 'paused' | 'ended' | 'all';

/** 界面与动作消费的任务视图:比记录多一个“下次触发”的归一化字段。 */
export interface ScheduleTaskView {
  readonly id: string;
  readonly title: string;
  readonly handler: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly workspace?: string;
  readonly sessionId?: string;
  readonly timing: ScheduleTiming;
  /** 用户输入的原始规则（新建/编辑时保留）；老记录没有它。 */
  readonly rule?: ScheduleRuleInput;
  /** 已提交的发生时点。 */
  readonly scheduledAt: string;
  readonly status: ScheduleStatus;
  readonly disabledReason?: 'failures' | 'workspace-missing' | 'handler-missing' | 'invalid-timing';
  readonly failures: number;
  /** 退避中的下次尝试。没有退避时 undefined。 */
  readonly nextAttemptAt?: string;
  /** 界面排序与显示用:active 取 nextAttemptAt ?? scheduledAt,其余为 undefined。 */
  readonly nextAt?: string;
  readonly lastResult?: ScheduleLastResult;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** 新建任务的输入。 */
export interface CreateScheduleInput {
  /** 调用方预先生成的任务 id；省略时服务生成。订阅句柄需要同步拿到 id。 */
  readonly id?: string;
  readonly title: string;
  readonly handler: string;
  readonly payload?: Readonly<Record<string, unknown>>;
  readonly workspace?: string;
  readonly sessionId?: string;
  /** once/every/daily/weekly 会在写入前规范化成 cron/rrule。 */
  readonly timing: ScheduleRuleInput;
}

/** 编辑任务只改这些字段;status 走 pause/resume。 */
export interface UpdateSchedulePatch {
  readonly title?: string;
  readonly handler?: string;
  readonly payload?: Readonly<Record<string, unknown>>;
  readonly timing?: ScheduleRuleInput;
  /** undefined = 不改；null = 清成全局；字符串 = 新工作区。 */
  readonly workspace?: string | null;
}

/** 重新导出常量,host 侧只需要一个 import 路径。 */
export { SCHEDULE_DOMAIN_NAME, SCHEDULE_DOMAIN_VERSION, SCHEDULE_NAMESPACE, SCHEDULE_ROUTE_PREFIX };
