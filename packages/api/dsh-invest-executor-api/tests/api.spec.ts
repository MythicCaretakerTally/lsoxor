// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { apiOf, viewOf, event, listing, header, liveHeader, BASE, PERP, bridgeOf, recordOf, sourceWith } from './fixtures.ts';
import type { ExecutorSessionRecord } from '../src/source.ts';
import { createExecutorSessionApi } from '../src/api.ts';
import { projectExecutorSession } from 'dsh-invest-executor-session-projection';
import { createExecutorSessionView } from '../src/view.ts';
it('serializes exactly the documented wire keys and no removed status', () => {
  const view = viewOf(BASE);
  expect(Object.keys(view).sort()).toEqual([
    'accounts', 'actions', 'activity', 'approvals', 'asOfSeq', 'attention', 'clock',
    'connectivity', 'executorSessionId', 'executors', 'fills', 'history', 'inbox', 'injects',
    'link', 'orders', 'portfolio', 'positions', 'reconcile', 'status',
    'subscriptions', 'title', 'turns',
  ]);
  expect(JSON.parse(JSON.stringify(view))).toEqual(view);
  expect(view.status).toBe('running');
  expect(view.link).toEqual({ status: 'linked', sessionIds: ['agent-1'] });
  expect(view.clock).toMatchObject({ status: 'running', nextAt: 61_000, scheduleKind: 'every' });
});

it('derives approval targets and inbox rows from action calls', () => {
  const view = viewOf([
    ...BASE,
    event(10, 'action/call', {
      actionId: 'act-1', name: 'order.place', actor: 'agent', admission: 'next-step',
      target: { kind: 'executor', executorId: PERP, accountId: 'a-perp' },
      args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', qty: 1, price: 50 },
      agentSessionId: 'agent-1',
    }),
    event(11, 'approval/request', { approvalId: 'act-1', actionId: 'act-1', policyId: 'human-approval', dueAt: 5_000 }),
  ]);
  expect(view.inbox[0]).toMatchObject({ actionId: 'act-1', status: 'pending', actor: 'agent', mode: 'paper' });
  expect(view.approvals[0]).toMatchObject({
    actionId: 'act-1',
    policy: 'human-approval',
    target: { kind: 'executor', executorId: PERP, accountId: 'a-perp' },
    orderView: { clientOrderId: 'act-1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', qty: '1' },
  });
});

it('maps reconcile rows with their account attribution and decision', () => {
  const view = viewOf([
    ...BASE,
    event(10, 'reconcile/started', { reconcileId: 'rec_1', round: 1, cause: 'periodic', scope: 'account', executorId: PERP, accountId: 'a-perp' }),
    event(11, 'reconcile/drift', {
      driftId: 'd1', class: 'external-order', policyId: 'record', decision: 'escalate',
      field: 'open-order', local: 'missing', venue: 'venue-1', executorId: PERP, accountId: 'a-perp',
    }),
    event(12, 'reconcile/resolved', { driftId: 'd1', decision: 'escalate', policyId: 'record', by: 'policy', outstanding: true }),
  ]);
  expect(view.reconcile[0]).toMatchObject({
    driftId: 'd1', status: 'resolved', decision: 'escalate', policyId: 'record',
    executorId: PERP, accountId: 'a-perp', outstanding: true,
    driftClass: 'external-order', detectedAt: 1_011,
  });
  expect(view.reconcile[0]?.diff[0]).toEqual({ field: 'open-order', local: 'missing', external: 'venue-1' });
});

it('projects subscriptions and injects from actions and inject events', () => {
  const view = viewOf([
    ...BASE,
    event(10, 'action/call', {
      actionId: 'act-sub', name: 'subscribe', actor: 'agent', admission: 'inject',
      target: { kind: 'compose' }, args: { kind: 'bars', key: { symbol: 'BTCUSDT' } },
      agentSessionId: 'agent-1',
    }),
    event(11, 'action/result', { actionId: 'act-sub', status: 'accepted', data: { subscriptionId: 'sub_1' } }),
    event(12, 'inject/prepared', {
      injectionId: 'inj_1', subscriptionId: 'sub_1', agentSessionId: 'agent-1',
      source: { kind: 'bars', key: 'BTCUSDT' }, messageId: 'msg_inj_1', digest: 'sha256:x', text: 'hello',
    }),
    event(13, 'inject/sent', { injectionId: 'inj_1', at: 1_013 }),
    event(14, 'inject/delivered', { injectionId: 'inj_1', agentSeq: 2 }),
  ]);
  expect(view.subscriptions[0]).toMatchObject({ subscriptionId: 'sub_1', agentSessionId: 'agent-1', kind: 'bars', status: 'open' });
  expect(view.injects[0]).toMatchObject({ injectionId: 'inj_1', status: 'delivered', agentSeq: 2 });
});

it('同一 action 的重复审批只展示最新一条，过期请求不算待审批', () => {
  const view = viewOf([
    ...BASE,
    event(10, 'action/call', {
      actionId: 'act-1', name: 'order.place', actor: 'agent', admission: 'next-step',
      target: { kind: 'executor', executorId: PERP, accountId: 'a-perp' },
      args: { instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', qty: 1, price: 50 },
      agentSessionId: 'agent-1',
    }),
    event(11, 'approval/request', { approvalId: 'act-1@cy_1', actionId: 'act-1', policyId: 'human', dueAt: 1_500 }),
    event(12, 'approval/request', { approvalId: 'act-1@cy_2', actionId: 'act-1', policyId: 'human', dueAt: 2_500 }),
  ]);
  expect(view.approvals).toHaveLength(1);
  expect(view.approvals[0]).toMatchObject({ remainingMs: 500, policy: 'human' });
  expect(view.portfolio.pendingApprovals).toBe(1);
  expect(view.attention.filter((row) => row.kind === 'approval').map((row) => row.id)).toEqual(['act-1@cy_2']);

  const expired = viewOf([
    ...BASE,
    event(10, 'action/call', {
      actionId: 'act-1', name: 'order.place', actor: 'agent', admission: 'next-step',
      target: { kind: 'executor', executorId: PERP, accountId: 'a-perp' },
      args: { instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', qty: 1, price: 50 },
    }),
    event(11, 'approval/request', { approvalId: 'act-1@cy_1', actionId: 'act-1', policyId: 'human', dueAt: 1_500 }),
  ]);
  expect(expired.approvals).toEqual([]);
  expect(expired.portfolio.pendingApprovals).toBe(0);
});

it('folds the four lifecycle states and refuses an unknown event', async () => {
  const api = apiOf([...BASE, event(10, 'session/stopped', { reason: 'user' })]);
  expect((await api.snapshot('exs_1')).status).toBe('stopped');
  await expect(api.snapshot('missing')).rejects.toMatchObject({ code: 'not-found' });
});

it('reads through an async lastSeq and picks up appended events', async () => {
  const events = [...BASE];
  const record: ExecutorSessionRecord = {
    ...recordOf(events),
    lastSeq: async () => events.at(-1)?.seq ?? 0,
  };
  const api = createExecutorSessionApi({
    bridge: bridgeOf(),
    sessions: sourceWith(record),
    now: () => 2_000,
  });
  expect((await api.snapshot('exs_1')).activity.map((entry) => entry.seq)).not.toContain(11);

  events.push(event(11, 'scheduler/tick', { at: 2_000, scheduledAt: 2_000, cause: 'schedule', evaluated: 0, fired: 0 }));
  const next = await api.snapshot('exs_1');
  expect(next.activity.map((entry) => entry.seq)).toContain(11);
});

it('keeps the clock and book fields the chat renders', async () => {
  const api = apiOf([
    ...BASE,
    event(11, 'scheduler/tick', {
      at: 61_000, scheduledAt: 61_000, cause: 'bar', evaluated: 3, fired: 2, nextAt: 121_000,
    }),
    event(12, 'cycle/start', {
      cycleId: 'cy_1', stimulus: { kind: 'clock', cause: 'bar', at: 61_000, scheduledAt: 61_000, tickSeq: 1 },
    }),
    event(13, 'book/snapshot', {
      executorId: PERP, accountId: 'a-perp', source: 'venue',
      balances: { currency: 'USDT', cash: 10_000, equity: 10_050 }, positions: [{ instrument: { venue: 'binance', ticker: 'BTCUSDT' } }],
    }),
    { ...event(14, 'plugin:executor-state', { executorId: PERP, state: { cash: 10_000 } }), ignorable: true as const },
    event(15, 'order/partial', { clientOrderId: 'c1', filledQty: 2 }),
  ]);
  const view = await api.snapshot('exs_1');
  /* 原始通道保留 plugin: 记录（投影忽略它）；是否画由对话层决定。 */
  expect(view.activity.map((entry) => entry.type)).toContain('plugin:executor-state');
  expect(view.activity.find((entry) => entry.type === 'scheduler/tick')?.data)
    .toMatchObject({ evaluated: 3, fired: 2 });
  expect(view.activity.find((entry) => entry.type === 'cycle/start')?.data)
    .toMatchObject({ stimulus: { cause: 'bar', tickSeq: 1 } });
  expect(view.activity.find((entry) => entry.type === 'book/snapshot')?.data)
    .toMatchObject({ balances: { currency: 'USDT', equity: 10_050 } });
  expect(view.activity.find((entry) => entry.type === 'order/partial')?.data)
    .toMatchObject({ filledQty: 2 });
});

it('pages history on cycle boundaries and journals open turns', async () => {
  const events = [
    ...BASE,
    event(10, 'scheduler/tick', { at: 61_000, scheduledAt: 61_000, cause: 'schedule', evaluated: 1, fired: 1 }),
    event(11, 'cycle/start', { cycleId: 'c1', stimulus: { kind: 'schedule' } }),
    event(12, 'action/call', {
      actionId: 'act-1', name: 'order.place', actor: 'agent', admission: 'next-step',
      target: { kind: 'executor', executorId: PERP, accountId: 'a-perp' }, args: {}, agentSessionId: 'agent-1',
    }),
  ];
  const api = apiOf(events);
  const page = await api.history('exs_1', { beforeSeq: 100, minEvents: 1, minTurns: 1 });
  expect(page.activity.map((entry) => entry.type)).toContain('cycle/start');
  const snapshot = await api.snapshot('exs_1');
  expect(snapshot.turns).toHaveLength(1);
  expect(snapshot.turns?.[0]).toMatchObject({ turn: 1, anchorSeq: 10, status: 'open' });

  const frames: unknown[] = [];
  for await (const frame of api.journal('exs_1')) frames.push(frame);
  expect((frames[0] as { type: string }).type).toBe('opened');
  expect((frames[0] as { chatBaseline: { openTurn: unknown } }).chatBaseline.openTurn).not.toBeNull();
});

it('carries the cycle closer step count and end time into the turn list', async () => {
  const events = [
    ...BASE,
    event(20, 'scheduler/tick', { at: 1_020, scheduledAt: 1_020, cause: 'schedule', evaluated: 1, fired: 1 }),
    event(21, 'cycle/start', { cycleId: 'c1', stimulus: { kind: 'schedule' } }),
    event(22, 'cycle/end', { cycleId: 'c1', reason: 'completed', counts: { steps: 2, evaluated: 1, fired: 1 } }),
  ];
  const snapshot = await apiOf(events).snapshot('exs_1');
  expect(snapshot.turns).toEqual([expect.objectContaining({
    turn: 1, status: 'closed', steps: 2, endTime: 1_022,
  })]);
});

it('streams a replace frame and reports bad fromSeq', async () => {
  const api = apiOf(BASE);
  const frames: unknown[] = [];
  for await (const frame of api.eventStream('exs_1')) frames.push(frame);
  expect(frames).toHaveLength(1);
  expect((frames[0] as { type: string }).type).toBe('view/replace');
  await expect(async () => {
    for await (const _frame of api.eventStream('exs_1', -1)) { /* drain */ }
  }).rejects.toMatchObject({ code: 'bad-from-seq' });
});

it('streams a patch instead of a full replace once the log grows', async () => {
  const events = [...BASE];
  const record = recordOf(events);
  const api = createExecutorSessionApi({
    bridge: bridgeOf(),
    sessions: { get: async () => record },
    now: () => 2_000,
    live: true,
    pollMs: 1,
  });
  const iterator = api.eventStream('exs_1')[Symbol.asyncIterator]();
  const first = await iterator.next();
  expect((first.value as { type: string }).type).toBe('view/replace');

  events.push(event(11, 'title/title', { title: 'new title' }));
  const second = await iterator.next();
  expect((second.value as { type: string }).type).toBe('view/patch');
  expect((second.value as { patch: { title?: string } }).patch.title).toBe('new title');
  expect((second.value as { patch: { activity?: unknown } }).patch.activity).toBeDefined();
  await iterator.return?.();
});

it('keeps the last known nextAt so the footer countdown survives a tick', () => {
  const withNextAt = [
    ...BASE,
    event(11, 'scheduler/tick', {
      at: 60_000, scheduledAt: 60_000, cause: 'schedule', evaluated: 0, fired: 0, nextAt: 121_000,
    }),
  ];
  expect(viewOf(withNextAt).clock).toMatchObject({ status: 'running', nextAt: 121_000 });
  // 旧日志的 tick 没有 nextAt：不能把 nextAt 清成 null，否则 footer 会显示成「—」。
  const oldTick = [
    ...BASE,
    event(11, 'scheduler/tick', { at: 60_000, scheduledAt: 60_000, cause: 'schedule', evaluated: 0, fired: 0 }),
  ];
  expect(viewOf(oldTick).clock).toMatchObject({ status: 'running', nextAt: 61_000 });
});

it('reports every linked agent session, not just the first', () => {
  const multi = [
    ...BASE,
    event(11, 'link/agent-opened', { agentSessionId: 'agent-2', by: 'agent' }),
  ];
  expect(viewOf(multi).link).toEqual({
    status: 'linked',
    sessionIds: ['agent-1', 'agent-2'],
  });
});

it('keeps the header birth roster when the API replays a log without link events', async () => {
  const born = [
    event(1, 'session/created', { by: 'agent' }),
    event(2, 'session/started', { by: 'agent' }),
    event(10, 'scheduler/armed', { schedule: { kind: 'every', everyMs: 60_000 }, committedAt: 1_000, nextAt: 61_000 }),
  ];
  const view = await apiOf(born).snapshot('exs_1');
  expect(view.link).toEqual({ status: 'linked', sessionIds: ['agent-1'] });
});

it('counts the header birth roster as a linked agent when the log has no link event yet', () => {
  const born = [
    event(1, 'session/created', { by: 'agent' }),
    event(2, 'session/started', { by: 'agent' }),
    event(10, 'scheduler/armed', { schedule: { kind: 'every', everyMs: 60_000 }, committedAt: 1_000, nextAt: 61_000 }),
  ];
  const view = createExecutorSessionView({
    executorSessionId: 'exs_1',
    header: { ...header(), agents: ['agent-born'] },
    snapshot: projectExecutorSession(born, { agents: ['agent-born'] }),
    events: born,
    actions: [listing()],
    now: 2_000,
  });
  expect(view.link).toEqual({ status: 'linked', sessionIds: ['agent-born'] });
});

it('没有 book 快照时用执行器的记账币兜底，并把浮盈/敞口落成 0', () => {
  const events = [...BASE];
  const view = createExecutorSessionView({
    executorSessionId: 'exs_1',
    header: header(),
    snapshot: projectExecutorSession(events, { agents: header().agents }),
    events,
    actions: [listing()],
    now: 2_000,
    executorSettleCurrencyOf: () => 'USDT',
  });
  expect(view.accounts[0]).toMatchObject({ currency: 'USDT', equity: '10000', initialCash: 10_000 });
  expect(view.portfolio).toMatchObject({ currency: 'USDT', unrealizedPnl: '0.00', exposure: '0.00' });
  expect(view.portfolio.byAccount[0]).toMatchObject({ mode: 'paper', currency: 'USDT', unrealizedPnl: '0.00', exposure: '0.00' });
});

it('header 里缺 venue/pluginId 的旧会话从执行器注册表补身份', () => {
  const born = header();
  const legacy = {
    ...born,
    accounts: born.accounts.map((account) => ({ ...account, pluginId: '', venue: '' })),
  };
  const events = [...BASE];
  const view = createExecutorSessionView({
    executorSessionId: 'exs_1',
    header: legacy,
    snapshot: projectExecutorSession(events, { agents: legacy.agents }),
    events,
    actions: [listing()],
    now: 2_000,
    executorVenueOf: () => 'ccxt.okx',
  });
  expect(view.executors[0]).toMatchObject({ pluginId: 'ccxt.okx', venue: 'ccxt.okx' });
  expect(view.accounts[0]).toMatchObject({ venue: 'ccxt.okx' });
  expect(view.actions[0]).toMatchObject({ pluginId: 'ccxt.okx' });
});

it('account/config 事件覆盖出生事实里的保证金/持仓模式', () => {
  const logs = [
    ...BASE,
    event(9, 'account/config', {
      executorId: PERP, accountId: 'a-perp', marginMode: 'isolated', positionMode: 'hedge',
    }),
  ];
  const view = viewOf(logs);
  expect(view.accounts[0]).toMatchObject({ marginMode: 'isolated', positionMode: 'hedge' });
});

it('只把 header 里真实写过的杠杆投影到账户；没有就不编', () => {
  const born = header();
  const withLeverage = {
    ...born,
    accounts: born.accounts.map((account) => ({ ...account, leverage: 20, marginMode: 'isolated' as const, positionMode: 'hedge' as const })),
  };
  const events = [...BASE];
  const leveraged = createExecutorSessionView({
    executorSessionId: 'exs_1',
    header: withLeverage,
    snapshot: projectExecutorSession(events, { agents: withLeverage.agents }),
    events,
    actions: [listing()],
    now: 2_000,
  });
  expect(leveraged.accounts[0]).toMatchObject({ leverage: 20, marginMode: 'isolated', positionMode: 'hedge' });
  const plain = createExecutorSessionView({
    executorSessionId: 'exs_1',
    header: born,
    snapshot: projectExecutorSession(events, { agents: born.agents }),
    events,
    actions: [listing()],
    now: 2_000,
  });
  expect(plain.accounts[0]).not.toHaveProperty('leverage');
});

it('book 快照带 mark/notional 时，持仓与组合的浮盈/敞口都是真值', () => {
  const events = [
    ...BASE,
    event(20, 'book/snapshot', {
      executorId: PERP, accountId: 'a-perp', source: 'venue',
      positions: [
        { instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 0.01, avg: 68_000, mark: 69_000, notional: 690 },
      ],
      balances: { currency: 'USDT', cash: 100, equity: 790 },
    }),
  ];
  const view = createExecutorSessionView({
    executorSessionId: 'exs_1',
    header: header(),
    snapshot: projectExecutorSession(events, { agents: header().agents }),
    events,
    actions: [listing()],
    now: 2_000,
  });
  expect(view.positions[0]).toMatchObject({
    instrument: { venue: 'binance', ticker: 'BTC/USDT' },
    qty: '0.01', avg: '68000', mark: '69000', notional: '690', unrealizedPnl: '10',
  });
  expect(view.portfolio).toMatchObject({ currency: 'USDT', unrealizedPnl: '10.00', exposure: '690.00' });
  expect(view.portfolio.byAccount[0]).toMatchObject({ mode: 'paper', currency: 'USDT', unrealizedPnl: '10.00', exposure: '690.00' });
});

it('book 快照里的购买力/保证金/各类盈亏原样进 AccountView', () => {
  const events = [
    ...BASE,
    event(20, 'book/snapshot', {
      executorId: PERP, accountId: 'a-perp', source: 'venue',
      positions: [],
      balances: {
        currency: 'USDT', cash: 100, equity: 790, availableCash: 90, buyingPower: 300,
        frozenCash: 10, margin: 50, maintenanceMargin: 20, unrealizedPnl: 5,
        realizedPnl: -2, dayPnl: 3, riskRatio: 0.25,
      },
    }),
  ];
  const view = createExecutorSessionView({
    executorSessionId: 'exs_1',
    header: header(),
    snapshot: projectExecutorSession(events, { agents: header().agents }),
    events,
    actions: [listing()],
    now: 2_000,
  });
  expect(view.accounts[0]).toMatchObject({
    cash: '100',
    equity: '790',
    availableCash: '90',
    buyingPower: '300',
    frozenCash: '10',
    margin: '50',
    maintenanceMargin: '20',
    unrealizedPnl: '5',
    realizedPnl: '-2',
    dayPnl: '3',
    riskRatio: '0.25',
  });
});

it('book 快照的杠杆/强平/保证金模式不会被读侧丢掉，模式取账户而非硬编码', () => {
  const live = liveHeader();
  const events = [
    ...BASE,
    event(20, 'book/snapshot', {
      executorId: 'live:binance:linear-usdt', accountId: 'a-live', source: 'venue',
      positions: [{
        instrument: { venue: 'binance', ticker: 'BTCUSDT' }, qty: 0.01, avg: 68_000, mark: 69_000, notional: 690,
        liquidationPrice: 61_200, leverage: 20, marginMode: 'isolated',
      }],
      balances: { currency: 'USDT', cash: 100, equity: 790 },
    }),
  ];
  const view = createExecutorSessionView({
    executorSessionId: 'exs_live',
    header: live,
    snapshot: projectExecutorSession(events, { agents: live.agents }),
    events,
    actions: [],
    now: 2_000,
  });
  expect(view.positions[0]).toMatchObject({
    instrument: { venue: 'binance', ticker: 'BTCUSDT' }, mode: 'live', leverage: 20, marginMode: 'isolated', liquidationPrice: '61200',
  });
  expect(view.portfolio.byAccount[0]).toMatchObject({ mode: 'live' });
});

it('反向成交在视图和活动中保留报价币成交额，不用数量乘价格代替', async () => {
  const data = {
    orderId: 'c1', qty: 2, price: 50_000, source: 'session', executorId: PERP, accountId: 'a-perp',
    instrument: { venue: 'binance', ticker: 'BTCUSD', market: 'inverse-btc' },
  };
  const view = await apiOf([
    ...BASE,
    event(11, 'fill/fill', { ...data, fillId: 'f1', notional: 200 }),
    event(12, 'fill/fill', { ...data, fillId: 'f2' }),
  ]).snapshot('exs_1');
  expect(view.fills[0]).toMatchObject({ qty: '2', price: '50000', notional: '200' });
  expect(view.fills[1]).not.toHaveProperty('notional');
  expect(view.activity.find((row) => row.seq === 11)?.data).toHaveProperty('notional', 200);
});

it('成交带上标的与方向：成交自己没写标的时按订单补', () => {
  const view = viewOf([
    ...BASE,
    event(10, 'order/intent', {
      clientOrderId: 'c1', status: 'intent', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy',
      executorId: PERP, accountId: 'a-perp',
    }),
    event(11, 'fill/fill', {
      fillId: 'f1', orderId: 'c1', qty: 1, price: 100, source: 'session',
      executorId: PERP, accountId: 'a-perp',
    }),
  ]);
  expect(view.fills[0]).toMatchObject({ fillId: 'f1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', qty: '1' });
});

it('订单与成交把结构化标的带进视图', () => {
  const ref = { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT' };
  const view = viewOf([
    ...BASE,
    event(10, 'order/intent', {
      clientOrderId: 'c1', status: 'intent', instrument: ref,
      side: 'buy', executorId: PERP, accountId: 'a-perp',
    }),
    event(11, 'fill/fill', {
      fillId: 'f1', orderId: 'c1', qty: 1, price: 100, source: 'session',
      executorId: PERP, accountId: 'a-perp',
    }),
  ]);
  expect(view.orders[0]?.instrument).toEqual(ref);
  expect(view.fills[0]?.instrument).toEqual(ref);
});

it('订单 kind 透传 liquidation', () => {
  const view = viewOf([
    ...BASE,
    event(10, 'order/filled', {
      clientOrderId: 'liq-1', status: 'filled', qty: 1, price: 50_000,
      instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' }, side: 'sell', source: 'external', kind: 'liquidation',
      executorId: PERP, accountId: 'a-perp',
    }),
  ]);
  expect(view.orders.find((order) => order.clientOrderId === 'liq-1')?.kind).toBe('liquidation');
});

it('多账户会话按账户读 book：一个账户的持仓不会被另一个顶掉', () => {
  const base = header();
  const two = {
    ...base,
    accounts: [
      base.accounts[0]!,
      { ...base.accounts[0]!, executorId: 'paper:binance:spot', kind: 'spot' as const, accountId: 'a-spot' },
    ],
  };
  const events = [
    ...BASE,
    event(20, 'book/snapshot', {
      executorId: PERP, accountId: 'a-perp', source: 'venue',
      positions: [{ instrument: { venue: 'binance', ticker: 'BTCUSDT' }, qty: 0.01, avg: 68_000, mark: 69_000 }],
      balances: { currency: 'USDT', cash: 100, equity: 790 },
    }),
    event(21, 'book/snapshot', {
      executorId: 'paper:binance:spot', accountId: 'a-spot', source: 'venue',
      positions: [{ instrument: { venue: 'binance', ticker: 'ETHUSDT' }, qty: 1, avg: 3_000, mark: 3_100 }],
      balances: { currency: 'USDT', cash: 500, equity: 3_600 },
    }),
  ];
  const view = createExecutorSessionView({
    executorSessionId: 'exs_1',
    header: two,
    snapshot: projectExecutorSession(events, { agents: two.agents }),
    events,
    actions: [listing()],
    now: 2_000,
  });
  expect(view.positions.map((position) => `${position.accountId}:${position.instrument.ticker}`).sort())
    .toEqual(['a-perp:BTCUSDT', 'a-spot:ETHUSDT']);
  expect(view.accounts.map((account) => `${account.accountId}:${account.equity}`).sort())
    .toEqual(['a-perp:790', 'a-spot:3600']);
});

it('实盘账户还没有 book 时不把未知敞口写成 0', () => {
  const events = [...BASE];
  const base = header();
  const liveHeader = {
    ...base,
    accounts: [{ ...base.accounts[0]!, mode: 'live' as const, initialCash: undefined }],
  };
  const view = createExecutorSessionView({
    executorSessionId: 'exs_1',
    header: liveHeader,
    snapshot: projectExecutorSession(events, { agents: liveHeader.agents }),
    events,
    actions: [listing()],
    now: 2_000,
    executorSettleCurrencyOf: () => 'USDT',
  });
  expect(view.portfolio.byAccount[0]).toMatchObject({ mode: 'live', currency: 'USDT', unrealizedPnl: '', exposure: '' });
  expect(view.portfolio).toMatchObject({ unrealizedPnl: '', exposure: '' });
});

it('没有新事件也会在动作目录变化时补一帧（会话接入后才有 order.place）', async () => {
  const actions = [] as ReturnType<typeof listing>[];
  const record = recordOf([...BASE]);
  const api = createExecutorSessionApi({
    bridge: bridgeOf(actions),
    sessions: { get: async () => record },
    now: () => 2_000,
    live: true,
    pollMs: 1,
  });
  const iterator = api.eventStream('exs_1')[Symbol.asyncIterator]();
  const first = await iterator.next();
  expect((first.value as { view: { actions: readonly unknown[] } }).view.actions).toEqual([]);

  actions.push(listing());
  const second = await iterator.next();
  const frame = second.value as { type: string; patch?: { actions?: readonly unknown[] } };
  expect(frame.type).toBe('view/patch');
  expect(frame.patch?.actions).toHaveLength(1);
  await iterator.return?.();
});

it('多账户只认自己的快照，未读到的实盘仓位和权益不能按零汇总', () => {
  const base = liveHeader();
  const other = { ...base.accounts[0]!, executorId: 'live:other:stock', accountId: 'other' };
  const events = [event(1, 'book/snapshot', {
    executorId: other.executorId, accountId: other.accountId, source: 'venue', positions: [],
    balances: { currency: 'USD', cash: 23, equity: 23 },
  })];
  const view = createExecutorSessionView({
    executorSessionId: base.sessionId, header: { ...base, accounts: [...base.accounts, other] },
    snapshot: projectExecutorSession(events, { agents: [] }), events, actions: [], now: 2000,
    executorSettleCurrencyOf: () => 'USD',
  });
  expect(view.portfolio.byAccount[0]).toMatchObject({ equity: null, unrealizedPnl: '', exposure: '' });
  expect(view.portfolio.byAccount[1]).toMatchObject({ equity: '23', unrealizedPnl: '0.00', exposure: '0.00' });
  expect(view.portfolio).toMatchObject({ equity: '', unrealizedPnl: '', exposure: '' });
});

it('多币种账户保留各自金额，没有汇率不能直接加总', () => {
  const base = header();
  const accounts = [base.accounts[0]!, { ...base.accounts[0]!, accountId: 'other', executorId: 'paper:other:stock' }];
  const view = createExecutorSessionView({
    executorSessionId: base.sessionId, header: { ...base, accounts },
    snapshot: projectExecutorSession([], { agents: [] }), events: [], actions: [], now: 2000,
    executorSettleCurrencyOf: (id) => id === PERP ? 'USDT' : 'CNY',
  });
  expect(view.portfolio).toMatchObject({ currency: 'mixed', equity: '', unrealizedPnl: '', exposure: '' });
  expect(view.portfolio.byAccount.map((a) => a.equity)).toEqual(['10000', '10000']);
});

it.each([1, -1])('反向仓位按面值计算结算币浮盈和敞口，方向 %s', (direction) => {
  const view = viewOf([event(1, 'book/snapshot', {
    executorId: PERP, accountId: 'a-perp', source: 'venue',
    positions: [{ instrument: { venue: 'binance', ticker: 'BTCUSD', market: 'inverse-btc' }, qty: 2 * direction,
      avg: 50000, mark: 62500, notional: 200 }],
    balances: { currency: 'BTC', equity: 1 },
  })]);
  expect(Number(view.positions[0]!.unrealizedPnl)).toBeCloseTo(direction * 0.0008, 10);
  expect(Number(view.portfolio.unrealizedPnl)).toBeCloseTo(direction * 0.0008, 10);
  expect(Number(view.portfolio.exposure)).toBeCloseTo(0.0032, 10);
  expect(view.positions[0]!.notional).toBe('200');
});

it('缺省市场的反向仓位使用执行器市场，不用张数乘价格补面值', () => {
  const events = [event(1, 'book/snapshot', {
    executorId: PERP, accountId: 'a-perp', source: 'venue',
    positions: [{ instrument: { venue: 'v', ticker: 'X' }, qty: 2, avg: 50_000, mark: 62_500 }],
    balances: { currency: 'BTC', equity: 1 },
  })];
  const view = createExecutorSessionView({
    executorSessionId: 'exs_1', header: header(), snapshot: projectExecutorSession(events), events,
    actions: [], now: 2000, executorMarketTypeOf: () => 'inverse-btc',
  });
  expect(view.positions[0]?.instrument.market).toBe('inverse-btc');
  expect(view.positions[0]).not.toHaveProperty('notional');
  expect(view.portfolio).toMatchObject({ unrealizedPnl: '', exposure: '' });
});

it('已有快照缺少权益或持仓时，不用起始资金或空仓补值，保留账户报告的浮盈', () => {
  const view = viewOf([event(1, 'book/snapshot', {
    executorId: PERP, accountId: 'a-perp', source: 'venue',
    balances: { currency: 'USD', cash: 10, unrealizedPnl: -0.125 },
  })]);
  expect(view.accounts[0]).toMatchObject({ equity: null, cash: '10', initialCash: 10000 });
  expect(view.portfolio).toMatchObject({ equity: '', unrealizedPnl: '-0.13', exposure: '' });
});

it('实盘不采用执行器与账户不匹配的快照，也不把无法解析的仓位当空仓', () => {
  const base = liveHeader();
  const account = base.accounts[0]!;
  const read = (executorId: string) => {
    const events = [event(1, 'book/snapshot', {
      executorId, accountId: account.accountId, source: 'venue',
      positions: [{ instrument: 'unknown', qty: 1 }], balances: { currency: 'USD', equity: 100 },
    })];
    return createExecutorSessionView({
      executorSessionId: base.sessionId, header: base, snapshot: projectExecutorSession(events),
      events, actions: [], now: 2000,
    });
  };
  expect(read('other').accounts[0]?.equity).toBeNull();
  expect(read(account.executorId).portfolio).toMatchObject({ equity: '100', exposure: '', unrealizedPnl: '' });
});

it('同币种账户合计在最后一步取显示精度，避免浮点尾数与逐账户舍入', () => {
  const base = header();
  const accounts = [base.accounts[0]!, { ...base.accounts[0]!, accountId: 'other', executorId: 'paper:other:stock' }];
  const events = accounts.map(({ accountId, executorId }, i) => event(i + 1, 'book/snapshot', {
    executorId, accountId, source: 'venue', positions: [],
    balances: { currency: 'USD', equity: i === 0 ? 0.1 : 0.2, unrealizedPnl: 0.004 },
  }));
  const view = createExecutorSessionView({
    executorSessionId: base.sessionId, header: { ...base, accounts },
    snapshot: projectExecutorSession(events), events, actions: [], now: 2000,
  });
  expect(view.portfolio).toMatchObject({ currency: 'USD', equity: '0.3', unrealizedPnl: '0.01' });
});

it('反向账户仅有余额时，保留科学计数法的小额权益与浮盈', () => {
  const events = [event(1, 'book/snapshot', {
    executorId: PERP, accountId: 'a-perp', source: 'venue',
    balances: { currency: 'BTC', equity: 1e-7, unrealizedPnl: -1.5e-8 },
  })];
  const view = createExecutorSessionView({
    executorSessionId: 'exs_1', header: header(), snapshot: projectExecutorSession(events), events,
    actions: [], now: 2000, executorMarketTypeOf: () => 'inverse-btc',
  });
  expect(view.portfolio).toMatchObject({ equity: '0.0000001', unrealizedPnl: '-0.00000002', exposure: '' });
  expect(view.portfolio.byAccount[0]?.unrealizedPnl).toBe('-0.00000002');
});
