/**
 * 动作通道的 mux lane：两套信封的转交、重连语义、不留重复投递。
 * @module tests/client/mux/lane
 */

import { describe, expect, test } from 'vitest';
import { createMuxChannelLane, installMuxChannelLane, muxChannelLane } from '../../../src/client/mux/lane.ts';
import type {
  MuxTransport,
  MuxTransportHandlers,
  MuxTransportListener,
  MuxTransportState,
  MuxTransportStats,
} from '../../../src/client/mux/transport.ts';
import type { ClientFrame, HostFrame } from '../../../src/shared/mux/wire.ts';
import type { WebSocketLike } from '../../../src/client/channel/client.ts';

/** 假传输：测试自己推帧与状态。 */
class FakeTransport implements MuxTransport {
  state: MuxTransportState = 'idle';
  readonly sent: ClientFrame[] = [];
  private handlers: MuxTransportHandlers = {};
  private readonly taps = new Set<MuxTransportListener>();

  get connected(): boolean { return this.state === 'open'; }
  setHandlers(handlers: MuxTransportHandlers): void { this.handlers = handlers; }
  subscribe(listener: MuxTransportListener): () => void {
    this.taps.add(listener);
    return () => { this.taps.delete(listener); };
  }
  start(): void { this.to('open'); }
  stop(): void { this.to('closed'); }
  send(frame: ClientFrame): boolean { this.sent.push(frame); return this.state === 'open'; }
  stats(): MuxTransportStats { return { state: this.state, attempts: 0, sent: this.sent.length, received: 0, queued: 0 }; }

  to(state: MuxTransportState): void {
    this.state = state;
    this.handlers.onState?.(state);
    for (const tap of [...this.taps]) tap.onState?.(state);
  }

  frame(frame: HostFrame): void {
    this.handlers.onFrame?.(frame);
    for (const tap of [...this.taps]) tap.onFrame?.(frame);
  }

  tapCount(): number { return this.taps.size; }
}

/** 记下 socket 上派发了什么。 */
function record(socket: WebSocketLike): string[] {
  const events: string[] = [];
  socket.addEventListener('open', () => events.push('open'));
  socket.addEventListener('close', () => events.push('close'));
  socket.addEventListener('message', (event) => events.push(`message:${String((event as { data: string }).data)}`));
  return events;
}

const READY = {
  ch: 'evt',
  topic: 'ready',
  path: '/chart',
  paths: ['/chart'],
  actions: [{ name: 'chart.set_symbol' }],
  indicatorEngines: [],
  epoch: 7,
} as const;

describe('出站：通道帧 → mux 帧', () => {
  test('ready 变 page；not-ready 沿用最后一次账本并翻 ready 位', () => {
    const transport = new FakeTransport();
    transport.to('open');
    const Lane = createMuxChannelLane(transport);
    const socket = new Lane('ws://x');

    socket.send(JSON.stringify(READY));
    socket.send(JSON.stringify({ ch: 'evt', topic: 'not-ready' }));

    expect(transport.sent).toEqual([
      { ch: 'page', path: '/chart', paths: ['/chart'], actions: [{ name: 'chart.set_symbol' }], indicatorEngines: [], epoch: 7 },
      { ch: 'page', path: '/chart', paths: ['/chart'], actions: [{ name: 'chart.set_symbol' }], indicatorEngines: [], epoch: 7, ready: false },
    ]);
  });

  test('页面绑定的会话与工作区逐字带过去（路由用它们，不用 hello 的会话）', () => {
    const transport = new FakeTransport();
    const Lane = createMuxChannelLane(transport);
    new Lane('ws://x').send(JSON.stringify({ ...READY, sessionId: 's9', workspace: '/ws' }));
    expect(transport.sent).toMatchObject([{ ch: 'page', sessionId: 's9', workspace: '/ws' }]);
  });

  test('没自报过就 not-ready：没有账本可翻，直接丢弃', () => {
    const transport = new FakeTransport();
    const Lane = createMuxChannelLane(transport);
    new Lane('ws://x').send(JSON.stringify({ ch: 'evt', topic: 'not-ready' }));
    expect(transport.sent).toEqual([]);
  });

  test('res 逐字转交（revision 不进新信封）', () => {
    const transport = new FakeTransport();
    const Lane = createMuxChannelLane(transport);
    const socket = new Lane('ws://x');
    socket.send(JSON.stringify({ ch: 'res', id: 'a1', ok: true, result: { ok: true }, revision: 3 }));
    socket.send(JSON.stringify({ ch: 'res', id: 'a2', ok: false, code: 'bad-args', message: 'nope' }));

    expect(transport.sent).toEqual([
      { ch: 'res', id: 'a1', ok: true, result: { ok: true } },
      { ch: 'res', id: 'a2', ok: false, code: 'bad-args', message: 'nope' },
    ]);
  });
});

describe('入站：mux 帧 → 通道帧', () => {
  test('req 与 evt 转成通道认得的形状；数据帧被忽略', () => {
    const transport = new FakeTransport();
    const Lane = createMuxChannelLane(transport);
    const socket = new Lane('ws://x');
    const events = record(socket);

    transport.frame({ ch: 'req', id: 'a1', action: 'chart.set_symbol', args: { symbol: 'BTC' } });
    transport.frame({ ch: 'evt', topic: 'superseded' });
    transport.frame({ ch: 'frame', id: 'bars:1', seq: 1, payload: {} });

    expect(events).toEqual([
      'message:{"ch":"req","id":"a1","action":"chart.set_symbol","args":{"symbol":"BTC"}}',
      'message:{"ch":"evt","topic":"superseded"}',
    ]);
  });
});

describe('连接语义', () => {
  test('传输层 open 才假报 open；backoff 假报 close 并停投', () => {
    const transport = new FakeTransport();
    const Lane = createMuxChannelLane(transport);
    const socket = new Lane('ws://x');
    const events = record(socket);

    expect(events).toEqual([]);
    transport.to('open');
    expect(events).toEqual(['open']);

    transport.to('backoff');
    expect(events).toEqual(['open', 'close']);
    expect(transport.tapCount()).toBe(0);

    // 断流之后这条视图不再收任何帧（通道会建一个新的视图）。
    transport.frame({ ch: 'req', id: 'a2', action: 'x', args: {} });
    expect(events).toEqual(['open', 'close']);
  });

  test('通道重连换新视图：旧视图不再投递，新视图接手', () => {
    const transport = new FakeTransport();
    const Lane = createMuxChannelLane(transport);
    const first = new Lane('ws://x');
    const firstEvents = record(first);
    const second = new Lane('ws://x');
    const secondEvents = record(second);

    transport.frame({ ch: 'req', id: 'a1', action: 'x', args: {} });
    expect(firstEvents).toEqual([]);
    expect(secondEvents).toHaveLength(1);
  });

  test('通道调 close() 只摘自己，不停传输层', () => {
    const transport = new FakeTransport();
    transport.to('open');
    const socket = new (createMuxChannelLane(transport))('ws://x');
    socket.close();
    expect(transport.state).toBe('open');
    expect(transport.tapCount()).toBe(0);
  });

  test('传输层已就绪时补报 open：通道重连通常晚于传输层重连', async () => {
    const transport = new FakeTransport();
    transport.to('open');
    const socket = new (createMuxChannelLane(transport))('ws://x');
    const events = record(socket);
    // 补报走微任务（通道是先 new 再注册监听）。
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(['open']);
  });

  test('传输层还没就绪就不补报：open 仍只由状态变化触发', async () => {
    const transport = new FakeTransport();
    const socket = new (createMuxChannelLane(transport))('ws://x');
    const events = record(socket);
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual([]);
    transport.to('open');
    expect(events).toEqual(['open']);
  });
});

describe('装配', () => {
  test('装上的 lane 能被 shell 取到，卸下后失踪', () => {
    const transport = new FakeTransport();
    const lane = createMuxChannelLane(transport);
    const remove = installMuxChannelLane(lane);
    expect(muxChannelLane()).toBe(lane);
    remove();
    expect(muxChannelLane()).toBeUndefined();
  });
});
