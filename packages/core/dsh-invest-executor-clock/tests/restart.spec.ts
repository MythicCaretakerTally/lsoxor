import { expect, it } from 'vitest';
import * as clockModule from '../src/index.ts';
import { ClockError } from '../src/errors.ts';
import { createClock } from '../src/clock.ts';
import { fakeTime, flush } from './helpers/fake-time.ts';

const EVERY_MINUTE = { kind: 'every', everyMs: 60_000 } as const;

function hold() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

it('catches up exactly one missed occurrence and then follows the schedule', async () => {
  const time = fakeTime(600_000);
  const clock = createClock({ now: time.now, timers: time.timers });
  const ticks: unknown[] = [];

  clock.start(EVERY_MINUTE, { onTick: (tick) => { ticks.push(tick); } }, { lastTickAt: 0 });
  expect(clock.nextAt).toBe(60_000);
  expect(time.armed()).toEqual([{ at: 600_000, delay: 0 }]);

  await time.advance(0);
  expect(ticks).toEqual([
    { at: 600_000, scheduledAt: 60_000, cause: 'restart', coalescedCount: 0, barCount: 0, nextAt: 660_000 },
  ]);
  expect(clock.nextAt).toBe(660_000);

  await time.advance(60_000);
  expect(ticks).toHaveLength(2);
  expect(ticks[1]).toEqual({ at: 660_000, scheduledAt: 660_000, cause: 'schedule', coalescedCount: 0, barCount: 0, nextAt: 720_000 });
});

it('does not catch up without a committed tick or when catch-up is off', async () => {
  const time = fakeTime(600_000);
  const clock = createClock({ now: time.now, timers: time.timers });
  const ticks: unknown[] = [];

  clock.start(EVERY_MINUTE, { onTick: (tick) => { ticks.push(tick); } });
  expect(clock.nextAt).toBe(660_000);
  await time.advance(0);
  expect(ticks).toEqual([]);

  const other = createClock({ now: time.now, timers: time.timers });
  other.start(EVERY_MINUTE, { onTick: () => {} }, { catchUp: false, lastTickAt: 0 });
  expect(other.nextAt).toBe(660_000);
});

it('rejects a schedule that can never fire again', () => {
  const time = fakeTime(Date.UTC(2026, 0, 2));
  const clock = createClock({ now: time.now, timers: time.timers });
  expect(() => clock.start(
    { kind: 'rrule', rrule: 'DTSTART:20260101T000000Z\nRRULE:FREQ=DAILY;COUNT=1' },
    { onTick: () => {} },
  )).toThrow('invalid-schedule');
  expect(clock.status).toBe('idle');
  expect(time.armed()).toEqual([]);
});

it('stop waits for the active tick and drops the pending one', async () => {
  const time = fakeTime(1_000_000);
  const clock = createClock({ now: time.now, timers: time.timers });
  const ticks: unknown[] = [];
  const running = hold();

  clock.start(EVERY_MINUTE, { onTick: async (tick) => { ticks.push(tick); await running.promise; } });
  await time.advance(60_000);
  clock.requestTick('bar');

  const stopping = clock.stop();
  expect(clock.status).toBe('running');
  expect(clock.nextAt).toBeUndefined();
  expect(time.armed()).toEqual([]);
  await flush();
  expect(ticks).toHaveLength(1);
  expect(() => clock.requestTick('bar')).toThrow('stopped');

  running.release();
  await stopping;
  expect(clock.status).toBe('stopped');
  expect(ticks).toHaveLength(1);
});

it('exports the clock surface without renaming the format types', () => {
  expect(clockModule.createClock).toBeTypeOf('function');
  expect(clockModule.ClockError).toBeTypeOf('function');
  expect(clockModule.resolveSchedule).toBeTypeOf('function');
  expect(new clockModule.ClockError('stopped', 'x')).toBeInstanceOf(ClockError);
});
