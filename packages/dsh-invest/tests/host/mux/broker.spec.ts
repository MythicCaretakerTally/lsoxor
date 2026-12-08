// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * mux broker：同身份共享、宽限、replay、按订阅投影、失败只坏一条。
 *
 * 这些行为失败时都很安静：多开一次上游、宽限内重建、迟到者拿不到最后一帧。
 * 用例用手动 sink 与假时钟把「开了几次 / 谁收到了什么」直接钉死。
 * @module tests/host/mux/broker
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMuxBroker, type MuxPlanner } from '../../../src/host/mux/broker.ts';
import type { MuxHandle, MuxOpenRequest, MuxSink } from '../../../src/host/mux/server.ts';

/** 一条订阅者的接收端 + 记账。 */
function recorder(): {
  sink: MuxSink;
  frames: Array<{ payload: unknown; meta?: unknown }>;
  states: string[];
  errors: Array<{ code: string; message: string }>;
} {
  const frames: Array<{ payload: unknown; meta?: unknown }> = [];
  const states: string[] = [];
  const errors: Array<{ code: string; message: string }> = [];
  return {
    frames,
    states,
    errors,
    sink: {
      push(payload, meta) {
        frames.push(meta === undefined ? { payload } : { payload, meta });
        return true;
      },
      status(state) {
        states.push(state);
      },
      error(code, message) {
        errors.push({ code, message });
      },
    },
  };
}

/** 一条订阅请求。 */
function request(sink: MuxSink, key: unknown = {}): MuxOpenRequest {
  return { kind: 'bars', key, sink, signal: new AbortController().signal };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('死上游不被复用（MuxHandle.dead）', () => {
  test('宽限期内再订阅同一身份：退役死上游并重开一条', async () => {
    vi.useFakeTimers();
    const opened: Array<{ dead: boolean }> = [];
    const open = vi.fn(async (): Promise<MuxHandle> => {
      const handle = { dead: false, stop: () => {} };
      opened.push(handle);
      return handle;
    });
    const plan: MuxPlanner = async () => ({ identity: 'same', open });
    const broker = createMuxBroker({ plan, graceMs: 30_000 });

    const first = await broker.subscribe(request(recorder().sink));
    expect(opened).toHaveLength(1);
    // 终结错误：上游自己标死（真实的 kind 在 err 之后会这么做）。
    opened[0]!.dead = true;
    first.stop();

    // 宽限期**没到**就回来订阅：必须开一条新的，而不是复用死句柄。
    const second = await broker.subscribe(request(recorder().sink));
    expect(open).toHaveBeenCalledTimes(2);
    expect(opened).toHaveLength(2);
    second.stop();
  });

  test('没有标死的句柄仍按宽限复用', async () => {
    vi.useFakeTimers();
    const open = vi.fn(async (): Promise<MuxHandle> => ({ stop: () => {} }));
    const plan: MuxPlanner = async () => ({ identity: 'same', open });
    const broker = createMuxBroker({ plan, graceMs: 30_000 });

    const first = await broker.subscribe(request(recorder().sink));
    first.stop();
    const second = await broker.subscribe(request(recorder().sink));
    expect(open).toHaveBeenCalledTimes(1);
    second.stop();
    broker.dispose();
  });
});

describe('同身份共享', () => {
  test('两个订阅同身份只开一次上游，帧同时到两边', async () => {
    const sinks: MuxSink[] = [];
    const stop = vi.fn();
    const open = vi.fn(async (sink: MuxSink): Promise<MuxHandle> => {
      sinks.push(sink);
      return { stop };
    });
    const plan: MuxPlanner = async () => ({ identity: 'same', open });
    const broker = createMuxBroker({ plan });

    const a = recorder();
    const b = recorder();
    await broker.subscribe(request(a.sink));
    await broker.subscribe(request(b.sink));
    expect(open).toHaveBeenCalledTimes(1);
    expect(broker.stats()).toEqual({ shared: 1, refs: 2 });

    sinks[0]?.push({ close: 1 });
    expect(a.frames).toHaveLength(1);
    expect(b.frames).toHaveLength(1);
    await broker.dispose();
  });

  test('不同身份各开一次', async () => {
    const open = vi.fn(async (): Promise<MuxHandle> => ({ stop: () => {} }));
    let n = 0;
    const plan: MuxPlanner = async () => ({ identity: `id-${(n += 1)}`, open });
    const broker = createMuxBroker({ plan });
    await broker.subscribe(request(recorder().sink));
    await broker.subscribe(request(recorder().sink));
    expect(open).toHaveBeenCalledTimes(2);
    expect(broker.stats()).toEqual({ shared: 2, refs: 2 });
    await broker.dispose();
  });

  test('并发订阅同一身份也只开一次', async () => {
    const open = vi.fn(async (): Promise<MuxHandle> => ({ stop: () => {} }));
    const plan: MuxPlanner = async () => ({ identity: 'same', open });
    const broker = createMuxBroker({ plan });
    await Promise.all([
      broker.subscribe(request(recorder().sink)),
      broker.subscribe(request(recorder().sink)),
    ]);
    expect(open).toHaveBeenCalledTimes(1);
    await broker.dispose();
  });
});

describe('宽限与 lastTtl', () => {
  test('最后一个引用离开后等宽限再停；宽限内回来不重开', async () => {
    vi.useFakeTimers();
    const stop = vi.fn();
    const open = vi.fn(async (): Promise<MuxHandle> => ({ stop }));
    const plan: MuxPlanner = async () => ({ identity: 'same', open });
    const broker = createMuxBroker({ plan, graceMs: 1000 });

    const a = await broker.subscribe(request(recorder().sink));
    a.stop();
    expect(stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    // 宽限内回来：复用同一条上游。
    const b = await broker.subscribe(request(recorder().sink));
    await vi.advanceTimersByTimeAsync(2000);
    expect(open).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
    b.stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(broker.stats().shared).toBe(0);
    await broker.dispose();
  });

  test('最后一帧在 lastTtl 内对迟到者可见，过期后不再补发', async () => {
    vi.useFakeTimers();
    const sinks: MuxSink[] = [];
    const open = vi.fn(async (sink: MuxSink): Promise<MuxHandle> => {
      sinks.push(sink);
      return { stop: () => {} };
    });
    const plan: MuxPlanner = async () => ({ identity: 'same', open });
    const broker = createMuxBroker({ plan, graceMs: 60_000, lastTtlMs: 1000 });

    const a = recorder();
    await broker.subscribe(request(a.sink));
    sinks[0]?.push({ close: 42 });
    await vi.advanceTimersByTimeAsync(900);

    const b = recorder();
    await broker.subscribe(request(b.sink));
    expect(b.frames).toEqual([{ payload: { close: 42 }, meta: { replay: true } }]);

    await vi.advanceTimersByTimeAsync(2000);
    const c = recorder();
    await broker.subscribe(request(c.sink));
    expect(c.frames).toEqual([]);
    await broker.dispose();
  });
});

describe('投递', () => {
  test('meta 的 stale/source/degraded 原样扇出，并在 replay 里保留', async () => {
    vi.useFakeTimers();
    let upstream: MuxSink | undefined;
    const plan: MuxPlanner = async () => ({
      identity: 'same',
      open: async (sink) => {
        upstream = sink;
        return { stop: () => {} };
      },
    });
    const broker = createMuxBroker({ plan, lastTtlMs: 1000 });
    const a = recorder();
    await broker.subscribe(request(a.sink));
    upstream!.push({ price: 1 }, { asOf: 7, stale: true, source: 'sina:global', degraded: true });
    expect(a.frames).toEqual([{
      payload: { price: 1 },
      meta: { asOf: 7, stale: true, source: 'sina:global', degraded: true },
    }]);

    const b = recorder();
    await broker.subscribe(request(b.sink));
    expect(b.frames).toEqual([{
      payload: { price: 1 },
      meta: { asOf: 7, stale: true, source: 'sina:global', degraded: true, replay: true },
    }]);
    await broker.dispose();
  });

  test('status 与 error 扇出到全部订阅者', async () => {
    const sinks: MuxSink[] = [];
    const plan: MuxPlanner = async () => ({
      identity: 'same',
      open: async (sink) => {
        sinks.push(sink);
        return { stop: () => {} };
      },
    });
    const broker = createMuxBroker({ plan });
    const a = recorder();
    const b = recorder();
    await broker.subscribe(request(a.sink));
    await broker.subscribe(request(b.sink));
    sinks[0]?.status('retrying');
    sinks[0]?.error('rate-limited', '慢点');
    expect(a.states).toEqual(['retrying']);
    expect(b.states).toEqual(['retrying']);
    expect(a.errors).toEqual([{ code: 'rate-limited', message: '慢点' }]);
    expect(b.errors).toEqual([{ code: 'rate-limited', message: '慢点' }]);
    await broker.dispose();
  });

  test('投影按订阅各算一份；投影抛错只坏那一条', async () => {
    const sinks: MuxSink[] = [];
    const plan: MuxPlanner = async (req) => ({
      identity: 'same',
      open: async (sink) => {
        sinks.push(sink);
        return { stop: () => {} };
      },
      project: (payload) => {
        const mode = (req.key as { mode?: string }).mode;
        if (mode === 'boom') throw new Error('投影失败');
        return { mode, value: payload };
      },
    });
    const broker = createMuxBroker({ plan });
    const ok = recorder();
    const boom = recorder();
    await broker.subscribe(request(ok.sink, { mode: 'v1' }));
    await broker.subscribe(request(boom.sink, { mode: 'boom' }));

    sinks[0]?.push(7);
    expect(ok.frames).toEqual([{ payload: { mode: 'v1', value: 7 } }]);
    expect(boom.errors).toEqual([{ code: 'dataset-invalid', message: '投影失败' }]);
    await broker.dispose();
  });
});

describe('失败与生命周期', () => {
  test('开上游失败时订阅也失败，条目被摘掉，下一次会重试', async () => {
    let attempt = 0;
    const plan: MuxPlanner = async () => ({
      identity: 'same',
      open: async () => {
        attempt += 1;
        if (attempt === 1) throw Object.assign(new Error('上游不可用'), { code: 'upstream-error' });
        return { stop: () => {} };
      },
    });
    const broker = createMuxBroker({ plan });
    await expect(broker.subscribe(request(recorder().sink))).rejects.toThrow('上游不可用');
    expect(broker.stats()).toEqual({ shared: 0, refs: 0 });
    const handle = await broker.subscribe(request(recorder().sink));
    expect(attempt).toBe(2);
    handle.stop();
    await broker.dispose();
  });

  test('订阅版本来自 plan 而不是共享句柄（同一上游服务多版本）', async () => {
    const plan: MuxPlanner = async () => ({
      identity: 'same',
      version: 1,
      open: async () => ({ stop: () => {}, version: 2 }),
    });
    const broker = createMuxBroker({ plan });
    const handle = await broker.subscribe(request(recorder().sink));
    expect(handle.version).toBe(1);
    await broker.dispose();
  });

  test('refresh 转发到上游句柄', async () => {
    const refresh = vi.fn();
    const plan: MuxPlanner = async () => ({
      identity: 'same',
      open: async () => ({ stop: () => {}, refresh }),
    });
    const broker = createMuxBroker({ plan });
    const handle = await broker.subscribe(request(recorder().sink));
    handle.refresh?.();
    expect(refresh).toHaveBeenCalledTimes(1);
    await broker.dispose();
  });

  test('dispose 停掉所有上游', async () => {
    const stop = vi.fn();
    const plan: MuxPlanner = async () => ({
      identity: 'same',
      open: async () => ({ stop }),
    });
    const broker = createMuxBroker({ plan });
    await broker.subscribe(request(recorder().sink));
    await broker.dispose();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(broker.stats().shared).toBe(0);
  });

  test('dispose 发生在订阅打开期间：迟到的上游句柄仍会停止', async () => {
    let release: (handle: MuxHandle) => void = () => {};
    let started = (): void => {};
    const openStarted = new Promise<void>((resolve) => { started = resolve; });
    const opening = new Promise<MuxHandle>((resolve) => { release = resolve; });
    const stop = vi.fn();
    const plan: MuxPlanner = async () => ({
      identity: 'same',
      open: async () => {
        started();
        return await opening;
      },
    });
    const broker = createMuxBroker({ plan });
    const pending = broker.subscribe(request(recorder().sink));
    await openStarted;
    await broker.dispose();
    release({ stop });
    await expect(pending).rejects.toThrow();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(broker.stats()).toEqual({ shared: 0, refs: 0 });
  });

  test('dispose 发生在订阅规划期间：不再创建上游', async () => {
    let releasePlan: () => void = () => {};
    let started = (): void => {};
    const planning = new Promise<void>((resolve) => { started = resolve; });
    const gate = new Promise<void>((resolve) => { releasePlan = resolve; });
    const open = vi.fn(async () => ({ stop: () => {} }));
    const plan: MuxPlanner = async () => {
      started();
      await gate;
      return { identity: 'same', open };
    };
    const broker = createMuxBroker({ plan });
    const pending = broker.subscribe(request(recorder().sink));
    await planning;
    await broker.dispose();
    releasePlan();
    await expect(pending).rejects.toThrow();
    expect(open).not.toHaveBeenCalled();
  });
});
