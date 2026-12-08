// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ClockHandlers, Clock, ClockSchedule, ClockStartOptions, ExecutorClockCoalesced, ExecutorClockTick } from 'dsh-invest-executor-clock';
import {
  createComposeExecutor, createExecutorWorker,
  type ActionCall, type ActionDescriptor, type ActionTarget, type ComposeExecutor,
  type ExecutorReceipt, type Executor, type OwnAction, type PendingExecutorEvent,
} from 'dsh-invest-executor';
// 本包没有（也不该为了测试新增）对 session-format 的依赖：加一条 devDependency 会改
// pnpm-lock.yaml。格式 guard 是这轮事件形状的真源，测试直接按相对路径取，别只断言字面量。
import { assertExecutorEvent } from '../../../../session/dsh-invest-executor-session-format/src/index.ts';

export const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

export interface FakeClock extends Clock {
  readonly starts: readonly { readonly schedule: ClockSchedule; readonly options: ClockStartOptions | undefined }[];
  readonly requests: readonly ('bar' | 'manual')[];
  readonly stopCalls: number;
  emit(tick: Partial<ExecutorClockTick> & Pick<ExecutorClockTick, 'cause'>): Promise<void>;
  emitCoalesced(event: ExecutorClockCoalesced): Promise<void>;
}

/** 与 loop 测试同一份假 clock：一个 active tick、stop 等它收尾。 */
export function fakeClock(options: { nextAt?: number; schedule?: ClockSchedule } = {}): FakeClock {
  let handlers: ClockHandlers | undefined;
  let status: Clock['status'] = 'idle';
  let stopPromise: Promise<void> | undefined;
  let stopCalls = 0;
  let lastAt = -1;
  const starts: { schedule: ClockSchedule; options: ClockStartOptions | undefined }[] = [];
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

export interface LoopExecutor extends Executor {
  readonly calls: readonly ActionCall[];
  respond?: (call: ActionCall) => Promise<ExecutorReceipt>;
}

export interface ExecutorSpec {
  readonly executorId: string;
  readonly accountId: string;
  readonly mode?: 'paper' | 'live';
  readonly pluginId?: string;
  readonly kind?: string;
}

export interface LoopCompose {
  readonly compose: ComposeExecutor;
  readonly appended: PendingExecutorEvent[];
  readonly executors: Readonly<Record<string, LoopExecutor>>;
}

function descriptors(): readonly ActionDescriptor[] {
  return [
    { name: 'order.place', owner: 'executor', inputSchema: {}, riskClass: 'write', available: true },
    { name: 'order.cancel', owner: 'executor', inputSchema: {}, riskClass: 'write', available: true },
  ];
}

export function call(name: string, target: ActionTarget, overrides: Partial<ActionCall> = {}): ActionCall {
  return { actionId: 'a1', name, actor: 'human', admission: 'next-step', target, args: {}, ...overrides };
}

export const targetOf = (executorId: string, accountId: string): ActionTarget => ({ kind: 'executor', executorId, accountId });

export function loopCompose(
  options: { executors?: readonly ExecutorSpec[]; ownActions?: readonly OwnAction[] } = {},
): LoopCompose {
  const appended: PendingExecutorEvent[] = [];
  const append = async (event: PendingExecutorEvent): Promise<void> => { appended.push(event); };
  const specs = options.executors ?? [{ executorId: 'paper:binance:linear-usdt', accountId: 'a1' }];
  const executors: Record<string, LoopExecutor> = {};
  const list: Executor[] = specs.map((spec) => {
    const state: { calls: ActionCall[]; respond?: (call: ActionCall) => Promise<ExecutorReceipt> } = { calls: [] };
    const worker = createExecutorWorker({
      executorId: spec.executorId,
      pluginId: spec.pluginId ?? 'binance',
      kind: spec.kind ?? 'perp',
      account: {
        accountId: spec.accountId, mode: spec.mode ?? 'paper',
        venue: spec.pluginId ?? 'binance', accountRef: `vault:${spec.accountId}`,
      },
      actions: descriptors,
      append,
      execute: async (call) => {
        state.calls.push(call);
        return state.respond === undefined
          ? { requestId: `r-${state.calls.length}`, status: 'accepted' }
          : state.respond(call);
      },
    });
    const executor: LoopExecutor = {
      ...worker,
      get calls() { return state.calls; },
      get respond() { return state.respond; },
      set respond(value) { state.respond = value; },
    };
    executors[spec.executorId] = executor;
    return executor;
  });
  const compose = createComposeExecutor({ ownActions: options.ownActions ?? [], executors: list, append });
  return { compose, appended, executors };
}

export const typesOf = (events: readonly PendingExecutorEvent[]): string[] => events.map((event) => event.type);

export const dataOf = (events: readonly PendingExecutorEvent[], type: string): unknown[] =>
  events.filter((event) => event.type === type).map((event) => event.data);

export const lastData = (events: readonly PendingExecutorEvent[]): unknown => events.at(-1)?.data;

/** 每条写入都必须过 信封 + payload guard（seq/at 由 writer 盖，这里补上）。 */
export function expectValid(events: readonly PendingExecutorEvent[]): void {
  events.forEach((event, index) => {
    assertExecutorEvent({ ...event, seq: index + 1, at: index + 1 });
  });
}
