// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * mux 客户端注册表：发订阅、路由帧、重连重放。
 *
 * 重放是这一层最要紧的行为：断线后**沿用原 id** 重发，页面手里的句柄才不会失效；
 * 也正因为沿用原 id，宿主侧的旧条目已经随连接消失，不会撞号。
 * @module tests/client/mux/client
 */

import { describe, expect, test, vi } from 'vitest';
import { createMuxClient, type MuxHandlers } from '../../../src/client/mux/client.ts';
import { MUX_PROTOCOL } from '../../../src/shared/mux/limits.ts';
import type {
  MuxTransport,
  MuxTransportHandlers,
  MuxTransportState,
  MuxTransportStats,
} from '../../../src/client/mux/transport.ts';
import type { ClientFrame, HostFrame } from '../../../src/shared/mux/wire.ts';

/** 假 transport：用例自己推状态与帧。 */
class FakeTransport implements MuxTransport {
  handlers: MuxTransportHandlers = {};
  readonly sent: ClientFrame[] = [];
  state: MuxTransportState = 'idle';

  get connected(): boolean { return this.state === 'open'; }
  get id(): string { return 'fake'; }

  setHandlers(handlers: MuxTransportHandlers): void { this.handlers = handlers; }
  subscribe(): () => void { return () => {}; }
  start(): void { this.to('open'); }
  stop(): void { this.to('closed'); }
  send(frame: ClientFrame): boolean { this.sent.push(frame); return true; }
  stats(): MuxTransportStats { return { state: this.state, attempts: 0, sent: this.sent.length, received: 0, queued: 0 }; }

  to(state: MuxTransportState): void {
    this.state = state;
    this.handlers.onState?.(state);
  }

  frame(frame: HostFrame): void {
    this.handlers.onFrame?.(frame);
  }

  /** 已发出的所有 `sub`。 */
  subs(): Array<Extract<ClientFrame, { ch: 'sub' }>> {
    return this.sent.filter((frame): frame is Extract<ClientFrame, { ch: 'sub' }> => frame.ch === 'sub');
  }
}

/** 造一条 ready + 一帧的宿主帧。 */
function readyFrame(): HostFrame {
  return { ch: 'ready', protocol: MUX_PROTOCOL, epoch: 1, kinds: [], limits: {
    maxSubscriptions: 10,
    maxFrameBytes: 1024,
    controlHighWaterBytes: 1024,
    dataHighWaterBytes: 1024,
    dataFramesPerTick: 8,
    maxQueue: 10,
  } };
}

/** 造一个客户端 + 假 transport。 */
function setup(): { transport: FakeTransport; client: ReturnType<typeof createMuxClient>; handlers: MuxHandlers; frames: unknown[]; states: string[]; errors: string[] } {
  const transport = new FakeTransport();
  const client = createMuxClient({ transport, uuid: () => 'x1' });
  const frames: unknown[] = [];
  const states: string[] = [];
  const errors: string[] = [];
  const handlers: MuxHandlers = {
    onFrame: (payload, meta) => { frames.push(meta.replay === true ? { payload, replay: true } : payload); },
    onStatus: (status) => { states.push(status); },
    onError: (code) => { errors.push(code); },
  };
  return { transport, client, handlers, frames, states, errors };
}

describe('订阅与帧路由', () => {
  test('open 之后订阅：发一条 <kind>:<uuid> 的 sub，ack 转 live', () => {
    const { transport, client, handlers, states } = setup();
    transport.start();
    const sub = client.subscribe({ kind: 'bars', key: { venue: 'binance' } }, handlers);
    expect(transport.subs()).toEqual([{ ch: 'sub', id: 'bars:x1', kind: 'bars', key: { venue: 'binance' } }]);
    transport.frame({ ch: 'ack', id: sub.id, mode: 'stream' });
    expect(sub.status).toBe('live');
    expect(states).toEqual(['retrying', 'live']);
    client.dispose();
  });

  test('未连接时订阅：先登记，open 时补发', () => {
    const { transport, client, handlers } = setup();
    client.subscribe({ kind: 'ticker', key: {} }, handlers);
    expect(transport.sent).toEqual([]);
    transport.start();
    expect(transport.subs()).toHaveLength(1);
    client.dispose();
  });

  test('sub 帧带上页面当下的工作区，空值不发', () => {
    const transport = new FakeTransport();
    let workspace: string | undefined = ' /ws/a ';
    const client = createMuxClient({ transport, uuid: () => 'x1', workspace: () => workspace });
    transport.start();
    client.subscribe({ kind: 'bars', key: {} }, { onFrame: () => {} });
    expect(transport.subs()[0]).toMatchObject({ workspace: '/ws/a' });
    workspace = undefined;
    client.subscribe({ kind: 'ticker', key: {} }, { onFrame: () => {} });
    expect(transport.subs()[1]).not.toHaveProperty('workspace');
    client.dispose();
  });

  test('frame 只送到对应 id；status 只改那一条', () => {
    const a = setup();
    const b = setup();
    a.transport.start();
    b.transport.start();
    const sa = a.client.subscribe({ kind: 'bars', key: {} }, a.handlers);
    const sb = b.client.subscribe({ kind: 'bars', key: {} }, b.handlers);
    a.transport.frame({ ch: 'frame', id: sa.id, seq: 1, payload: { close: 1 } });
    expect(a.frames).toEqual([{ close: 1 }]);
    expect(b.frames).toEqual([]);
    a.transport.frame({ ch: 'status', id: sa.id, state: 'retrying' });
    expect(sa.status).toBe('retrying');
    expect(sb.status).toBe('retrying'); // 还没 ack，初始也是 retrying
    a.client.dispose();
    b.client.dispose();
  });

  test('retryable 错误不改状态，非 retryable 转 down', () => {
    const { transport, client, handlers, errors } = setup();
    transport.start();
    const sub = client.subscribe({ kind: 'bars', key: {} }, handlers);
    transport.frame({ ch: 'ack', id: sub.id, mode: 'stream' });
    transport.frame({ ch: 'err', id: sub.id, code: 'rate-limited', message: '慢点', retryable: true });
    expect(sub.status).toBe('live');
    expect(errors).toEqual(['rate-limited']);
    transport.frame({ ch: 'err', id: sub.id, code: 'bad-args', message: '坏了' });
    expect(sub.status).toBe('down');
    client.dispose();
  });

  test('stop 发 unsub 且状态转 down；重复 stop 只发一次', () => {
    const { transport, client, handlers } = setup();
    transport.start();
    const sub = client.subscribe({ kind: 'bars', key: {} }, handlers);
    sub.stop();
    sub.stop();
    expect(transport.sent.filter((frame) => frame.ch === 'unsub')).toEqual([{ ch: 'unsub', id: sub.id }]);
    expect(sub.status).toBe('down');
    client.dispose();
  });

  test('refresh 只在连接打开时发', () => {
    const { transport, client, handlers } = setup();
    const sub = client.subscribe({ kind: 'bars', key: {} }, handlers);
    sub.refresh();
    expect(transport.sent).toEqual([]);
    transport.start();
    sub.refresh();
    expect(transport.sent.filter((frame) => frame.ch === 'refresh')).toEqual([{ ch: 'refresh', id: sub.id }]);
    client.dispose();
  });
});

describe('重连重放', () => {
  test('掉线后重新 open：沿用原 id 重发全部订阅，状态回 retrying', () => {
    const { transport, client, handlers, states } = setup();
    transport.start();
    const sub = client.subscribe({ kind: 'bars', key: {} }, handlers);
    transport.frame({ ch: 'ack', id: sub.id, mode: 'stream' });
    expect(sub.status).toBe('live');

    transport.to('backoff');
    expect(sub.status).toBe('retrying');
    transport.to('open');

    const ids = transport.subs().map((frame) => frame.id);
    expect(ids).toEqual(['bars:x1', 'bars:x1']);
    expect(transport.sent.filter((frame) => frame.ch === 'unsub')).toEqual([]);
    expect(sub.status).toBe('retrying');
    expect(states).toEqual(['retrying', 'live', 'retrying']);
    client.dispose();
  });

  test('down 之后全部订阅转 down；不再发帧', () => {
    const { transport, client, handlers } = setup();
    transport.start();
    const sub = client.subscribe({ kind: 'bars', key: {} }, handlers);
    transport.to('down');
    expect(sub.status).toBe('down');
    sub.stop();
    expect(transport.sent.filter((frame) => frame.ch === 'unsub')).toEqual([]);
    client.dispose();
  });

  test('dispose 摘掉 transport 回调，之后的帧不再路由', () => {
    const { transport, client, handlers, frames } = setup();
    transport.start();
    const sub = client.subscribe({ kind: 'bars', key: {} }, handlers);
    client.dispose();
    transport.frame({ ch: 'frame', id: sub.id, seq: 1, payload: 1 });
    expect(frames).toEqual([]);
  });
});

describe('连接级帧（§12：不带 id）', () => {
  test('无 id 的 err → onConnError；有 id 的 err 仍然只给那条订阅', () => {
    const transport = new FakeTransport();
    const client = createMuxClient({ transport });
    transport.start();
    const connErrors: string[] = [];
    const subErrors: string[] = [];
    client.onConnError((code) => { connErrors.push(code); });
    const handle = client.subscribe({ kind: 'ticker', key: {} }, { onFrame: () => {}, onError: (code) => { subErrors.push(code); } });
    transport.frame({ ch: 'err', code: 'control-backpressure', message: 'x' } as never);
    transport.frame({ ch: 'err', id: handle.id, code: 'too-many-subscriptions', message: 'y' });
    expect(connErrors).toEqual(['control-backpressure']);
    expect(subErrors).toEqual(['too-many-subscriptions']);
    client.dispose();
  });

  test('hidden 时断线重连：重放的 sub 带 active:false', () => {
    const transport = new FakeTransport();
    const client = createMuxClient({ transport });
    transport.start();
    client.subscribe({ kind: 'ticker', key: {} }, { onFrame: () => {} });
    // jsdom 的 `visibilityState` 只有 getter：用一个可写的替身把 document 换掉。
    const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { visibilityState: 'hidden', addEventListener: () => {}, removeEventListener: () => {} },
    });
    try {
      transport.sent.length = 0;
      transport.to('backoff');
      transport.to('open');
      expect(transport.subs().at(-1)).toMatchObject({ ch: 'sub', active: false });
    } finally {
      if (original === undefined) delete (globalThis as { document?: unknown }).document;
      else Object.defineProperty(globalThis, 'document', original);
    }
    client.dispose();
  });
});

describe('连接状态', () => {
  test('onStatus 立即回调一次，之后跟随 transport', () => {
    const { transport, client } = setup();
    const seen: boolean[] = [];
    const off = client.onStatus((connected) => seen.push(connected));
    expect(seen).toEqual([false]);
    transport.start();
    transport.to('backoff');
    off();
    transport.to('open');
    expect(seen).toEqual([false, true, false]);
    client.dispose();
  });

  test('dispose 后 onStatus 回 false 且不再通知', () => {
    const { transport, client } = setup();
    client.dispose();
    const seen: boolean[] = [];
    client.onStatus((connected) => seen.push(connected));
    transport.start();
    expect(seen).toEqual([false]);
  });
});

describe('未使用的 ready 帧', () => {
  test('ready 不参与路由（握手由 transport 处理）', () => {
    const { transport, client, frames } = setup();
    transport.start();
    transport.frame(readyFrame());
    expect(frames).toEqual([]);
    expect(vi.isMockFunction(transport.send)).toBe(false);
    client.dispose();
  });
});
