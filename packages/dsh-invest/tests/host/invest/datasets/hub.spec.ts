// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * dataset hub：一个 key 一条上游、N 个 sink。
 *
 * 每条用例钉一条真实故障：首帧被地板推迟（卡片白屏 5 秒）、同一张卡片被画两次却
 * 各拉一次上游、带 `subscribe` 的源被当成轮询源、control 数据被压到 5s 一次、
 * 一个挂死的上游挡住别的卡片、用户点刷新却没有新数据、provider 撤销后旧 topic
 * 还在扇出、topic 上限被无限打开。
 */
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createDatasetHub, type DatasetHubOptions } from '../../../../src/host/invest/datasets/hub.ts';
import type { DatasetReader, DatasetReadOptions, DatasetReadResult } from '../../../../src/host/invest/datasets/read.ts';
import type { DatasetEvent, DatasetProvider } from '../../../../src/shared/invest/dataset.ts';
import type { StreamState } from '../../../../src/shared/invest/stream.ts';

/** 与生产装配同一条注入契约：定时器由调用方给，测试才能把宽限与地板钉死。 */
const schedule = (fn: () => void, ms: number): (() => void) => {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
};

type ReadMock = Mock<(provider: DatasetProvider, params: unknown, options?: DatasetReadOptions) => Promise<DatasetReadResult>>;

/** 假 reader：`read` 每次给一份新载荷，`invalidate` 只记调用（刷新用例要断言它）。 */
function makeReader(): { reader: DatasetReader; read: ReadMock; invalidate: Mock<(id: string) => void> } {
  let tick = 0;
  const read = vi.fn<(provider: DatasetProvider, params: unknown, options?: DatasetReadOptions) => Promise<DatasetReadResult>>(
    async () => ({ ok: true, data: { tick: (tick += 1) }, asOf: Date.now() }),
  );
  const invalidate = vi.fn<(id: string) => void>();
  return {
    read,
    invalidate,
    reader: {
      read,
      invalidate,
      stats: () => ({ entries: 0, bytes: 0, inFlight: 0, failures: 0, cacheHits: 0, cacheMisses: 0 }),
      dispose: () => {},
    },
  };
}

/** 一个普通数据 provider；`control`/`subscribe`/下限都按用例补。 */
function provider(overrides: Partial<DatasetProvider> = {}): DatasetProvider {
  return {
    id: 'x:y',
    title: { zh: 'x', en: 'x' },
    read: async () => ({}),
    ...overrides,
  };
}

function makeHub(
  providerOf: DatasetHubOptions['providerOf'] | DatasetProvider,
  reader: DatasetReader,
  extra: Partial<DatasetHubOptions> = {},
) {
  const lookup = typeof providerOf === 'function' ? providerOf : () => providerOf;
  return createDatasetHub({ providerOf: lookup, reader, schedule, ...extra });
}

/** 记录帧与错误的 sink；`push` 返回 true 表示接住了（latest 的账本语义）。 */
function collector() {
  const frames: DatasetEvent[] = [];
  const errors: Array<{ code: string; message: string }> = [];
  return {
    frames,
    errors,
    sink: {
      push: (frame: DatasetEvent) => { frames.push(frame); return true; },
      error: (failure: { code: string; message: string }) => { errors.push(failure); },
    },
  };
}

afterEach(() => {
  // 装过假钟的用例必须还原，否则后面的用例继承一个不走时的钟。
  vi.useRealTimers();
});

describe('DatasetHub', () => {
  it('首帧立即给出，之后遵守 5s 地板', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const { reader, read } = makeReader();
    const hub = makeHub(provider(), reader);
    const { frames, sink } = collector();

    await hub.subscribe('x:y', {}, undefined, sink);
    expect(frames).toHaveLength(1);
    expect(frames[0]?.data).toEqual({ tick: 1 });

    await vi.advanceTimersByTimeAsync(4_999);
    expect(frames).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(frames).toHaveLength(2);
    expect(frames[1]?.data).toEqual({ tick: 2 });
    expect(read).toHaveBeenCalledTimes(2);
    expect(hub.stats().upstreams).toBe(1);
    hub.dispose();
  });

  it('同 key 共享一条上游；最后一个 sink 走后等 5s 宽限再停', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const { reader, read } = makeReader();
    const hub = makeHub(provider(), reader);
    const first = collector();
    const second = collector();

    const a = await hub.subscribe('x:y', { limit: 20 }, undefined, first.sink);
    const b = await hub.subscribe('x:y', { limit: 20 }, undefined, second.sink);
    expect(b.key).toBe(a.key);
    expect(read).toHaveBeenCalledTimes(1);
    // 迟到者靠 topic 的 last 立刻拿到当前帧，不用等下一拍。
    expect(second.frames).toHaveLength(1);
    expect(hub.stats()).toMatchObject({ topics: 1, sinks: 2, upstreams: 1 });

    a.stop();
    b.stop();
    expect(hub.stats().sinks).toBe(0);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(read).toHaveBeenCalledTimes(1);
    expect(hub.stats().upstreams).toBe(1); // 宽限期内上游还活着
    await vi.advanceTimersByTimeAsync(1);
    expect(hub.stats().upstreams).toBe(0);
    expect(hub.stats().topics).toBe(0);
    hub.dispose();
  });

  it('一个 key 的读取挂死时另一个 key 照常出首帧', async () => {
    const slow = provider({ id: 'x:slow' });
    const fast = provider({ id: 'x:fast' });
    const readers: DatasetReader = {
      read: ((one: DatasetProvider) => (one.id === 'x:slow' ? new Promise<never>(() => {}) : Promise.resolve({ ok: true, data: { id: one.id }, asOf: 1 }))) as DatasetReader['read'],
      invalidate: () => {},
      stats: () => ({ entries: 0, bytes: 0, inFlight: 0, failures: 0, cacheHits: 0, cacheMisses: 0 }),
      dispose: () => {},
    };
    const hub = makeHub((id) => (id === 'x:slow' ? slow : fast), readers);
    const fastFrames = collector();

    const slowSub = await hub.subscribe('x:slow', {}, undefined, { push: () => true });
    await hub.subscribe('x:fast', {}, undefined, fastFrames.sink);
    expect(fastFrames.frames).toHaveLength(1);
    expect(fastFrames.frames[0]?.data).toEqual({ id: 'x:fast' });

    slowSub.stop();
    hub.dispose();
  });

  it('control 数据订阅即出快照，且不受地板限制', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const emit: Array<(data: unknown) => void> = [];
    const control = provider({
      id: 'home:layout',
      control: true,
      minIntervalMs: 0,
      cacheTtlMs: 0,
      read: async () => ({ revision: 0 }),
      subscribe: (_ctx, next) => {
        emit.push(next);
        next({ revision: 1 });
        return { stop: () => {} };
      },
    });
    const { reader, read } = makeReader();
    const hub = makeHub(control, reader);
    const { frames, sink } = collector();

    await hub.subscribe('home:layout', {}, undefined, sink);
    expect(frames).toHaveLength(1);
    expect(frames[0]?.data).toEqual({ revision: 1 });

    emit[0]!({ revision: 2 });
    emit[0]!({ revision: 3 });
    expect(frames).toHaveLength(3);

    // control 不轮询、不读缓存：reader 一次都不该被叫到。
    expect(read).not.toHaveBeenCalled();
    expect(hub.stats().upstreams).toBe(1);
    hub.dispose();
  });

  it('delivery:journal 的推送源不按地板合并，帧按序全给', async () => {
    const { reader } = makeReader();
    const emits: Array<(data: unknown) => void> = [];
    const journal = provider({
      delivery: 'journal',
      subscribe: (_ctx, next) => {
        emits.push(next);
        return { stop: () => {} };
      },
    });
    const hub = makeHub(journal, reader);
    const { frames, sink } = collector();
    await hub.subscribe('x:journal', {}, undefined, sink);
    emits[0]?.({ n: 1 });
    emits[0]?.({ n: 2 });
    expect(frames.map((frame) => frame.data)).toEqual([{ n: 1 }, { n: 2 }]);
    hub.dispose();
  });

  it('带 subscribe 的数据源走推送，并按它自己的下限合并尾帧', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const emit: Array<(data: unknown) => void> = [];
    const stop = vi.fn();
    let seen: number | undefined;
    const pushed = provider({
      id: 'x:push',
      minIntervalMs: 12_000,
      subscribe: (ctx, next) => {
        seen = ctx.minIntervalMs;
        emit.push(next);
        next({ n: 1 });
        return { stop };
      },
    });
    const { reader, read } = makeReader();
    const hub = makeHub(pushed, reader);
    const { frames, sink } = collector();

    const sub = await hub.subscribe('x:push', {}, undefined, sink);
    expect(frames).toHaveLength(1);
    expect(seen).toBe(12_000); // 下限已按 provider 的声明取过
    expect(read).not.toHaveBeenCalled(); // 有 subscribe 就不该再轮询

    emit[0]!({ n: 2 }); // 还在 12s 地板里：只留最新一份，到点再发
    emit[0]!({ n: 3 });
    expect(frames).toHaveLength(1);
    // 诊断计数:hub 不跑轮询(pollers=0),两帧都被地板留在待发位上。
    expect(hub.stats()).toMatchObject({ pollers: 0 });
    expect(hub.stats().floorHolds).toBe(2);
    await vi.advanceTimersByTimeAsync(11_999);
    expect(frames).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(frames).toHaveLength(2);
    expect(frames[1]?.data).toEqual({ n: 3 });

    // push 源没有 refresh 这条路：拿一次 stub `read` 覆盖活数据只会让数据倒退。
    hub.refresh(sub.key);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(read).not.toHaveBeenCalled();
    expect(frames).toHaveLength(2);

    sub.stop();
    expect(stop).not.toHaveBeenCalled(); // 宽限期内不关上游
    hub.dispose();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('refresh 等 provider 的地板：用户强制读也不能打穿最小间隔', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const { reader, read, invalidate } = makeReader();
    // 轮询下限 20s：刷新必须等到 20s；5s 那一帧只可能是常规轮询偷偷打出来的。
    const hub = makeHub(provider({ minIntervalMs: 20_000 }), reader);
    const { frames, sink } = collector();

    const sub = await hub.subscribe('x:y', {}, undefined, sink);
    expect(frames).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(hub.stats().pollers).toBe(1);

    hub.refresh(sub.key);
    hub.refresh(sub.key); // 1s 去抖窗口内的第二次是用户手滑，不该多排一次
    await vi.advanceTimersByTimeAsync(1_000);
    expect(frames).toHaveLength(1); // 去抖到点，但 provider 地板是 20s
    expect(read).toHaveBeenCalledTimes(1);
    expect(invalidate).not.toHaveBeenCalled(); // 缓存也要等到真正要读时再失效

    await vi.advanceTimersByTimeAsync(4_000); // t=5s：仍然不能读
    expect(frames).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(15_000); // t=20s：刷新到点
    expect(frames).toHaveLength(2);
    // 刷新已经取消了同刻到期的常规轮询：这一拍只有 1 次读取，不是 2 次。
    expect(read).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith('x:y');

    // 再刷一次：地板从 20s 那次读取重新算（t=40s），19 999ms 内不许动上游。
    hub.refresh(sub.key);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(3);

    sub.stop();
    hub.dispose();
  });

  it('drop 停掉该 dataset 的 topic 并给 sink 发 down', async () => {
    const states: StreamState[] = [];
    const { reader } = makeReader();
    const hub = makeHub(provider(), reader);

    const sub = await hub.subscribe('x:y', {}, undefined, { push: () => true, status: (state) => states.push(state) });
    expect(hub.stats()).toMatchObject({ topics: 1, sinks: 1, retained: 1 });

    hub.drop('x:y');
    expect(states).toContain('down');
    expect(hub.stats()).toMatchObject({ topics: 0, sinks: 0, upstreams: 0, retained: 0 });

    sub.stop(); // drop 之后句柄再 stop 一次必须是无害的
    hub.dispose();
  });

  it('drop 连只剩 last、已经没有 source 的 key 一起摘掉', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const { reader } = makeReader();
    const hub = makeHub(provider(), reader);

    const sub = await hub.subscribe('x:y', {}, undefined, { push: () => true });
    sub.stop();
    await vi.advanceTimersByTimeAsync(5_000); // 宽限结束：source 停了，key 只剩 last
    expect(hub.stats()).toMatchObject({ topics: 0, upstreams: 0, retained: 1 });

    hub.drop('x:y');
    expect(hub.stats().retained).toBe(0);
    hub.dispose();
  });

  it('sink 抛错被 pool 摘掉后，1→0 仍按宽限停上游', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const { reader } = makeReader();
    const hub = makeHub(provider(), reader);
    const bad = { push: () => { throw new Error('sink 坏了'); } };

    await hub.subscribe('x:y', {}, undefined, bad);
    // 首帧投递时 sink 抛错，pool 在内部把它摘掉；hub 的账不能因此漂移。投递完当场
    // 对账，发现没人了就起宽限。
    expect(hub.stats()).toMatchObject({ topics: 0, sinks: 0, upstreams: 1, dropped: 1 });

    await vi.advanceTimersByTimeAsync(4_999);
    expect(hub.stats().upstreams).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(hub.stats().upstreams).toBe(0);
    hub.dispose();
  });

  it('topic 到达上限时拒绝新 key，但同 key 的老订阅照常复用', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const { reader } = makeReader();
    const providers = new Map<string, DatasetProvider>([
      ['x:a', provider({ id: 'x:a' })],
      ['x:b', provider({ id: 'x:b' })],
    ]);
    const hub = makeHub((id) => providers.get(id), reader, { maxTopics: 1 });

    const first = await hub.subscribe('x:a', {}, undefined, { push: () => true });
    const again = await hub.subscribe('x:a', {}, undefined, { push: () => true });
    expect(again.key).toBe(first.key);
    await expect(hub.subscribe('x:b', {}, undefined, { push: () => true })).rejects.toMatchObject({
      code: 'rate-limited',
    });

    hub.dispose();
  });

  it('上限把只剩 last 的 key 也算进去，并回收最老的那个腾位置', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const { reader } = makeReader();
    const providers = new Map<string, DatasetProvider>([
      ['x:a', provider({ id: 'x:a' })],
      ['x:b', provider({ id: 'x:b' })],
      ['x:c', provider({ id: 'x:c' })],
    ]);
    const hub = makeHub((id) => providers.get(id), reader, { maxTopics: 2 });

    await hub.subscribe('x:a', {}, undefined, { push: () => true });
    const b = await hub.subscribe('x:b', {}, undefined, { push: () => true });
    expect(hub.stats().retained).toBe(2);

    // 两个 key 都还有 sink：没有能回收的，新 key 被拒。
    await expect(hub.subscribe('x:c', {}, undefined, { push: () => true })).rejects.toMatchObject({
      code: 'rate-limited',
    });

    // b 退订、宽限结束：b 只剩 last，但**仍然**占着名额。
    b.stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(hub.stats()).toMatchObject({ topics: 1, sinks: 1, upstreams: 1, retained: 2 });

    // 再要 c：回收最老的只剩 last 的 key（b）后才放行。
    await hub.subscribe('x:c', {}, undefined, { push: () => true });
    expect(hub.stats()).toMatchObject({ topics: 2, sinks: 2, upstreams: 2, retained: 2 });

    hub.dispose();
  });

  it('只剩 last 的 key 在 30s 的 last 保留期后从账上消失', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const { reader } = makeReader();
    const hub = makeHub(provider(), reader);

    const sub = await hub.subscribe('x:y', {}, undefined, { push: () => true });
    sub.stop();
    await vi.advanceTimersByTimeAsync(5_000); // source 停掉，key 进入 last 保留期
    expect(hub.stats().retained).toBe(1);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(hub.stats().retained).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(hub.stats().retained).toBe(0);
    hub.dispose();
  });
  it('minIntervalOf 按订阅参数覆盖 5s 地板', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const quote = provider({
      id: 'x:q',
      minIntervalOf: (params) => params['refreshSec'] === 30 ? 30_000 : undefined,
    });
    const { reader } = makeReader();
    const hub = makeHub(quote, reader);
    const { frames, sink } = collector();

    await hub.subscribe('x:q', { refreshSec: 30 }, undefined, sink);
    expect(frames).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(frames).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(frames).toHaveLength(2);
    hub.dispose();
  });


});

describe('读失败', () => {
  it('把失败作为 error 投给 sink；下一拍成功用数据帧覆盖', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const { reader, read } = makeReader();
    read.mockResolvedValueOnce({
      ok: false,
      error: { code: 'rate-limited', message: 'slow down' },
    } as never);
    const hub = makeHub(provider(), reader);
    const { frames, errors, sink } = collector();

    await hub.subscribe('x:y', {}, undefined, sink);
    expect(errors).toEqual([{ code: 'rate-limited', message: 'slow down' }]);
    expect(frames).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(frames).toHaveLength(1);
    expect(frames[0]?.data).toEqual({ tick: 1 });
    hub.dispose();
  });
});

describe('帧的落盘快照', () => {
  /** 内存替身：`get` 永远给同一份旧帧，`put` 只记账。 */
  function fakeStore(frame?: DatasetEvent) {
    const puts: Array<{ key: string; event: DatasetEvent }> = [];
    return {
      puts,
      store: {
        get: () => frame,
        put: (key: string, event: DatasetEvent) => { puts.push({ key, event }); },
        flush: () => {},
        dispose: () => {},
      },
    };
  }

  it('冷 topic 先回放盘上的旧帧，上游首帧到了再覆盖', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const { reader } = makeReader();
    const { store } = fakeStore({ data: { cached: true }, asOf: 1 });
    const hub = makeHub(provider(), reader, { snapshots: store });
    const { frames, sink } = collector();

    await hub.subscribe('x:y', {}, undefined, sink);
    expect(frames[0]).toEqual({ data: { cached: true }, asOf: 1, stale: true });

    await vi.advanceTimersByTimeAsync(0);
    expect(frames.at(-1)?.data).toEqual({ tick: 1 });
    expect(frames.at(-1)?.stale).toBeUndefined();
    hub.dispose();
  });

  it('内存里已有 last 时不用盘上的旧帧覆盖它', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const { reader } = makeReader();
    const { store } = fakeStore({ data: { cached: true }, asOf: 1 });
    const hub = makeHub(provider(), reader, { snapshots: store });

    const first = collector();
    await hub.subscribe('x:y', {}, undefined, first.sink);
    await vi.advanceTimersByTimeAsync(0);

    const second = collector();
    await hub.subscribe('x:y', {}, undefined, second.sink);
    expect(second.frames[0]?.data).toEqual({ tick: 1 });
    hub.dispose();
  });

  it('每次投递都写回；control dataset 不落盘', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const { reader } = makeReader();
    const { puts, store } = fakeStore();
    const hub = makeHub(provider(), reader, { snapshots: store });

    const sub = await hub.subscribe('x:y', {}, undefined, { push: () => true });
    expect(puts).toHaveLength(1);
    expect(puts[0]?.key).toBe(sub.key);
    expect(puts[0]?.event.data).toEqual({ tick: 1 });
    sub.stop();
    hub.dispose();

    const control = provider({
      id: 'x:control',
      control: true,
      subscribe: (_ctx, emit) => {
        emit({ version: 1 });
        return { stop: () => {} };
      },
    });
    const controlHub = makeHub(control, reader, { snapshots: store });
    await controlHub.subscribe('x:control', {}, undefined, { push: () => true });
    expect(puts).toHaveLength(1);
    controlHub.dispose();
  });
});
