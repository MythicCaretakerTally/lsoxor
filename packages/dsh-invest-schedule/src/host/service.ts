// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自动化任务的存储面与 core 调度桥。
 *
 *  · 任务/运行记录的读写(经宿主 `storageDomain`,同步读、写链排队);
 *  · 每条任务 define 成 core 的 driven schedule,run 调处理器、onSettled 写结果;
 *  · 失败退避与停用阈值;工作区消失时停用但不删除;
 *  · 一个 5 分钟的 storage sweep,与任务调度无关。
 *
 *  · 命中投递 —— 事件提醒与价格预警各自直接写进绑定的 agent 会话;
 *  · 处理器实现 —— 功能包用 `registerHandler` 注册,本包只认名字与参数;
 *  · 跨表事务 —— 宿主的 domain 只给单条写链,所以 `run` 与 `task` 的两次写入
 *    不是原子的。崩在中间会留下一条 run 而没有推进 task;下一次 tick 会重跑
 *    同一个发生时点(处理器必须幂等)。
 *
 * @module dsh-invest-schedule/host/service
 */

import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import type { Domain, KvTable } from '@deepseek-ai/dsh-storage-domain';
import type {
  DrivenSchedule,
  InvestScheduleService,
  ScheduleOutcome,
  ScheduleRunView,
  ScheduleSettledInput,
} from 'dsh-invest';
import type { ScheduleDomain } from './domain.ts';
import { firstFutureOccurrence, nextAfter, normalizeTiming, resolveOccurrence, TimingError } from './recurrence.ts';
import {
  BUILTIN_HANDLERS,
  matchesFilter,
  matchesSearch,
  taskView,
  timingKey,
  type CreateScheduleInput,
  type ScheduleFilter,
  type ScheduleHandlerInfo,
  type ScheduleRun,
  type ScheduleRunTrigger,
  type ScheduleTask,
  type ScheduleTaskView,
  type ScheduleTiming,
  type UpdateSchedulePatch,
} from '../shared/schedule.ts';
import type { EventHit } from '../shared/event-alert.ts';

/** 任务同时只跑一个实例;单次执行上限。 */
export const DEFAULT_TIMEOUT_MS = 60_000;
/** 连续失败到这个数就停用。 */
export const DEFAULT_MAX_FAILURES = 5;
/** 第一次退避 30 秒,之后翻倍。 */
export const DEFAULT_BACKOFF_BASE_MS = 30_000;
/** 退避上限 6 小时。 */
export const DEFAULT_BACKOFF_MAX_MS = 6 * 60 * 60_000;
/** 每个任务保留的运行记录数。 */
export const DEFAULT_RUN_RETENTION = 50;
/** 工作区清理的存储维护间隔。 */
export const DEFAULT_SWEEP_MS = 5 * 60_000;

/**
 * 一次性迁移清单：旧版本自注册过的四个 emit-only 处理器。
 * 新代码没有它们的等价实现，启动时把任务连同 runs/hits 直接删除。
 */
const RETIRED_HANDLER_IDS: ReadonlySet<string> = new Set([
  'executor.tick',
  'market.alert',
  'review.judge',
  'event.remind',
]);

/** 定时器端口;测试用假时钟替换。 */
export interface ScheduleTimers {
  set(run: () => void, delayMs: number): unknown;
  clear(handle: unknown): void;
}

const defaultTimers: ScheduleTimers = {
  set: (run, delayMs) => {
    const handle = setTimeout(run, delayMs);
    (handle as { unref?: () => void }).unref?.();
    return handle;
  },
  clear: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

/** 失败码。`schedule_conflict` 是对外稳定码,其余是本地归类。 */
export type ScheduleErrorCode =
  | 'not-found'
  | 'invalid-input'
  | 'no-future-occurrence'
  | 'schedule_conflict'
  | 'storage-unavailable'
  | 'workspace-missing'
  | 'handler-missing'
  | 'busy'
  | 'handler-failed'
  | 'timeout';

/** 一次操作的结论。 */
export type ScheduleResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: ScheduleErrorCode; readonly message: string };

/** 处理器收到的输入。`signal` 在超时或服务卸载时 abort。 */
export interface ScheduleHandlerInput {
  readonly task: ScheduleTask;
  readonly occurrenceAt: string;
  readonly trigger: ScheduleRunTrigger;
  readonly sessionId?: string;
  readonly signal: AbortSignal;
}

/** 处理器。必须幂等:崩溃恢复时同一个 occurrenceAt 可能再来一次。 */
export type ScheduleHandler = (input: ScheduleHandlerInput) => void | Promise<void>;

/** 服务选项。 */
export interface ScheduleServiceOptions {
  readonly domain: Domain<ScheduleDomain>;
  readonly now?: () => number;
  readonly timers?: ScheduleTimers;
  /** 工作区是否仍存在;undefined 表示这个部署没有 workspace registry(fail open)。 */
  readonly isWorkspaceAvailable?: (workspace: string) => boolean | undefined;
  readonly warn?: (message: string) => void;
  readonly timeoutMs?: number;
  readonly maxFailures?: number;
  readonly backoffBaseMs?: number;
  readonly backoffMaxMs?: number;
  readonly runRetention?: number;
  /** 每个任务保留的命中记录数。 */
  readonly hitRetention?: number;
  readonly randomId?: () => string;
  /** core 的调度服务；缺席时任务只存储、不驱动。 */
  readonly scheduler?: InvestScheduleService;
  /**
   * 写入前校验 handler/payload;返回一句「哪个字段不对」或 undefined。
   * 动作面与路由都靠它把坏参数折成 `bad-args` / `invalid-input`。
   */
  readonly validateTask?: (input: {
    readonly handler: string;
    readonly payload: Readonly<Record<string, unknown>>;
  }) => string | undefined;
}

/** CAS 失败。变换在 domain 写链上抛它,内存与介质都不会变。 */
class ConflictError extends Error {
  constructor() {
    super('schedule_conflict');
    this.name = 'ConflictError';
  }
}

/** 一次执行的结论(尚未落盘)。 */
interface ExecutionOutcome {
  readonly ok: boolean;
  readonly error?: string;
  readonly code?: ScheduleErrorCode;
  readonly durationMs: number;
}

/** 列表查询。 */
export interface ScheduleListQuery {
  readonly status?: ScheduleFilter;
  readonly search?: string;
}

/** 运行记录查询结果。 */
export interface ScheduleRunList {
  readonly task: ScheduleTaskView;
  readonly runs: readonly ScheduleRun[];
}

/**
 * 错误码按结构读,不按 `instanceof`。
 *
 * `@deepseek-ai/dsh-storage-domain` 可能同时存在于插件依赖与宿主依赖里,两份模块的
 * `DomainError` 不是同一个类;而 code 集合是稳定契约。`already-open` / `invalid-record`
 * / `missing-key` / `closed` 都直接来自宿主,不另造一套。
 */
function domainCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/** 把 domain/storage 错误折成结果码。 */
function mapError(error: unknown): { code: ScheduleErrorCode; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  const code = domainCodeOf(error);
  if (code === 'missing-key') return { code: 'not-found', message };
  if (code === 'conflict') return { code: 'schedule_conflict', message: 'schedule_conflict' };
  return { code: 'storage-unavailable', message };
}

/** 单调不减的 updatedAt。 */
function nextUpdatedAt(previous: string, now: number): string {
  return new Date(Math.max(now, Date.parse(previous) + 1)).toISOString();
}

/** 退避时长。 */
function backoffMs(failures: number, base: number, max: number): number {
  const exponent = Math.max(0, failures - 1);
  return Math.min(base * 2 ** exponent, max);
}

/**
 * 自动化任务服务。生命周期由调用方持有:`dispose()` 撤销 define 并停 sweep。
 */
export class ScheduleService {
  private readonly now: () => number;
  private readonly timers: ScheduleTimers;
  private readonly tasks: KvTable<string, ScheduleTask>;
  private readonly runs: KvTable<string, ScheduleRun>;
  private readonly hits: KvTable<string, EventHit>;
  private readonly timeoutMs: number;
  private readonly maxFailures: number;
  private readonly backoffBaseMs: number;
  private readonly backoffMaxMs: number;
  private readonly runRetention: number;
  private readonly hitRetention: number;
  private readonly randomId: () => string;
  private readonly handlers = new Map<string, ScheduleHandler>();
  private readonly handlerTitles = new Map<string, string>();
  private scheduler: InvestScheduleService | undefined;
  private readonly definitions = new Map<string, () => void>();
  private readonly startedAt = new Map<string, number>();
  private readonly pendingRedefine = new Set<string>();
  private sweepTimer: unknown;
  private started = false;
  private stopping = false;

  /**
   * @param options - domain、时钟/定时器、工作区探测与处理器事件出口。
   */
  constructor(private readonly options: ScheduleServiceOptions) {
    this.now = options.now ?? (() => Date.now());
    this.timers = options.timers ?? defaultTimers;
    this.tasks = options.domain.table('tasks');
    this.runs = options.domain.table('runs');
    this.hits = options.domain.table('hits');
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxFailures = options.maxFailures ?? DEFAULT_MAX_FAILURES;
    this.backoffBaseMs = options.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS;
    this.backoffMaxMs = options.backoffMaxMs ?? DEFAULT_BACKOFF_MAX_MS;
    this.runRetention = options.runRetention ?? DEFAULT_RUN_RETENTION;
    this.hitRetention = options.hitRetention ?? 200;
    this.randomId = options.randomId ?? (() => randomUUID());
    this.scheduler = options.scheduler;
  }

  /** 注册一个处理器。同名后注册的覆盖先注册的;返回撤销器。 */
  registerHandler(id: string, handler: ScheduleHandler, title?: string): () => void {
    const key = id.trim();
    if (key === '') throw new Error('handler id must not be empty');
    this.handlers.set(key, handler);
    const label = title?.trim() ?? '';
    if (label === '') this.handlerTitles.delete(key);
    else this.handlerTitles.set(key, label);
    return () => {
      if (this.handlers.get(key) !== handler) return;
      this.handlers.delete(key);
      this.handlerTitles.delete(key);
    };
  }

  /** 当前可选处理器:内置四个 + 已注册的。 */
  handlersList(): readonly ScheduleHandlerInfo[] {
    const known = new Map(BUILTIN_HANDLERS.map((handler) => [handler.id, handler]));
    for (const id of this.handlers.keys()) {
      if (!known.has(id)) known.set(id, { id, label: this.handlerTitles.get(id) ?? id });
    }
    return [...known.values()];
  }

  /** 列表。同步读内存;按下次触发升序,无下次触发的排最后。 */
  list(query: ScheduleListQuery = {}): readonly ScheduleTaskView[] {
    const filter = query.status ?? 'all';
    const search = query.search ?? '';
    return [...this.tasks.entries()]
      .map(([, task]) => taskView(task))
      .filter((task) => matchesFilter(task.status, filter) && matchesSearch(task, search))
      .sort((left, right) => {
        const a = left.nextAt === undefined ? Number.POSITIVE_INFINITY : Date.parse(left.nextAt);
        const b = right.nextAt === undefined ? Number.POSITIVE_INFINITY : Date.parse(right.nextAt);
        if (a !== b) return a - b;
        return left.createdAt.localeCompare(right.createdAt);
      });
  }

  /** 读一个任务。 */
  view(id: string): ScheduleTaskView | undefined {
    const task = this.tasks.get(id);
    return task === undefined ? undefined : taskView(task);
  }

  /** 读一个任务的运行记录(新到旧)。 */
  runsOf(id: string, limit = 50): ScheduleRunList | undefined {
    const task = this.tasks.get(id);
    if (task === undefined) return undefined;
    const all = [...this.runs.entries()]
      .map(([, run]) => run)
      .filter((run) => run.taskId === id)
      .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
      .slice(0, Math.max(1, Math.min(limit, this.runRetention)));
    return { task: taskView(task), runs: all };
  }

  /** 这个任务是否已经写过同一个 occurrenceKey 的命中（崩溃恢复的幂等闸）。 */
  hasHit(taskId: string, occurrenceKey: string): boolean {
    for (const [, hit] of this.hits.entries()) {
      if (hit.taskId === taskId && hit.occurrenceKey === occurrenceKey) return true;
    }
    return false;
  }

  /** 读一个任务的命中记录(新到旧,最多保留 200 条)。 */
  hitsOf(id: string, limit = this.hitRetention): readonly EventHit[] {
    return [...this.hits.entries()]
      .map(([, hit]) => hit)
      .filter((hit) => hit.taskId === id)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, Math.max(1, Math.min(limit, this.hitRetention)));
  }

  /** 写一条命中并裁剪到每任务上限。命中写失败只告警,不推翻整次运行。 */
  async recordHit(hit: EventHit): Promise<void> {
    try {
      await this.hits.put(hit.id, hit);
      await this.pruneHits(hit.taskId);
    } catch (error) {
      this.options.warn?.(`hit ${hit.id} was not saved: ${String(error)}`);
    }
  }

  /**
   * 只改 payload(事件提醒用来写 cursor 与去重窗口)。不动 timing/状态。
   * @param id - 任务 id。
   * @param patch - 合并进 payload 的字段。
   */
  async patchPayload(id: string, patch: Readonly<Record<string, unknown>>): Promise<void> {
    const at = this.now();
    try {
      await this.tasks.update(id, (stored) => ({
        ...stored,
        payload: { ...stored.payload, ...patch },
        updatedAt: nextUpdatedAt(stored.updatedAt, at),
      }));
    } catch (error) {
      this.options.warn?.(`task ${id} payload was not saved: ${String(error)}`);
    }
  }

  /** 接上 core 调度器；已启动时把现有任务全部登记为 define。 */
  attachScheduler(scheduler: InvestScheduleService | undefined): void {
    if (this.scheduler === scheduler) return;
    /* 先换手再撤旧 define：撤的时候不需要重排，摘掉时更不该碰旧调度器。 */
    this.scheduler = scheduler;
    for (const id of [...this.definitions.keys()]) this.undefineTask(id);
    if (scheduler !== undefined && this.started && !this.stopping) {
      for (const id of this.tasks.keys()) this.syncTask(id);
    }
  }

  /** 外部状态变了，重排 core 的 timer。 */
  touch(): void {
    this.rearm();
  }

  /**
   * 停止后不再重排定时器：拆除期宿主上下文已经失效，
   * core 的 arm() 会尝试新建 effect 并抛 INACTIVE_EFFECT，把宿主进程直接打死。
   */
  private rearm(): void {
    if (this.stopping) return;
    this.scheduler?.touch();
  }

  private definitionOf(task: ScheduleTask): DrivenSchedule {
    const id = task.id;
    return {
      id: `task:${id}`,
      owner: 'dsh-invest-schedule',
      origin: 'task',
      title: { zh: task.title, en: task.title },
      cadence: timingLabel(task.timing),
      scope: task.workspace === undefined ? { kind: 'global' } : { kind: 'workspace', root: task.workspace },
      timeoutMs: this.timeoutMs,
      dueAt: (now) => {
        const current = this.tasks.get(id);
        if (current === undefined || current.status !== 'active') return undefined;
        const at = Date.parse(current.nextAttemptAt ?? current.scheduledAt);
        return Number.isFinite(at) ? at : undefined;
      },
      run: (input) => this.invokeTask(id, input),
      onSettled: (input) => this.settleTask(id, input),
      status: () => this.tasks.get(id)?.status ?? 'ended',
      lastRun: () => runViewOf(this.tasks.get(id)?.lastResult),
      pause: async () => { await this.writeStatus(id, 'paused'); },
      resume: async () => { await this.resumeTask(id); },
    };
  }

  private syncTask(id: string, force = false): void {
    const scheduler = this.scheduler;
    if (scheduler === undefined) return;
    const task = this.tasks.get(id);
    if (task === undefined) {
      this.undefineTask(id);
      return;
    }
    if (force && this.startedAt.has(id)) {
      this.pendingRedefine.add(id);
      this.rearm();
      return;
    }
    if (force) this.undefineTask(id);
    if (this.started && !this.stopping && !this.definitions.has(id)) {
      this.definitions.set(id, scheduler.define(this.definitionOf(task)));
    }
    this.rearm();
  }

  private undefineTask(id: string): void {
    this.pendingRedefine.delete(id);
    const existing = this.definitions.get(id);
    if (existing === undefined) return;
    this.definitions.delete(id);
    try { existing(); } catch { /* 已清理 */ }
    this.rearm();
  }

  private async writeStatus(id: string, status: 'paused' | 'active'): Promise<void> {
    const at = this.now();
    await this.tasks.update(id, (stored) => ({
      ...stored,
      status,
      nextAttemptAt: undefined,
      ...(status === 'active' ? { disabledReason: undefined, failures: 0 } : {}),
      updatedAt: nextUpdatedAt(stored.updatedAt, at),
    }));
    this.rearm();
  }

  private async resumeTask(id: string): Promise<void> {
    const current = this.tasks.get(id);
    if (current === undefined) return;
    if (current.workspace !== undefined && this.options.isWorkspaceAvailable?.(current.workspace) === false) {
      throw new WorkspaceMissingError(current.workspace);
    }
    const scheduledAt = firstFutureOccurrence(current.timing, this.now());
    const at = this.now();
    await this.tasks.update(id, (stored) => ({
      ...stored,
      scheduledAt,
      status: 'active',
      disabledReason: undefined,
      failures: 0,
      nextAttemptAt: undefined,
      updatedAt: nextUpdatedAt(stored.updatedAt, at),
    }));
    this.rearm();
  }

  private async invokeTask(
    id: string,
    input: { readonly at: number; readonly scheduledAt: number; readonly cause: 'due' | 'catchup' | 'manual' | 'wake'; readonly signal: AbortSignal },
  ): Promise<ScheduleOutcome> {
    const task = this.tasks.get(id);
    if (task === undefined) return { ok: false, code: 'not-found', error: `task ${id} was not found` };
    if (task.workspace !== undefined && this.options.isWorkspaceAvailable?.(task.workspace) === false) {
      await this.markWorkspaceMissing(id);
      return { ok: false, code: 'workspace-missing', error: `workspace ${task.workspace} is gone` };
    }
    const handler = this.handlers.get(task.handler);
    if (handler === undefined) {
      return { ok: false, code: 'handler-missing', error: `no handler registered for "${task.handler}"` };
    }
    const trigger: ScheduleRunTrigger = input.cause === 'manual'
      ? 'manual'
      : input.cause === 'catchup' ? 'catchup' : 'schedule';
    this.startedAt.set(id, this.now());
    try {
      await handler({ task, occurrenceAt: new Date(input.scheduledAt).toISOString(), trigger, ...(task.sessionId === undefined ? {} : { sessionId: task.sessionId }), signal: input.signal });
      return { ok: true };
    } catch (error) {
      return { ok: false, code: 'handler-failed', error: error instanceof Error ? error.message : String(error) };
    }
  }

  private async settleTask(id: string, input: ScheduleSettledInput): Promise<void> {
    const task = this.tasks.get(id);
    if (task === undefined) return;
    const startedAt = this.startedAt.get(id) ?? input.at;
    this.startedAt.delete(id);
    if (input.outcome.code === 'workspace-missing') {
      await this.markWorkspaceMissing(id);
      this.applyPendingRedefine(id);
      return;
    }
    const trigger: ScheduleRunTrigger = input.cause === 'manual'
      ? 'manual'
      : input.cause === 'catchup' ? 'catchup' : 'schedule';
    const advance = input.cause !== 'manual' && input.outcome.code !== 'handler-missing';
    let occurrenceAt = new Date(input.scheduledAt).toISOString();
    let nextScheduledAt: string | undefined;
    if (advance) {
      try {
        if (task.nextAttemptAt !== undefined) {
          occurrenceAt = task.scheduledAt;
          nextScheduledAt = nextAfter(task.timing, input.at);
        } else {
          const occurrence = resolveOccurrence(task.timing, task.scheduledAt, input.at);
          occurrenceAt = occurrence.occurrenceAt;
          nextScheduledAt = occurrence.nextScheduledAt;
        }
      } catch {
        await this.disable(id, 'invalid-timing');
        this.applyPendingRedefine(id);
        return;
      }
    }

    const finishedAt = this.now();
    const durationMs = Math.max(0, finishedAt - startedAt);
    const error = input.outcome.error ?? (input.outcome.code === 'timeout' ? 'timeout' : undefined);
    const run: ScheduleRun = {
      id: `run-${this.randomId()}`,
      taskId: id,
      trigger,
      occurrenceAt,
      startedAt: new Date(startedAt).toISOString(),
      finishedAt: new Date(finishedAt).toISOString(),
      ok: input.outcome.ok,
      durationMs,
      ...(error === undefined ? {} : { error }),
    };
    try {
      await this.runs.put(run.id, run);
    } catch (writeError) {
      this.options.warn?.(`run record for ${id} was not saved: ${String(writeError)}`);
    }
    if (this.tasks.get(id) === undefined) {
      try { await this.runs.delete(run.id); } catch { /* 已清理 */ }
      return;
    }
    if (input.outcome.code === 'handler-missing') {
      await this.disable(id, 'handler-missing');
      await this.pruneRuns(id);
      this.applyPendingRedefine(id);
      return;
    }
    const code: ScheduleErrorCode | undefined = input.outcome.code === 'timeout'
      ? 'timeout'
      : input.outcome.code === 'handler-failed' ? 'handler-failed' : undefined;
    await this.commitOutcome(id, { ok: input.outcome.ok, durationMs, ...(code === undefined ? {} : { code }), ...(error === undefined ? {} : { error }) }, occurrenceAt, nextScheduledAt, advance);
    await this.pruneRuns(id);
    this.applyPendingRedefine(id);
  }

  private applyPendingRedefine(id: string): void {
    if (!this.pendingRedefine.delete(id)) return;
    this.syncTask(id, true);
  }

  private async disable(id: string, reason: 'handler-missing' | 'invalid-timing'): Promise<void> {
    const at = this.now();
    try {
      await this.tasks.update(id, (stored) => stored.status === 'disabled'
        ? stored
        : {
            ...stored,
            status: 'disabled',
            disabledReason: reason,
            nextAttemptAt: undefined,
            updatedAt: nextUpdatedAt(stored.updatedAt, at),
          });
      this.rearm();
    } catch (error) {
      this.options.warn?.(`task ${id} could not be disabled: ${String(error)}`);
    }
  }

  /** 新建任务。 */
  async create(input: CreateScheduleInput): Promise<ScheduleResult<ScheduleTaskView>> {
    const title = input.title.trim();
    if (title === '' || title.length > 120) {
      return { ok: false, code: 'invalid-input', message: 'title must be 1..120 characters' };
    }
    const requestedId = input.id?.trim();
    if (requestedId !== undefined && requestedId === '') {
      return { ok: false, code: 'invalid-input', message: 'id must not be empty' };
    }
    if (requestedId !== undefined && this.tasks.get(requestedId) !== undefined) {
      return { ok: false, code: 'invalid-input', message: `task ${requestedId} already exists` };
    }
    const handler = input.handler.trim();
    if (handler === '') return { ok: false, code: 'invalid-input', message: 'handler must not be empty' };
    if (!this.handlers.has(handler)) {
      return { ok: false, code: 'invalid-input', message: `handler ${handler} is not registered` };
    }
    const payload = { ...(input.payload ?? {}) };
    if (this.options.validateTask !== undefined) {
      const problem = this.options.validateTask({ handler, payload });
      if (problem !== undefined) return { ok: false, code: 'invalid-input', message: problem };
    }
    const workspace = input.workspace?.trim();
    if (workspace !== undefined && (workspace === '' || !isAbsolute(workspace))) {
      return { ok: false, code: 'invalid-input', message: 'workspace must be an absolute path' };
    }
    const sessionId = input.sessionId?.trim();
    if (sessionId === '') return { ok: false, code: 'invalid-input', message: 'sessionId must not be empty' };
    let timing: ScheduleTiming;
    try {
      timing = normalizeTiming(input.timing);
    } catch (error) {
      if (error instanceof TimingError) return { ok: false, code: 'invalid-input', message: error.message };
      throw error;
    }
    let scheduledAt: string;
    try {
      scheduledAt = firstFutureOccurrence(timing, this.now());
    } catch (error) {
      if (error instanceof TimingError) return { ok: false, code: 'no-future-occurrence', message: error.message };
      throw error;
    }
    const at = new Date(this.now()).toISOString();
    const task: ScheduleTask = {
      id: requestedId ?? `task-${this.randomId()}`,
      title,
      handler,
      payload: { ...payload },
      ...(workspace === undefined ? {} : { workspace }),
      ...(sessionId === undefined ? {} : { sessionId }),
      timing,
      rule: input.timing,
      scheduledAt,
      status: 'active',
      failures: 0,
      createdAt: at,
      updatedAt: at,
    };
    try {
      await this.tasks.put(task.id, task);
    } catch (error) {
      return { ok: false, ...mapError(error) };
    }
    this.syncTask(task.id);
    return { ok: true, value: taskView(task) };
  }

  /**
   * 编辑任务。`expectedUpdatedAt` 参与 CAS:不一致返回 `schedule_conflict`,
   * 不写介质。等价的 timing 保留已提交的 `scheduledAt`。
   */
  async update(
    id: string,
    patch: UpdateSchedulePatch,
    expectedUpdatedAt?: string,
  ): Promise<ScheduleResult<ScheduleTaskView>> {
    const current = this.tasks.get(id);
    if (current === undefined) return { ok: false, code: 'not-found', message: `task ${id} was not found` };
    const title = patch.title === undefined ? current.title : patch.title.trim();
    if (title === '' || title.length > 120) {
      return { ok: false, code: 'invalid-input', message: 'title must be 1..120 characters' };
    }
    const handler = patch.handler === undefined ? current.handler : patch.handler.trim();
    if (handler === '') return { ok: false, code: 'invalid-input', message: 'handler must not be empty' };
    if (patch.handler !== undefined && !this.handlers.has(handler)) {
      return { ok: false, code: 'invalid-input', message: `handler ${handler} is not registered` };
    }
    const nextPayload = { ...(patch.payload ?? current.payload) };
    if (this.options.validateTask !== undefined) {
      const problem = this.options.validateTask({ handler, payload: nextPayload });
      if (problem !== undefined) return { ok: false, code: 'invalid-input', message: problem };
    }
    let workspace = current.workspace;
    if (patch.workspace !== undefined) {
      if (patch.workspace === null) {
        workspace = undefined;
      } else {
        const next = patch.workspace.trim();
        if (next === '' || !isAbsolute(next)) {
          return { ok: false, code: 'invalid-input', message: 'workspace must be an absolute path' };
        }
        workspace = next;
      }
    }
    let timing: ScheduleTiming = current.timing;
    if (patch.timing !== undefined) {
      try {
        // 先规范化再比较:05 09 与 5 9 是同一规则,不该移动已提交时点。
        timing = normalizeTiming(patch.timing);
      } catch (error) {
        if (error instanceof TimingError) return { ok: false, code: 'invalid-input', message: error.message };
        throw error;
      }
    }
    const changed = timingKey(timing) !== timingKey(current.timing);
    const at = this.now();
    let scheduledAt = current.scheduledAt;
    if (changed) {
      try {
        scheduledAt = firstFutureOccurrence(timing, at);
      } catch (error) {
        if (error instanceof TimingError) {
          if (current.status === 'paused' || current.status === 'disabled') {
            // 暂停/停用任务允许保存一个暂无未来时点的规则;恢复时再拒绝。
            scheduledAt = current.scheduledAt;
          } else {
            return { ok: false, code: 'no-future-occurrence', message: error.message };
          }
        } else {
          throw error;
        }
      }
    }
    let updated: ScheduleTask;
    try {
      updated = await this.tasks.update(id, (stored) => {
        if (expectedUpdatedAt !== undefined && stored.updatedAt !== expectedUpdatedAt) throw new ConflictError();
        const activate = changed && stored.status === 'ended';
        return {
          ...stored,
          title,
          handler,
          workspace,
          payload: { ...nextPayload },
          timing,
          ...(patch.timing === undefined ? {} : { rule: patch.timing }),
          scheduledAt,
          // 已结束任务换一条有未来时点的规则 = 重新武装;暂停/停用仍需显式恢复。
          status: activate ? 'active' : stored.status,
          // 停用任务改规则不自动复活,也不清掉停用原因;恢复走 resume。
          failures: changed && stored.status !== 'disabled' ? 0 : stored.failures,
          ...(changed ? {
            nextAttemptAt: undefined,
            ...(stored.status === 'disabled' ? {} : { disabledReason: undefined }),
          } : {}),
          updatedAt: nextUpdatedAt(stored.updatedAt, at),
        };
      });
    } catch (error) {
      if (error instanceof ConflictError) {
        return { ok: false, code: 'schedule_conflict', message: 'schedule_conflict' };
      }
      return { ok: false, ...mapError(error) };
    }
    const definitionChanged = title !== current.title
      || handler !== current.handler
      || workspace !== current.workspace
      || changed;
    this.syncTask(id, definitionChanged);
    return { ok: true, value: taskView(updated) };
  }

  /** 暂停。已暂停/已结束/已停用重复调用不报错;`expectedUpdatedAt` 参与 CAS。 */
  async pause(id: string, expectedUpdatedAt?: string): Promise<ScheduleResult<ScheduleTaskView>> {
    if (this.scheduler !== undefined) {
      const current = this.tasks.get(id);
      if (current === undefined) return { ok: false, code: 'not-found', message: `task ${id} was not found` };
      if (expectedUpdatedAt !== undefined && current.updatedAt !== expectedUpdatedAt) {
        return { ok: false, code: 'schedule_conflict', message: 'schedule_conflict' };
      }
      try {
        await this.scheduler.pause(`task:${id}`);
      } catch (error) {
        if (error instanceof WorkspaceMissingError) return { ok: false, code: 'workspace-missing', message: error.message };
        if (error instanceof TimingError) return { ok: false, code: 'no-future-occurrence', message: error.message };
        return { ok: false, code: 'storage-unavailable', message: error instanceof Error ? error.message : String(error) };
      }
      const task = this.tasks.get(id);
      return task === undefined
        ? { ok: false, code: 'not-found', message: `task ${id} was not found` }
        : { ok: true, value: taskView(task) };
    }
    return this.transition(id, (stored, at) => {
      if (stored.status === 'paused') return stored;
      return {
        ...stored,
        status: 'paused',
        nextAttemptAt: undefined,
        updatedAt: nextUpdatedAt(stored.updatedAt, at),
      };
    }, expectedUpdatedAt);
  }

  /** 恢复。清空连续失败,从当前时刻重新求第一个未来时点;`expectedUpdatedAt` 参与 CAS。 */
  async resume(id: string, expectedUpdatedAt?: string): Promise<ScheduleResult<ScheduleTaskView>> {
    const current = this.tasks.get(id);
    if (current === undefined) return { ok: false, code: 'not-found', message: `task ${id} was not found` };
    if (this.scheduler !== undefined) {
      if (expectedUpdatedAt !== undefined && current.updatedAt !== expectedUpdatedAt) {
        return { ok: false, code: 'schedule_conflict', message: 'schedule_conflict' };
      }
      try {
        await this.scheduler.resume(`task:${id}`);
      } catch (error) {
        if (error instanceof WorkspaceMissingError) return { ok: false, code: 'workspace-missing', message: error.message };
        if (error instanceof TimingError) return { ok: false, code: 'no-future-occurrence', message: error.message };
        return { ok: false, code: 'storage-unavailable', message: error instanceof Error ? error.message : String(error) };
      }
      const task = this.tasks.get(id);
      return task === undefined
        ? { ok: false, code: 'not-found', message: `task ${id} was not found` }
        : { ok: true, value: taskView(task) };
    }
    const at = this.now();
    let scheduledAt: string;
    try {
      scheduledAt = firstFutureOccurrence(current.timing, at);
    } catch (error) {
      if (error instanceof TimingError) return { ok: false, code: 'no-future-occurrence', message: error.message };
      throw error;
    }
    return this.transition(id, (stored, now) => {
      // CAS 之外的第二道检查:恢复时工作区必须仍在。
      if (stored.workspace !== undefined && this.options.isWorkspaceAvailable?.(stored.workspace) === false) {
        throw new WorkspaceMissingError(stored.workspace);
      }
      return {
        ...stored,
        scheduledAt,
        status: 'active',
        disabledReason: undefined,
        failures: 0,
        nextAttemptAt: undefined,
        updatedAt: nextUpdatedAt(stored.updatedAt, now),
      };
    }, expectedUpdatedAt);
  }

  /** 删除任务及其运行记录。运行记录删除失败不回滚任务删除。 */
  async remove(id: string): Promise<ScheduleResult<{ readonly deleted: boolean }>> {
    try {
      this.undefineTask(id);
      const deleted = await this.tasks.delete(id);
      const orphans = [...this.runs.entries()]
        .filter(([, run]) => run.taskId === id)
        .map(([key]) => key);
      if (orphans.length > 0) {
        try {
          await this.runs.deleteMany(orphans);
        } catch (error) {
          this.options.warn?.(`runs cleanup failed for ${id}: ${String(error)}`);
        }
      }
      const hitKeys = [...this.hits.entries()]
        .filter(([, hit]) => hit.taskId === id)
        .map(([key]) => key);
      if (hitKeys.length > 0) {
        try {
          await this.hits.deleteMany(hitKeys);
        } catch (error) {
          this.options.warn?.(`hits cleanup failed for ${id}: ${String(error)}`);
        }
      }
      this.requestDrive();
      return { ok: true, value: { deleted } };
    } catch (error) {
      return { ok: false, ...mapError(error) };
    }
  }

  /**
   * 立即执行。不移动已提交的 `scheduledAt`,也不改变生命周期。
   * 同一任务正在运行时返回 `busy`,不排队第二次。
   */
  async runNow(id: string): Promise<ScheduleResult<ScheduleRun>> {
    const task = this.tasks.get(id);
    if (task === undefined) return { ok: false, code: 'not-found', message: `task ${id} was not found` };
    if (this.scheduler !== undefined) {
      const before = new Set(this.runsOf(id, this.runRetention)?.runs.map((run) => run.id) ?? []);
      const outcome = await this.scheduler.runNow(`task:${id}`);
      const fresh = this.runsOf(id, this.runRetention)?.runs.find((run) => !before.has(run.id));
      if (fresh !== undefined) return { ok: true, value: fresh };
      if (outcome.ok) return { ok: false, code: 'handler-failed', message: 'run was not recorded' };
      if (outcome.code === 'workspace-missing') return { ok: false, code: 'workspace-missing', message: outcome.error ?? 'workspace is gone' };
      if (outcome.code === 'busy') return { ok: false, code: 'busy', message: 'task is already running' };
      if (outcome.code === 'not-runnable') return { ok: false, code: 'not-found', message: `task ${id} is not runnable` };
      return { ok: false, code: 'handler-failed', message: outcome.error ?? 'task run failed' };
    }
    return { ok: false, code: 'handler-failed', message: 'schedule runtime is unavailable' };
  }

  /** 启动:把 active/paused 任务登记为 define，并启动 storage sweep。 */
  start(): void {
    if (this.started || this.stopping) return;
    this.started = true;
    if (this.scheduler === undefined) this.options.warn?.('investSchedule 缺席：任务只存储不驱动');
    void this.purgeRetiredHandlers();
    for (const id of this.tasks.keys()) this.syncTask(id);
    this.startSweep();
  }

  /**
   * 旧任务的四个 emit-only 处理器：没有等价功能，完全迁移 = 直接删除。
   * 只认这份私有清单，不碰插件稍后注册的同名处理器。
   */
  private async purgeRetiredHandlers(): Promise<void> {
    for (const [id, task] of [...this.tasks.entries()]) {
      if (!RETIRED_HANDLER_IDS.has(task.handler)) continue;
      const result = await this.remove(id);
      if (!result.ok) {
        this.options.warn?.(`old task ${id} could not be removed: ${result.message}`);
      }
    }
  }

  /** 停止:撤销 define、清 sweep。 */
  async dispose(): Promise<void> {
    this.stopping = true;
    for (const id of [...this.definitions.keys()]) this.undefineTask(id);
    this.clearSweep();
  }

  /** 外部状态变化后重排 core 的 timer。 */
  requestDrive(): void {
    if (this.stopping || !this.started) return;
    this.rearm();
  }

  /** 把工作区已不存在的 active 任务标成 disabled;不删除。 */
  private async sweepWorkspaces(): Promise<void> {
    if (this.options.isWorkspaceAvailable === undefined) return;
    for (const [id, task] of this.tasks.entries()) {
      if (task.status !== 'active' || task.workspace === undefined) continue;
      if (this.options.isWorkspaceAvailable(task.workspace) !== false) continue;
      try {
        await this.tasks.update(id, (stored) => {
          if (stored.status !== 'active') return stored;
          return {
            ...stored,
            status: 'disabled',
            disabledReason: 'workspace-missing',
            nextAttemptAt: undefined,
            updatedAt: nextUpdatedAt(stored.updatedAt, this.now()),
          };
        });
        this.rearm();
      } catch (error) {
        this.options.warn?.(`could not disable task ${id}: ${String(error)}`);
      }
    }
  }

  /** 成功推进 / 失败退避。读取在写链上重新取,用户的暂停/删除优先。 */
  private async commitOutcome(
    id: string,
    outcome: ExecutionOutcome,
    occurrenceAt: string,
    nextScheduledAt: string | undefined,
    advance: boolean,
  ): Promise<void> {
    const at = this.now();
    try {
      await this.tasks.update(id, (stored) => {
        const lastResult = {
          at: new Date(at).toISOString(),
          occurrenceAt,
          ok: outcome.ok,
          durationMs: outcome.durationMs,
          ...(outcome.error === undefined ? {} : { error: outcome.error }),
        };
        const base = { ...stored, lastResult, updatedAt: nextUpdatedAt(stored.updatedAt, at) };
        if (outcome.ok) {
          if (!advance) return { ...base, ...(stored.status === 'disabled' ? {} : { failures: 0 }) };
          return {
            ...base,
            scheduledAt: nextScheduledAt ?? occurrenceAt,
            status: nextScheduledAt === undefined ? 'ended' : stored.status,
            failures: 0,
            nextAttemptAt: undefined,
            ...(stored.status === 'disabled' ? {} : { disabledReason: undefined }),
          };
        }
        const failures = stored.failures + 1;
        const giveUp = failures >= this.maxFailures;
        const retryable = advance && stored.status === 'active';
        return {
          ...base,
          failures,
          ...(giveUp
            ? { status: 'disabled' as const, disabledReason: 'failures' as const, nextAttemptAt: undefined }
            : retryable
              ? { nextAttemptAt: new Date(at + backoffMs(failures, this.backoffBaseMs, this.backoffMaxMs)).toISOString() }
              : {}),
        };
      });
    } catch (error) {
      this.options.warn?.(`task ${id} outcome was not saved: ${String(error)}`);
    }
  }

  /** 工作区消失:标 disabled,不清 scheduledAt。 */
  private async markWorkspaceMissing(id: string): Promise<void> {
    const at = this.now();
    try {
      await this.tasks.update(id, (stored) => stored.status === 'disabled' || stored.workspace === undefined
        ? stored
        : {
            ...stored,
            status: 'disabled',
            disabledReason: 'workspace-missing',
            nextAttemptAt: undefined,
            updatedAt: nextUpdatedAt(stored.updatedAt, at),
          });
    } catch (error) {
      this.options.warn?.(`task ${id} could not be disabled: ${String(error)}`);
    }
  }

  /** 每个任务只保留最近 N 条运行记录。 */
  private async pruneRuns(taskId: string): Promise<void> {
    const keys = [...this.runs.entries()]
      .filter(([, run]) => run.taskId === taskId)
      .map(([key, run]) => ({ key, at: run.startedAt }))
      .sort((left, right) => right.at.localeCompare(left.at))
      .slice(this.runRetention)
      .map((entry) => entry.key);
    if (keys.length === 0) return;
    try {
      await this.runs.deleteMany(keys);
    } catch (error) {
      this.options.warn?.(`run pruning failed for ${taskId}: ${String(error)}`);
    }
  }

  /** 每个任务只保留最近 N 条命中记录。 */
  private async pruneHits(taskId: string): Promise<void> {
    const keys = [...this.hits.entries()]
      .filter(([, hit]) => hit.taskId === taskId)
      .map(([key, hit]) => ({ key, at: hit.createdAt }))
      .sort((left, right) => right.at.localeCompare(left.at))
      .slice(this.hitRetention)
      .map((entry) => entry.key);
    if (keys.length === 0) return;
    try {
      await this.hits.deleteMany(keys);
    } catch (error) {
      this.options.warn?.(`hit pruning failed for ${taskId}: ${String(error)}`);
    }
  }

  /** 统一的状态变更:读 -> 变换 -> 写链 CAS。 */
  private async transition(
    id: string,
    change: (stored: ScheduleTask, at: number) => ScheduleTask,
    expectedUpdatedAt?: string,
  ): Promise<ScheduleResult<ScheduleTaskView>> {
    const at = this.now();
    try {
      const updated = await this.tasks.update(id, (stored) => {
        if (expectedUpdatedAt !== undefined && stored.updatedAt !== expectedUpdatedAt) throw new ConflictError();
        return change(stored, at);
      });
      this.requestDrive();
      return { ok: true, value: taskView(updated) };
    } catch (error) {
      if (error instanceof ConflictError) {
        return { ok: false, code: 'schedule_conflict', message: 'schedule_conflict' };
      }
      if (error instanceof WorkspaceMissingError) {
        return { ok: false, code: 'workspace-missing', message: error.message };
      }
      return { ok: false, ...mapError(error) };
    }
  }

  private startSweep(): void {
    if (this.sweepTimer !== undefined || this.stopping) return;
    this.sweepTimer = this.timers.set(() => {
      this.sweepTimer = undefined;
      void this.sweepWorkspaces().finally(() => { this.startSweep(); });
    }, DEFAULT_SWEEP_MS);
  }

  private clearSweep(): void {
    if (this.sweepTimer === undefined) return;
    this.timers.clear(this.sweepTimer);
    this.sweepTimer = undefined;
  }

}

function timingLabel(timing: ScheduleTiming): { zh: string; en: string } {
  if (timing.kind === 'cron') {
    const text = `${timing.expression} · ${timing.timeZone}`;
    return { zh: text, en: text };
  }
  return { zh: 'RRULE', en: 'RRULE' };
}

function runViewOf(last: { readonly at: string; readonly ok: boolean; readonly durationMs: number; readonly error?: string } | undefined): ScheduleRunView | undefined {
  if (last === undefined) return undefined;
  return {
    at: last.at,
    ok: last.ok,
    durationMs: last.durationMs,
    ...(last.error === undefined ? {} : { error: last.error }),
  };
}

/** 恢复时工作区已消失。 */
class WorkspaceMissingError extends Error {
  constructor(readonly workspace: string) {
    super(`workspace ${workspace} is gone`);
    this.name = 'WorkspaceMissingError';
  }
}
