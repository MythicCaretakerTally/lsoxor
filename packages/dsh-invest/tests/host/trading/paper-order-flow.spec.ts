// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createPaperOrderFlow } from '../../../src/host/trading/paper-order-flow.ts';
import type { TopicSink } from '../../../src/host/invest/hub/topics.ts';

const query = { venue: 'unit', marketType: 'linear-usdt', exchange: 'unit', ticker: 'BTC%2FUSDT' };

describe('paper 双通道', () => {
  it('双通道订阅隔离工作区，过滤旧盘口、无方向成交、坏价和重复成交', async () => {
    const stop = vi.fn();
    const sinks = new Map<string, TopicSink<unknown>>();
    const tape = createPaperOrderFlow({
      async subscribe(_, request, sink, topic) {
        expect(request.series).toMatchObject({ symbol: 'BTC/USDT', family: 'perp', contract: { settle: 'USDT' } });
        expect(topic?.delivery).toBe(request.channel === 'trades' ? 'journal' : 'latest');
        const key = request.workspace + request.channel;
        sinks.set(key, sink);
        return { key, stop };
      },
    }, (venue) => venue === 'unit' ? ['trades', 'orderbook'] : venue === 'no-channels' ? [] : ['orderbook']);
    expect(await tape.read('x', { ...query, venue: 'no-channels' })).toBeUndefined();
    expect(sinks.size).toBe(0);
    const a = tape.read('a', query);
    const b = tape.read('b', query);
    const depth = { bids: [{ price: 10, volume: 5 }, { price: 11, volume: 2 }], asks: [] };
    sinks.get('aorderbook')!.push({ payload: depth });
    sinks.get('borderbook')!.push({ payload: depth });
    const first = await a;
    expect(first?.depth?.bids[0]?.price).toBe(11);
    expect(first?.tier).toBe('depth-trades');
    await b;
    const trades = sinks.get('atrades')!;
    const tick = { timestamp: Date.now(), price: 10, side: 'sell', amount: 2, id: '1' };
    for (const payload of [tick, tick, { ...tick, id: '2', side: undefined }, { ...tick, id: '3', price: -1 }]) {
      trades.push({ payload });
    }
    expect(await tape.read('a', query)).toMatchObject({ seq: 1, trades: [{ ...tick, seq: 1 }] });
    expect((await tape.read('b', query))?.seq).toBe(0);
    trades.status!('retrying');
    expect(await tape.read('a', query)).toBeNull();
    trades.push({ payload: { ...tick, id: '4' } });
    sinks.get('aorderbook')!.push({ payload: { ...depth, asOf: Date.now() - 60_000 } });
    expect(await tape.read('a', query)).toBeNull();
    sinks.get('aorderbook')!.push({ payload: depth });
    expect((await tape.read('a', query))?.epoch).not.toBe(first?.epoch);
    sinks.get('aorderbook')!.push({ payload: { ...depth, stale: true } });
    expect(await tape.read('a', query)).toBeNull();
    tape.dispose();
    expect(stop).toHaveBeenCalledTimes(4);
  });

  it('只有盘口的 venue 得到 depth 档，只订阅 orderbook，seq 随快照递增', async () => {
    const stop = vi.fn();
    const channels: string[] = [];
    const sinks = new Map<string, TopicSink<unknown>>();
    const tape = createPaperOrderFlow({
      async subscribe(_, request, sink) {
        channels.push(request.channel);
        sinks.set(request.channel, sink);
        return { key: request.channel, stop };
      },
    }, () => ['orderbook']);
    const pending = tape.read('a', query);
    expect(sinks.has('trades')).toBe(false);
    const depth = { bids: [{ price: 10, volume: 5 }], asks: [{ price: 11, volume: 2 }] };
    sinks.get('orderbook')!.push({ payload: depth });
    const flow = await pending;
    expect(flow).toMatchObject({ tier: 'depth', seq: 1, trades: [] });
    expect(flow?.depth?.bids).toEqual([{ price: 10, volume: 5 }]);
    sinks.get('orderbook')!.push({ payload: depth });
    expect((await tape.read('a', query))?.seq).toBe(2);
    expect(channels).toEqual(['orderbook']);
    tape.dispose();
    expect(stop).toHaveBeenCalledOnce();
  });

  it('只有逐笔的 venue 得到 trades 档，不要求盘口', async () => {
    const stop = vi.fn();
    const channels: string[] = [];
    const sinks = new Map<string, TopicSink<unknown>>();
    const tape = createPaperOrderFlow({
      async subscribe(_, request, sink) {
        channels.push(request.channel);
        sinks.set(request.channel, sink);
        return { key: request.channel, stop };
      },
    }, () => ['trades']);
    const pending = tape.read('a', query);
    const tick = { timestamp: Date.now(), price: 10, side: 'sell', amount: 2, id: '1' };
    sinks.get('trades')!.push({ payload: tick });
    const flow = await pending;
    expect(flow).toMatchObject({ tier: 'trades', seq: 1 });
    expect(flow?.depth).toBeUndefined();
    expect(flow?.trades).toMatchObject([{ ...tick, seq: 1 }]);
    expect(channels).toEqual(['trades']);
    tape.dispose();
    expect(stop).toHaveBeenCalledOnce();
  });

  it('只有一条通道且它 not-covered 时报告不覆盖（回退 K 线模拟）', async () => {
    const tape = createPaperOrderFlow({
      async subscribe() { throw Object.assign(new Error(), { code: 'not-covered' }); },
    }, () => ['trades']);
    expect(await tape.read('a', query)).toBeUndefined();
    tape.dispose();
  });

  it('明确缺少逐笔权限时报告不覆盖，释放已开的盘口', async () => {
    const stop = vi.fn();
    const tape = createPaperOrderFlow({
      async subscribe(_, request) {
        if (request.channel === 'trades') throw Object.assign(new Error(), { code: 'not-covered' });
        return { key: 'depth', stop };
      },
    }, () => ['trades', 'orderbook']);
    expect(await tape.read('a', query)).toBeUndefined();
    expect(stop).toHaveBeenCalledOnce();
    tape.dispose();
  });

  it('单路失败时释放另一条订阅，后续读可重试', async () => {
    const stop = vi.fn();
    const tape = createPaperOrderFlow({
      async subscribe(_, request) {
        if (request.channel === 'trades') throw new Error('offline');
        return { key: 'depth', stop };
      },
    }, () => ['trades', 'orderbook']);
    expect(await tape.read('a', query)).toBeNull();
    expect(await tape.read('a', query)).toBeNull();
    expect(stop).toHaveBeenCalledTimes(2);
    tape.dispose();
  });
});

it('没有断线通知时，盘口过期后也不能接着使用缺口里的成交', async () => {
  vi.useFakeTimers();
  const sinks = new Map<string, TopicSink<unknown>>();
  const tape = createPaperOrderFlow({
    async subscribe(_, request, sink) {
      sinks.set(request.channel, sink);
      return { key: request.channel, stop() {} };
    },
  }, () => ['trades', 'orderbook']);
  try {
    const initial = tape.read('a', query);
    const depth = { bids: [{ price: 10, volume: 5 }], asks: [] };
    sinks.get('orderbook')!.push({ payload: depth });
    const first = await initial;
    vi.advanceTimersByTime(31_000);
    sinks.get('trades')!.push({ payload: { timestamp: Date.now(), price: 10, amount: 10, side: 'sell' } });
    sinks.get('orderbook')!.push({ payload: depth });
    const next = await tape.read('a', query);
    expect(next?.epoch).not.toBe(first?.epoch);
    expect(next?.trades).toEqual([]);
  } finally {
    tape.dispose();
    vi.useRealTimers();
  }
});

it('重新订阅后按标的识别同一快照，坏帧使盘口失效，拒收更早的重建快照', async () => {
  let sink!: TopicSink<unknown>;
  const tape = createPaperOrderFlow({
    async subscribe(_, request, receiver) {
      sink = receiver;
      return { key: request.channel, stop() {} };
    },
  }, () => ['orderbook']);
  try {
    const pending = tape.read('a', query);
    const asOf = Date.now();
    const depth = { asOf, bids: [{ price: 10, volume: 1 }], asks: [{ price: 12, volume: 2 }] };
    sink.push({ payload: depth });
    const first = await pending;
    expect(first?.streamKey).toBeTruthy();
    sink.push({ payload: { ...depth, bids: [{ price: 10, volume: NaN }] } });
    expect(await tape.read('a', query)).toBeNull();
    sink.push({ payload: { ...depth, asOf: asOf - 1 } });
    expect(await tape.read('a', query)).toBeNull();
    sink.push({ payload: depth });
    const rebuilt = await tape.read('a', query);
    expect(rebuilt?.streamKey).toBe(first?.streamKey);
    expect(rebuilt?.epoch).not.toBe(first?.epoch);
    sink.push({ payload: { ...depth, marketClosed: true } });
    expect(await tape.read('a', query)).toBeNull();
  } finally {
    tape.dispose();
  }
});

it('仅有逐笔时保留无方向成交，重复帧只记一次', async () => {
  let sink!: TopicSink<unknown>;
  const tape = createPaperOrderFlow({
    async subscribe(_, request, receiver) {
      sink = receiver;
      return { key: request.channel, stop() {} };
    },
  }, () => ['trades']);
  try {
    const pending = tape.read('a', query);
    const payload = { price: 11, amount: 1, timestamp: Date.now() };
    sink.push({ payload });
    sink.push({ payload });
    expect(await pending).toMatchObject({ tier: 'trades', seq: 1, trades: [{ ...payload, seq: 1 }] });
  } finally {
    tape.dispose();
  }
});
