// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { assertExecutorEvent } from 'dsh-invest-executor-session-format';
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import { projectExecutorSession } from '../src/snapshot.ts';

const BASE = 1_760_000_000_000;

/** 每条样本都先过 格式 guard：投影只该收到格式合法的日志。 */
function ev(seq: number, type: string, data: unknown): ExecutorEvent {
  const event = { v: 2 as const, seq, at: BASE + seq, type: type as ExecutorEvent['type'], data };
  assertExecutorEvent(event);
  return event;
}

const CREATED = ev(1, 'session/created', { by: 'test' });
const STARTED = ev(2, 'session/started', { by: 'test' });

function subscribe(seq: number, actionId: string, agentSessionId: string, kind = 'order', key = 'BTCUSDT'): ExecutorEvent {
  return ev(seq, 'action/call', {
    actionId,
    name: 'subscribe',
    actor: 'agent',
    agentSessionId,
    admission: 'immediate',
    args: { kind, key },
  });
}

function accepted(seq: number, actionId: string, subscriptionId: string): ExecutorEvent {
  return ev(seq, 'action/result', { actionId, status: 'accepted', data: { subscriptionId } });
}

const FULL_LOG: readonly ExecutorEvent[] = [
  CREATED,
  STARTED,
  ev(3, 'link/agent-opened', { agentSessionId: 'ag_1', by: 'agent' }),
  ev(4, 'link/agent-opened', { agentSessionId: 'ag_2', by: 'agent' }),
  subscribe(5, 'a_sub', 'ag_1'),
  accepted(6, 'a_sub', 'sub_1'),
  ev(7, 'inject/prepared', {
    injectionId: 'inj_1',
    subscriptionId: 'sub_1',
    agentSessionId: 'ag_1',
    source: { kind: 'order', key: 'BTCUSDT', at: BASE + 6 },
    messageId: 'msg_inj_1',
    digest: 'sha256:abc',
    text: 'BTCUSDT 出现回撤',
  }),
  ev(8, 'inject/sent', { injectionId: 'inj_1' }),
  ev(9, 'inject/delivered', { injectionId: 'inj_1', agentSeq: 5 }),
  ev(10, 'action/call', {
    actionId: 'a_ord',
    name: 'order.place',
    actor: 'human',
    admission: 'next-step',
    args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', qty: 1 },
  }),
  ev(11, 'approval/request', { approvalId: 'apr_1', actionId: 'a_ord', policyId: 'human-approval', dueAt: BASE + 60_000 }),
  ev(12, 'approval/decided', { approvalId: 'apr_1', outcome: 'approved', by: 'human', policyVersion: 1 }),
  ev(13, 'order/intent', {
    clientOrderId: 'c1',
    status: 'intent',
    executorId: 'paper:binance:linear-usdt',
    accountId: 'a1',
    mode: 'paper',
    instrument: { venue: 'binance', ticker: 'BTCUSDT' },
    side: 'buy',
    orderType: 'limit',
    qty: 1,
    price: 100,
  }),
  ev(14, 'order/ack', { clientOrderId: 'c1', status: 'ack', orderId: 'o1', venueOrderId: 'v1' }),
  ev(15, 'order/partial', { clientOrderId: 'c1', status: 'partial', filledQty: 0.4 }),
  ev(16, 'order/filled', { clientOrderId: 'c1', status: 'filled', filledQty: 1 }),
  ev(17, 'fill/fill', { fillId: 'f1', orderId: 'c1', qty: 1, price: 100, source: 'session', fee: 0.1 }),
  ev(18, 'book/snapshot', {
    executorId: 'paper:binance:linear-usdt',
    accountId: 'a1',
    source: 'venue',
    positions: { BTCUSDT: 1 },
    balances: { USDT: 900 },
    at: BASE + 18,
  }),
  ev(19, 'reconcile/started', { reconcileId: 'r1' }),
  ev(20, 'reconcile/drift', {
    driftId: 'd1',
    class: 'qty',
    policyId: 'p1',
    decision: 'halt',
    field: 'position.BTCUSDT',
    local: { qty: 1 },
    venue: { qty: 0 },
    instrument: { venue: 'binance', ticker: 'BTCUSDT' },
    severity: 'high',
  }),
  ev(21, 'reconcile/resolved', {
    driftId: 'd1',
    decision: 'adopt',
    policyId: 'p1',
    by: 'policy',
    resultingSeqs: [13, 14],
    outstanding: false,
  }),
  ev(22, 'title/title', { title: '第一版标题' }),
  ev(23, 'session/stopped', { reason: 'done', by: 'agent' }),
  ev(24, 'title/title', { title: '最终标题' }),
];

describe('projectExecutorSession', () => {
  it('folds the full log and keeps the last applied seq', () => {
    const snapshot = projectExecutorSession(FULL_LOG);
    expect(snapshot.asOfSeq).toBe(24);
    expect(snapshot.state).toBe('stopped');
    expect(snapshot.title).toBe('最终标题');
    expect(snapshot.agents).toEqual(['ag_1', 'ag_2']);
  });

  it('opens a subscription on an accepted result and closes it at session end', () => {
    const snapshot = projectExecutorSession(FULL_LOG);
    expect(snapshot.subscriptions).toHaveLength(1);
    expect(snapshot.subscriptions[0]).toMatchObject({
      actionId: 'a_sub',
      subscriptionId: 'sub_1',
      agentSessionId: 'ag_1',
      kind: 'order',
      key: 'BTCUSDT',
      status: 'closed',
      requestedAt: BASE + 5,
      openedAt: BASE + 6,
      closedAt: BASE + 23,
      asOfSeq: 23,
    });
  });

  it('keeps a subscribe pending until the accepted result names the subscription', () => {
    const pending = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'link/agent-opened', { agentSessionId: 'ag_1', by: 'agent' }),
      subscribe(4, 'a_sub', 'ag_1'),
    ]);
    expect(pending.subscriptions[0]).toMatchObject({ status: 'pending', actionId: 'a_sub' });
    expect(pending.subscriptions[0]?.subscriptionId).toBeUndefined();
    expect(pending.subscriptions[0]?.openedAt).toBeUndefined();

    const opened = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'link/agent-opened', { agentSessionId: 'ag_1', by: 'agent' }),
      subscribe(4, 'a_sub', 'ag_1'),
      accepted(5, 'a_sub', 'sub_1'),
    ]);
    expect(opened.subscriptions[0]).toMatchObject({
      status: 'open',
      subscriptionId: 'sub_1',
      openedAt: BASE + 5,
    });
  });

  it('closes a subscription by unsubscribe and closes only that agent on agent-closed', () => {
    const closedByUnsubscribe = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'link/agent-opened', { agentSessionId: 'ag_1', by: 'agent' }),
      subscribe(4, 'a_sub', 'ag_1'),
      accepted(5, 'a_sub', 'sub_1'),
      ev(6, 'action/call', {
        actionId: 'a_unsub',
        name: 'unsubscribe',
        actor: 'agent',
        agentSessionId: 'ag_1',
        admission: 'immediate',
        args: { subscriptionId: 'sub_1' },
      }),
    ]);
    expect(closedByUnsubscribe.subscriptions[0]).toMatchObject({
      status: 'closed',
      closedAt: BASE + 6,
    });

    const perAgent = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'link/agent-opened', { agentSessionId: 'ag_1', by: 'agent' }),
      ev(4, 'link/agent-opened', { agentSessionId: 'ag_2', by: 'agent' }),
      subscribe(5, 'a_one', 'ag_1'),
      accepted(6, 'a_one', 'sub_1'),
      subscribe(7, 'a_two', 'ag_2'),
      accepted(8, 'a_two', 'sub_2'),
      ev(9, 'link/agent-closed', { agentSessionId: 'ag_1', by: 'agent', reason: 'gone' }),
    ]);
    expect(perAgent.agents).toEqual(['ag_2']);
    expect(perAgent.subscriptions.map((subscription) => [subscription.subscriptionId, subscription.status]))
      .toEqual([['sub_1', 'closed'], ['sub_2', 'open']]);
  });

  it('rolls back a pending subscription when its action is rejected', () => {
    const rejectedCall = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'link/agent-opened', { agentSessionId: 'ag_1', by: 'agent' }),
      subscribe(4, 'a_sub', 'ag_1'),
      ev(5, 'action/rejected', { actionId: 'a_sub', reason: 'no such feed' }),
      // 迟到的 accepted 不许把已撤回的 pending 行复活。
      accepted(6, 'a_sub', 'sub_1'),
    ]);
    expect(rejectedCall.subscriptions).toEqual([]);

    for (const status of ['rejected', 'unknown'] as const) {
      const result = projectExecutorSession([
        CREATED, STARTED,
        ev(3, 'link/agent-opened', { agentSessionId: 'ag_1', by: 'agent' }),
        subscribe(4, 'a_sub', 'ag_1'),
        ev(5, 'action/result', { actionId: 'a_sub', status }),
      ]);
      expect(result.subscriptions).toEqual([]);
    }
  });

  it('never rolls back an already open subscription on a late failure', () => {
    const snapshot = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'link/agent-opened', { agentSessionId: 'ag_1', by: 'agent' }),
      subscribe(4, 'a_sub', 'ag_1'),
      accepted(5, 'a_sub', 'sub_1'),
      ev(6, 'action/result', { actionId: 'a_sub', status: 'rejected' }),
      ev(7, 'action/rejected', { actionId: 'a_sub', reason: 'late' }),
    ]);
    expect(snapshot.subscriptions).toHaveLength(1);
    expect(snapshot.subscriptions[0]).toMatchObject({
      status: 'open',
      subscriptionId: 'sub_1',
      openedAt: BASE + 5,
    });
  });

  it('never opens a subscription for an agent that already closed', () => {
    const snapshot = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'link/agent-opened', { agentSessionId: 'ag_1', by: 'agent' }),
      subscribe(4, 'a_sub', 'ag_1'),
      ev(5, 'link/agent-closed', { agentSessionId: 'ag_1', by: 'agent', reason: 'gone' }),
      accepted(6, 'a_sub', 'sub_1'),
    ]);
    expect(snapshot.subscriptions[0]).toMatchObject({ status: 'closed', closedAt: BASE + 5 });
    expect(snapshot.subscriptions[0]?.subscriptionId).toBeUndefined();
    expect(snapshot.agents).toEqual([]);
  });

  it('closes every subscription on session/failed as well', () => {
    const snapshot = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'link/agent-opened', { agentSessionId: 'ag_1', by: 'agent' }),
      subscribe(4, 'a_sub', 'ag_1'),
      accepted(5, 'a_sub', 'sub_1'),
      subscribe(6, 'a_sub_two', 'ag_1'),
      accepted(7, 'a_sub_two', 'sub_2'),
      ev(8, 'session/failed', { code: 'boom', reason: 'crash' }),
    ]);
    expect(snapshot.state).toBe('failed');
    expect(snapshot.subscriptions.map((subscription) => subscription.status)).toEqual(['closed', 'closed']);
  });

  it('folds approvals by approvalId without touching other rows', () => {
    const snapshot = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'approval/request', { approvalId: 'apr_1', actionId: 'a1', policyId: 'p1', dueAt: BASE + 1000 }),
      ev(4, 'approval/request', { approvalId: 'apr_2', actionId: 'a2', policyId: 'p1', dueAt: BASE + 2000 }),
      ev(5, 'approval/decided', { approvalId: 'apr_1', outcome: 'rejected', by: 'policy', policyVersion: 3, reason: 'limit' }),
      ev(6, 'approval/withdrawn', { approvalId: 'apr_2', by: 'agent', reason: 'canceled' }),
      ev(7, 'approval/decided', { approvalId: 'apr_missing', outcome: 'approved', by: 'human', policyVersion: 1 }),
    ]);
    expect(snapshot.approvals.map((approval) => approval.approvalId)).toEqual(['apr_1', 'apr_2']);
    expect(snapshot.approvals[0]).toMatchObject({
      status: 'rejected',
      outcome: 'rejected',
      by: 'policy',
      policyVersion: 3,
      reason: 'limit',
      requestedAt: BASE + 3,
      closedAt: BASE + 5,
      asOfSeq: 5,
    });
    expect(snapshot.approvals[1]).toMatchObject({
      status: 'withdrawn',
      by: 'agent',
      reason: 'canceled',
      closedAt: BASE + 6,
    });
    expect(snapshot.approvals[1]?.outcome).toBeUndefined();
  });

  it('folds reconcile drifts by driftId and keeps unresolved rows', () => {
    const snapshot = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'reconcile/drift', { driftId: 'd1', class: 'qty', policyId: 'p1', decision: 'halt' }),
      ev(4, 'reconcile/drift', { driftId: 'd2', class: 'price', policyId: 'p1', decision: 'ignore' }),
      ev(5, 'reconcile/resolved', {
        driftId: 'd1', decision: 'adopt', policyId: 'p1', by: 'policy', resultingSeqs: [3], outstanding: true,
      }),
    ]);
    expect(snapshot.reconcile.map((drift) => drift.driftId)).toEqual(['d1', 'd2']);
    expect(snapshot.reconcile[0]).toMatchObject({
      status: 'resolved',
      decision: 'adopt',
      resolvedBy: 'policy',
      resultingSeqs: [3],
      outstanding: true,
      class: 'qty',
      asOfSeq: 5,
    });
    expect(snapshot.reconcile[1]).toMatchObject({ status: 'drift', decision: 'ignore', class: 'price' });

    const orphan = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'reconcile/resolved', { driftId: 'd_missing', decision: 'adopt', policyId: 'p1', by: 'policy' }),
    ]);
    expect(orphan.reconcile).toEqual([]);
  });

  it('merges order/* by clientOrderId and only overwrites fields the event carries', () => {
    const snapshot = projectExecutorSession(FULL_LOG);
    expect(snapshot.orders.c1).toMatchObject({
      clientOrderId: 'c1',
      status: 'filled',
      executorId: 'paper:binance:linear-usdt',
      accountId: 'a1',
      mode: 'paper',
      instrument: { venue: 'binance', ticker: 'BTCUSDT' },
      side: 'buy',
      orderType: 'limit',
      qty: 1,
      price: 100,
      orderId: 'o1',
      venueOrderId: 'v1',
      filledQty: 1,
      asOfSeq: 16,
    });
    expect(Object.keys(snapshot.orders)).toEqual(['c1']);
  });

  /** 旧日志读侧只校验信封，payload 可能仍是展示串；这里绕过写侧 guard 构造一条。 */
function legacy(seq: number, type: string, data: unknown): ExecutorEvent {
  return { v: 2, seq, at: BASE + seq, type: type as ExecutorEvent['type'], data };
}

it('ignores old display-string instruments instead of parsing them', () => {
  const snapshot = projectExecutorSession([
    CREATED, STARTED,
    legacy(3, 'order/intent', { clientOrderId: 'c1', status: 'intent', instrument: 'binance:BTC/USDT', qty: 1, price: 100 }),
    legacy(4, 'fill/fill', { fillId: 'f1', orderId: 'c1', qty: 1, price: 100, source: 'session', instrument: 'binance:BTC/USDT' }),
  ]);
  expect(snapshot.orders.c1?.instrument).toBeUndefined();
  expect(snapshot.fills.f1?.instrument).toBeUndefined();
});

it('locks an unknown order until order/adopted closes it', () => {
    const events = [
      CREATED, STARTED,
      ev(3, 'order/intent', {
        clientOrderId: 'c1', status: 'intent', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, qty: 1, price: 100,
      }),
      ev(4, 'order/unknown', { clientOrderId: 'c1', status: 'unknown' }),
      ev(5, 'order/filled', { clientOrderId: 'c1', status: 'filled', filledQty: 1 }),
    ];
    const locked = projectExecutorSession(events);
    expect(locked.orders.c1).toMatchObject({
      status: 'unknown',
      instrument: { venue: 'binance', ticker: 'BTCUSDT' },
      qty: 1,
      price: 100,
      asOfSeq: 4,
    });
    expect(locked.orders.c1?.filledQty).toBeUndefined();

    const adopted = projectExecutorSession([
      ...events,
      ev(6, 'order/adopted', { clientOrderId: 'c1', status: 'adopted', filledQty: 1 }),
    ]);
    expect(adopted.orders.c1).toMatchObject({ status: 'adopted', filledQty: 1, asOfSeq: 6 });
  });

  it('keeps __proto__ ids as plain own keys instead of touching the prototype', () => {
    const snapshot = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'order/intent', { clientOrderId: '__proto__', status: 'intent', qty: 1, price: 100 }),
      ev(4, 'fill/fill', { fillId: '__proto__', orderId: '__proto__', qty: 1, price: 100, source: 'session' }),
    ]);
    expect(Object.getPrototypeOf(snapshot.orders)).toBe(Object.prototype);
    expect(Object.hasOwn(snapshot.orders, '__proto__')).toBe(true);
    expect(snapshot.orders['__proto__']).toMatchObject({ clientOrderId: '__proto__', status: 'intent' });
    expect(Object.hasOwn(snapshot.fills, '__proto__')).toBe(true);
    expect(snapshot.fills['__proto__']).toMatchObject({ fillId: '__proto__', orderId: '__proto__' });
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('保留报价币成交额，缺失时不从张数与价格推算', () => {
    const data = { orderId: 'c1', qty: 2, price: 50_000, source: 'session' };
    const snapshot = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'fill/fill', { ...data, fillId: 'f1', notional: 200 }),
      ev(4, 'fill/fill', { ...data, fillId: 'f2' }),
    ]);
    expect(snapshot.fills.f1).toHaveProperty('notional', 200);
    expect(snapshot.fills.f2).not.toHaveProperty('notional');
  });

  it('keeps each fill by fillId and the latest book snapshot', () => {
    const snapshot = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'fill/fill', {
        fillId: 'f1', orderId: 'c1', qty: 1, price: 100, source: 'session',
        instrument: { venue: 'binance', ticker: 'BTC/USDT' }, clientOrderId: 'c1', side: 'buy',
      }),
      ev(4, 'fill/fill', { fillId: 'f2', orderId: 'c1', qty: 2, price: 101, source: 'external', fee: 0.2 }),
      ev(5, 'book/snapshot', {
        executorId: 'e1', accountId: 'a1', source: 'venue', balances: { USDT: 1 }, at: BASE + 5,
      }),
      ev(6, 'book/snapshot', {
        executorId: 'e1', accountId: 'a1', source: 'venue', balances: { USDT: 2 }, at: BASE + 6,
      }),
    ]);
    expect(Object.keys(snapshot.fills)).toEqual(['f1', 'f2']);
    expect(snapshot.fills.f1).toMatchObject({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, clientOrderId: 'c1', side: 'buy' });
    expect(snapshot.fills.f2).toMatchObject({ fillId: 'f2', orderId: 'c1', qty: 2, price: 101, source: 'external', fee: 0.2 });
    expect(snapshot.book).toEqual({
      executorId: 'e1',
      accountId: 'a1',
      source: 'venue',
      balances: { USDT: 2 },
      at: BASE + 6,
      asOfSeq: 6,
    });
    expect(snapshot.books).toEqual({ a1: snapshot.book });
  });

  it('按账户各留一条 book：多账户会话里后写的不会顶掉先写的', () => {
    const snapshot = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'book/snapshot', {
        executorId: 'e1', accountId: 'a1', source: 'venue', balances: { USDT: 1 },
      }),
      ev(4, 'book/snapshot', {
        executorId: 'e1', accountId: 'a2', source: 'venue', balances: { USDT: 2 },
      }),
    ]);
    expect(Object.keys(snapshot.books ?? {})).toEqual(['a1', 'a2']);
    expect(snapshot.books?.['a1']).toMatchObject({ accountId: 'a1', balances: { USDT: 1 }, asOfSeq: 3 });
    expect(snapshot.books?.['a2']).toMatchObject({ accountId: 'a2', balances: { USDT: 2 }, asOfSeq: 4 });
    // `book` 仍是最后写入的那一条，旧读侧不受影响。
    expect(snapshot.book).toEqual(snapshot.books?.['a2']);
  });

  it('walks an injection through prepared/sent/delivered and keeps failures', () => {
    const snapshot = projectExecutorSession([
      CREATED, STARTED,
      ev(3, 'link/agent-opened', { agentSessionId: 'ag_1', by: 'agent' }),
      ev(4, 'inject/prepared', {
        injectionId: 'inj_1',
        subscriptionId: 'sub_1',
        agentSessionId: 'ag_1',
        source: { kind: 'order', key: 'BTCUSDT' },
        messageId: 'msg_inj_1',
        digest: 'sha256:one',
        text: 'one',
      }),
      ev(5, 'inject/prepared', {
        injectionId: 'inj_2',
        subscriptionId: 'sub_1',
        agentSessionId: 'ag_1',
        source: { kind: 'order', key: 'BTCUSDT' },
        messageId: 'msg_inj_2',
        digest: 'sha256:two',
        text: 'two',
      }),
      // sent/delivered/failed 的 injectionId 是可选的；缺了就没法归属，忽略。
      ev(6, 'inject/sent', {}),
      ev(7, 'inject/sent', { injectionId: 'inj_1' }),
      ev(8, 'inject/delivered', { injectionId: 'inj_1', agentSeq: 7 }),
      ev(9, 'inject/failed', { injectionId: 'inj_2', reason: 'agent gone' }),
    ]);
    expect(snapshot.injects.map((inject) => inject.injectionId)).toEqual(['inj_1', 'inj_2']);
    expect(snapshot.injects[0]).toMatchObject({
      status: 'delivered',
      agentSeq: 7,
      preparedAt: BASE + 4,
      asOfSeq: 8,
    });
    expect(snapshot.injects[1]).toMatchObject({
      status: 'failed',
      reason: 'agent gone',
      asOfSeq: 9,
    });
  });

  it('ignores plugin records and groups it does not fold', () => {
    const plugin = {
      v: 2 as const,
      seq: 3,
      at: BASE + 3,
      type: 'plugin:custom' as const,
      data: { anything: true },
      ignorable: true as const,
    };
    assertExecutorEvent(plugin);
    const snapshot = projectExecutorSession([
      CREATED, STARTED,
      plugin,
      ev(4, 'scheduler/tick', {
        at: BASE + 4, scheduledAt: BASE + 4, cause: 'schedule', evaluated: 0, fired: 0,
      }),
      ev(5, 'title/title', { title: 'ok' }),
    ]);
    expect(snapshot).toEqual({
      asOfSeq: 5,
      state: 'running',
      title: 'ok',
      agents: [],
      subscriptions: [],
      approvals: [],
      reconcile: [],
      orders: {},
      fills: {},
      injects: [],
      attention: [],
      connectivity: { scheduler: 'unknown', venue: 'unknown', watch: 'unknown' },
    });
  });

  it('returns an empty snapshot for an empty log', () => {
    expect(projectExecutorSession([])).toEqual({
      asOfSeq: 0,
      state: 'created',
      agents: [],
      subscriptions: [],
      approvals: [],
      reconcile: [],
      orders: {},
      fills: {},
      injects: [],
      attention: [],
      connectivity: { scheduler: 'unknown', venue: 'unknown', watch: 'unknown' },
    });
  });

  it('is deterministic across replays', () => {
    expect(projectExecutorSession(FULL_LOG)).toStrictEqual(projectExecutorSession(FULL_LOG));
  });
});

it('folds attention from pending approvals, outstanding drifts and failed injects', () => {
  const snapshot = projectExecutorSession([
    CREATED,
    STARTED,
    ev(3, 'approval/request', { approvalId: 'a1', actionId: 'act1', policyId: 'p', dueAt: 10 }),
    ev(4, 'reconcile/drift', {
      driftId: 'd1', class: 'external-order', field: 'open-order', local: 'missing',
      venue: 'c1', policyId: 'record', decision: 'escalate',
    }),
    ev(5, 'reconcile/resolved', {
      driftId: 'd1', decision: 'escalate', policyId: 'record', by: 'policy', outstanding: true,
    }),
    ev(6, 'inject/prepared', {
      injectionId: 'i1', subscriptionId: 'sub_1', agentSessionId: 'ag_1',
      source: { kind: 'bars', key: 'btc' }, messageId: 'msg_i1', digest: 'sha256:x', text: 'x',
    }),
    ev(7, 'inject/failed', { injectionId: 'i1', reason: 'offline' }),
  ]);
  expect(snapshot.attention.map((row) => row.kind)).toEqual(['approval', 'drift', 'inject']);
  expect(snapshot.attention.map((row) => row.id)).toEqual(['a1', 'd1', 'i1']);
});

it('derives connectivity from the last scheduler, venue and watch facts', () => {
  const snapshot = projectExecutorSession([
    CREATED,
    STARTED,
    ev(3, 'scheduler/armed', { schedule: { kind: 'every', everyMs: 60_000 }, committedAt: 1, nextAt: 2 }),
    ev(4, 'venue/error', { executorId: 'paper:binance:spot', method: 'place', error: 'boom' }),
    ev(5, 'market/watch-opened', { watchId: 'w1', mode: 'push' }),
  ]);
  expect(snapshot.connectivity).toEqual({ scheduler: 'running', venue: 'error', watch: 'open' });
});

it('seeds the open agents from the header birth roster, then lets link events override it', () => {
  expect(projectExecutorSession([CREATED], { agents: ['ag_born', 'ag_other'] }).agents)
    .toEqual(['ag_born', 'ag_other']);
  // 出生名单不是不可撤销的：closed 之后就不再算连着的会话。
  expect(projectExecutorSession([
    CREATED,
    ev(2, 'link/agent-closed', { agentSessionId: 'ag_born', reason: 'done' }),
    ev(3, 'link/agent-opened', { agentSessionId: 'ag_new', by: 'agent' }),
  ], { agents: ['ag_born'] }).agents).toEqual(['ag_new']);
  // 不给出生名单时行为不变（旧调用方）。
  expect(projectExecutorSession([CREATED]).agents).toEqual([]);
});

it('folds a tail from a checkpoint to the same snapshot as a cold fold', () => {
  const cut = 5;
  const base = projectExecutorSession(FULL_LOG.slice(0, cut));
  const tail = projectExecutorSession(FULL_LOG.slice(cut), { initial: base });
  expect(tail).toEqual(projectExecutorSession(FULL_LOG));
});

it('keeps a liquidation order kind', () => {
  const snapshot = projectExecutorSession([
    CREATED,
    STARTED,
    ev(3, 'order/filled', {
      clientOrderId: 'liq-1', status: 'filled', qty: 1, price: 50_000,
      instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' }, side: 'sell', source: 'external', kind: 'liquidation',
    }),
  ]);
  expect(snapshot.orders['liq-1']?.kind).toBe('liquidation');
});

it('folds account/config into per-account accountConfigs', () => {
  const snapshot = projectExecutorSession([
    CREATED, STARTED,
    ev(3, 'account/config', { executorId: 'paper:binance:linear-usdt', accountId: 'a-perp', marginMode: 'isolated' }),
    ev(4, 'account/config', { executorId: 'paper:binance:linear-usdt', accountId: 'a-perp', positionMode: 'hedge' }),
  ]);
  expect(snapshot.accountConfigs?.['a-perp']).toMatchObject({
    marginMode: 'isolated', positionMode: 'hedge', asOfSeq: 4,
  });
});
