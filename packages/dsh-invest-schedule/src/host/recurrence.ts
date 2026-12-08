// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * timing 的校验与发生时点计算。
 *
 * cron 与 rrule 都交给宿主的 `@deepseek-ai/dsh-util-time`:纯解析、有界枚举、
 * 显式决策时间。本模块只负责把“调度策略”翻译成那两件操作:
 *  · `nextAfter(timing, after)` —— 第一个严格未来时点;
 *  · `resolveOccurrence(timing, scheduledAt, now)` —— 最新到期时点 + 下一个未来时点,
 *    用于“重启只补最近一次”。
 *
 * @module dsh-invest-schedule/host/recurrence
 */

import { Cron, RRule } from '@deepseek-ai/dsh-util-time';
import type { RecurrenceOccurrence } from '@deepseek-ai/dsh-util-time';
import type { ScheduleRuleInput, ScheduleTiming } from '../shared/schedule.ts';

/** 求值失败的类型;调用方把它折成 `invalid-input` 或 `no-future-occurrence`。 */
export class TimingError extends Error {
  override readonly name = 'TimingError';

  /**
   * @param code - `invalid` 表示规则本身不合法;`exhausted` 表示没有可表示的未来时点。
   * @param message - 诊断文本。
   */
  constructor(
    readonly code: 'invalid' | 'exhausted',
    message: string,
  ) {
    super(message);
  }
}

/** 解析后的规则。 */
type ParsedRule =
  | { readonly kind: 'cron'; readonly rule: Cron }
  | { readonly kind: 'rrule'; readonly rule: RRule };

/**
 * 校验并解析一条 timing。
 * @param timing - 待校验的时间规则。
 * @returns 宿主时间工具里的已解析规则。
 * @throws TimingError 当语法、时区或枚举成本不被接受。
 */
export function parseTiming(timing: ScheduleTiming): ParsedRule {
  if (timing.kind === 'cron') {
    const result = Cron.parse(timing.expression, timing.timeZone);
    if (result.kind === 'rejected') {
      throw new TimingError('invalid', `cron.${result.reason}: ${result.detail}`);
    }
    return { kind: 'cron', rule: result.rule };
  }
  const result = RRule.parse(timing.rrule, { rejectIneffectiveSetPositions: true });
  if (result.kind === 'rejected') {
    throw new TimingError('invalid', `rrule.${result.reason}: ${result.detail}`);
  }
  return { kind: 'rrule', rule: result.rule };
}

/** `YYYYMMDDTHHMMSSZ`；RRULE 的 DTSTART 只到秒。 */
function basicUtc(epoch: number): string {
  const iso = new Date(epoch).toISOString();
  const digits = iso.slice(0, 19).replace(/[-:]/g, '');
  if (!/^\d{8}T\d{6}$/.test(digits)) throw new TimingError('invalid', `unusable instant ${iso}`);
  return digits;
}

/** 解析一个规范 UTC 时刻；不合法时抛 `invalid`。 */
function instantEpoch(value: string, field: string): number {
  const at = Date.parse(value);
  if (!Number.isFinite(at) || at < 0) throw new TimingError('invalid', `${field} 必须是规范 UTC 时刻`);
  return at;
}

/** `HH:mm` → cron 的分钟/小时字段。 */
function clockFields(time: string): { minute: number; hour: number } {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (match === null) throw new TimingError('invalid', 'time 必须是 HH:mm');
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

/** 星期去重并排序；0=周日。 */
function weekdayFields(weekdays: readonly number[]): string {
  const days = [...new Set(weekdays)];
  if (days.length === 0 || days.length > 7 || days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    throw new TimingError('invalid', 'weekdays 必须是 0..6 且至少一个');
  }
  return days.sort((left, right) => left - right).join(',');
}

/**
 * 把新建/编辑输入规范化成存储规则。
 *
 * 存储只有 cron 与 rrule 两种：`daily` / `weekly` 折成等价 cron；`once` 折成
 * `FREQ=DAILY;COUNT=1`；`every` 折成 `FREQ=MINUTELY;INTERVAL=…`。这样老记录、
 * 老客户端与引擎都不需要第三种时间类型。
 * @param input - 用户输入的规则。
 * @returns 规范化后的存储规则。
 */
export function normalizeTiming(input: ScheduleRuleInput): ScheduleTiming {
  if (input.kind === 'cron' || input.kind === 'rrule') {
    const parsed = parseTiming(input);
    return input.kind === 'cron'
      ? { kind: 'cron', expression: parsed.rule.expression, timeZone: input.timeZone }
      : { kind: 'rrule', rrule: parsed.rule.expression };
  }
  if (input.kind === 'once') {
    const at = instantEpoch(input.at, 'at');
    const timing: ScheduleTiming = {
      kind: 'rrule',
      rrule: `DTSTART:${basicUtc(at)}Z\nRRULE:FREQ=DAILY;COUNT=1`,
    };
    parseTiming(timing);
    return timing;
  }
  if (input.kind === 'every') {
    if (!Number.isInteger(input.everyMs) || input.everyMs < 60_000 || input.everyMs > 86_400_000
      || input.everyMs % 60_000 !== 0) {
      throw new TimingError('invalid', 'everyMs 必须是 1 分钟到 24 小时的整分钟');
    }
    const anchor = instantEpoch(input.anchor, 'anchor');
    const timing: ScheduleTiming = {
      kind: 'rrule',
      rrule: `DTSTART:${basicUtc(anchor)}Z\nRRULE:FREQ=MINUTELY;INTERVAL=${String(input.everyMs / 60_000)}`,
    };
    parseTiming(timing);
    return timing;
  }
  const { minute, hour } = clockFields(input.time);
  const expression = input.kind === 'daily'
    ? `${String(minute)} ${String(hour)} * * *`
    : `${String(minute)} ${String(hour)} * * ${weekdayFields(input.weekdays)}`;
  const timing: ScheduleTiming = { kind: 'cron', expression, timeZone: input.timeZone };
  parseTiming(timing);
  return timing;
}

/**
 * 第一个严格晚于 `after` 的发生时点。
 * @param timing - 已校验的时间规则。
 * @param after - 下界(epoch 毫秒)。
 * @returns ISO 时刻;规则耗尽时 undefined。
 */
export function nextAfter(timing: ScheduleTiming, after: number): string | undefined {
  const parsed = parseTiming(timing);
  return parsed.rule.next(after);
}

/**
 * 最新到期发生时点与第一个未来时点。
 *
 * `scheduledAt` 是已提交的下界,不能因为当前时区数据或时钟回拨被重算;
 * `resolve` 保留它,只向后找。
 * @param timing - 已校验的时间规则。
 * @param scheduledAt - 已提交的发生时点(规范 UTC)。
 * @param now - 决策时刻(epoch 毫秒)。
 * @returns 最新到期时点与可选的下一未来时点。
 * @throws TimingError 当已提交时点与决策时刻不构成可计算的组合。
 */
export function resolveOccurrence(
  timing: ScheduleTiming,
  scheduledAt: string,
  now: number,
): RecurrenceOccurrence {
  const parsed = parseTiming(timing);
  try {
    return parsed.rule.resolve(scheduledAt, now);
  } catch (error) {
    throw new TimingError('invalid', error instanceof Error ? error.message : String(error));
  }
}

/**
 * 新建/恢复时取第一个严格未来的时点。
 * @param timing - 已校验的时间规则。
 * @param now - 当前时刻(epoch 毫秒)。
 * @returns ISO 时刻。
 * @throws TimingError 当规则没有未来时点。
 */
export function firstFutureOccurrence(timing: ScheduleTiming, now: number): string {
  const next = nextAfter(timing, now);
  if (next === undefined) {
    throw new TimingError('exhausted', 'timing has no representable future occurrence');
  }
  return next;
}
