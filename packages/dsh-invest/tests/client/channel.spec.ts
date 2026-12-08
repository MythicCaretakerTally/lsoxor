// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器侧 WS 通道:ready/req/res 的时序、断线重连、epoch 的稳定性。
 *
 * 这一层的错法都很安静:重连不重发 ready 会让宿主认为没有客户端、epoch 在重连时
 * 重新取会让一次网络抖动“接管”另一个标签页、异常冒进 socket 循环会连带丢掉同一条
 * 连接上的其它在途调用。所以每条都直接钉死。
 * @module tests/client/channel
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  createClientChannel,
  type WebSocketLike,
} from '../../src/client/channel/client.ts';
import { failure, type ActionResult } from '../../src/shared/actions.ts';
import type { IndicatorEngineInfo } from '../../src/shared/indicator/engine.ts';
import type { InvestActionInfo } from '../../src/shared/actions.ts';
import { parseHostFrame, serializeClientFrame } from '../../src/shared/frames.ts';

const ACTION: InvestActionInfo = {
  name: 'chart.get_state',
  side: 'client',
  title: '读取图表状态',
  args: { type: 'object' },
  autoOpen: 'chart',
  idempotency: 'pure',
};

const ENGINE: IndicatorEngineInfo = { language: 'pine', side: 'client', incremental: true };

/** 一条可编程的假 socket。 */
class FakeSocket implements WebSocketLike {
  /** 每次构造都记在这里 —— 重连断言靠它。 */
  static instances: FakeSocket[] = [];

  readonly sent: string[] = [];
  readonly url: string;
  closed = false;
  /** 为 true 时 `send` 抛错,模拟已经死掉的连接。 */
  broken = false;
  private readonly listeners = new Map<string, Array<(event: any) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeSocket.instances.push(this);
  }

  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: any) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  send(data: string): void {
    if (this.broken) throw new Error('socket is closed');
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.emit('close', {});
  }

  /** 模拟握手完成。 */
  open(): void {
    this.emit('open', {});
  }

  /** 模拟连接断开。 */
  drop(): void {
    this.emit('close', {});
  }

  /** 模拟连接错误。 */
  fail(): void {
    this.emit('error', {});
  }

  /** 模拟服务端下发一帧。 */
  deliver(frame: unknown): void {
    this.emit('message', { data: typeof frame === 'string' ? frame : JSON.stringify(frame) });
  }

  /** 送出任意原始载荷(测解析层对非字符串输入的反应)。 */
  deliverRaw(data: unknown): void {
    this.emit('message', { data });
  }

  /** 收到的帧(按 JSON 解析)。 */
  frames(): Array<Record<string, unknown>> {
    return this.sent.map((text) => JSON.parse(text) as Record<string, unknown>);
  }

  private emit(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
}

/** 排一次微任务队列,让 `reply()` 的 await 结算完。 */
async function ticks(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
}

/** 造一个已经打开的通道(以及它背后的 socket)。 */
function connected(options: {
  onRequest?: (id: string, action: string, args: unknown) => Promise<ActionResult>;
  onNavigate?: (path: string) => void;
  onSuperseded?: () => void;
  onDisplay?: (action: string) => void;
  onView?: (view: { kind: string; params?: Record<string, unknown>; title?: string }, sessionId?: string) => void;
  epoch?: number;
} = {}): { channel: ReturnType<typeof createClientChannel>; socket: FakeSocket } {
  const channel = createClientChannel({
    url: 'ws://localhost:3000/dsh-invest/mux',
    WebSocketImpl: FakeSocket,
    onRequest: options.onRequest ?? (async () => ({ ok: true, result: null })),
    onNavigate: options.onNavigate ?? (() => {}),
    ...(options.onSuperseded === undefined ? {} : { onSuperseded: options.onSuperseded }),
    ...(options.onDisplay === undefined ? {} : { onDisplay: options.onDisplay }),
    ...(options.onView === undefined ? {} : { onView: options.onView }),
  });
  channel.connect();
  const socket = FakeSocket.instances.at(-1)!;
  socket.open();
  return { channel, socket };
}

beforeEach(() => {
  FakeSocket.instances = [];
  // 抖动为 0,重连断言才有一个确定的毫秒数。
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('连接与 ready', () => {
  test('ready 在连接前被记住,open 后发出(含 paths/indicatorEngines/epoch)', () => {
    const channel = createClientChannel({
      url: 'ws://localhost:3000/dsh-invest/mux',
      WebSocketImpl: FakeSocket,
      onRequest: async () => ({ ok: true, result: null }),
      onNavigate: () => {},
    });
    channel.ready('chart', [ACTION], { paths: ['chart', 'backtest/1'], indicatorEngines: [ENGINE] });
    expect(FakeSocket.instances).toHaveLength(0);
    expect(channel.connected).toBe(false);

    channel.connect();
    const socket = FakeSocket.instances[0]!;
    expect(socket.url).toBe('ws://localhost:3000/dsh-invest/mux');
    expect(socket.sent).toEqual([]);

    socket.open();
    expect(channel.connected).toBe(true);
    expect(socket.frames()).toEqual([{
      ch: 'evt',
      topic: 'ready',
      path: 'chart',
      paths: ['chart', 'backtest/1'],
      actions: [ACTION],
      indicatorEngines: [ENGINE],
      epoch: channel.epoch,
    }]);
    channel.dispose();
  });

  test('ready 支持显式 epoch(页级接管测试用固定值)', () => {
    const { channel, socket } = connected();
    channel.ready('chart', [], { epoch: 42 });
    expect(socket.frames().at(-1)).toMatchObject({ topic: 'ready', epoch: 42 });
    channel.dispose();
  });

  test('重复 connect 不会开第二条 socket', () => {
    const { channel } = connected();
    channel.connect();
    expect(FakeSocket.instances).toHaveLength(1);
    channel.dispose();
  });

  test('缺省 WebSocket 实现时用全局的(浏览器路径)', () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    const channel = createClientChannel({
      url: 'ws://x/dsh-invest/mux',
      onRequest: async () => ({ ok: true, result: null }),
      onNavigate: () => {},
    });
    channel.connect();
    expect(FakeSocket.instances).toHaveLength(1);
    channel.dispose();
  });

  test('没有 WebSocket 可用时不拨号也不留定时器', () => {
    vi.stubGlobal('WebSocket', undefined);
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const channel = createClientChannel({
      url: 'ws://x',
      onRequest: async () => ({ ok: true, result: null }),
      onNavigate: () => {},
    });
    expect(() => channel.connect()).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);
    channel.dispose();
  });

  test('构造 socket 抛错时安排重连', () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    class Broken {
      constructor() {
        throw new Error('no endpoint');
      }
    }
    const channel = createClientChannel({
      url: 'ws://x',
      WebSocketImpl: Broken as unknown as new (url: string) => WebSocketLike,
      onRequest: async () => ({ ok: true, result: null }),
      onNavigate: () => {},
    });
    channel.connect();
    expect(vi.getTimerCount()).toBe(1);
    channel.dispose();
  });
});

describe('req/res', () => {
  test('收到 req 执行后回 res(成功带 revision)', async () => {
    const onRequest = vi.fn(async (): Promise<ActionResult> => ({
      ok: true,
      result: { symbol: 'BTC' },
      revision: 7,
    }));
    const { channel, socket } = connected({ onRequest });
    socket.deliver({ ch: 'req', id: 'r1', action: 'chart.get_state', args: { a: 1 } });
    await ticks();

    expect(onRequest).toHaveBeenCalledWith('r1', 'chart.get_state', { a: 1 });
    expect(socket.frames()).toEqual([{
      ch: 'res',
      id: 'r1',
      ok: true,
      result: { symbol: 'BTC' },
      revision: 7,
    }]);
    channel.dispose();
  });

  test('失败结果是返回值,原样翻译成 res', async () => {
    const { channel, socket } = connected({
      onRequest: async () => failure('action-unknown', '没有这个动作'),
    });
    socket.deliver({ ch: 'req', id: 'r2', action: 'nope', args: null });
    await ticks();
    expect(socket.frames().at(-1)).toEqual({
      ch: 'res',
      id: 'r2',
      ok: false,
      code: 'action-unknown',
      message: '没有这个动作',
    });
    channel.dispose();
  });

  test('onRequest 抛错折成 script-error,不冒进 socket 循环', async () => {
    const { channel, socket } = connected({
      onRequest: async () => { throw new Error('boom'); },
    });
    expect(() => socket.deliver({ ch: 'req', id: 'r3', action: 'a', args: {} })).not.toThrow();
    await ticks();
    expect(socket.frames().at(-1)).toMatchObject({
      ch: 'res',
      id: 'r3',
      ok: false,
      code: 'script-error',
      message: 'boom',
    });
    channel.dispose();
  });

  test('非 Error 抛出也能折成 script-error 的文本', async () => {
    const { channel, socket } = connected({
      onRequest: async () => { throw 'plain failure'; },
    });
    socket.deliver({ ch: 'req', id: 'r4', action: 'a', args: {} });
    await ticks();
    expect(String((socket.frames().at(-1) as { message: string }).message)).toContain('plain failure');
    channel.dispose();
  });

  test('dispose 之后到达的 message 不再进入消息循环', async () => {
    const onRequest = vi.fn(async (): Promise<ActionResult> => ({ ok: true, result: null }));
    const { channel, socket } = connected({ onRequest });
    channel.dispose();
    socket.deliver({ ch: 'req', id: 'late', action: 'a', args: {} });
    await ticks();
    expect(onRequest).not.toHaveBeenCalled();
  });

  test('被新连接替换的旧 socket 发来的帧被丢弃', async () => {
    vi.useFakeTimers();
    const onRequest = vi.fn(async (): Promise<ActionResult> => ({ ok: true, result: null }));
    const { channel, socket } = connected({ onRequest });
    socket.drop();
    vi.advanceTimersByTime(500);
    FakeSocket.instances[1]!.open();

    socket.deliver({ ch: 'req', id: 'stale', action: 'a', args: {} });
    await ticks();
    expect(onRequest).not.toHaveBeenCalled();
    channel.dispose();
  });

  test('断线后才结算的回包不会被发出', async () => {
    let resolve: ((value: ActionResult) => void) | undefined;
    const { channel, socket } = connected({
      onRequest: () => new Promise<ActionResult>((done) => { resolve = done; }),
    });
    socket.deliver({ ch: 'req', id: 'r5', action: 'a', args: {} });
    socket.drop();
    resolve?.({ ok: true, result: 1 });
    await ticks();
    expect(socket.frames()).toEqual([]);
    channel.dispose();
  });

  test('直接 send 只在在线时发;发送抛错不外抛', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { channel, socket } = connected();
    channel.send({ ch: 'evt', topic: 'not-ready' });
    expect(socket.frames()).toEqual([{ ch: 'evt', topic: 'not-ready' }]);

    socket.broken = true;
    expect(() => channel.send({ ch: 'evt', topic: 'not-ready' })).not.toThrow();
    channel.dispose();
  });
});

describe('宿主事件', () => {
  test('navigate / superseded / display / view 分派到各自回调', () => {
    const seen: string[] = [];
    const { channel, socket } = connected({
      onNavigate: (path) => seen.push(`navigate:${path}`),
      onSuperseded: () => seen.push('superseded'),
      onDisplay: (action) => seen.push(`display:${action}`),
      onView: (view, sessionId) => seen.push(`view:${view.kind}:${sessionId ?? ''}:${JSON.stringify(view.params ?? {})}`),
    });
    socket.deliver({ ch: 'evt', topic: 'navigate', path: 'chart' });
    socket.deliver({ ch: 'evt', topic: 'superseded' });
    socket.deliver({ ch: 'evt', topic: 'display', action: 'chart.apply_script' });
    socket.deliver({
      ch: 'evt', topic: 'view', kind: 'executor-session',
      params: { executorSessionId: 'es_1' }, title: '会话一', sessionId: 's1',
    });
    expect(seen).toEqual([
      'navigate:chart',
      'superseded',
      'display:chart.apply_script',
      'view:executor-session:s1:{"executorSessionId":"es_1"}',
    ]);
    channel.dispose();
  });

  test('可选回调缺席时不抛错', () => {
    const { channel, socket } = connected();
    expect(() => {
      socket.deliver({ ch: 'evt', topic: 'superseded' });
      socket.deliver({ ch: 'evt', topic: 'display', action: 'chart.set_symbol' });
      socket.deliver({ ch: 'evt', topic: 'view', kind: 'executor-session' });
    }).not.toThrow();
    channel.dispose();
  });

  test('畸形/未知帧被静默丢弃', () => {
    const onNavigate = vi.fn();
    const { channel, socket } = connected({ onNavigate });
    socket.deliverRaw(42);
    socket.deliver('not json');
    socket.deliver({ ch: 'nope' });
    socket.deliver({ ch: 'req' });
    socket.deliver({ ch: 'evt', topic: 'navigate', path: '' });
    expect(onNavigate).not.toHaveBeenCalled();
    expect(socket.frames()).toEqual([]);
    channel.dispose();
  });
});

describe('重连', () => {
  test('close 后 500 ms 重连,并在新连接上重发 ready', () => {
    vi.useFakeTimers();
    const { channel, socket } = connected();
    channel.ready('chart', [ACTION], { paths: ['chart'] });
    expect(socket.frames()).toHaveLength(1);

    socket.drop();
    expect(channel.connected).toBe(false);
    expect(FakeSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(499);
    expect(FakeSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.instances).toHaveLength(2);

    const reopened = FakeSocket.instances[1]!;
    reopened.open();
    expect(reopened.frames()).toEqual([{
      ch: 'evt',
      topic: 'ready',
      path: 'chart',
      paths: ['chart'],
      actions: [ACTION],
      indicatorEngines: [],
      epoch: channel.epoch,
    }]);
    // 重连不改变 epoch(否则一次网络抖动会“接管”别的标签页)。
    expect(reopened.frames()[0]?.epoch).toBe(channel.epoch);
    channel.dispose();
  });

  test('退避按 2 的幂增长', () => {
    vi.useFakeTimers();
    const { channel, socket } = connected();
    socket.drop();
    vi.advanceTimersByTime(500);
    const second = FakeSocket.instances[1]!;
    second.drop();
    // 第二次是 1 s,不是 500 ms。
    vi.advanceTimersByTime(999);
    expect(FakeSocket.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.instances).toHaveLength(3);
    channel.dispose();
  });

  test('重连成功后重置退避', () => {
    vi.useFakeTimers();
    const { channel, socket } = connected();
    socket.drop();
    vi.advanceTimersByTime(500);
    FakeSocket.instances[1]!.open();

    FakeSocket.instances[1]!.drop();
    vi.advanceTimersByTime(500);
    expect(FakeSocket.instances).toHaveLength(3);
    channel.dispose();
  });

  test('error 先关闭坏 socket,再走统一的重连路径', () => {
    vi.useFakeTimers();
    const { channel, socket } = connected();
    socket.fail();
    expect(socket.closed).toBe(true);
    vi.advanceTimersByTime(500);
    expect(FakeSocket.instances).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
    channel.dispose();
  });

  test('error 时 close 自己抛错也不阻断重连', () => {
    vi.useFakeTimers();
    const { channel, socket } = connected();
    socket.close = () => { throw new Error('already gone'); };
    expect(() => socket.fail()).not.toThrow();
    vi.advanceTimersByTime(500);
    expect(FakeSocket.instances).toHaveLength(2);
    channel.dispose();
  });

  test('抖动之后的延迟仍被 30 s 上限截住', () => {
    vi.useFakeTimers();
    (Math.random as unknown as { mockReturnValue(value: number): void }).mockReturnValue(1);
    const channel = createClientChannel({
      url: 'ws://x',
      WebSocketImpl: FakeSocket,
      onRequest: async () => ({ ok: true, result: null }),
      onNavigate: () => {},
      // 退避已经顶到上限;+20% 抖动不能把它推到 36 s。
      reconnect: { baseMs: 30_000, maxMs: 30_000, jitter: 0.2 },
    });
    channel.connect();
    FakeSocket.instances[0]!.open();
    FakeSocket.instances[0]!.drop();

    vi.advanceTimersByTime(29_999);
    expect(FakeSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.instances).toHaveLength(2);
    channel.dispose();
  });

  test('superseded 清掉记忆的 ready:重连不再自报', () => {
    vi.useFakeTimers();
    const { channel, socket } = connected();
    channel.ready('chart', [ACTION], { paths: ['chart'] });
    socket.deliver({ ch: 'evt', topic: 'superseded' });
    socket.drop();
    vi.advanceTimersByTime(500);

    const reopened = FakeSocket.instances[1]!;
    reopened.open();
    expect(reopened.frames()).toEqual([]);
    channel.dispose();
  });

  test('页面卸载后重连发 not-ready,而不是旧的 ready', () => {
    vi.useFakeTimers();
    const { channel, socket } = connected();
    channel.ready('chart', [ACTION], { paths: ['chart'] });
    socket.drop();
    channel.notReady();
    vi.advanceTimersByTime(500);
    const reopened = FakeSocket.instances[1]!;
    reopened.open();
    expect(reopened.frames()).toEqual([{ ch: 'evt', topic: 'not-ready' }]);
    channel.dispose();
  });

  test('断线期间 notReady():重连后补发 not-ready', () => {
    vi.useFakeTimers();
    const { channel, socket } = connected();
    socket.drop();
    channel.notReady();
    vi.advanceTimersByTime(500);
    FakeSocket.instances[1]!.open();
    expect(FakeSocket.instances[1]!.frames()).toEqual([{ ch: 'evt', topic: 'not-ready' }]);
    channel.dispose();
  });

  test('在线时 notReady 立刻发一帧', () => {
    const { channel, socket } = connected();
    channel.notReady();
    expect(socket.frames()).toEqual([{ ch: 'evt', topic: 'not-ready' }]);
    channel.dispose();
  });

  test('dispose 清掉待重连定时器,之后不再重连', () => {
    vi.useFakeTimers();
    const { channel, socket } = connected();
    socket.drop();
    expect(vi.getTimerCount()).toBe(1);
    channel.dispose();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  test('dispose 关闭在线 socket;重复 dispose 是 no-op', () => {
    const { channel, socket } = connected();
    channel.dispose();
    expect(socket.closed).toBe(true);
    expect(channel.connected).toBe(false);
    expect(() => channel.dispose()).not.toThrow();
    // dispose 是终态:再 connect 也不会开新连接。
    channel.connect();
    expect(FakeSocket.instances).toHaveLength(1);
  });

  test('socket.close 抛错时 dispose 仍然完成', () => {
    const { channel, socket } = connected();
    socket.close = () => { throw new Error('already gone'); };
    expect(() => channel.dispose()).not.toThrow();
    expect(channel.connected).toBe(false);
  });
});

describe('epoch', () => {
  test('稳定:同一通道的 epoch 在重连前后不变', () => {
    vi.useFakeTimers();
    const { channel, socket } = connected();
    const first = channel.epoch;
    socket.drop();
    vi.advanceTimersByTime(500);
    FakeSocket.instances[1]!.open();
    expect(channel.epoch).toBe(first);
    channel.dispose();
  });

  test('同页两个通道单调递增', () => {
    const first = createClientChannel({
      url: 'ws://x',
      WebSocketImpl: FakeSocket,
      onRequest: async () => ({ ok: true, result: null }),
      onNavigate: () => {},
    });
    const second = createClientChannel({
      url: 'ws://x',
      WebSocketImpl: FakeSocket,
      onRequest: async () => ({ ok: true, result: null }),
      onNavigate: () => {},
    });
    expect(second.epoch).toBeGreaterThan(first.epoch);
    first.dispose();
    second.dispose();
  });
});

describe('宿主帧解析', () => {
  test('req 的每个字段都收窄', () => {
    expect(parseHostFrame(JSON.stringify({ ch: 'req', id: '1', action: 'a', args: { x: 1 }, deadlineMs: 5 })))
      .toEqual({ ch: 'req', id: '1', action: 'a', args: { x: 1 }, deadlineMs: 5 });
    expect(parseHostFrame(JSON.stringify({ ch: 'req', id: '1', action: 'a', args: null })))
      .toEqual({ ch: 'req', id: '1', action: 'a', args: null });
    for (const bad of [
      'not json',
      'null',
      '[]',
      '{}',
      JSON.stringify({ ch: 'req' }),
      JSON.stringify({ ch: 'req', id: '', action: 'a', args: {} }),
      JSON.stringify({ ch: 'req', id: '1', action: '', args: {} }),
    ]) {
      expect(parseHostFrame(bad), bad).toBeUndefined();
    }
  });

  test('evt 的四种 topic', () => {
    expect(parseHostFrame(JSON.stringify({ ch: 'evt', topic: 'superseded' })))
      .toEqual({ ch: 'evt', topic: 'superseded' });
    expect(parseHostFrame(JSON.stringify({ ch: 'evt', topic: 'navigate', path: 'chart' })))
      .toEqual({ ch: 'evt', topic: 'navigate', path: 'chart' });
    expect(parseHostFrame(JSON.stringify({ ch: 'evt', topic: 'display', action: 'chart.set_symbol' })))
      .toEqual({ ch: 'evt', topic: 'display', action: 'chart.set_symbol' });
    expect(parseHostFrame(JSON.stringify({
      ch: 'evt', topic: 'view', kind: 'executor-session',
      params: { executorSessionId: 'es_1' }, title: '会话一', sessionId: 's1',
    }))).toEqual({
      ch: 'evt', topic: 'view', kind: 'executor-session',
      params: { executorSessionId: 'es_1' }, title: '会话一', sessionId: 's1',
    });
    for (const bad of [
      JSON.stringify({ ch: 'evt', topic: 'navigate' }),
      JSON.stringify({ ch: 'evt', topic: 'navigate', path: '' }),
      JSON.stringify({ ch: 'evt', topic: 'nope' }),
      JSON.stringify({ ch: 'evt', topic: 'display' }),
      JSON.stringify({ ch: 'evt', topic: 'display', action: '' }),
      JSON.stringify({ ch: 'evt', topic: 'view' }),
      JSON.stringify({ ch: 'evt', topic: 'view', kind: '' }),
      JSON.stringify({ ch: 'evt', topic: 'view', kind: 'executor-session', params: [] }),
      JSON.stringify({ ch: 'evt', topic: 'view', kind: 'executor-session', title: '' }),
    ]) {
      expect(parseHostFrame(bad), bad).toBeUndefined();
    }
  });

  test('客户端帧序列化成一行 JSON', () => {
    expect(JSON.parse(serializeClientFrame({ ch: 'evt', topic: 'not-ready' })))
      .toEqual({ ch: 'evt', topic: 'not-ready' });
    expect(JSON.parse(serializeClientFrame({ ch: 'res', id: '1', ok: true, result: 2 })))
      .toEqual({ ch: 'res', id: '1', ok: true, result: 2 });
  });
});

describe('会话字段(P0a)', () => {
  test('ready 带上 sessionId/workspace,重连后原样重发', () => {
    vi.useFakeTimers();
    const { channel, socket } = connected();
    channel.ready('chart', [ACTION], {
      paths: ['chart'],
      sessionId: 'session-a',
      workspace: '/ws/a',
    });
    expect(socket.frames().at(-1)).toMatchObject({
      sessionId: 'session-a',
      workspace: '/ws/a',
    });

    socket.drop();
    vi.advanceTimersByTime(500);
    const reopened = FakeSocket.instances[1]!;
    reopened.open();
    expect(reopened.frames().at(-1)).toMatchObject({
      sessionId: 'session-a',
      workspace: '/ws/a',
    });
    channel.dispose();
  });

  test('宿主 navigate 帧里的 sessionId 传给回调', () => {
    const onNavigate = vi.fn();
    const { channel, socket } = connected({ onNavigate });

    socket.deliver({ ch: 'evt', topic: 'navigate', path: 'chart', sessionId: 'session-a' });
    expect(onNavigate).toHaveBeenCalledWith('chart', 'session-a');

    // 旧宿主不带 sessionId:回调收到 undefined,由 shell 决定照样放行。
    socket.deliver({ ch: 'evt', topic: 'navigate', path: 'chart' });
    expect(onNavigate).toHaveBeenLastCalledWith('chart', undefined);
    channel.dispose();
  });
});
