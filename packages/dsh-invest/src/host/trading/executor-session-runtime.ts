import type { ComposeExecutor, PumpAuthorize } from 'dsh-invest-executor';
import { createClock, type Clock, type ClockSchedule, type ClockTimers } from 'dsh-invest-executor-clock';
import {
  createExecutorLoop,
  type ApprovalGate,
  type BarAggregate,
  type ExecutorLoop,
  type InboundBar,
  type LoopDeps,
  type LoopStartOptions,
  type MarketObservationPort,
  type MarketSeries,
  type RiskGate,
} from 'dsh-invest-executor-loop';
import {
  isTerminalSessionState,
  reduceExecutorSessionState,
  type ExecutorSessionHandle,
  type ExecutorSessionState,
} from 'dsh-invest-executor-session';
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import { PersistenceError } from 'dsh-invest-executor-session-persistence';

/**
 * 日志的每会话运行时：持有 clock + loop 的配对，状态来源与调度来源都从日志与 header 拿。
 *
 * - 状态从日志折叠（`handle.events()` + `reduceExecutorSessionState`），不看句柄上的
 *   可变字段：attach 的判据是「这份日志现在是什么」，而不是某个调用方以为的什么。
 * - header 不存 `clock.schedule`（调度不是出生事实），所以调度必须由宿主经
 *   `scheduleOf` 给出；缺席就是接线缺陷，直接拒绝 attach，不猜默认周期。
 */
/** 恢复流程本身的失败（对账/装配）；宿主据此写 session/failed，而不是留下 running。 */
export class ExecutorRecoveryError extends Error {
  readonly code = 'recovery-failed';
  constructor(readonly executorSessionId: string, cause: unknown) {
    super(`recovery-failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = 'ExecutorRecoveryError';
  }
}

export interface ExecutorSessionRuntimeOptions {
  readonly composeOf: (
    handle: ExecutorSessionHandle,
  ) => ComposeExecutor | Promise<ComposeExecutor>;
  /** 缺席 = 这个会话没有可驱动的调度；attach 直接失败。 */
  readonly scheduleOf: (handle: ExecutorSessionHandle) => ClockSchedule | undefined;
  readonly market?: MarketObservationPort;
  readonly series?: (handle: ExecutorSessionHandle) => readonly MarketSeries[];
  readonly authorize?: PumpAuthorize;
  readonly risk?: RiskGate;
  readonly approval?: ApprovalGate;
  /**
   * order 状态未知时触发一次对账；失败不影响 cycle。
   * 带 session id：一个宿主可能同时驱动多条会话，回调必须知道该对账哪一条。
   */
  readonly onUnknown?: (executorSessionId: string) => Promise<void> | void;
  readonly now?: () => number;
  readonly timers?: ClockTimers;
  readonly createLoop?: (deps: LoopDeps) => ExecutorLoop;
  /** loop 起来之后通知外部（行情订阅用它拿 header/持仓）。 */
  readonly onAttach?: (handle: ExecutorSessionHandle) => void;
  /** loop 停掉之后回收外部订阅。 */
  readonly onDetach?: (executorSessionId: string) => void;
  /**
   * running 恢复时的强制对账；在 recovered/closer/tick 之后、arm 之前执行。
   * 抛错 = 本次恢复失败，attach 以 `ExecutorRecoveryError` 拒绝，不 arm。
   */
  readonly beforeArm?: (handle: ExecutorSessionHandle, compose: ComposeExecutor) => Promise<void>;
  /** 本 tick 的 trigger 求值；runtime 负责把 handle 绑进去。 */
  readonly evaluateTriggers?: (
    handle: ExecutorSessionHandle,
    input: { readonly at: number; readonly tickSeq: number; readonly bars: readonly BarAggregate[] },
  ) => Promise<void>;
}

/** 一条已 attach 会话的调度读数；给「自动化任务」内置分节用。 */
export interface ExecutorSessionSchedulerStatus {
  readonly executorSessionId: string;
  /** 展示名：策略 id，缺省用会话 id。 */
  readonly label: string;
  readonly status: 'idle' | 'running' | 'stopped';
  readonly nextAt?: number;
  readonly lastAt?: number;
  readonly schedule?: ClockSchedule;
}

export interface ExecutorSessionRuntime {
  /** 新建会话：即使日志里还是 `created` 也要立刻武装（live create）。 */
  created(handle: ExecutorSessionHandle): Promise<void>;
  /** 恢复路径：只接管日志里仍然是 `running` 的会话。 */
  opened(handle: ExecutorSessionHandle): Promise<void>;
  onBar(executorSessionId: string, bar: InboundBar): boolean;
  /** 请求一次 manual tick；未 attach 或已停止时返回 false。 */
  wake(executorSessionId: string): boolean;
  release(executorSessionId: string): Promise<void>;
  readonly size: number;
  clockOf(executorSessionId: string): Clock | undefined;
  loopOf(executorSessionId: string): ExecutorLoop | undefined;
  /** 当前挂着的每个会话的调度读数；没有 attach 的会话不在结果里。 */
  schedulerStatuses(): readonly ExecutorSessionSchedulerStatus[];
}

interface SessionFold {
  readonly state: ExecutorSessionState;
  /** 最后一次 tick 的时刻：clock 的 catch-up 锚点。 */
  readonly lastTickAt?: number;
  /** 已经用掉的 tick 号：loop 的 cycle id 从下一个号开始。 */
  readonly tickSeq?: number;
}

function plainOf(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

/**
 * 恢复水位只从日志取两种事实：最后一次 `scheduler/tick.at` 与已经用掉的 tick 号。
 * 没有 `cycle/start`（空 tick 不开 cycle）时用 `scheduler/tick` 的条数兜底 —— loop 每 tick
 * 都把 tickSeq 加一且恰好写一条 `scheduler/tick`，两者在正常日志里相等。
 */
function watermarkOf(events: readonly ExecutorEvent[]): Pick<SessionFold, 'lastTickAt' | 'tickSeq'> {
  let lastTickAt: number | undefined;
  let tickSeq: number | undefined;
  let ticks = 0;
  for (const event of events) {
    const data = plainOf(event.data);
    if (event.type === 'scheduler/tick') {
      ticks += 1;
      const at = data?.['at'];
      if (typeof at === 'number' && Number.isSafeInteger(at) && at >= 0) lastTickAt = at;
      continue;
    }
    if (event.type !== 'cycle/start') continue;
    const value = plainOf(data?.['stimulus'])?.['tickSeq'];
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
      tickSeq = Math.max(tickSeq ?? value, value);
    }
  }
  const sequence = tickSeq ?? (ticks === 0 ? undefined : ticks);
  return {
    ...(lastTickAt === undefined ? {} : { lastTickAt }),
    ...(sequence === undefined ? {} : { tickSeq: sequence }),
  };
}

function startOptionsOf(fold: SessionFold): LoopStartOptions {
  // 只有恢复的 running 需要补一次错过的 tick；created 是首次武装，不补也不带水位。
  if (fold.state !== 'running') return { catchUp: false };
  return {
    catchUp: true,
    ...(fold.lastTickAt === undefined ? {} : { lastTickAt: fold.lastTickAt }),
    ...(fold.tickSeq === undefined ? {} : { tickSeq: fold.tickSeq }),
  };
}

export function createExecutorSessionRuntime(
  options: ExecutorSessionRuntimeOptions,
): ExecutorSessionRuntime {
  const entries = new Map<string, { clock: Clock; loop: ExecutorLoop; label: string }>();
  const attaching = new Map<string, Promise<void>>();

  /**
   * 刚 `create` 的会话一条事件都还没物化，`events()` 会以 `not-found` 失败；空日志就是
   * `created`。把它当读失败会让 live create 永远 attach 不上。
   */
  async function readEvents(handle: ExecutorSessionHandle): Promise<readonly ExecutorEvent[]> {
    try {
      const read: ExecutorEvent[] = [];
      for await (const event of handle.events()) read.push(event);
      return read;
    } catch (error) {
      if (!(error instanceof PersistenceError && error.code === 'not-found')) throw error;
      return [];
    }
  }

  async function foldOf(handle: ExecutorSessionHandle): Promise<SessionFold> {
    const events = await readEvents(handle);
    return { state: reduceExecutorSessionState(events), ...watermarkOf(events) };
  }

  /** 最后一条 session/started 的 by；没有就沿用 header.by。 */
  function ownerOfLog(events: readonly ExecutorEvent[], fallback: string): string {
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index]!;
      if (event.type !== 'session/started') continue;
      const data = event.data;
      if (data === null || typeof data !== 'object' || Array.isArray(data)) continue;
      const by = (data as Record<string, unknown>)['by'];
      if (typeof by === 'string' && by !== '') return by;
    }
    return fallback;
  }

  /** 没被 cycle/end 收口的那个 cycle；崩溃点可能停在它的中间。 */
  function danglingCycleOf(events: readonly ExecutorEvent[]): string | undefined {
    const open = new Set<string>();
    for (const event of events) {
      const data = event.data;
      if (data === null || typeof data !== 'object' || Array.isArray(data)) continue;
      const cycleId = (data as Record<string, unknown>)['cycleId'];
      if (typeof cycleId !== 'string' || cycleId === '') continue;
      if (event.type === 'cycle/start') open.add(cycleId);
      if (event.type === 'cycle/end') open.delete(cycleId);
    }
    return [...open].at(-1);
  }

  /**
   * 启动恢复只补事实，不重放副作用：recovered → 补 cycle/end → 补一次 restore tick。
   * 只在 `opened` 且日志仍是 running 时执行；同一句柄重复 open 不会重复写（entries 命中）。
   */
  /**
   * 未裁决的 approval 在重启后不可能再等到人：一律写 withdrawn，让下一次 action
   * 重新走一次请求。只收口 request（decided/withdrawn 已经关了的不动）。
   */
  async function withdrawPendingApprovals(
    events: readonly ExecutorEvent[],
    compose: ComposeExecutor,
  ): Promise<void> {
    const closed = new Set<string>();
    for (const event of events) {
      if (event.type !== 'approval/decided' && event.type !== 'approval/withdrawn') continue;
      const data = event.data;
      if (data === null || typeof data !== 'object' || Array.isArray(data)) continue;
      const id = (data as Record<string, unknown>)['approvalId'];
      if (typeof id === 'string' && id !== '') closed.add(id);
    }
    const pending = new Set<string>();
    for (const event of events) {
      if (event.type !== 'approval/request') continue;
      const data = event.data;
      if (data === null || typeof data !== 'object' || Array.isArray(data)) continue;
      const id = (data as Record<string, unknown>)['approvalId'];
      if (typeof id === 'string' && id !== '' && !closed.has(id)) pending.add(id);
    }
    for (const approvalId of pending) {
      await compose.append({
        v: 2,
        type: 'approval/withdrawn',
        data: { approvalId, by: 'policy', reason: 'recovered' },
      });
    }
  }

  async function writeRecovery(
    handle: ExecutorSessionHandle,
    events: readonly ExecutorEvent[],
    compose: ComposeExecutor,
    now: () => number,
  ): Promise<void> {
    const last = events.at(-1);
    const gapMs = last === undefined ? 0 : Math.max(0, now() - last.at);
    await compose.append({
      v: 2,
      type: 'session/recovered',
      data: { previousOwner: ownerOfLog(events, handle.header.by), gapMs },
    });
    await withdrawPendingApprovals(events, compose);
    const dangling = danglingCycleOf(events);
    if (dangling !== undefined) {
      await compose.append({
        v: 2,
        type: 'cycle/end',
        data: { cycleId: dangling, reason: 'interrupted' },
      });
    }
    await compose.append({
      v: 2,
      type: 'scheduler/tick',
      data: {
        at: now(), scheduledAt: now(), cause: 'restore', evaluated: 0, fired: 0,
      },
    });
  }

  async function attach(handle: ExecutorSessionHandle, mode: 'created' | 'opened'): Promise<void> {
    if (entries.has(handle.id)) return;
    const inFlight = attaching.get(handle.id);
    if (inFlight !== undefined) return inFlight;
    const run = (async () => {
      try {
        const fold = await foldOf(handle);
        // 终态没有可驱动的循环；opened 只接管日志里仍然是 running 的会话（created 留给 created()）。
        if (isTerminalSessionState(fold.state)) return;
        if (mode === 'opened' && fold.state !== 'running') return;
        const schedule = options.scheduleOf(handle);
        // 先验调度再建 compose/loop：没有调度时不应该在宿主侧留下没人 stop 的订阅与 executor。
        if (schedule === undefined) {
          throw new Error(`executor session ${handle.id} has no clock schedule`);
        }
        const compose = await options.composeOf(handle);
        if (mode === 'opened') {
          await writeRecovery(handle, await readEvents(handle), compose, options.now ?? Date.now);
          if (options.beforeArm !== undefined) {
            try {
              await options.beforeArm(handle, compose);
            } catch (error) {
              throw new ExecutorRecoveryError(handle.id, error);
            }
          }
        }
        const clock = createClock({
          ...(options.now === undefined ? {} : { now: options.now }),
          ...(options.timers === undefined ? {} : { timers: options.timers }),
        });
        // loop 的端口是零参的（它只管本条会话）；宿主侧的回调按会话分派，所以在这里把
        // handle.id 包进去，而不是让每条会话各自再记一遍。
        const onUnknown = options.onUnknown;
        const evaluateTriggers = options.evaluateTriggers;
        const loop = (options.createLoop ?? createExecutorLoop)({
          compose,
          clock,
          ...(options.market === undefined ? {} : { observation: options.market }),
          series: () => options.series?.(handle) ?? [],
          ...(options.now === undefined ? {} : { now: options.now }),
          ...(options.authorize === undefined ? {} : { authorize: options.authorize }),
          ...(options.risk === undefined ? {} : { risk: options.risk }),
          ...(options.approval === undefined ? {} : { approval: options.approval }),
          ...(onUnknown === undefined ? {} : { onUnknown: () => onUnknown(handle.id) }),
          ...(evaluateTriggers === undefined
            ? {}
            : { evaluateTriggers: (input: { at: number; tickSeq: number; bars: readonly BarAggregate[] }) => evaluateTriggers(handle, input) }),
        });
        entries.set(handle.id, {
          clock,
          loop,
          label: handle.header.strategy?.strategyId ?? handle.id,
        });
        loop.start(schedule, startOptionsOf(fold));
        options.onAttach?.(handle);
      } catch (error) {
        entries.delete(handle.id);
        throw error;
      }
    })();
    attaching.set(handle.id, run);
    try {
      await run;
    } finally {
      attaching.delete(handle.id);
    }
  }

  return {
    created: (handle) => attach(handle, 'created'),
    opened: (handle) => attach(handle, 'opened'),
    onBar(executorSessionId, bar) {
      return entries.get(executorSessionId)?.loop.onBar(bar) ?? false;
    },
    wake(executorSessionId) {
      return entries.get(executorSessionId)?.loop.wake() ?? false;
    },
    async release(executorSessionId) {
      // 在途 attach 结算后再停：否则 release 找不到 entry，loop 会带着 clock 一直跑。
      const inFlight = attaching.get(executorSessionId);
      if (inFlight !== undefined) await inFlight.catch(() => undefined);
      const entry = entries.get(executorSessionId);
      if (entry === undefined) return;
      entries.delete(executorSessionId);
      await entry.loop.stop('session-closed');
      options.onDetach?.(executorSessionId);
    },
    get size() { return entries.size; },
    clockOf: (executorSessionId) => entries.get(executorSessionId)?.clock,
    loopOf: (executorSessionId) => entries.get(executorSessionId)?.loop,
    schedulerStatuses() {
      return [...entries.entries()].map(([executorSessionId, entry]) => ({
        executorSessionId,
        label: entry.label,
        status: entry.clock.status,
        ...(entry.clock.nextAt === undefined ? {} : { nextAt: entry.clock.nextAt }),
        ...(entry.clock.lastAt === undefined ? {} : { lastAt: entry.clock.lastAt }),
        ...(entry.clock.schedule === undefined ? {} : { schedule: entry.clock.schedule }),
      }));
    },
  };
}
