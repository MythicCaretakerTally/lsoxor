// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createInvestHub } from '../../../../src/host/invest/hub/index.ts';
import type { StreamFrame, StreamRequest } from '../../../../src/shared/invest/stream.ts';

/** 一个可由测试推帧的异步序列。 */
function frameQueue() {
  const pending: StreamFrame[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  const frames = (async function* () {
    for (;;) {
      if (pending.length === 0) {
        if (ended) return;
        await new Promise<void>((resolve) => { wake = resolve; });
        continue;
      }
      yield pending.shift()!;
    }
  })();
  return {
    frames,
    push(frame: StreamFrame) { pending.push(frame); wake?.(); wake = undefined; },
    end() { ended = true; wake?.(); wake = undefined; },
  };
}

function fakeFacet() {
  const queue = frameQueue();
  const driver = {
    ready: Promise.resolve(),
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    frames: queue.frames,
    close: vi.fn(async () => { queue.end(); }),
  };
  return {
    queue,
    driver,
    facet: { caps: { channels: ['bars'] as const, markets: ['spot'], unwatch: true, connKey: () => 'x#public' }, connect: vi.fn(async () => driver) },
  };
}

const request = (symbol = 'BTCUSDT'): StreamRequest => ({
  series: { venue: 'x', family: 'spot', symbol, timeframe: '1m' },
  channel: 'bars',
});

describe('InvestHub', () => {
  it('订阅后把 driver 的帧投给 sink；同身份的迟到者靠 last 回放拿到最后一帧', async () => {
    const { facet, queue } = fakeFacet();
    const hub = createInvestHub({ streamOf: (venue) => (venue === 'x' ? facet : undefined), port: {} as never, schedule: () => () => {} });
    const got: unknown[] = [];
    const sub = await hub.subscribe('x', request(), { push: (frame) => { got.push(frame); } });

    queue.push({ kind: 'frame', key: sub.key, payload: { n: 1 } });
    await vi.waitFor(() => expect(got).toEqual([{ payload: { n: 1 } }]));

    sub.stop();
    await hub.dispose();
  });

  it('私有通道缺 credentialRef 在订阅入口就拒绝', async () => {
    const connect = vi.fn();
    const facet = {
      caps: { channels: ['balance'] as const, markets: ['spot'], unwatch: true, connKey: () => 'x#private' },
      connect,
    };
    const hub = createInvestHub({ streamOf: () => facet, port: {} as never, schedule: () => () => {} });
    await expect(hub.subscribe('x', {
      series: { venue: 'x', family: 'spot', symbol: '*', timeframe: '1m' },
      channel: 'balance',
    }, { push: () => {} })).rejects.toMatchObject({ code: 'bad-args' });
    expect(connect).not.toHaveBeenCalled();
    await hub.dispose();
  });

  it('channelMarkets 把「通道只在部分市场存在」拒绝在订阅入口', async () => {
    const connect = vi.fn();
    const facet = {
      caps: {
        channels: ['bars', 'ticker'] as const,
        markets: ['spot', 'linear-usdt'],
        channelMarkets: { ticker: ['linear-usdt'] },
        unwatch: true,
        connKey: () => 'x#public',
      },
      connect,
    };
    const hub = createInvestHub({ streamOf: () => facet, port: {} as never, schedule: () => () => {} });
    await expect(hub.subscribe('x', {
      series: { venue: 'x', family: 'spot', symbol: 'BTCUSDT', timeframe: '1m' },
      channel: 'ticker',
    }, { push: () => {} })).rejects.toMatchObject({ code: 'not-covered' });
    expect(connect).not.toHaveBeenCalled();
    await hub.dispose();
  });

  it('同一 connKey 的不同标的是不同 topic，互不串帧', async () => {
    const { facet, queue } = fakeFacet();
    const hub = createInvestHub({ streamOf: () => facet, port: {} as never, schedule: () => () => {} });
    const a: unknown[] = [];
    const b: unknown[] = [];
    const sa = await hub.subscribe('x', request('BTCUSDT'), { push: (f) => { a.push(f); } });
    const sb = await hub.subscribe('x', request('ETHUSDT'), { push: (f) => { b.push(f); } });
    expect(sa.key).not.toBe(sb.key);
    expect(facet.connect).toHaveBeenCalledTimes(1);

    queue.push({ kind: 'frame', key: sa.key, payload: 1 });
    await vi.waitFor(() => expect(a).toEqual([{ payload: 1 }]));
    expect(b).toEqual([]);

    sa.stop(); sb.stop();
    await hub.dispose();
  });

  it('同一标的两条订阅共用一个 topic；先走一个不退订上游频道', async () => {
    const { facet, driver, queue } = fakeFacet();
    const hub = createInvestHub({ streamOf: () => facet, port: {} as never, schedule: () => () => {} });
    const a: unknown[] = [];
    const b: unknown[] = [];
    const sa = await hub.subscribe('x', request(), { push: (f) => { a.push(f); } });
    const sb = await hub.subscribe('x', request(), { push: (f) => { b.push(f); } });
    expect(sa.key).toBe(sb.key);
    expect(driver.subscribe).toHaveBeenCalledTimes(1);

    sa.stop();
    expect(driver.unsubscribe).not.toHaveBeenCalled();

    queue.push({ kind: 'frame', key: sa.key, payload: 2 });
    await vi.waitFor(() => expect(b).toEqual([{ payload: 2 }]));
    expect(a).toEqual([]);

    sb.stop();
    expect(driver.unsubscribe).toHaveBeenCalledTimes(1);
    await hub.dispose();
  });

  it('迟到者订阅立刻拿 last，不等下一帧', async () => {
    const { facet, queue } = fakeFacet();
    const hub = createInvestHub({ streamOf: () => facet, port: {} as never, schedule: () => () => {} });
    const first: unknown[] = [];
    const sa = await hub.subscribe('x', request(), { push: (f) => { first.push(f); } });
    queue.push({ kind: 'frame', key: sa.key, payload: { n: 1 } });
    await vi.waitFor(() => expect(first).toHaveLength(1));

    const late = await hub.subscribe('x', request(), { push: (f) => { first.push(f); } });
    expect(first.at(-1)).toEqual({ payload: { n: 1 } });

    late.stop(); sa.stop();
    await hub.dispose();
  });

  it('没有 stream 切面的 venue → not-covered', async () => {
    const hub = createInvestHub({ streamOf: () => undefined, port: {} as never, schedule: () => () => {} });
    await expect(hub.subscribe('nope', request(), { push: () => {} }))
      .rejects.toMatchObject({ code: 'not-covered' });
    await hub.dispose();
  });

  it('缺 contract 的 perp 订阅折成 bad-args，不漏原始 TypeError', async () => {
    const { facet } = fakeFacet();
    const hub = createInvestHub({ streamOf: () => facet, port: {} as never, schedule: () => () => {} });
    await expect(hub.subscribe('x', {
      series: { venue: 'x', family: 'perp', symbol: 'BTCUSDT', timeframe: '1m' },
      channel: 'bars',
    }, { push: () => {} })).rejects.toMatchObject({ code: 'bad-args' });
    // 没有建连：参数在能力判定阶段就被拒了。
    expect(facet.connect).not.toHaveBeenCalled();
    await hub.dispose();
  });

  it('dispose 关闭 driver', async () => {
    const { facet, driver } = fakeFacet();
    const hub = createInvestHub({ streamOf: () => facet, port: {} as never, schedule: () => () => {} });
    await hub.subscribe('x', { ...request(), workspace: 'ws' }, { push: () => {} });
    await hub.dispose();
    expect(driver.close).toHaveBeenCalledTimes(1);
  });

  it('带工作区的订阅：最后一个走完宽限后关连接', async () => {
    const { facet, driver } = fakeFacet();
    const timers: Array<() => void> = [];
    const hub = createInvestHub({
      streamOf: () => facet,
      port: {} as never,
      schedule: (fn) => { timers.push(fn); return () => {}; },
      graceMs: 1000,
      // 这里只量 slot 的宽限；topic 的 1→0 清理另有用例，先关掉免得抢同一个数组。
      lastTtlMs: 0,
    });
    const sub = await hub.subscribe('x', { ...request(), workspace: 'ws' }, { push: () => {} });
    sub.stop();
    expect(timers).toHaveLength(1);
    expect(driver.close).not.toHaveBeenCalled();
    timers[0]!();
    await vi.waitFor(() => expect(driver.close).toHaveBeenCalledTimes(1));
    expect(hub.stats().slots).toEqual([]);
    await hub.dispose();
  });

  it('帧流结束后按退避重连；同一 connKey 只有一条重连链', async () => {
    const queues: ReturnType<typeof frameQueue>[] = [];
    const drivers: Array<{ subscribe: ReturnType<typeof vi.fn> }> = [];
    const connect = vi.fn(async () => {
      const q = frameQueue();
      queues.push(q);
      const d = {
        ready: Promise.resolve(),
        subscribe: vi.fn(),
        unsubscribe: vi.fn(),
        frames: q.frames,
        close: vi.fn(async () => { q.end(); }),
      };
      drivers.push(d);
      return d;
    });
    const facet = { caps: { channels: ['bars'] as const, markets: ['spot'], unwatch: true, connKey: () => 'x#public' }, connect };
    const retries: Array<() => void> = [];
    const states: string[] = [];
    const hub = createInvestHub({
      streamOf: () => facet,
      port: {} as never,
      schedule: (fn) => { retries.push(fn); return () => {}; },
    });
    const a: unknown[] = [];
    const b: unknown[] = [];
    const sa = await hub.subscribe('x', request('BTCUSDT'), { push: (f) => { a.push(f); }, status: (s) => states.push(s) });
    const sb = await hub.subscribe('x', request('ETHUSDT'), { push: (f) => { b.push(f); } });
    expect(connect).toHaveBeenCalledTimes(1);

    queues[0]!.end();
    await vi.waitFor(() => expect(states).toContain('retrying'));
    // 两个订阅者共用一条 slot：只排一次重连。
    expect(retries).toHaveLength(1);
    expect(hub.stats().retrying).toBe(1);
    retries[0]!();
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(drivers[1]!.subscribe).toHaveBeenCalledTimes(2));
    // 重连成功后这条退避链必须从账上消失，否则 /health 永远报 retrying=1。
    await vi.waitFor(() => expect(hub.stats().retrying).toBe(0));

    queues[1]!.push({ kind: 'frame', key: sa.key, payload: 1 });
    await vi.waitFor(() => expect(a).toHaveLength(1));

    sa.stop(); sb.stop();
    await hub.dispose();
  });

  it('stats 的 dropped/coalesced 读 pool 累计计数：sink 走掉后也不回落', async () => {
    const { facet, queue } = fakeFacet();
    const hub = createInvestHub({ streamOf: () => facet, port: {} as never, schedule: () => () => {} });
    const failing = await hub.subscribe('x', request('BTCUSDT'), { push: () => { throw new Error('boom'); } });
    queue.push({ kind: 'frame', key: failing.key, payload: 1 });
    await vi.waitFor(() => expect(hub.stats().dropped).toBe(1));

    let accept = false;
    const slow = await hub.subscribe('x', request('ETHUSDT'), {
      push: () => { if (!accept) return false; },
    });
    queue.push({ kind: 'frame', key: slow.key, payload: 1 });
    queue.push({ kind: 'frame', key: slow.key, payload: 2 });
    queue.push({ kind: 'frame', key: slow.key, payload: 3 });
    await vi.waitFor(() => expect(hub.stats().coalesced).toBe(2));

    failing.stop();
    slow.stop();
    // topic 从 stats.topics 里消失，但 pool 级累计必须还在。
    expect(hub.stats().topics).toEqual([]);
    expect(hub.stats()).toMatchObject({ dropped: 1, coalesced: 2 });
    await hub.dispose();
  });

  it('openSocket 的 workspace 从订阅请求一路传到下游（provider 只给 url 也要带上）', async () => {
    const { facet } = fakeFacet();
    const openSocket = vi.fn();
    let seen: unknown;
    const wrapped = {
      ...facet,
      connect: async (init: unknown) => {
        seen = (init as { openSocket?: unknown }).openSocket;
        return facet.connect();
      },
    };
    const hub = createInvestHub({ streamOf: () => wrapped, port: {} as never, schedule: () => () => {}, openSocket });
    await hub.subscribe('x', { ...request(), workspace: 'ws' }, { push: () => {} });
    expect(typeof seen).toBe('function');
    // provider 只按协议给 URL：workspace 必须由 Hub 从订阅请求里补进 opts。
    // 之前这里由测试自己把 opts 传进去，等于没验「请求 → 下游」这一段。
    await (seen as (url: string, opts?: { workspace?: string }) => Promise<unknown>)('wss://x');
    expect(openSocket).toHaveBeenCalledWith('wss://x', { workspace: 'ws' });
    await hub.dispose();
  });

  it('退避按 1s/2s/4s 增长；全部退订后定时器不再重连', async () => {
    const queue = frameQueue();
    const driver = {
      ready: Promise.resolve(),
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      frames: queue.frames,
      close: vi.fn(async () => { queue.end(); }),
    };
    let calls = 0;
    const connect = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return driver;
      throw new Error('down');
    });
    const facet = { caps: { channels: ['bars'] as const, markets: ['spot'], unwatch: true, connKey: () => 'x#public' }, connect };
    const delays: number[] = [];
    const timers: Array<() => void> = [];
    const hub = createInvestHub({
      streamOf: () => facet,
      port: {} as never,
      schedule: (fn, ms) => { delays.push(ms); timers.push(fn); return () => {}; },
    });
    const sub = await hub.subscribe('x', { ...request(), workspace: 'ws' }, { push: () => {} });

    queue.end();
    await vi.waitFor(() => expect(delays).toEqual([1000]));
    timers[0]!();
    await vi.waitFor(() => expect(delays).toHaveLength(2));
    expect(delays[1]).toBe(2000);
    timers[1]!();
    await vi.waitFor(() => expect(delays).toHaveLength(3));
    expect(delays[2]).toBe(4000);

    sub.stop();
    const before = connect.mock.calls.length;
    timers[2]!();
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    expect(connect.mock.calls.length).toBe(before);
    await hub.dispose();
  });
});

describe('InvestHub 的卸载', () => {
  it('releaseVenue 回收 topic 与 sink、清掉退避链，并把 down 告诉订阅者', async () => {
    const { facet, queue } = fakeFacet();
    const retries: Array<() => void> = [];
    const states: string[] = [];
    const hub = createInvestHub({
      streamOf: () => facet,
      port: {} as never,
      schedule: (fn) => { retries.push(fn); return () => {}; },
    });
    const sub = await hub.subscribe('x', { ...request(), workspace: 'ws' }, { push: () => {}, status: (state) => states.push(state) });
    expect(hub.stats().topics).toHaveLength(1);

    // 帧流断掉 → 退避链接手，retrying=1。
    queue.end();
    await vi.waitFor(() => expect(hub.stats().retrying).toBe(1));

    await hub.releaseVenue('x');
    expect(states).toContain('down');
    expect(hub.stats().topics).toEqual([]);
    expect(hub.stats().slots).toEqual([]);
    expect(hub.stats().retrying).toBe(0);

    // 释放之后的预约重连不能再把连接建回来。
    const connects = (facet.connect as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    for (const retry of retries) retry();
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    expect((facet.connect as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(connects);
    sub.stop();
    await hub.dispose();
  });

  it('releaseVenue 关掉该 venue 的连接，并把 down 告诉它的 sink', async () => {
    const left = fakeFacet();
    const hub = createInvestHub({ streamOf: (venue) => (venue === 'x' ? left.facet : undefined), port: {} as never, schedule: () => () => {} });
    const states: string[] = [];
    const sub = await hub.subscribe('x', request(), { push: () => {}, status: (state) => { states.push(state); } });
    expect(hub.stats().slots).toHaveLength(1);

    await hub.releaseVenue('x');
    expect(left.driver.close).toHaveBeenCalledTimes(1);
    expect(states).toEqual(['down']);
    expect(hub.stats().slots).toEqual([]);

    // 卸载之后同一个 venue 再订阅：facet 表已清，但 subscribe 会重新登记。
    const again = await hub.subscribe('x', request(), { push: () => {} });
    expect(again.key).toBe(sub.key);
    again.stop();
    await hub.dispose();
  });
});

describe('InvestHub 的入口校验与并发', () => {
  it('并发订阅同一 connKey 只建一条物理连接', async () => {
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { release = resolve; });
    const driver = {
      ready,
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      frames: (async function* () {})() as AsyncIterable<never>,
      close: vi.fn(async () => {}),
    };
    const connect = vi.fn(async () => driver);
    const facet = { caps: { channels: ['bars'] as const, markets: ['spot'], unwatch: true, connKey: () => 'x#public' }, connect };
    const hub = createInvestHub({ streamOf: () => facet, port: {} as never, schedule: () => () => {} });

    const first = hub.subscribe('x', request('BTCUSDT'), { push: () => {} });
    const second = hub.subscribe('x', request('ETHUSDT'), { push: () => {} });
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(1));
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a.key).not.toBe(b.key);
    expect(driver.subscribe).toHaveBeenCalledTimes(2);
    a.stop(); b.stop();
    await hub.dispose();
  });

  it('订阅帧的 family/contract 原样进上游，ticker 保持裸写法', async () => {
    const { facet, driver } = fakeFacet();
    facet.caps = { ...facet.caps, markets: ['spot', 'linear-usdt'] } as typeof facet.caps;
    const hub = createInvestHub({ streamOf: () => facet, port: {} as never, schedule: () => () => {} });
    const sub = await hub.subscribe('x', {
      series: { venue: 'x', family: 'perp', contract: { margin: 'linear', settle: 'USDT' }, symbol: 'BTCUSDT', timeframe: '1m' },
      channel: 'bars',
    }, { push: () => {} });
    const init = (facet.connect as unknown as { mock: { calls: [{ specs: { series: { family: string; contract?: unknown; symbol: string } }[] }][] } }).mock.calls[0]![0];
    expect(init.specs[0]!.series).toMatchObject({
      family: 'perp', contract: { margin: 'linear', settle: 'USDT' }, symbol: 'BTCUSDT',
    });
    expect(driver.subscribe).toHaveBeenCalled();
    sub.stop();
    await hub.dispose();
  });

  it('按 caps 拒绝未声明的通道 / 市场 / 周期', async () => {
    const { facet } = fakeFacet();
    facet.caps = { ...facet.caps, timeframes: ['1m'] as const } as typeof facet.caps;
    const hub = createInvestHub({ streamOf: () => facet, port: {} as never, schedule: () => () => {} });

    await expect(hub.subscribe('x', { ...request(), channel: 'ticker' }, { push: () => {} }))
      .rejects.toThrow(/没有 ticker 通道/);
    await expect(hub.subscribe('x', { ...request(), series: { ...request().series, family: 'perp', contract: { margin: 'linear', settle: 'USDT' } } }, { push: () => {} }))
      .rejects.toThrow(/不覆盖市场/);
    await expect(hub.subscribe('x', { ...request(), series: { ...request().series, timeframe: '5m' } }, { push: () => {} }))
      .rejects.toThrow(/不覆盖周期/);
    expect(facet.connect).not.toHaveBeenCalled();
    await hub.dispose();
  });

  it('状态只广播给同一条连接上的 topic', async () => {
    const left = fakeFacet();
    const right = fakeFacet();
    const hub = createInvestHub({
      streamOf: (venue) => (venue === 'left' ? left.facet : venue === 'right' ? right.facet : undefined),
      port: {} as never,
      schedule: () => () => {},
    });
    const leftStatus: string[] = [];
    const rightStatus: string[] = [];
    const leftRequest = { ...request(), series: { ...request().series, venue: 'left' } };
    const rightRequest = { ...request(), series: { ...request().series, venue: 'right' } };
    const a = await hub.subscribe('left', leftRequest, { push: () => {}, status: (state) => { leftStatus.push(state); } });
    const b = await hub.subscribe('right', rightRequest, { push: () => {}, status: (state) => { rightStatus.push(state); } });

    left.queue.push({ kind: 'status', state: 'retrying' });
    await vi.waitFor(() => expect(leftStatus).toEqual(['retrying']));
    expect(rightStatus).toEqual([]);

    a.stop(); b.stop();
    await hub.dispose();
  });

  it('driver.ready 超时按失败处理，并关掉半开的连接', async () => {
    const driver = {
      ready: new Promise<void>(() => {}),
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      frames: (async function* () {})() as AsyncIterable<never>,
      close: vi.fn(async () => {}),
    };
    const facet = { caps: { channels: ['bars'] as const, markets: ['spot'], unwatch: true, connKey: () => 'x#public' }, connect: async () => driver };
    const hub = createInvestHub({
      streamOf: () => facet,
      port: {} as never,
      schedule: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
      readyTimeoutMs: 20,
    });

    await expect(hub.subscribe('x', request(), { push: () => {} })).rejects.toThrow(/没有 ready/);
    expect(driver.close).toHaveBeenCalled();
    await hub.dispose();
  });
});
