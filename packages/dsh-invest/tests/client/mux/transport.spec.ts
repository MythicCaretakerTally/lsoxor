// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 客户端 mux 传输：hello 时机、ready 之前排队、握手超时、退避与终态。
 *
 * 这一层没有 UI，错法也都很安静：hello 发晚了、订阅帧跑到握手前面、失败后
 * 永远重试。用例全部用假 socket 与手动调度器把时间捏在手里，不真等。
 * @module tests/client/mux/transport
 */

import { describe, expect, test, vi } from 'vitest';
import {
  createMuxTransport,
  type MuxSocketFactory,
  type MuxSocketLike,
} from '../../../src/client/mux/transport.ts';
import { MUX_PROTOCOL } from '../../../src/shared/mux/limits.ts';
import { parseClientFrame, parseHostFrame } from '../../../src/shared/mux/wire.ts';

/** 假 socket：记录写出的帧，按需触发 open/message/close。 */
class FakeSocket implements MuxSocketLike {
  static instances: FakeSocket[] = [];
  readonly sent: string[] = [];
  closed = false;
  private readonly listeners = {
    open: [] as Array<() => void>,
    message: [] as Array<(event: { data: unknown }) => void>,
    close: [] as Array<() => void>,
    error: [] as Array<() => void>,
  };

  constructor(readonly url: string) {
    FakeSocket.instances.push(this);
  }

  addEventListener(
    type: 'open' | 'message' | 'close' | 'error',
    listener: ((event: { data: unknown }) => void) | (() => void),
  ): void {
    if (type === 'message') this.listeners.message.push(listener as (event: { data: unknown }) => void);
    else if (type === 'open') this.listeners.open.push(listener as () => void);
    else if (type === 'close') this.listeners.close.push(listener as () => void);
    else this.listeners.error.push(listener as () => void);
  }

  send(data: string): void {
    if (this.closed) throw new Error('closed');
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
  }

  emitOpen(): void {
    for (const listener of this.listeners.open) listener();
  }

  emitMessage(data: unknown): void {
    for (const listener of this.listeners.message) listener({ data });
  }

  emitClose(): void {
    for (const listener of this.listeners.close) listener();
  }

  emitError(): void {
    for (const listener of this.listeners.error) listener();
  }

  /** 收到的客户端帧（解析好的）。 */
  frames() {
    return this.sent.map((text) => parseClientFrame(text));
  }
}

/** 手动调度器：把「什么时候触发」交给用例。 */
function manualSchedule(): {
  schedule: (fn: () => void, ms: number) => () => void;
  runNext: () => boolean;
  runUntil: (done: () => boolean, limit?: number) => number;
  tasks: Array<{ ms: number; cancelled: boolean }>;
} {
  const tasks: Array<{ fn: () => void; ms: number; cancelled: boolean }> = [];
  return {
    tasks,
    schedule(fn, ms) {
      const task = { fn, ms, cancelled: false };
      tasks.push(task);
      return () => { task.cancelled = true; };
    },
    runNext() {
      const index = tasks.findIndex((task) => !task.cancelled);
      if (index < 0) return false;
      const [task] = tasks.splice(index, 1);
      task?.fn();
      return true;
    },
    runUntil(done, limit = 50) {
      let runs = 0;
      while (!done() && runs < limit && this.runNext()) runs += 1;
      return runs;
    },
  };
}

/** 造一条传输。 */
function makeTransport(overrides: {
  schedule?: (fn: () => void, ms: number) => () => void;
  maxAttempts?: number;
  downRetryMs?: number;
  sessionId?: () => string | undefined;
  onState?: (state: string) => void;
  onReady?: (frame: unknown) => void;
} = {}) {
  FakeSocket.instances = [];
  const transport = createMuxTransport({
    url: () => 'ws://test/dsh-invest/mux',
    revision: 'rev-1',
    WebSocketImpl: FakeSocket as unknown as MuxSocketFactory,
    ...(overrides.sessionId === undefined ? {} : { sessionId: overrides.sessionId }),
    ...(overrides.schedule === undefined ? {} : { schedule: overrides.schedule }),
    ...(overrides.maxAttempts === undefined ? {} : { maxAttempts: overrides.maxAttempts }),
    ...(overrides.downRetryMs === undefined ? {} : { downRetryMs: overrides.downRetryMs }),
    wants: ['bars'],
    handlers: {
      ...(overrides.onState === undefined ? {} : { onState: (state) => overrides.onState?.(state) }),
      ...(overrides.onReady === undefined ? {} : { onReady: (frame) => overrides.onReady?.(frame) }),
    },
  });
  return transport;
}

/** ready 帧。 */
function ready(protocol = MUX_PROTOCOL): string {
  return JSON.stringify({
    ch: 'ready',
    protocol,
    epoch: 1,
    kinds: [],
    limits: {
      maxSubscriptions: 256,
      maxFrameBytes: 1024,
      controlHighWaterBytes: 1024,
      dataHighWaterBytes: 1024,
      dataFramesPerTick: 8,
      maxQueue: 64,
    },
  });
}

describe('载体门槛', () => {
  test('载体判定在装配处：只有 connection.openWebSocket 是函数才建传输', () => {
    // 判定位置在 `client/index.ts`；这里钉住"判据是那个函数"这件事。
    const carrier = (value: { openWebSocket?: unknown } | undefined): boolean =>
      typeof value?.openWebSocket === 'function';
    expect(carrier(undefined)).toBe(false);
    expect(carrier({})).toBe(false);
    expect(carrier({ openWebSocket: () => new FakeSocket('x') })).toBe(true);
  });
});

describe('握手', () => {
  test('open 后立即发 hello，带 protocol/revision/sessionId/wants', () => {
    const transport = makeTransport({ sessionId: () => 's1' });
    transport.start();
    const socket = FakeSocket.instances[0];
    expect(socket).toBeDefined();
    expect(socket?.sent).toEqual([]);
    socket?.emitOpen();
    const hello = socket?.frames()[0];
    expect(hello).toEqual({
      ch: 'hello',
      protocol: MUX_PROTOCOL,
      revision: 'rev-1',
      sessionId: 's1',
      wants: ['bars'],
    });
    transport.stop();
  });

  test('ready 之前 send 的帧排队，ready 之后按序补发', () => {
    const transport = makeTransport();
    transport.start();
    const socket = FakeSocket.instances[0]!;
    socket.emitOpen();
    expect(transport.send({ ch: 'sub', id: 'bars:a', kind: 'bars', key: {} })).toBe(true);
    expect(transport.send({ ch: 'sub', id: 'bars:b', kind: 'bars', key: {} })).toBe(true);
    expect(socket.frames()).toHaveLength(1); // 只有 hello
    socket.emitMessage(ready());
    expect(transport.state).toBe('open');
    expect(socket.frames().slice(1)).toEqual([
      { ch: 'sub', id: 'bars:a', kind: 'bars', key: {} },
      { ch: 'sub', id: 'bars:b', kind: 'bars', key: {} },
    ]);
    transport.stop();
  });

  test('协议版本不符 → down(protocol)，不再重试', () => {
    const states: string[] = [];
    const transport = makeTransport({ onState: (state) => states.push(state) });
    transport.start();
    const socket = FakeSocket.instances[0]!;
    socket.emitOpen();
    socket.emitMessage(ready(MUX_PROTOCOL + 1));
    expect(transport.state).toBe('down');
    expect(socket.closed).toBe(true);
    transport.stop();
    expect(states).toContain('down');
  });
});

describe('握手超时与退避', () => {
  test('超时 → 关 socket → backoff → 重试出新 socket', () => {
    const scheduler = manualSchedule();
    const transport = makeTransport({ schedule: scheduler.schedule });
    transport.start();
    expect(FakeSocket.instances).toHaveLength(1);
    scheduler.runNext(); // 握手超时
    expect(FakeSocket.instances[0]?.closed).toBe(true);
    expect(transport.state).toBe('backoff');
    scheduler.runNext(); // 退避到期
    expect(FakeSocket.instances).toHaveLength(2);
    expect(transport.state).toBe('connecting');
    transport.stop();
  });

  test('连续失败到上限 → down（前台停手），但留一次后台复查', () => {
    const scheduler = manualSchedule();
    const transport = makeTransport({ schedule: scheduler.schedule, maxAttempts: 3 });
    transport.start();
    scheduler.runUntil(() => transport.state === 'down');
    expect(transport.state).toBe('down');
    const created = FakeSocket.instances.length;
    expect(created).toBe(3);
    // §19：被拦死也要有后台复查；这一拍就是它。
    expect(scheduler.runNext()).toBe(true);
    expect(FakeSocket.instances).toHaveLength(created + 1);
    transport.stop();
  });

  test('后台复查失败后自己再排一次，不会就此停摆', () => {
    const scheduler = manualSchedule();
    const transport = makeTransport({ schedule: scheduler.schedule, maxAttempts: 1 });
    transport.start();
    scheduler.runUntil(() => transport.state === 'down');
    scheduler.runNext();                       // 第一次复查
    FakeSocket.instances[FakeSocket.instances.length - 1]!.emitClose();
    scheduler.runUntil(() => transport.state === 'down');
    expect(scheduler.runNext()).toBe(true);    // 又排了一次
    transport.stop();
    expect(scheduler.runNext()).toBe(false);   // stop 之后清干净
  });

  test('已连接后掉线 → backoff → 新 socket 重新握手', () => {
    const scheduler = manualSchedule();
    const transport = makeTransport({ schedule: scheduler.schedule });
    transport.start();
    const first = FakeSocket.instances[0]!;
    first.emitOpen();
    first.emitMessage(ready());
    expect(transport.state).toBe('open');
    first.emitClose();
    expect(transport.state).toBe('backoff');
    scheduler.runNext();
    const second = FakeSocket.instances[1]!;
    second.emitOpen();
    second.emitMessage(ready());
    expect(transport.state).toBe('open');
    transport.stop();
  });

  test('二进制帧按失败处理（协议只有文本）', () => {
    const scheduler = manualSchedule();
    const transport = makeTransport({ schedule: scheduler.schedule });
    transport.start();
    const socket = FakeSocket.instances[0]!;
    socket.emitOpen();
    socket.emitMessage(new Uint8Array([1, 2]));
    expect(transport.state).toBe('backoff');
    transport.stop();
  });
});

describe('永不放弃：就绪过之后不再耗尽尝试（§19）', () => {
  test('ready 之后连续失败 6 次：仍在退避，不进 down', () => {
    const sched = manualSchedule();
    const transport = makeTransport({ schedule: sched.schedule, maxAttempts: 5 });
    transport.start();
    const first = FakeSocket.instances[0]!;
    first.emitOpen();
    first.emitMessage(ready());
    expect(transport.state).toBe('open');

    for (let index = 0; index < 6; index += 1) {
      const socket = FakeSocket.instances[FakeSocket.instances.length - 1]!;
      socket.emitClose();
      sched.runNext();
    }
    // 旧宿主/代理那条路径仍然是 down；这条是"透过一次之后又断"，必须一直重试。
    expect(transport.state).not.toBe('down');
    transport.stop();
  });

  test('从没就绪过：5 次之后进 down（能力缺失，让上层回退轮询）', () => {
    const sched = manualSchedule();
    const transport = makeTransport({ schedule: sched.schedule, maxAttempts: 2, downRetryMs: 0 });
    transport.start();
    sched.runUntil(() => transport.state === 'down');
    expect(transport.state).toBe('down');
    transport.stop();
  });
});

describe('链路存活看门狗（D-63）', () => {
  test('一个心跳没有入站帧就发 ping 探针；三次都没回应就按物理失败重连', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_000_000));
    const sched = manualSchedule();
    const transport = makeTransport({ schedule: sched.schedule, maxAttempts: 5 });
    transport.start();
    const socket = FakeSocket.instances[0]!;
    socket.emitOpen();
    socket.emitMessage(ready());
    // 一条订阅：探针只在「有数据可丢」时才发。
    transport.send({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {} });
    socket.sent.length = 0;
    const pings = (): number => socket.sent.filter((text) => text.includes('"ch":"ping"')).length;

    // 第一拍：刚 ready，空闲不足一个心跳，不探。
    sched.runNext();
    expect(pings()).toBe(0);

    // 之后每一拍（时间推进）都探一次；第三次没回应之后按失败处理（走退避 → 关 socket）。
    vi.setSystemTime(new Date(1_000_000 + 16_000));
    sched.runNext();
    expect(pings()).toBe(1);
    vi.setSystemTime(new Date(1_000_000 + 32_000));
    sched.runNext();
    expect(pings()).toBe(2);
    vi.setSystemTime(new Date(1_000_000 + 48_000));
    sched.runNext();
    expect(socket.closed).toBe(true);
    expect(transport.state).toBe('backoff');
    transport.stop();
    vi.useRealTimers();
  });

  test('宿主回 pong 就算活：安静的订阅不会被自己判死', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_000_000));
    const sched = manualSchedule();
    const transport = makeTransport({ schedule: sched.schedule, maxAttempts: 5 });
    transport.start();
    const socket = FakeSocket.instances[0]!;
    socket.emitOpen();
    socket.emitMessage(ready());
    transport.send({ ch: 'sub', id: 'catalog:x', kind: 'catalog', key: {} });

    // 六拍（90 秒）：每一拍都回一条 pong。旧实现这里第 3 拍就把连接关了。
    for (let tick = 1; tick <= 6; tick += 1) {
      vi.setSystemTime(new Date(1_000_000 + 16_000 * tick));
      sched.runNext();
      socket.emitMessage(JSON.stringify({ ch: 'pong' }));
    }
    expect(socket.closed).toBe(false);
    expect(transport.state).toBe('open');
    transport.stop();
    vi.useRealTimers();
  });

  test('任何入站帧都算活：探针之后来一帧，计数归零', async () => {
    vi.useFakeTimers();
    const sched = manualSchedule();
    const transport = makeTransport({ schedule: sched.schedule, maxAttempts: 5 });
    transport.start();
    const socket = FakeSocket.instances[0]!;
    socket.emitOpen();
    socket.emitMessage(ready());
    transport.send({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {} });

    vi.setSystemTime(new Date(1_000_000 + 16_000));
    sched.runNext();
    vi.setSystemTime(new Date(1_000_000 + 32_000));
    sched.runNext();
    socket.emitMessage(JSON.stringify({ ch: 'ack', id: 'bars:x', mode: 'stream' }));
    // 来帧之后重新计时：下一拍不探（空闲不足一个心跳）。
    const before = socket.sent.filter((text) => text.includes('"ch":"ping"')).length;
    // 刚来过帧：时间只前进一点，不探。
    vi.setSystemTime(new Date(1_000_000 + 40_000));
    sched.runNext();
    expect(socket.sent.filter((text) => text.includes('"ch":"ping"')).length).toBe(before);
    transport.stop();
    vi.useRealTimers();
  });
});

describe('终态与统计', () => {
  test('down 之后 send 返回 false 且不再写 socket', () => {
    const scheduler = manualSchedule();
    const transport = makeTransport({ schedule: scheduler.schedule, maxAttempts: 1 });
    transport.start();
    scheduler.runUntil(() => transport.state === 'down');
    const socket = FakeSocket.instances[0]!;
    const before = socket.sent.length;
    expect(transport.send({ ch: 'unsub', id: 'bars:a' })).toBe(false);
    expect(socket.sent).toHaveLength(before);
    expect(transport.stats().state).toBe('down');
  });

  test('stop 之后不再重连', () => {
    const scheduler = manualSchedule();
    const transport = makeTransport({ schedule: scheduler.schedule });
    transport.start();
    transport.stop();
    expect(transport.state).toBe('closed');
    expect(scheduler.runNext()).toBe(false);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  test('坏帧不减连接：仍可继续收后续帧', () => {
    FakeSocket.instances = [];
    const frames: unknown[] = [];
    const transport = createMuxTransport({
      url: () => 'ws://test/dsh-invest/mux',
      revision: 'r',
      WebSocketImpl: FakeSocket as unknown as MuxSocketFactory,
      handlers: { onFrame: (frame) => frames.push(parseHostFrame(JSON.stringify(frame))) },
    });
    transport.start();
    const socket = FakeSocket.instances[0]!;
    socket.emitOpen();
    socket.emitMessage(ready());
    socket.emitMessage('{');
    socket.emitMessage(JSON.stringify({ ch: 'status', state: 'live' }));
    expect(transport.state).toBe('open');
    expect(frames).toHaveLength(1);
    transport.stop();
  });
});
