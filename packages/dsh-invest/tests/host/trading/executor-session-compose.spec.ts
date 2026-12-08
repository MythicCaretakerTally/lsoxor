import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import {
  createExecutorWorker,
  type ActionCall,
  type ActionDescriptor,
  type ExecutorAccount,
  type PendingExecutorEvent,
  type SubscriptionPort,
} from 'dsh-invest-executor';
import {
  assertExecutorEvent,
  parseExecutorSessionHeader,
  type ExecutorEvent,
  type ExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';
import type { RestoredInboxItem } from 'dsh-invest-executor';
import { createJsonlExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence-jsonl';
import { createExecutorSessionService } from '../../../src/host/trading/executor-session-service.ts';
import { createSessionCompose } from '../../../src/host/trading/executor-session-compose.ts';

const NOW = 1762596181000;
const SESSION = 'exs_compose_v2';
const EXEC = 'paper:binance:spot';

const ACCOUNT: ExecutorAccount = {
  accountId: 'acc-1',
  mode: 'paper',
  venue: 'binance',
  accountRef: 'vault:binance-paper-01',
  currency: 'USDT',
};
const TARGET = { kind: 'executor', executorId: EXEC, accountId: 'acc-1' } as const;
const COMPOSE_TARGET = { kind: 'compose' } as const;

function header(sessionId = SESSION): ExecutorSessionHeader {
  return parseExecutorSessionHeader({
    v: 4,
    kind: 'header',
    sessionId,
    seq: 0,
    createdAt: 1762596180000,
    by: 'human:lxy',
    timezone: 'Asia/Shanghai',
    restore: 'auto',
    agents: ['agent-1', 'agent-2'],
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

const ORDER_ACTIONS: readonly ActionDescriptor[] = [
  { name: 'order.place', owner: 'executor', inputSchema: {}, riskClass: 'write' },
  { name: 'order.cancel', owner: 'executor', inputSchema: {}, riskClass: 'write' },
];

function fakePort(options: {
  open?: SubscriptionPort['open'];
  close?: SubscriptionPort['close'];
} = {}): {
  readonly port: SubscriptionPort;
  readonly opened: Parameters<SubscriptionPort['open']>[0][];
  readonly closed: Parameters<SubscriptionPort['close']>[0][];
} {
  const opened: Parameters<SubscriptionPort['open']>[0][] = [];
  const closed: Parameters<SubscriptionPort['close']>[0][] = [];
  const port: SubscriptionPort = {
    async open(input) {
      opened.push(input);
      return options.open === undefined ? { subscriptionId: 'sub_1' } : options.open(input);
    },
    async close(input) {
      closed.push(input);
      return options.close === undefined ? true : options.close(input);
    },
  };
  return { port, opened, closed };
}

/** agent 发出的调用；actor 固定为 agent，除非用例显式覆盖。 */
function agentCall(overrides: Partial<ActionCall> = {}): ActionCall {
  return {
    actionId: 'a1', name: 'order.place', target: COMPOSE_TARGET, args: {},
    actor: 'agent', admission: 'next-step', agentSessionId: 'agent-1',
    ...overrides,
  };
}

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/**
 * 组合根用的是**真** service + JSONL 持久化：只有这样才能证明 append 交出去的是 pending
 * 形态、seq/at 由 service 盖、以及每条事件都过得了事件 guard。
 */
async function rig(options: {
  subscriptions?: SubscriptionPort;
  restore?: readonly RestoredInboxItem[];
} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'executor-session-compose-'));
  roots.push(root);
  const persistence = createJsonlExecutorSessionPersistence({ root });
  const service = createExecutorSessionService({ persistence, now: () => NOW });
  const handle = await service.create(header());
  const seen: PendingExecutorEvent[] = [];
  const append = async (event: PendingExecutorEvent): Promise<void> => {
    seen.push(event);
    await service.append(handle, event);
  };
  const calls: ActionCall[] = [];
  const worker = createExecutorWorker({
    executorId: EXEC,
    pluginId: 'binance',
    kind: 'spot',
    account: ACCOUNT,
    actions: () => ORDER_ACTIONS,
    append,
    now: () => NOW,
    execute: async (call) => {
      calls.push(call);
      return { requestId: `r-${String(calls.length)}`, actionId: call.actionId, status: 'accepted' };
    },
  });
  const compose = createSessionCompose({
    executors: [worker],
    append,
    ...(options.subscriptions === undefined ? {} : { subscriptions: options.subscriptions }),
    ...(options.restore === undefined ? {} : { restore: options.restore }),
  });
  return { handle, persistence, service, compose, worker, calls, seen, append };
}

/** seq 从 1 起连续、每条都过事件 guard —— 日志的准入门槛。 */
function expectGuardValid(events: readonly ExecutorEvent[]): void {
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]!;
    expect(event.v).toBe(2);
    expect(event.seq).toBe(index + 1);
    expect(() => { assertExecutorEvent(event); }).not.toThrow();
  }
}

test('submits an agent order through the executor and keeps agentSessionId on action/call', async () => {
  const { compose, worker, calls, persistence, seen } = await rig({ subscriptions: fakePort().port });
  const request = agentCall({
    actionId: 'o1', name: 'order.place', target: TARGET,
    args: { instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', type: 'limit', qty: '0.02', price: '68420' },
  });

  await expect(compose.submit(request)).resolves.toEqual({ actionId: 'o1', status: 'queued' });

  // 交给 append 的是 pending 形态：没有 seq/at，也没有旧的 time 字段。
  expect(seen[0]).toMatchObject({
    v: 2, type: 'action/call',
    data: { actionId: 'o1', name: 'order.place', actor: 'agent', target: TARGET, agentSessionId: 'agent-1' },
  });
  for (const event of seen) {
    expect('seq' in event).toBe(false);
    expect('at' in event).toBe(false);
    expect('time' in event).toBe(false);
  }

  // 归属一路传到 executor 的 inbox 与 execute 调用（订阅与审批都靠它）。
  expect(worker.inbox().map((item) => [item.actionId, item.agentSessionId])).toEqual([['o1', 'agent-1']]);
  await expect(worker.pumpOne()).resolves.toMatchObject({ status: 'accepted' });
  expect(calls[0]).toMatchObject({ actionId: 'o1', name: 'order.place', agentSessionId: 'agent-1' });

  const events = await persistence.read(SESSION);
  expectGuardValid(events);
  expect(events.map((event) => [event.seq, event.type])).toEqual([
    [1, 'action/call'], [2, 'venue/call'], [3, 'venue/result'],
  ]);
  expect(events[0]?.data).toMatchObject({ actionId: 'o1', agentSessionId: 'agent-1' });
});

test('rejects an agent call without agentSessionId before it reaches the executor', async () => {
  const { compose, worker, persistence } = await rig();

  await expect(compose.submit(agentCall({
    actionId: 'o2', name: 'order.place', target: TARGET, args: {}, agentSessionId: undefined,
  }))).rejects.toMatchObject({ code: 'missing-agent-session' });

  expect(worker.inbox()).toEqual([]);
  const events = await persistence.read(SESSION);
  expectGuardValid(events);
  expect(events).toMatchObject([
    { type: 'action/rejected', data: { actionId: 'o2', reason: 'missing-agent-session' } },
  ]);
});

test('the subscribe action only lists channels an agent may open', async () => {
  const { port } = fakePort();
  const { compose } = await rig({ subscriptions: port });
  const subscribe = compose.ownActions().find((action) => action.name === 'subscribe')!;
  const kinds = (subscribe.inputSchema as {
    properties: { kind: { enum: string[] } };
  }).properties.kind.enum;

  expect(kinds).toContain('bars');
  expect(kinds).toContain('dataset');
  expect(kinds).not.toContain('orderbook');
  expect(kinds).not.toContain('ticker');
  expect(kinds).not.toContain('quotes');
  expect(kinds).not.toContain('exec-journal');
});

test('exposes no own actions without a subscription port and both with one', async () => {
  const bare = await rig();
  expect(bare.compose.ownActions()).toEqual([]);
  expect(bare.compose.actions().map((action) => action.name)).toEqual(['order.place', 'order.cancel']);
  // fail closed：没有端口时订阅动作根本不在目录里，而不是运行时才报错。
  await expect(bare.compose.submit(agentCall({
    actionId: 's0', name: 'subscribe', target: COMPOSE_TARGET, args: { kind: 'bars', key: {} },
  }))).rejects.toMatchObject({ code: 'unknown-action' });

  const { port } = fakePort();
  const wired = await rig({ subscriptions: port });
  expect(wired.compose.ownActions().map((action) => action.name)).toEqual(['subscribe', 'unsubscribe']);
  expect(wired.compose.actions().map((action) => action.name))
    .toEqual(['subscribe', 'unsubscribe', 'order.place', 'order.cancel']);
});

test('runs subscribe through the log and records an accepted action/result with its subscriptionId', async () => {
  const { port, opened } = fakePort();
  const { compose, persistence } = await rig({ subscriptions: port });
  const request = agentCall({
    actionId: 's1', name: 'subscribe', target: COMPOSE_TARGET,
    args: { kind: 'bars', key: { venue: 'binance', instrument: 'BTC/USDT' } },
  });

  await compose.submit(request);
  expect(compose.claim('next-step').map((item) => item.actionId)).toEqual(['s1']);
  await expect(compose.runOwn(request)).resolves.toEqual({
    status: 'accepted', data: { subscriptionId: 'sub_1' },
  });

  // 端口拿到的归属来自 action/call 的 agentSessionId，不是调用参数里的任何自报字段。
  expect(opened).toEqual([{
    agentSessionId: 'agent-1',
    kind: 'bars',
    key: { venue: 'binance', instrument: 'BTC/USDT' },
  }]);

  const events = await persistence.read(SESSION);
  expectGuardValid(events);
  expect(events.map((event) => event.type)).toEqual(['action/call', 'action/result']);
  expect(events[0]?.data).toMatchObject({ actionId: 's1', name: 'subscribe', agentSessionId: 'agent-1' });
  expect(events[1]?.data).toEqual({
    actionId: 's1', status: 'accepted', data: { subscriptionId: 'sub_1' },
  });
  // recordResult 会把已结算的 compose 行从 inbox 摘掉。
  expect(compose.inbox()).toEqual([]);
});

test('rejects closing a subscription the port does not own and writes a rejected result', async () => {
  const { port, closed } = fakePort({ close: async () => false });
  const { compose, persistence } = await rig({ subscriptions: port });
  const request = agentCall({
    actionId: 'u1', name: 'unsubscribe', target: COMPOSE_TARGET,
    args: { subscriptionId: 'sub_9' }, agentSessionId: 'agent-2',
  });

  await compose.submit(request);
  compose.claim('next-step');
  const result = await compose.runOwn(request);

  // 不存在的订阅在 runOwn 里折成 rejected，而不是把异常抛给宿主。
  expect(result).toMatchObject({ status: 'rejected', data: { code: 'unknown-subscription' } });
  expect(closed).toEqual([{ agentSessionId: 'agent-2', subscriptionId: 'sub_9' }]);

  const events = await persistence.read(SESSION);
  expectGuardValid(events);
  expect(events.at(-1)).toMatchObject({
    type: 'action/result',
    data: { actionId: 'u1', status: 'rejected', data: { code: 'unknown-subscription' } },
  });
});

test('carries refs on the envelope and requestId in the payload', async () => {
  const { compose, persistence, seen, append } = await rig();
  await append({ v: 2, type: 'cycle/start', data: { cycleId: 'cy_9f', stimulus: { cause: 'manual' } } });
  const request = agentCall({
    actionId: 'o3', name: 'order.place', target: TARGET, args: {},
    requestId: 'req_7f1', refs: { cycle: 'cy_9f' },
  });

  await compose.submit(request);

  expect(seen.at(-1)).toMatchObject({
    v: 2, type: 'action/call',
    refs: { cycle: 'cy_9f' },
    data: { actionId: 'o3', requestId: 'req_7f1', agentSessionId: 'agent-1' },
  });

  const events = await persistence.read(SESSION);
  expectGuardValid(events);
  expect(events.at(-1)).toMatchObject({
    refs: { cycle: 'cy_9f' },
    data: { requestId: 'req_7f1' },
  });
});

test('restores pending compose rows into the inbox', async () => {
  const restore: RestoredInboxItem[] = [{
    actionId: 'p1', name: 'subscribe', target: COMPOSE_TARGET, actor: 'agent',
    admission: 'next-step', args: { kind: 'bars', key: {} }, agentSessionId: 'agent-1',
    status: 'pending', seq: 1, time: NOW,
  }];
  const { compose, persistence } = await rig({ subscriptions: fakePort().port, restore });

  expect(compose.inbox().map((item) => [item.actionId, item.status, item.owner]))
    .toEqual([['p1', 'pending', 'compose']]);
  // 恢复只喂 inbox：不补写日志。
  await expect(persistence.read(SESSION)).rejects.toMatchObject({ code: 'not-found' });
});

