// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * agent 订阅端口：一条订阅 = broker 里一条引用，帧折成一次投递。
 *
 * 这些行为失败时都很安静：close 没真停上游、外来 close 停掉了别人的订阅、投递乱序、
 * 投递失败把整条链带走。用例把手动 sink 与投递回调的记录直接钉死。
 * @module tests/host/trading/session-subscriptions
 */

import { describe, expect, it } from 'vitest';
import type { MuxBroker } from '../../../src/host/mux/broker.ts';
import type { MuxHandle, MuxOpenRequest } from '../../../src/host/mux/server.ts';
import { createMuxSessionSubscriptions, type LocalSourceInput, type MuxSubscriptionDelivery } from '../../../src/host/mux/session-subscriptions.ts';
import { flush } from './helpers/executor-session.ts';

const KEY = { venue: 'binance', family: 'spot', symbol: 'BTCUSDT', timeframe: '1m' };

/** 替身 broker：记下每条请求与每个 stop。 */
function fakeBroker(): {
  broker: Pick<MuxBroker, 'subscribe'>;
  requests: MuxOpenRequest[];
  stops: string[];
} {
  const requests: MuxOpenRequest[] = [];
  const stops: string[] = [];
  return {
    requests,
    stops,
    broker: {
      async subscribe(request) {
        requests.push(request);
        return { stop: () => { stops.push(request.kind); } };
      },
    },
  };
}

function portOf(options: {
  broker: Pick<MuxBroker, 'subscribe'>;
  workshop?: (agentSessionId: string) => string | undefined | Promise<string | undefined>;
  deliver?: (input: MuxSubscriptionDelivery) => Promise<{ messageId?: string; agentSeq?: number }>;
  agentDeny?: (kind: string, key: unknown) => string | undefined;
  warn?: (message: string) => void;
  maxPending?: number;
  marketFloorMs?: number;
  localSourceOf?: (input: LocalSourceInput) => { start: (push: (payload: unknown) => void, signal: AbortSignal) => () => void } | undefined;
}) {
  return createMuxSessionSubscriptions({
    broker: options.broker,
    workspaceOf: options.workshop ?? (() => 'ws'),
    deliver: options.deliver ?? (async () => ({ messageId: 'msg_1', agentSeq: 1 })),
    ...(options.agentDeny === undefined ? {} : { agentDeny: options.agentDeny }),
    ...(options.warn === undefined ? {} : { warn: options.warn }),
    ...(options.maxPending === undefined ? {} : { maxPending: options.maxPending }),
    ...(options.marketFloorMs === undefined ? {} : { marketFloorMs: options.marketFloorMs }),
    ...(options.localSourceOf === undefined ? {} : { localSourceOf: options.localSourceOf }),
  });
}

describe('会话账户通道走会话账本', () => {
  it('用 executorSessionId 打开时由本地源推送，不碰 broker', async () => {
    const fake = fakeBroker();
    const delivered: MuxSubscriptionDelivery[] = [];
    let pushed: ((payload: unknown) => void) | undefined;
    let stops = 0;
    const port = portOf({
      broker: fake.broker,
      deliver: async (input) => { delivered.push(input); return {}; },
      localSourceOf: (input) => input.kind === 'orders'
        ? { start: (push) => { pushed = push; return () => { stops += 1; }; } }
        : undefined,
    });

    const { subscriptionId } = await port.open({ agentSessionId: 's1', kind: 'orders', key: {}, executorSessionId: 'es_1' });
    expect(fake.requests).toHaveLength(0);
    pushed?.({ clientOrderId: 'c1', status: 'ack' });
    await flush();
    expect(delivered[0]).toMatchObject({ kind: 'orders', key: {}, subscriptionId });

    expect(await port.close({ agentSessionId: 's1', subscriptionId })).toBe(true);
    expect(stops).toBe(1);
    expect(fake.stops).toHaveLength(0);
  });
});

describe('行情地板按会话释放', () => {
  it('closeAll 之后同一会话重新订阅，立即收到下一帧行情', async () => {
    const fake = fakeBroker();
    const delivered: MuxSubscriptionDelivery[] = [];
    const port = portOf({
      broker: fake.broker,
      marketFloorMs: 60_000,
      deliver: async (input) => { delivered.push(input); return {}; },
    });
    await port.open({ agentSessionId: 's1', kind: 'ticker', key: KEY });
    fake.requests[0]!.sink.push({ price: 1 });
    await flush();
    expect(delivered).toHaveLength(1);
    expect(await port.closeAll('s1')).toBe(1);

    await port.open({ agentSessionId: 's1', kind: 'ticker', key: KEY });
    fake.requests[1]!.sink.push({ price: 2 });
    await flush();
    expect(delivered).toHaveLength(2);
    await port.dispose();
  });
});

describe('open/close 与 broker 的对应', () => {
  it('opens one mux subscription and stops it on close', async () => {
    const fake = fakeBroker();
    const port = portOf({ broker: fake.broker });

    const { subscriptionId } = await port.open({ agentSessionId: 's1', kind: 'bars', key: KEY });

    expect(subscriptionId).toBe('sub_1');
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]).toMatchObject({ kind: 'bars', key: KEY, sessionId: 's1' });
    expect(fake.requests[0]!.signal.aborted).toBe(false);

    expect(await port.close({ agentSessionId: 's1', subscriptionId })).toBe(true);
    expect(fake.stops).toEqual(['bars']);
    expect(fake.requests[0]!.signal.aborted).toBe(true);

    // 幂等：第二次 close 不再碰上游。
    expect(await port.close({ agentSessionId: 's1', subscriptionId })).toBe(false);
    expect(fake.stops).toEqual(['bars']);
  });

  it('closes foreign or unknown ids without touching the subscription', async () => {
    const fake = fakeBroker();
    const delivered: MuxSubscriptionDelivery[] = [];
    const port = portOf({ broker: fake.broker, deliver: async (input) => { delivered.push(input); return {}; } });
    const { subscriptionId } = await port.open({ agentSessionId: 's1', kind: 'bars', key: KEY });

    expect(await port.close({ agentSessionId: 's2', subscriptionId })).toBe(false);
    expect(await port.close({ agentSessionId: 's1', subscriptionId: 'sub_404' })).toBe(false);
    expect(fake.stops).toEqual([]);
    expect(fake.requests[0]!.signal.aborted).toBe(false);

    // 外来 close 之后这条订阅仍然属于 s1，且还能投递。
    fake.requests[0]!.sink.push({ n: 1 });
    await flush();
    expect(delivered.map((entry) => entry.subscriptionId)).toEqual([subscriptionId]);
    expect(await port.close({ agentSessionId: 's1', subscriptionId })).toBe(true);
  });

  it('mints distinct ids and keeps the other subscription alive', async () => {
    const fake = fakeBroker();
    const port = portOf({ broker: fake.broker });
    const first = await port.open({ agentSessionId: 's1', kind: 'bars', key: KEY });
    const second = await port.open({ agentSessionId: 's1', kind: 'ticker', key: KEY });

    expect([first.subscriptionId, second.subscriptionId]).toEqual(['sub_1', 'sub_2']);
    expect(await port.close({ agentSessionId: 's1', subscriptionId: first.subscriptionId })).toBe(true);
    expect(fake.stops).toEqual(['bars']);
    expect(fake.requests[1]!.signal.aborted).toBe(false);
    expect(await port.close({ agentSessionId: 's1', subscriptionId: second.subscriptionId })).toBe(true);
    expect(fake.stops).toEqual(['bars', 'ticker']);
  });
});

describe('恢复：沿用日志里的订阅 id', () => {
  it('reopens with the recorded id, is idempotent, and refuses foreign reuse', async () => {
    const fake = fakeBroker();
    const port = portOf({ broker: fake.broker });

    const opened = await port.open({ agentSessionId: 's1', kind: 'bars', key: KEY, subscriptionId: 'sub_7' });
    expect(opened.subscriptionId).toBe('sub_7');

    // 恢复会被重复调用：同一条订阅只开一次上游。
    const again = await port.open({ agentSessionId: 's1', kind: 'bars', key: KEY, subscriptionId: 'sub_7' });
    expect(again.subscriptionId).toBe('sub_7');
    expect(fake.requests).toHaveLength(1);

    await expect(port.open({ agentSessionId: 's2', kind: 'bars', key: KEY, subscriptionId: 'sub_7' }))
      .rejects.toMatchObject({ code: 'conflict' });
    expect(fake.requests).toHaveLength(1);

    // 新分配的号要跳过日志里已经用掉的号。
    const fresh = await port.open({ agentSessionId: 's1', kind: 'ticker', key: KEY });
    expect(fresh.subscriptionId).toBe('sub_8');
  });
});

describe('拒绝的 open', () => {
  it('rejects unknown kind before touching the broker', async () => {
    const fake = fakeBroker();
    const port = portOf({ broker: fake.broker });

    await expect(port.open({ agentSessionId: 's1', kind: 'not-a-kind', key: KEY }))
      .rejects.toMatchObject({ code: 'unsupported' });
    expect(fake.requests).toEqual([]);
  });

  it('fails closed when the agent session has no workspace', async () => {
    const fake = fakeBroker();
    const missing = portOf({ broker: fake.broker, workshop: () => undefined });
    const throwing = portOf({ broker: fake.broker, workshop: () => { throw new Error('no session'); } });

    await expect(missing.open({ agentSessionId: 's1', kind: 'bars', key: KEY }))
      .rejects.toMatchObject({ code: 'forbidden' });
    await expect(throwing.open({ agentSessionId: 's1', kind: 'bars', key: KEY }))
      .rejects.toMatchObject({ code: 'forbidden' });
    expect(fake.requests).toEqual([]);
  });

  it('rejects page-only projections before touching the broker', async () => {
    const fake = fakeBroker();
    const port = portOf({
      broker: fake.broker,
      agentDeny: (kind) => kind === 'exec-view' ? '执行视图是页面投影' : undefined,
    });

    await expect(port.open({ agentSessionId: 's1', kind: 'exec-view', key: { sessionId: 'es_1' } }))
      .rejects.toMatchObject({ code: 'forbidden' });
    expect(fake.requests).toEqual([]);

    const opened = await port.open({ agentSessionId: 's1', kind: 'exec-journal', key: { sessionId: 'es_1' } });
    expect(opened.subscriptionId).toBe('sub_1');
  });

  it('does not leak the id when the broker refuses to open', async () => {
    const port = portOf({
      broker: { subscribe: async () => { throw Object.assign(new Error('上游不可用'), { code: 'internal' }); } },
    });

    await expect(port.open({ agentSessionId: 's1', kind: 'bars', key: KEY })).rejects.toMatchObject({ code: 'internal' });
    expect(await port.close({ agentSessionId: 's1', subscriptionId: 'sub_1' })).toBe(false);
  });
});

describe('背压：K 线与最新值', () => {
  it('一根 K 线只投一次，投的是这根的最后快照', async () => {
    const fake = fakeBroker();
    const delivered: MuxSubscriptionDelivery[] = [];
    const port = portOf({ broker: fake.broker, deliver: async (input) => { delivered.push(input); return {}; } });
    await port.open({ agentSessionId: 's1', kind: 'bars', key: KEY });
    const sink = fake.requests[0]!.sink;

    // 同一根里的密集更新：攒着，不立刻叫醒 agent。
    sink.push({ time: 1_000, close: 1 });
    sink.push({ time: 1_000, close: 2 });
    sink.push({ time: 1_000, close: 3 });
    await flush();
    expect(delivered).toEqual([]);

    // 下一根到来 = 上一根已完整：只投上一根的最后快照。
    sink.push({ time: 2_000, close: 4 });
    await flush();
    await flush();
    expect(delivered.map((entry) => entry.payload)).toEqual([{ time: 1_000, close: 3 }]);

    // 同一根继续更新不产生第二条。
    sink.push({ time: 2_000, close: 5 });
    await flush();
    expect(delivered).toHaveLength(1);
    expect(port.stats()[0]).toMatchObject({ delivered: 1, pending: 1 });
    expect(port.stats()[0]!.coalesced).toBeGreaterThanOrEqual(3);
  });

  it('收盘帧立刻投，之后同一根的更新不再投', async () => {
    const fake = fakeBroker();
    const delivered: MuxSubscriptionDelivery[] = [];
    const port = portOf({ broker: fake.broker, deliver: async (input) => { delivered.push(input); return {}; } });
    await port.open({ agentSessionId: 's1', kind: 'bars', key: KEY });
    const sink = fake.requests[0]!.sink;

    sink.push({ time: 1_000, close: 1 }, { closed: true });
    await flush();
    expect(delivered.map((entry) => entry.payload)).toEqual([{ time: 1_000, close: 1 }]);
    expect(delivered[0]!.meta).toEqual({ closed: true });

    sink.push({ time: 1_000, close: 2 });
    await flush();
    expect(delivered).toHaveLength(1);
    expect(port.stats()[0]!.coalesced).toBeGreaterThanOrEqual(1);
  });

  it('最新值语义的 kind 在投递慢时只留最后一帧', async () => {
    const fake = fakeBroker();
    const delivered: unknown[] = [];
    let release: (() => void) | undefined;
    const port = portOf({
      broker: fake.broker,
      deliver: async (input) => {
        delivered.push(input.payload);
        if (delivered.length === 1) await new Promise<void>((resolve) => { release = resolve; });
        return {};
      },
    });
    await port.open({ agentSessionId: 's1', kind: 'catalog', key: KEY });
    const sink = fake.requests[0]!.sink;

    sink.push({ n: 1 });
    sink.push({ n: 2 });
    sink.push({ n: 3 });
    await flush();
    expect(delivered).toEqual([{ n: 1 }]);

    release!();
    await flush();
    await flush();
    expect(delivered).toEqual([{ n: 1 }, { n: 3 }]);
    expect(port.stats()[0]).toMatchObject({ delivered: 2, pending: 0 });
    expect(port.stats()[0]!.coalesced).toBe(1);
  });

  it('不可合并的队列溢出时丢最旧的并计数', async () => {
    const fake = fakeBroker();
    const delivered: unknown[] = [];
    let release: (() => void) | undefined;
    const port = portOf({
      broker: fake.broker,
      maxPending: 2,
      deliver: async (input) => {
        delivered.push(input.payload);
        if (delivered.length === 1) await new Promise<void>((resolve) => { release = resolve; });
        return {};
      },
    });
    await port.open({ agentSessionId: 's1', kind: 'dataset', key: KEY });
    const sink = fake.requests[0]!.sink;

    sink.push({ n: 1 });
    sink.push({ n: 2 });
    sink.push({ n: 3 });
    sink.push({ n: 4 });
    await flush();
    expect(delivered).toEqual([{ n: 1 }]);

    release!();
    await flush();
    await flush();
    expect(delivered).toEqual([{ n: 1 }, { n: 3 }, { n: 4 }]);
    expect(port.stats()[0]).toMatchObject({ dropped: 1, pending: 0 });
  });
});

describe('行情地板', () => {
  it('同一个 agent 地板内只收一条行情帧，窗内的留最新一帧', async () => {
    const fake = fakeBroker();
    const delivered: unknown[] = [];
    const port = portOf({
      broker: fake.broker,
      marketFloorMs: 40,
      deliver: async (input) => { delivered.push(input.payload); return {}; },
    });
    await port.open({ agentSessionId: 's1', kind: 'bars', key: KEY });
    const sink = fake.requests[0]!.sink;

    sink.push({ time: 1_000, close: 1 }, { closed: true });
    await flush();
    expect(delivered).toEqual([{ time: 1_000, close: 1 }]);

    sink.push({ time: 2_000, close: 2 }, { closed: true });
    sink.push({ time: 3_000, close: 3 }, { closed: true });
    await flush();
    expect(delivered).toHaveLength(1);

    await new Promise<void>((resolve) => setTimeout(resolve, 60));
    await flush();
    expect(delivered).toEqual([{ time: 1_000, close: 1 }, { time: 3_000, close: 3 }]);
  });

  it('地板按会话算：第二个标的的帧等到下一窗才投', async () => {
    const fake = fakeBroker();
    const delivered: Array<{ kind: string; payload: unknown }> = [];
    const port = portOf({
      broker: fake.broker,
      marketFloorMs: 40,
      deliver: async (input) => { delivered.push({ kind: input.kind, payload: input.payload }); return {}; },
    });
    await port.open({ agentSessionId: 's1', kind: 'ticker', key: KEY });
    await port.open({ agentSessionId: 's1', kind: 'ticker', key: { ...KEY, symbol: 'ETHUSDT' } });
    const [first, second] = fake.requests.map((request) => request.sink);

    first!.push({ n: 'btc' });
    second!.push({ n: 'eth' });
    await flush();
    expect(delivered).toEqual([{ kind: 'ticker', payload: { n: 'btc' } }]);

    await new Promise<void>((resolve) => setTimeout(resolve, 60));
    await flush();
    expect(delivered.map((entry) => entry.payload)).toEqual([{ n: 'btc' }, { n: 'eth' }]);
  });
});

describe('sink → deliver', () => {  it('delivers payloads in arrival order and passes meta', async () => {
    const fake = fakeBroker();
    const delivered: MuxSubscriptionDelivery[] = [];
    const port = portOf({ broker: fake.broker, deliver: async (input) => { delivered.push(input); return { messageId: 'msg_1' }; } });
    await port.open({ agentSessionId: 's1', kind: 'catalog', key: KEY });
    const sink = fake.requests[0]!.sink;

    expect(sink.push({ n: 1 })).toBe(true);
    sink.push({ n: 2 }, { asOf: 7, stale: true });
    await flush();

    expect(delivered.map((entry) => entry.payload)).toEqual([{ n: 1 }, { n: 2 }]);
    expect(delivered[1]!.meta).toEqual({ asOf: 7, stale: true });
    expect(delivered[0]!.meta).toBeUndefined();
    expect(delivered[0]).toMatchObject({ agentSessionId: 's1', subscriptionId: 'sub_1', kind: 'catalog', key: KEY });
  });

  it('keeps order when a delivery is slower than the frames behind it', async () => {
    const fake = fakeBroker();
    const delivered: unknown[] = [];
    let release: (() => void) | undefined;
    const port = portOf({
      broker: fake.broker,
      deliver: async (input) => {
        delivered.push(input.payload);
        if (delivered.length === 1) await new Promise<void>((resolve) => { release = resolve; });
        return {};
      },
    });
    await port.open({ agentSessionId: 's1', kind: 'dataset', key: { dataset: 'dsh-invest:session-journal' } });
    const sink = fake.requests[0]!.sink;

    sink.push({ n: 1 });
    sink.push({ n: 2 });
    sink.push({ n: 3 });
    await flush();
    expect(delivered).toEqual([{ n: 1 }]);

    release!();
    await flush();
    expect(delivered).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
  });

  it('reports a rejected delivery and keeps the later frames', async () => {
    const fake = fakeBroker();
    const delivered: MuxSubscriptionDelivery[] = [];
    const warns: string[] = [];
    const port = portOf({
      broker: fake.broker,
      warn: (message) => { warns.push(message); },
      deliver: async (input) => {
        if ((input.payload as { n: number }).n === 1) throw new Error('agent 离线');
        delivered.push(input);
        return {};
      },
    });
    await port.open({ agentSessionId: 's1', kind: 'catalog', key: KEY });
    const sink = fake.requests[0]!.sink;

    expect(sink.push({ n: 1 })).toBe(true);
    expect(sink.push({ n: 2 })).toBe(true);
    await flush();

    expect(delivered.map((entry) => entry.payload)).toEqual([{ n: 2 }]);
    expect(warns.some((message) => message.includes('deliver-failed'))).toBe(true);
  });

  it('stops delivering after close', async () => {
    const fake = fakeBroker();
    const delivered: unknown[] = [];
    const port = portOf({ broker: fake.broker, deliver: async (input) => { delivered.push(input.payload); return {}; } });
    const { subscriptionId } = await port.open({ agentSessionId: 's1', kind: 'bars', key: KEY });
    const sink = fake.requests[0]!.sink;

    await port.close({ agentSessionId: 's1', subscriptionId });
    expect(sink.push({ n: 1 })).toBe(false);
    await flush();
    expect(delivered).toEqual([]);
  });
});

describe('批量收尾', () => {
  it('closes only the given agent and reports the count', async () => {
    const fake = fakeBroker();
    const delivered: unknown[] = [];
    const port = portOf({ broker: fake.broker, deliver: async (input) => { delivered.push(input.payload); return {}; } });
    await port.open({ agentSessionId: 's1', kind: 'bars', key: KEY });
    await port.open({ agentSessionId: 's2', kind: 'ticker', key: KEY });

    expect(await port.closeAll('s1')).toBe(1);
    expect(fake.stops).toEqual(['bars']);
    expect(fake.requests[0]!.signal.aborted).toBe(true);
    expect(fake.requests[1]!.signal.aborted).toBe(false);

    // s1 不再投递；s2 照旧。
    expect(fake.requests[0]!.sink.push({ n: 1 })).toBe(false);
    fake.requests[1]!.sink.push({ n: 2 });
    await flush();
    expect(delivered).toEqual([{ n: 2 }]);

    // 幂等；没有订阅的 agent 也返回 0。
    expect(await port.closeAll('s1')).toBe(0);
    expect(await port.closeAll('nobody')).toBe(0);
    expect(fake.stops).toEqual(['bars']);
  });

  it('dispose closes everything left and is idempotent', async () => {
    const fake = fakeBroker();
    const port = portOf({ broker: fake.broker });
    await port.open({ agentSessionId: 's1', kind: 'bars', key: KEY });
    await port.open({ agentSessionId: 's2', kind: 'ticker', key: KEY });

    await port.dispose();
    expect(fake.stops).toEqual(['bars', 'ticker']);
    expect(fake.requests[0]!.signal.aborted).toBe(true);
    expect(fake.requests[1]!.signal.aborted).toBe(true);
    expect(fake.requests[0]!.sink.push({ n: 1 })).toBe(false);
    expect(fake.requests[1]!.sink.push({ n: 1 })).toBe(false);
    expect(await port.close({ agentSessionId: 's1', subscriptionId: 'sub_1' })).toBe(false);
    expect(await port.closeAll('s2')).toBe(0);

    await port.dispose();
    expect(fake.stops).toEqual(['bars', 'ticker']);
  });

  it('stops the handle when the agent is closed while opening', async () => {
    const stops: string[] = [];
    let release: ((handle: MuxHandle) => void) | undefined;
    const port = portOf({
      broker: {
        subscribe: async () => new Promise<MuxHandle>((resolve) => { release = resolve; }),
      },
    });

    const opening = port.open({ agentSessionId: 's1', kind: 'bars', key: KEY });
    await flush();
    expect(await port.closeAll('s1')).toBe(1);

    release!({ stop: () => { stops.push('bars'); } });
    await expect(opening).rejects.toMatchObject({ code: 'aborted' });
    expect(stops).toEqual(['bars']);
  });
});

describe('publish', () => {
  it('delivers a non-upstream frame only to matching kind/key and allowed agents', async () => {
    const fake = fakeBroker();
    const delivered: MuxSubscriptionDelivery[] = [];
    const port = portOf({ broker: fake.broker, deliver: async (input) => { delivered.push(input); return {}; } });
    const first = await port.open({ agentSessionId: 's1', kind: 'bars', key: KEY });
    await port.open({ agentSessionId: 's2', kind: 'bars', key: KEY });
    await port.open({ agentSessionId: 's1', kind: 'ticker', key: KEY });

    const count = await port.publish({
      kind: 'bars',
      key: { timeframe: '1m', symbol: 'BTCUSDT', family: 'spot', venue: 'binance' },
      payload: { triggerId: 'trg_1' },
      meta: { asOf: 7 },
      agentSessionIds: ['s1'],
    });
    expect(count).toBe(1);
    await flush();
    expect(delivered.map((entry) => [entry.agentSessionId, entry.subscriptionId, entry.payload])).toEqual([
      ['s1', first.subscriptionId, { triggerId: 'trg_1' }],
    ]);

    expect(await port.publish({ kind: 'bars', key: { venue: 'other' }, payload: {}, agentSessionIds: ['s1'] })).toBe(0);
    expect(await port.publish({ kind: 'bars', key: KEY, payload: {}, agentSessionIds: [] })).toBe(0);
  });
});
