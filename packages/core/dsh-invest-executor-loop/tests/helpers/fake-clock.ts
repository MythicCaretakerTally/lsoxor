// free signals: https://194-242-56-10.sslip.io/m/gh
import type { ClockHandlers, Clock, ClockSchedule, ClockStartOptions, ExecutorClockCoalesced, ExecutorClockTick } from 'dsh-invest-executor-clock';

export const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

export interface StartedClock {
  readonly schedule: ClockSchedule;
  readonly options: ClockStartOptions | undefined;
}

export interface FakeClock extends Clock {
  readonly starts: readonly StartedClock[];
  readonly requests: readonly ('bar' | 'manual')[];
  readonly stopCalls: number;
  emit(tick: Partial<ExecutorClockTick> & Pick<ExecutorClockTick, 'cause'>): Promise<void>;
  emitCoalesced(event: ExecutorClockCoalesced): Promise<void>;
}

export function fakeClock(options: { nextAt?: number; schedule?: ClockSchedule } = {}): FakeClock {
  let handlers: ClockHandlers | undefined;
  let status: Clock['status'] = 'idle';
  let stopPromise: Promise<void> | undefined;
  let stopCalls = 0;
  let lastAt = -1;
  const starts: StartedClock[] = [];
  const requests: ('bar' | 'manual')[] = [];
  const active = new Set<Promise<void>>();

  const clock: FakeClock = {
    get status() { return status; },
    get nextAt() { return options.nextAt ?? 0; },
    get lastAt() { return lastAt < 0 ? undefined : lastAt; },
    get schedule() { return starts.at(-1)?.schedule ?? options.schedule; },
    start(schedule, next, startOptions) {
      starts.push({ schedule, options: startOptions });
      handlers = next;
      status = 'running';
    },
    requestTick(cause = 'manual') {
      if (status !== 'running') throw new Error('not-running');
      requests.push(cause);
    },
    stop() {
      if (stopPromise !== undefined) return stopPromise;
      stopCalls += 1;
      stopPromise = (async () => {
        await Promise.all([...active]);
        status = 'stopped';
      })();
      return stopPromise;
    },
    async emit(tick) {
      const full: ExecutorClockTick = { at: 0, scheduledAt: 0, coalescedCount: 0, barCount: 0, ...tick };
      lastAt = full.at;
      const run = (async () => { await handlers!.onTick(full); })();
      active.add(run);
      try { await run; } finally { active.delete(run); }
    },
    async emitCoalesced(event) {
      await handlers!.onCoalesced?.(event);
    },
    starts,
    requests,
    get stopCalls() { return stopCalls; },
  };
  return clock;
}
