// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 双半共享的常量与纯函数 —— **不许 import zod**。
 *
 * 浏览器半只要这些值(路由前缀、筛选、展示投影);把它和 zod schema 放在同一个模块里
 * 会让整个 zod 进客户端产物。schema 与 `z.infer` 类型在 `schedule.ts`,那里再 re-export
 * 本文件的常量。
 *
 * @module dsh-invest-schedule/shared/constants
 */

import type {
  ScheduleFilter,
  ScheduleStatus,
  ScheduleTask,
  ScheduleTaskView,
  ScheduleTiming,
} from './schedule.ts';

/** domain 名。宿主 `UNIT_NAME_RE` 只允许 `[a-z][a-z0-9_]*`。 */
export const SCHEDULE_DOMAIN_NAME = 'dsh_invest_schedule';

/** 浏览器侧的 locale 命名空间。 */
export const SCHEDULE_NAMESPACE = 'dsh-invest-schedule';

/** 宿主路由前缀。 */
export const SCHEDULE_ROUTE_PREFIX = '/dsh-invest-schedule';

/** domain 版本。tasks/runs 形状没变，hits 是新增表；不引入 v2 / 兼容声明。 */
export const SCHEDULE_DOMAIN_VERSION = 1;

/** 一个处理器名与它的展示信息。 */
export interface ScheduleHandlerInfo {
  readonly id: string;
  /** 稳定的短名(不翻译);界面用字典翻译已知的处理器。 */
  readonly label: string;
}

/**
 * 内置处理器：只剩事件提醒。执行会话的拍子由 `dsh-invest-executor-clock` 自驱，
 * 行情预警与复盘判定各自走订阅/自己的校验任务，不再经过本包。
 */
export const BUILTIN_HANDLERS: readonly ScheduleHandlerInfo[] = Object.freeze([
  { id: 'event-alert', label: 'Event alert' },
]);

/** 归一化任务为视图。 */
export function taskView(task: ScheduleTask): ScheduleTaskView {
  const nextAt = task.status === 'active' ? task.nextAttemptAt ?? task.scheduledAt : undefined;
  return {
    id: task.id,
    title: task.title,
    handler: task.handler,
    payload: task.payload,
    ...(task.workspace === undefined ? {} : { workspace: task.workspace }),
    ...(task.sessionId === undefined ? {} : { sessionId: task.sessionId }),
    timing: task.timing,
    ...(task.rule === undefined ? {} : { rule: task.rule }),
    scheduledAt: task.scheduledAt,
    status: task.status,
    ...(task.disabledReason === undefined ? {} : { disabledReason: task.disabledReason }),
    failures: task.failures,
    ...(task.nextAttemptAt === undefined ? {} : { nextAttemptAt: task.nextAttemptAt }),
    ...(nextAt === undefined ? {} : { nextAt }),
    ...(task.lastResult === undefined ? {} : { lastResult: task.lastResult }),
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

/** 时间规则的规范化比较键:等价编辑靠它判断“规则没变”。 */
export function timingKey(timing: ScheduleTiming): string {
  return timing.kind === 'cron'
    ? `cron\n${timing.expression.trim()}\n${timing.timeZone.trim()}`
    : `rrule\n${timing.rrule.split('\n').map((line) => line.trim()).filter((line) => line !== '').join('\n')}`;
}

/** 状态筛选。 */
export function matchesFilter(status: ScheduleStatus, filter: ScheduleFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'ended') return status === 'ended' || status === 'disabled';
  return status === filter;
}

/** 搜索:标题与处理器名的不区分大小写子串。 */
export function matchesSearch(task: ScheduleTaskView, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  return task.title.toLowerCase().includes(needle) || task.handler.toLowerCase().includes(needle);
}
