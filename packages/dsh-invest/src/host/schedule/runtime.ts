import type { DrivenSchedule, ScheduleOutcome, ScheduleRegistry } from './types.ts';
import type { ScheduleTimers, TimeSource } from './time-source.ts';

export interface ScheduleRuntimeOptions {
  readonly registry: ScheduleRegistry;
  readonly time: TimeSource;
  readonly now?: () => number;
  readonly timers?: ScheduleTimers;
  readonly warn?: (message: string) => void;
  readonly maxConcurrent?: number;
  readonly defaultTimeoutMs?: number;
}

export interface ScheduleRuntime {
  start(): void;
  request(): void;
  scan(): Promise<void>;
  noteDefined(id: string): void;
  runNow(id: string): Promise<ScheduleOutcome>;
  whenIdle(): Promise<void>;
  touch(): void;
  abort(id: string): void;
  dispose(): Promise<void>;
}

const defaultTimers: ScheduleTimers = {
  setTimer(run, delayMs) {
    const handle = setTimeout(run, delayMs);
    (handle as { unref?: () => void }).unref?.();
    return handle;
  },
  clearTimer(handle) {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createScheduleRuntime(options: ScheduleRuntimeOptions): ScheduleRuntime {
  const registry = options.registry;
  const time = options.time;
  const now = options.now ?? (() => Date.now());
  const timers = options.timers ?? defaultTimers;
  const warn = options.warn ?? (() => { /* 默认静默 */ });
  const maxConcurrent = Math.max(1, options.maxConcurrent ?? 8);
  const defaultTimeoutMs = Math.max(0, options.defaultTimeoutMs ?? 60_000);

  const running = new Map<string, Promise<void>>();
  const controllers = new Set<AbortController>();
  const controllersById = new Map<string, Set<AbortController>>();
  const cancelled = new Set<string>();
  const catchup = new Set<string>();
  const minArmAt = new Map<string, number>();
  let started = false;
  let closed = false;
  let scanning: Promise<void> | undefined;
  let again = false;

  const dueOf = (spec: DrivenSchedule): number | undefined => {
    try {
      const due = spec.dueAt(now());
      if (due === undefined || !Number.isFinite(due)) return undefined;
      return Math.max(due, minArmAt.get(spec.id) ?? 0);
    } catch (error) {
      warn(`schedule ${spec.id} 的 dueAt 读取失败: ${messageOf(error)}`);
      return undefined;
    }
  };

  const nextDueAt = (): number | undefined => {
    let next: number | undefined;
    for (const spec of registry.driven()) {
      const due = dueOf(spec);
      if (due === undefined) continue;
      next = next === undefined ? due : Math.min(next, due);
    }
    return next;
  };

  const runOne = async (spec: DrivenSchedule, cause: 'catchup' | 'manual' | 'due'): Promise<ScheduleOutcome> => {
    const at = now();
    const scheduledAt = cause === 'manual' ? at : (() => {
      try {
        return spec.dueAt(at) ?? at;
      } catch {
        return at;
      }
    })();
    const controller = new AbortController();
    controllers.add(controller);
    const byId = controllersById.get(spec.id) ?? new Set<AbortController>();
    byId.add(controller);
    controllersById.set(spec.id, byId);
    let timedOut = false;
    let watchdog: unknown;
    const timeoutMs = Math.max(0, spec.timeoutMs ?? defaultTimeoutMs);
    if (timeoutMs > 0) {
      watchdog = timers.setTimer(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }
    const aborted = new Promise<ScheduleOutcome>((resolve) => {
      if (controller.signal.aborted) {
        resolve({ ok: false, code: timedOut ? 'timeout' : 'aborted' });
        return;
      }
      controller.signal.addEventListener('abort', () => {
        resolve({ ok: false, code: timedOut ? 'timeout' : 'aborted' });
      }, { once: true });
    });
    const work = Promise.resolve()
      .then(() => spec.run({ at, scheduledAt, cause, signal: controller.signal }))
      .catch((error: unknown) => ({ ok: false, code: 'handler-failed', error: messageOf(error) } as ScheduleOutcome));
    work.catch(() => { /* aborted 时 work 可能仍 reject */ });
    const outcome = await Promise.race([work, aborted]);
    if (watchdog !== undefined) timers.clearTimer(watchdog);
    controllers.delete(controller);
    byId.delete(controller);
    if (byId.size === 0) controllersById.delete(spec.id);
    const wasCancelled = cancelled.has(spec.id);
    cancelled.delete(spec.id);
    if (!closed && !wasCancelled && outcome.code !== 'aborted') {
      if (spec.onSettled !== undefined) {
        try {
          await spec.onSettled({ at, scheduledAt, cause, outcome });
        } catch (error) {
          warn(`schedule ${spec.id} 的 onSettled 失败: ${messageOf(error)}`);
        }
      }
    }
    minArmAt.set(spec.id, now() + 1_000);
    return outcome;
  };

  const scan = (): Promise<void> => {
    if (closed) return Promise.resolve();
    if (scanning !== undefined) {
      again = true;
      return scanning;
    }
    const loop = async (): Promise<void> => {
      do {
        again = false;
        const due = registry.driven()
          .map((spec) => ({ spec, due: dueOf(spec) }))
          .filter((entry): entry is { spec: DrivenSchedule; due: number } => entry.due !== undefined && entry.due <= now())
          .filter((entry) => !running.has(entry.spec.id))
          .sort((a, b) => a.due - b.due || a.spec.id.localeCompare(b.spec.id));
        for (let index = 0; index < due.length; index += maxConcurrent) {
          const chunk = due.slice(index, index + maxConcurrent);
          await Promise.all(chunk.map(async ({ spec }) => {
            const cause: 'catchup' | 'due' = catchup.has(spec.id) ? 'catchup' : 'due';
            catchup.delete(spec.id);
            const work = (async () => { await runOne(spec, cause); })()
              .finally(() => { running.delete(spec.id); });
            running.set(spec.id, work);
            await work;
          }));
        }
        time.arm(nextDueAt());
      } while (again && !closed);
    };
    scanning = loop().finally(() => {
      scanning = undefined;
      if (again && !closed) void scan();
    });
    return scanning;
  };

  return {
    start() {
      if (started || closed) return;
      started = true;
      const at = now();
      for (const spec of registry.driven()) {
        const due = dueOf(spec);
        if (due !== undefined && due <= at) catchup.add(spec.id);
      }
      time.request();
    },
    request() {
      if (!started || closed) return;
      time.request();
    },
    scan,
    noteDefined(id) {
      if (closed) return;
      cancelled.delete(id);
      const spec = registry.driven().find((one) => one.id === id);
      if (spec === undefined) return;
      const due = dueOf(spec);
      if (due !== undefined && due <= now()) catchup.add(id);
      time.request();
    },
    async runNow(id) {
      const spec = registry.driven().find((one) => one.id === id);
      if (spec === undefined) return { ok: false, code: 'not-runnable' };
      if (running.has(id)) return { ok: false, code: 'busy' };
      const work = runOne(spec, 'manual').finally(() => { running.delete(id); });
      running.set(id, work.then(() => {}, () => {}));
      return work;
    },
    whenIdle() {
      return scanning ?? Promise.resolve();
    },
    touch() {
      if (!closed) time.arm(nextDueAt());
    },
    abort(id) {
      if (closed) return;
      catchup.delete(id);
      minArmAt.delete(id);
      const controllersForId = controllersById.get(id);
      if (controllersForId === undefined || controllersForId.size === 0) return;
      cancelled.add(id);
      for (const controller of controllersForId) controller.abort();
    },
    async dispose() {
      if (closed) return;
      closed = true;
      for (const controller of controllers) controller.abort();
      await (scanning ?? Promise.resolve());
      await time.dispose();
    },
  };
}
