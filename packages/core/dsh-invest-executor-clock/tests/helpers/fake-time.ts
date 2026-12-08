import type { ClockTimers } from '../../src/clock.ts';

export const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

export interface FakeTime {
  readonly now: () => number;
  readonly timers: ClockTimers;
  readonly armed: () => readonly { at: number; delay: number }[];
  advance(ms: number): Promise<void>;
}

export function fakeTime(start = 1_000_000): FakeTime {
  let current = start;
  let id = 0;
  const jobs = new Map<number, { at: number; run: () => void }>();

  return {
    now: () => current,
    timers: {
      setTimer: (run, delay) => {
        const handle = ++id;
        jobs.set(handle, { at: current + delay, run });
        return handle;
      },
      clearTimer: (handle) => { jobs.delete(handle as number); },
    },
    armed: () => [...jobs.values()].map((job) => ({ at: job.at, delay: job.at - current })),
    async advance(ms) {
      const target = current + ms;
      await flush();
      for (;;) {
        const due = [...jobs.entries()]
          .filter(([, job]) => job.at <= target)
          .sort((left, right) => left[1].at - right[1].at)[0];
        if (due === undefined) break;
        const [handle, job] = due;
        jobs.delete(handle);
        current = job.at;
        job.run();
        await flush();
      }
      current = target;
      await flush();
    },
  };
}
