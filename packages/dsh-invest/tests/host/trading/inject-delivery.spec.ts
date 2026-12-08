import { expect, it } from 'vitest';
import type { PendingExecutorEvent } from 'dsh-invest-executor';
import { createInjectionDelivery, injectionBodyOf, recoverInjections } from '../../../src/host/trading/inject-delivery.ts';
import type { MuxSubscriptionDelivery } from '../../../src/host/mux/session-subscriptions.ts';

const frame = (payload: unknown = { close: 100 }): MuxSubscriptionDelivery => ({
  agentSessionId: 'agent-1',
  subscriptionId: 'sub_1',
  kind: 'bars',
  key: { venue: 'binance', symbol: 'BTCUSDT' },
  payload,
  meta: { asOf: 1_000 },
});

function rig(agents: unknown = { get: () => ({ followup: () => undefined }) }) {
  const events: PendingExecutorEvent[] = [];
  const deliver = createInjectionDelivery({
    append: async (_input, event) => { events.push(event); },
    agents: () => agents,
    now: () => 5_000,
    newId: () => 'abc123',
  });
  return { events, deliver };
}

it('writes prepared, sent, delivered for an online agent', async () => {
  const calls: unknown[] = [];
  const { events, deliver } = rig({ get: () => ({ followup: (input: unknown) => { calls.push(input); } }) });
  const result = await deliver(frame());
  expect(events.map((event) => event.type)).toEqual(['inject/prepared', 'inject/sent', 'inject/delivered']);
  const prepared = events[0]!.data as Record<string, unknown>;
  expect(prepared['injectionId']).toBe('inj_abc123');
  expect(prepared['messageId']).toBe('msg_inj_abc123');
  expect(prepared['subscriptionId']).toBe('sub_1');
  expect(prepared['agentSessionId']).toBe('agent-1');
  expect(prepared['digest']).toMatch(/^sha256:[0-9a-f]{64}$/);
  expect(prepared['source']).toMatchObject({ kind: 'bars', at: 1_000 });
  expect((prepared['text'] as string)).toContain('收 100');
  expect(result).toEqual({ messageId: 'msg_inj_abc123', agentSeq: 1 });
  expect(calls[0]).toMatchObject({ id: 'msg_inj_abc123', role: 'user', content: [{ type: 'text' }] });
});

it('fails without sending when the agent is offline', async () => {
  const { events, deliver } = rig({ get: () => undefined });
  await expect(deliver(frame())).resolves.toEqual({});
  expect(events.map((event) => event.type)).toEqual(['inject/prepared', 'inject/failed']);
  expect(events[1]!.data).toEqual({ injectionId: 'inj_abc123', reason: 'offline' });
});

it('fails when followup throws and never writes delivered', async () => {
  const { events, deliver } = rig({ get: () => ({ followup: () => { throw new Error('boom'); } }) });
  await expect(deliver(frame())).resolves.toEqual({});
  expect(events.map((event) => event.type)).toEqual(['inject/prepared', 'inject/failed']);
  expect((events[1]!.data as { reason: string }).reason).toContain('throws:boom');
});

it('truncates the body to 16 KiB of UTF-8 without breaking the digest rule', () => {
  const body = injectionBodyOf(frame({ blob: 'x'.repeat(40_000) }));
  expect(Buffer.byteLength(body, 'utf8')).toBeLessThanOrEqual(16_384);
  const small = injectionBodyOf(frame());
  expect(small.startsWith('bars')).toBe(true);
  // 帧自带正文时原样使用，不再折 JSON
  expect(injectionBodyOf({ ...frame(), text: '触发器 up-EWY 触发' })).toBe('触发器 up-EWY 触发');
});

function preparedEvents(): Parameters<typeof recoverInjections>[0]['events'] {
  return [{
    v: 2, seq: 1, at: 1_000, type: 'inject/prepared',
    data: {
      injectionId: 'inj_1', subscriptionId: 'sub_1', agentSessionId: 'agent-1',
      source: { kind: 'bars', key: 'btc' }, messageId: 'msg_inj_1',
      digest: 'sha256:x', text: 'payload',
    },
  }];
}

it('completes a prepared injection found in the agent inbox without resending', async () => {
  const appended: PendingExecutorEvent[] = [];
  const sent: unknown[] = [];
  const count = await recoverInjections({
    events: preparedEvents(),
    append: async (event) => { appended.push(event); },
    agents: () => ({ get: () => ({ followup: (input: unknown) => sent.push(input) }) }),
    hasMessage: () => true,
  });
  expect(count).toBe(1);
  expect(sent).toEqual([]);
  expect(appended.map((event) => event.type)).toEqual(['inject/delivered']);
});

it('resends the same messageId when the inbox has no copy', async () => {
  const appended: PendingExecutorEvent[] = [];
  const sent: Array<{ id?: string }> = [];
  await recoverInjections({
    events: preparedEvents(),
    append: async (event) => { appended.push(event); },
    agents: () => ({ get: () => ({ followup: (input: { id?: string }) => sent.push(input) }) }),
    hasMessage: () => false,
    now: () => 2_000,
  });
  expect(sent.map((entry) => entry.id)).toEqual(['msg_inj_1']);
  expect(appended.map((event) => event.type)).toEqual(['inject/sent', 'inject/delivered']);
});

it('fails a sent injection whose agent is offline instead of resending forever', async () => {
  const appended: PendingExecutorEvent[] = [];
  await recoverInjections({
    events: [
      ...preparedEvents(),
      { v: 2, seq: 2, at: 1_100, type: 'inject/sent', data: { injectionId: 'inj_1', at: 1_100 } },
    ],
    append: async (event) => { appended.push(event); },
    agents: () => ({ get: () => undefined }),
  });
  expect(appended.map((event) => event.type)).toEqual(['inject/failed']);
});
