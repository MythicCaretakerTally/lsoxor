import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { PendingExecutorEvent } from 'dsh-invest-executor';
import {
  assertExecutorEvent,
  parseExecutorSessionHeader,
  type ExecutorEvent,
  type ExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';
import type {
  ExecutorSessionPersistence,
  ExecutorSessionWriter,
} from 'dsh-invest-executor-session-persistence';
import {
  createJsonlExecutorSessionPersistence,
  type ExecutorSessionWarning,
} from 'dsh-invest-executor-session-persistence-jsonl';
import { createExecutorSessionService } from '../../../src/host/trading/executor-session-service.ts';

const NOW = 1762596181000;

function header(sessionId = 'exs_v2_1', createdAt = 1762596180000): ExecutorSessionHeader {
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
      executorId: 'paper:binance:spot',
      pluginId: 'binance',
      kind: 'spot',
      mode: 'paper',
      venue: 'binance',
      accountId: 'acc-1',
      accountRef: 'vault:binance-paper-01',
      instruments: [{ venue: 'binance', ticker: 'BTC/USDT' }],
    }],
    policies: {},
    generation: 1,
  });
}

function pending(type: ExecutorEvent['type'], data: unknown): PendingExecutorEvent {
  return { v: 2, type, data };
}

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function setup(wrap?: (persistence: ExecutorSessionPersistence) => ExecutorSessionPersistence): Promise<{
  persistence: ExecutorSessionPersistence;
  service: ReturnType<typeof createExecutorSessionService>;
  warnings: ExecutorSessionWarning[];
}> {
  const root = await mkdtemp(join(tmpdir(), 'executor-session-service-'));
  roots.push(root);
  const warnings: ExecutorSessionWarning[] = [];
  const base = createJsonlExecutorSessionPersistence({
    root,
    onWarning: (warning) => warnings.push(warning),
  });
  const persistence = wrap === undefined ? base : wrap(base);
  return { persistence, service: createExecutorSessionService({ persistence, now: () => NOW }), warnings };
}

/** 按住指定事件的 append，用来验证 stop 会等在途 link 结算再写终态。 */
function gateAppends(hold: (event: ExecutorEvent) => boolean): {
  readonly wrap: (base: ExecutorSessionPersistence) => ExecutorSessionPersistence;
  readonly entered: Promise<void>;
  readonly release: () => void;
} {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let enter: () => void = () => undefined;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const wrapWriter = (writer: ExecutorSessionWriter): ExecutorSessionWriter => ({
    ...writer,
    async append(events) {
      if (events.some(hold)) {
        enter();
        await gate;
      }
      return writer.append(events);
    },
  });
  return {
    wrap: (base) => ({
      ...base,
      async create(header) { return wrapWriter(await base.create(header)); },
      async open(sessionId) { return wrapWriter(await base.open(sessionId)); },
    }),
    entered,
    release: () => release(),
  };
}

/** `assertExecutorEvent` 是日志的准入门槛：seq 从 1 起连续，每条都要过 guard。 */
function expectValid(events: readonly ExecutorEvent[]): void {
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]!;
    expect(event.v).toBe(2);
    expect(event.seq).toBe(index + 1);
    assertExecutorEvent(event);
  }
}

test('append stamps v/seq/at and refuses a payload the guard rejects', async () => {
  const { persistence, service } = await setup();
  const handle = await service.create(header('exs_stamp'));
  expect(handle.lastSeq).toBe(0);

  await service.append(handle, pending('session/created', { by: 'host' }));
  expect(handle.lastSeq).toBe(1);
  expect(await persistence.read('exs_stamp')).toMatchObject([
    { v: 2, seq: 1, at: NOW, type: 'session/created', data: { by: 'host' } },
  ]);

  // link/agent-opened 的 agentSessionId 是必填 text：guard 拒绝时既不动 lastSeq 也不落盘。
  await expect(service.append(handle, pending('link/agent-opened', { agentSessionId: '' })))
    .rejects.toMatchObject({ code: 'invalid-event' });
  expect(handle.lastSeq).toBe(1);
  expect((await persistence.read('exs_stamp')).map((event) => event.type)).toEqual(['session/created']);
  await handle.close();
});

test('create, start, link, unlink, stop produce one guard-valid log with stopped last', async () => {
  const { persistence, service, warnings } = await setup();
  const handle = await service.create(header('exs_life'));
  await service.append(handle, pending('session/created', { by: 'host' }));
  await service.append(handle, pending('session/started', { by: 'host' }));
  expect(handle.state).toBe('running');

  expect(await service.link('exs_life', 'agent-1')).toBe(true);
  expect(await service.link('exs_life', 'agent-2')).toBe(true);
  expect(await service.listAgents('exs_life')).toEqual(['agent-1', 'agent-2']);
  // 已打开的 agent 不重复打开。
  expect(await service.link('exs_life', 'agent-1')).toBe(false);

  expect(await service.unlink('exs_life', 'agent-1')).toBe(true);
  expect(await service.listAgents('exs_life')).toEqual(['agent-2']);
  // 没打开的 agent 没有可关的。
  expect(await service.unlink('exs_life', 'agent-1')).toBe(false);

  expect(await service.stop('exs_life')).toBe(true);
  expect(handle.state).toBe('stopped');
  const events = await persistence.read('exs_life');
  expectValid(events);
  expect(events.map((event) => event.type)).toEqual([
    'session/created',
    'session/started',
    'link/agent-opened',
    'link/agent-opened',
    'link/agent-closed',
    'checkpoint/created',
    // stop 先把仍然开着的 agent-2 关掉，再写终态。
    'link/agent-closed',
    'session/stopped',
  ]);
  // link 的 opened/closed 都由 host 写；stop 的关闭理由是 stopped 而不是 user。
  expect(events[2]?.data).toEqual({ agentSessionId: 'agent-1', by: 'host' });
  expect(events[4]?.data).toEqual({ agentSessionId: 'agent-1', reason: 'user' });
  expect(events.slice(-2).map((event) => event.data)).toEqual([
    { agentSessionId: 'agent-2', reason: 'stopped' },
    { reason: 'user', by: 'host' },
  ]);
  expect(events.at(-1)?.type).toBe('session/stopped');

  // 终态之后：listAgents 空，link/unlink/第二次 stop 全 false。
  expect(await service.listAgents('exs_life')).toEqual([]);
  expect(await service.link('exs_life', 'agent-3')).toBe(false);
  expect(await service.unlink('exs_life', 'agent-2')).toBe(false);
  expect(await service.unlink('exs_life')).toBe(false);
  expect(await service.stop('exs_life')).toBe(false);
  expect((await persistence.read('exs_life')).map((event) => event.type)).toEqual(events.map((event) => event.type));

  const reopened = await service.open('exs_life');
  expect(reopened?.state).toBe('stopped');
  expect(await service.listAgents('exs_life')).toEqual([]);
  await reopened?.close();

  expect(warnings).toEqual([]);
});

test('unlink without an agent closes every open link as separate guard-valid events', async () => {
  const { persistence, service } = await setup();
  const handle = await service.create(header('exs_all'));
  await service.append(handle, pending('session/created', { by: 'host' }));
  await service.append(handle, pending('session/started', { by: 'host' }));
  await service.link('exs_all', 'agent-1');
  await service.link('exs_all', 'agent-2');

  expect(await service.unlink('exs_all')).toBe(true);
  expect(await service.listAgents('exs_all')).toEqual([]);
  expect(await service.unlink('exs_all')).toBe(false);

  const events = await persistence.read('exs_all');
  expectValid(events);
  expect(events.filter((event) => event.type === 'link/agent-closed').map((event) => event.data)).toEqual([
    { agentSessionId: 'agent-1', reason: 'user' },
    { agentSessionId: 'agent-2', reason: 'user' },
  ]);
  // 全部关掉之后仍可重新打开，fold 不把 closed 当成永久黑名单。
  expect(await service.link('exs_all', 'agent-1')).toBe(true);
  expect(await service.listAgents('exs_all')).toEqual(['agent-1']);
  await handle.close();
});

test('link works on a created session whose log is not materialized yet', async () => {
  const { persistence, service } = await setup();
  const handle = await service.create(header('exs_fresh'));
  expect(await service.link('exs_fresh', 'agent-1')).toBe(true);
  expect(await service.listAgents('exs_fresh')).toEqual(['agent-1']);
  const events = await persistence.read('exs_fresh');
  expectValid(events);
  expect(events.map((event) => event.type)).toEqual(['link/agent-opened']);
  await handle.close();
});

test('unknown sessions are undefined/false/empty rather than an error', async () => {
  const { service } = await setup();
  expect(await service.open('missing')).toBeUndefined();
  expect(await service.listAgents('missing')).toEqual([]);
  expect(await service.link('missing', 'agent-1')).toBe(false);
  expect(await service.unlink('missing')).toBe(false);
  expect(await service.stop('missing')).toBe(false);
});

test('stop waits for an in-flight link before writing the terminal event', async () => {
  const gate = gateAppends((event) => event.type === 'link/agent-opened');
  const { persistence, service } = await setup(gate.wrap);
  const handle = await service.create(header('exs_race'));
  await service.append(handle, pending('session/created', { by: 'host' }));
  await service.append(handle, pending('session/started', { by: 'host' }));

  const linking = service.link('exs_race', 'agent-1');
  await gate.entered; // link 已停在 append 上
  const stopping = service.stop('exs_race');
  gate.release();
  expect(await linking).toBe(true);
  expect(await stopping).toBe(true);

  const events = await persistence.read('exs_race');
  expectValid(events);
  expect(events.map((event) => event.type)).toEqual([
    'session/created',
    'session/started',
    'link/agent-opened',
    'checkpoint/created',
    // stop 等在途 link 结算后，同批关掉它再写终态。
    'link/agent-closed',
    'session/stopped',
  ]);
  expect(events.at(-2)?.data).toEqual({ agentSessionId: 'agent-1', reason: 'stopped' });
  expect(events.at(-1)?.type).toBe('session/stopped');
});

test('concurrent appends are serialized into one contiguous seq block', async () => {
  const { persistence, service } = await setup();
  const handle = await service.create(header('exs_parallel'));
  await service.append(handle, pending('session/created', { by: 'host' }));
  await service.append(handle, pending('session/started', { by: 'host' }));

  // 两个在途 append：seq 在串行链内盖，所以不撞号、也不抛 sequence。
  await Promise.all([
    service.append(handle, pending('title/title', { title: 'first' })),
    service.append(handle, pending('title/title', { title: 'second' })),
  ]);

  const events = await persistence.read('exs_parallel');
  expectValid(events);
  expect(events.map((event) => event.type)).toEqual([
    'session/created',
    'session/started',
    'title/title',
    'title/title',
  ]);
  expect(events.slice(2).map((event) => (event.data as { readonly title: string }).title))
    .toEqual(['first', 'second']);
  expect(handle.lastSeq).toBe(4);
  await handle.close();
});

test('an append already in flight when stop starts still lands before the terminal event', async () => {
  const gate = gateAppends((event) => event.type === 'title/title');
  const { persistence, service } = await setup(gate.wrap);
  const handle = await service.create(header('exs_append_race'));
  await service.append(handle, pending('session/created', { by: 'host' }));
  await service.append(handle, pending('session/started', { by: 'host' }));

  const writing = service.append(handle, pending('title/title', { title: 'before-stop' }));
  await gate.entered; // append 已停在自己的写入上
  const stopping = service.stop('exs_append_race');
  gate.release();
  await expect(writing).resolves.toBeUndefined();
  expect(await stopping).toBe(true);

  const events = await persistence.read('exs_append_race');
  expectValid(events);
  expect(events.map((event) => event.type)).toEqual([
    'session/created',
    'session/started',
    'title/title',
    'checkpoint/created',
    'session/stopped',
  ]);
});

test('stop takes a custom reason and later appends fail closed', async () => {
  const { persistence, service } = await setup();
  const handle = await service.create(header('exs_reason'));
  await service.append(handle, pending('session/created', { by: 'host' }));
  await service.append(handle, pending('session/started', { by: 'host' }));

  expect(await service.stop('exs_reason', 'backtest')).toBe(true);
  expect((await persistence.read('exs_reason')).at(-1)?.data).toEqual({ reason: 'backtest', by: 'host' });
  // stop 关了句柄：之后任何写入都是 closed，且不落第 4 条事件。
  await expect(service.append(handle, pending('title/title', { title: 'late' })))
    .rejects.toMatchObject({ code: 'closed' });
  expect((await persistence.read('exs_reason')).map((event) => event.type))
    .toEqual(['session/created', 'session/started', 'checkpoint/created', 'session/stopped']);
});

test('close releases the lock without a lifecycle event; dispose lets the session reopen', async () => {
  const { persistence, service } = await setup();
  await service.create(header('exs_dispose'));
  const handle = await service.open('exs_dispose');
  await service.append(handle!, pending('session/created', { by: 'host' }));

  await service.close('exs_dispose');
  // close 不写事件，且幂等。
  expect((await persistence.read('exs_dispose')).map((event) => event.type)).toEqual(['session/created']);
  await service.close('exs_dispose');
  expect((await persistence.read('exs_dispose')).map((event) => event.type)).toEqual(['session/created']);

  // 锁已释放：重新 open 拿得到句柄与状态。
  const reopened = await service.open('exs_dispose');
  expect(reopened?.state).toBe('created');
  expect(await service.listAgents('exs_dispose')).toEqual([]);

  // dispose 关掉缓存的句柄并清空内部表；之后同一实例仍能重新 open。
  await service.dispose();
  const afterDispose = await service.open('exs_dispose');
  expect(afterDispose?.state).toBe('created');
  expect(afterDispose?.lastSeq).toBe(1);
  await service.dispose();
});

test('stop on a session that never started is refused by the log state machine', async () => {
  const { persistence, service } = await setup();
  const handle = await service.create(header('exs_idle'));
  await service.append(handle, pending('session/created', { by: 'host' }));

  // created -> stopped 不在状态转换表里：service 不合成非法终态，错误原样冒泡。
  await expect(service.stop('exs_idle')).rejects.toMatchObject({ code: 'invalid-transition' });
  expect(handle.state).toBe('created');
  expect((await persistence.read('exs_idle')).map((event) => event.type)).toEqual(['session/created']);
  expect(await service.listAgents('exs_idle')).toEqual([]);
  await handle.close();
});

test('writes a checkpoint every N events and once before the terminal block', async () => {
  const root = await mkdtemp(join(tmpdir(), 'executor-session-checkpoint-'));
  roots.push(root);
  const persistence = createJsonlExecutorSessionPersistence({ root });
  const service = createExecutorSessionService({ persistence, now: () => NOW, checkpointEvery: 2 });
  const handle = await service.create(header('exs_ck'));
  await service.append(handle, pending('session/created', { by: 'host' }));
  await service.append(handle, pending('session/started', { by: 'host' }));
  const afterTwo = await persistence.read('exs_ck');
  const first = afterTwo.at(-1);
  expect(first?.type).toBe('checkpoint/created');
  const covers = (first?.data as { coversThroughSeq: number }).coversThroughSeq;
  expect(covers).toBe(2);
  expect((first?.data as { projectionDigest: string }).projectionDigest).toMatch(/^sha256:[0-9a-f]{64}$/);

  await service.stop('exs_ck');
  const types = (await persistence.read('exs_ck')).map((event) => event.type);
  expect(types.at(-1)).toBe('session/stopped');
  // 终局 checkpoint 盖的是停之前最后的 seq，不会写出第二条同 covers 的 checkpoint。
  expect(types.filter((type) => type === 'checkpoint/created')).toHaveLength(2);
});

test('writes action/rejected{agent-unbound} and refuses the call', async () => {
  const { persistence, service } = await setup();
  const handle = await service.create(header('exs_unbound'));
  await service.append(handle, pending('session/created', { by: 'host' }));
  await service.append(handle, pending('session/started', { by: 'host' }));
  await expect(service.append(handle, pending('action/call', {
    actionId: 'a1', name: 'order.place', actor: 'agent', agentSessionId: 'not-linked',
    admission: 'next-step', target: { kind: 'compose' }, args: {},
  }))).rejects.toThrow('agent-unbound');
  const last = (await persistence.read('exs_unbound')).at(-1);
  expect(last).toMatchObject({ type: 'action/rejected', data: { actionId: 'a1', reason: 'agent-unbound' } });
});

test('writes action/rejected{duplicate-action} for a repeated actionId', async () => {
  const { persistence, service } = await setup();
  const handle = await service.create(header('exs_dup'));
  await service.append(handle, pending('session/created', { by: 'host' }));
  await service.append(handle, pending('session/started', { by: 'host' }));
  const call = (): PendingExecutorEvent => pending('action/call', {
    actionId: 'a1', name: 'order.place', actor: 'human',
    admission: 'next-step', target: { kind: 'compose' }, args: {},
  });
  await service.append(handle, call());
  await expect(service.append(handle, call())).rejects.toThrow('duplicate-action');
  const last = (await persistence.read('exs_dup')).at(-1);
  expect(last).toMatchObject({ type: 'action/rejected', data: { actionId: 'a1', reason: 'duplicate-action' } });
});

test('refuses an inject whose subscription was never accepted', async () => {
  const { service } = await setup();
  const handle = await service.create(header('exs_inject'));
  await service.append(handle, pending('session/created', { by: 'host' }));
  await service.append(handle, pending('session/started', { by: 'host' }));
  await expect(service.append(handle, pending('inject/prepared', {
    injectionId: 'inj_1', subscriptionId: 'sub_missing', agentSessionId: 'agent-1',
    source: { kind: 'bars', key: 'btc' }, messageId: 'msg_inj_1',
    digest: 'sha256:x', text: 'x',
  }))).rejects.toThrow('unknown-subscription');
});

test('accepts an inject for an accepted subscription and drops it after unsubscribe', async () => {
  const { service } = await setup();
  const handle = await service.create({
    ...header('exs_sub_ok'),
    agents: ['agent-1'],
  });
  await service.append(handle, pending('session/created', { by: 'host' }));
  await service.append(handle, pending('session/started', { by: 'host' }));
  await service.append(handle, pending('action/call', {
    actionId: 's1', name: 'subscribe', actor: 'agent', agentSessionId: 'agent-1',
    admission: 'next-step', target: { kind: 'compose' }, args: { kind: 'bars', key: { symbol: 'BTC' } },
  }));
  await service.append(handle, pending('action/result', {
    actionId: 's1', status: 'accepted', data: { subscriptionId: 'sub_7' },
  }));

  const inject = (id: string): PendingExecutorEvent => pending('inject/prepared', {
    injectionId: id, subscriptionId: 'sub_7', agentSessionId: 'agent-1',
    source: { kind: 'bars', key: 'btc' }, messageId: `msg_${id}`, digest: 'sha256:x', text: 'x',
  });
  await expect(service.append(handle, inject('inj_1'))).resolves.toBeUndefined();

  await service.append(handle, pending('action/call', {
    actionId: 'u1', name: 'unsubscribe', actor: 'agent', agentSessionId: 'agent-1',
    admission: 'next-step', target: { kind: 'compose' }, args: { subscriptionId: 'sub_7' },
  }));
  await service.append(handle, pending('action/result', {
    actionId: 'u1', status: 'accepted', data: { subscriptionId: 'sub_7' },
  }));
  await expect(service.append(handle, inject('inj_2'))).rejects.toThrow('unknown-subscription');
});

test('accepts a ref to an earlier id and rejects a future one', async () => {
  const { service } = await setup();
  const handle = await service.create(header('exs_refs'));
  await service.append(handle, pending('session/created', { by: 'host' }));
  await service.append(handle, pending('session/started', { by: 'host' }));
  await service.append(handle, pending('cycle/start', { cycleId: 'cy_1', stimulus: { cause: 'manual' } }));
  await service.append(handle, { ...pending('action/call', {
    actionId: 'a1', name: 'order.place', actor: 'human', admission: 'next-step', target: { kind: 'compose' }, args: {},
  }), refs: { cycle: 'cy_1' } });
  await expect(service.append(handle, { ...pending('action/call', {
    actionId: 'a2', name: 'order.place', actor: 'human', admission: 'next-step', target: { kind: 'compose' }, args: {},
  }), refs: { cycle: 'cy_missing' } })).rejects.toThrow('dangling-ref');
});

test('watchAppend 只在 append 成功后通知，listener 抛错不影响写链', async () => {
  const errors: unknown[] = [];
  const root = await mkdtemp(join(tmpdir(), 'executor-session-watch-'));
  roots.push(root);
  const persistence = createJsonlExecutorSessionPersistence({ root });
  const service = createExecutorSessionService({
    persistence,
    now: () => NOW,
    onListenerError: (error) => errors.push(error),
  });
  const handle = await service.create(header('exs_watch'));
  const seen: string[] = [];
  const dispose = service.watchAppend('exs_watch', (event) => {
    seen.push(`${String(event.seq)}:${event.type}`);
    if (event.type === 'session/started') throw new Error('listener boom');
  });
  await service.append(handle, pending('session/created', { by: 'host' }));
  await service.append(handle, pending('session/started', { by: 'host' }));
  expect(seen).toEqual(['1:session/created', '2:session/started']);
  expect(errors).toHaveLength(1);
  expect((await persistence.read('exs_watch')).map((event) => event.type))
    .toEqual(['session/created', 'session/started']);

  dispose();
  dispose();
  await service.append(handle, pending('title/title', { title: 'x' }));
  expect(seen).toHaveLength(2);
});
