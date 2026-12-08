// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** Reconnect/backoff policy around the opened/entry journal subscription. */

export interface JournalSupervisorSink {
  frame(frame: import('dsh-invest-executor-api').ExecutorJournalFrame): void;
  error(error: Error): void;
}

type TimerHandle = ReturnType<typeof setTimeout> | number;

export interface JournalSupervisorOptions {
  readonly startFrom: number;
  /** Current cursor; a reconnect must resume after the newest entry we own. */
  cursor(): number;
  connect(fromSeq: number, sink: JournalSupervisorSink): () => void;
  onFrame(frame: import('dsh-invest-executor-api').ExecutorJournalFrame): void;
  onError?(error: Error): void;
  readonly maxFailures?: number;
  readonly retryDelay?: (failure: number) => number;
  readonly setTimer?: (fn: () => void, ms: number) => TimerHandle;
  readonly clearTimer?: (timer: TimerHandle) => void;
}

export interface JournalSupervisor {
  start(): void;
  stop(): void;
  retryNow(): void;
  failures(): number;
}

export function createJournalSupervisor(options: JournalSupervisorOptions): JournalSupervisor {
  let stop: (() => void) | undefined;
  let timer: TimerHandle | undefined;
  let failure = 0;
  let stopped = true;
  const max = options.maxFailures ?? 5;
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((handle: TimerHandle) => { clearTimeout(handle as ReturnType<typeof setTimeout>); });
  const delay = options.retryDelay ?? ((count: number) => Math.min(5_000, 400 * 2 ** (count - 1)));
  const connect = (): void => {
    if (stopped) return;
    const from = Math.max(options.startFrom, options.cursor());
    try {
      stop = options.connect(from, {
        frame: (frame) => {
          failure = 0;
          options.onFrame(frame);
        },
        error: (error) => {
          stop?.();
          stop = undefined;
          fail(error);
        },
      });
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)));
    }
  };
  const fail = (error: Error): void => {
    if (stopped) return;
    failure += 1;
    if (failure > max) {
      stopped = true;
      return;
    }
    timer = setTimer(() => { timer = undefined; connect(); }, delay(failure));
    options.onError?.(error);
  };
  return {
    start() {
      if (!stopped) return;
      stopped = false;
      failure = 0;
      connect();
    },
    stop() {
      stopped = true;
      stop?.();
      stop = undefined;
      if (timer !== undefined) clearTimer(timer);
      timer = undefined;
    },
    retryNow() {
      if (timer !== undefined) clearTimer(timer);
      timer = undefined;
      failure = 0;
      stop?.();
      stop = undefined;
      stopped = false;
      connect();
    },
    failures: () => failure,
  };
}
