// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, test } from 'vitest';
import {
  parseExecutorSessionHeader,
  type ExecutorEvent,
  type ExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';
import {
  createMemoryExecutorSessionPersistence,
  type ExecutorSessionPersistence,
  type ExecutorSessionWriter,
} from 'dsh-invest-executor-session-persistence';
import { sampleHeader } from 'dsh-invest-executor-session-persistence/testing';
import { createExecutorSession, openExecutorSession } from '../src/session.ts';

const ev = (seq: number, type: ExecutorEvent['type'], data: unknown = {}): ExecutorEvent => ({
  v: 2,
  seq,
  at: 1762596180000 + seq,
  type,
  data,
});

const call = (seq: number, target: unknown): ExecutorEvent => ev(seq, 'action/call', {
  actionId: `a${seq}`, name: 'order.place', actor: 'human', args: {}, target,
});

const order = (seq: number, executorId: string, accountId: string): ExecutorEvent => ev(seq, 'order/ack', {
  clientOrderId: `c${seq}`, status: 'ack', executorId, accountId,
});

function header(sessionId = 's_1'): ExecutorSessionHeader {
  return parseExecutorSessionHeader({
    v: 4,
    kind: 'header',
    sessionId,
    seq: 0,
    createdAt: 1762596180000,
    by: 'human:lxy',
    timezone: 'Asia/Shanghai',
    restore: 'auto',
    agents: ['a1'],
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

/** 用 persistence 包的内存后端；本包只验证句柄语义，不复制一份后端实现。 */
function memoryPersistence(): ExecutorSessionPersistence {
  return createMemoryExecutorSessionPersistence();
}

function recording(persistence: ExecutorSessionPersistence): {
  calls: string[];
  persistence: ExecutorSessionPersistence;
} {
  const calls: string[] = [];
  const wrap = (writer: ExecutorSessionWriter): ExecutorSessionWriter => ({
    sessionId: writer.sessionId,
    header: writer.header,
    append: (events) => writer.append(events),
    flush: async () => {
      calls.push('flush');
      await writer.flush();
    },
    close: async () => {
      calls.push('close');
      await writer.close();
    },
  });
  return {
    calls,
    persistence: {
      create: async (value) => wrap(await persistence.create(value)),
      open: async (sessionId) => wrap(await persistence.open(sessionId)),
      list: () => persistence.list(),
      read: (sessionId, options) => persistence.read(sessionId, options),
      readHeader: (sessionId) => persistence.readHeader(sessionId),
      stat: (sessionId) => persistence.stat(sessionId),
      readCheckpoint: (sessionId) => persistence.readCheckpoint(sessionId),
      readCheckpointAt: (sessionId, asOfSeq) => persistence.readCheckpointAt(sessionId, asOfSeq),
      writeCheckpoint: (checkpoint) => persistence.writeCheckpoint(checkpoint),
    },
  };
}

test('creates at created/0 and advances through started then stopped', async () => {
  const persistence = memoryPersistence();
  const handle = await createExecutorSession({ header: header('s_1'), persistence });
  expect(handle.id).toBe('s_1');
  expect(handle.lastSeq).toBe(0);
  expect(handle.state).toBe('created');
  await handle.append([ev(1, 'session/created', { by: 'human:lxy' })]);
  expect(handle.state).toBe('created');
  await handle.append([ev(2, 'session/started', { by: 'human:lxy' })]);
  expect(handle.state).toBe('running');
  await handle.append([ev(3, 'session/stopped', { reason: 'operator' })]);
  expect(handle.state).toBe('stopped');
  expect(handle.lastSeq).toBe(3);
  expect((await persistence.read('s_1')).map((event) => event.seq)).toEqual([1, 2, 3]);
  await handle.close();
});

test('session/recovered is persisted but does not move the state', async () => {
  const persistence = memoryPersistence();
  const handle = await createExecutorSession({ header: header('s_1'), persistence });
  await handle.append([ev(1, 'session/created', { by: 'human:lxy' })]);
  await handle.append([ev(2, 'session/started', { by: 'human:lxy' })]);
  await handle.append([ev(3, 'session/recovered', { previousOwner: 'host:old', gapMs: 5000 })]);
  expect(handle.state).toBe('running');
  expect(handle.lastSeq).toBe(3);
  await handle.close();
});

test('rejects a non-contiguous batch before persistence and keeps lastSeq', async () => {
  const persistence = memoryPersistence();
  const handle = await createExecutorSession({ header: header('s_1'), persistence });
  await handle.append([ev(1, 'session/created', { by: 'human:lxy' }), ev(2, 'session/started', { by: 'human:lxy' })]);
  await expect(handle.append([ev(4, 'log/repaired', { truncatedToSeq: 2 })])).rejects.toMatchObject({
    code: 'sequence',
  });
  expect(handle.lastSeq).toBe(2);
  expect(handle.state).toBe('running');
  expect(await persistence.read('s_1')).toHaveLength(2);
  await handle.close();
});

test('rejects an older envelope before persistence', async () => {
  const persistence = memoryPersistence();
  const handle = await createExecutorSession({ header: header('s_1'), persistence });
  const older = { seq: 1, time: 1762596180001, type: 'session/created', data: { by: 'human:lxy' } };
  await expect(handle.append([older as unknown as ExecutorEvent])).rejects.toMatchObject({
    code: 'invalid-envelope',
  });
  expect(handle.lastSeq).toBe(0);
  expect(await persistence.read('s_1')).toEqual([]);
  await handle.close();
});

test('rejects a payload the 格式 guard refuses', async () => {
  const persistence = memoryPersistence();
  const handle = await createExecutorSession({ header: header('s_1'), persistence });
  await expect(handle.append([ev(1, 'session/started', {})])).rejects.toMatchObject({ code: 'invalid-event' });
  expect(handle.lastSeq).toBe(0);
  expect(await persistence.read('s_1')).toEqual([]);
  await handle.close();
});

test('session/recovered only appends while running', async () => {
  const persistence = memoryPersistence();
  const handle = await createExecutorSession({ header: header('s_1'), persistence });
  await expect(handle.append([ev(1, 'session/recovered', { previousOwner: 'host:old', gapMs: 0 })])).rejects
    .toMatchObject({ code: 'invalid-transition' });
  await handle.append([ev(1, 'session/created', { by: 'human:lxy' }), ev(2, 'session/started', { by: 'human:lxy' })]);
  await handle.append([ev(3, 'session/recovered', { previousOwner: 'host:old', gapMs: 0 })]);
  expect(handle.state).toBe('running');
  expect(handle.lastSeq).toBe(3);
  await handle.append([ev(4, 'session/stopped', { reason: 'operator' })]);
  await expect(handle.append([ev(5, 'session/recovered', { previousOwner: 'host:old', gapMs: 0 })])).rejects
    .toMatchObject({ code: 'invalid-transition' });
  expect(handle.lastSeq).toBe(4);
  await handle.close();
});

test('rejects foreign executor and account targets before persisting', async () => {
  const persistence = memoryPersistence();
  const handle = await createExecutorSession({ header: header('s_1'), persistence });
  await handle.append([ev(1, 'session/created', { by: 'human:lxy' }), ev(2, 'session/started', { by: 'human:lxy' })]);

  await expect(handle.append([call(3, { kind: 'executor', executorId: 'missing', accountId: 'acc-1' })])).rejects
    .toMatchObject({ code: 'foreign-target' });
  await expect(handle.append([call(3, { kind: 'executor', executorId: 'paper:binance:spot', accountId: 'other' })])).rejects
    .toMatchObject({ code: 'foreign-target' });
  await expect(handle.append([order(3, 'missing', 'acc-1')])).rejects.toMatchObject({ code: 'foreign-target' });
  await expect(handle.append([order(3, 'paper:binance:spot', 'other')])).rejects.toMatchObject({
    code: 'foreign-target',
  });
  await expect(handle.append([ev(3, 'reconcile/finished', { driftCount: 0, unresolvedCount: 0, accountId: 'other' })])).rejects
    .toMatchObject({ code: 'foreign-target' });

  expect(handle.lastSeq).toBe(2);
  expect(await persistence.read('s_1')).toHaveLength(2);
  await handle.close();
});

test('accepts compose targets and targets declared in header.accounts', async () => {
  const persistence = memoryPersistence();
  const handle = await createExecutorSession({ header: header('s_1'), persistence });
  await handle.append([ev(1, 'session/created', { by: 'human:lxy' }), ev(2, 'session/started', { by: 'human:lxy' })]);
  await handle.append([call(3, { kind: 'compose' })]);
  await handle.append([call(4, { kind: 'executor', executorId: 'paper:binance:spot', accountId: 'acc-1' })]);
  await handle.append([order(5, 'paper:binance:spot', 'acc-1')]);
  await handle.append([ev(6, 'reconcile/finished', { driftCount: 0, unresolvedCount: 0, accountId: 'acc-1' })]);
  expect(handle.lastSeq).toBe(6);
  expect(await persistence.read('s_1')).toHaveLength(6);
  await handle.close();
});

test('rejects an illegal transition without persisting or moving the state', async () => {
  const persistence = memoryPersistence();
  const handle = await createExecutorSession({ header: header('s_1'), persistence });
  await handle.append([ev(1, 'session/created', { by: 'human:lxy' }), ev(2, 'session/started', { by: 'human:lxy' })]);
  await expect(handle.append([ev(3, 'session/started', { by: 'human:lxy' })])).rejects.toMatchObject({
    code: 'invalid-transition',
  });
  expect(handle.state).toBe('running');
  expect(handle.lastSeq).toBe(2);
  expect((await persistence.read('s_1')).map((event) => event.seq)).toEqual([1, 2]);
  await handle.close();
});

test('stopped is terminal except for title/title', async () => {
  const persistence = memoryPersistence();
  const handle = await createExecutorSession({ header: header('s_1'), persistence });
  await handle.append([ev(1, 'session/created', { by: 'human:lxy' }), ev(2, 'session/started', { by: 'human:lxy' })]);
  await handle.append([ev(3, 'session/stopped', { reason: 'operator' })]);
  await expect(handle.append([ev(4, 'log/repaired', { truncatedToSeq: 3 })])).rejects.toMatchObject({
    code: 'invalid-transition',
  });
  expect(handle.lastSeq).toBe(3);
  await handle.append([ev(4, 'title/title', { title: 'BTC paper run' })]);
  expect(handle.state).toBe('stopped');
  expect(handle.lastSeq).toBe(4);
  await handle.close();
});

test('failed is terminal except for title/title', async () => {
  const persistence = memoryPersistence();
  const handle = await createExecutorSession({ header: header('s_1'), persistence });
  await handle.append([
    ev(1, 'session/created', { by: 'human:lxy' }),
    ev(2, 'session/started', { by: 'human:lxy' }),
    ev(3, 'session/failed', { code: 'clock-crash' }),
  ]);
  expect(handle.state).toBe('failed');
  await expect(handle.append([ev(4, 'cycle/start', { cycleId: 'c1', stimulus: {} })])).rejects.toMatchObject({
    code: 'invalid-transition',
  });
  await handle.append([ev(4, 'title/title', { title: 'halted' })]);
  expect(handle.state).toBe('failed');
  expect(await persistence.read('s_1')).toHaveLength(4);
  await handle.close();
});

test('a batch that stops midway rejects a later non-title event as a whole', async () => {
  const persistence = memoryPersistence();
  const handle = await createExecutorSession({ header: header('s_1'), persistence });
  await expect(handle.append([
    ev(1, 'session/created', { by: 'human:lxy' }),
    ev(2, 'session/started', { by: 'human:lxy' }),
    ev(3, 'session/stopped', { reason: 'operator' }),
    ev(4, 'log/repaired', { truncatedToSeq: 1 }),
  ])).rejects.toMatchObject({ code: 'invalid-transition' });
  expect(handle.state).toBe('created');
  expect(handle.lastSeq).toBe(0);
  expect(await persistence.read('s_1')).toEqual([]);
  await handle.close();
});

test('an empty batch is a no-op', async () => {
  const persistence = memoryPersistence();
  const handle = await createExecutorSession({ header: header('s_1'), persistence });
  await handle.append([]);
  expect(handle.lastSeq).toBe(0);
  expect(handle.state).toBe('created');
  await handle.close();
});

test('open restores header, lastSeq and state from the log', async () => {
  const persistence = memoryPersistence();
  const created = await createExecutorSession({ header: header('s_1'), persistence });
  await created.append([ev(1, 'session/created', { by: 'human:lxy' }), ev(2, 'session/started', { by: 'human:lxy' })]);
  await created.close();

  const reopened = await openExecutorSession({ sessionId: 's_1', persistence });
  expect(reopened.id).toBe('s_1');
  expect(reopened.lastSeq).toBe(2);
  expect(reopened.state).toBe('running');
  expect(reopened.header.sessionId).toBe('s_1');
  await expect(reopened.append([ev(4, 'log/repaired', { truncatedToSeq: 2 })])).rejects.toMatchObject({
    code: 'sequence',
  });
  await reopened.close();
});

test('open folds a recovered event without moving the state', async () => {
  const persistence = memoryPersistence();
  const created = await createExecutorSession({ header: header('s_1'), persistence });
  await created.append([
    ev(1, 'session/created', { by: 'human:lxy' }),
    ev(2, 'session/started', { by: 'human:lxy' }),
    ev(3, 'session/recovered', { previousOwner: 'host:old', gapMs: 0 }),
  ]);
  await created.close();

  const reopened = await openExecutorSession({ sessionId: 's_1', persistence });
  expect(reopened.state).toBe('running');
  expect(reopened.lastSeq).toBe(3);
  await reopened.close();
});

test('open rejects a missing session as not-found', async () => {
  const persistence = memoryPersistence();
  await expect(openExecutorSession({ sessionId: 'missing', persistence })).rejects.toMatchObject({
    code: 'not-found',
  });
});

test('create rejects a non-header as invalid-header', async () => {
  const persistence = memoryPersistence();
  const oldHeader = {
    type: 'executor-session', version: 1, executorSessionId: 's_1',
  } as unknown as ExecutorSessionHeader;
  await expect(createExecutorSession({ header: oldHeader, persistence })).rejects.toMatchObject({
    code: 'invalid-header',
  });
  expect(await persistence.list()).toEqual([]);
});

test('create propagates a duplicate from persistence', async () => {
  const persistence = memoryPersistence();
  await createExecutorSession({ header: header('s_1'), persistence });
  await expect(createExecutorSession({ header: header('s_1'), persistence })).rejects.toMatchObject({
    code: 'duplicate',
  });
});

test('events replays in order from an inclusive seq', async () => {
  const persistence = memoryPersistence();
  const handle = await createExecutorSession({ header: header('s_1'), persistence });
  await handle.append([
    ev(1, 'session/created', { by: 'human:lxy' }),
    ev(2, 'title/title', { title: 'one' }),
    ev(3, 'title/title', { title: 'two' }),
  ]);

  const fromTwo: number[] = [];
  for await (const event of handle.events({ fromSeq: 2 })) fromTwo.push(event.seq);
  expect(fromTwo).toEqual([2, 3]);

  const all: number[] = [];
  for await (const event of handle.events()) all.push(event.seq);
  expect(all).toEqual([1, 2, 3]);
  await handle.close();
});

test('close is idempotent, does not flush, and closes the writer', async () => {
  const recorder = recording(memoryPersistence());
  const handle = await createExecutorSession({ header: header('s_1'), persistence: recorder.persistence });
  await handle.append([ev(1, 'session/created', { by: 'human:lxy' })]);
  await handle.close();
  await handle.close();
  expect(recorder.calls).toEqual(['close']);
  await expect(handle.append([ev(2, 'title/title', { title: 'late' })])).rejects.toMatchObject({ code: 'closed' });
  await expect(handle.flush()).rejects.toMatchObject({ code: 'closed' });
});

test('flush delegates to the writer even before an append', async () => {
  const recorder = recording(memoryPersistence());
  const handle = await createExecutorSession({ header: header('s_2'), persistence: recorder.persistence });
  await handle.flush();
  expect(recorder.calls).toEqual(['flush']);
  const seqs: number[] = [];
  for await (const event of handle.events()) seqs.push(event.seq);
  expect(seqs).toEqual([]);
  await handle.close();
});

test('serializes concurrent appends instead of double-claiming a seq', async () => {
  const persistence = memoryPersistence();
  const handle = await createExecutorSession({ header: header('s_1'), persistence });
  await Promise.all([
    handle.append([ev(1, 'session/created', { by: 'human:lxy' })]),
    handle.append([ev(2, 'session/started', { by: 'human:lxy' })]),
  ]);
  expect((await persistence.read('s_1')).map((event) => event.seq)).toEqual([1, 2]);
  expect(handle.state).toBe('running');
  await handle.close();
});
