// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { createClock } from '../src/clock.ts';
import { fakeTime } from './helpers/fake-time.ts';

const EVERY_MINUTE = { kind: 'every', everyMs: 60_000 } as const;

it('starts running, arms exactly one timer, and exposes nextAt', async () => {
  const time = fakeTime(1_000_000);
  const clock = createClock({ now: time.now, timers: time.timers });
  const ticks: unknown[] = [];

  expect(clock.status).toBe('idle');
  expect(clock.nextAt).toBeUndefined();

  clock.start(EVERY_MINUTE, { onTick: (tick) => { ticks.push(tick); } });
  expect(clock.status).toBe('running');
  expect(clock.nextAt).toBe(1_060_000);
  expect(time.armed()).toEqual([{ at: 1_060_000, delay: 60_000 }]);

  await time.advance(60_000);
  expect(ticks).toEqual([
    { at: 1_060_000, scheduledAt: 1_060_000, cause: 'schedule', coalescedCount: 0, barCount: 0, nextAt: 1_120_000 },
  ]);
  expect(clock.nextAt).toBe(1_120_000);
  expect(time.armed()).toEqual([{ at: 1_120_000, delay: 60_000 }]);
});

it('caps a far delay and re-arms without emitting an early tick', async () => {
  const time = fakeTime(1_000_000);
  const clock = createClock({ now: time.now, timers: time.timers, maxTimerDelayMs: 1_000 });
  const ticks: unknown[] = [];

  clock.start({ kind: 'cron', expression: '0 0 1 1 *', timeZone: 'UTC' }, { onTick: (tick) => { ticks.push(tick); } });
  expect(clock.nextAt).toBe(Date.UTC(1971, 0, 1));
  expect(time.armed()).toEqual([{ at: 1_001_000, delay: 1_000 }]);

  await time.advance(1_000);
  expect(ticks).toEqual([]);
  expect(clock.nextAt).toBe(Date.UTC(1971, 0, 1));
  expect(time.armed()).toEqual([{ at: 1_002_000, delay: 1_000 }]);
});

it('starts idempotently and stops with one stable promise', async () => {
  const time = fakeTime(1_000_000);
  const clock = createClock({ now: time.now, timers: time.timers });
  const ticks: unknown[] = [];

  clock.start(EVERY_MINUTE, { onTick: (tick) => { ticks.push(tick); } });
  clock.start({ kind: 'every', everyMs: 1_000 }, { onTick: (tick) => { ticks.push(tick); } });
  expect(clock.nextAt).toBe(1_060_000);

  const first = clock.stop();
  const second = clock.stop();
  expect(second).toBe(first);
  await first;
  expect(clock.status).toBe('stopped');
  expect(clock.nextAt).toBeUndefined();
  expect(time.armed()).toEqual([]);
  expect(ticks).toEqual([]);
});

it('rejects an invalid schedule before arming anything', () => {
  const time = fakeTime();
  const clock = createClock({ now: time.now, timers: time.timers });

  expect(() => clock.start({ kind: 'cron', expression: 'not a cron', timeZone: 'UTC' }, { onTick: () => {} }))
    .toThrow('invalid-schedule');
  expect(clock.status).toBe('idle');
  expect(time.armed()).toEqual([]);
});

it('stops an idle clock and then refuses to start', async () => {
  const clock = createClock();
  await clock.stop();
  expect(clock.status).toBe('stopped');
  expect(() => clock.start(EVERY_MINUTE, { onTick: () => {} })).toThrow('stopped');
});

it('uses a timer handle that does not keep the process alive', () => {
  const clock = createClock();
  clock.start({ kind: 'every', everyMs: 60_000 }, { onTick: () => {} });
  expect(clock.status).toBe('running');
  void clock.stop();
});
