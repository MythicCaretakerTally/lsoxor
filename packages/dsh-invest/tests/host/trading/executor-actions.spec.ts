// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it, vi } from 'vitest';
import { createActionRegistry } from '../../../src/shared/actions/registry.ts';
import type { ActionCall } from 'dsh-invest-executor';
import type { ExecutorSessionApi } from 'dsh-invest-executor-api';
import { registerExecutorBridgeActions } from '../../../src/host/trading/executor-actions.ts';


function apiOf() {
  const calls: string[] = [];
  const submitted: ActionCall[] = [];
  const created: unknown[] = [];
  const api: ExecutorSessionApi = {
    async snapshot(id) {
      calls.push(`snapshot:${id}`);
      return {
        executorSessionId: id,
        actions: [{
          name: 'order.place', owner: 'executor', actionId: 'order.place:x',
          target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1' },
          available: true, inputSchema: { type: 'object', properties: { instrument: {}, side: {}, qty: {} } },
        }],
        inbox: [
          { actionId: 'act-1', name: 'order.place', target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1' }, status: 'pending' },
          { actionId: 'act-0', name: 'order.place', target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1' }, status: 'settled' },
        ],
      } as never;
    },
    async submit(_id, call) { submitted.push(call); calls.push(`submit:${call.actionId}`); return { ok: true, actionId: call.actionId, status: 'queued' }; },
    async *eventStream() {},
    async history() { return {} as never; },
    async *journal() {},
    async list() { calls.push('list'); return [{ executorSessionId: 'es_1', createdAt: 1, lastSeq: 2 }]; },
    async create(input) { created.push(input); calls.push('create'); return { executorSessionId: 'es_1' } as never; },
    async stop() { calls.push('stop'); return true; },
  };
  return { api, calls, submitted, created };
}

it('exposes list/actions/inbox/create/submit/control through the same API', async () => {
  const { api, calls, submitted, created } = apiOf();
  const registry = createActionRegistry();
  const dispose = registerExecutorBridgeActions(registry, async () => api);
  expect(registry.list().map((action) => action.name)).toEqual([
    'executor.sessions', 'executor.snapshot', 'executor.actions', 'executor.inbox',
    'executor.events', 'executor.paths', 'executor.market', 'executor.order_form', 'executor.create', 'executor.submit',
    'executor.subscribe', 'executor.unsubscribe', 'executor.link', 'executor.unlink', 'executor.reconcile', 'executor.stop',
  ]);

  expect(await registry.get('executor.sessions')!.run({})).toEqual([{ executorSessionId: 'es_1', createdAt: 1, lastSeq: 2 }]);
  expect(await registry.get('executor.actions')!.run({ executorSessionId: 'es_1' })).toHaveLength(1);
  expect(await registry.get('executor.inbox')!.run({ executorSessionId: 'es_1' }))
    .toMatchObject({ items: [{ actionId: 'act-1' }], total: 1, status: 'pending' });

  await registry.get('executor.create')!.run({
    accounts: [{
      executorId: 'paper:binance:linear-usdt', pluginId: 'binance', kind: 'perp', mode: 'paper',
      venue: 'binance', accountId: 'a1', accountRef: 'paper:es_1:a1',
    }],
  }, { sessionId: 'agent-1' });
  expect(created[0]).toMatchObject({ agentSessionId: 'agent-1' });
  // 建完自动打开它的整页：动作把「该展示哪一页」声明成 reveal，代理负责推送。
  expect(registry.get('executor.create')!.reveal?.({ executorSessionId: 'es_9', title: '会话九' }))
    .toEqual({ kind: 'executor-session', params: { executorSessionId: 'es_9' }, title: '会话九' });

  const submittedReply = await registry.get('executor.submit')!.run({
    executorSessionId: 'es_1',
    name: 'order.place',
    target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1' },
    args: { instrument: 'BTCUSDT' },
  }, { sessionId: 'agent-1' });
  expect(submittedReply).toMatchObject({ ok: true, status: 'queued' });
  expect(submitted[0]).toMatchObject({
    name: 'order.place', actor: 'agent', agentSessionId: 'agent-1', admission: 'next-step',
    target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1' },
  });

  expect(await registry.get('executor.stop')!.run({ executorSessionId: 'es_1' })).toEqual({ ok: true });
  expect(calls).toContain('stop');
  dispose();
  expect(registry.get('executor.sessions')).toBeUndefined();
});

it('carries the calling agent session when it declares a subscription', async () => {
  const { api, submitted } = apiOf();
  const registry = createActionRegistry();
  registerExecutorBridgeActions(registry, async () => api);
  await registry.get('executor.submit')!.run({
    executorSessionId: 'es_1',
    name: 'subscribe',
    target: { kind: 'compose' },
    args: { kind: 'bars', key: { venue: 'binance', symbol: 'BTCUSDT', timeframe: '1m' } },
  }, { sessionId: 'agent-1' });
  expect(submitted[0]).toMatchObject({
    name: 'subscribe', actor: 'agent', agentSessionId: 'agent-1', target: { kind: 'compose' },
  });

  // 显式给的会话优先；agent 调用没有任何 session 归属时当场拒绝，不写进日志。
  await registry.get('executor.submit')!.run({
    executorSessionId: 'es_1', name: 'subscribe', target: { kind: 'compose' },
    agentSessionId: 'agent-9', args: { kind: 'bars', key: {} },
  }, { sessionId: 'agent-1' });
  expect(submitted[1]).toMatchObject({ agentSessionId: 'agent-9' });
  await expect(registry.get('executor.submit')!.run({
    executorSessionId: 'es_1', name: 'subscribe', target: { kind: 'compose' }, args: { kind: 'bars', key: {} },
  })).rejects.toThrow('agentSessionId is required for actor agent');
});

it('subscribes / unsubscribes through the compose action in one call', async () => {
  const { api, submitted } = apiOf();
  const registry = createActionRegistry();
  registerExecutorBridgeActions(registry, async () => api);
  await registry.get('executor.subscribe')!.run({
    executorSessionId: 'es_1',
    kind: 'alerts',
    key: { alertId: 'alert-1' },
  }, { sessionId: 'agent-1' });
  expect(submitted[0]).toMatchObject({
    name: 'subscribe', actor: 'agent', agentSessionId: 'agent-1', target: { kind: 'compose' },
    args: { kind: 'alerts', key: { alertId: 'alert-1' } },
  });
  await registry.get('executor.unsubscribe')!.run({
    executorSessionId: 'es_1',
    subscriptionId: 'sub_1',
  }, { sessionId: 'agent-1' });
  expect(submitted[1]).toMatchObject({
    name: 'unsubscribe', actor: 'agent', agentSessionId: 'agent-1', target: { kind: 'compose' },
    args: { subscriptionId: 'sub_1' },
  });
  await expect(registry.get('executor.subscribe')!.run({
    executorSessionId: 'es_1', kind: 'alerts', key: {},
  })).rejects.toThrow('agentSessionId is required');
});

it('links the calling session by default and brings its page to the front', async () => {
  const linked: Array<[string, string]> = [];
  const { api } = apiOf();
  const registry = createActionRegistry();
  registerExecutorBridgeActions(registry, async () => ({
    ...api,
    async link(id: string, agentSessionId: string) { linked.push([id, agentSessionId]); return true; },
  }));
  const action = registry.get('executor.link')!;
  const reply = await action.run({ executorSessionId: 'es_1' }, { sessionId: 'agent-9' });
  expect(linked).toEqual([['es_1', 'agent-9']]);
  // 结果里带 id：reveal 才能把这一页压进页面栈，用户才看得到标题末尾的连接状态。
  expect(reply).toEqual({ ok: true, executorSessionId: 'es_1' });
  expect(action.reveal?.(reply)).toEqual({ kind: 'executor-session', params: { executorSessionId: 'es_1' } });
  // 显式给的会话优先（人在替另一个会话连接）。
  await action.run({ executorSessionId: 'es_1', agentSessionId: 'agent-other' }, { sessionId: 'agent-9' });
  expect(linked[1]).toEqual(['es_1', 'agent-other']);
  // 既没给、调用方也没有会话：如实报错，不去猜。
  await expect(action.run({ executorSessionId: 'es_1' }, {}))
    .rejects.toThrow('agentSessionId is required');
  expect(linked).toHaveLength(2);
});

it('treats an already-linked session as connected instead of failing the link', async () => {
  const { api } = apiOf();
  const registry = createActionRegistry();
  registerExecutorBridgeActions(registry, async () => ({
    ...api,
    async link() { return false; },
    async snapshot(id: string) {
      return { executorSessionId: id, title: 'BTC 网格', link: { status: 'linked', sessionIds: ['agent-1'] } } as never;
    },
  }));
  expect(await registry.get('executor.link')!.run({ executorSessionId: 'es_1' }, { sessionId: 'agent-1' }))
    .toEqual({ ok: true, executorSessionId: 'es_1', alreadyLinked: true, title: 'BTC 网格' });
  // 连在别的会话上就不是「已经连着」：不能谎报成功。
  expect(await registry.get('executor.link')!.run({ executorSessionId: 'es_1' }, { sessionId: 'agent-2' }))
    .toEqual({ ok: false, executorSessionId: 'es_1' });
});

it('treats the second agent as already linked when it is in sessionIds', async () => {
  const { api } = apiOf();
  const registry = createActionRegistry();
  registerExecutorBridgeActions(registry, async () => ({
    ...api,
    async link() { return false; },
    async snapshot(id: string) {
      return { executorSessionId: id, link: { status: 'linked', sessionIds: ['agent-1', 'agent-2'] } } as never;
    },
  }));
  expect(await registry.get('executor.link')!.run({ executorSessionId: 'es_1' }, { sessionId: 'agent-2' }))
    .toEqual({ ok: true, executorSessionId: 'es_1', alreadyLinked: true });
});

it('rejects a missing target before the API is touched', async () => {
  const registry = createActionRegistry();
  registerExecutorBridgeActions(registry, async () => { throw new Error('should not be called'); });
  await expect(registry.get('executor.submit')!.run({ executorSessionId: 'es_1', name: 'order.place' }))
    .rejects.toThrow('target must be an object');
});

it('动作自带成功形状、示例与失败码，view_action 不用跑一次才知道', async () => {
  const registry = createActionRegistry();
  const { api } = apiOf();
  const off = registerExecutorBridgeActions(registry, async () => api);
  try {
    const submit = registry.list().find((action) => action.name === 'executor.submit')!;
    expect(submit.examples?.[0]).toMatchObject({ name: 'order.place' });
    expect(submit.returns).toMatchObject({ type: 'object' });
    expect(submit.errors).toContain('blocked-session');
    /* 参数里的关键字段要带说明：target 与 args 是 agent 最容易猜错的两处。 */
    const args = submit.args as Record<string, any>;
    expect(args.properties.name.description).toBeTruthy();
    expect(args.properties.target.properties.kind.enum).toEqual(['executor', 'compose']);
    expect(args.properties.args.description).toBeTruthy();
  } finally { off(); }
});

it('默认精简视图，按 include/detail 渐进放大', async () => {
  const { api } = apiOf();
  const registry = createActionRegistry();
  registerExecutorBridgeActions(registry, async () => api);

  const compact = await registry.get('executor.snapshot')!.run({ executorSessionId: 'es_1' }) as Record<string, unknown>;
  expect(compact.executorSessionId).toBe('es_1');
  expect(compact.actions).toBeUndefined();
  expect(compact.activity).toBeUndefined();
  expect(compact.turns).toBeUndefined();
  expect(compact.counts).toMatchObject({ actions: 1, inbox: 2, accounts: 0, executors: 0, positions: 0 });

  const withActions = await registry.get('executor.snapshot')!.run({
    executorSessionId: 'es_1', include: ['actions'],
  }) as Record<string, unknown>;
  expect(withActions.actions).toHaveLength(1);

  const full = await registry.get('executor.snapshot')!.run({
    executorSessionId: 'es_1', detail: 'full',
  }) as Record<string, unknown>;
  expect(full.actions).toHaveLength(1);

  const list = await registry.get('executor.actions')!.run({ executorSessionId: 'es_1' }) as Array<Record<string, unknown>>;
  expect(list[0]).toMatchObject({ name: 'order.place', owner: 'executor' });
  expect(list[0]).not.toHaveProperty('inputSchema');

  const one = await registry.get('executor.actions')!.run({ executorSessionId: 'es_1', name: 'order.place' }) as Record<string, unknown>;
  expect(one).toHaveProperty('inputSchema');
});

it('执行会话视图:positions 也按 limit 取尾页,include 才给全量', async () => {
  const { api } = apiOf();
  const registry = createActionRegistry();
  registerExecutorBridgeActions(registry, async () => ({
    ...api,
    async snapshot(id: string) {
      return {
        executorSessionId: id,
        accounts: [{ accountId: 'a1' }],
        executors: [{ executorId: 'paper:binance:linear-usdt' }],
        positions: [0, 1, 2].map((index) => ({ accountId: 'a1', instrument: { venue: 'binance', ticker: `T${index}` } })),
        actions: [], inbox: [], orders: [], fills: [], approvals: [], reconcile: [],
        subscriptions: [], injects: [], attention: [], activity: [], turns: [],
      } as never;
    },
  }));

  const page = await registry.get('executor.snapshot')!.run({ executorSessionId: 'es_1', limit: 2 }) as Record<string, unknown>;
  expect((page['positions'] as unknown[])).toHaveLength(2);
  expect((page['counts'] as Record<string, number>)['positions']).toBe(3);

  const all = await registry.get('executor.snapshot')!.run({
    executorSessionId: 'es_1', limit: 2, include: ['positions'],
  }) as Record<string, unknown>;
  expect((all['positions'] as unknown[])).toHaveLength(3);
});

it('executor.inbox:默认 pending 尾页 20,limit 收窄,detail 放大', async () => {
  const { api } = apiOf();
  const registry = createActionRegistry();
  registerExecutorBridgeActions(registry, async () => ({
    ...api,
    async snapshot(id: string) {
      return {
        executorSessionId: id,
        inbox: [
          { actionId: 'a', name: 'order.place', status: 'pending', target: { kind: 'executor' }, mode: 'paper', kind: 'perp', time: 1 },
          { actionId: 'b', name: 'order.place', status: 'pending', target: { kind: 'executor' }, mode: 'paper', kind: 'perp', time: 2 },
          { actionId: 'c', name: 'order.place', status: 'settled', target: { kind: 'executor' }, mode: 'paper', kind: 'perp', time: 3 },
        ],
      } as never;
    },
  }));

  const pending = await registry.get('executor.inbox')!.run({ executorSessionId: 'es_1' }) as {
    items: Array<Record<string, unknown>>; total: number;
  };
  expect(pending.total).toBe(2);
  expect(pending.items.map((one) => one['actionId'])).toEqual(['a', 'b']);
  expect(pending.items[0]).not.toHaveProperty('target');
  expect(pending.items[0]).toMatchObject({ mode: 'paper', kind: 'perp', time: 1 });

  const tail = await registry.get('executor.inbox')!.run({ executorSessionId: 'es_1', limit: 1 }) as {
    items: Array<Record<string, unknown>>;
  };
  expect(tail.items.map((one) => one['actionId'])).toEqual(['b']);

  const full = await registry.get('executor.inbox')!.run({ executorSessionId: 'es_1', detail: 'full' }) as {
    items: Array<Record<string, unknown>>;
  };
  expect(full.items[0]).toHaveProperty('target');

  const settled = await registry.get('executor.inbox')!.run({ executorSessionId: 'es_1', status: 'settled' }) as {
    items: Array<Record<string, unknown>>; total: number;
  };
  expect(settled.total).toBe(1);
  expect(settled.items[0]?.['actionId']).toBe('c');
});

it('读诊断事件、落盘路径与市场规格', async () => {
  const { api } = apiOf();
  const seen: unknown[] = [];
  const registry = createActionRegistry();
  registerExecutorBridgeActions(registry, async () => ({
    ...api,
    async events(id: string, request: unknown) { seen.push({ id, request }); return { executorSessionId: id, asOfSeq: 0, firstSeq: 0, lastSeq: 0, events: [] }; },
    async paths(id: string) { return { executorSessionId: id, sqlite: `/tmp/${id}/session.sqlite` }; },
    async inspectMarket(id: string, input: unknown) { return { executorSessionId: id, price: { last: 47_000 }, spec: { minNotional: 50 }, input }; },
  }));

  await registry.get('executor.events')!.run({
    executorSessionId: 'es_1', limit: 20, types: ['order/*', 7], includeData: false,
  });
  expect(seen[0]).toMatchObject({
    id: 'es_1',
    request: { limit: 20, types: ['order/*'], includeData: false },
  });

  // 默认:尾页 20 条、不带 data;显式 includeData:true 才放大。
  await registry.get('executor.events')!.run({ executorSessionId: 'es_1' });
  expect(seen[1]).toMatchObject({ request: { limit: 20, includeData: false } });
  await registry.get('executor.events')!.run({ executorSessionId: 'es_1', includeData: true });
  expect(seen[2]).toMatchObject({ request: { includeData: true } });

  expect(await registry.get('executor.paths')!.run({ executorSessionId: 'es_1' }))
    .toMatchObject({ sqlite: '/tmp/es_1/session.sqlite' });

  expect(await registry.get('executor.market')!.run({
    executorSessionId: 'es_1',
    instrument: { venue: 'binance', ticker: 'BTC/USDT', market: 'linear-usdt' },
  })).toMatchObject({ price: { last: 47_000 }, spec: { minNotional: 50 } });
  await expect(registry.get('executor.market')!.run({
    executorSessionId: 'es_1', instrument: { venue: 'binance' },
  })).rejects.toThrow('instrument.ticker');
});
