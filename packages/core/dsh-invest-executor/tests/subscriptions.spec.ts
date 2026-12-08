// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { actionCallOf, createComposeExecutor } from '../src/compose.ts';
import type { ActionCall, PendingExecutorEvent } from '../src/contract.ts';
import { createSubscriptionActions, type SubscriptionPort } from '../src/subscriptions.ts';
import { account, call, expectValid, fakeExecutor } from './helpers/fixtures.ts';

const EXEC = 'paper:binance:linear-usdt';
const E1 = { kind: 'executor', executorId: EXEC, accountId: 'a1' } as const;

function fakePort(options: {
  open?: SubscriptionPort['open'];
  close?: SubscriptionPort['close'];
} = {}) {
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

function agentCall(overrides: Partial<ActionCall> = {}): ActionCall {
  return call('subscribe', { kind: 'compose' }, {
    actionId: 'a1',
    actor: 'agent',
    admission: 'next-step',
    args: { kind: 'bars', key: { venue: 'binance' } },
    agentSessionId: 's1',
    ...overrides,
  });
}

function build(port: SubscriptionPort, appended: PendingExecutorEvent[] = []) {
  return createComposeExecutor({
    ownActions: createSubscriptionActions(port),
    executors: [fakeExecutor(EXEC, account('a1'))],
    append: async (event) => { appended.push(event); },
    now: () => 100,
  });
}

it('opens a subscription for an agent and returns its subscriptionId', async () => {
  const { port, opened } = fakePort();
  const subscribe = createSubscriptionActions(port).find((action) => action.descriptor.name === 'subscribe')!;
  const result = await subscribe.execute(agentCall());
  expect(result).toMatchObject({ status: 'accepted', data: { subscriptionId: 'sub_1' } });
  expect(opened).toEqual([{ agentSessionId: 's1', kind: 'bars', key: { venue: 'binance' } }]);
});

it('closes a subscription for its owner and throws unknown-subscription when the port refuses', async () => {
  const { port, closed } = fakePort();
  const unsubscribe = createSubscriptionActions(port).find((action) => action.descriptor.name === 'unsubscribe')!;
  await expect(unsubscribe.execute(agentCall({ name: 'unsubscribe', args: { subscriptionId: 'sub_1' } })))
    .resolves.toEqual({ status: 'accepted', data: { subscriptionId: 'sub_1' } });
  expect(closed).toEqual([{ agentSessionId: 's1', subscriptionId: 'sub_1' }]);

  const foreign = createSubscriptionActions(fakePort({ close: async () => false }).port)
    .find((action) => action.descriptor.name === 'unsubscribe')!;
  await expect(foreign.execute(agentCall({ name: 'unsubscribe', args: { subscriptionId: 'sub_9' } })))
    .rejects.toMatchObject({ code: 'unknown-subscription' });
});

it('rejects a missing agentSessionId and a non-agent actor without touching the port', async () => {
  const { port, opened, closed } = fakePort();
  const actions = createSubscriptionActions(port);
  const subscribe = actions.find((action) => action.descriptor.name === 'subscribe')!;
  const unsubscribe = actions.find((action) => action.descriptor.name === 'unsubscribe')!;

  await expect(subscribe.execute(agentCall({ agentSessionId: undefined })))
    .resolves.toMatchObject({ status: 'rejected', data: { code: 'missing-agent-session' } });
  await expect(subscribe.execute(agentCall({ agentSessionId: '   ' })))
    .resolves.toMatchObject({ status: 'rejected', data: { code: 'missing-agent-session' } });
  await expect(subscribe.execute(agentCall({ actor: 'human' })))
    .resolves.toMatchObject({ status: 'rejected', data: { code: 'bad-actor' } });
  await expect(unsubscribe.execute(agentCall({ name: 'unsubscribe', actor: 'loop', args: { subscriptionId: 'sub_1' } })))
    .resolves.toMatchObject({ status: 'rejected', data: { code: 'bad-actor' } });
  expect(opened).toEqual([]);
  expect(closed).toEqual([]);
});

it('rejects malformed args without touching the port', async () => {
  const { port, opened, closed } = fakePort();
  const actions = createSubscriptionActions(port);
  const subscribe = actions.find((action) => action.descriptor.name === 'subscribe')!;
  const unsubscribe = actions.find((action) => action.descriptor.name === 'unsubscribe')!;

  const badSubscribeArgs: unknown[] = [
    undefined, null, 'bars', [], {},
    { kind: '', key: {} },
    { kind: '   ', key: {} },
    { kind: 'bars' },
    { kind: 'bars', key: undefined },
  ];
  for (const args of badSubscribeArgs) {
    await expect(subscribe.execute(agentCall({ args })))
      .resolves.toMatchObject({ status: 'rejected', data: { code: 'bad-args' } });
  }

  const badUnsubscribeArgs: unknown[] = [undefined, null, [], {}, { subscriptionId: '' }, { subscriptionId: '  ' }, { subscriptionId: 1 }];
  for (const args of badUnsubscribeArgs) {
    await expect(unsubscribe.execute(agentCall({ name: 'unsubscribe', args })))
      .resolves.toMatchObject({ status: 'rejected', data: { code: 'bad-args' } });
  }
  expect(opened).toEqual([]);
  expect(closed).toEqual([]);
});

it('preserves the ComposeError code when runOwn catches a refusing unsubscribe', async () => {
  const appended: PendingExecutorEvent[] = [];
  const { port } = fakePort({ close: async () => false });
  const compose = build(port, appended);
  const request = agentCall({ actionId: 'u1', name: 'unsubscribe', args: { subscriptionId: 'sub_9' } });
  await compose.submit(request);
  compose.claim('next-step');

  const result = await compose.runOwn(request);
  expect(result).toMatchObject({ status: 'rejected', data: { code: 'unknown-subscription' } });
  expect((result.data as { error: string }).error).toContain('unknown-subscription');
  expect(appended.at(-1)).toMatchObject({
    v: 2,
    type: 'action/result',
    data: { actionId: 'u1', status: 'rejected', data: { code: 'unknown-subscription' } },
  });
  expectValid(appended);
});

it('preserves agentSessionId through compose submit, the inbox item and actionCallOf', async () => {
  const appended: PendingExecutorEvent[] = [];
  const { port } = fakePort();
  const compose = build(port, appended);

  await compose.submit(agentCall({ actionId: 'a1' }));
  expect(appended[0]).toMatchObject({ v: 2, type: 'action/call', data: { actionId: 'a1', name: 'subscribe', agentSessionId: 's1' } });
  const item = compose.inbox()[0]!;
  expect(item).toMatchObject({ actionId: 'a1', agentSessionId: 's1' });
  expect(actionCallOf(item)).toMatchObject({ actionId: 'a1', agentSessionId: 's1' });

  // 日志的 action/rejected 只有 {actionId, reason}，agentSessionId 不落在拒绝载荷里。
  await expect(compose.submit(agentCall({ actionId: 'a2', name: 'unknown' }))).rejects.toMatchObject({ code: 'unknown-action' });
  expect(appended.at(-1)).toEqual({ v: 2, type: 'action/rejected', data: { actionId: 'a2', reason: 'unknown-action' } });
  expectValid(appended);
});

it('carries agentSessionId into an executor-owned action and its execute call', async () => {
  const appended: PendingExecutorEvent[] = [];
  const executor = fakeExecutor(EXEC, account('a1'));
  const compose = createComposeExecutor({
    ownActions: createSubscriptionActions(fakePort().port),
    executors: [executor],
    append: async (event) => { appended.push(event); },
    now: () => 100,
  });

  await compose.submit(agentCall({
    actionId: 'o1', name: 'order.place', target: E1,
    args: { symbol: 'BTCUSDT', side: 'buy', qty: '0.02' },
  }));
  expect(appended[0]).toMatchObject({ v: 2, type: 'action/call', data: { actionId: 'o1', target: E1, agentSessionId: 's1' } });
  expect(actionCallOf(executor.inbox()[0]!)).toMatchObject({ actionId: 'o1', name: 'order.place', agentSessionId: 's1' });

  await executor.pumpOne();
  expect(executor.calls[0]).toMatchObject({ actionId: 'o1', name: 'order.place', agentSessionId: 's1' });
  expectValid(appended);
});

it('lists subscribe and unsubscribe alongside the executor order actions', () => {
  const { port } = fakePort();
  const compose = build(port);
  expect(compose.ownActions().map((action) => action.name)).toEqual(['subscribe', 'unsubscribe']);
  expect(compose.actions().map((action) => action.name)).toEqual(['subscribe', 'unsubscribe', 'order.place', 'order.cancel']);
  expect(compose.actions().find((action) => action.name === 'order.place')).toMatchObject({ owner: 'executor', target: E1 });
  for (const descriptor of compose.ownActions()) {
    expect(descriptor).toMatchObject({ owner: 'compose', riskClass: 'write', inputSchema: { type: 'object' } });
    expect(descriptor.available).toBeUndefined();
  }
});

it('把通道的 key 契约挂到 subscribe 的参数说明上', () => {
  const docs = [
    {
      kind: 'bars',
      title: 'K 线',
      schema: { type: 'object', required: ['venue', 'symbol'], properties: { symbol: { type: 'string' } } },
      example: { venue: 'binance', symbol: 'NVDAUSDT' },
    },
    { kind: 'dataset', schema: { type: 'object', required: ['dataset'] }, example: { dataset: 'x:y' } },
  ];
  const subscribe = createSubscriptionActions(fakePort().port, docs)
    .find((action) => action.descriptor.name === 'subscribe')!;
  const schema = subscribe.descriptor.inputSchema as Record<string, any>;
  expect(schema.properties.kind.enum).toEqual(['bars', 'dataset']);
  expect(schema.properties.key.oneOf).toHaveLength(2);
  expect(schema.properties.key.oneOf[0].examples).toEqual([{ venue: 'binance', symbol: 'NVDAUSDT' }]);
  expect(schema.examples).toEqual([
    { kind: 'bars', key: { venue: 'binance', symbol: 'NVDAUSDT' } },
    { kind: 'dataset', key: { dataset: 'x:y' } },
  ]);
  /* 没有通道文档时保持最简形状，不编造 key。 */
  const bare = createSubscriptionActions(fakePort().port)
    .find((action) => action.descriptor.name === 'subscribe')!;
  expect((bare.descriptor.inputSchema as Record<string, any>).properties.key).toEqual({});
});
