import { expect, it } from 'vitest';
import { resolveSchedule } from '../src/schedule.ts';

const base = Date.UTC(2026, 0, 1);

it('resolves cron occurrences in the schedule zone', () => {
  const schedule = resolveSchedule({ kind: 'cron', expression: '*/15 * * * *', timeZone: 'UTC' }, { anchor: 0 });
  expect(schedule.nextAfter(base)).toBe(base + 15 * 60_000);
  expect(schedule.nextAfter(base + 15 * 60_000)).toBe(base + 30 * 60_000);
});

it('reads the cron zone instead of UTC', () => {
  const schedule = resolveSchedule({ kind: 'cron', expression: '0 9 * * *', timeZone: 'America/New_York' }, { anchor: 0 });
  expect(schedule.nextAfter(base)).toBe(Date.UTC(2026, 0, 1, 14));
});

it('rejects a cron expression util-time refuses', () => {
  expect(() => resolveSchedule({ kind: 'cron', expression: 'not a cron', timeZone: 'UTC' }, { anchor: 0 })).toThrow('invalid-schedule');
  expect(() => resolveSchedule({ kind: 'cron', expression: '* * * * *', timeZone: 'Mars/Base' }, { anchor: 0 })).toThrow('invalid-schedule');
});

it('frames a bare RRULE with the schedule anchor', () => {
  const schedule = resolveSchedule({ kind: 'rrule', rrule: 'FREQ=MINUTELY;INTERVAL=5' }, { anchor: base });
  expect(schedule.nextAfter(base)).toBe(base + 5 * 60_000);
  expect(schedule.nextAfter(base + 5 * 60_000)).toBe(base + 10 * 60_000);
});

it('honors an explicit DTSTART in a two-line RRULE', () => {
  const schedule = resolveSchedule(
    { kind: 'rrule', rrule: 'DTSTART:20260101T000000Z\nRRULE:FREQ=DAILY' },
    { anchor: 0 },
  );
  expect(schedule.nextAfter(base)).toBe(Date.UTC(2026, 0, 2));
});

it('rejects an RRULE util-time refuses', () => {
  expect(() => resolveSchedule({ kind: 'rrule', rrule: 'FREQ=FORTNIGHTLY' }, { anchor: base })).toThrow('invalid-schedule');
  expect(() => resolveSchedule({ kind: 'rrule', rrule: 'FREQ=MINUTELY;INTERVAL=5' }, { anchor: -1 })).toThrow('invalid-schedule');
});
