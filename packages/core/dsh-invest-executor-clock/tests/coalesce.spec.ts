// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { createClock } from '../src/clock.ts';
import { fakeTime, flush } from './helpers/fake-time.ts';

const EVERY_MINUTE = { kind: 'every', everyMs: 60_000 } as const;

function hold() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

it('rejects requestTick before start and after stop', async () => {
  const time = fakeTime();
  const clock = createClock({ now: time.now, timers: time.timers });
  expect(() => clock.requestTick('bar')).toThrow('not-running');

  clock.start(EVERY_MINUTE, { onTick: () => {} });
  await clock.stop();
  expect(() => clock.requestTick()).toThrow('stopped');
});

it('opens a bar tick immediately when idle and folds repeats while busy', async () => {
  const time = fakeTime(1_000_000);
  const clock = createClock({ now: time.now, timers: time.timers });
  const ticks: unknown[] = [];
  const coalesced: unknown[] = [];
  const first = hold();
  let calls = 0;

  clock.start(EVERY_MINUTE, {
    onTick: async (tick) => { ticks.push(tick); calls += 1; if (calls === 1) await first.promise; },
    onCoalesced: (event) => { coalesced.push(event); },
  });
  await time.advance(60_000);
  expect(ticks).toHaveLength(1);

  clock.requestTick('bar');
  clock.requestTick('bar');
  expect(coalesced).toEqual([{ at: 1_060_000, scheduledAt: 1_060_000, cause: 'bar', pendingCount: 1 }]);
  expect(time.armed()).toEqual([{ at: 1_120_000, delay: 60_000 }]);

  first.release();
  await flush();
  expect(ticks).toHaveLength(2);
  expect(ticks[1]).toEqual({
    at: 1_060_001, scheduledAt: 1_060_000, cause: 'bar', coalescedCount: 2, barCount: 2, nextAt: 1_120_000,
  });
});

it('opens a manual tick immediately when idle', async () => {
  const time = fakeTime(1_000_000);
  const clock = createClock({ now: time.now, timers: time.timers });
  const ticks: unknown[] = [];

  clock.start(EVERY_MINUTE, { onTick: (tick) => { ticks.push(tick); } });
  clock.requestTick();
  await flush();
  expect(ticks).toEqual([
    { at: 1_000_000, scheduledAt: 1_000_000, cause: 'manual', coalescedCount: 0, barCount: 0, nextAt: 1_060_000 },
  ]);
});

it('folds a manual request into the busy tick instead of dropping it', async () => {
  const time = fakeTime(1_000_000);
  const clock = createClock({ now: time.now, timers: time.timers });
  const ticks: unknown[] = [];
  const coalesced: unknown[] = [];
  const first = hold();
  let calls = 0;

  clock.start(EVERY_MINUTE, {
    onTick: async (tick) => { ticks.push(tick); calls += 1; if (calls === 1) await first.promise; },
    onCoalesced: (event) => { coalesced.push(event); },
  });
  await time.advance(60_000);

  clock.requestTick();
  expect(coalesced).toEqual([{ at: 1_060_000, scheduledAt: 1_060_000, cause: 'manual', pendingCount: 1 }]);

  first.release();
  await flush();
  expect(ticks[1]).toEqual({
    at: 1_060_001, scheduledAt: 1_060_000, cause: 'manual', coalescedCount: 1, barCount: 0, nextAt: 1_120_000,
  });
});

it('reports coalescing once per busy episode, not once per folded request', async () => {
  const time = fakeTime(1_000_000);
  const clock = createClock({ now: time.now, timers: time.timers });
  const coalesced: unknown[] = [];
  const first = hold();
  const second = hold();
  let calls = 0;

  clock.start(EVERY_MINUTE, {
    onTick: async () => { calls += 1; if (calls === 1) await first.promise; if (calls === 2) await second.promise; },
    onCoalesced: (event) => { coalesced.push(event); },
  });
  await time.advance(60_000);

  clock.requestTick('bar');
  clock.requestTick('bar');
  clock.requestTick('bar');
  expect(coalesced).toHaveLength(1);

  first.release();
  await flush();
  clock.requestTick('bar');
  expect(coalesced).toHaveLength(2);
  expect(coalesced[1]).toEqual({ at: 1_060_000, scheduledAt: 1_060_000, cause: 'bar', pendingCount: 1 });

  second.release();
  await flush();
});

it('folds a due schedule occurrence into the busy tick', async () => {
  const time = fakeTime(1_000_000);
  const clock = createClock({ now: time.now, timers: time.timers });
  const ticks: unknown[] = [];
  const first = hold();

  clock.start(EVERY_MINUTE, {
    onTick: async (tick) => { ticks.push(tick); if (ticks.length === 1) await first.promise; },
  });
  await time.advance(60_000);
  await time.advance(60_000);
  expect(ticks).toHaveLength(1);
  expect(time.armed()).toEqual([{ at: 1_180_000, delay: 60_000 }]);

  first.release();
  await flush();
  expect(ticks[1]).toEqual({
    at: 1_120_000, scheduledAt: 1_120_000, cause: 'schedule', coalescedCount: 1, barCount: 0, nextAt: 1_180_000,
  });
});
