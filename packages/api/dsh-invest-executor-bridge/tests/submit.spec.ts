// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { createExecutorBridge } from '../src/bridge.ts';
import { fakeCompose } from './helpers/fake-compose.ts';
import { call } from './helpers/fixtures.ts';

const EXEC = 'paper:binance:linear-usdt';

it('rejects a missing target without calling compose.submit', async () => {
  const compose = fakeCompose();
  const bridge = createExecutorBridge(compose);
  expect(await bridge.submit({ ...call(), target: undefined as never })).toEqual({ ok: false, code: 'missing-target', message: 'target is required' });
  expect(await bridge.submit({ ...call(), target: null as never })).toMatchObject({ ok: false, code: 'missing-target' });
  expect(compose.submits).toHaveLength(0);
});

it('rejects an incomplete executor target without calling compose.submit', async () => {
  const compose = fakeCompose();
  const bridge = createExecutorBridge(compose);
  expect(await bridge.submit(call({ target: { kind: 'executor', executorId: '', accountId: 'a1' } as never }))).toMatchObject({ ok: false, code: 'missing-target' });
  expect(await bridge.submit(call({ target: { kind: 'executor', executorId: EXEC, accountId: '' } as never }))).toMatchObject({ ok: false, code: 'missing-target' });
  expect(compose.submits).toHaveLength(0);
});

it('rejects an unknown target kind without calling compose.submit', async () => {
  const compose = fakeCompose();
  const bridge = createExecutorBridge(compose);
  expect(await bridge.submit(call({ target: { kind: 'host' } as never }))).toEqual({ ok: false, code: 'foreign-target', message: 'target is not routed by this compose' });
  expect(compose.submits).toHaveLength(0);
});

it('passes a valid call through unchanged and returns the queued result', async () => {
  const compose = fakeCompose({ executors: [{ executorId: EXEC, accountId: 'a1' }] });
  const bridge = createExecutorBridge(compose);
  const action = call();
  const before = structuredClone(action);
  await expect(bridge.submit(action)).resolves.toEqual({ ok: true, actionId: 'a1', status: 'queued' });
  expect(action).toEqual(before);
  expect(compose.submits[0]).toBe(action);
});

it('grows only the executor inbox for an executor target', async () => {
  const compose = fakeCompose({ executors: [{ executorId: EXEC, accountId: 'a1' }] });
  const bridge = createExecutorBridge(compose);
  await bridge.submit(call({ actionId: 'a' }));
  expect(compose.executorInboxes[EXEC]).toHaveLength(1);
  expect(compose.executorInboxes[EXEC]![0]).toMatchObject({
    actionId: 'a', owner: 'executor', target: { kind: 'executor', executorId: EXEC, accountId: 'a1' },
  });
  expect(compose.ownInbox).toEqual([]);
  expect(bridge.inbox().map((entry) => [entry.actionId, entry.owner])).toEqual([['a', 'executor']]);
});

it('grows only the compose inbox for a compose target', async () => {
  const compose = fakeCompose({ executors: [{ executorId: EXEC, accountId: 'a1' }] });
  const bridge = createExecutorBridge(compose);
  await bridge.submit(call({ actionId: 'p', name: 'compose.pause', target: { kind: 'compose' } }));
  expect(compose.ownInbox).toHaveLength(1);
  expect(compose.ownInbox[0]).toMatchObject({ actionId: 'p', owner: 'compose', target: { kind: 'compose' } });
  expect(compose.executorInboxes[EXEC]).toEqual([]);
  expect(bridge.inbox().map((entry) => [entry.actionId, entry.owner])).toEqual([['p', 'compose']]);
});

it('maps compose rejection codes to stable bridge codes', async () => {
  const cases = [
    ['foreign-target', 'foreign-target'],
    ['unknown-action', 'unknown-action'],
    ['bad-admission', 'bad-admission'],
    ['closed', 'closed'],
    ['duplicate', 'rejected'],
    ['bad-owner', 'rejected'],
    ['invalid-composition', 'rejected'],
  ] as const;
  for (const [composeCode, bridgeCode] of cases) {
    const compose = fakeCompose({
      executors: [{ executorId: EXEC, accountId: 'a1' }],
      submitError: Object.assign(new Error('internal detail'), { code: composeCode }),
    });
    const bridge = createExecutorBridge(compose);
    const result = await bridge.submit(call());
    expect(result).toMatchObject({ ok: false, code: bridgeCode });
    expect(JSON.stringify(result)).not.toContain('internal detail');
    expect(compose.submits).toHaveLength(1);
  }
});
