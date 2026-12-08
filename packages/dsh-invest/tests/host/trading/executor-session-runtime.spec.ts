import { expect, it } from 'vitest';
import type { ComposeExecutor, PendingExecutorEvent } from 'dsh-invest-executor';
import type { ClockSchedule, ClockTimers } from 'dsh-invest-executor-clock';
import type { ExecutorLoop, InboundBar, LoopDeps, LoopStartOptions } from 'dsh-invest-executor-loop';
import { PersistenceError } from 'dsh-invest-executor-session-persistence';
import type { ExecutorSessionHandle } from 'dsh-invest-executor-session';
import {
  parseExecutorSessionHeader,
  type ExecutorEvent,
  type ExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';
import { ExecutorRecoveryError, createExecutorSessionRuntime } from '../../../src/host/trading/executor-session-runtime.ts';

const EVERY_MINUTE: ClockSchedule = { kind: 'every', everyMs: 60_000 };
const SESSION = 'exs_1';
const NOW = 1_000_000;
const BAR: InboundBar = {
  venue: 'binance', instrument: 'BTCUSDT', timeframe: '1m', time: 60_000,
  open: 100, high: 103, low: 99, close: 102, volume: 2,
};

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function headerOf(sessionId = SESSION): ExecutorSessionHeader {
  return parseExecutorSessionHeader({
    v: 4,
    kind: 'header',
    sessionId,
    seq: 0,
    createdAt: 1,
    by: 'human:test',
    timezone: 'Asia/Shanghai',
    restore: 'auto',
    agents: [],
    accounts: [],
    policies: {},
    generation: 1,
  });
}

function event(seq: number, type: ExecutorEvent['type'], data: unknown = {}): ExecutorEvent {
  return { v: 2, seq, at: seq, type, data };
}

function handleOf(options: { events?: readonly ExecutorEvent[]; eventsError?: unknown } = {}): ExecutorSessionHandle {
  const events = options.events ?? [];
  const handle = {
    id: SESSION,
    header: headerOf(),
    lastSeq: events.at(-1)?.seq ?? 0,
    state: 'created',
    async append() {},
    async flush() {},
    async close() {},
    async *events() {
      if (options.eventsError !== undefined) throw options.eventsError;
      for (const entry of events) yield entry;
    },
  } as unknown as ExecutorSessionHandle;
  return handle;
}

function fakeTimers(start = NOW) {
  let current = start;
  let next = 0;
  const armed: number[] = [];
  const timers: ClockTimers = {
    setTimer: (_run, delay) => { armed.push(current + delay); return ++next; },
    clearTimer: () => {},
  };
  return { now: () => current, timers, armed };
}

interface FakeLoop {
  readonly loop: ExecutorLoop;
  readonly starts: Array<{ schedule: ClockSchedule; options: LoopStartOptions | undefined }>;
  readonly bars: InboundBar[];
  readonly stops: string[];
  readonly wakes: () => number;
}

function fakeLoop(): FakeLoop {
  let status: ExecutorLoop['status'] = 'idle';
  const starts: FakeLoop['starts'] = [];
  const bars: InboundBar[] = [];
  const stops: string[] = [];
  let wakes = 0;
  const loop: ExecutorLoop = {
    get status() { return status; },
    start(schedule, options) {
      starts.push({ schedule, options });
      status = 'running';
    },
    onBar(bar) { bars.push(bar); return status === 'running'; },
    wake() { wakes += 1; return status === 'running'; },
    inbox: () => [],
    async stop(reason) {
      stops.push(reason ?? 'stopped');
      status = 'stopped';
    },
  };
  return { loop, starts, bars, stops, wakes: () => wakes };
}

interface RigOptions {
  events?: readonly ExecutorEvent[];
  eventsError?: unknown;
  /** null = 宿主给不出调度。 */
  schedule?: ClockSchedule | null;
  useRealLoop?: boolean;
  onAttach?: (handle: ExecutorSessionHandle) => void;
  onDetach?: (executorSessionId: string) => void;
  beforeArm?: (handle: ExecutorSessionHandle, compose: ComposeExecutor) => Promise<void>;
}

function rig(options: RigOptions = {}) {
  const handle = handleOf({
    ...(options.events === undefined ? {} : { events: options.events }),
    ...(options.eventsError === undefined ? {} : { eventsError: options.eventsError }),
  });
  const appended: PendingExecutorEvent[] = [];
  const compose = {
    async append(entry: PendingExecutorEvent) { appended.push(entry); },
    inbox: () => [],
    executors: () => [],
  } as unknown as ComposeExecutor;
  const time = fakeTimers();
  const fake = fakeLoop();
  const schedule = options.schedule === undefined ? EVERY_MINUTE : options.schedule;
  const runtime = createExecutorSessionRuntime({
    composeOf: () => compose,
    scheduleOf: () => schedule ?? undefined,
    now: time.now,
    timers: time.timers,
    ...(options.useRealLoop === true ? {} : { createLoop: () => fake.loop }),
    ...(options.onAttach === undefined ? {} : { onAttach: options.onAttach }),
    ...(options.onDetach === undefined ? {} : { onDetach: options.onDetach }),
    ...(options.beforeArm === undefined ? {} : { beforeArm: options.beforeArm }),
  });
  return { runtime, handle, appended, time, fake };
}

it('arms a freshly created session whose log has no events yet', async () => {
  const { runtime, handle, fake } = rig();
  await runtime.created(handle);
  expect(fake.starts).toEqual([{ schedule: EVERY_MINUTE, options: { catchUp: false } }]);
  expect(runtime.size).toBe(1);
  expect(runtime.clockOf(SESSION)).toBeDefined();
  expect(runtime.loopOf(SESSION)).toBe(fake.loop);
});

it('arms a live create whose log is not materialized (read fails with not-found)', async () => {
  const { runtime, handle, fake } = rig({ eventsError: new PersistenceError('not-found', SESSION) });
  await runtime.created(handle);
  expect(fake.starts).toHaveLength(1);
  expect(fake.starts[0]?.options).toEqual({ catchUp: false });
  expect(runtime.size).toBe(1);
});

it('takes over a running session with catch-up', async () => {
  const { runtime, handle, fake } = rig({
    events: [event(1, 'session/created'), event(2, 'session/started')],
  });
  await runtime.opened(handle);
  expect(fake.starts).toEqual([{ schedule: EVERY_MINUTE, options: { catchUp: true } }]);
  expect(runtime.size).toBe(1);
});

it('seeds the recovery watermark from the last tick and the cycle tick number', async () => {
  const { runtime, handle, fake } = rig({
    events: [
      event(1, 'session/created'),
      event(2, 'session/started'),
      event(3, 'scheduler/tick', { at: 60_000, scheduledAt: 60_000, cause: 'schedule', evaluated: 1, fired: 0 }),
      event(4, 'cycle/start', {
        cycleId: 'cy_7',
        stimulus: { kind: 'clock', cause: 'schedule', at: 60_000, scheduledAt: 60_000, tickSeq: 7 },
      }),
      event(5, 'cycle/end', { cycleId: 'cy_7', reason: 'heartbeat', counts: { steps: 1, evaluated: 0, fired: 0 } }),
      event(6, 'scheduler/tick', { at: 120_000, scheduledAt: 120_000, cause: 'schedule', evaluated: 1, fired: 0 }),
    ],
  });
  await runtime.opened(handle);
  expect(fake.starts).toEqual([{
    schedule: EVERY_MINUTE,
    options: { catchUp: true, lastTickAt: 120_000, tickSeq: 7 },
  }]);
});

it('counts scheduler ticks when no cycle recorded a tick number', async () => {
  const { runtime, handle, fake } = rig({
    events: [
      event(1, 'session/created'),
      event(2, 'session/started'),
      event(3, 'scheduler/tick', { at: 60_000, scheduledAt: 60_000, cause: 'schedule', evaluated: 0, fired: 0 }),
      event(4, 'scheduler/tick', { at: 120_000, scheduledAt: 120_000, cause: 'schedule', evaluated: 0, fired: 0 }),
    ],
  });
  await runtime.opened(handle);
  expect(fake.starts).toEqual([{
    schedule: EVERY_MINUTE,
    options: { catchUp: true, lastTickAt: 120_000, tickSeq: 2 },
  }]);
});

it('leaves created, stopped and failed sessions detached on open', async () => {
  const cases: ReadonlyArray<readonly ExecutorEvent[]> = [
    [event(1, 'session/created')],
    [event(1, 'session/created'), event(2, 'session/started'), event(3, 'session/stopped', { reason: 'user', by: 'host' })],
    [event(1, 'session/created'), event(2, 'session/started'), event(3, 'session/failed', { code: 'x' })],
  ];
  for (const events of cases) {
    const attached: string[] = [];
    const { runtime, handle, fake } = rig({ events, onAttach: (entry) => { attached.push(entry.id); } });
    await runtime.opened(handle);
    expect(fake.starts).toEqual([]);
    expect(attached).toEqual([]);
    expect(runtime.size).toBe(0);
    expect(runtime.clockOf(SESSION)).toBeUndefined();
    await runtime.release(SESSION);
    expect(fake.stops).toEqual([]);
  }
});

it('refuses to arm a stopped session even on the live-create path', async () => {
  const { runtime, handle, fake } = rig({
    events: [event(1, 'session/created'), event(2, 'session/started'), event(3, 'session/stopped', { reason: 'user', by: 'host' })],
  });
  await runtime.created(handle);
  expect(fake.starts).toEqual([]);
  expect(runtime.size).toBe(0);
});

it('rejects a session the host cannot schedule instead of starting it', async () => {
  const attached: string[] = [];
  const { runtime, handle, fake } = rig({
    schedule: null,
    onAttach: (entry) => { attached.push(entry.id); },
  });
  await expect(runtime.created(handle)).rejects.toThrow('clock schedule');
  expect(fake.starts).toEqual([]);
  expect(attached).toEqual([]);
  expect(runtime.size).toBe(0);
  expect(runtime.clockOf(SESSION)).toBeUndefined();
});

it('stops the loop with session-closed and detaches once on release', async () => {
  const detached: string[] = [];
  const { runtime, handle, fake } = rig({ onDetach: (id) => { detached.push(id); } });
  await runtime.created(handle);
  const clock = runtime.clockOf(SESSION);
  expect(clock).toBeDefined();
  await runtime.release(SESSION);
  await runtime.release(SESSION);
  expect(fake.stops).toEqual(['session-closed']);
  expect(detached).toEqual([SESSION]);
  expect(runtime.size).toBe(0);
  expect(runtime.clockOf(SESSION)).toBeUndefined();
  expect(runtime.loopOf(SESSION)).toBeUndefined();
  // fake loop 不驱动 clock，所以它停在 idle；真 loop 的那条用例验证会把它停掉。
  expect(clock?.status).toBe('idle');
});

it('attaches once per session even if created is called twice', async () => {
  const attached: string[] = [];
  const { runtime, handle, fake } = rig({ onAttach: (entry) => { attached.push(entry.id); } });
  await runtime.created(handle);
  await runtime.created(handle);
  expect(fake.starts).toHaveLength(1);
  expect(attached).toEqual([SESSION]);
  expect(runtime.size).toBe(1);
});

it('forwards bars and wakes to the attached loop and ignores unknown ids', async () => {
  const { runtime, handle, fake } = rig();
  expect(runtime.onBar(SESSION, BAR)).toBe(false);
  expect(runtime.wake(SESSION)).toBe(false);
  await runtime.created(handle);
  expect(runtime.onBar(SESSION, BAR)).toBe(true);
  expect(runtime.onBar('missing', BAR)).toBe(false);
  expect(runtime.wake(SESSION)).toBe(true);
  expect(runtime.wake('missing')).toBe(false);
  expect(fake.bars).toEqual([BAR]);
  expect(fake.wakes()).toBe(1);
  await runtime.release(SESSION);
  expect(runtime.onBar(SESSION, BAR)).toBe(false);
  expect(runtime.wake(SESSION)).toBe(false);
});

it('uses the loop when no factory is injected', async () => {
  const { runtime, handle, appended } = rig({ useRealLoop: true });
  await runtime.created(handle);
  await flush();
  // 第一条永远是 scheduler/armed；不再有 clock/started。
  expect(appended.map((entry) => entry.type)).toEqual(['scheduler/armed']);
  expect(appended[0]?.data).toMatchObject({ schedule: EVERY_MINUTE, committedAt: NOW });
  expect(runtime.clockOf(SESSION)?.nextAt).toBe(NOW + 60_000);
  expect(runtime.loopOf(SESSION)?.status).toBe('running');

  await runtime.release(SESSION);
  expect(appended.at(-1)?.type).toBe('scheduler/stopped');
  expect(appended.at(-1)?.data).toEqual({ reason: 'session-closed', lastTickAt: 0 });
  expect(runtime.clockOf(SESSION)).toBeUndefined();
  expect(runtime.loopOf(SESSION)).toBeUndefined();
});

it('builds the injected loop with the runtime clock and the session ports', async () => {
  const seen: LoopDeps[] = [];
  const runtime = createExecutorSessionRuntime({
    composeOf: () => ({} as ComposeExecutor),
    scheduleOf: () => EVERY_MINUTE,
    now: () => NOW,
    createLoop: (deps) => {
      seen.push(deps);
      return fakeLoop().loop;
    },
    series: () => [],
  });
  await runtime.created(handleOf());
  expect(seen).toHaveLength(1);
  expect(seen[0]?.compose).toBeDefined();
  expect(seen[0]?.clock).toBeDefined();
  expect(typeof seen[0]?.clock.start).toBe('function');
  expect(seen[0]?.series?.()).toEqual([]);
  expect(seen[0]?.onUnknown).toBeUndefined();
});

it('forwards the onUnknown reconcile seam to the loop deps', async () => {
  const seen: LoopDeps[] = [];
  let reconciled = 0;
  const runtime = createExecutorSessionRuntime({
    composeOf: () => ({} as ComposeExecutor),
    scheduleOf: () => EVERY_MINUTE,
    now: () => NOW,
    createLoop: (deps) => {
      seen.push(deps);
      return fakeLoop().loop;
    },
    onUnknown: () => { reconciled += 1; },
  });
  await runtime.created(handleOf());
  expect(seen).toHaveLength(1);
  expect(seen[0]?.onUnknown).toBeDefined();
  await seen[0]?.onUnknown?.();
  expect(reconciled).toBe(1);
});

it('passes the attached session id to the onUnknown reconcile seam', async () => {
  const seen: LoopDeps[] = [];
  const reconciled: string[] = [];
  const runtime = createExecutorSessionRuntime({
    composeOf: () => ({} as ComposeExecutor),
    scheduleOf: () => EVERY_MINUTE,
    now: () => NOW,
    createLoop: (deps) => {
      seen.push(deps);
      return fakeLoop().loop;
    },
    onUnknown: (executorSessionId) => { reconciled.push(executorSessionId); },
  });
  await runtime.created(handleOf());
  // loop 的端口是零参的；会话身份由 runtime 在包装时补进去。
  await seen[0]?.onUnknown?.();
  expect(reconciled).toEqual([SESSION]);
});

it('stops an in-flight attach before releasing so no clock is left running', async () => {
  let releaseCompose: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => { releaseCompose = resolve; });
  const fake = fakeLoop();
  const runtime = createExecutorSessionRuntime({
    composeOf: async () => {
      await gate;
      return {} as ComposeExecutor;
    },
    scheduleOf: () => EVERY_MINUTE,
    now: () => NOW,
    createLoop: () => fake.loop,
  });
  const attaching = runtime.created(handleOf());
  const releasing = runtime.release(SESSION);
  releaseCompose?.();
  await Promise.all([attaching, releasing]);
  expect(fake.starts).toHaveLength(1);
  expect(fake.stops).toEqual(['session-closed']);
  expect(runtime.size).toBe(0);
});

it('writes recovered, closes a dangling cycle and adds a restore tick on open', async () => {
  const { runtime, handle, appended, fake } = rig({
    events: [
      event(1, 'session/created', { by: 'human:old' }),
      event(2, 'session/started', { by: 'human:old' }),
      event(3, 'cycle/start', { cycleId: 'cy_1', stimulus: { kind: 'schedule' } }),
    ],
  });
  await runtime.opened(handle);
  expect(appended.map((entry) => entry.type)).toEqual([
    'session/recovered', 'cycle/end', 'scheduler/tick',
  ]);
  expect(appended[0]?.data).toMatchObject({ previousOwner: 'human:old' });
  expect(appended[1]?.data).toMatchObject({ cycleId: 'cy_1', reason: 'interrupted' });
  expect(appended[2]?.data).toMatchObject({ cause: 'restore' });
  expect(fake.starts).toHaveLength(1);
});

it('does not repeat recovery facts for the same attached handle', async () => {
  const { runtime, handle, appended } = rig({
    events: [event(1, 'session/created'), event(2, 'session/started')],
  });
  await runtime.opened(handle);
  expect(appended.map((entry) => entry.type)).toEqual(['session/recovered', 'scheduler/tick']);
  await runtime.opened(handle);
  expect(appended).toHaveLength(2);
});

it('writes no recovery facts for a created or stopped session', async () => {
  for (const events of [
    [event(1, 'session/created')],
    [event(1, 'session/created'), event(2, 'session/started'), event(3, 'session/stopped', { reason: 'user', by: 'host' })],
  ]) {
    const { runtime, handle, appended } = rig({ events });
    await runtime.opened(handle);
    expect(appended).toEqual([]);
  }
});

const RUNNING = [
  event(1, 'session/created', { by: 'host' }),
  event(2, 'session/started', { by: 'host' }),
];

it('runs beforeArm after the recovered facts and before arming', async () => {
  const calls: string[] = [];
  const { runtime, handle, appended, fake } = rig({
    events: RUNNING,
    beforeArm: async () => { calls.push('reconcile'); },
  });
  await runtime.opened(handle);
  expect(calls).toEqual(['reconcile']);
  expect(fake.starts).toHaveLength(1);
  expect(appended.map((entry) => entry.type)).toEqual([
    'session/recovered', 'scheduler/tick',
  ]);
});

it('fails closed with ExecutorRecoveryError and never arms when beforeArm throws', async () => {
  const { runtime, handle, appended, fake } = rig({
    events: RUNNING,
    beforeArm: async () => { throw new Error('venue down'); },
  });
  await expect(runtime.opened(handle)).rejects.toBeInstanceOf(ExecutorRecoveryError);
  expect(fake.starts).toEqual([]);
  expect(appended.map((entry) => entry.type)).toEqual([
    'session/recovered', 'scheduler/tick',
  ]);
});

it('withdraws unresolved approvals while recovering', async () => {
  const { runtime, handle, appended } = rig({
    events: [
      ...RUNNING,
      event(3, 'approval/request', { approvalId: 'a1@cy_1', actionId: 'a1', policyId: 'p', dueAt: 1 }),
      event(4, 'approval/request', { approvalId: 'a2@cy_1', actionId: 'a2', policyId: 'p', dueAt: 1 }),
      event(5, 'approval/decided', { approvalId: 'a2@cy_1', outcome: 'approved', by: 'human', policyVersion: 1 }),
    ],
  });
  await runtime.opened(handle);
  expect(appended.filter((entry) => entry.type === 'approval/withdrawn').map((entry) => entry.data))
    .toEqual([{ approvalId: 'a1@cy_1', by: 'policy', reason: 'recovered' }]);
});
