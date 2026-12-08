/**
 * docs/invest/next.html §14 场景的端到端验收。
 *
 * 这里跑的是**真实执行器栈**（JSONL 日志 / service 闸门 / host / loop / adapter /
 * 投影 / 注入投递 / 对账），只把三个外部世界换成替身：交易所、时钟、agent 进程。
 * 崩溃与重启用「关掉 host 再起一个」模拟，日志仍然落真实文件。
 *
 * 每个用例按 §14 的编号命名；F 组是同一流程的裁定，并在对应主用例里一起断言。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { ActionCall, ApprovalStamp, Executor, PendingExecutorEvent } from 'dsh-invest-executor';
import type { ApprovalGate, RiskGate } from 'dsh-invest-executor-loop';
import type { ClockTimers } from 'dsh-invest-executor-clock';
import type { ExecutorSessionHandle } from 'dsh-invest-executor-session';
import type {
  ExecutorEvent,
  ExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';
import { parseExecutorSessionHeader } from 'dsh-invest-executor-session-format';
import type { ExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence';
import { createJsonlExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence-jsonl';
import { projectExecutorSession } from 'dsh-invest-executor-session-projection';
import type { MuxOpenRequest } from '../../../src/host/mux/server.ts';
import { createMuxSessionSubscriptions, type MuxSessionSubscriptions } from '../../../src/host/mux/session-subscriptions.ts';
import { createDatasetPlanner } from '../../../src/host/mux/kinds/dataset.ts';
import { adaptTradingExecutor } from '../../../src/host/trading/executor-adapter.ts';
import { createExecutorSessionHost, type ExecutorSessionHost } from '../../../src/host/trading/executor-session-host.ts';
import { reconcileSession } from '../../../src/host/trading/executor-session-reconcile.ts';
import { createExecutorDatasets } from '../../../src/host/trading/executor-datasets.ts';
import { agentDenyOf } from '../../../src/host/trading/wake-policy.ts';
import { SESSION_EXECUTION_EVENTS_DATASET_ID } from '../../../src/shared/invest/session.ts';
import type { SessionExecutionEventHint } from '../../../src/shared/invest/execution-events.ts';
import { deliverTriggerFire } from '../../../src/host/trading/executor-session-trigger-delivery.ts';
import { createInjectionDelivery, recoverInjections } from '../../../src/host/trading/inject-delivery.ts';
import type { OpenedExecution } from '../../../src/host/trading/executor-host.ts';
import type { TradingExecutor } from '../../../src/host/trading/executors.ts';
import type {
  OrderFill,
  OrderIntent,
  OrderStatusView,
  TradingAccount,
} from '../../../src/shared/trading/index.ts';

const EXEC = 'paper:binance:spot';
const ACCOUNT_ID = 'acc-1';
const AGENT1 = 'agent-1';
const AGENT2 = 'agent-2';
const START = 1_762_596_180_000;
const SCHEDULE = { kind: 'every', everyMs: 60_000 } as const;

const roots: string[] = [];
const openHosts: ExecutorSessionHost[] = [];
afterEach(async () => {
  await Promise.all(openHosts.splice(0).map((host) => host.dispose().catch(() => undefined)));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function tradingAccount(): TradingAccount {
  return {
    id: ACCOUNT_ID,
    label: 'paper',
    executorId: EXEC,
    mode: 'paper',
    defaultRiskRuleId: 'full-access',
    createdAt: START,
    updatedAt: START,
  };
}

function header(
  sessionId: string,
  agents: readonly string[] = [AGENT1],
  policies: Record<string, { version: number; value: unknown }> = {},
): ExecutorSessionHeader {
  return parseExecutorSessionHeader({
    v: 4,
    kind: 'header',
    sessionId,
    seq: 0,
    createdAt: START,
    by: 'human:lxy',
    timezone: 'Asia/Shanghai',
    restore: 'auto',
    agents: [...agents],
    accounts: [{
      executorId: EXEC,
      pluginId: 'binance',
      kind: 'spot',
      mode: 'paper',
      venue: 'binance',
      accountId: ACCOUNT_ID,
      accountRef: 'paper:binance:spot',
      instruments: [{ venue: 'binance', ticker: 'BTC/USDT' }],
    }],
    policies,
    generation: 1,
  });
}

function fillOf(intent: OrderIntent, fee = 0): OrderFill {
  const price = intent.type === 'limit' ? intent.limitPrice : intent.referencePrice;
  return {
    clientOrderId: intent.clientOrderId,
    fillId: `fl_${intent.clientOrderId}`,
    venueOrderId: `v_${intent.clientOrderId}`,
    accountId: intent.accountId,
    instrument: intent.instrument,
    side: intent.side,
    qty: intent.qty,
    price,
    notional: price * intent.qty,
    feeNotional: fee,
    at: START,
  };
}

interface VenueScript {
  place?: (intent: OrderIntent) => unknown;
  orderStatus?: (account: TradingAccount, order: { clientOrderId: string }) => OrderStatusView | Promise<OrderStatusView>;
  openOrders?: (account: TradingAccount) => readonly unknown[] | Promise<readonly unknown[]>;
  snapshot?: (account: TradingAccount) => { cash: number; positions: readonly unknown[]; equity?: number } | Promise<{ cash: number; positions: readonly unknown[]; equity?: number }>;
  reconcile?: (account: TradingAccount) => { ok: boolean; message?: string } | Promise<{ ok: boolean; message?: string }>;
  cancel?: (account: TradingAccount, clientOrderId: string) => boolean | Promise<boolean>;
}

interface VenueCalls {
  readonly place: OrderIntent[];
}

function fakeVenue(script: VenueScript = {}): { trading: TradingExecutor; calls: VenueCalls } {
  const calls: VenueCalls = { place: [] };
  const trading: TradingExecutor = {
    id: EXEC,
    modes: ['paper'],
    mode: 'paper',
    venue: 'binance',
    market: 'spot',
    marketType: 'spot',
    settleCurrency: 'USDT',
    async place(intent) {
      calls.place.push(intent);
      return script.place === undefined ? fillOf(intent) : script.place(intent);
    },
    ...(script.orderStatus === undefined ? {} : { orderStatus: async (a, o) => script.orderStatus!(a, o) }),
    ...(script.openOrders === undefined ? {} : { openOrders: async (a) => script.openOrders!(a) }),
    ...(script.snapshot === undefined ? {} : { snapshot: async (a) => script.snapshot!(a) as never }),
    ...(script.reconcile === undefined ? {} : { reconcile: async (a) => script.reconcile!(a) }),
    ...(script.cancel === undefined ? {} : { cancel: async (a, id) => script.cancel!(a, id) }),
  };
  return { trading, calls };
}

interface AgentStub { followup(input: { id?: string; content: readonly { text: string }[] }): void }

interface HarnessOptions {
  readonly persistence?: ExecutorSessionPersistence;
  readonly venue?: VenueScript;
  readonly agents?: readonly string[];
  readonly risk?: RiskGate;
  readonly approval?: ApprovalGate;
  readonly beforeArm?: (handle: ExecutorSessionHandle) => Promise<void>;
  readonly policies?: Record<string, { version: number; value: unknown }>;
  readonly sessionId?: string;
  /** 替身 broker 的 open；不传就只记录订阅请求。 */
  readonly openSubscription?: (request: MuxOpenRequest) => Promise<{ stop: () => void }>;
}

interface Harness {
  readonly sessionId: string;
  readonly persistence: ExecutorSessionPersistence;
  readonly host: ExecutorSessionHost;
  readonly handle: ExecutorSessionHandle;
  readonly venue: ReturnType<typeof fakeVenue>;
  readonly port: MuxSessionSubscriptions;
  readonly requests: MuxOpenRequest[];
  readonly followups: Array<{ agent: string; id?: string; text: string }>;
  readonly online: Set<string>;
  appendLate(event: PendingExecutorEvent): Promise<void>;
  events(): Promise<readonly ExecutorEvent[]>;
  types(): Promise<readonly string[]>;
  waitFor(predicate: (events: readonly ExecutorEvent[]) => boolean): Promise<readonly ExecutorEvent[]>;
  submit(call: ActionCall): Promise<void>;
  tick(): Promise<void>;
  frame(payload: unknown): Promise<void>;
  closeHost(): Promise<void>;
}

async function harness(options: HarnessOptions = {}): Promise<Harness> {
  const sessionId = options.sessionId ?? 'exs_scenario';
  let persistence = options.persistence;
  if (persistence === undefined) {
    const root = await mkdtemp(join(tmpdir(), 'executor-scenario-'));
    roots.push(root);
    persistence = createJsonlExecutorSessionPersistence({ root });
  }
  const store = persistence;
  const venue = fakeVenue(options.venue);
  const requests: MuxOpenRequest[] = [];
  const followups: Harness['followups'] = [];
  const online = new Set(options.agents ?? [AGENT1, AGENT2]);
  const agents = {
    get: (id: string): AgentStub | undefined => online.has(id)
      ? { followup: (input) => { followups.push({ agent: id, ...(input.id === undefined ? {} : { id: input.id }), text: input.content[0]?.text ?? '' }); } }
      : undefined,
  };
  let hostRef: ExecutorSessionHost | undefined;
  let rawAppend: ((event: PendingExecutorEvent) => Promise<void>) | undefined;
  const owner = new Map<string, string>();
  const port = createMuxSessionSubscriptions({
    broker: {
      async subscribe(request) {
        requests.push(request);
        if (options.openSubscription === undefined) return { stop: () => undefined };
        return options.openSubscription(request);
      },
    },
    workspaceOf: () => 'ws',
    agentDeny: agentDenyOf,
    deliver: createInjectionDelivery({
      append: (delivery, event) => {
        const session = owner.get(delivery.subscriptionId);
        const compose = session === undefined ? undefined : hostRef?.composeOf(session);
        if (compose === undefined) throw new Error('session is not attached');
        return compose.append(event);
      },
      agents: () => agents,
    }),
  });
  const timers: ClockTimers = { setTimer: () => 0, clearTimer: () => undefined };
  let now = START;
  const host = createExecutorSessionHost({
    persistence: store,
    buildExecutors: async (value, append): Promise<readonly Executor[]> => {
      rawAppend = append;
      return [adaptTradingExecutor({
      executorId: EXEC,
      executorSessionId: value.sessionId,
      pluginId: 'binance',
      kind: 'spot',
      mode: 'paper',
      account: { accountId: ACCOUNT_ID, mode: 'paper', venue: 'binance', accountRef: 'paper:binance:spot' },
      tradingAccount: tradingAccount(),
      trading: venue.trading,
      append,
      now: () => now,
      })];
    },
    scheduleOf: () => SCHEDULE,
    now: () => ++now,
    timers,
    warn: () => undefined,
    risk: options.risk,
    approval: options.approval,
    subscriptions: (executorSessionId) => ({
      async open(input) {
        const opened = await port.open(input);
        owner.set(opened.subscriptionId, executorSessionId);
        return opened;
      },
      async close(input) {
        const closed = await port.close(input);
        if (closed) owner.delete(input.subscriptionId);
        return closed;
      },
    }),
    onTriggerFired: async (handle, fire, definition) => deliverTriggerFire({
      sessionId: handle.id,
      definition,
      fire,
      agents: await host.listAgents(handle.id),
      publish: (frame) => port.publish(frame),
    }),
    finalReconcile: async (handle, append) => {
      await reconcileSession({
        handle,
        append,
        openTrading: async (): Promise<OpenedExecution> => ({ trading: venue.trading, tradingAccount: tradingAccount() }),
        now: () => now,
      });
    },
    injections: () => ({
      recover: ({ events, append }) => recoverInjections({ events, append, agents: () => agents, now: () => now }),
    }),
    beforeArm: (handle) => options.beforeArm === undefined
      ? reconcileSession({
        handle,
        append: (event) => hostRef!.composeOf(handle.id)!.append(event),
        openTrading: async (): Promise<OpenedExecution> => ({ trading: venue.trading, tradingAccount: tradingAccount() }),
        now: () => now,
      }).then(() => undefined)
      : options.beforeArm(handle),
  });
  hostRef = host;
  openHosts.push(host);

  const handle = (await store.readHeader?.(sessionId)) === undefined
    ? await host.create(header(sessionId, options.agents, options.policies), 'human:lxy')
    : await host.open(sessionId);
  if (handle === undefined) throw new Error('session did not open');
  const events = async (): Promise<readonly ExecutorEvent[]> => store.read(sessionId);
  const waitFor = async (predicate: (events: readonly ExecutorEvent[]) => boolean): Promise<readonly ExecutorEvent[]> => {
    for (let attempt = 0; attempt < 500; attempt += 1) {
      const current = await events();
      if (predicate(current)) return current;
      await new Promise<void>((resolve) => setTimeout(resolve, 2));
    }
    throw new Error(`timed out waiting for scenario; last types: ${(await events()).map((event) => event.type).join(',')}`);
  };

  return {
    sessionId,
    persistence: store,
    host,
    handle,
    venue,
    port,
    requests,
    followups,
    online,
    appendLate: (event) => {
      if (rawAppend === undefined) throw new Error('executor not built');
      return rawAppend(event);
    },
    events,
    types: async () => (await events()).map((event) => event.type),
    waitFor,
    async submit(call) {
      const compose = host.composeOf(sessionId);
      if (compose === undefined) throw new Error('session not attached');
      await compose.submit(call);
    },
    async tick() {
      host.wake(sessionId);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    },
    async frame(payload) {
      if (requests.length === 0) throw new Error('no subscription');
      // 上游一帧会到所有匹配的 sink（broker 的扇出）；替身按请求逐条推。
      for (const request of requests) request.sink.push(payload, { asOf: now });
      for (let attempt = 0; attempt < 50; attempt += 1) {
        if (followups.length > 0) return;
        await new Promise<void>((resolve) => setTimeout(resolve, 2));
      }
    },
    async closeHost() {
      await host.dispose();
      const index = openHosts.indexOf(host);
      if (index >= 0) openHosts.splice(index, 1);
    },
  };
}

let actionSeq = 0;
function call(
  name: string,
  args: Record<string, unknown>,
  target: ActionCall['target'],
  extra: Partial<ActionCall> = {},
): ActionCall {
  actionSeq += 1;
  return {
    actionId: `a_${String(actionSeq)}`,
    name,
    actor: 'agent',
    agentSessionId: AGENT1,
    admission: 'next-step',
    target,
    args,
    ...extra,
  };
}

const COMPOSE = { kind: 'compose' } as const;
const EXECUTOR_TARGET = { kind: 'executor', executorId: EXEC, accountId: ACCOUNT_ID } as const;

function orderArgs(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', type: 'limit', qty: 0.05, price: 60_000,
    basis: 'scenario', ...overrides,
  };
}

async function subscribe(h: Harness, agentSessionId: string, kind = 'bars', key: unknown = { symbol: 'BTC/USDT' }): Promise<void> {
  const subscribeCall = call('subscribe', { kind, key }, COMPOSE, { agentSessionId });
  await h.submit(subscribeCall);
  await h.tick();
  await h.waitFor((events) => events.some((event) =>
    event.type === 'action/result' && (event.data as { actionId?: string }).actionId === subscribeCall.actionId));
}

test('C1 / F3 没订阅：信号留痕为 no-agent，不创建 inject', async () => {
  const h = await harness();
  const compose = h.host.composeOf(h.sessionId)!;
  const define = call('trigger.define', {
    kind: 'financial.event',
    params: { subscriptionKind: 'bars', subscriptionKey: { symbol: 'BTC/USDT' } },
  }, COMPOSE);
  await h.submit(define);
  await h.tick();
  await h.waitFor((events) => events.some((event) =>
    event.type === 'action/result' && (event.data as { actionId?: string }).actionId === define.actionId));
  const defined = (await h.events()).find((event) => event.type === 'action/result'
    && (event.data as { actionId?: string }).actionId === define.actionId);
  const triggerId = ((defined?.data as { data?: { triggerId?: string } }).data?.triggerId) ?? '';
  const arm = call('trigger.arm', { triggerId }, COMPOSE);
  await h.submit(arm);
  await h.tick();
  await h.waitFor((events) => events.some((event) => event.type === 'trigger/armed'));
  await h.host.fireTrigger(h.sessionId, { triggerId, occurrenceKey: 'k1' });
  const events = await h.waitFor((list) => list.some((event) => event.type === 'trigger/closed'));
  expect(events.find((event) => event.type === 'trigger/closed')?.data).toMatchObject({ outcome: 'no-agent' });
  expect(events.some((event) => event.type === 'inject/prepared')).toBe(false);
  expect(compose).toBeDefined();
});

test('C1b 定义没点名投递目标：信号走 session-signals，订阅了才收得到', async () => {
  const h = await harness();
  await subscribe(h, AGENT1, 'dataset', {
    dataset: 'dsh-invest:session-signals', params: { sessionId: h.sessionId },
  });
  const define = call('trigger.define', {
    kind: 'financial.event',
    params: { channel: 'price-cross', venue: 'binance', market: 'linear-usdt', instrument: 'BTCUSDT', timeframe: '1', level: 68_000, direction: 'above' },
  }, COMPOSE);
  await h.submit(define);
  await h.tick();
  const defined = await h.waitFor((events) => events.some((event) =>
    event.type === 'action/result' && (event.data as { actionId?: string }).actionId === define.actionId));
  const triggerId = ((defined.find((event) => event.type === 'action/result'
    && (event.data as { actionId?: string }).actionId === define.actionId)?.data as { data?: { triggerId?: string } })
    .data?.triggerId) ?? '';
  await h.submit(call('trigger.arm', { triggerId }, COMPOSE));
  await h.tick();
  await h.waitFor((events) => events.some((event) => event.type === 'trigger/armed'));
  await h.host.fireTrigger(h.sessionId, { triggerId, occurrenceKey: 'k1', evidence: { close: 68_010 } });
  const events = await h.waitFor((list) => list.some((event) => event.type === 'trigger/closed'));
  expect(events.find((event) => event.type === 'trigger/closed')?.data).toMatchObject({ outcome: 'injected' });
  const prepared = events.filter((event) => event.type === 'inject/prepared');
  expect(prepared).toHaveLength(1);
  expect(prepared[0]!.data).toMatchObject({ source: { kind: 'dataset' } });
  // 正文要给 agent 能用的信息：标的、方向与位置、触发价、会话与触发器。
  const text = h.followups.at(-1)?.text ?? '';
  expect(text).toContain('BTCUSDT 上破 68000 · 触发价 68010');
  expect(text).toContain('binance linear-usdt timeframe=1');
  expect(text).toContain(`执行会话 ${h.sessionId}`);
  expect(text).toContain(`触发器 ${triggerId}`);
});

test('C1c market.pine 的投递带脚本、状态与触发价', async () => {
  const h = await harness();
  await subscribe(h, AGENT1, 'dataset', {
    dataset: 'dsh-invest:session-signals', params: { sessionId: h.sessionId },
  });
  const write = call('script.write', {
    scriptId: 'btc', title: '突破', source: 'plot(close > 100 ? 1 : -1, title="signal")',
    timeframe: '60', plot: 'signal',
  }, COMPOSE);
  await h.submit(write);
  await h.tick();
  await h.waitFor((events) => events.some((event) =>
    event.type === 'action/result' && (event.data as { actionId?: string }).actionId === write.actionId));

  const define = call('trigger.define', {
    kind: 'market.pine',
    params: { scriptId: 'btc', venue: 'binance', ticker: 'BTC/USDT', market: 'linear-usdt', timeframe: '60', plot: 'signal' },
  }, COMPOSE);
  await h.submit(define);
  await h.tick();
  const defined = await h.waitFor((events) => events.some((event) =>
    event.type === 'action/result' && (event.data as { actionId?: string }).actionId === define.actionId));
  const triggerId = ((defined.find((event) => event.type === 'action/result'
    && (event.data as { actionId?: string }).actionId === define.actionId)?.data as { data?: { triggerId?: string } })
    .data?.triggerId) ?? '';
  await h.submit(call('trigger.arm', { triggerId }, COMPOSE));
  await h.tick();
  await h.waitFor((events) => events.some((event) => event.type === 'trigger/armed'));

  await h.host.fireTrigger(h.sessionId, {
    triggerId, occurrenceKey: '240000',
    evidence: {
      scriptId: 'btc', scriptRevision: 1, plot: 'signal', state: 'long', value: 1,
      close: 68_010, barTime: 240_000, timeframe: '60', venue: 'binance', ticker: 'BTC/USDT', market: 'linear-usdt',
    },
  });
  const events = await h.waitFor((list) => list.some((event) => event.type === 'inject/delivered'));
  expect(events.find((event) => event.type === 'trigger/closed')?.data).toMatchObject({ outcome: 'injected' });
  const text = h.followups.at(-1)?.text ?? '';
  expect(text).toContain('脚本 btc rev 1 转为 多');
  expect(text).toContain('BTC/USDT');
  expect(text).toContain('值 1');
  expect(text).toContain('收盘 68010');
  expect(text).toContain(`触发器 ${triggerId}`);
});

test('C2 订阅 bars：一帧只生成一条 inject，四态齐全并交到 agent', async () => {
  const h = await harness();
  await subscribe(h, AGENT1);
  await h.frame({ symbol: 'BTC/USDT', close: 68_000 });

  const events = await h.waitFor((list) => list.some((event) => event.type === 'inject/delivered'));
  const injects = events.filter((event) => event.type.startsWith('inject/'));
  expect(injects.map((event) => event.type)).toEqual(['inject/prepared', 'inject/sent', 'inject/delivered']);
  const prepared = injects[0]?.data as { agentSessionId?: string; subscriptionId?: string };
  expect(prepared.agentSessionId).toBe(AGENT1);
  expect(h.followups).toHaveLength(1);
  expect(h.followups[0]?.text).toContain('bars');

  await h.host.recordAgentTurn(h.sessionId, {
    agentSessionId: AGENT1, seqFrom: 1, seqTo: 2, decision: 'hold',
  });
  expect((await h.types()).filter((type) => type === 'agent/turn')).toHaveLength(1);
});

test('C3 / F4 / F10 两个 agent 订阅同一 key：各收一份，归因各写各的', async () => {
  const h = await harness({ agents: [AGENT1, AGENT2] });
  await subscribe(h, AGENT1);
  await subscribe(h, AGENT2);
  await h.frame({ symbol: 'BTC/USDT', close: 68_000 });

  const events = await h.waitFor((list) => list.filter((event) => event.type === 'inject/delivered')
    .length === 2);
  const prepared = events.filter((event) => event.type === 'inject/prepared');
  expect(prepared).toHaveLength(2);
  expect(prepared.map((event) => (event.data as { agentSessionId?: string }).agentSessionId).sort())
    .toEqual([AGENT1, AGENT2]);
  expect(new Set(prepared.map((event) => (event.data as { messageId?: string }).messageId)).size).toBe(2);
});

test('C4 / F9 agent 离线：写 inject/failed{offline}，不排队', async () => {
  const h = await harness();
  await subscribe(h, AGENT1);
  h.online.delete(AGENT1);
  await h.frame({ symbol: 'BTC/USDT', close: 68_000 });

  const events = await h.waitFor((list) => list.some((event) => event.type === 'inject/failed'));
  expect(events.find((event) => event.type === 'inject/failed')?.data)
    .toMatchObject({ reason: 'offline' });
  expect(h.followups).toHaveLength(0);
  expect(events.some((event) => event.type === 'inject/sent')).toBe(false);
});

test('C5 stopped 后不再接 action，也不写日志', async () => {
  const h = await harness();
  await h.host.stop(h.sessionId);
  const before = await h.events();
  expect(before.at(-1)?.type).toBe('session/stopped');
  await expect(h.submit(call('order.place', orderArgs(), EXECUTOR_TARGET)))
    .rejects.toThrow('not attached');
  expect(await h.events()).toEqual(before);
});

test('C6 / F1 / F11 stop：撤挂单、终局对账、session/stopped 最后一条', async () => {
  const resting = (intent: OrderIntent) => ({
    resting: true as const, clientOrderId: intent.clientOrderId,
    accountId: intent.accountId, instrument: intent.instrument, side: intent.side,
    type: 'limit' as const, qty: intent.qty,
    price: intent.type === 'limit' ? intent.limitPrice : 0,
    filledQty: 0, createdAt: START,
  });
  let open = true;
  const cancelled: string[] = [];
  const h = await harness({
    venue: {
      place: resting,
      openOrders: () => open ? [{ clientOrderId: 'co_resting' }] : [],
      cancel: (_account, id) => { cancelled.push(id); open = false; return true; },
    },
  });
  await h.submit(call('order.place', orderArgs({ clientOrderId: 'co_resting' }), EXECUTOR_TARGET));
  await h.tick();
  await h.waitFor((list) => list.some((event) => event.type === 'order/ack'));

  expect(await h.host.stop(h.sessionId)).toBe(true);
  const events = await h.events();
  const types = events.map((event) => event.type);
  expect(cancelled).toEqual(['co_resting']);
  expect(types).toContain('order/canceled');
  expect(types).toContain('reconcile/started');
  expect(types.indexOf('scheduler/stopped')).toBeLessThan(types.indexOf('session/stopped'));
  expect(types.at(-1)).toBe('session/stopped');
});

test('M2 退订后下一条不再投递，订阅表仍是 action 的投影', async () => {
  const h = await harness();
  await subscribe(h, AGENT1);
  const result = (await h.events()).find((event) => event.type === 'action/result'
    && (event.data as { data?: { subscriptionId?: string } }).data?.subscriptionId !== undefined);
  const subscriptionId = (result?.data as { data: { subscriptionId: string } }).data.subscriptionId;

  const unsubscribe = call('unsubscribe', { subscriptionId }, COMPOSE);
  await h.submit(unsubscribe);
  await h.tick();
  await h.waitFor((list) => list.some((event) => event.type === 'action/result'
    && (event.data as { actionId?: string }).actionId === unsubscribe.actionId));

  const before = h.followups.length;
  await h.frame({ symbol: 'BTC/USDT', close: 68_100 });
  await new Promise<void>((resolve) => setTimeout(resolve, 30));
  expect(h.followups).toHaveLength(before);

  const snapshot = projectExecutorSession(await h.events());
  expect(snapshot.subscriptions.every((row) => row.status === 'closed')).toBe(true);
  // 订阅只从 action 投影，没有独立的 subscription 事件。
  expect((await h.types()).filter((type) => type.startsWith('subscription/'))).toEqual([]);
});

function approvalStamp(
  outcome: ApprovalStamp['outcome'],
  source: ApprovalStamp['decisionSource'],
  decidedBy = 'policy',
): ApprovalStamp {
  return {
    outcome, decidedBy, decidedAt: START + 1, decisionSource: source,
    policy: 'human', deadline: START + 120_000,
  };
}

function asksOnce(): { risk: RiskGate; calls: () => number } {
  let calls = 0;
  const risk: RiskGate = () => {
    calls += 1;
    return calls === 1
      ? { verdict: 'ask', request: { policy: 'human', deadline: START + 120_000, summary: 'order.place' } }
      : { verdict: 'allow' };
  };
  return { risk, calls: () => calls };
}

test('H1 人直接下单：risk/assess → order/intent → fill，requestId 不代替 actionId', async () => {
  let riskCalls = 0;
  const h = await harness({
    risk: () => { riskCalls += 1; return { verdict: 'allow' }; },
  });
  const human: ActionCall = {
    actionId: 'h1', name: 'order.place', actor: 'human', admission: 'next-step',
    target: EXECUTOR_TARGET, args: orderArgs(), requestId: 'req-1',
  };
  await h.submit(human);
  await h.tick();
  const events = await h.waitFor((list) => list.some((event) => event.type === 'fill/fill'));
  expect(riskCalls).toBe(1);
  expect(events.find((event) => event.type === 'risk/assess')?.data).toMatchObject({ verdict: 'allow' });
  expect(events.some((event) => event.type === 'order/intent')).toBe(true);
  expect(events.find((event) => event.type === 'action/call')?.data).toMatchObject({ requestId: 'req-1' });
  expect(events.find((event) => event.type === 'fill/fill')?.data).toMatchObject({ source: 'session' });
});

test('H2 策略审批通过：request → decided{policy} → 重过风控 → 下单', async () => {
  const ask = asksOnce();
  const h = await harness({
    risk: ask.risk,
    approval: async () => approvalStamp('approved', 'policy'),
  });
  await h.submit(call('order.place', orderArgs(), EXECUTOR_TARGET));
  await h.tick();
  const events = await h.waitFor((list) => list.some((event) => event.type === 'fill/fill'));
  const decided = events.find((event) => event.type === 'approval/decided');
  expect(decided?.data).toMatchObject({ outcome: 'approved', by: 'policy' });
  expect(events.filter((event) => event.type === 'approval/request')).toHaveLength(1);
  expect(ask.calls()).toBe(2);
  expect(events.some((event) => event.type === 'order/intent')).toBe(true);
});

test('H3 审批被策略拒绝：零 venue，decided{rejected,policy} + action result 拒绝', async () => {
  const ask = asksOnce();
  const h = await harness({
    risk: ask.risk,
    approval: async () => approvalStamp('rejected', 'policy'),
  });
  await h.submit(call('order.place', orderArgs(), EXECUTOR_TARGET));
  await h.tick();
  const events = await h.waitFor((list) => list.some((event) => event.type === 'action/result' && (event.data as { status?: string }).status === 'rejected'));
  expect(events.find((event) => event.type === 'approval/decided')?.data)
    .toMatchObject({ outcome: 'rejected', by: 'policy' });
  expect(h.venue.calls.place).toHaveLength(0);
  expect(events.some((event) => event.type === 'order/intent')).toBe(false);
});

test('H4 / F5 人覆盖策略：decided{by:human} 为准，后到裁决不再改', async () => {
  const ask = asksOnce();
  const stamps = [approvalStamp('approved', 'human', 'human')];
  const h = await harness({
    risk: ask.risk,
    approval: async () => stamps.shift() ?? approvalStamp('rejected', 'policy'),
  });
  await h.submit(call('order.place', orderArgs(), EXECUTOR_TARGET));
  await h.tick();
  const events = await h.waitFor((list) => list.some((event) => event.type === 'fill/fill'));
  expect(events.filter((event) => event.type === 'approval/decided')).toHaveLength(1);
  expect(events.find((event) => event.type === 'approval/decided')?.data).toMatchObject({ by: 'human' });
});

test('H5 审批超时：decided{by:timeout}，不等到下一次 tick', async () => {
  const ask = asksOnce();
  const h = await harness({
    risk: ask.risk,
    approval: async () => approvalStamp('timeout', 'timeout'),
  });
  await h.submit(call('order.place', orderArgs(), EXECUTOR_TARGET));
  await h.tick();
  const events = await h.waitFor((list) => list.some((event) => event.type === 'approval/decided'));
  expect(events.find((event) => event.type === 'approval/decided')?.data).toMatchObject({ by: 'timeout' });
  expect(h.venue.calls.place).toHaveLength(0);
});

test('H6 / F2 撤回：stop 写 withdrawn，迟到裁决不再落 decided', async () => {
  const ask = asksOnce();
  let settle!: (stamp: ApprovalStamp) => void;
  const pending = new Promise<ApprovalStamp>((resolve) => { settle = resolve; });
  const h = await harness({
    risk: ask.risk,
    approval: async () => pending,
  });
  await h.submit(call('order.place', orderArgs(), EXECUTOR_TARGET));
  await h.tick();
  await h.waitFor((list) => list.some((event) => event.type === 'approval/request'));

  await h.host.stop(h.sessionId);
  const withdrawn = await h.waitFor((list) => list.some((event) => event.type === 'approval/withdrawn'));
  expect(withdrawn.find((event) => event.type === 'approval/withdrawn')?.data)
    .toMatchObject({ reason: 'stopped' });

  settle(approvalStamp('approved', 'human', 'human'));
  await new Promise<void>((resolve) => setTimeout(resolve, 20));
  expect((await h.events()).some((event) => event.type === 'approval/decided')).toBe(false);
  expect(h.venue.calls.place).toHaveLength(0);
});

test('L1 / F7 停止后迟到成交被丢弃，不改账本', async () => {
  const h = await harness();
  await h.host.stop(h.sessionId);
  const before = await h.events();
  await expect(h.appendLate({
    v: 2, type: 'fill/fill',
    data: { fillId: 'fl_late', orderId: 'co_late', qty: 1, price: 100, source: 'session' },
  })).rejects.toThrow();
  expect(await h.events()).toEqual(before);
});

test('L2 / F11 stop 时挂单先撤，终态在最后', async () => {
  let open = true;
  const cancelled: string[] = [];
  const h = await harness({
    venue: {
      place: (intent: OrderIntent) => ({
        resting: true as const, clientOrderId: intent.clientOrderId,
        accountId: intent.accountId, instrument: intent.instrument, side: intent.side,
        type: 'limit' as const, qty: intent.qty,
        price: intent.type === 'limit' ? intent.limitPrice : 0,
        filledQty: 0, createdAt: START,
      }),
      openOrders: () => open ? [{ clientOrderId: 'co_resting' }] : [],
      cancel: (_a, id) => { cancelled.push(id); open = false; return true; },
    },
  });
  await h.submit(call('order.place', orderArgs({ clientOrderId: 'co_resting' }), EXECUTOR_TARGET));
  await h.tick();
  await h.waitFor((list) => list.some((event) => event.type === 'order/ack'));
  await h.host.stop(h.sessionId);
  const types = (await h.events()).map((event) => event.type);
  expect(cancelled).toEqual(['co_resting']);
  expect(types.indexOf('order/canceled')).toBeGreaterThan(-1);
  expect(types.indexOf('order/canceled')).toBeLessThan(types.indexOf('session/stopped'));
  expect(types.at(-1)).toBe('session/stopped');
});

test('X1 prepared 崩溃：有 messageId 补 delivered；没有则同 id 重投一次', async () => {
  const prepared = {
    v: 2 as const, seq: 4, at: START, type: 'inject/prepared' as const,
    data: {
      injectionId: 'inj_1', subscriptionId: 'sub_1', agentSessionId: AGENT1,
      source: { kind: 'bars', key: 'btc' }, messageId: 'msg_inj_1', digest: 'sha256:x', text: 'x',
    },
  };
  const appended: PendingExecutorEvent[] = [];
  const followups: unknown[] = [];
  const agents = { get: () => ({ followup: (message: unknown) => followups.push(message) }) };
  const append = async (event: PendingExecutorEvent): Promise<void> => { appended.push(event); };

  await recoverInjections({ events: [prepared], append, agents: () => agents, hasMessage: async () => true });
  expect(appended.map((event) => event.type)).toEqual(['inject/delivered']);
  expect(followups).toHaveLength(0);

  appended.length = 0;
  await recoverInjections({ events: [prepared], append, agents: () => agents, hasMessage: async () => false });
  expect(appended.map((event) => event.type)).toEqual(['inject/sent', 'inject/delivered']);
  expect(appended.some((event) => event.type === 'inject/prepared')).toBe(false);
  expect(followups).toHaveLength(1);
});

test('X2 order/intent 崩溃：按 clientOrderId 回查，补状态不重发', async () => {
  const root = await mkdtemp(join(tmpdir(), 'executor-scenario-seed-'));
  roots.push(root);
  const persistence = createJsonlExecutorSessionPersistence({ root });
  const writer = await persistence.create(header('exs_x2'));
  await writer.append([
    { v: 2, seq: 1, at: START, type: 'session/created', data: { by: 'host' } },
    { v: 2, seq: 2, at: START, type: 'session/started', data: { by: 'host' } },
    {
      v: 2, seq: 3, at: START, type: 'order/intent',
      data: {
        clientOrderId: 'co_x2', status: 'intent', qty: 1, price: 100,
        instrument: { venue: 'binance', ticker: 'BTC/USDT' },
        executorId: EXEC, accountId: ACCOUNT_ID, source: 'session',
      },
    },
  ]);
  await writer.close();

  const h = await harness({
    persistence,
    sessionId: 'exs_x2',
    venue: { orderStatus: async () => ({ status: 'filled', filledQty: 1, filledNotional: 100 }) },
  });
  const events = await h.waitFor((list) => list.some((event) => event.type === 'order/filled'));
  expect(events.filter((event) => event.type === 'order/intent')).toHaveLength(1);
  expect(h.venue.calls.place).toHaveLength(0);
  expect(events.some((event) => event.type === 'fill/fill')).toBe(true);
});

test('X3 running 重启：recovered → tick{restore} → armed，只补最近一拍', async () => {
  const first = await harness();
  await first.waitFor((list) => list.some((event) => event.type === 'scheduler/armed'));
  await first.closeHost();

  const second = await harness({ persistence: first.persistence });
  const events = await second.waitFor((list) => list.some((event) => event.type === 'scheduler/armed'
    && list.some((entry) => entry.type === 'session/recovered')));
  const types = events.map((event) => event.type);
  expect(types).toContain('session/recovered');
  const tick = events.find((event) => event.type === 'scheduler/tick' && (event.data as { cause?: string }).cause === 'restore');
  expect(tick).toBeDefined();
  expect(events.filter((event) => event.type === 'scheduler/tick' && (event.data as { cause?: string }).cause === 'restore'))
    .toHaveLength(1);
  expect(types).toContain('scheduler/armed');
});

test('X4 stopped 重启：不写事件，不对账、不 arm', async () => {
  const first = await harness();
  await first.host.stop(first.sessionId);
  const before = await first.events();
  await first.closeHost();

  const second = await harness({ persistence: first.persistence });
  await new Promise<void>((resolve) => setTimeout(resolve, 30));
  expect(await second.events()).toEqual(before);
});

function restingPlace(intent: OrderIntent): unknown {
  return {
    resting: true, clientOrderId: intent.clientOrderId, accountId: intent.accountId,
    instrument: intent.instrument, side: intent.side, type: 'limit',
    qty: intent.qty, price: intent.type === 'limit' ? intent.limitPrice : 0,
    filledQty: 0, createdAt: START,
  };
}

async function reconcileWith(
  h: Harness,
  venue: VenueScript,
): Promise<readonly ExecutorEvent[]> {
  const compose = h.host.composeOf(h.sessionId);
  if (compose === undefined) throw new Error('session not attached');
  const local = fakeVenue(venue);
  await reconcileSession({
    handle: h.handle,
    append: (event) => compose.append(event),
    openTrading: async (): Promise<OpenedExecution> => ({ trading: local.trading, tradingAccount: tradingAccount() }),
    now: () => START,
  });
  return h.events();
}

test('R1 交易所多出一张单：adopt → order/adopted + resolved', async () => {
  const h = await harness();
  const events = await reconcileWith(h, { openOrders: () => [{ clientOrderId: 'ext_1' }] });
  expect(events.find((event) => event.type === 'reconcile/drift')?.data)
    .toMatchObject({ class: 'external-order', decision: 'adopt' });
  expect(events.some((event) => event.type === 'order/adopted')).toBe(true);
  expect(events.find((event) => event.type === 'reconcile/resolved')?.data)
    .toMatchObject({ decision: 'adopt' });
});

test('R2 余额差在容忍内：ignore → resolved，不改账本', async () => {
  const h = await harness({
    policies: { reconcile: { version: 1, value: { id: 'auto-review' } } },
    venue: { place: restingPlace, openOrders: () => [] },
  });
  await h.submit(call('order.place', orderArgs({ clientOrderId: 'co_local' }), EXECUTOR_TARGET));
  await h.tick();
  await h.waitFor((list) => list.some((event) => event.type === 'order/ack'));
  const events = await reconcileWith(h, { openOrders: () => [] });
  expect(events.find((event) => event.type === 'reconcile/drift')?.data)
    .toMatchObject({ class: 'missing-order', decision: 'ignore' });
  expect(events.find((event) => event.type === 'reconcile/resolved')?.data)
    .toMatchObject({ decision: 'ignore' });
  expect(events.some((event) => event.type === 'order/canceled')).toBe(false);
});

test('R3 外部单超限：先 adopt 再 halt（risk/kill-switch）', async () => {
  const h = await harness({ policies: { reconcile: { version: 1, value: { id: 'halt' } } } });
  const events = await reconcileWith(h, { openOrders: () => [{ clientOrderId: 'ext_1' }] });
  expect(events.find((event) => event.type === 'reconcile/drift')?.data)
    .toMatchObject({ decision: 'halt' });
  expect(events.some((event) => event.type === 'order/adopted')).toBe(true);
  expect(events.find((event) => event.type === 'risk/kill-switch')?.data)
    .toMatchObject({ latched: true });
});

test('R4 差异要人看：escalate → resolved{outstanding:true}', async () => {
  const h = await harness({ venue: { place: restingPlace, openOrders: () => [] } });
  await h.submit(call('order.place', orderArgs({ clientOrderId: 'co_local' }), EXECUTOR_TARGET));
  await h.tick();
  await h.waitFor((list) => list.some((event) => event.type === 'order/ack'));
  const events = await reconcileWith(h, { openOrders: () => [] });
  expect(events.find((event) => event.type === 'reconcile/drift')?.data)
    .toMatchObject({ decision: 'escalate' });
  expect(events.find((event) => event.type === 'reconcile/resolved')?.data)
    .toMatchObject({ outstanding: true });
});

test('R5 对账接口失败：reconcile/failed{retryable:true}，不 halt', async () => {
  const h = await harness();
  const events = await reconcileWith(h, { openOrders: () => { throw new Error('venue down'); } });
  expect(events.find((event) => event.type === 'reconcile/failed')?.data)
    .toMatchObject({ retryable: true });
  expect(events.some((event) => event.type === 'risk/kill-switch')).toBe(false);
  expect(events.some((event) => event.type === 'reconcile/finished')).toBe(true);
});

test('F6 agent 订整本日志被拒：会话事件不能借订阅日志推给 agent', async () => {
  const h = await harness();
  const request = call('subscribe', { kind: 'exec-journal', key: { sessionId: 'exs_scenario', fromSeq: 1 } }, COMPOSE);
  await h.submit(request);
  await h.tick();
  const events = await h.waitFor((list) => list.some((event) =>
    event.type === 'action/result' && (event.data as { actionId?: string }).actionId === request.actionId));
  const result = events.find((event) => event.type === 'action/result'
    && (event.data as { actionId?: string }).actionId === request.actionId);
  expect(result?.data).toMatchObject({ status: 'rejected' });
  expect(String((result?.data as { data?: { error?: string } }).data?.error)).toContain('executor.snapshot');
  expect(h.requests).toHaveLength(0);
  expect(h.followups).toEqual([]);
});

test('F7 agent 订高频行情被拒：盘口一帧都不投，也不开上游', async () => {
  const h = await harness();
  const request = call('subscribe', {
    kind: 'orderbook',
    key: { venue: 'binance', family: 'perp', symbol: 'NVDAUSDT', timeframe: '1m', contract: { settle: 'USDT', margin: 'linear' } },
  }, COMPOSE);
  await h.submit(request);
  await h.tick();
  const events = await h.waitFor((list) => list.some((event) =>
    event.type === 'action/result' && (event.data as { actionId?: string }).actionId === request.actionId));
  const result = events.find((event) => event.type === 'action/result'
    && (event.data as { actionId?: string }).actionId === request.actionId);
  expect(result?.data).toMatchObject({ status: 'rejected' });
  expect(String((result?.data as { data?: { error?: string } }).data?.error)).toContain('bars');
  expect(h.requests).toHaveLength(0);
  expect(h.followups).toEqual([]);
});

function executionProvider(h: Harness): ReturnType<typeof createExecutorDatasets>[number] {
  const provider = createExecutorDatasets({
    sessionsFor: async () => { throw new Error('execution-events 不使用 API 读面'); },
    watchAppend: (_workspace, sessionId, listener) => h.host.watchAppend(sessionId, listener),
  }).find((one) => one.id === SESSION_EXECUTION_EVENTS_DATASET_ID);
  if (provider === undefined) throw new Error('execution-events dataset missing');
  return provider;
}

function listen(provider: ReturnType<typeof createExecutorDatasets>[number], params: Record<string, unknown>): {
  readonly hints: SessionExecutionEventHint[];
  readonly stop: () => void;
} {
  const hints: SessionExecutionEventHint[] = [];
  const subscription = provider.subscribe!({
    params,
    workspace: 'ws',
    minIntervalMs: 0,
    signal: new AbortController().signal,
  } as never, (data) => hints.push(data as SessionExecutionEventHint));
  return { hints, stop: () => subscription.stop() };
}

const waitHints = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 150));

test('M1 执行事件：成交合并成一条 fill 提示，intent/ack 不产生提示', async () => {
  const h = await harness();
  const listening = listen(executionProvider(h), { sessionId: h.sessionId });
  await h.submit(call('order.place', orderArgs({ clientOrderId: 'co_m1' }), EXECUTOR_TARGET));
  await h.tick();
  await h.waitFor((list) => list.some((event) => event.type === 'fill/fill'));
  await waitHints();

  expect(listening.hints).toHaveLength(1);
  expect(listening.hints[0]).toMatchObject({
    eventType: 'fill/fill',
    clientOrderId: 'co_m1',
    accountId: ACCOUNT_ID,
    executorId: EXEC,
    instrument: { venue: 'binance', ticker: 'BTC/USDT' },
  });
  expect(listening.hints[0]?.fillId).toEqual(expect.any(String));
  // 日志里 intent/ack 都在，但没有变成提示。
  expect((await h.types()).filter((type) => type === 'order/intent')).toHaveLength(1);
  expect((await h.types()).filter((type) => type === 'order/ack').length).toBeGreaterThan(0);
  listening.stop();
});

test('M1 全链路：agent 订阅 dataset，成交后收到 inject 提示', async () => {
  let planner: ((request: MuxOpenRequest) => Promise<{
    open(sink: MuxOpenRequest['sink']): Promise<{ stop(): void }>;
  }>) | undefined;
  const h = await harness({
    openSubscription: async (request) => {
      if (planner === undefined) throw new Error('planner missing');
      const plan = await planner(request);
      const handle = await plan.open(request.sink);
      return { stop: () => handle.stop() };
    },
  });
  const provider = executionProvider(h);
  const hub = {
    async subscribe(
      dataset: string,
      params: Record<string, unknown>,
      workspace: string,
      sink: { push(event: { data: unknown }): boolean },
    ) {
      const subscription = provider.subscribe!(
        { params, workspace, minIntervalMs: 0, signal: new AbortController().signal } as never,
        (data) => { sink.push({ data }); },
      );
      return { key: dataset, stop: () => subscription.stop(), refresh: () => undefined };
    },
    refresh: () => undefined,
  };
  planner = createDatasetPlanner({
    hub: hub as never,
    providerOf: (id) => id === SESSION_EXECUTION_EVENTS_DATASET_ID ? provider : undefined,
    workspaceOf: () => 'ws',
  }) as never;

  const subscribe = call('subscribe', {
    kind: 'dataset',
    key: { dataset: SESSION_EXECUTION_EVENTS_DATASET_ID, params: { sessionId: h.sessionId } },
  }, COMPOSE);
  await h.submit(subscribe);
  await h.tick();
  await h.waitFor((list) => list.some((event) => event.type === 'action/result'
    && (event.data as { actionId?: string }).actionId === subscribe.actionId));

  await h.submit(call('order.place', orderArgs({ clientOrderId: 'co_chain' }), EXECUTOR_TARGET));
  await h.tick();
  await h.waitFor((list) => list.some((event) => event.type === 'inject/delivered'));

  expect(h.followups).toHaveLength(1);
  expect(h.followups[0]?.text).toContain('session-execution-events');
  const prepared = (await h.events()).find((event) => event.type === 'inject/prepared');
  expect(prepared?.data).toMatchObject({
    agentSessionId: AGENT1,
    source: { kind: 'dataset' },
  });
});

test('M1 账户过滤、无回放与 adopted 归因', async () => {
  const h = await harness();
  // 先发生一笔成交，再订阅：不补历史。
  await h.submit(call('order.place', orderArgs({ clientOrderId: 'co_before' }), EXECUTOR_TARGET));
  await h.tick();
  await h.waitFor((list) => list.some((event) => event.type === 'fill/fill'));

  const all = listen(executionProvider(h), { sessionId: h.sessionId });
  const other = listen(executionProvider(h), { sessionId: h.sessionId, accountId: 'acc-other' });
  await waitHints();
  expect(all.hints).toHaveLength(0);
  expect(other.hints).toHaveLength(0);

  // 外部单采纳：带归属，账户订阅收得到。
  await reconcileWith(h, { openOrders: () => [{ clientOrderId: 'ext_m1' }] });
  await waitHints();
  const adopted = all.hints.find((hint) => hint.eventType === 'order/adopted');
  expect(adopted).toMatchObject({
    clientOrderId: 'ext_m1',
    accountId: ACCOUNT_ID,
    executorId: EXEC,
  });
  expect(other.hints.some((hint) => hint.eventType === 'order/adopted')).toBe(false);
  all.stop();
  other.stop();
});

test('M1 缺失会话静默；stop 后不再提示', async () => {
  const h = await harness();
  const missing = listen(executionProvider(h), { sessionId: 'es_missing' });
  await waitHints();
  expect(missing.hints).toHaveLength(0);
  missing.stop();

  const listening = listen(executionProvider(h), { sessionId: h.sessionId });
  listening.stop();
  await h.submit(call('order.place', orderArgs({ clientOrderId: 'co_after_stop' }), EXECUTOR_TARGET));
  await h.tick();
  await h.waitFor((list) => list.some((event) => event.type === 'fill/fill'));
  await waitHints();
  expect(listening.hints).toHaveLength(0);
});
