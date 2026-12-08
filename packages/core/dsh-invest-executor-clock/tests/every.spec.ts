import { expect, it } from 'vitest';
import { ClockError } from '../src/errors.ts';
import { resolveSchedule } from '../src/schedule.ts';

const every = (everyMs: number) => ({ kind: 'every' as const, everyMs });

it('advances an every schedule from its anchor', () => {
  const schedule = resolveSchedule(every(60_000), { anchor: 0 });
  expect(schedule.nextAfter(0)).toBe(60_000);
  expect(schedule.nextAfter(59_999)).toBe(60_000);
  expect(schedule.nextAfter(60_000)).toBe(120_000);
  expect(schedule.nextAfter(120_001)).toBe(180_000);
});

it('keeps the phase of a restarted every schedule', () => {
  const schedule = resolveSchedule(every(60_000), { anchor: 60_000 });
  expect(schedule.nextAfter(600_000)).toBe(660_000);
});

it('reports the schedule it resolved without rewriting it', () => {
  const input = every(1_000);
  const parsed = resolveSchedule(input, { anchor: 0 }).schedule;
  expect(parsed).toEqual(input);
  expect(Object.isFrozen(parsed)).toBe(true);
});

it('rejects a schedule the creation parser refuses', () => {
  expect(() => resolveSchedule({ kind: 'never' } as never, { anchor: 0 })).toThrow('invalid-schedule');
  expect(() => resolveSchedule(every(0), { anchor: 0 })).toThrow(ClockError);
  expect(() => resolveSchedule(every(1.5), { anchor: 0 })).toThrow('invalid-schedule');
  expect(() => resolveSchedule(every(60_000), { anchor: -1 })).toThrow('invalid-schedule');
});
