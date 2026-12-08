// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { Cron, RRule } from '@deepseek-ai/dsh-util-time';
import { parseClockSchedule, type ClockSchedule } from 'dsh-invest-executor-session-format';
import { ClockError } from './errors.ts';

export const MAX_TIMER_DELAY_MS = 2_147_483_647;

function epochOf(iso: string, kind: 'cron' | 'rrule'): number {
  const at = Date.parse(iso);
  if (!Number.isSafeInteger(at) || at < 0) throw new ClockError('invalid-schedule', `${kind} produced an unusable occurrence ${iso}`);
  return at;
}

function basicUtc(anchor: number): string {
  const iso = new Date(anchor).toISOString();
  const digits = iso.slice(0, 19).replace(/[-:]/g, '');
  if (!/^\d{8}T\d{6}$/.test(digits)) throw new ClockError('invalid-schedule', `anchor ${String(anchor)} is not a four-digit-year instant`);
  return digits;
}

export interface ResolvedSchedule {
  readonly schedule: ClockSchedule;
  nextAfter(after: number): number | undefined;
}

function parse(schedule: ClockSchedule): ClockSchedule {
  try {
    return parseClockSchedule(schedule);
  } catch (error) {
    throw new ClockError('invalid-schedule', error instanceof Error ? error.message : 'unreadable schedule', { cause: error });
  }
}

/** 把 schedule 变成 nextAfter(after)；every 以 anchor 为相位。 */
export function resolveSchedule(schedule: ClockSchedule, options: { readonly anchor: number }): ResolvedSchedule {
  const parsed = parse(schedule);
  const { anchor } = options;
  if (!Number.isSafeInteger(anchor) || anchor < 0) {
    throw new ClockError('invalid-schedule', `anchor ${String(anchor)} is not a non-negative safe integer`);
  }
  if (parsed.kind === 'every') {
    const step = parsed.everyMs;
    return {
      schedule: parsed,
      nextAfter: (after) => anchor + (Math.floor((after - anchor) / step) + 1) * step,
    };
  }
  if (parsed.kind === 'cron') {
    const result = Cron.parse(parsed.expression, parsed.timeZone);
    if (result.kind === 'rejected') throw new ClockError('invalid-schedule', `cron.${result.reason}: ${result.detail}`);
    const rule = result.rule;
    return {
      schedule: parsed,
      nextAfter: (after) => {
        const next = rule.next(after);
        return next === undefined ? undefined : epochOf(next, 'cron');
      },
    };
  }
  if (parsed.kind === 'rrule') {
    const expression = parsed.rrule.includes('DTSTART')
      ? parsed.rrule
      : `DTSTART:${basicUtc(anchor)}Z\nRRULE:${parsed.rrule}`;
    const result = RRule.parse(expression, { rejectIneffectiveSetPositions: true });
    if (result.kind === 'rejected') throw new ClockError('invalid-schedule', `rrule.${result.reason}: ${result.detail}`);
    const rule = result.rule;
    return {
      schedule: parsed,
      nextAfter: (after) => {
        const next = rule.next(after);
        return next === undefined ? undefined : epochOf(next, 'rrule');
      },
    };
  }
  throw new ClockError('invalid-schedule', 'unsupported schedule kind');
}
