// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import type { ExecutorSessionApi } from 'dsh-invest-executor-api';
import { SessionLifecycleError } from 'dsh-invest-executor-session';
import { createExecutorRouteHandler, type ExecutorApiHostOptions } from '../../../src/host/trading/executor-api-host.ts';
import type { TriggerFireResult } from '../../../src/host/trading/executor-session-triggers.ts';

function recorder(): { res: { statusCode: number; setHeader(name: string, value: string): void; write(chunk: string): void; end(body?: string): void }; body: () => string } {
  let body = '';
  return {
    body: () => body,
    res: {
      statusCode: 0,
      setHeader() {},
      write(chunk) { body += chunk; },
      end(chunk) { body += chunk ?? ''; },
    },
  };
}

it('routes a webhook post to the session trigger and returns the outcome', async () => {
  const calls: Array<{ id: string; triggerId: string; headers: Record<string, string> }> = [];
  const handler = createExecutorRouteHandler({
    api: {} as ExecutorSessionApi,
    body: async () => ({ signal: 'buy' }),
    fireWebhook: async (id, triggerId, input) => {
      calls.push({ id, triggerId, headers: input.headers as Record<string, string> });
      return { fired: true, fireId: 'tf_1', outcome: 'held' };
    },
  });
  const { res, body } = recorder();
  const handled = await handler(
    { method: 'POST', url: '/dsh-invest/executor-sessions/exs_1/triggers/trg_1/webhook', headers: { 'x-event-id': 'evt-1' } },
    res,
    '/executor-sessions/exs_1/triggers/trg_1/webhook',
  );
  expect(handled).toBe(true);
  expect(res.statusCode).toBe(200);
  expect(calls).toEqual([{ id: 'exs_1', triggerId: 'trg_1', headers: { 'x-event-id': 'evt-1' } }]);
  expect(JSON.parse(body())).toEqual({ fired: true, fireId: 'tf_1', outcome: 'held' });
});

it('maps a suppressed webhook to 409 and an unknown trigger to 404', async () => {
  const handlerFor = (result: TriggerFireResult): ReturnType<typeof createExecutorRouteHandler> =>
    createExecutorRouteHandler({ api: {} as ExecutorSessionApi, fireWebhook: async () => result } satisfies ExecutorApiHostOptions);
  for (const [reason, status] of [['cooldown', 409], ['unknown-trigger', 404], ['disarmed', 400]] as const) {
    const { res } = recorder();
    await handlerFor({ fired: false, reason })({ method: 'POST', url: '/', headers: {} }, res, '/executor-sessions/exs_1/triggers/trg_1/webhook');
    expect(res.statusCode).toBe(status);
  }
});

it('serves sampled equity and forwards agent/account/before/limit filters', async () => {
  const calls: unknown[] = [];
  const handler = createExecutorRouteHandler({
    api: {} as ExecutorSessionApi,
    readEquity: async (id, query) => {
      calls.push({ id, query });
      return { points: [{ at: 1, equity: 10, cash: 10, positionsValue: 0 }], hasOlder: false };
    },
  });
  const { res, body } = recorder();
  const handled = await handler(
    { method: 'GET', url: '/dsh-invest/executor-sessions/exs_1/equity?agent=agent-1&account=a1&before=500&limit=10', headers: {} },
    res,
    '/executor-sessions/exs_1/equity',
  );
  expect(handled).toBe(true);
  expect(res.statusCode).toBe(200);
  expect(calls).toEqual([{ id: 'exs_1', query: { agent: 'agent-1', account: 'a1', before: 500, limit: 10 } }]);
  expect(JSON.parse(body())).toEqual({ points: [{ at: 1, equity: 10, cash: 10, positionsValue: 0 }], hasOlder: false });
});

it('rejects a bad equity before cursor before sampling', async () => {
  const handler = createExecutorRouteHandler({
    api: {} as ExecutorSessionApi,
    readEquity: async () => ({ points: [], hasOlder: false }),
  });
  const { res } = recorder();
  await handler(
    { method: 'GET', url: '/dsh-invest/executor-sessions/exs_1/equity?before=0', headers: {} },
    res,
    '/executor-sessions/exs_1/equity',
  );
  expect(res.statusCode).toBe(400);
});

it('rejects a bad equity limit before sampling', async () => {
  const handler = createExecutorRouteHandler({
    api: {} as ExecutorSessionApi,
    readEquity: async () => ({ points: [], hasOlder: false }),
  });
  const { res } = recorder();
  await handler(
    { method: 'GET', url: '/dsh-invest/executor-sessions/exs_1/equity?limit=0', headers: {} },
    res,
    '/executor-sessions/exs_1/equity',
  );
  expect(res.statusCode).toBe(400);
});

it('answers 200/409 from the stop command result', async () => {
  for (const [ok, status] of [[true, 200], [false, 409]] as const) {
    const handler = createExecutorRouteHandler({
      api: {} as ExecutorSessionApi,
      controlSession: async () => ok,
    });
    const { res } = recorder();
    await handler(
      { method: 'POST', url: '/dsh-invest/executor-sessions/exs_1/stop', headers: {} },
      res,
      '/executor-sessions/exs_1/stop',
    );
    expect(res.statusCode).toBe(status);
  }
});

it('maps a stop refused by the session lifecycle to 409 instead of 500', async () => {
  const handler = createExecutorRouteHandler({
    api: {} as ExecutorSessionApi,
    controlSession: async () => { throw new SessionLifecycleError('invalid-transition', 'created -> session/stopped'); },
  });
  const { res, body } = recorder();
  const handled = await handler(
    { method: 'POST', url: '/dsh-invest/executor-sessions/exs_1/stop', headers: {} },
    res,
    '/executor-sessions/exs_1/stop',
  );
  expect(handled).toBe(true);
  expect(res.statusCode).toBe(409);
  expect(JSON.parse(body())).toEqual({ code: 'invalid-state', message: '当前状态不允许这个操作' });
});

it('账户摘要用结算币敞口，保留未读状态', async () => {
  const api = { snapshot: async () => ({
    positions: [{ accountId: 'a1', notional: '200' }],
    portfolio: { byAccount: [
      { accountId: 'a1', equity: '1', exposure: '0.0032', unrealizedPnl: '0.0008' },
      { accountId: 'a2', equity: null, exposure: '', unrealizedPnl: '' },
    ] },
  }) } as unknown as ExecutorSessionApi;
  const handler = createExecutorRouteHandler({ api });
  async function summary(accountId: string) {
    const { res, body } = recorder();
    await handler({ method: 'GET', url: '/', headers: {} }, res, `/executor-sessions/s/accounts/${accountId}/summary`);
    expect(res.statusCode).toBe(200);
    return JSON.parse(body()).summary;
  }
  expect(await summary('a1')).toMatchObject({ equity: 1, positionsValue: 0.0032, pnl: 0.0008 });
  expect(await summary('a2')).toMatchObject({ equity: null, positionsValue: null, pnl: null });
});

const ORDER_FORM = {
  currency: 'CNY',
  entries: [{ type: 'limit', fields: ['price'] }],
  quantity: { unit: 'share', minQty: 100, step: 100 },
  price: { tick: 0.01 },
} as const;

it('GET order-form 缺参数是 400，正常回 form', async () => {
  const calls: unknown[] = [];
  const handler = createExecutorRouteHandler({
    api: {} as ExecutorSessionApi,
    orderForm: async (id, input) => {
      calls.push({ id, input });
      return ORDER_FORM;
    },
  });
  const bad = recorder();
  await handler({ method: 'GET', url: '/dsh-invest/executor-sessions/es_1/order-form' }, bad.res, '/executor-sessions/es_1/order-form');
  expect(bad.res.statusCode).toBe(400);
  const ok = recorder();
  await handler(
    { method: 'GET', url: '/dsh-invest/executor-sessions/es_1/order-form?accountId=acc-1&ticker=600519' },
    ok.res,
    '/executor-sessions/es_1/order-form',
  );
  expect(ok.res.statusCode).toBe(200);
  expect(JSON.parse(ok.body())).toEqual({ form: ORDER_FORM });
  expect(calls).toEqual([{ id: 'es_1', input: { accountId: 'acc-1', ticker: '600519' } }]);
});

it('POST order-preview 回 { preview }，并校验必填字段', async () => {
  const body = { accountId: 'acc-1', ticker: '600519', side: 'buy', type: 'limit', qty: '100', price: '10' };
  const calls: unknown[] = [];
  const handler = createExecutorRouteHandler({
    api: {} as ExecutorSessionApi,
    body: async () => body,
    orderPreview: async (id, request) => {
      calls.push({ id, request });
      return { ok: true, qty: 100, price: 10, notional: 1_000 };
    },
  });
  const ok = recorder();
  await handler({ method: 'POST', url: '/dsh-invest/executor-sessions/es_1/order-preview' }, ok.res, '/executor-sessions/es_1/order-preview');
  expect(ok.res.statusCode).toBe(200);
  expect(JSON.parse(ok.body())).toEqual({ preview: { ok: true, qty: 100, price: 10, notional: 1_000 } });
  expect(calls).toEqual([{ id: 'es_1', request: body }]);
  const badHandler = createExecutorRouteHandler({
    api: {} as ExecutorSessionApi,
    body: async () => ({ accountId: 'acc-1' }),
    orderPreview: async () => null,
  });
  const bad = recorder();
  await badHandler({ method: 'POST', url: '/dsh-invest/executor-sessions/es_1/order-preview' }, bad.res, '/executor-sessions/es_1/order-preview');
  expect(bad.res.statusCode).toBe(400);
});

it('order-form 把 not-covered 映射成 400，把 not-found 映射成 404', async () => {
  for (const [error, status] of [
    [Object.assign(new Error('not-covered'), { code: 'not-covered' }), 400],
    [new Error('not-found'), 404],
    [new Error('account-not-found'), 404],
  ] as const) {
    const handler = createExecutorRouteHandler({ api: {} as ExecutorSessionApi, orderForm: async () => { throw error; } });
    const result = recorder();
    await handler(
      { method: 'GET', url: '/dsh-invest/executor-sessions/es_1/order-form?accountId=acc-1&ticker=600519' },
      result.res,
      '/executor-sessions/es_1/order-form',
    );
    expect(result.res.statusCode).toBe(status);
    expect(JSON.parse(result.body()).code).toBe(error instanceof Error ? error.message : String(error));
  }
});

it('POST order-preview 只带 notional 也可预览，session 原样转发', async () => {
  const calls: unknown[] = [];
  const handler = createExecutorRouteHandler({
    api: {} as ExecutorSessionApi,
    body: async () => ({ accountId: 'acc-1', ticker: 'AAPL', side: 'buy', type: 'notional', notional: 250, referencePrice: '100', session: 'extended' }),
    orderPreview: async (id, request) => {
      calls.push({ id, request });
      return { ok: true, qty: 2.5, price: 100, notional: 250 };
    },
  });
  const ok = recorder();
  await handler({ method: 'POST', url: '/dsh-invest/executor-sessions/es_1/order-preview' }, ok.res, '/executor-sessions/es_1/order-preview');
  expect(ok.res.statusCode).toBe(200);
  expect(calls).toEqual([{ id: 'es_1', request: { accountId: 'acc-1', ticker: 'AAPL', side: 'buy', type: 'notional', notional: 250, referencePrice: '100', session: 'extended' } }]);
});
