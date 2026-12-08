// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type {
  DrivenSchedule,
  ScheduleChild,
  ScheduleDetail,
  ScheduleProjection,
  ScheduleRegistry,
  ScheduleRunView,
  ScheduleStatus,
  ScheduleView,
} from './types.ts';

interface RegistryOptions {
  readonly warn?: (message: string) => void;
  readonly now?: () => number;
}

function textOk(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const text = value as { zh?: unknown; en?: unknown };
  return typeof text.zh === 'string' && text.zh.trim() !== ''
    && typeof text.en === 'string' && text.en.trim() !== '';
}

function validate(spec: { id?: unknown; owner?: unknown; title?: unknown; cadence?: unknown }): void {
  if (typeof spec.id !== 'string' || spec.id.trim() === '') throw new Error('schedule id 不能为空');
  if (typeof spec.owner !== 'string' || spec.owner.trim() === '') throw new Error(`schedule ${spec.id} 缺 owner`);
  if (!textOk(spec.title)) throw new Error(`schedule ${spec.id} 的 title 必须是双语文本`);
  if (!textOk(spec.cadence)) throw new Error(`schedule ${spec.id} 的 cadence 必须是双语文本`);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createScheduleRegistry(options: RegistryOptions = {}): ScheduleRegistry {
  const warn = options.warn ?? (() => { /* 默认静默 */ });
  const now = options.now ?? (() => Date.now());
  const projections = new Map<string, ScheduleProjection>();
  const driven = new Map<string, DrivenSchedule>();
  const listeners = new Set<() => void>();
  const warned = new Set<string>();
  let disposed = false;

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        warn(`schedule 订阅者抛错: ${messageOf(error)}`);
      }
    }
  };

  const safe = <T>(id: string, field: string, read: () => T, fallback: T): T => {
    try {
      return read();
    } catch (error) {
      const key = `${id}:${field}`;
      if (!warned.has(key)) {
        warned.add(key);
        warn(`schedule ${id} 的 ${field} 读取失败: ${messageOf(error)}`);
      }
      return fallback;
    }
  };

  const statusOf = (id: string, read: (() => ScheduleStatus) | undefined): ScheduleStatus => {
    if (read === undefined) return 'active';
    const value = safe(id, 'status', read, 'error');
    return value === 'active' || value === 'paused' || value === 'ended'
      || value === 'disabled' || value === 'error' ? value : 'error';
  };

  const runViewOf = (run: ScheduleRunView | undefined): ScheduleRunView | undefined => run;

  const viewOf = (spec: ScheduleProjection | DrivenSchedule, isDriven: boolean): ScheduleView => {
    const id = spec.id;
    const nextAt = safe(id, 'nextAt', () => {
      if (isDriven) {
        const due = (spec as DrivenSchedule).dueAt(now());
        return due === undefined || !Number.isFinite(due) ? undefined : new Date(due).toISOString();
      }
      const value = (spec as ScheduleProjection).nextAt();
      return typeof value === 'string' && value !== '' ? value : undefined;
    }, undefined);
    const childrenCount = spec.children === undefined
      ? undefined
      : safe(id, 'children', () => spec.children?.().length, undefined);
    const lastRun = spec.lastRun === undefined
      ? undefined
      : safe(id, 'lastRun', () => runViewOf(spec.lastRun?.()), undefined);
    return {
      id,
      owner: spec.owner,
      origin: spec.origin ?? 'plugin',
      title: spec.title,
      cadence: spec.cadence,
      scope: spec.scope ?? { kind: 'global' },
      status: statusOf(id, spec.status),
      ...(nextAt === undefined ? {} : { nextAt }),
      ...(lastRun === undefined ? {} : { lastRun }),
      ...(childrenCount === undefined ? {} : { childrenCount }),
      canPause: typeof spec.pause === 'function',
      canRunNow: isDriven ? typeof (spec as DrivenSchedule).run === 'function' : typeof (spec as ScheduleProjection).runNow === 'function',
    };
  };

  const specOf = (id: string): { spec: ScheduleProjection | DrivenSchedule; isDriven: boolean } | undefined => {
    const projection = projections.get(id);
    if (projection !== undefined) return { spec: projection, isDriven: false };
    const schedule = driven.get(id);
    if (schedule !== undefined) return { spec: schedule, isDriven: true };
    return undefined;
  };

  const disposeOf = (id: string, spec: unknown): (() => void) => () => {
    if (disposed) return;
    if (projections.get(id) === spec) projections.delete(id);
    else if (driven.get(id) === spec) driven.delete(id);
    else return;
    notify();
  };

  return {
    declare(spec) {
      if (disposed) throw new Error('schedule registry 已释放');
      validate(spec);
      if (typeof spec.status !== 'function' || typeof spec.nextAt !== 'function') {
        throw new Error(`schedule ${spec.id} 缺 status()/nextAt()`);
      }
      if (projections.has(spec.id) || driven.has(spec.id)) throw new Error(`schedule ${spec.id} already registered`);
      projections.set(spec.id, spec);
      notify();
      return disposeOf(spec.id, spec);
    },
    define(spec) {
      if (disposed) throw new Error('schedule registry 已释放');
      validate(spec);
      if (typeof spec.dueAt !== 'function' || typeof spec.run !== 'function') {
        throw new Error(`schedule ${spec.id} 缺 dueAt()/run()`);
      }
      if (projections.has(spec.id) || driven.has(spec.id)) throw new Error(`schedule ${spec.id} already registered`);
      driven.set(spec.id, spec);
      notify();
      return disposeOf(spec.id, spec);
    },
    list() {
      return [
        ...[...projections.values()].map((spec) => viewOf(spec, false)),
        ...[...driven.values()].map((spec) => viewOf(spec, true)),
      ];
    },
    view(id) {
      const found = specOf(id);
      return found === undefined ? undefined : viewOf(found.spec, found.isDriven);
    },
    detail(id) {
      const found = specOf(id);
      if (found === undefined) return undefined;
      const view = viewOf(found.spec, found.isDriven);
      if (found.spec.children === undefined) return { view, children: [] };
      try {
        const children: readonly ScheduleChild[] = found.spec.children();
        return { view, children };
      } catch (error) {
        return { view, children: [], error: messageOf(error) };
      }
    },
    projection(id) {
      return projections.get(id);
    },
    drivenOne(id) {
      return driven.get(id);
    },
    projections() {
      return [...projections.values()];
    },
    driven() {
      return [...driven.values()];
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      projections.clear();
      driven.clear();
      notify();
      listeners.clear();
    },
  };
}
