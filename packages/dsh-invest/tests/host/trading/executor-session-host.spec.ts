// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import {
  createExecutorWorker, type ExecutorAccount, type Executor, type PendingExecutorEvent, type SubscriptionPort,
} from 'dsh-invest-executor';
import type { ClockSchedule, ClockTimers } from 'dsh-invest-executor-clock';
import type { InboundBar } from 'dsh-invest-executor-loop';
import type { ExecutorSessionHandle } from 'dsh-invest-executor-session';
import {
  assertExecutorEvent,
  parseExecutorSessionHeader,
  type ExecutorEvent,
  type ExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';
import type { ExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence';
import { createJsonlExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence-jsonl';
import type { MuxOpenRequest } from '../../../src/host/mux/server.ts';
import { createMuxSessionSubscriptions } from '../../../src/host/mux/session-subscriptions.ts';
import { createInjectionDelivery } from '../../../src/host/trading/inject-delivery.ts';
import { flush } from './helpers/executor-session.ts';
import {
  createExecutorSessionHost,
  type ApprovalDecision,
  type ExecutorSessionHost,
} from '../../../src/host/trading/executor-session-host.ts';

const NOW = 1762596181000;
const SESSION = 'exs_host_v2';
const EXEC = 'paper:binance:spot';
const EVERY_MINUTE: ClockSchedule = { kind: 'every', everyMs: 60_000 };

const ACCOUNT: ExecutorAccount = {
  accountId: 'acc-1',
  mode: 'paper',
  venue: 'binance',
  accountRef: 'vault:binance-paper-01',
  currency: 'USDT',
};

function header(sessionId = SESSION, createdAt = 1762596180000): ExecutorSessionHeader {
  return parseExecutorSessionHeader({
    v: 4,
    kind: 'header',
    sessionId,
    seq: 0,
    createdAt,
    by: 'human:lxy',
    timezone: 'Asia/Shanghai',
    restore: 'auto',
    agents: [],
    accounts: [{
      executorId: EXEC,
      pluginId: 'binance',
      kind: 'spot',
      mode: 'paper',
      venue: 'binance',
      accountId: ACCOUNT.accountId,
      accountRef: ACCOUNT.accountRef,
      instruments: [{ venue: 'binance', ticker: 'BTC/USDT' }],
    }],
    policies: {},
    generation: 1,
  });
}

interface FakeExecutor {
  readonly executor: Executor;
  readonly closes: string[];
}

/** 执行器替身：宿主编排只关心它被建了几次、什么时候被关，不关心它怎么下单。 */
function fakeExecutor(options: {
  drain?: () => Promise<void>;
  recover?: (input: { orders: readonly { clientOrderId: string }[] }) => Promise<void>;
  syncOrders?: (input: {
    orders: readonly { clientOrderId: string }[];
    knownOrderIds?: readonly string[];
  }) => Promise<void>;
} = {}): FakeExecutor {
  const closes: string[] = [];
  return {
    closes,
    executor: {
      executorId: EXEC,
      pluginId: 'binance',
      kind: 'spot',
      account: ACCOUNT,
      actions: () => [],
      inbox: () => [],
      claim: () => [],
      async submit() {
        throw new Error('fake executor does not execute actions');
      },
      async pumpOne() {
        return undefined;
      },
      ...(options.drain === undefined ? {} : { drain: options.drain }),
      ...(options.recover === undefined ? {} : { recover: options.recover }),
      ...(options.syncOrders === undefined ? {} : { syncOrders: options.syncOrders }),
      async close() {
        closes.push(EXEC);
      },
    },
  };
}

function fakeTimers(start = NOW): { readonly timers: ClockTimers; readonly armed: number[] } {
  let current = start;
  let next = 0;
  const armed: number[] = [];
  return {
    timers: {
      setTimer: (_run, delay) => {
        armed.push(current + delay);
        next += 1;
        return next;
      },
      clearTimer: () => undefined,
    },
    armed,
  };
}

const roots: string[] = [];
const hosts: ExecutorSessionHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose().catch(() => undefined)));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

interface Rig {
  readonly persistence: ExecutorSessionPersistence;
  readonly host: ExecutorSessionHost;
  /** 每 buildExecutors 一次就压一个替身进来，用来数「这个会话被建过几次 compose」。 */
  readonly built: FakeExecutor[];
  readonly armed: number[];
  /** 主机 warn 端口收到的东西；列表跳过坏会话时用它断言。 */
  readonly warnings: string[];
}

async function rig(options: {
  persistence?: ExecutorSessionPersistence;
  onAttach?: (handle: ExecutorSessionHandle) => void;
  onDetach?: (executorSessionId: string) => void;
  onCreated?: (handle: ExecutorSessionHandle) => void;
  /** 包一层 persistence，用来制造「list 有摘要但 read 失败」这类坏后端。 */
  wrap?: (persistence: ExecutorSessionPersistence) => ExecutorSessionPersistence;
  /** 换掉默认的替身装配；参数就是宿主交给真实装配方的 header 与写入口。 */
  build?: (
    header: ExecutorSessionHeader,
    append: (event: PendingExecutorEvent) => Promise<void>,
  ) => readonly Executor[] | Promise<readonly Executor[]>;
  finalReconcile?: (
    handle: ExecutorSessionHandle,
    append: (event: PendingExecutorEvent) => Promise<void>,
  ) => Promise<void> | void;
  beforeArm?: (
    handle: ExecutorSessionHandle,
    compose: import('dsh-invest-executor').ComposeExecutor,
  ) => Promise<void> | void;
  onTriggerFired?: (
    handle: ExecutorSessionHandle,
    fire: import('../../../src/host/trading/executor-session-triggers.ts').TriggerFire,
  ) => Promise<'injected' | 'held' | 'no-agent' | 'expired'> | 'injected' | 'held' | 'no-agent' | 'expired';
  injections?: (executorSessionId: string) => {
    recover(input: {
      events: readonly ExecutorEvent[];
      append: (event: PendingExecutorEvent) => Promise<void>;
    }): Promise<number>;
  };
  subscriptions?: (executorSessionId: string) => SubscriptionPort;
  onApprovalDecided?: (handle: ExecutorSessionHandle, decision: ApprovalDecision) => void;
} = {}): Promise<Rig> {
  let persistence = options.persistence;
  if (persistence === undefined) {
    const root = await mkdtemp(join(tmpdir(), 'executor-session-host-'));
    roots.push(root);
    persistence = createJsonlExecutorSessionPersistence({ root });
  }
  const built: FakeExecutor[] = [];
  const time = fakeTimers();
  const warnings: string[] = [];
  const host = createExecutorSessionHost({
    persistence: options.wrap === undefined ? persistence : options.wrap(persistence),
    buildExecutors: (header, append) => {
      if (options.build !== undefined) return options.build(header, append);
      const fake = fakeExecutor();
      built.push(fake);
      return [fake.executor];
    },
    scheduleOf: () => EVERY_MINUTE,
    now: () => NOW,
    timers: time.timers,
    warn: (message) => { warnings.push(message); },
    ...(options.onAttach === undefined ? {} : { onAttach: options.onAttach }),
    ...(options.onDetach === undefined ? {} : { onDetach: options.onDetach }),
    ...(options.onCreated === undefined ? {} : { onCreated: options.onCreated }),
    ...(options.finalReconcile === undefined ? {} : { finalReconcile: options.finalReconcile }),
    ...(options.beforeArm === undefined ? {} : { beforeArm: options.beforeArm }),
    ...(options.injections === undefined ? {} : { injections: options.injections }),
    ...(options.subscriptions === undefined ? {} : { subscriptions: options.subscriptions }),
    ...(options.onTriggerFired === undefined ? {} : { onTriggerFired: options.onTriggerFired }),
    ...(options.onApprovalDecided === undefined ? {} : { onApprovalDecided: options.onApprovalDecided }),
  });
  hosts.push(host);
  return { persistence, host, built, armed: time.armed, warnings };
}

/**
 * loop 的 scheduler/armed 是 start 之后异步落盘的，create/open 返回时它可能还在路上。
 * 等日志长到预期条数再断言，避免用固定 sleep 猜 I/O 时长。
 */
async function logOf(
  persistence: ExecutorSessionPersistence,
  sessionId: string,
  atLeast: number,
): Promise<readonly ExecutorEvent[]> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const events = await persistence.read(sessionId);
    if (events.length >= atLeast) return events;
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
  }
  throw new Error(`timed out waiting for ${String(atLeast)} events in ${sessionId}`);
}

function expectGuardValid(events: readonly ExecutorEvent[]): void {
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]!;
    expect(event.v).toBe(2);
    expect(event.seq).toBe(index + 1);
    assertExecutorEvent(event);
  }
}

test('create calls onCreated once after the session is attached', async () => {
  const created: string[] = [];
  const { host } = await rig({ onCreated: (handle) => { created.push(handle.id); } });
  const handle = await host.create(header(), 'human:lxy');
  expect(created).toEqual([handle.id]);
});

test('create writes created/started and arms the scheduler', async () => {
  const { host, persistence, built, armed } = await rig();

  const handle = await host.create(header(), 'human:lxy');
  expect(handle.state).toBe('running');
  expect(built).toHaveLength(1);

  const events = await logOf(persistence, SESSION, 3);
  expectGuardValid(events);
  // 第一批就是这两条：状态先落盘，循环随后武装（不再有 clock/started）。
  expect(events.map((event) => event.type)).toEqual([
    'session/created',
    'session/started',
    'scheduler/armed',
  ]);
  expect(events[0]?.data).toEqual({ by: 'human:lxy' });
  expect(events[1]?.data).toEqual({ by: 'human:lxy' });
  expect(events.every((event) => event.at === NOW)).toBe(true);
  expect(events[2]?.data).toMatchObject({
    schedule: EVERY_MINUTE,
    committedAt: NOW,
    nextAt: NOW + 60_000,
  });
  expect(armed).toEqual([NOW + 60_000]);
  expect(host.composeOf(SESSION)).toBeDefined();
});

test('stop writes scheduler/stopped before session/stopped and releases the compose', async () => {
  const { host, persistence, built } = await rig();
  await host.create(header(), 'human:lxy');
  await logOf(persistence, SESSION, 3);

  expect(await host.stop(SESSION)).toBe(true);

  const events = await persistence.read(SESSION);
  expectGuardValid(events);
  const stopped = events.map((event) => event.type);
  expect(stopped.slice(-2)).toEqual(['checkpoint/created', 'session/stopped']);
  expect(stopped.indexOf('scheduler/stopped')).toBeGreaterThan(-1);
  expect(stopped.indexOf('scheduler/stopped')).toBeLessThan(stopped.indexOf('session/stopped'));
  expect(events.at(-1)?.data).toEqual({ reason: 'user', by: 'host' });
  // 执行器随 compose 一起关掉；缓存也不该留下。
  expect(built[0]?.closes).toEqual([EXEC]);
  expect(host.composeOf(SESSION)).toBeUndefined();
  // 终态之后再 stop 是 no-op，也不往日志里补东西。
  expect(await host.stop(SESSION)).toBe(false);
  expect((await persistence.read(SESSION)).map((event) => event.type)).toEqual(
    events.map((event) => event.type),
  );
});

test('concurrent stops write one terminal block and both settle', async () => {
  const { host, persistence } = await rig();
  await host.create(header(), 'human:lxy');
  await logOf(persistence, SESSION, 3);

  // 第一次 stop 同步占位，第二次只等它结算并回答 false——不写第二条终态、也不撞 closed。
  const results = await Promise.allSettled([host.stop(SESSION), host.stop(SESSION)]);
  expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
  expect(results.map((result) => result.status === 'fulfilled' ? result.value : result.reason))
    .toEqual([true, false]);

  const events = await persistence.read(SESSION);
  expectGuardValid(events);
  expect(events.filter((event) => event.type === 'scheduler/stopped')).toHaveLength(1);
  expect(events.filter((event) => event.type === 'session/stopped')).toHaveLength(1);
  expect(events.map((event) => event.type).slice(-2)).toEqual(['checkpoint/created', 'session/stopped']);
});

test('open returns undefined for a session that does not exist', async () => {
  const { host } = await rig();
  expect(await host.open('exs_missing')).toBeUndefined();
});

test('forwards onAttach and onDetach around the loop lifetime', async () => {
  const attached: string[] = [];
  const detached: string[] = [];
  const { host } = await rig({
    onAttach: (handle) => { attached.push(handle.id); },
    onDetach: (executorSessionId) => { detached.push(executorSessionId); },
  });

  await host.create(header(), 'human:lxy');
  expect(attached).toEqual([SESSION]);
  expect(detached).toEqual([]);

  await host.stop(SESSION);
  expect(detached).toEqual([SESSION]);
});

test('open leaves a stopped session detached', async () => {
  const { host, persistence, built, armed } = await rig();
  await host.create(header(), 'human:lxy');
  await logOf(persistence, SESSION, 3);
  await host.stop(SESSION);
  const before = await persistence.read(SESSION);
  const armedBefore = armed.length;

  const reopened = await host.open(SESSION);
  expect(reopened?.state).toBe('stopped');
  // 终态日志只读：不建 compose、不武装循环、不追加任何事件。
  expect(await persistence.read(SESSION)).toEqual(before);
  expect(built).toHaveLength(1);
  expect(armed).toHaveLength(armedBefore);
  expect(host.composeOf(SESSION)).toBeUndefined();
});

test('open attaches a running session whose log has no terminal event', async () => {
  const { host, persistence, built, armed } = await rig();
  await host.create(header(), 'human:lxy');
  await logOf(persistence, SESSION, 3);

  // close 只释放循环/句柄与锁：会补 scheduler/stopped，但不写 session 终态。
  await host.close(SESSION);
  const released = await persistence.read(SESSION);
  expect(released.at(-1)?.type).toBe('scheduler/stopped');
  expect(released.some((event) => event.type === 'session/stopped')).toBe(false);

  const reopened = await host.open(SESSION);
  expect(reopened?.state).toBe('running');
  const events = await logOf(persistence, SESSION, released.length + 3);
  expectGuardValid(events);
  // 恢复先补事实（recovered + restore tick），再 arm。
  expect(events.map((event) => event.type).slice(-3)).toEqual([
    'session/recovered', 'scheduler/tick', 'scheduler/armed',
  ]);
  expect(events.filter((event) => event.type === 'scheduler/armed')).toHaveLength(2);
  // 句柄换过：旧 compose 随 close 关掉，新 compose 是第二个执行器。
  expect(built).toHaveLength(2);
  expect(built[0]?.closes).toEqual([EXEC]);
  expect(built[1]?.closes).toEqual([]);
  expect(armed).toHaveLength(2);
});

test('link, listAgents and unlink delegate to the shared session log', async () => {
  const { host, persistence } = await rig();
  await host.create(header(), 'human:lxy');
  await logOf(persistence, SESSION, 3);

  expect(await host.link(SESSION, 'agent-1')).toBe(true);
  expect(await host.link(SESSION, 'agent-2')).toBe(true);
  // 同一个 agent 不重复开。
  expect(await host.link(SESSION, 'agent-1')).toBe(false);
  expect(await host.listAgents(SESSION)).toEqual(['agent-1', 'agent-2']);
  expect(await host.unlink(SESSION, 'agent-1')).toBe(true);
  expect(await host.listAgents(SESSION)).toEqual(['agent-2']);
  expect(await host.unlink(SESSION, 'agent-1')).toBe(false);

  const events = await persistence.read(SESSION);
  expectGuardValid(events);
  expect(events.filter((event) => event.type.startsWith('link/')).map((event) => [
    event.type,
    event.data,
  ])).toEqual([
    ['link/agent-opened', { agentSessionId: 'agent-1', by: 'host' }],
    ['link/agent-opened', { agentSessionId: 'agent-2', by: 'host' }],
    ['link/agent-closed', { agentSessionId: 'agent-1', reason: 'user' }],
  ]);
});

test('dispose stops the loop and releases the lock for a fresh host', async () => {
  const first = await rig();
  await first.host.create(header(), 'human:lxy');
  await logOf(first.persistence, SESSION, 3);

  await first.host.dispose();
  expect(first.built[0]?.closes).toEqual([EXEC]);
  const disposed = await first.persistence.read(SESSION);
  expect(disposed.at(-1)?.type).toBe('scheduler/stopped');

  // session.lock 若没释放，这里会以 duplicate 抛错而不是安静地打开。
  const second = await rig({ persistence: first.persistence });
  const reopened = await second.host.open(SESSION);
  expect(reopened?.state).toBe('running');
  const events = await logOf(second.persistence, SESSION, disposed.length + 3);
  expectGuardValid(events);
  expect(events.map((event) => event.type).slice(-3)).toEqual([
    'session/recovered', 'scheduler/tick', 'scheduler/armed',
  ]);
  expect(second.built).toHaveLength(1);
});

test('read returns the log and list/inspect project it', async () => {
  const { host, persistence } = await rig();
  await host.create(header(), 'human:lxy');
  await logOf(persistence, SESSION, 3);
  await host.stop(SESSION);
  const events = await persistence.read(SESSION);

  expect(await host.read(SESSION)).toEqual(events);

  // 摘要来自 persistence.list（createdAt/lastSeq），state 从日志折叠。
  expect(await host.list()).toEqual([{
    sessionId: SESSION,
    createdAt: 1762596180000,
    lastSeq: events.at(-1)?.seq,
    state: 'stopped',
  }]);

  const inspected = await host.inspect(SESSION);
  expect(inspected?.header.sessionId).toBe(SESSION);
  expect(inspected?.header.createdAt).toBe(1762596180000);
  expect(inspected?.header.by).toBe('human:lxy');
  expect(inspected?.state).toBe('stopped');
  expect(inspected?.lastSeq).toBe(events.at(-1)?.seq);
  // updatedAt 是最后一条事件的 at（stop 的终态），不是 header.createdAt。
  expect(inspected?.updatedAt).toBe(NOW);
  expect(events.at(-1)?.at).toBe(NOW);
});

test('inspect counts the header birth roster as connected until a link event closes it', async () => {
  const { host } = await rig();
  await host.create({ ...header(SESSION), agents: ['agent-1'] }, 'agent');
  expect((await host.inspect(SESSION))?.agents).toEqual(['agent-1']);
  await host.unlink(SESSION, 'agent-1');
  expect((await host.inspect(SESSION))?.agents).toEqual([]);
});

test('list sorts newest first and breaks createdAt ties by session id', async () => {
  const { host } = await rig();
  await host.create(header(SESSION), 'human:lxy');
  await host.create(header('exs_a'), 'human:lxy');
  await host.create(header('exs_late', 1762596185000), 'human:lxy');

  const entries = await host.list();
  expect(entries.map((entry) => entry.sessionId)).toEqual(['exs_late', 'exs_a', SESSION]);
  expect(entries.every((entry) => entry.state === 'running')).toBe(true);
});

test('read and inspect answer for a session that does not exist', async () => {
  const { host } = await rig();
  expect(await host.list()).toEqual([]);
  expect(await host.inspect('exs_missing')).toBeUndefined();
  // read 不吞 not-found：调用方要能区分「没有这条」与「读不出来」。
  await expect(host.read('exs_missing')).rejects.toMatchObject({ code: 'not-found' });
});

const BAR: InboundBar = {
  venue: 'binance',
  instrument: 'BTC/USDT',
  timeframe: '1m',
  time: 1762596180000,
  open: 100,
  high: 101,
  low: 99,
  close: 100.5,
  volume: 1,
};

test('wake and onBar land on the loop of a created session', async () => {
  const { host } = await rig();
  await host.create(header(), 'human:lxy');

  // size 是「有活着的循环」的会话数：create 之后就是 1，不是「打开过多少条」。
  expect(host.size).toBe(1);
  expect(host.wake(SESSION)).toBe(true);
  expect(host.onBar(SESSION, BAR)).toBe(true);
});

test('wake and onBar answer false for an unknown session', async () => {
  const { host } = await rig();

  expect(host.size).toBe(0);
  expect(host.wake('exs_missing')).toBe(false);
  expect(host.onBar('exs_missing', BAR)).toBe(false);
});

test('wake and onBar answer false after the session is stopped', async () => {
  const { host, persistence } = await rig();
  await host.create(header(), 'human:lxy');
  await logOf(persistence, SESSION, 3);

  expect(await host.stop(SESSION)).toBe(true);
  // 终态之后 runtime 里没有 entry：唤醒不能落到一条已经停掉的会话上。
  expect(host.size).toBe(0);
  expect(host.wake(SESSION)).toBe(false);
  expect(host.onBar(SESSION, BAR)).toBe(false);
});

test('hands the session header and its append to buildExecutors', async () => {
  let captured: {
    readonly header: ExecutorSessionHeader;
    readonly append: (event: PendingExecutorEvent) => Promise<void>;
  } | undefined;
  const { host, persistence } = await rig({
    build: (headerValue, append) => {
      captured = { header: headerValue, append };
      const fake = fakeExecutor();
      return [fake.executor];
    },
  });

  await host.create(header(), 'human:lxy');
  const events = await logOf(persistence, SESSION, 3);
  expect(captured?.header.sessionId).toBe(SESSION);
  expect(captured?.header.accounts[0]?.executorId).toBe(EXEC);

  // 交出去的是这条会话的写入口：seq/at 由 service 盖，事件立刻过事件 guard。
  await captured!.append({ v: 2, type: 'log/repaired', data: { truncatedToSeq: 1 } });
  const grown = await persistence.read(SESSION);
  expect(grown.at(-1)).toMatchObject({ type: 'log/repaired', seq: events.length + 1, at: NOW });
  expectGuardValid(grown);
  expect(host.composeOf(SESSION)).toBeDefined();
});

test('awaits an async buildExecutors before arming the loop', async () => {
  let arrived: (() => void) | undefined;
  const building = new Promise<void>((resolve) => { arrived = resolve; });
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const built: string[] = [];
  const { host, persistence } = await rig({
    build: async () => {
      arrived!();
      await gate;
      built.push(EXEC);
      const fake = fakeExecutor();
      return [fake.executor];
    },
  });

  const creating = host.create(header(), 'human:lxy');
  await building;
  // 装配还没结算：create 必须还挂着，compose 与循环都不能先出现。
  expect(host.composeOf(SESSION)).toBeUndefined();
  expect(host.size).toBe(0);
  expect(built).toEqual([]);

  release!();
  const handle = await creating;
  expect(handle.state).toBe('running');
  expect(built).toEqual([EXEC]);
  expect(host.composeOf(SESSION)).toBeDefined();
  const events = await logOf(persistence, SESSION, 3);
  expectGuardValid(events);
  expect(events.map((event) => event.type)).toEqual([
    'session/created', 'session/started', 'scheduler/armed',
  ]);
});

test('a failing build rejects create without caching a compose or holding the lock', async () => {
  let attempts = 0;
  const { host } = await rig({
    build: () => {
      attempts += 1;
      if (attempts === 1) throw new Error('account unavailable');
      const fake = fakeExecutor();
      return [fake.executor];
    },
  });

  await expect(host.create(header(), 'human:lxy')).rejects.toThrow('account unavailable');
  // created/started 已经落盘；宿主这一侧不留 compose、不留活性，也不留锁。
  expect(host.composeOf(SESSION)).toBeUndefined();
  expect(host.activeIds()).toEqual([]);
  expect(host.size).toBe(0);

  // 锁已释放：下一次 open 能接管这条 running 日志并重新装配。
  const reopened = await host.open(SESSION);
  expect(reopened?.state).toBe('running');
  expect(attempts).toBe(2);
  expect(host.composeOf(SESSION)).toBeDefined();
  expect(host.size).toBe(1);
});

test('drains open orders and reconciles before the terminal event', async () => {
  const drained: string[] = [];
  const reconciled: string[] = [];
  const { host, persistence } = await rig({
    build: () => [fakeExecutor({ drain: async () => { drained.push('orders'); } }).executor],
    finalReconcile: async (handle) => { reconciled.push(handle.id); },
  });
  await host.create(header(), 'human:lxy');

  expect(await host.stop(SESSION)).toBe(true);
  expect(drained).toEqual(['orders']);
  expect(reconciled).toEqual([SESSION]);
  const events = await persistence.read(SESSION);
  expect(events.at(-1)?.type).toBe('session/stopped');
  expect(events.at(-2)?.type).toBe('checkpoint/created');
  expect(events.filter((event) => event.type === 'session/stopped')).toHaveLength(1);
});

test('writes session/failed when a running recovery cannot reconcile', async () => {
  const first = await rig();
  await first.host.create(header('exs_recover_fail'), 'human:lxy');
  await first.host.close('exs_recover_fail');

  const second = await rig({
    persistence: first.persistence,
    beforeArm: async () => { throw new Error('venue down'); },
  });
  await expect(second.host.open('exs_recover_fail')).rejects.toThrow('recovery-failed');
  const events = await first.persistence.read('exs_recover_fail');
  expect(events.at(-1)).toMatchObject({ type: 'session/failed', data: { code: 'recovery-failed' } });
});

test('reconcile runs beforeArm on demand only for an attached session', async () => {
  let calls = 0;
  const { host } = await rig({
    beforeArm: async (handle) => {
      expect(handle.id).toBe(SESSION);
      calls += 1;
    },
  });
  await host.create(header(), 'human:lxy');
  const before = calls;
  expect(await host.reconcile(SESSION)).toBe(true);
  expect(calls).toBe(before + 1);
  expect(host.activeIds()).toContain(SESSION);
  expect(await host.reconcile('exs_missing')).toBe(false);
  await host.stop(SESSION);
  expect(await host.reconcile(SESSION)).toBe(false);
  expect(calls).toBe(before + 1);
});

test('resume attaches a running session in the background exactly once', async () => {
  const first = await rig();
  await first.host.create(header(), 'human:lxy');
  await first.host.close(SESSION);

  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let builds = 0;
  const second = await rig({
    persistence: first.persistence,
    build: async () => {
      builds += 1;
      await gate;
      const fake = fakeExecutor();
      return [fake.executor];
    },
  });

  // resume 不返回 attach 的结果：调用方拿到的是「已排队」，不是「恢复完成」。
  second.host.resume(SESSION);
  second.host.resume(SESSION);
  for (let attempt = 0; attempt < 200 && builds === 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  expect(builds).toBe(1);
  expect(second.host.activeIds()).toEqual([]);

  release();
  for (let attempt = 0; attempt < 200 && !second.host.activeIds().includes(SESSION); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  expect(second.host.activeIds()).toContain(SESSION);
  expect(builds).toBe(1);
});

test('restores only running sessions and skips stopped ones', async () => {
  const first = await rig();
  await first.host.create(header('exs_running'), 'human:lxy');
  await first.host.create(header('exs_stopped'), 'human:lxy');
  await first.host.stop('exs_stopped');
  await first.host.close('exs_running');

  const second = await rig({ persistence: first.persistence });
  const report = await second.host.restoreRunning();
  expect(report).toEqual(expect.arrayContaining([
    { sessionId: 'exs_running', state: 'recovered' },
    { sessionId: 'exs_stopped', state: 'skipped' },
  ]));
  expect(second.host.activeIds()).toContain('exs_running');
  expect(second.host.activeIds()).not.toContain('exs_stopped');
});

test('recovers pending injections and open orders after attaching a running session', async () => {
  const first = await rig();
  await first.host.create(header('exs_recover'), 'human:lxy');
  await first.host.close('exs_recover');

  const writer = await first.persistence.open('exs_recover');
  const events = await first.persistence.read('exs_recover');
  const base = events.at(-1)?.seq ?? 0;
  await writer.append([
    {
      v: 2, seq: base + 1, at: NOW, type: 'order/ack',
      data: { clientOrderId: 'c1', executorId: EXEC, accountId: ACCOUNT.accountId, status: 'ack' },
    },
    {
      v: 2, seq: base + 2, at: NOW, type: 'inject/prepared',
      data: {
        injectionId: 'inj_1', subscriptionId: 'sub_1', agentSessionId: 'agent-1',
        source: { kind: 'bars', key: 'btc' }, messageId: 'msg_inj_1',
        digest: 'sha256:x', text: 'x',
      },
    },
  ]);
  await writer.close();

  const recoveredOrders: string[][] = [];
  let recoveredInjections = 0;
  const second = await rig({
    persistence: first.persistence,
    build: () => [fakeExecutor({
      recover: async ({ orders }) => { recoveredOrders.push(orders.map((order) => order.clientOrderId)); },
    }).executor],
    injections: () => ({
      recover: async () => { recoveredInjections += 1; return 1; },
    }),
  });
  await second.host.open('exs_recover');

  expect(recoveredInjections).toBe(1);
  expect(recoveredOrders).toEqual([['c1']]);
});

test('tick syncs paper open orders through the executor', async () => {
  const synced: string[][] = [];
  let appendEvent: ((event: PendingExecutorEvent) => Promise<void>) | undefined;
  const { host, persistence } = await rig({
    build: (_header, append) => {
      appendEvent = append;
      return [fakeExecutor({
        syncOrders: async ({ orders }) => { synced.push(orders.map((order) => order.clientOrderId)); },
      }).executor];
    },
  });
  await host.create(header('exs_paper_sync'), 'human:lxy');
  await logOf(persistence, 'exs_paper_sync', 3);

  // 模拟一条还挂着的单：tick 读日志时应当把它交给执行器的 syncOrders。
  await appendEvent?.({
    v: 2,
    type: 'order/ack',
    data: { clientOrderId: 'c1', executorId: EXEC, accountId: ACCOUNT.accountId, status: 'ack' },
  });
  expect(host.onBar('exs_paper_sync', BAR)).toBe(true);
  for (let attempt = 0; attempt < 200 && synced.length === 0; attempt += 1) await flush();
  expect(synced).toEqual([['c1']]);
});

test('tick 在没有 open order 时也推进 paper 账户', async () => {
  const synced: { orders: string[]; known: string[] }[] = [];
  const { host, persistence } = await rig({
    build: () => [fakeExecutor({
      syncOrders: async ({ orders, knownOrderIds }) => {
        synced.push({ orders: orders.map((order) => order.clientOrderId), known: [...(knownOrderIds ?? [])] });
      },
    }).executor],
  });
  await host.create(header('exs_liquidate_empty'), 'human:lxy');
  await logOf(persistence, 'exs_liquidate_empty', 3);

  expect(host.onBar('exs_liquidate_empty', BAR)).toBe(true);
  for (let attempt = 0; attempt < 200 && synced.length === 0; attempt += 1) await flush();
  expect(synced[0]).toEqual({ orders: [], known: [] });
});

test('tick 把已成交的强平单 id 传给 syncOrders 以去重', async () => {
  const known: string[][] = [];
  let appendEvent: ((event: PendingExecutorEvent) => Promise<void>) | undefined;
  const { host, persistence } = await rig({
    build: (_header, append) => {
      appendEvent = append;
      return [fakeExecutor({
        syncOrders: async ({ knownOrderIds }) => { known.push([...(knownOrderIds ?? [])]); },
      }).executor];
    },
  });
  await host.create(header('exs_liq_known'), 'human:lxy');
  await logOf(persistence, 'exs_liq_known', 3);

  await appendEvent?.({
    v: 2,
    type: 'order/filled',
    data: {
      clientOrderId: 'liq-1', status: 'filled', kind: 'liquidation',
      executorId: EXEC, accountId: ACCOUNT.accountId,
    },
  });
  expect(host.onBar('exs_liq_known', BAR)).toBe(true);
  for (let attempt = 0; attempt < 200 && known.length === 0; attempt += 1) await flush();
  expect(known[0]).toContain('liq-1');
});

test('reopens the agent subscriptions recorded in the log when a running session is restored', async () => {
  const first = await rig();
  await first.host.create(header('exs_subs'), 'human:lxy');
  await first.host.close('exs_subs');

  const writer = await first.persistence.open('exs_subs');
  const events = await first.persistence.read('exs_subs');
  const base = events.at(-1)?.seq ?? 0;
  const call = (id: string, name: string, args: Record<string, unknown>) => ({
    v: 2 as const, seq: 0, at: NOW, type: 'action/call' as const,
    data: { actionId: id, name, actor: 'agent' as const, agentSessionId: 'agent-1', args },
  });
  const calls = [
    call('a1', 'subscribe', { kind: 'bars', key: { symbol: 'BTCUSDT' } }),
    call('a2', 'subscribe', { kind: 'ticker', key: { symbol: 'BTCUSDT' } }),
    call('a3', 'unsubscribe', { subscriptionId: 'sub_8' }),
  ];
  const rows = [
    calls[0]!,
    { v: 2 as const, seq: 0, at: NOW, type: 'action/result' as const, data: { actionId: 'a1', status: 'accepted', data: { subscriptionId: 'sub_7' } } },
    calls[1]!,
    { v: 2 as const, seq: 0, at: NOW, type: 'action/result' as const, data: { actionId: 'a2', status: 'accepted', data: { subscriptionId: 'sub_8' } } },
    calls[2]!,
  ].map((row, index) => ({ ...row, seq: base + index + 1 }));
  await writer.append(rows);
  await writer.close();

  const opened: Array<{ agentSessionId: string; kind: string; key: unknown; subscriptionId?: string }> = [];
  const second = await rig({
    persistence: first.persistence,
    subscriptions: () => ({
      async open(input) {
        opened.push(input);
        return { subscriptionId: input.subscriptionId ?? 'sub_new' };
      },
      async close() { return false; },
    }),
  });
  await second.host.open('exs_subs');

  // 只重开还开着的订阅，并沿用日志里的 id；退订过的那条不回来。
  expect(opened).toEqual([
    { agentSessionId: 'agent-1', kind: 'bars', key: { symbol: 'BTCUSDT' }, subscriptionId: 'sub_7' },
  ]);
});

test('an agent-declared subscription turns a broker frame into an inject and a follow-up', async () => {
  const sessionId = 'exs_chain';
  let opened: MuxOpenRequest | undefined;
  const followups: Array<{ id: string; text: string }> = [];
  let hostForDelivery: ExecutorSessionHost | undefined;
  const port = createMuxSessionSubscriptions({
    broker: {
      async subscribe(request) {
        opened = request;
        return { stop: () => undefined };
      },
    },
    workspaceOf: () => 'ws',
    deliver: createInjectionDelivery({
      append: (_delivery, event) => hostForDelivery!.composeOf(sessionId)!.append(event),
      agents: () => ({
        get: (id: string) => id !== 'agent-1' ? undefined : {
          followup: (input: { id: string; content: Array<{ text: string }> }) => {
            followups.push({ id: input.id, text: input.content[0]!.text });
          },
        },
      }),
    }),
  });
  const rigged = await rig({ subscriptions: () => port });
  hostForDelivery = rigged.host;
  await rigged.host.create({ ...header(sessionId), agents: ['agent-1'] }, 'human:lxy');
  const compose = rigged.host.composeOf(sessionId)!;

  const call = {
    actionId: 'sub_1', name: 'subscribe', actor: 'agent' as const, agentSessionId: 'agent-1',
    admission: 'next-step' as const, target: { kind: 'compose' as const },
    args: { kind: 'bars', key: { venue: 'binance', family: 'spot', symbol: 'BTCUSDT', timeframe: '1m' } },
  };
  await compose.submit(call);
  compose.claim('next-step');
  const result = await compose.runOwn(call);
  expect(result.status).toBe('accepted');
  const subscriptionId = (result.data as { subscriptionId: string }).subscriptionId;
  expect(opened).toMatchObject({ kind: 'bars', sessionId: 'agent-1' });

  opened!.sink.push({ symbol: 'BTCUSDT', close: 68_412.5 }, { asOf: NOW });
  // prepared → followup → sent → delivered 是四段异步；等最后一段落盘再断言。
  let events = await rigged.persistence.read(sessionId);
  for (let index = 0; index < 20 && !events.some((event) => event.type === 'inject/delivered'); index += 1) {
    await flush();
    events = await rigged.persistence.read(sessionId);
  }

  expect(followups).toHaveLength(1);
  expect(followups[0]!.text).toContain('bars');
  expect(events.filter((event) => event.type.startsWith('inject/')).map((event) => event.type))
    .toEqual(['inject/prepared', 'inject/sent', 'inject/delivered']);
  expect(events.find((event) => event.type === 'inject/prepared')?.data).toMatchObject({
    subscriptionId, agentSessionId: 'agent-1', source: { kind: 'bars' },
  });
});

test('exposes trigger actions and persists define/arm through the session log', async () => {
  const { host, persistence } = await rig();
  await host.create(header('exs_trig'), 'human:lxy');
  const compose = host.composeOf('exs_trig')!;
  expect(compose.ownActions().map((action) => action.name))
    .toEqual(['trigger.define', 'trigger.arm', 'trigger.disarm', 'script.write', 'script.list', 'script.get', 'script.remove']);

  const target = { kind: 'compose' as const };
  const define = {
    actionId: 't1', name: 'trigger.define', actor: 'human' as const, admission: 'next-step' as const,
    target, args: { kind: 'market.watch', params: { instrument: 'BTCUSDT' } },
  };
  await compose.submit(define);
  compose.claim('next-step');
  const defined = await compose.runOwn(define);
  expect(defined).toMatchObject({ status: 'accepted' });
  const triggerId = (defined.data as { triggerId: string }).triggerId;

  const arm = { ...define, actionId: 't2', name: 'trigger.arm', args: { triggerId } };
  await compose.submit(arm);
  compose.claim('next-step');
  await expect(compose.runOwn(arm)).resolves.toEqual({ status: 'accepted', data: { triggerId } });

  const events = await persistence.read('exs_trig');
  expect(events.filter((event) => event.type.startsWith('trigger/')).map((event) => event.type))
    .toEqual(['trigger/defined', 'trigger/armed']);
});

async function defineTrigger(host: ExecutorSessionHost, sessionId: string, params: Record<string, unknown> = {}): Promise<string> {
  const compose = host.composeOf(sessionId)!;
  const define = {
    actionId: 'td1', name: 'trigger.define', actor: 'human' as const, admission: 'next-step' as const,
    target: { kind: 'compose' as const }, args: { kind: 'market.watch', params },
  };
  await compose.submit(define);
  compose.claim('next-step');
  const result = await compose.runOwn(define);
  return (result.data as { triggerId: string }).triggerId;
}

async function armTrigger(host: ExecutorSessionHost, sessionId: string, triggerId: string): Promise<void> {
  const compose = host.composeOf(sessionId)!;
  const arm = {
    actionId: 'ta1', name: 'trigger.arm', actor: 'human' as const, admission: 'next-step' as const,
    target: { kind: 'compose' as const }, args: { triggerId },
  };
  await compose.submit(arm);
  compose.claim('next-step');
  await compose.runOwn(arm);
}

test('fires an armed trigger once, closes it, and ignores the same occurrence', async () => {
  const { host, persistence } = await rig();
  await host.create(header('exs_fire'), 'human:lxy');
  const triggerId = await defineTrigger(host, 'exs_fire');
  await armTrigger(host, 'exs_fire', triggerId);

  await expect(host.fireTrigger('exs_fire', { triggerId, occurrenceKey: 'btc:60:long' }))
    .resolves.toMatchObject({ fired: true, outcome: 'held' });
  await expect(host.fireTrigger('exs_fire', { triggerId, occurrenceKey: 'btc:60:long' }))
    .resolves.toMatchObject({ fired: false, reason: 'duplicate-fire' });

  const events = await persistence.read('exs_fire');
  const fires = events.filter((event) => event.type === 'trigger/fired');
  expect(fires).toHaveLength(1);
  expect(events.map((event) => event.type)).toContain('trigger/closed');
  expect(events.find((event) => event.type === 'trigger/closed')?.data).toMatchObject({ triggerId, outcome: 'held' });
});

test('suppresses an unarmed trigger and rejects an unknown one', async () => {
  const { host, persistence } = await rig();
  await host.create(header('exs_fire2'), 'human:lxy');
  const triggerId = await defineTrigger(host, 'exs_fire2');

  await expect(host.fireTrigger('exs_fire2', { triggerId, occurrenceKey: 'o1' }))
    .resolves.toMatchObject({ fired: false, reason: 'disarmed' });
  await expect(host.fireTrigger('exs_fire2', { triggerId: 'trg_missing', occurrenceKey: 'o1' }))
    .resolves.toMatchObject({ fired: false, reason: 'unknown-trigger' });

  const types = (await persistence.read('exs_fire2')).map((event) => event.type);
  expect(types).toContain('trigger/suppressed');
  expect(types).toContain('trigger/rejected');
});

test('lets the host deliver a fired trigger and records the outcome', async () => {
  const { host } = await rig({
    onTriggerFired: async (): Promise<'injected'> => 'injected',
  });
  await host.create(header('exs_fire3'), 'human:lxy');
  const triggerId = await defineTrigger(host, 'exs_fire3');
  await armTrigger(host, 'exs_fire3', triggerId);
  await expect(host.fireTrigger('exs_fire3', { triggerId, occurrenceKey: 'o1' }))
    .resolves.toMatchObject({ fired: true, outcome: 'injected' });
});

test('records an agent turn only for an open agent', async () => {
  const { host, persistence } = await rig();
  await host.create(header('exs_agent_turn'), 'human:lxy');
  await expect(host.recordAgentTurn('exs_agent_turn', {
    agentSessionId: 'agent-1', seqFrom: 1, seqTo: 9, decision: 'act', toolCalls: ['a1'],
  })).resolves.toBe(false);
  await host.link('exs_agent_turn', 'agent-1');
  await expect(host.recordAgentTurn('exs_agent_turn', {
    agentSessionId: 'agent-1', seqFrom: 1, seqTo: 9, decision: 'act', toolCalls: ['a1'],
  })).resolves.toBe(true);
  expect((await persistence.read('exs_agent_turn')).at(-1)).toMatchObject({
    type: 'agent/turn',
    data: { agentSessionId: 'agent-1', decision: 'act', seqFrom: 1, seqTo: 9 },
  });
});

test('increments policy versions and rejects a stale strategy revision', async () => {
  const { host, persistence } = await rig();
  await host.create(header('exs_policy'), 'human:lxy');
  await expect(host.setPolicy('exs_policy', 'risk', { mode: 'human-approval' }, 'human')).resolves.toBe(1);
  await expect(host.setPolicy('exs_policy', 'risk', { mode: 'full-access' }, 'human')).resolves.toBe(2);
  await expect(host.reviseStrategy('exs_policy', 2, 'sha256:x')).resolves.toBe(true);
  await expect(host.reviseStrategy('exs_policy', 2, 'sha256:y')).resolves.toBe(false);
  const events = await persistence.read('exs_policy');
  expect(events.filter((event) => event.type === 'policy/set').map((event) => (event.data as { version: number }).version))
    .toEqual([1, 2]);
  expect(events.at(-1)).toMatchObject({ type: 'strategy/revision', data: { revision: 2, digest: 'sha256:x' } });
});

test('clears only an outstanding raised error', async () => {
  const { host, persistence } = await rig();
  await host.create(header('exs_error'), 'human:lxy');
  await expect(host.clearError('exs_error', {
    code: 'venue-error', scope: 'executor', retryable: false, message: 'boom',
  })).resolves.toBe(false);
  const compose = host.composeOf('exs_error')!;
  await compose.append({
    v: 2, type: 'error/raised',
    data: { code: 'venue-error', scope: 'executor', retryable: false, message: 'boom' },
  });
  await expect(host.clearError('exs_error', {
    code: 'venue-error', scope: 'executor', retryable: false, message: 'boom',
  })).resolves.toBe(true);
  await expect(host.clearError('exs_error', {
    code: 'venue-error', scope: 'executor', retryable: false, message: 'boom',
  })).resolves.toBe(false);
  expect((await persistence.read('exs_error')).at(-1)?.type).toBe('error/cleared');
});
;

test('rebases a trigger so the same occurrence gets a new fireId', async () => {
  const { host, persistence } = await rig();
  await host.create(header('exs_rebase'), 'human:lxy');
  const triggerId = await defineTrigger(host, 'exs_rebase');
  await armTrigger(host, 'exs_rebase', triggerId);

  const first = await host.fireTrigger('exs_rebase', { triggerId, occurrenceKey: 'o1' });
  await expect(host.rebaseTrigger('exs_rebase', triggerId, 'script-changed')).resolves.toBe(true);
  const second = await host.fireTrigger('exs_rebase', { triggerId, occurrenceKey: 'o1' });

  expect(first.fired).toBe(true);
  expect(second.fired).toBe(true);
  expect(first.fireId).not.toBe(second.fireId);
  const types = (await persistence.read('exs_rebase')).map((event) => event.type);
  expect(types).toContain('trigger/rebased');
  expect(types.filter((type) => type === 'trigger/fired')).toHaveLength(2);
});

test('takes the webhook occurrence key from the dedupe header and rejects a missing one', async () => {
  const { host, persistence } = await rig();
  await host.create(header('exs_webhook'), 'human:lxy');
  const triggerId = await defineTrigger(host, 'exs_webhook', { dedupeHeader: 'x-event-id' });
  await armTrigger(host, 'exs_webhook', triggerId);

  await expect(host.fireWebhook('exs_webhook', triggerId, {
    headers: { 'x-event-id': 'evt-1' }, body: {},
  })).resolves.toMatchObject({ fired: true, outcome: 'held' });
  await expect(host.fireWebhook('exs_webhook', triggerId, {
    headers: { 'x-event-id': 'evt-1' }, body: {},
  })).resolves.toMatchObject({ fired: false, reason: 'duplicate-fire' });
  await expect(host.fireWebhook('exs_webhook', triggerId, { headers: {}, body: {} }))
    .resolves.toMatchObject({ fired: false, reason: 'missing-occurrence-key' });

  const types = (await persistence.read('exs_webhook')).map((event) => event.type);
  expect(types.filter((type) => type === 'trigger/fired')).toHaveLength(1);
  expect(types).toContain('trigger/rejected');
});

test('pumps a paper order with no market series (empty instruments)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'executor-paper-empty-'));
  roots.push(root);
  const persistence = createJsonlExecutorSessionPersistence({ root });
  const queue: Array<{ run: () => void; at: number }> = [];
  let current = NOW;
  const timers = {
    setTimer(run: () => void, delay: number) { queue.push({ run, at: current + delay }); return queue.length; },
    clearTimer() {},
  };
  const host = createExecutorSessionHost({
    persistence,
    scheduleOf: () => EVERY_MINUTE,
    now: () => current,
    timers,
    buildExecutors: (_header, append) => [createExecutorWorker({
      executorId: EXEC,
      pluginId: 'binance',
      kind: 'spot',
      account: ACCOUNT,
      actions: () => [{ name: 'order.place', owner: 'executor', inputSchema: {}, riskClass: 'write' }],
      append,
      now: () => NOW,
      execute: async (call) => ({ requestId: call.actionId, actionId: call.actionId, status: 'accepted' }),
    })],
  });
  hosts.push(host);
  const sid = 'exs_paper_empty';
  const empty = parseExecutorSessionHeader({
    ...header(sid),
    accounts: [{
      executorId: EXEC, pluginId: 'binance', kind: 'spot', mode: 'paper',
      venue: 'binance', accountId: ACCOUNT.accountId, accountRef: ACCOUNT.accountRef,
      instruments: [],
    }],
  });
  await host.create(empty, 'human:lxy');
  const compose = host.composeOf(sid)!;
  await compose.submit({
    actionId: 'o1', name: 'order.place', actor: 'automation', admission: 'next-step',
    target: { kind: 'executor', executorId: EXEC, accountId: ACCOUNT.accountId }, args: {},
  });
  expect(compose.inbox()).toHaveLength(1);

  const next = queue.shift()!;
  current = Math.max(current, next.at);
  next.run();
  for (let i = 0; i < 50; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    const events = await persistence.read(sid);
    if (events.some((event) => event.type === 'action/result')) break;
  }
  const events = await persistence.read(sid);
  expect(events.map((event) => event.type)).toContain('cycle/start');
  expect(events.find((event) => event.type === 'action/result')?.data).toMatchObject({ actionId: 'o1', status: 'accepted' });
});

test('审批裁决之后通知一次：approval/decided 写成功才回调', async () => {
  const seen: Array<{ approvalId: string; outcome: string; by?: string }> = [];
  let write: ((event: PendingExecutorEvent) => Promise<void>) | undefined;
  const { host } = await rig({
    build: (header, append) => {
      write = append;
      return [fakeExecutor().executor];
    },
    onApprovalDecided: (_handle, decision) => { seen.push(decision); },
  });
  const created = await host.create(header(), 'human');
  await host.open(created.id);
  expect(write).toBeDefined();
  await write!({
    v: 2, type: 'approval/decided',
    data: { approvalId: 'a1', outcome: 'rejected', by: 'human', policyVersion: 1 },
  });
  expect(seen).toEqual([{ approvalId: 'a1', outcome: 'rejected', by: 'human' }]);
});

let ownSeq = 0;

/** 跑一次 compose 自有动作；返回 runOwn 的结果（rejected 也照回，不抛）。 */
async function own(
  host: ExecutorSessionHost,
  sessionId: string,
  name: string,
  args: Record<string, unknown>,
): Promise<{ status: 'accepted' | 'rejected'; data?: unknown }> {
  ownSeq += 1;
  const call = {
    actionId: `own_${String(ownSeq)}`, name, actor: 'human' as const, admission: 'next-step' as const,
    target: { kind: 'compose' as const }, args,
  };
  const compose = host.composeOf(sessionId)!;
  await compose.submit(call);
  compose.claim('next-step');
  return compose.runOwn(call);
}

test('script actions persist through the session log and bump revisions', async () => {
  const { host, persistence } = await rig();
  await host.create(header('exs_script'), 'human:lxy');

  const first = await own(host, 'exs_script', 'script.write', {
    scriptId: 'btc-breakout', title: '突破', source: 'plot(close, title="signal")', timeframe: '1h', plot: 'signal',
  });
  expect(first).toMatchObject({ status: 'accepted', data: { scriptId: 'btc-breakout', revision: 1, timeframe: '1h', plot: 'signal' } });

  const second = await own(host, 'exs_script', 'script.write', {
    scriptId: 'btc-breakout', source: 'plot(open, title="signal")',
  });
  expect(second).toMatchObject({ status: 'accepted', data: { revision: 2, timeframe: '1h', plot: 'signal' } });

  const list = await own(host, 'exs_script', 'script.list', {});
  expect(list.status).toBe('accepted');
  expect((list.data as { scripts: { scriptId: string; revision: number; chars: number }[] }).scripts)
    .toMatchObject([{ scriptId: 'btc-breakout', revision: 2 }]);

  const got = await own(host, 'exs_script', 'script.get', { scriptId: 'btc-breakout' });
  expect(got).toMatchObject({ status: 'accepted', data: { source: 'plot(open, title="signal")', revision: 2 } });

  const events = await persistence.read('exs_script');
  expect(events.filter((event) => event.type.startsWith('script/')).map((event) => event.type))
    .toEqual(['script/written', 'script/written']);
  expectGuardValid(events);

  const removed = await own(host, 'exs_script', 'script.remove', { scriptId: 'btc-breakout' });
  expect(removed).toEqual({ status: 'accepted', data: { removed: true } });
  const missing = await own(host, 'exs_script', 'script.get', { scriptId: 'btc-breakout' });
  expect(missing).toMatchObject({ status: 'rejected', data: { code: 'script-missing' } });
});

test('market.pine binds a session script, pins timeframe/plot, and refuses removal while armed', async () => {
  const { host, persistence } = await rig();
  await host.create(header('exs_pine'), 'human:lxy');
  await own(host, 'exs_pine', 'script.write', {
    scriptId: 'btc-breakout', title: '突破', source: 'plot(close, title="signal")', timeframe: '1h', plot: 'signal',
  });

  const defined = await own(host, 'exs_pine', 'trigger.define', {
    kind: 'market.pine',
    params: { scriptId: 'btc-breakout', venue: 'binance', ticker: 'BTC/USDT', market: 'linear-usdt' },
  });
  expect(defined).toMatchObject({ status: 'accepted' });
  const triggerId = (defined.data as { triggerId: string }).triggerId;
  const events = await persistence.read('exs_pine');
  const definition = events.find((event) => event.type === 'trigger/defined')?.data as {
    definition?: { params?: Record<string, unknown> };
  };
  expect(definition.definition?.params).toMatchObject({
    scriptId: 'btc-breakout', title: '突破', venue: 'binance', ticker: 'BTC/USDT',
    market: 'linear-usdt', timeframe: '1h', plot: 'signal',
  });

  const armed = await own(host, 'exs_pine', 'trigger.arm', { triggerId });
  expect(armed).toEqual({ status: 'accepted', data: { triggerId } });

  const refused = await own(host, 'exs_pine', 'script.remove', { scriptId: 'btc-breakout' });
  expect(refused).toMatchObject({ status: 'rejected', data: { code: 'script-in-use' } });

  await own(host, 'exs_pine', 'trigger.disarm', { triggerId });
  const removed = await own(host, 'exs_pine', 'script.remove', { scriptId: 'btc-breakout' });
  expect(removed).toEqual({ status: 'accepted', data: { removed: true } });

  const armMissing = await own(host, 'exs_pine', 'trigger.arm', { triggerId });
  expect(armMissing).toMatchObject({ status: 'rejected', data: { code: 'script-missing' } });
});

test('market.pine rejects a missing script and an unsupported timeframe', async () => {
  const { host } = await rig();
  await host.create(header('exs_pine_bad'), 'human:lxy');

  const missing = await own(host, 'exs_pine_bad', 'trigger.define', {
    kind: 'market.pine',
    params: { scriptId: 'nope', venue: 'binance', ticker: 'BTC/USDT' },
  });
  expect(missing).toMatchObject({ status: 'rejected', data: { code: 'script-missing' } });

  await own(host, 'exs_pine_bad', 'script.write', {
    scriptId: 'btc', source: 'plot(close)', timeframe: '1h', plot: 'signal',
  });
  const badTimeframe = await own(host, 'exs_pine_bad', 'trigger.define', {
    kind: 'market.pine',
    params: { scriptId: 'btc', venue: 'binance', ticker: 'BTC/USDT', timeframe: '1q' },
  });
  expect(badTimeframe).toMatchObject({ status: 'rejected', data: { code: 'bad-timeframe' } });
});

test('create seeds the strategy signal script as a birth fact', async () => {
  const { host, persistence } = await rig();
  await host.create(header('exs_seed'), 'human:lxy', {
    scripts: [{
      scriptId: 'strategy-signal', title: '突破策略', body: 'plot(close, title="signal")',
      timeframe: '1m', plot: 'signal', strategyId: 'strat_1',
    }],
  });

  const events = await logOf(persistence, 'exs_seed', 4);
  expect(events.slice(0, 3).map((event) => event.type))
    .toEqual(['session/created', 'script/written', 'session/started']);
  expectGuardValid(events);

  const list = await own(host, 'exs_seed', 'script.list', {});
  expect((list.data as { scripts: { scriptId: string; origin: string; strategyId?: string }[] }).scripts)
    .toMatchObject([{ scriptId: 'strategy-signal', origin: 'strategy', strategyId: 'strat_1' }]);
});

test('接入时先让每个执行器公布一次账户快照', async () => {
  const primed: string[] = [];
  const { host } = await rig({
    build: () => [{
      ...fakeExecutor().executor,
      async prime() { primed.push('prime'); },
    }],
  });

  await host.create(header(), 'human:lxy');

  expect(primed).toEqual(['prime']);
});

test('orderForm 与 previewOrder 走会话里挂着的执行器', async () => {
  const form = {
    currency: 'USDT',
    entries: [{ type: 'market', fields: [] as const }],
    quantity: { unit: 'coin' as const, minQty: 0, step: 0 },
    price: {},
  };
  const { host } = await rig({
    build: () => [{
      ...fakeExecutor().executor,
      orderForm: async ({ ticker }: { readonly ticker: string }) => ticker === 'BTC/USDT' ? form : null,
      previewOrder: async () => ({ ok: true, qty: 1, price: 10, notional: 10 }),
    }],
  });
  await host.create(header(), 'human:lxy');
  await expect(host.orderForm(SESSION, { accountId: ACCOUNT.accountId, ticker: 'BTC/USDT' })).resolves.toEqual(form);
  await expect(host.orderForm(SESSION, { accountId: ACCOUNT.accountId, ticker: 'ETH/USDT' })).resolves.toBeNull();
  await expect(host.previewOrder(SESSION, {
    accountId: ACCOUNT.accountId, ticker: 'BTC/USDT', side: 'buy', type: 'market', qty: '1',
  })).resolves.toEqual({ ok: true, qty: 1, price: 10, notional: 10 });
  await expect(host.orderForm('exs_missing', { accountId: ACCOUNT.accountId, ticker: 'BTC/USDT' })).rejects.toThrow('not-found');
  await expect(host.orderForm(SESSION, { accountId: 'nope', ticker: 'BTC/USDT' })).rejects.toThrow('account-not-found');
  await host.close(SESSION);
  await expect(host.orderForm(SESSION, { accountId: ACCOUNT.accountId, ticker: 'BTC/USDT' })).rejects.toThrow('not-found');
});

test('没有挂着的执行器时不提供表单与预览', async () => {
  const { host } = await rig();
  await host.create(header(), 'human:lxy');
  await expect(host.orderForm(SESSION, { accountId: ACCOUNT.accountId, ticker: 'BTC/USDT' })).resolves.toBeNull();
  await expect(host.previewOrder(SESSION, {
    accountId: ACCOUNT.accountId, ticker: 'BTC/USDT', side: 'buy', type: 'limit', qty: '1', price: '10',
  })).resolves.toBeNull();
});
