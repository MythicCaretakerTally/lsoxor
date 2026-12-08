/**
 * 纯格式化:时间、状态、处理器名。没有 React,也没有请求。
 *
 * @module dsh-invest-schedule/client/format
 */

import type { ScheduleRuleInput, ScheduleStatus, ScheduleTaskView, ScheduleTiming } from '../shared/schedule.ts';
import type { BilingualText, DeclaredScheduleRun, DeclaredScheduleStatus } from '../shared/declared.ts';
import type { Translate } from './i18n.ts';

/** 语言 id → Intl 标签。 */
function tagOf(locale: string | undefined): string {
  return locale?.toLowerCase().startsWith('zh') === true ? 'zh-CN' : 'en-US';
}

/** 本地日期时间。 */
export function formatDateTime(iso: string | undefined, locale: string | undefined): string {
  if (iso === undefined) return '—';
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return iso;
  try {
    return new Intl.DateTimeFormat(tagOf(locale), {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(at));
  } catch {
    return iso;
  }
}

/** 距下次触发的倒计时:一天以内给 HH:MM:SS,更远给「N 天 HH:MM」。 */
export function countdownText(iso: string | undefined, now: number, t: Translate): string {
  if (iso === undefined) return '';
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const delta = at - now;
  if (delta <= 0) return t('countdown.due');
  const total = Math.floor(delta / 1000);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const seconds = total % 60;
  const pad = (value: number): string => String(value).padStart(2, '0');
  if (days > 0) return t('countdown.days', { days, time: `${pad(hours)}:${pad(minutes)}` });
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/** 执行耗时:一秒以内按毫秒,一分钟以内按秒,更长按整秒。 */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms / 1000)}s`;
}

/** 时钟时间(24 小时制,列对齐靠 tabular-nums)。 */
export function clockOf(iso: string | undefined, locale: string | undefined): string {
  if (iso === undefined) return '—';
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '—';
  try {
    return new Intl.DateTimeFormat(tagOf(locale), {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(at));
  } catch {
    return iso;
  }
}

/** 本地日历日序号;跨时区比较没用,只用于判断“今天/明天/几天后”。 */
function localDay(at: number): number {
  const date = new Date(at);
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

/**
 * 相对日:今天/明天、一周内用星期几、更远用月日。
 * 列表的时间列和详情的下次触发都读它,两处不能各说各话。
 */
export function dayOf(iso: string | undefined, now: number, locale: string | undefined, t: Translate): string {
  if (iso === undefined) return '';
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const diff = localDay(at) - localDay(now);
  if (diff === 0) return t('day.today');
  if (diff === 1) return t('day.tomorrow');
  try {
    if (diff > 1 && diff < 7) {
      return new Intl.DateTimeFormat(tagOf(locale), { weekday: 'short' }).format(new Date(at));
    }
    return new Intl.DateTimeFormat(tagOf(locale), { month: 'short', day: 'numeric' }).format(new Date(at));
  } catch {
    return '';
  }
}

/** 相对时间;未来时间返回日期,过去时间返回“x 分钟前”。 */
export function formatRelative(iso: string | undefined, now: number, t: Translate): string {
  if (iso === undefined) return '—';
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return iso;
  const delta = now - at;
  if (delta < 60_000) return t('relative.justNow');
  if (delta < 3_600_000) return t('relative.minutes', { n: Math.floor(delta / 60_000) });
  if (delta < 86_400_000) return t('relative.hours', { n: Math.floor(delta / 3_600_000) });
  return t('relative.days', { n: Math.floor(delta / 86_400_000) });
}

/** 状态文案。 */
export function statusLabel(status: ScheduleStatus, t: Translate): string {
  return t(`status.${status}`);
}

/** 上次结果文案。 */
export function lastLabel(task: ScheduleTaskView, locale: string | undefined, t: Translate): string {
  if (task.lastResult === undefined) return t('row.never');
  const at = formatDateTime(task.lastResult.at, locale);
  return task.lastResult.ok
    ? `${t('result.ok')} · ${String(task.lastResult.durationMs)}ms · ${at}`
    : `${t('result.failed')} · ${at}`;
}

/** 时间规则的展示文本：结构化输入用可读文案，cron/rrule 用权威表达式。 */
export function timingText(
  timing: ScheduleTiming,
  rule: ScheduleRuleInput | undefined,
  locale: string | undefined,
  t: Translate,
): string {
  if (rule !== undefined && rule.kind !== 'cron' && rule.kind !== 'rrule') {
    if (rule.kind === 'once') return t('timing.once', { at: formatDateTime(rule.at, locale) });
    if (rule.kind === 'every') return t('timing.every', { n: rule.everyMs / 60_000 });
    if (rule.kind === 'daily') return t('timing.daily', { time: rule.time, zone: rule.timeZone });
    const days = rule.weekdays.map((day) => t(`weekday.${day}`)).join(' ');
    return t('timing.weekly', { days, time: rule.time, zone: rule.timeZone });
  }
  return timing.kind === 'cron'
    ? `${timing.expression} · ${timing.timeZone}`
    : timing.rrule;
}

/** 内置任务的状态文案。 */
export function declaredStatusLabel(status: DeclaredScheduleStatus, t: Translate): string {
  return t(`status.${status}`);
}

/** 内置任务的上次结果文案。 */
export function declaredLastLabel(run: DeclaredScheduleRun | undefined, locale: string | undefined, t: Translate): string {
  if (run === undefined) return t('declared.never');
  const at = formatDateTime(run.at, locale);
  return run.ok
    ? `${t('result.ok')} · ${at}`
    : `${t('result.failed')} · ${at}`;
}

/** 双语文本按当前语言取一条。 */
export function localized(text: BilingualText | undefined, locale: string | undefined): string {
  if (text === undefined) return '—';
  return locale?.toLowerCase().startsWith('zh') === true ? text.zh : text.en;
}

/** 停用原因。 */
export function disabledText(task: ScheduleTaskView, t: Translate): string | undefined {
  if (task.status !== 'disabled') return undefined;
  if (task.disabledReason === 'workspace-missing') return t('disabled.workspace');
  if (task.disabledReason === 'handler-missing') return t('disabled.handlerMissing');
  if (task.disabledReason === 'invalid-timing') return t('disabled.invalidTiming');
  return t('disabled.failures', { count: task.failures });
}
