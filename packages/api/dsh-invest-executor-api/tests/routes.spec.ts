// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { createExecutorSessionRoutes } from '../src/routes.ts';
import { apiOf, bridgeOf, event, listing, recordOf, sourceWith } from './fixtures.ts';
import { createExecutorSessionApi } from '../src/api.ts';
import type { ActionCall } from 'dsh-invest-executor';

const PERP = 'paper:binance:linear-usdt';

it('rejects a body without a target before touching the bridge', async () => {
  const bridge = bridgeOf([listing()]);
  const routes = createExecutorSessionRoutes(
    createExecutorSessionApi({ bridge, sessions: sourceWith(recordOf([])), now: () => 0 }),
    { newActionId: () => 'act-new' },
  );
  const reply = await routes({ method: 'POST', path: '/dsh-invest/executor-sessions/exs_1/actions', body: { name: 'order.place' } });
  expect(reply).toMatchObject({ ok: false, status: 400, code: 'missing-target' });
});

it('dispatches snapshot and submit', async () => {
  const bridge = bridgeOf();
  const api = createExecutorSessionApi({
    bridge,
    sessions: sourceWith(recordOf([event(1, 'session/created', { by: 'human' })])),
    now: () => 0,
  });
  const routes = createExecutorSessionRoutes(api, { newActionId: () => 'act-new' });
  const snapshot = await routes({ method: 'GET', path: '/dsh-invest/executor-sessions/exs_1' });
  expect(snapshot).toMatchObject({ ok: true, status: 200, body: { executorSessionId: 'exs_1' } });

  const submitted = await routes({
    method: 'POST', path: '/dsh-invest/executor-sessions/exs_1/actions',
    body: { name: 'order.place', target: { kind: 'executor', executorId: PERP, accountId: 'a-perp' }, args: { symbol: 'BTCUSDT' } },
  });
  expect(submitted).toMatchObject({ ok: true, status: 200, body: { ok: true, actionId: 'act-1' } });
});

it('passes the agent session through when an agent submits an action', async () => {
  const calls: ActionCall[] = [];
  const api = createExecutorSessionApi({
    bridge: {
      listActions: () => [listing()],
      inbox: () => [],
      async submit(call) {
        calls.push(call);
        return { ok: true, actionId: call.actionId, status: 'queued' };
      },
    },
    sessions: sourceWith(recordOf([event(1, 'session/created', { by: 'human' })])),
    now: () => 0,
  });
  const routes = createExecutorSessionRoutes(api, { newActionId: () => 'act-new' });
  await routes({
    method: 'POST', path: '/dsh-invest/executor-sessions/exs_1/actions',
    body: {
      name: 'subscribe', target: { kind: 'compose' }, actor: 'agent', agentSessionId: 'agent-1',
      args: { kind: 'bars', key: { symbol: 'BTCUSDT' } },
    },
  });
  expect(calls[0]).toMatchObject({
    name: 'subscribe', actor: 'agent', agentSessionId: 'agent-1', target: { kind: 'compose' },
  });
});
