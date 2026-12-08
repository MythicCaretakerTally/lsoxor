import { createScheduleRegistry } from './registry.ts';
import { createScheduleRuntime, type ScheduleRuntime } from './runtime.ts';
import { createTimeSource, type ScheduleTimers } from './time-source.ts';
import type {
  InvestScheduleService,
  ScheduleOutcome,
} from './types.ts';

export interface InvestScheduleOptions {
  readonly now?: () => number;
  readonly timers?: ScheduleTimers;
  readonly warn?: (message: string) => void;
  readonly maxConcurrent?: number;
  readonly defaultTimeoutMs?: number;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createInvestSchedule(options: InvestScheduleOptions = {}): InvestScheduleService {
  const now = options.now ?? (() => Date.now());
  const warn = options.warn ?? (() => { /* 默认静默 */ });
  const registry = createScheduleRegistry({ now, warn });
  let runtime: ScheduleRuntime | undefined;
  const time = createTimeSource({
    now,
    ...(options.timers === undefined ? {} : { timers: options.timers }),
    onTime: async () => { await runtime?.scan(); },
    reportFailure: (error) => warn(`schedule 扫描失败: ${messageOf(error)}`),
  });
  runtime = createScheduleRuntime({
    registry,
    time,
    now,
    ...(options.timers === undefined ? {} : { timers: options.timers }),
    warn,
    ...(options.maxConcurrent === undefined ? {} : { maxConcurrent: options.maxConcurrent }),
    ...(options.defaultTimeoutMs === undefined ? {} : { defaultTimeoutMs: options.defaultTimeoutMs }),
  });
  const live = runtime;
  live.start();

  const notFound = (id: string): ScheduleOutcome => ({ ok: false, code: 'not-found', error: `schedule ${id} was not found` });
  const notPausable = (id: string): Error => new Error(`schedule ${id} is not pausable`);

  return {
    declare: (spec) => registry.declare(spec),
    define(spec) {
      const dispose = registry.define(spec);
      live.noteDefined(spec.id);
      return () => {
        dispose();
        live.abort(spec.id);
      };
    },
    list: () => registry.list(),
    view: (id) => registry.view(id),
    detail: (id) => registry.detail(id),
    subscribe: (listener) => registry.subscribe(listener),
    async pause(id) {
      const projection = registry.projection(id);
      if (projection !== undefined) {
        if (projection.pause === undefined) throw notPausable(id);
        await projection.pause();
        return;
      }
      const driven = registry.drivenOne(id);
      if (driven === undefined) throw new Error(`schedule ${id} was not found`);
      if (driven.pause === undefined) throw notPausable(id);
      await driven.pause();
      live.touch();
    },
    async resume(id) {
      const projection = registry.projection(id);
      if (projection !== undefined) {
        if (projection.resume === undefined) throw notPausable(id);
        await projection.resume();
        return;
      }
      const driven = registry.drivenOne(id);
      if (driven === undefined) throw new Error(`schedule ${id} was not found`);
      if (driven.resume === undefined) throw notPausable(id);
      await driven.resume();
      live.touch();
    },
    async runNow(id) {
      const projection = registry.projection(id);
      if (projection !== undefined) {
        return projection.runNow === undefined
          ? { ok: false, code: 'not-runnable', error: `schedule ${id} is not runnable` }
          : projection.runNow();
      }
      return live.runNow(id);
    },
    touch: () => live.touch(),
    async dispose() {
      await live.dispose();
      registry.dispose();
    },
  };
}
