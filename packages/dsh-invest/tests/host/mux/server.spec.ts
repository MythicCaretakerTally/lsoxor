// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主 mux 连接层：握手、断连规则、心跳回收、双车道顺序、订阅生命周期。
 *
 * 这些行为都无法从「跑得通」上看出来：控制帧晚一拍出、心跳多等一个周期、
 * 重复 id 不断连——每一条都只在线上以「卡一下」「漏一条」的形式出现。所以用
 * 假 socket 把顺序与计数直接钉死，不依赖真端口。
 * @module tests/host/mux/server
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  createMuxServer,
  type MuxOpener,
  type MuxServer,
  type MuxSink,
  type MuxSocket,
} from '../../../src/host/mux/server.ts';
import { parseHostFrame, type HostFrame } from '../../../src/shared/mux/wire.ts';
import { MUX_HEARTBEAT_INTERVAL_MS, MUX_PROTOCOL } from '../../../src/shared/mux/limits.ts';

/** mux 眼里的 socket 替身：记录写序、可模拟 pong 与死连接。 */
class FakeSocket implements MuxSocket {
  readonly sent: string[] = [];
  closed: { code?: number; reason?: string } | undefined;
  terminated = false;
  bufferedAmount = 0;
  pings = 0;
  private readonly listeners = {
    message: [] as Array<(data: unknown) => void>,
    close: [] as Array<() => void>,
    error: [] as Array<(error: unknown) => void>,
    pong: [] as Array<() => void>,
  };

  send(data: string): void {
    if (this.closed !== undefined) throw new Error('socket is closed');
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    if (this.closed !== undefined) return;
    this.closed = { code, reason };
    for (const listener of this.listeners.close) listener();
  }

  ping(): void {
    this.pings += 1;
  }

  terminate(): void {
    this.terminated = true;
  }

  on(event: 'message' | 'close' | 'error' | 'pong', listener: ((data: unknown) => void) | (() => void)): void {
    if (event === 'message') this.listeners.message.push(listener as (data: unknown) => void);
    else if (event === 'error') this.listeners.error.push(listener as (error: unknown) => void);
    else if (event === 'pong') this.listeners.pong.push(listener as () => void);
    else this.listeners.close.push(listener as () => void);
  }

  /** 模拟客户端发来一帧（走 `Uint8Array`，顺带覆盖解码路径）。 */
  receive(text: string): void {
    const bytes = new TextEncoder().encode(text);
    for (const listener of this.listeners.message) listener(bytes);
  }

  /** 模拟协议层 pong。 */
  pong(): void {
    for (const listener of this.listeners.pong) listener();
  }

  /** 已写出的帧（解析好的）。 */
  frames(): HostFrame[] {
    return this.sent.map((text) => {
      const frame = parseHostFrame(text);
      if (frame === undefined) throw new Error(`测试写出的不是合法宿主帧:${text}`);
      return frame;
    });
  }
}

/**
 * 排空微任务（泵是 queueMicrotask，不是定时器）。
 *
 * 刻意不用 `setTimeout`：心跳用例开着假时钟，真定时器会永远不 resolve。
 */
async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
}

/** 造一条已握手的连接。 */
async function connected(server: MuxServer): Promise<{ socket: FakeSocket; id: string }> {
  const socket = new FakeSocket();
  const handle = server.attach(socket);
  socket.receive(JSON.stringify({ ch: 'hello', protocol: 1, revision: 'test' }));
  await flush();
  return { socket, id: handle.id };
}

/** opener 把 sink 交出来，用例自己推帧。 */
function captureSink(): { open: MuxOpener; sink: () => MuxSink } {
  let captured: MuxSink | undefined;
  const open: MuxOpener = async (request) => {
    captured = request.sink;
    return { stop: () => {} };
  };
  return {
    open,
    sink: () => {
      if (captured === undefined) throw new Error('opener 还没被调用');
      return captured;
    },
  };
}

/** 第一个指定 ch 的帧下标。 */
function indexOf(socket: FakeSocket, ch: string): number {
  return socket.frames().findIndex((frame) => frame.ch === ch);
}

afterEach(() => {
  vi.useRealTimers();
});

describe('握手', () => {
  test('hello → ready，带协议版本、epoch、空目录与上限', async () => {
    const server = createMuxServer();
    const { socket } = await connected(server);
    const ready = socket.frames()[0];
    expect(ready?.ch).toBe('ready');
    if (ready?.ch !== 'ready') throw new Error('unreachable');
    expect(ready.protocol).toBe(MUX_PROTOCOL);
    expect(ready.epoch).toBeGreaterThan(0);
    expect(ready.kinds).toEqual([]);
    expect(ready.limits.maxSubscriptions).toBeGreaterThan(0);
    server.close();
  });

  test('第二次 hello 被忽略，不产生第二条 ready', async () => {
    const server = createMuxServer();
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'hello', protocol: 1, revision: 'again' }));
    await flush();
    expect(socket.frames().filter((frame) => frame.ch === 'ready')).toHaveLength(1);
    server.close();
  });
});

describe('存活探测', () => {
  test('ping 无条件回 pong；没有订阅的静默连接也会回', async () => {
    const server = createMuxServer();
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'ping' }));
    await flush();
    expect(socket.frames().filter((frame) => frame.ch === 'pong')).toHaveLength(1);
    server.close();
  });
});

describe('入站帧大小上限（§18 单帧过大）', () => {
  test('超大 sub 帧只拒这一帧：回 err(frame-too-large) 带 id，连接仍开着', async () => {
    const server = createMuxServer({ open: async () => ({ stop: () => {} }) });
    const { socket } = await connected(server);
    // 入站上限是**固定**的 2 MiB（与出站按 `limits.maxFrameBytes` 的那条分开：
    // 后者是单条订阅的载荷预算，可以被不同的 kind 调小）。
    const huge = 'x'.repeat(2 * 1024 * 1024 + 1);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:big', kind: 'bars', key: { blob: huge } }));
    await flush();
    const err = socket.sent.find((one) => one.includes('frame-too-large'));
    expect(err).toBeDefined();
    expect(err).toContain('"id":"bars:big"');
    expect(socket.closed).toBeUndefined();
  });
});

describe('hello.wants 收窄目录（§12）', () => {
  test('声明 wants:["bars"] → ready.kinds 只有 bars', async () => {
    const server = createMuxServer({
      open: async () => ({ stop: () => {} }),
      kinds: () => [
        { id: 'bars', title: { zh: 'K线', en: 'Bars' }, key: 'structured', delivery: 'journal', version: 1 },
        { id: 'quotes', title: { zh: '报价', en: 'Quotes' }, key: 'params', delivery: 'latest', version: 1 },
      ],
    });
    const socket = new FakeSocket();
    server.attach(socket);
    socket.receive(JSON.stringify({ ch: 'hello', protocol: 1, revision: 'r', wants: ['bars'] }));
    await flush();
    const ready = socket.frames().find((frame) => frame.ch === 'ready') as { kinds?: Array<{ id: string }> } | undefined;
    expect(ready?.kinds?.map((info) => info.id)).toEqual(['bars']);
    server.close();
  });
});

describe('连接级 err（§12：不带 id）', () => {
  test('控制帧积压关闭前发一条无 id 的 err', async () => {
    const server = createMuxServer({
      open: async () => ({ stop: () => {} }),
      limits: { controlHighWaterBytes: 1, dataFramesPerTick: 1 },
    });
    const { socket } = await connected(server);
    socket.bufferedAmount = 4096;
    // 制造一条控制帧：任何 evt 都会走控制车道。
    server.notify({ topic: 'display' } as never);
    await flush();
    const err = socket.frames().find((frame) => frame.ch === 'err' && frame.code === 'control-backpressure');
    expect(err).toBeDefined();
    expect(err !== undefined && 'id' in err).toBe(false);
    expect(socket.closed?.code).toBe(1011);
  });
});

describe('数据车道积压（§18 两行）', () => {
  test('latest：丢中间帧、水位回落补一帧 replay；订阅不停', async () => {
    let push: ((payload: unknown) => void) | undefined;
    const server = createMuxServer({
      open: async (request) => { push = (payload) => { request.sink.push(payload); }; return { stop: () => {} }; },
      kinds: () => [{ id: 'ticker', title: { zh: '报价', en: 'Ticker' }, key: 'structured', delivery: 'latest', version: 1 }],
      limits: { dataFramesPerTick: 4, dataHighWaterBytes: 1024 },
    });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'ticker:x', kind: 'ticker', key: {} }));
    await flush();
    // 让接收端"跟不上"：水位高企时泵会丢中间帧。
    socket.bufferedAmount = 4096;
    for (let index = 0; index < 10; index += 1) push?.({ n: index });
    await flush();
    const beforeDrop = socket.frames().filter((frame) => frame.ch === 'frame').length;
    expect(beforeDrop).toBeLessThanOrEqual(4);

    // 水位回落 + 再来一帧（真实场景里数据仍在流）→ 补一帧 replay（latest 只补最后一帧）。
    socket.bufferedAmount = 0;
    push?.({ n: 99 });
    await flush();
    const replays = socket.frames().filter((frame) => frame.ch === 'frame' && frame.replay === true);
    expect(replays.length).toBeGreaterThanOrEqual(1);
    expect(server.stats().subscriptions).toBe(1);
    server.close();
  });

  test('stats.pushedByKind：按 kind 记投递数，回答「谁在刷」', async () => {
    let push: ((payload: unknown) => void) | undefined;
    const server = createMuxServer({
      open: async (request) => { push = (payload) => { request.sink.push(payload); }; return { stop: () => {} }; },
      kinds: () => [{ id: 'ticker', title: { zh: '报价', en: 'Ticker' }, key: 'structured', delivery: 'latest', version: 1 }],
    });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'ticker:x', kind: 'ticker', key: {} }));
    await flush();
    push?.({ n: 1 });
    push?.({ n: 2 });
    await flush();
    expect(server.stats().pushedByKind).toMatchObject({ ticker: 2 });
    server.close();
  });

  test('journal：积压时 status:down + subscription-overflow，并停掉这条订阅', async () => {
    const stop = vi.fn();
    let push: ((payload: unknown) => void) | undefined;
    const server = createMuxServer({
      open: async (request) => { push = (payload) => { request.sink.push(payload); }; return { stop }; },
      kinds: () => [{ id: 'exec-journal', title: { zh: '日志', en: 'Journal' }, key: 'structured', delivery: 'journal', version: 1 }],
      limits: { dataFramesPerTick: 2, dataHighWaterBytes: 1024 },
    });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'exec-journal:x', kind: 'exec-journal', key: {} }));
    await flush();
    socket.bufferedAmount = 4096;
    for (let index = 0; index < 8; index += 1) push?.({ n: index });
    await flush();
    expect(socket.frames().some((frame) => frame.ch === 'err' && frame.code === 'subscription-overflow')).toBe(true);
    expect(server.stats().subscriptions).toBe(0);
    expect(stop).toHaveBeenCalled();
    server.close();
  });
});

describe('per-subscription delivery（dataset 的 journal）', () => {
  test('handle.delivery=journal 覆盖 kind 的 latest：隐藏期间按序缓冲，恢复全补', async () => {
    let push: ((payload: unknown) => void) | undefined;
    const server = createMuxServer({
      open: async (request) => {
        push = (payload) => { request.sink.push(payload); };
        return { stop: () => {}, delivery: 'journal' as const };
      },
      kinds: () => [{ id: 'dataset', title: { zh: '数据集', en: 'Dataset' }, key: 'params', delivery: 'latest', version: 1 }],
    });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'dataset:x', kind: 'dataset', key: {}, active: false }));
    await flush();
    push?.({ n: 1 });
    push?.({ n: 2 });
    await flush();
    expect(socket.sent.filter((one) => one.includes('"ch":"frame"'))).toHaveLength(0);

    socket.receive(JSON.stringify({ ch: 'sub', id: 'dataset:x', kind: 'dataset', key: {}, active: true }));
    await flush();
    const frames = socket.sent.filter((one) => one.includes('"ch":"frame"'));
    expect(frames).toHaveLength(2);
    expect(frames[0]).toContain('"n":1');
    expect(frames[1]).toContain('"n":2');
    server.close();
  });
});

describe('可见性（§18 / D-65）', () => {
  test('active:false 时不投递；恢复时 latest 只补一帧并标 replay', async () => {
    const frames: string[] = [];
    let push: ((payload: unknown) => void) | undefined;
    const server = createMuxServer({
      open: async ({ sink }) => {
        push = (payload) => { sink.push(payload); };
        return { stop: () => {} };
      },
      kinds: () => [{ id: 'ticker', title: { zh: '报价', en: 'Ticker' }, key: 'structured', delivery: 'latest', version: 1 }],
    });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'ticker:x', kind: 'ticker', key: {}, active: false }));
    await flush();
    push?.({ last: 1 });
    push?.({ last: 2 });
    await flush();
    // 隐藏期间一帧都不投递。
    expect(socket.sent.filter((one) => one.includes('"ch":"frame"'))).toHaveLength(0);

    socket.receive(JSON.stringify({ ch: 'sub', id: 'ticker:x', kind: 'ticker', key: {}, active: true }));
    await flush();
    const resumed = socket.sent.filter((one) => one.includes('"ch":"frame"'));
    expect(resumed).toHaveLength(1);
    // latest 只留最后一帧，并标 replay（补发不是上游故障）。
    expect(resumed[0]).toContain('"replay":true');
    expect(resumed[0]).toContain('"last":2');
    void frames;
  });
});

describe('断连规则', () => {
  test('未 hello 就 sub → 1008 sub-before-hello', () => {
    const server = createMuxServer();
    const socket = new FakeSocket();
    server.attach(socket);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {} }));
    expect(socket.closed).toEqual({ code: 1008, reason: 'sub-before-hello' });
    expect(server.stats().sockets).toBe(0);
  });

  test('id 前缀与 kind 不符 → 1008 bad-id', async () => {
    const server = createMuxServer();
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'ticker:x', kind: 'bars', key: {} }));
    expect(socket.closed).toEqual({ code: 1008, reason: 'bad-id' });
  });

  test('同一 id 的重复 sub 更新可见性；kind 冲突才断连', async () => {
    const server = createMuxServer({ open: async () => ({ stop: () => {} }) });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {} }));
    await flush();
    // 同一个 id + 同一个 kind：当作 active 更新，连接不断。
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {}, active: false }));
    await flush();
    expect(socket.closed).toBeUndefined();
    // 同一个 id + 另一个 kind：id 空间违规，断连。
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:x', kind: 'ticker', key: {} }));
    await flush();
    expect(socket.closed).toEqual({ code: 1008, reason: 'duplicate-sub' });
  });

  test('坏 JSON 只丢弃并计数，连接不断', async () => {
    const server = createMuxServer();
    const { socket } = await connected(server);
    socket.receive('{');
    socket.receive('{"ch":"nope"}');
    expect(socket.closed).toBeUndefined();
    expect(server.stats().dropped).toBe(2);
    server.close();
  });
});

describe('心跳', () => {
  test('连续两个周期无活动 → terminate + close(1001)', async () => {
    vi.useFakeTimers();
    const server = createMuxServer({ heartbeatIntervalMs: MUX_HEARTBEAT_INTERVAL_MS });
    const { socket } = await connected(server);
    await vi.advanceTimersByTimeAsync(MUX_HEARTBEAT_INTERVAL_MS);
    expect(socket.pings).toBe(1);
    expect(socket.closed).toBeUndefined();
    await vi.advanceTimersByTimeAsync(MUX_HEARTBEAT_INTERVAL_MS);
    expect(socket.terminated).toBe(true);
    expect(socket.closed?.code).toBe(1001);
    server.close();
  });

  test('pong 或任何入站帧都算活', async () => {
    vi.useFakeTimers();
    const server = createMuxServer({ heartbeatIntervalMs: MUX_HEARTBEAT_INTERVAL_MS });
    const { socket } = await connected(server);
    await vi.advanceTimersByTimeAsync(MUX_HEARTBEAT_INTERVAL_MS);
    socket.pong();
    await vi.advanceTimersByTimeAsync(MUX_HEARTBEAT_INTERVAL_MS);
    expect(socket.closed).toBeUndefined();
    await vi.advanceTimersByTimeAsync(MUX_HEARTBEAT_INTERVAL_MS);
    expect(socket.closed?.code).toBe(1001);
    server.close();
  });
});

describe('双车道', () => {
  test('控制帧先于已排队的数据帧发出（200 条 frame 之后才到 req）', async () => {
    const capture = captureSink();
    const server = createMuxServer({ open: capture.open });
    const { socket, id } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {} }));
    await flush();

    const sink = capture.sink();
    for (let i = 0; i < 200; i += 1) sink.push({ close: i });
    expect(server.request(id, { id: 'r1', action: 'chart.snapshot', args: {} })).toBe(true);
    await flush();

    const reqAt = indexOf(socket, 'req');
    const firstDataAt = indexOf(socket, 'frame');
    expect(reqAt).toBeGreaterThanOrEqual(0);
    expect(firstDataAt).toBeGreaterThan(reqAt);
    server.close();
  });

  test('数据帧超过高水位时丢弃并被计数', async () => {
    const capture = captureSink();
    const server = createMuxServer({ open: capture.open, limits: { dataHighWaterBytes: 0 } });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {} }));
    await flush();
    const sink = capture.sink();
    // 先把已排队的数据排空，再制造积压：bufferedAmount > 0 时泵会丢。
    sink.push({ close: 1 });
    socket.bufferedAmount = 10;
    sink.push({ close: 2 });
    await flush();
    expect(server.stats().dropped).toBeGreaterThanOrEqual(1);
    server.close();
  });
});

describe('订阅生命周期', () => {
  test('ack 先于 opener 在 open() 里同步推的帧', async () => {
    const server = createMuxServer({
      open: async (request) => {
        request.sink.push({ close: 1 });
        return { stop: () => {} };
      },
    });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {} }));
    await flush();
    expect(indexOf(socket, 'ack')).toBeLessThan(indexOf(socket, 'frame'));
    server.close();
  });

  test('ack 前上游推来的帧按 maxQueue 限长，溢出补一条可重试说明', async () => {
    let release: (handle: { stop(): void }) => void = () => {};
    let sink: MuxSink | undefined;
    const opened = new Promise<{ stop(): void }>((resolve) => { release = resolve; });
    const server = createMuxServer({
      open: async (request) => {
        sink = request.sink;
        return await opened;
      },
      limits: { maxQueue: 2 },
    });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:pre-ack', kind: 'bars', key: {} }));
    await flush();
    for (let index = 0; index < 5; index += 1) sink?.push({ n: index });
    release({ stop: () => {} });
    await flush();
    const frames = socket.frames();
    expect(frames.filter((frame) => frame.ch === 'frame' && frame.id === 'bars:pre-ack')).toHaveLength(2);
    expect(frames.some((frame) => frame.ch === 'err' && frame.id === 'bars:pre-ack'
      && frame.code === 'subscription-overflow' && frame.retryable === true)).toBe(true);
    server.close();
  });

  test('hello 没有会话时，page 自报的 workspace 进入 open 请求', async () => {
    /*
     * 真实页面里侧栏晚于 socket 渲染，`hello.sessionId` 常常是空的；市场订阅
     * 需要工作区来选代理，页面随后的 `page` 帧带着它。漏了这一层，订阅会去读
     * 全局设置，代理关着时上游直连失败、盘口永远空着。
     */
    const requests: Array<{ sessionId?: string; workspace?: string }> = [];
    const server = createMuxServer({
      open: async (request) => {
        requests.push(request);
        return { stop: () => {} };
      },
    });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({
      ch: 'page', path: '/invest', paths: ['/invest'], actions: [], indicatorEngines: [], epoch: 1, workspace: ' /ws/a ',
    }));
    await flush();
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {} }));
    await flush();
    expect(requests).toHaveLength(1);
    expect(requests[0]?.workspace).toBe('/ws/a');
    expect(requests[0]?.sessionId).toBeUndefined();
    server.close();
  });

  test('page 的空 workspace 不覆盖已知值', async () => {
    const requests: Array<{ workspace?: string }> = [];
    const server = createMuxServer({
      open: async (request) => {
        requests.push(request);
        return { stop: () => {} };
      },
    });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({
      ch: 'page', path: '/a', paths: ['/a'], actions: [], indicatorEngines: [], epoch: 1, workspace: '/ws/a',
    }));
    await flush();
    socket.receive(JSON.stringify({
      ch: 'page', path: '/b', paths: ['/b'], actions: [], indicatorEngines: [], epoch: 2, workspace: '  ',
    }));
    await flush();
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {} }));
    await flush();
    expect(requests[0]?.workspace).toBe('/ws/a');
    server.close();
  });

  test('sub 自报的 workspace 优先于 page 的兜底', async () => {
    const requests: Array<{ workspace?: string }> = [];
    const server = createMuxServer({
      open: async (request) => {
        requests.push(request);
        return { stop: () => {} };
      },
    });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({
      ch: 'page', path: '/chart', paths: ['/chart'], actions: [], indicatorEngines: [], epoch: 1, workspace: '/ws/page',
    }));
    await flush();
    socket.receive(JSON.stringify({
      ch: 'sub', id: 'bars:x', kind: 'bars', key: {}, workspace: '/ws/sub',
    }));
    await flush();
    expect(requests[0]?.workspace).toBe('/ws/sub');
    server.close();
  });

  test('page 晚到的 workspace 会按新值重建此前的订阅', async () => {
    /*
     * 首条图表订阅常赶在 page 帧之前；代理在 open 时定格，所以只更新
     * `conn.pageWorkspace` 不会让那条订阅改走代理。必须用同一个 sub id 重建。
     */
    const requests: Array<{ sessionId?: string; workspace?: string }> = [];
    const stopped: Array<string | undefined> = [];
    const server = createMuxServer({
      open: async (request) => {
        requests.push(request);
        return { stop: () => { stopped.push(request.workspace); } };
      },
    });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {} }));
    await flush();
    expect(requests[0]?.workspace).toBeUndefined();

    socket.receive(JSON.stringify({
      ch: 'page', path: '/chart', paths: ['/chart'], actions: [], indicatorEngines: [], epoch: 1, sessionId: 's1', workspace: '/ws/a',
    }));
    await flush();
    expect(requests).toHaveLength(2);
    expect(requests[1]).toMatchObject({ sessionId: 's1', workspace: '/ws/a' });
    expect(stopped).toEqual([undefined]);

    // 同一工作区再报一次：不重建。
    socket.receive(JSON.stringify({
      ch: 'page', path: '/chart', paths: ['/chart'], actions: [], indicatorEngines: [], epoch: 2, sessionId: 's1', workspace: '/ws/a',
    }));
    await flush();
    expect(requests).toHaveLength(2);
    server.close();
  });

  test('opener 的错误细节进 err.details（版本协商要用）', async () => {
    const server = createMuxServer({
      open: async () => {
        throw Object.assign(new Error('不支持 v9'), {
          code: 'schema-version-unsupported',
          details: { versions: [1, 2] },
        });
      },
    });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'dataset:x', kind: 'dataset', key: {} }));
    await flush();
    expect(socket.frames().find((frame) => frame.ch === 'err')).toMatchObject({
      ch: 'err',
      code: 'schema-version-unsupported',
      details: { versions: [1, 2] },
    });
    server.close();
  });

  test('没有 opener → err unsupported，连接保留', async () => {
    const server = createMuxServer();
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {} }));
    await flush();
    const err = socket.frames().find((frame) => frame.ch === 'err');
    expect(err).toMatchObject({ ch: 'err', code: 'unsupported' });
    expect(socket.closed).toBeUndefined();
    server.close();
  });

  test('退订会停掉句柄并减掉计数；重复退订无害', async () => {
    const stop = vi.fn();
    const server = createMuxServer({ open: async () => ({ stop }) });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {} }));
    await flush();
    expect(server.stats().subscriptions).toBe(1);
    socket.receive(JSON.stringify({ ch: 'unsub', id: 'bars:x' }));
    socket.receive(JSON.stringify({ ch: 'unsub', id: 'bars:x' }));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(server.stats().subscriptions).toBe(0);
    server.close();
  });

  test('订阅上限：超出只回 err，不断连', async () => {
    const server = createMuxServer({ open: async () => ({ stop: () => {} }), limits: { maxSubscriptions: 1 } });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:a', kind: 'bars', key: {} }));
    await flush();
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:b', kind: 'bars', key: {} }));
    await flush();
    expect(socket.frames().find((frame) => frame.ch === 'err')).toMatchObject({ code: 'too-many-subscriptions' });
    expect(socket.closed).toBeUndefined();
    server.close();
  });

  test('单帧过大只关这条订阅', async () => {
    const stop = vi.fn();
    const server = createMuxServer({
      open: async (request) => {
        request.sink.push({ close: 'x'.repeat(100) });
        return { stop };
      },
      limits: { maxFrameBytes: 10 },
    });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {} }));
    await flush();
    expect(socket.frames().find((frame) => frame.ch === 'err')).toMatchObject({ code: 'frame-too-large' });
    expect(server.stats().subscriptions).toBe(0);
    expect(stop).toHaveBeenCalled();
    expect(socket.closed).toBeUndefined();
    server.close();
  });

  test('断连时停掉全部订阅', async () => {
    const stop = vi.fn();
    const server = createMuxServer({ open: async () => ({ stop }) });
    const socket = new FakeSocket();
    const handle = server.attach(socket);
    socket.receive(JSON.stringify({ ch: 'hello', protocol: 1, revision: 't' }));
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {} }));
    await flush();
    handle.dispose();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(server.stats().sockets).toBe(0);
  });
});

describe('动作 lane（T6 并轨）', () => {
  /** 记下 lane 收到的一切，并保留下发入口。 */
  interface LaneEntry {
    readonly frames: unknown[];
    closes: number;
    detaches: number;
    send?: (text: string) => void;
    close?: () => void;
  }

  function laneRecorder(): {
    frames: unknown[];
    entries: LaneEntry[];
    factory: (socket: { send(data: string): void; close(): void; on(...args: never[]): void }) => () => void;
    socket: () => { send: (text: string) => void; close: () => void };
  } {
    const entries: LaneEntry[] = [];
    const current = (): LaneEntry => {
      const last = entries.at(-1);
      if (last === undefined) throw new Error('lane 还没挂上');
      return last;
    };
    return {
      get frames() { return current().frames; },
      entries,
      factory: (socket) => {
        const entry: LaneEntry = { frames: [], closes: 0, detaches: 0 };
        entries.push(entry);
        const lane = socket as unknown as {
          send(text: string): void;
          on(event: 'message' | 'close', listener: (data?: unknown) => void): void;
        };
        entry.send = (text) => { lane.send(text); };
        entry.close = () => { (lane as unknown as { close(): void }).close(); };
        lane.on('message', (data) => { entry.frames.push(JSON.parse(String(data))); });
        lane.on('close', () => { entry.closes += 1; });
        return () => { entry.detaches += 1; };
      },
      socket: () => {
        const entry = current();
        if (entry.send === undefined || entry.close === undefined) throw new Error('lane 还没挂上');
        return { send: entry.send, close: entry.close };
      },
    };
  }

  test('hello 之后的 page 还原成通道的 ready（带会话）', async () => {
    const rec = laneRecorder();
    const server = createMuxServer({ heartbeatIntervalMs: 0, lane: rec.factory });
    const socket = new FakeSocket();
    server.attach(socket);
    socket.receive(JSON.stringify({ ch: 'hello', protocol: 1, revision: 'test', sessionId: 's1' }));
    await flush();
    socket.receive(JSON.stringify({
      ch: 'page', path: '/chart', paths: ['/chart'], actions: [{ name: 'chart.set_symbol' }],
      indicatorEngines: [], epoch: 4,
    }));
    await flush();

    expect(rec.frames).toEqual([{
      ch: 'evt', topic: 'ready', path: '/chart', paths: ['/chart'],
      actions: [{ name: 'chart.set_symbol' }], indicatorEngines: [], epoch: 4, sessionId: 's1',
    }]);
    server.close();
  });

  test('page 自报的绑定优先于 hello 的会话（路由用页面画的那个会话）', async () => {
    const rec = laneRecorder();
    const server = createMuxServer({ heartbeatIntervalMs: 0, lane: rec.factory });
    const socket = new FakeSocket();
    server.attach(socket);
    socket.receive(JSON.stringify({ ch: 'hello', protocol: 1, revision: 'test', sessionId: 's1' }));
    await flush();
    socket.receive(JSON.stringify({
      ch: 'page', path: '/chart', paths: [], actions: [], indicatorEngines: [], epoch: 1,
      sessionId: 's2', workspace: '/ws',
    }));
    await flush();
    expect(rec.frames).toMatchObject([{ ch: 'evt', topic: 'ready', path: '/chart', sessionId: 's2', workspace: '/ws' }]);
    server.close();
  });

  test('hello 之前到的 page 先存着，握手后补投（顺序不该由客户端保证）', async () => {
    const rec = laneRecorder();
    const server = createMuxServer({ heartbeatIntervalMs: 0, lane: rec.factory });
    const socket = new FakeSocket();
    server.attach(socket);
    socket.receive(JSON.stringify({ ch: 'page', path: '/asset', paths: [], actions: [], indicatorEngines: [], epoch: 1 }));
    await flush();
    expect(rec.frames).toEqual([]);

    socket.receive(JSON.stringify({ ch: 'hello', protocol: 1, revision: 'test', sessionId: 's2' }));
    await flush();
    expect(rec.frames).toMatchObject([{ ch: 'evt', topic: 'ready', path: '/asset', sessionId: 's2' }]);
    server.close();
  });

  test('page 的 not-ready 还原成通道的 not-ready', async () => {
    const rec = laneRecorder();
    const server = createMuxServer({ heartbeatIntervalMs: 0, lane: rec.factory });
    const { socket } = await connected(server);
    socket.receive(JSON.stringify({
      ch: 'page', path: '/chart', paths: [], actions: [], indicatorEngines: [], epoch: 2, ready: false,
    }));
    await flush();
    expect(rec.frames).toEqual([{ ch: 'evt', topic: 'not-ready' }]);
    server.close();
  });

  test('res 交给通道；lane 下发的 req 走控制车道', async () => {
    const rec = laneRecorder();
    const server = createMuxServer({ heartbeatIntervalMs: 0, lane: rec.factory });
    const { socket } = await connected(server);

    socket.receive(JSON.stringify({ ch: 'res', id: 'a1', ok: true, result: { ok: true } }));
    await flush();
    expect(rec.frames).toEqual([{ ch: 'res', id: 'a1', ok: true, result: { ok: true } }]);

    rec.socket().send(JSON.stringify({ ch: 'req', id: 'a2', action: 'chart.set_symbol', args: { symbol: 'BTC' } }));
    await flush();

    const reqs = socket.frames().filter((frame) => frame.ch === 'req');
    expect(reqs).toEqual([{ ch: 'req', id: 'a2', action: 'chart.set_symbol', args: { symbol: 'BTC' } }]);
    expect(socket.frames().some((frame) => frame.ch === 'evt')).toBe(false);
    server.close();
  });

  test('连接关掉时通知 lane 并摘掉它；lane 的 close() 只摘自己', async () => {
    const rec = laneRecorder();
    const server = createMuxServer({ heartbeatIntervalMs: 0, lane: rec.factory });
    const { id } = await connected(server);

    const first = rec.entries[0]!;
    // 通道 dispose 时关 socket：只摘 lane，不关这条共享连接。
    first.close!();
    await flush();
    expect(first.detaches).toBe(1);
    expect(server.stats().sockets).toBe(1);

    // 别的连接关掉，不该惊动这条 lane。
    server.attach(new FakeSocket()).dispose();
    await flush();
    expect(first.closes).toBe(0);
    void id;
    server.close();
  });
});
