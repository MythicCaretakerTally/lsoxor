import { expect, it } from 'vitest';
import { checkpointStateOf, foldCheckpoint, headerDigest, PROJECTION_STATE_VERSION } from '../src/checkpoint.ts';
import { createExecutorSessionApi } from '../src/api.ts';
import type { ExecutorProjectionCheckpointRecord, ExecutorProjectionPort } from '../src/source.ts';
import { BASE, bridgeOf, event, header, liveHeader, rangeRecordOf } from './fixtures.ts';

function memoryPort(): ExecutorProjectionPort & { readonly rows: Map<string, ExecutorProjectionCheckpointRecord[]> } {
  const rows = new Map<string, ExecutorProjectionCheckpointRecord[]>();
  return {
    rows,
    async read(sessionId) {
      return rows.get(sessionId)?.at(-1);
    },
    async readAt(sessionId, asOfSeq) {
      return rows.get(sessionId)?.filter((row) => row.asOfSeq <= asOfSeq).at(-1);
    },
    async write(record) {
      const list = rows.get(record.sessionId) ?? [];
      list.push(record);
      rows.set(record.sessionId, list);
    },
  };
}

function orderLog(count: number, status = 'filled'): ReturnType<typeof event>[] {
  const events = [...BASE];
  for (let index = 0; index < count; index += 1) {
    const seq = 10 + index;
    events.push(event(seq, `order/${status === 'filled' ? 'filled' : 'ack'}`, {
      clientOrderId: `c${seq}`,
      status,
      executorId: 'paper:binance:linear-usdt',
      accountId: 'a-perp',
      instrument: 'BTCUSDT',
      side: 'buy',
      qty: 1,
      price: 50,
    }));
  }
  return events;
}

function freshCheckpoint(events: ReturnType<typeof event>[], purpose: 'strategy' | 'live' = 'strategy'): ExecutorProjectionCheckpointRecord {
  const headerValue = purpose === 'live' ? liveHeader() : header();
  const state = checkpointStateOf(events, { purpose });
  return {
    asOfSeq: events.at(-1)?.seq ?? 0,
    kind: 'full',
    stateVersion: PROJECTION_STATE_VERSION,
    headerDigest: headerDigest(headerValue),
    payload: state,
    chatBaseline: undefined,
  };
}

it('reuses a checkpoint and reads only the tail', async () => {
  const events = orderLog(600);
  const port = memoryPort();
  const record = rangeRecordOf(events, () => header());
  const api = createExecutorSessionApi({
    bridge: bridgeOf(),
    sessions: { get: async () => record },
    now: () => 2_000,
    projection: port,
  });
  await api.snapshot('exs_1');
  expect(port.rows.get('exs_1')?.at(-1)?.asOfSeq).toBe(events.at(-1)?.seq);

  const grown = [...events, event(700, 'order/filled', {
    clientOrderId: 'c700', status: 'filled', executorId: 'paper:binance:linear-usdt', accountId: 'a-perp',
    instrument: 'BTCUSDT', side: 'buy', qty: 1, price: 50,
  })];
  const counter = { value: 0 };
  const nextRecord = rangeRecordOf(grown, () => header(), counter);
  const nextApi = createExecutorSessionApi({
    bridge: bridgeOf(),
    sessions: { get: async () => nextRecord },
    now: () => 2_000,
    projection: port,
  });
  await nextApi.snapshot('exs_1');
  // 尾部 1 条 + 一页窗口；不该再读 700 条。
  expect(counter.value).toBeLessThan(100);
});

it('pages older history from a checkpoint at or before the cut', async () => {
  const events = orderLog(1000);
  const port = memoryPort();
  const head = header();
  for (const cut of [200, 400, 600, 800, 1000]) {
    const slice = events.filter((entry) => entry.seq <= cut);
    const state = checkpointStateOf(slice, { purpose: 'strategy' });
    void port.write({
      sessionId: head.sessionId,
      asOfSeq: cut,
      kind: 'full',
      stateVersion: PROJECTION_STATE_VERSION,
      headerDigest: headerDigest(head),
      payload: state,
    });
  }
  const counter = { value: 0 };
  const record = rangeRecordOf(events, () => head, counter);
  const api = createExecutorSessionApi({
    bridge: bridgeOf(),
    sessions: { get: async () => record },
    now: () => 2_000,
    projection: port,
  });
  const page = await api.history('exs_1', { beforeSeq: 900, minEvents: 10, minTurns: 1 });
  expect(page.activity.length).toBeGreaterThan(0);
  expect(counter.value).toBeLessThan(10);
});

it('keeps live projections bounded while strategy keeps every order', async () => {
  const events = orderLog(1200);
  const strategy = createExecutorSessionApi({
    bridge: bridgeOf(),
    sessions: { get: async () => rangeRecordOf(events, () => header()) },
    now: () => 2_000,
  });
  const liveEvents = events.map((entry) => entry.type.startsWith('order/')
    ? { ...entry, data: { ...(entry.data as object), accountId: 'a-live', executorId: 'live:binance:linear-usdt', mode: 'live' } }
    : entry);
  const live = createExecutorSessionApi({
    bridge: bridgeOf([]),
    sessions: { get: async () => rangeRecordOf(liveEvents, () => liveHeader()) },
    now: () => 2_000,
  });
  const strategyView = await strategy.snapshot('exs_1');
  const liveView = await live.snapshot('exs_live');
  expect(strategyView.orders.length).toBe(1200);
  expect(liveView.orders.length).toBeLessThan(1200);
  expect(liveView.orders.length).toBeLessThanOrEqual(500);
});

it('folds a tail onto a checkpoint to the same state as a cold fold', async () => {
  const events = orderLog(420);
  events.push(
    event(500, 'scheduler/tick', { at: 1_500, scheduledAt: 1_500, cause: 'schedule', evaluated: 1, fired: 1 }),
    event(501, 'cycle/start', { cycleId: 'c1', stimulus: { kind: 'schedule' } }),
    event(502, 'action/call', {
      actionId: 'act-1', name: 'order.place', actor: 'agent', admission: 'next-step',
      target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a-perp' },
      args: {}, agentSessionId: 'agent-1',
    }),
    event(503, 'cycle/end', { cycleId: 'c1', reason: 'completed' }),
  );
  const cold = checkpointStateOf(events);
  const cut = 450;
  const base = checkpointStateOf(events.filter((entry) => entry.seq <= cut));
  const warm = foldCheckpoint(base, events.filter((entry) => entry.seq > cut));
  expect(warm.turns).toEqual(cold.turns);
  expect(warm.actions).toEqual(cold.actions);
  expect(warm.scheduler).toEqual(cold.scheduler);
  expect(warm.snapshot).toEqual(cold.snapshot);
});

it('folds the cycle closers duration and step count onto the turn', () => {
  const events = [
    ...BASE,
    event(20, 'scheduler/tick', { at: 1_020, scheduledAt: 1_020, cause: 'schedule', evaluated: 1, fired: 1 }),
    event(21, 'cycle/start', { cycleId: 'c1', stimulus: { kind: 'clock', cause: 'schedule', tickSeq: 20 } }),
    event(22, 'cycle/end', { cycleId: 'c1', reason: 'completed', counts: { steps: 3, evaluated: 1, fired: 1 } }),
  ];
  const state = checkpointStateOf(events);
  expect(state.turns).toEqual([{
    turn: 1,
    anchorSeq: 20,
    turnSeq: 21,
    tickSeq: 20,
    endSeq: 22,
    time: 1_020,
    endTime: 1_022,
    steps: 3,
    status: 'closed',
    reason: 'completed',
  }]);
});

it('bounds live turns and inbox actions', async () => {
  const events = [...BASE];
  let seq = 10;
  for (let index = 0; index < 600; index += 1) {
    events.push(event(seq++, 'scheduler/tick', { at: 2_000 + index, cause: 'schedule', evaluated: 1, fired: 1 }));
    events.push(event(seq++, 'cycle/start', { cycleId: `c${index}`, stimulus: { kind: 'schedule' } }));
    events.push(event(seq++, 'action/call', {
      actionId: `a${index}`, name: 'order.place', actor: 'agent', admission: 'next-step',
      target: { kind: 'compose' }, args: {}, agentSessionId: 'agent-1',
    }));
    events.push(event(seq++, 'action/result', { actionId: `a${index}`, status: 'accepted' }));
    events.push(event(seq++, 'cycle/end', { cycleId: `c${index}`, reason: 'completed' }));
  }
  const api = createExecutorSessionApi({
    bridge: bridgeOf([]),
    sessions: { get: async () => rangeRecordOf(events, () => liveHeader()) },
    now: () => 3_000,
  });
  const view = await api.snapshot('exs_live');
  expect(view.turns).toBeDefined();
  expect(view.turns!.length).toBeLessThanOrEqual(500);
  expect(view.inbox.length).toBeLessThanOrEqual(500);
});

it('gives the same view from a cold fold and a checkpoint', async () => {
  const events = orderLog(300);
  events.push(
    event(400, 'scheduler/tick', { at: 1_400, cause: 'schedule', evaluated: 1, fired: 1 }),
    event(401, 'cycle/start', { cycleId: 'c1' }),
    event(402, 'action/call', {
      actionId: 'act-live', name: 'order.place', actor: 'agent', admission: 'next-step',
      target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a-perp' },
      args: {}, agentSessionId: 'agent-1',
    }),
    event(403, 'cycle/end', { cycleId: 'c1', reason: 'completed' }),
  );
  const coldApi = createExecutorSessionApi({
    bridge: bridgeOf(),
    sessions: { get: async () => rangeRecordOf(events, () => header()) },
    now: () => 2_000,
  });
  const port = memoryPort();
  const head = header();
  const cut = 200;
  const baseEvents = events.filter((entry) => entry.seq <= cut);
  void port.write({
    sessionId: head.sessionId,
    asOfSeq: cut,
    kind: 'full',
    stateVersion: PROJECTION_STATE_VERSION,
    headerDigest: headerDigest(head),
    payload: checkpointStateOf(baseEvents, { purpose: 'strategy' }),
  });
  const warmApi = createExecutorSessionApi({
    bridge: bridgeOf(),
    sessions: { get: async () => rangeRecordOf(events, () => head) },
    now: () => 2_000,
    projection: port,
  });
  expect(await warmApi.snapshot('exs_1')).toEqual(await coldApi.snapshot('exs_1'));
});
