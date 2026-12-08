// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 把执行会话的 per-session clock 投影成一条「应用内置」定时任务声明。
 *
 * 调度仍由 executor clock 驱动；这里只读每条会话的 nextAt / lastAt / schedule。
 *
 * @module dsh-invest/host/trading/executor-schedule
 */

import type { ClockSchedule } from 'dsh-invest-executor-clock';
import type { LocalizedText } from '../../shared/locale.ts';
import { instantOf } from '../schedule/instant.ts';
import type {
  ScheduleChild,
  ScheduleProjection,
  ScheduleRunView,
  ScheduleStatus,
} from '../schedule/types.ts';
import type { ExecutorSessionSchedulerStatus } from './executor-session-runtime.ts';

/** 装配侧只用到 host 的这一个读数。 */
export interface ExecutorScheduleHost {
  schedulerStatuses(): readonly ExecutorSessionSchedulerStatus[];
}

/** 一个工作区根上的执行会话栈。 */
export interface ExecutorScheduleStack {
  readonly host: ExecutorScheduleHost;
}

const TITLE: LocalizedText = { zh: '执行会话调度', en: 'Executor session schedules' };
const CADENCE: LocalizedText = {
  zh: '每个执行会话按自身策略',
  en: 'Per executor session policy',
};

/** 调度规则的展示文本。 */
function scheduleText(schedule: ClockSchedule | undefined): LocalizedText {
  if (schedule === undefined) return { zh: '没有调度', en: 'No schedule' };
  if (schedule.kind === 'every') {
    const minutes = schedule.everyMs / 60_000;
    const text = minutes >= 60 ? `每 ${String(minutes / 60)} 小时` : `每 ${String(minutes)} 分钟`;
    return { zh: text, en: minutes >= 60 ? `Every ${String(minutes / 60)} hour(s)` : `Every ${String(minutes)} min` };
  }
  if (schedule.kind === 'cron') {
    return { zh: `${schedule.expression} · ${schedule.timeZone}`, en: `${schedule.expression} · ${schedule.timeZone}` };
  }
  return { zh: schedule.rrule, en: schedule.rrule };
}

/** 状态映射：clock 的 stopped 对应 ended，其余在跑。 */
function statusOf(status: ExecutorSessionSchedulerStatus['status']): ScheduleStatus {
  return status === 'stopped' ? 'ended' : 'active';
}

/** 一条会话的运行摘要；只保留最近一次 tick。 */
function runOf(status: ExecutorSessionSchedulerStatus): ScheduleRunView | undefined {
  const at = instantOf(status.lastAt);
  return at === undefined ? undefined : { at, ok: true };
}

/** 一条会话的子项。 */
function childOf(root: string, status: ExecutorSessionSchedulerStatus): ScheduleChild {
  const nextAt = instantOf(status.nextAt);
  const lastRun = runOf(status);
  return {
    id: status.executorSessionId,
    title: { zh: status.label, en: status.label },
    cadence: scheduleText(status.schedule),
    status: statusOf(status.status),
    ...(nextAt === undefined ? {} : { nextAt }),
    ...(lastRun === undefined ? {} : { lastRun }),
    detail: { zh: root, en: root },
    executorSessionId: status.executorSessionId,
  };
}

/**
 * 造一条执行会话调度的声明。
 * @param stacks - 现读所有工作区的执行会话栈。
 * @returns 声明。
 */
export function executorSchedulesDeclaration(
  stacks: () => Iterable<readonly [string, ExecutorScheduleStack]>,
): ScheduleProjection {
  const children = (): readonly ScheduleChild[] => {
    const out: ScheduleChild[] = [];
    for (const [root, stack] of stacks()) {
      for (const status of stack.host.schedulerStatuses()) out.push(childOf(root, status));
    }
    return out;
  };
  return {
    id: 'core:executor-schedules',
    owner: 'dsh-invest',
    origin: 'built-in',
    title: TITLE,
    cadence: CADENCE,
    status: () => 'active',
    nextAt: () => {
      let next: number | undefined;
      for (const child of children()) {
        const at = child.nextAt === undefined ? undefined : Date.parse(child.nextAt);
        if (at === undefined || !Number.isFinite(at)) continue;
        next = next === undefined ? at : Math.min(next, at);
      }
      return instantOf(next);
    },
    lastRun: () => {
      let latest: ScheduleRunView | undefined;
      for (const child of children()) {
        const run = child.lastRun;
        if (run === undefined) continue;
        if (latest === undefined || run.at > latest.at) latest = run;
      }
      return latest;
    },
    children,
  };
}
