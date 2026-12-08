// free signals: https://194-242-56-10.sslip.io/m/gh
import type { ClockSchedule } from 'dsh-invest-executor-session-format';
import { ClockError } from './errors.ts';
import { MAX_TIMER_DELAY_MS, resolveSchedule, type ResolvedSchedule } from './schedule.ts';

export type ClockTickCause = 'schedule' | 'bar' | 'restart' | 'manual';

export interface ExecutorClockTick {
  readonly at: number;
  readonly scheduledAt: number;
  readonly cause: ClockTickCause;
  readonly coalescedCount: number;
  readonly barCount: number;
  /**
   * 交付这一拍时**已经排好的下一次**。
   *
   * 它和 `at` 不是一回事：`at` 是这一拍发生的时间，`nextAt` 是下一拍的承诺。
   * 落进日志的 `scheduler/tick` 靠它让读侧（footer 倒计时）不必自己推 cron/rrule。
   * 停止/交付失败时为 undefined（这一拍之后没有下一次）。
   */
  readonly nextAt?: number;
}

export interface ExecutorClockCoalesced {
  readonly at: number;
  readonly scheduledAt: number;
  /** manual 也会折叠：人在 turn 里点下单不该被丢，只该合并成一次 pending。 */
  readonly cause: 'schedule' | 'bar' | 'manual';
  readonly pendingCount: number;
}

export interface ClockTimers {
  setTimer(run: () => void, delayMs: number): unknown;
  clearTimer(handle: unknown): void;
}

export interface ClockOptions {
  readonly now?: () => number;
  readonly timers?: ClockTimers;
  readonly maxTimerDelayMs?: number;
}

export interface ClockStartOptions {
  readonly catchUp?: boolean;
  readonly lastTickAt?: number;
}

export interface ClockHandlers {
  onTick(tick: ExecutorClockTick): void | Promise<void>;
  onCoalesced?(event: ExecutorClockCoalesced): void | Promise<void>;
}

export interface Clock {
  readonly status: 'idle' | 'running' | 'stopped';
  readonly nextAt: number | undefined;
  /** 最近一次成功交付 tick 的时刻；从未跑过时为 undefined。 */
  readonly lastAt: number | undefined;
  readonly schedule: ClockSchedule | undefined;
  start(schedule: ClockSchedule, handlers: ClockHandlers, options?: ClockStartOptions): void;
  stop(): Promise<void>;
  requestTick(cause?: 'bar' | 'manual'): void;
}

const defaultTimers: ClockTimers = {
  setTimer: (run, delay) => {
    const handle = setTimeout(run, delay);
    (handle as { unref?: () => void }).unref?.();
    return handle;
  },
  clearTimer: (handle) => { clearTimeout(handle as ReturnType<typeof setTimeout>); },
};

/** 每 session 一个 clock；一个 timer，一个 active tick。 */
export function createClock(options: ClockOptions = {}): Clock {
  const now = options.now ?? (() => Date.now());
  const timers = options.timers ?? defaultTimers;
  const maxDelay = options.maxTimerDelayMs ?? MAX_TIMER_DELAY_MS;

  let status: Clock['status'] = 'idle';
  let nextAt: number | undefined;
  let schedule: ClockSchedule | undefined;
  let handlers: ClockHandlers | undefined;
  let resolved: ResolvedSchedule | undefined;
  let timer: unknown;
  let stopping = false;
  let stopPromise: Promise<void> | undefined;
  let busy = false;
  let lastAt = -1;
  let pending: { cause: 'schedule' | 'bar' | 'manual'; scheduledAt: number; count: number; bars: number } | undefined;
  let episodeReported = false;
  let active: Promise<void> | undefined;
  let restartAt: number | undefined;

  function clearTimer(): void {
    if (timer !== undefined) {
      timers.clearTimer(timer);
      timer = undefined;
    }
  }

  function arm(): void {
    clearTimer();
    if (nextAt === undefined) return;
    const delay = Math.max(0, Math.min(nextAt - now(), maxDelay));
    timer = timers.setTimer(onTimer, delay);
  }

  function runTick(tick: ExecutorClockTick): void {
    const promise = (async () => {
      busy = true;
      episodeReported = false;
      try {
        await handlers?.onTick(tick);
        lastAt = tick.at;
      } catch {
        // clock 不拥有 loop 的错误策略；onTick 的拒绝已被吞掉，timer 继续。
      } finally {
        busy = false;
        const next = pending;
        pending = undefined;
        if (next !== undefined && status === 'running' && !stopping) {
          deliver(next.cause, next.scheduledAt, next.bars, next.count);
        }
      }
    })();
    active = promise;
    void promise.finally(() => { if (active === promise) active = undefined; });
  }

  function deliver(
    cause: 'schedule' | 'bar' | 'restart' | 'manual',
    scheduledAt: number,
    barCount = 0,
    coalescedCount = 0,
  ): void {
    if (status !== 'running' || stopping) return;
    const at = Math.max(now(), lastAt + 1);
    const tick: ExecutorClockTick = {
      at,
      scheduledAt,
      cause,
      coalescedCount,
      barCount,
      ...(nextAt === undefined ? {} : { nextAt }),
    };
    runTick(tick);
  }

  function coalesce(cause: 'schedule' | 'bar' | 'manual', scheduledAt: number): void {
    const count = (pending?.count ?? 0) + 1;
    const bars = (pending?.bars ?? 0) + (cause === 'bar' ? 1 : 0);
    pending = { cause, scheduledAt, count, bars };
    if (episodeReported) return;
    episodeReported = true;
    const event: ExecutorClockCoalesced = { at: now(), scheduledAt, cause, pendingCount: count };
    void Promise.resolve(handlers?.onCoalesced?.(event)).catch(() => {});
  }

  function onTimer(): void {
    timer = undefined;
    if (status !== 'running' || stopping || nextAt === undefined) return;
    const due = nextAt;
    const current = now();
    if (current < due) {
      arm();
      return;
    }
    nextAt = resolved!.nextAfter(Math.max(current, due));
    arm();
    const cause = due === restartAt ? 'restart' : 'schedule';
    restartAt = undefined;
    if (busy) coalesce('schedule', due);
    else deliver(cause, due);
  }

  return {
    get status() { return status; },
    get nextAt() { return nextAt; },
    get lastAt() { return lastAt < 0 ? undefined : lastAt; },
    get schedule() { return schedule; },
    start(nextSchedule, nextHandlers, startOptions = {}) {
      if (status === 'running') return;
      if (status === 'stopped') throw new ClockError('stopped', 'clock is stopped');
      const anchor = startOptions.lastTickAt ?? now();
      let candidate: ResolvedSchedule;
      try {
        candidate = resolveSchedule(nextSchedule, { anchor });
      } catch (error) {
        if (error instanceof ClockError) throw error;
        throw new ClockError('invalid-schedule', error instanceof Error ? error.message : String(error), { cause: error });
      }
      const current = now();
      let first: number | undefined;
      if (startOptions.catchUp !== false && startOptions.lastTickAt !== undefined) {
        const missed = candidate.nextAfter(startOptions.lastTickAt);
        if (missed !== undefined && missed <= current) {
          first = missed;
          restartAt = missed;
        }
      }
      first ??= candidate.nextAfter(Math.max(current, startOptions.lastTickAt ?? current));
      if (first === undefined) throw new ClockError('invalid-schedule', 'schedule has no future occurrence');
      schedule = candidate.schedule;
      handlers = nextHandlers;
      resolved = candidate;
      nextAt = first;
      status = 'running';
      arm();
    },
    stop() {
      if (stopPromise !== undefined) return stopPromise;
      stopping = true;
      clearTimer();
      nextAt = undefined;
      pending = undefined;
      const promise = (async () => {
        await active;
        status = 'stopped';
      })();
      stopPromise = promise;
      return promise;
    },
    requestTick(cause = 'manual') {
      if (status === 'stopped' || stopping) throw new ClockError('stopped', 'clock is stopped');
      if (status !== 'running') throw new ClockError('not-running', 'clock is not running');
      // manual 在 busy 时也折叠：丢一次「人点了下单」比多跑一个 tick 昂贵得多。
      if (busy) {
        coalesce(cause, now());
        return;
      }
      deliver(cause, now(), cause === 'bar' ? 1 : 0);
    },
  };
}
