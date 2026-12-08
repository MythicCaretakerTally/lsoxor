// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 请求体里的 timing 结构收窄；语义校验在 `recurrence.normalizeTiming`。
 *
 * @module dsh-invest-schedule/host/rule-input
 */

import type { ScheduleRuleInput } from '../shared/schedule.ts';

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function numbersOf(value: unknown): number[] | undefined {
  return Array.isArray(value) && value.every((one) => typeof one === 'number') ? value : undefined;
}

/**
 * 把任意请求值收窄成规则输入。
 * @param value - 请求体里的 timing。
 * @returns 规则或 undefined；undefined 由调用方回 400。
 */
export function ruleInputOf(value: unknown): ScheduleRuleInput | undefined {
  const record = recordOf(value);
  if (record === undefined) return undefined;
  switch (record['kind']) {
    case 'cron': {
      const expression = stringOf(record['expression']);
      const timeZone = stringOf(record['timeZone']);
      return expression === undefined || timeZone === undefined ? undefined : { kind: 'cron', expression, timeZone };
    }
    case 'rrule': {
      const rrule = stringOf(record['rrule']);
      return rrule === undefined ? undefined : { kind: 'rrule', rrule };
    }
    case 'once': {
      const at = stringOf(record['at']);
      return at === undefined ? undefined : { kind: 'once', at };
    }
    case 'every': {
      const everyMs = record['everyMs'];
      const anchor = stringOf(record['anchor']);
      return typeof everyMs !== 'number' || anchor === undefined ? undefined : { kind: 'every', everyMs, anchor };
    }
    case 'daily': {
      const time = stringOf(record['time']);
      const timeZone = stringOf(record['timeZone']);
      return time === undefined || timeZone === undefined ? undefined : { kind: 'daily', time, timeZone };
    }
    case 'weekly': {
      const time = stringOf(record['time']);
      const timeZone = stringOf(record['timeZone']);
      const weekdays = numbersOf(record['weekdays']);
      return time === undefined || timeZone === undefined || weekdays === undefined
        ? undefined
        : { kind: 'weekly', time, timeZone, weekdays };
    }
    default:
      return undefined;
  }
}
