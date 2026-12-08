/**
 * WS 通道:请求/回复的 id 关联、ready/epoch 接管、导航、超时与清理。
 *
 * 这一层的错法都很安静:错配的 id 会让两个调用互相污染、迟到的回包会被当成新的
 * 回复、低 epoch 的页面会把高 epoch 的挤掉。所以每条都直接钉死。
 * @module tests/host/channel/server
 */

import { afterEach, describe, expect, test, vi, type Mock } from 'vitest';
import {
  createChannel,
  createUpgradeHandler,
  type ChannelSocket,
  type UpgradeServerLike,
} from '../../../src/host/channel/server.ts';
import {
  parseClientFrame,
  parseHostFrame,
  serializeHostFrame,
  type ClientFrame,
  type HostFrame,
} from '../../../src/host/channel/frames.ts';
import { apply, isLoopback } from '../../../src/index.ts';
import type { InvestActionInfo } from '../../../src/shared/actions.ts';
import type { IndicatorEngineInfo } from '../../../src/shared/indicator/engine.ts';

/** 一条 ready 帧的默认值;用例只覆写关心的字段。 */
const ACTION: InvestActionInfo = {
  name: 'chart.get_state',
  side: 'client',
  title: '读取图表状态',
  args: { type: 'object' },
  autoOpen: 'chart',
  idempotency: 'pure',
};

const ENGINE: IndicatorEngineInfo = { language: 'pine', side: 'client', incremental: true };

/** 旧页面半在通道里的会话键:ready 不带 sessionId 时用它。 */
const LEGACY_PAGE = '';

/**
 * 通道眼里的 socket。
 *
 * 刻意不 import `ws`:通道的实现不依赖 ws,这条替身也证明接口真的够薄。
 */
class FakeSocket implements ChannelSocket {
  readonly sent: string[] = [];
  closed = false;
  /** 为 true 时 `send` 抛错,模拟已经死掉的连接。 */
  broken = false;
  private messageListeners: Array<(data: unknown) => void> = [];
  private closeListeners: Array<() => void> = [];
  private errorListeners: Array<(error: unknown) => void> = [];

  send(data: string): void {
    if (this.broken) throw new Error('socket is closed');
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.emitClose();
  }

  on(event: 'message', listener: (data: unknown) => void): void;
  on(event: 'close', listener: () => void): void;
  on(event: 'error', listener: (error: unknown) => void): void;
  on(event: string, listener: ((data: unknown) => void) | (() => void)): void {
    if (event === 'message') this.messageListeners.push(listener as (data: unknown) => void);
    else if (event === 'error') this.errorListeners.push(listener as (error: unknown) => void);
    else this.closeListeners.push(listener as () => void);
  }

  /** 模拟服务端收到一帧(对象会被序列化;字符串/二进制原样送出)。 */
  receive(frame: string | ClientFrame | Uint8Array | ArrayBuffer): void {
    const data: string | Uint8Array | ArrayBuffer = typeof frame === 'string' || frame instanceof Uint8Array
      || frame instanceof ArrayBuffer
      ? frame
      : JSON.stringify(frame);
    for (const listener of this.messageListeners) listener(data);
  }

  /** 送出任意原始载荷,测试解析层对非字符串输入的反应。 */
  receiveRaw(data: unknown): void {
    for (const listener of this.messageListeners) listener(data);
  }

  /** 模拟连接断开。 */
  emitClose(): void {
    for (const listener of this.closeListeners) listener();
  }

  /** 模拟 ws 的 error 事件(Node 对无监听者的 error 会直接抛)。 */
  emitError(error: unknown): void {
    for (const listener of this.errorListeners) listener(error);
  }

  /** 收到的帧(按 JSON 解析)。 */
  frames(): HostFrame[] {
    return this.sent.map((text) => JSON.parse(text) as HostFrame);
  }
}

/** 造一条 ready 帧。 */
function ready(overrides: Partial<Extract<ClientFrame, { topic: 'ready' }>> = {}): ClientFrame {
  return {
    ch: 'evt',
    topic: 'ready',
    path: 'chart',
    paths: ['chart'],
    actions: [ACTION],
    indicatorEngines: [ENGINE],
    epoch: 1,
    ...overrides,
  };
}

/** 把 promise 的最终值挂出来,配合假定时器推进后断言。 */
function track<T>(promise: Promise<T>): { settled: () => T | undefined } {
  let value: T | undefined;
  void promise.then((next) => {
    value = next;
  });
  return { settled: () => value };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('没有客户端', () => {
  test('request 立即回 client-unavailable,不排队', async () => {
    const channel = createChannel();
    expect(await channel.request('chart.get_state', {})).toMatchObject({
      ok: false,
      code: 'client-unavailable',
      retryable: false,
    });
    expect(channel.connected()).toBe(false);
    expect(channel.clients()).toBe(0);
    channel.dispose();
  });

  test('shellRequest 同样立即回 client-unavailable', async () => {
    const channel = createChannel();
    expect(await channel.shellRequest('ui.ensure', {})).toMatchObject({
      ok: false,
      code: 'client-unavailable',
    });
    channel.dispose();
  });
});

describe('shellRequest(页面壳的请求)', () => {
  /*
   * 这条路径的全部意义:页面**还没 ready** 时也能把请求送进浏览器 ——
   * 「把面板摆出来」正是 ready 之前要发生的事。所以这里刻意不先发 ready。
   */
  test('socket 连着但没有 ready:请求照样送达页面壳并拿回结果', async () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);

    const pending = channel.shellRequest('ui.ensure', { path: 'strategy' }, 5000);
    const [req] = socket.frames() as Array<Extract<HostFrame, { ch: 'req' }>>;
    expect(req).toMatchObject({ ch: 'req', action: 'ui.ensure', args: { path: 'strategy' } });

    socket.receive({
      ch: 'res',
      id: req!.id,
      ok: true,
      result: { path: 'strategy', readyExpected: false },
    });
    expect(await pending).toEqual({
      ok: true,
      result: { path: 'strategy', readyExpected: false },
    });
    channel.dispose();
  });

  test('活动页面 ready 后,壳级请求仍然落在它上面', async () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready());

    const pending = channel.shellRequest('ui.ensure', {}, 5000);
    const [req] = socket.frames() as Array<Extract<HostFrame, { ch: 'req' }>>;
    socket.receive({ ch: 'res', id: req!.id, ok: true, result: { path: 'chart' } });
    expect(await pending).toEqual({ ok: true, result: { path: 'chart' } });
    channel.dispose();
  });

  test('不跨会话借用:只连着别的会话的页面时回 client-unavailable', async () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready({ sessionId: 'session-a' }));

    expect(await channel.shellRequest('ui.ensure', {}, 50, 'session-b')).toMatchObject({
      ok: false,
      code: 'client-unavailable',
    });
    channel.dispose();
  });

  test('pageSessions:如实报出每条连接自报的会话(legacy 空串照原样报)', () => {
    const channel = createChannel();
    const bound = new FakeSocket();
    const legacy = new FakeSocket();
    channel.attach(bound);
    channel.attach(legacy);
    bound.receive(ready({ sessionId: 'session-a' }));
    // 旧页面半的 ready 不带会话,内部钉在 legacy 键上;它不是一个候选会话。
    legacy.receive(ready());

    expect(channel.pageSessions()).toEqual(['session-a', LEGACY_PAGE]);
    // 连接数与「属于某个会话」是两件事,不能靠 pageSessions 的长度代替。
    expect(channel.clients()).toBe(2);
    expect(channel.connected('session-b')).toBe(false); // 旧页面不会被真实会话选中
    channel.dispose();
  });

  /*
   * 视图操作(展开侧栏、开 tab)不属于会话,所以它要一条「不限会话」的落点。
   * 落点选最近活跃的那页:人在用的窗口会有帧,闲置窗口没有 —— 按连接顺序取第一
   * 条在多窗口下基本靠运气。
   */
  test('shellRequestAny:落到最近活跃的那一页,不看会话', async () => {
    const channel = createChannel();
    const older = new FakeSocket();
    const newer = new FakeSocket();
    channel.attach(older);
    channel.attach(newer);
    older.receive(ready({ sessionId: 'session-a' }));
    // 后 attach、后 ready 的那条就是最近活跃的;时间戳相同也取后到的那条。
    newer.receive(ready({ sessionId: 'session-b' }));

    const pending = channel.shellRequestAny('ui.ensure', {}, 5000);
    const [req] = newer.frames() as Array<Extract<HostFrame, { ch: 'req' }>>;
    expect(req).toBeDefined();
    expect(older.frames().filter((frame) => frame.ch === 'req')).toEqual([]);
    newer.receive({ ch: 'res', id: req!.id, ok: true, result: { path: 'chart' } });
    expect(await pending).toEqual({ ok: true, result: { path: 'chart' } });
    channel.dispose();
  });

  test('shellRequestAny:一条连接都没有时回 client-unavailable', async () => {
    const channel = createChannel();
    expect(await channel.shellRequestAny('ui.ensure', {}, 50)).toMatchObject({
      ok: false,
      code: 'client-unavailable',
    });
    channel.dispose();
  });
});

describe('ready 与活动客户端', () => {
  test('记录 path/paths/actions/indicatorEngines', () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready({ path: 'chart', paths: ['chart', 'backtest/1'] }));

    expect(channel.connected()).toBe(true);
    expect(channel.clients()).toBe(1);
    expect(channel.readyPath()).toBe('chart');
    expect(channel.paths()).toEqual(['chart', 'backtest/1']);
    expect(channel.actions()).toEqual([ACTION]);
    expect(channel.indicatorEngines()).toEqual([ENGINE]);
    channel.dispose();
  });

  test('没有 ready 时 paths/actions/indicatorEngines 都为空', () => {
    const channel = createChannel();
    expect(channel.paths()).toEqual([]);
    expect(channel.actions()).toEqual([]);
    expect(channel.indicatorEngines()).toEqual([]);
    expect(channel.readyPath()).toBeUndefined();
  });
});

describe('request 与 id 关联', () => {
  test('发出 req 帧,收到匹配的 res 后 resolve', async () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready());

    const pending = channel.request('chart.get_state', { a: 1 }, 5000);
    const [req] = socket.frames();
    expect(req).toMatchObject({
      ch: 'req',
      action: 'chart.get_state',
      args: { a: 1 },
      deadlineMs: 5000,
    });
    expect(req?.ch === 'req' && typeof req.id).toBe('string');

    socket.receive({ ch: 'res', id: (req as Extract<HostFrame, { ch: 'req' }>).id, ok: true, result: { bars: 3 } });
    expect(await pending).toEqual({ ok: true, result: { bars: 3 } });
    channel.dispose();
  });

  test('回复可以带 revision', async () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready());

    const pending = channel.request('chart.get_state', {});
    const [req] = socket.frames() as Array<Extract<HostFrame, { ch: 'req' }>>;
    socket.receive({ ch: 'res', id: req!.id, ok: true, result: null, revision: 7 });
    expect(await pending).toEqual({ ok: true, result: null, revision: 7 });
    channel.dispose();
  });

  test('失败回复翻译成 failure,retryable 由码推导', async () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready());

    const pending = channel.request('chart.get_state', {});
    const [req] = socket.frames() as Array<Extract<HostFrame, { ch: 'req' }>>;
    socket.receive({ ch: 'res', id: req!.id, ok: false, code: 'ui-not-ready', message: '还没挂载' });
    expect(await pending).toMatchObject({
      ok: false,
      code: 'ui-not-ready',
      message: '还没挂载',
      retryable: true,
    });
    channel.dispose();
  });

  test('超时回 timeout;迟到的回包被计数并丢弃', async () => {
    vi.useFakeTimers();
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready());

    const pending = channel.request('chart.get_state', {}, 1000);
    const [req] = socket.frames() as Array<Extract<HostFrame, { ch: 'req' }>>;
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toMatchObject({ ok: false, code: 'timeout', retryable: false });

    socket.receive({ ch: 'res', id: req!.id, ok: true, result: 1 });
    expect(channel.lateReplies()).toBe(1);
    channel.dispose();
  });

  test('未知 id 的回复只计数,不认领', () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive({ ch: 'res', id: 'nope', ok: true, result: 1 });
    expect(channel.lateReplies()).toBe(1);
    channel.dispose();
  });

  test('默认超时是 20s', async () => {
    vi.useFakeTimers();
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready());

    const pending = channel.request('chart.get_state', {});
    const [req] = socket.frames() as Array<Extract<HostFrame, { ch: 'req' }>>;
    expect(req?.deadlineMs).toBe(20000);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(channel.lateReplies()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toMatchObject({ ok: false, code: 'timeout' });
    channel.dispose();
  });

  test('有 socket 但没有 ready 时立即回 ui-not-ready,不排队', async () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);

    expect(await channel.request('chart.get_state', {})).toMatchObject({
      ok: false,
      code: 'ui-not-ready',
      retryable: true,
    });
    expect(socket.sent).toEqual([]);
    channel.dispose();
  });

  test('发送失败时按 timeout 收尾(状态未知),并 warn', async () => {
    const warn = vi.fn();
    const channel = createChannel({ warn });
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready());
    socket.broken = true;

    expect(await channel.request('chart.get_state', {})).toMatchObject({ ok: false, code: 'timeout' });
    expect(warn).toHaveBeenCalled();
    channel.dispose();
  });
});

describe('epoch 接管', () => {
  test('更高 epoch 接管,旧 socket 收到 superseded', () => {
    const channel = createChannel();
    const first = new FakeSocket();
    const second = new FakeSocket();
    channel.attach(first);
    channel.attach(second);

    first.receive(ready({ path: 'chart', epoch: 1 }));
    second.receive(ready({ path: 'backtest/1', paths: ['chart', 'backtest/1'], epoch: 2 }));

    expect(channel.readyPath()).toBe('backtest/1');
    expect(channel.paths()).toEqual(['chart', 'backtest/1']);
    expect(first.frames()).toEqual([{ ch: 'evt', topic: 'superseded' }]);
    expect(second.frames()).toEqual([]);
    channel.dispose();
  });

  test('更低 epoch 不能接管,自己收到 superseded', () => {
    const channel = createChannel();
    const active = new FakeSocket();
    const stale = new FakeSocket();
    channel.attach(active);
    channel.attach(stale);

    active.receive(ready({ path: 'chart', epoch: 5 }));
    stale.receive(ready({ path: 'backtest/1', paths: ['chart', 'backtest/1'], epoch: 4 }));

    expect(channel.readyPath()).toBe('chart');
    expect(stale.frames()).toEqual([{ ch: 'evt', topic: 'superseded' }]);
    expect(active.frames()).toEqual([]);
    // 请求仍然只落在活动 socket 上。
    void channel.request('chart.get_state', {});
    expect(stale.sent.filter((text) => text.includes('"req"'))).toEqual([]);
    channel.dispose();
  });

  test('同一 socket 的新 ready 用更高 epoch 原地更新,不发 superseded', () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready({ path: 'chart', epoch: 1 }));
    socket.receive(ready({ path: 'backtest/1', paths: ['chart', 'backtest/1'], epoch: 2 }));

    expect(channel.readyPath()).toBe('backtest/1');
    expect(socket.frames()).toEqual([]);
    channel.dispose();
  });

  test('同一 socket 的更低 epoch 也被拒绝(高水位不可回退)', () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready({ path: 'chart', epoch: 5 }));
    socket.receive(ready({ path: 'backtest/1', epoch: 4 }));

    expect(channel.readyPath()).toBe('chart');
    // 回退的 ready 不能接受,也不改变任何活动状态;连它自己也要知道「你被淘汰了」。
    expect(channel.paths()).toEqual(['chart']);
    expect(channel.actions()).toEqual([ACTION]);
    expect(socket.frames()).toEqual([{ ch: 'evt', topic: 'superseded' }]);
    channel.dispose();
  });

  test('同 epoch 的新 socket 接管(owner 的旧 socket 还没被服务端 reap)', () => {
    /*
     * 这是睡醒/换网的真实形态:客户端先发现自己的 socket 死了并重连,服务端却还
     * 挂着那条旧 socket(没有 FIN、也没有心跳)。若同 epoch 重连被拒,活着的页面
     * 会永久只读。所以同 epoch 必须按接管处理:新连接成为 owner,旧 socket 收到
     * superseded。
     */
    const channel = createChannel();
    const staleOwner = new FakeSocket();
    const reconnected = new FakeSocket();
    channel.attach(staleOwner);
    channel.attach(reconnected);
    staleOwner.receive(ready({ path: 'chart', epoch: 7 }));
    reconnected.receive(ready({ path: 'chart', epoch: 7 }));

    expect(channel.readyPath()).toBe('chart');
    expect(staleOwner.frames()).toEqual([{ ch: 'evt', topic: 'superseded' }]);
    expect(reconnected.frames()).toEqual([]);
    // 请求落在重连后的新连接上。
    void channel.request('chart.get_state', {});
    expect(reconnected.sent.filter((text) => text.includes('"req"'))).toHaveLength(1);
    expect(staleOwner.sent.filter((text) => text.includes('"req"'))).toHaveLength(0);
    channel.dispose();
  });

  test('owner 卸载后,同 epoch 的 ready 被接受(刷新/重连)', () => {
    const channel = createChannel();
    const owner = new FakeSocket();
    const refreshed = new FakeSocket();
    channel.attach(owner);
    channel.attach(refreshed);
    owner.receive(ready({ path: 'chart', epoch: 7 }));
    refreshed.receive(ready({ path: 'chart', epoch: 7 }));
    owner.receive({ ch: 'evt', topic: 'not-ready' });

    refreshed.receive(ready({ path: 'chart', epoch: 7 }));
    expect(channel.readyPath()).toBe('chart');
    // 同 epoch 从一开始就接管,所以 refreshed 不会收到 superseded;
    // 它再 ready 一次仍是原地更新。
    expect(refreshed.frames()).toEqual([]);
    channel.dispose();
  });

  test('owner 断开后,同 epoch 的 ready 被接受(重连场景)', () => {
    const channel = createChannel();
    const owner = new FakeSocket();
    const reconnected = new FakeSocket();
    channel.attach(owner);
    channel.attach(reconnected);
    owner.receive(ready({ path: 'chart', epoch: 7 }));
    reconnected.receive(ready({ path: 'chart', epoch: 7 }));
    owner.emitClose();

    reconnected.receive(ready({ path: 'chart', epoch: 7 }));
    expect(channel.readyPath()).toBe('chart');
    channel.dispose();
  });

  test('关闭活动 socket 后活动状态清空,后续 request 回 ui-not-ready', async () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready());

    socket.emitClose();
    expect(channel.connected()).toBe(false);
    expect(channel.clients()).toBe(0);
    expect(channel.readyPath()).toBeUndefined();
    expect(await channel.request('chart.get_state', {})).toMatchObject({ ok: false, code: 'client-unavailable' });
    channel.dispose();
  });

  test('关闭活动 socket 时挂起的请求按 timeout 收尾,状态未知', async () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready());

    const pending = channel.request('chart.get_state', {});
    const [req] = socket.frames() as Array<Extract<HostFrame, { ch: 'req' }>>;
    socket.emitClose();

    const result = await pending;
    expect(result).toMatchObject({ ok: false, code: 'timeout' });
    if (result.ok) throw new Error('预期失败');
    expect(result.message).toContain('状态未知');
    // 关闭后的迟到回包同样不被认领。
    socket.receive({ ch: 'res', id: req!.id, ok: true, result: 1 });
    expect(channel.lateReplies()).toBe(1);
    channel.dispose();
  });
});

describe('isCurrentEpoch', () => {
  test('没有活动页面时任何 epoch 都算当前(不拒绝写)', () => {
    const channel = createChannel();
    expect(channel.isCurrentEpoch(1)).toBe(true);
    channel.dispose();
    expect(channel.isCurrentEpoch(1)).toBe(true);
  });

  test('活动 epoch 或更高算当前,落后不算', () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready({ epoch: 5 }));

    expect(channel.isCurrentEpoch(4)).toBe(false);
    expect(channel.isCurrentEpoch(5)).toBe(true);
    expect(channel.isCurrentEpoch(6)).toBe(true);
    channel.dispose();
  });

  test('not-ready 之后高水位仍在:旧 epoch 继续被拒', () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready({ epoch: 5 }));
    socket.receive({ ch: 'evt', topic: 'not-ready' });
    expect(channel.isCurrentEpoch(1)).toBe(false);
    expect(channel.isCurrentEpoch(5)).toBe(true);
    expect(channel.isCurrentEpoch(6)).toBe(true);
    channel.dispose();
  });

  test('活动连接断开后高水位仍生效:旧页面不能借 ready 复活', () => {
    const channel = createChannel();
    const old = new FakeSocket();
    const newer = new FakeSocket();
    channel.attach(old);
    channel.attach(newer);
    old.receive(ready({ epoch: 1 }));
    newer.receive(ready({ epoch: 2 }));
    newer.emitClose();

    expect(channel.readyPath()).toBeUndefined();
    expect(channel.isCurrentEpoch(1)).toBe(false);
    expect(channel.isCurrentEpoch(2)).toBe(true);

    // 旧页面再 ready(哪怕 epoch 没变)也不能重新接管。
    old.receive(ready({ epoch: 1 }));
    expect(channel.readyPath()).toBeUndefined();
    expect(old.frames().filter((frame) => frame.ch === 'evt' && frame.topic === 'superseded')).toHaveLength(2);
    channel.dispose();
  });

  test('not-ready 后旧 epoch 的 ready 被拒,高 epoch 仍可 ready', () => {
    const channel = createChannel();
    const old = new FakeSocket();
    const newer = new FakeSocket();
    channel.attach(old);
    channel.attach(newer);
    old.receive(ready({ epoch: 1 }));
    newer.receive(ready({ epoch: 2 }));
    newer.receive({ ch: 'evt', topic: 'not-ready' });

    expect(channel.isCurrentEpoch(1)).toBe(false);
    old.receive(ready({ epoch: 1 }));
    expect(channel.readyPath()).toBeUndefined();
    newer.receive(ready({ epoch: 2 }));
    expect(channel.readyPath()).toBe('chart');
    expect(old.frames().filter((frame) => frame.ch === 'evt' && frame.topic === 'superseded')).toHaveLength(2);
    channel.dispose();
  });
});

describe('not-ready(页面卸载但连接还在)', () => {
  test('清掉 ready 与活动状态,但保留 socket', async () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready());

    socket.receive({ ch: 'evt', topic: 'not-ready' });

    expect(channel.clients()).toBe(1);
    expect(channel.connected()).toBe(true);
    expect(channel.readyPath()).toBeUndefined();
    expect(channel.paths()).toEqual([]);
    expect(channel.actions()).toEqual([]);
    expect(channel.indicatorEngines()).toEqual([]);
    // 有 socket 但页面没就绪:这是 ui-not-ready,不是 client-unavailable。
    expect(await channel.request('chart.get_state', {})).toMatchObject({
      ok: false,
      code: 'ui-not-ready',
    });
    channel.dispose();
  });

  test('同一 epoch 的后续 ready 被接受(刷新/切回来)', () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready({ epoch: 3 }));
    socket.receive({ ch: 'evt', topic: 'not-ready' });
    socket.receive(ready({ path: 'backtest/1', paths: ['chart', 'backtest/1'], epoch: 3 }));

    expect(channel.readyPath()).toBe('backtest/1');
    expect(channel.paths()).toEqual(['chart', 'backtest/1']);
    // 没有给任何人发 superseded(它本来就是唯一的活动页面)。
    expect(socket.frames()).toEqual([]);
    channel.dispose();
  });

  test('非活动页面的 not-ready 不影响活动页面', () => {
    const channel = createChannel();
    const active = new FakeSocket();
    const other = new FakeSocket();
    channel.attach(active);
    channel.attach(other);
    active.receive(ready({ epoch: 5 }));
    other.receive(ready({ path: 'backtest/1', paths: ['backtest/1'], epoch: 4 }));

    other.receive({ ch: 'evt', topic: 'not-ready' });
    expect(channel.readyPath()).toBe('chart');
    expect(channel.actions()).toEqual([ACTION]);
    channel.dispose();
  });

  test('not-ready 立刻结算这条连接的在途请求(状态未知)', async () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready());

    const pending = channel.request('chart.get_state', {});
    socket.receive({ ch: 'evt', topic: 'not-ready' });

    const result = await pending;
    expect(result).toMatchObject({ ok: false, code: 'timeout' });
    if (result.ok) throw new Error('预期失败');
    expect(result.message).toContain('页面已卸载');
    expect(result.message).toContain('状态未知');
    channel.dispose();
  });

  test('not-ready 之后 navigate 仍广播给这条连接', () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready());
    socket.receive({ ch: 'evt', topic: 'not-ready' });

    channel.navigate('chart');
    expect(socket.frames()).toEqual([{ ch: 'evt', topic: 'navigate', path: 'chart' }]);
    channel.dispose();
  });
});

describe('navigate', () => {
  test('navigate 发给所有 socket,未 ready 的也收到', () => {
    const channel = createChannel();
    const preReady = new FakeSocket();
    const readySocket = new FakeSocket();
    channel.attach(preReady);
    channel.attach(readySocket);
    readySocket.receive(ready());

    channel.navigate('chart');

    expect(preReady.frames()).toEqual([{ ch: 'evt', topic: 'navigate', path: 'chart' }]);
    expect(readySocket.frames()).toEqual([{ ch: 'evt', topic: 'navigate', path: 'chart' }]);
    channel.dispose();
  });

});

describe('notifyDisplay(后台做完之后顺手让前端刷新)', () => {
  test('发给该会话的页面;还没自报的也发(否则 agent 改完状态页面不动)', () => {
    const channel = createChannel();
    const pageA = new FakeSocket();
    const pageB = new FakeSocket();
    const unbound = new FakeSocket();
    channel.attach(pageA);
    channel.attach(pageB);
    channel.attach(unbound);
    pageA.receive(ready({ sessionId: 'A' }));
    pageB.receive(ready({ sessionId: 'B' }));

    channel.notifyDisplay('A', 'chart.set_symbol');

    expect(pageA.frames()).toEqual([{ ch: 'evt', topic: 'display', action: 'chart.set_symbol' }]);
    expect(pageB.frames()).toEqual([]);
    /*
     * 还没自报 ready 的连接**也要发**。2026-11-01 实测:agent `session.start` 成功、
     * 页面却一直显示 interrupted,只有手动刷新才变;而当时 `list_actions` 报的是
     * `connected: true, paths: []` —— 连接在、ready 没到,`entry.sessionId` 还是
     * undefined。严格相等把它跳过,通知就打在空处。
     *
     * 「页面挂载时本来就会读到最新数据」这个理由只对图表成立(它挂载即读文档);
     * 对一条**开着但还没握手完**的 Executor Session 详情页不成立 —— 它已经画完了,不会自己再读。
     */
    expect(unbound.frames()).toEqual([{ ch: 'evt', topic: 'display', action: 'chart.set_symbol' }]);
    channel.dispose();
  });

  test('同一会话的多条连接都收到(两个窗口画着同一会话)', () => {
    const channel = createChannel();
    const first = new FakeSocket();
    const second = new FakeSocket();
    channel.attach(first);
    channel.attach(second);
    first.receive(ready({ sessionId: 'A', epoch: 1 }));
    second.receive(ready({ sessionId: 'A', epoch: 2 }));

    channel.notifyDisplay('A', 'chart.apply_script');

    // 第一条 ready 会被同一会话里更高的 epoch 接管(superseded),所以只看最后那条。
    expect(first.frames().at(-1)).toEqual({ ch: 'evt', topic: 'display', action: 'chart.apply_script' });
    expect(second.frames().at(-1)).toEqual({ ch: 'evt', topic: 'display', action: 'chart.apply_script' });
    channel.dispose();
  });

  test('没有页面时静默;旧客户端的 legacy 连接按 undefined 会话收', () => {
    const channel = createChannel();
    expect(() => channel.notifyDisplay('A', 'chart.set_symbol')).not.toThrow();
    const legacy = new FakeSocket();
    channel.attach(legacy);
    legacy.receive(ready());
    channel.notifyDisplay(undefined, 'chart.set_symbol');
    expect(legacy.frames()).toEqual([{ ch: 'evt', topic: 'display', action: 'chart.set_symbol' }]);
    channel.dispose();
  });
});

describe('notifyView(成功后自动展示一页)', () => {
  const VIEW = {
    kind: 'executor-session',
    params: { executorSessionId: 'es_1' },
    title: '会话一',
  };

  test('发给该会话的页面;还没自报的也发;别的会话一条都不发', () => {
    const channel = createChannel();
    const pageA = new FakeSocket();
    const pageB = new FakeSocket();
    const unbound = new FakeSocket();
    channel.attach(pageA);
    channel.attach(pageB);
    channel.attach(unbound);
    pageA.receive(ready({ sessionId: 'A' }));
    pageB.receive(ready({ sessionId: 'B' }));

    channel.notifyView('A', VIEW);

    const frame = {
      ch: 'evt',
      topic: 'view',
      kind: 'executor-session',
      params: { executorSessionId: 'es_1' },
      title: '会话一',
      sessionId: 'A',
    };
    expect(pageA.frames()).toEqual([frame]);
    expect(pageB.frames()).toEqual([]);
    // 面板刚被 ui.ensure 打开、ready 还没到的那一秒也要收到。
    expect(unbound.frames()).toEqual([frame]);
    channel.dispose();
  });

  test('没有页面时静默;省略会话时不带 sessionId(旧客户端的 legacy 连接)', () => {
    const channel = createChannel();
    expect(() => channel.notifyView('A', VIEW)).not.toThrow();
    const legacy = new FakeSocket();
    channel.attach(legacy);
    legacy.receive(ready());
    channel.notifyView(undefined, VIEW);
    expect(legacy.frames()).toEqual([{ ch: 'evt', topic: 'view', kind: 'executor-session', params: { executorSessionId: 'es_1' }, title: '会话一' }]);
    channel.dispose();
  });
});

describe('waitReady', () => {
  test('已经 ready 时立即 true,不留定时器', async () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(ready());
    expect(await channel.waitReady('chart', 5000)).toBe(true);
    channel.dispose();
  });

  test('ready 在轮询间隔内到达时返回 true', async () => {
    vi.useFakeTimers();
    const channel = createChannel({ readyPollMs: 1000 });
    const socket = new FakeSocket();
    channel.attach(socket);

    const tracked = track(channel.waitReady('chart', 5000));
    expect(tracked.settled()).toBeUndefined();
    socket.receive(ready());
    await vi.advanceTimersByTimeAsync(1000);
    expect(tracked.settled()).toBe(true);
    channel.dispose();
  });

  test('到截止时间仍未 ready 时返回 false', async () => {
    vi.useFakeTimers();
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);

    const tracked = track(channel.waitReady('chart', 3000));
    await vi.advanceTimersByTimeAsync(2999);
    expect(tracked.settled()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(tracked.settled()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    channel.dispose();
  });

  test('默认等待上限是 10s', async () => {
    vi.useFakeTimers();
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);

    const tracked = track(channel.waitReady('chart'));
    await vi.advanceTimersByTimeAsync(9999);
    expect(tracked.settled()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(tracked.settled()).toBe(false);
    channel.dispose();
  });
});

describe('frames 解析', () => {
  test('res 成功/失败两种形状都认', () => {
    expect(parseClientFrame(JSON.stringify({ ch: 'res', id: 'a', ok: true, result: 1 })))
      .toEqual({ ch: 'res', id: 'a', ok: true, result: 1 });
    expect(parseClientFrame(JSON.stringify({ ch: 'res', id: 'b', ok: true, result: null, revision: 3 })))
      .toEqual({ ch: 'res', id: 'b', ok: true, result: null, revision: 3 });
    expect(parseClientFrame(JSON.stringify({ ch: 'res', id: 'c', ok: false, code: 'timeout', message: '慢' })))
      .toEqual({ ch: 'res', id: 'c', ok: false, code: 'timeout', message: '慢' });
  });

  test('失败码是封闭集合;原型链上的名字也不算数', () => {
    for (const code of ['bad-args', 'action-unknown', 'client-unavailable', 'ui-not-ready', 'unknown-path',
      'timeout', 'engine-missing', 'script-error', 'stale-revision', 'superseded', 'not-implemented']) {
      expect(parseClientFrame(JSON.stringify({ ch: 'res', id: 'x', ok: false, code, message: 'm' }))?.ch)
        .toBe('res');
    }
    for (const code of ['nope', 'toString', 1, undefined]) {
      expect(parseClientFrame(JSON.stringify({ ch: 'res', id: 'x', ok: false, code, message: 'm' })))
        .toBeUndefined();
    }
  });

  test('ready 的每个字段都校验,不认识的一律忽略', () => {
    const valid = ready();
    expect(parseClientFrame(JSON.stringify(valid))).toEqual(valid);

    const broken: unknown[] = [
      null,
      [],
      'x',
      1,
      {},
      { ch: 'nope' },
      { ch: 'res' },
      { ch: 'res', id: '', ok: true, result: 1 },
      { ch: 'res', id: 'a', ok: 'yes' },
      { ch: 'res', id: 'a', ok: false, code: 'timeout' },
      { ch: 'res', id: 'a', ok: false, code: 'timeout', message: 1 },
      { ch: 'evt', topic: 'ready' },
      { ch: 'evt', topic: 'ready', path: '', paths: [], actions: [], indicatorEngines: [], epoch: 1 },
      { ch: 'evt', topic: 'ready', path: 'chart', paths: 'chart', actions: [], indicatorEngines: [], epoch: 1 },
      { ch: 'evt', topic: 'ready', path: 'chart', paths: ['chart', 1], actions: [], indicatorEngines: [], epoch: 1 },
      { ch: 'evt', topic: 'ready', path: 'chart', paths: [], actions: {}, indicatorEngines: [], epoch: 1 },
      { ch: 'evt', topic: 'ready', path: 'chart', paths: [], actions: [], indicatorEngines: 'x', epoch: 1 },
      { ch: 'evt', topic: 'ready', path: 'chart', paths: [], actions: [], indicatorEngines: [], epoch: '1' },
      { ch: 'evt', topic: 'ready', path: 'chart', paths: [], actions: [], indicatorEngines: [], epoch: 1.0 / 0 },
    ];
    for (const value of broken) {
      expect(parseClientFrame(JSON.stringify(value) ?? 'null')).toBeUndefined();
    }
  });

  test('not-ready 是合法的客户端帧;其它 evt topic 仍然不认识', () => {
    expect(parseClientFrame(JSON.stringify({ ch: 'evt', topic: 'not-ready' })))
      .toEqual({ ch: 'evt', topic: 'not-ready' });
    for (const bad of [
      JSON.stringify({ ch: 'evt', topic: 'nope' }),
      JSON.stringify({ ch: 'evt' }),
    ]) {
      expect(parseClientFrame(bad), bad).toBeUndefined();
    }
  });

  test('host 帧序列化成一行 JSON', () => {
    expect(JSON.parse(serializeHostFrame({ ch: 'evt', topic: 'navigate', path: 'chart' })))
      .toEqual({ ch: 'evt', topic: 'navigate', path: 'chart' });
    expect(JSON.parse(serializeHostFrame({ ch: 'req', id: '1', action: 'a', args: { x: 1 } })))
      .toEqual({ ch: 'req', id: '1', action: 'a', args: { x: 1 } });
  });
});

describe('畸形帧', () => {
  test('非法 JSON 与未知形状被忽略并计数,不抛到 socket 循环', () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive('not json');
    socket.receive('{"ch":"nope"}');
    socket.receive(JSON.stringify({ ch: 'res', id: 'x', ok: 'yes' }));
    expect(() => socket.receive(JSON.stringify({ ch: 'evt', topic: 'ready', path: 'chart' }))).not.toThrow();
    expect(channel.malformedFrames()).toBe(4);
    expect(channel.readyPath()).toBeUndefined();
    channel.dispose();
  });

  test('Uint8Array 与 ArrayBuffer 帧都能解析', () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(new TextEncoder().encode(JSON.stringify(ready({ path: 'chart' }))));
    expect(channel.readyPath()).toBe('chart');

    socket.receive(new TextEncoder().encode(JSON.stringify(ready({ path: 'backtest/1', epoch: 2 }))).buffer);
    expect(channel.readyPath()).toBe('backtest/1');
    expect(channel.malformedFrames()).toBe(0);
    channel.dispose();
  });

  test('不是文本/二进制的载荷计入畸形', () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receiveRaw(42);
    socket.receiveRaw({ ch: 'res' });
    expect(channel.malformedFrames()).toBe(2);
    channel.dispose();
  });

  test('畸形的 ready 帧每条连接只警告一次(不刷日志)', () => {
    const warn = vi.fn();
    const channel = createChannel({ warn });
    const first = new FakeSocket();
    const second = new FakeSocket();
    channel.attach(first);
    channel.attach(second);

    first.receive('{"ch":"evt", "topic": "ready", "path": ""}');
    first.receive('{"ch":"evt", "topic": "ready", "path": ""}');
    second.receive('{"ch":"evt", "topic": "ready", "path": ""}');

    expect(channel.malformedFrames()).toBe(3);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0]?.[0]).toContain('ready');
    channel.dispose();
  });
});

describe('attach/dispose 的生命周期', () => {
  test('同一 socket 二次 attach 返回 no-op detach,只算一条连接', () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    const first = channel.attach(socket);
    const second = channel.attach(socket);

    expect(channel.clients()).toBe(1);
    second();
    expect(channel.clients()).toBe(1);
    first();
    expect(channel.clients()).toBe(0);
    channel.dispose();
  });

  test('dispose 之后 attach 是 no-op(dispose 是终态)', () => {
    const channel = createChannel();
    channel.dispose();
    const detach = channel.attach(new FakeSocket());
    expect(channel.clients()).toBe(0);
    expect(() => detach()).not.toThrow();
  });

  test('重复 dispose 不会二次 close socket', () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    const close = vi.fn();
    socket.close = close;
    channel.attach(socket);

    channel.dispose();
    channel.dispose();
    expect(close).toHaveBeenCalledTimes(1);
  });

  test('detach 幂等,重复调用不影响其它 socket', () => {
    const channel = createChannel();
    const first = new FakeSocket();
    const second = new FakeSocket();
    const detach = channel.attach(first);
    channel.attach(second);

    detach();
    detach();
    expect(channel.clients()).toBe(1);
    channel.dispose();
  });

  test('摘掉非活动 socket 不结算活动 socket 的在途请求', async () => {
    const channel = createChannel();
    const active = new FakeSocket();
    const other = new FakeSocket();
    channel.attach(active);
    const detachOther = channel.attach(other);
    active.receive(ready());

    const pending = channel.request('chart.get_state', {});
    detachOther();
    expect(channel.clients()).toBe(1);
    const [req] = active.frames() as Array<Extract<HostFrame, { ch: 'req' }>>;
    active.receive({ ch: 'res', id: req!.id, ok: true, result: 'late-but-ours' });
    expect(await pending).toEqual({ ok: true, result: 'late-but-ours' });
    channel.dispose();
  });

  test('socket.close 抛错时 dispose 继续,其它连接照常关闭', () => {
    const channel = createChannel();
    const broken = new FakeSocket();
    broken.close = () => {
      throw new Error('already gone');
    };
    const healthy = new FakeSocket();
    channel.attach(broken);
    channel.attach(healthy);

    expect(() => channel.dispose()).not.toThrow();
    expect(healthy.closed).toBe(true);
  });

  test('dispose 关闭所有 socket、清空状态并结算挂起请求', async () => {
    const channel = createChannel();
    const readySocket = new FakeSocket();
    const other = new FakeSocket();
    channel.attach(readySocket);
    channel.attach(other);
    readySocket.receive(ready());

    const pending = channel.request('chart.get_state', {});
    const [req] = readySocket.frames() as Array<Extract<HostFrame, { ch: 'req' }>>;
    expect(req).toBeDefined();

    channel.dispose();
    expect(channel.clients()).toBe(0);
    expect(channel.readyPath()).toBeUndefined();
    expect(readySocket.closed).toBe(true);
    expect(other.closed).toBe(true);

    const result = await pending;
    expect(result).toMatchObject({ ok: false, code: 'timeout' });
    if (result.ok) throw new Error('预期失败');
    expect(result.message).toContain('状态未知');
    // 二次 dispose 不出错。
    expect(() => channel.dispose()).not.toThrow();
  });

  test('dispose 让 waitReady 的等待者立刻拿到 false,不留定时器', async () => {
    vi.useFakeTimers();
    const channel = createChannel();
    channel.attach(new FakeSocket());
    const tracked = track(channel.waitReady('chart', 5000));

    channel.dispose();
    await Promise.resolve();
    expect(tracked.settled()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('upgrade 接线', () => {
  /** 造一对「通道 + 假升级服务器」,并记录 handleUpgrade 的结果。 */
  function setup(warn?: (message: string) => void): {
    channel: ReturnType<typeof createChannel>;
    attached: FakeSocket;
    destroyed: Mock<() => void>;
    handleUpgrade: ReturnType<typeof vi.fn>;
    handler: ReturnType<typeof createUpgradeHandler>;
    emitServerError: (error: unknown) => void;
  } {
    const attached = new FakeSocket();
    const destroyed = vi.fn<() => void>();
    const handleUpgrade = vi.fn(
      (_req: unknown, _socket: unknown, _head: unknown, onSocket: (socket: ChannelSocket) => void) => {
        onSocket(attached);
      },
    );
    let serverErrorListener: ((error: unknown) => void) | undefined;
    const server: UpgradeServerLike = {
      handleUpgrade,
      close() {},
      on(event, listener) {
        if (event === 'error') serverErrorListener = listener;
      },
    };
    const channel = createChannel(warn === undefined ? {} : { warn });
    const handler = createUpgradeHandler({
      channel,
      server,
      isLoopback,
      ...(warn === undefined ? {} : { warn }),
    });
    return {
      channel,
      attached,
      destroyed,
      handleUpgrade,
      handler,
      emitServerError: (error) => serverErrorListener?.(error),
    };
  }

  /** 一次 loopback 升级请求(带给定 headers)。 */
  function request(headers?: Record<string, string>): {
    socket: { remoteAddress: string };
    headers?: Record<string, string>;
  } {
    return {
      socket: { remoteAddress: '127.0.0.1' },
      ...(headers === undefined ? {} : { headers }),
    };
  }

  test('非 loopback 直接 destroy,不进入升级', () => {
    const { channel, destroyed, handleUpgrade, handler } = setup();
    handler({ socket: { remoteAddress: '10.1.2.3' } }, { destroy: destroyed }, Buffer.alloc(0));
    expect(destroyed).toHaveBeenCalledTimes(1);
    expect(handleUpgrade).not.toHaveBeenCalled();
    channel.dispose();
  });

  test('loopback 交给 WebSocketServer,attach 后 clients 增加', () => {
    const { channel, destroyed, handleUpgrade, handler } = setup();
    handler(request(), { destroy: destroyed }, Buffer.alloc(0));
    expect(destroyed).not.toHaveBeenCalled();
    expect(handleUpgrade).toHaveBeenCalledTimes(1);
    expect(channel.clients()).toBe(1);
    channel.dispose();
  });

  test('同源 Origin 放行(大小写不敏感、容忍尾斜杠)', () => {
    const { channel, handleUpgrade, handler } = setup();
    handler(
      request({ host: 'localhost:5173', origin: 'HTTP://LOCALHOST:5173/' }),
      { destroy: vi.fn() },
      Buffer.alloc(0),
    );
    expect(handleUpgrade).toHaveBeenCalledTimes(1);
    channel.dispose();
  });

  test('跨源 Origin 在握手前 destroy', () => {
    const { channel, destroyed, handleUpgrade, handler } = setup();
    handler(
      request({ host: 'localhost:5173', origin: 'http://evil.example:5173' }),
      { destroy: destroyed },
      Buffer.alloc(0),
    );
    expect(destroyed).toHaveBeenCalledTimes(1);
    expect(handleUpgrade).not.toHaveBeenCalled();
    channel.dispose();
  });

  test('Origin: null 拒绝', () => {
    const { channel, destroyed, handleUpgrade, handler } = setup();
    handler(request({ host: 'localhost:5173', origin: 'null' }), { destroy: destroyed }, Buffer.alloc(0));
    expect(destroyed).toHaveBeenCalledTimes(1);
    expect(handleUpgrade).not.toHaveBeenCalled();
    channel.dispose();
  });

  test('Origin 不是合法 URL 时拒绝', () => {
    const { channel, destroyed, handleUpgrade, handler } = setup();
    handler(request({ host: 'localhost:5173', origin: 'not a url' }), { destroy: destroyed }, Buffer.alloc(0));
    expect(destroyed).toHaveBeenCalledTimes(1);
    expect(handleUpgrade).not.toHaveBeenCalled();
    channel.dispose();
  });

  test('Origin 在但 Host 缺失:拒绝(无法证明同源)', () => {
    const { channel, destroyed, handleUpgrade, handler } = setup();
    handler(request({ origin: 'http://localhost:5173' }), { destroy: destroyed }, Buffer.alloc(0));
    expect(destroyed).toHaveBeenCalledTimes(1);
    expect(handleUpgrade).not.toHaveBeenCalled();
    channel.dispose();
  });

  test('Origin 缺席时放行(非浏览器本地客户端),headers 缺席也放行', () => {
    const first = setup();
    first.handler(request({ host: 'localhost:5173' }), { destroy: vi.fn() }, Buffer.alloc(0));
    expect(first.handleUpgrade).toHaveBeenCalledTimes(1);
    first.channel.dispose();

    const second = setup();
    second.handler(request(), { destroy: vi.fn() }, Buffer.alloc(0));
    expect(second.handleUpgrade).toHaveBeenCalledTimes(1);
    second.channel.dispose();
  });

  test('headers 值是数组时也按第一个值比较', () => {
    const { channel, handleUpgrade, handler } = setup();
    handler(
      {
        socket: { remoteAddress: '127.0.0.1' },
        headers: { host: ['localhost:5173'], origin: ['http://localhost:5173'] },
      },
      { destroy: vi.fn() },
      Buffer.alloc(0),
    );
    expect(handleUpgrade).toHaveBeenCalledTimes(1);
    channel.dispose();
  });

  test('WebSocketServer 的 error 也被接住(wss 自身也会 emit error)', () => {
    const warn = vi.fn();
    const { channel, emitServerError } = setup(warn);
    expect(() => emitServerError(new Error('wss boom'))).not.toThrow();
    expect(warn.mock.calls[0]?.[0]).toContain('wss boom');
    channel.dispose();
  });

  test('没有 warn 出口时连接/服务器 error 都不抛出', () => {
    const { channel, attached, handler, emitServerError } = setup();
    handler(request(), { destroy: vi.fn() }, Buffer.alloc(0));
    expect(() => attached.emitError('plain string')).not.toThrow();
    expect(() => emitServerError('plain string')).not.toThrow();
    expect(channel.clients()).toBe(1);
    channel.dispose();
  });

  test('服务器没有 on 方法时 createUpgradeHandler 也不抛错', () => {
    const channel = createChannel();
    const server: UpgradeServerLike = {
      handleUpgrade() {},
      close() {},
    };
    expect(() => createUpgradeHandler({ channel, server, isLoopback })).not.toThrow();
    channel.dispose();
  });

  test('upgrade 回调先挂 error 监听:ws 的 error 不会打死进程,通道继续工作', () => {
    const warn = vi.fn();
    const { channel, attached, handler } = setup(warn);
    handler(request(), { destroy: vi.fn() }, Buffer.alloc(0));

    expect(() => attached.emitError(new Error('boom'))).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('boom');
    expect(channel.clients()).toBe(1);
    channel.dispose();
  });
});

describe('apply 的 upgrade 接线', () => {
  /** 只提供 webServer 的宿主替身;升级面是否在场由 options 决定。 */
  function fakeHost(options: { withUpgrade?: boolean } = {}): {
    ctx: Parameters<typeof apply>[0];
    routes: Array<{ kind: string; path: string }>;
    upgrades: Array<{ path: string; handler: (req: unknown, socket: unknown, head: unknown) => void }>;
    cleanups: Array<() => void>;
    disposed: () => number;
  } {
    const routes: Array<{ kind: string; path: string }> = [];
    const upgrades: Array<{ path: string; handler: (req: unknown, socket: unknown, head: unknown) => void }> = [];
    const cleanups: Array<() => void> = [];
    let disposed = 0;
    const webServer = {
      register(route: { kind: string; path: string }) {
        routes.push(route);
        return () => {
          disposed += 1;
        };
      },
      ...(options.withUpgrade === true
        ? {
            registerUpgrade(route: { path: string; handler: (req: unknown, socket: unknown, head: unknown) => void }) {
              upgrades.push(route);
              return () => {
                disposed += 1;
              };
            },
          }
        : {}),
    };
    return {
      ctx: {
        effect(fn: () => (() => void) | void) {
          const off = fn();
          if (typeof off === 'function') cleanups.push(off);
        },
        inject(
          deps: readonly string[],
          fn: (injected: { get(name: string): unknown }) => unknown,
        ) {
          const services: Record<string, unknown> = { webServer };
          if (deps.every((dep) => services[dep] !== undefined)) {
            fn({ get: (name) => services[name] });
          }
          return { dispose() {} };
        },
      } as never,
      routes,
      upgrades,
      cleanups,
      disposed: () => disposed,
    };
  }

  test('registerUpgrade 在场时只注册 /dsh-invest/mux,清理时撤销', () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const host = fakeHost({ withUpgrade: true });
    apply(host.ctx);

    expect(host.routes.map((route) => route.path)).toEqual(['/dsh-invest']);
    expect(host.upgrades.map((route) => route.path)).toEqual(['/dsh-invest/mux']);
    for (const route of host.upgrades) expect(typeof route.handler).toBe('function');

    host.cleanups.at(-1)?.();
    // HTTP 前缀 + 一条升级路由。
    expect(host.disposed()).toBe(2);
  });

  test('registerUpgrade 缺席时不抛错,HTTP 路由照常', () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const host = fakeHost();

    expect(() => apply(host.ctx)).not.toThrow();
    expect(host.routes.map((route) => route.path)).toEqual(['/dsh-invest']);
    expect(host.upgrades).toHaveLength(0);
    host.cleanups[0]?.();
  });

  test('注册的 handler 拒绝非 loopback,并容忍握手失败的 loopback 请求', () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const host = fakeHost({ withUpgrade: true });
    apply(host.ctx);
    const handler = host.upgrades[0]!.handler as (
      req: { method?: string; headers?: Record<string, string>; socket?: { remoteAddress?: string } },
      socket: Record<string, unknown>,
      head: unknown,
    ) => void;

    const destroyed = vi.fn();
    handler(
      { socket: { remoteAddress: '::ffff:10.0.0.9' } },
      { destroy: destroyed },
      Buffer.alloc(0),
    );
    expect(destroyed).toHaveBeenCalledTimes(1);

    // loopback:交给真 WebSocketServer;缺 Upgrade 头时它按 400 中止握手,
    // 但这条路径不该把异常抛回 HTTP server。
    const skipped = { on() {}, once() {}, end() {}, destroy() {} };
    expect(() => handler(
      { method: 'GET', headers: {}, socket: { remoteAddress: '::1' } },
      skipped,
      Buffer.alloc(0),
    )).not.toThrow();
    host.cleanups[0]?.();
  });
});


describe('按会话路由(P0a)', () => {
  /** 同一会话的 ready 默认值;用例只覆写关心的字段。 */
  function sessionReady(
    sessionId: string,
    epoch: number,
    overrides: Partial<Extract<ClientFrame, { topic: 'ready' }>> = {},
  ): ClientFrame {
    return ready({ sessionId, epoch, ...overrides });
  }

  test('不同会话的 ready 共存,谁也不会把谁踢下线', () => {
    const channel = createChannel();
    const a = new FakeSocket();
    const b = new FakeSocket();
    channel.attach(a);
    channel.attach(b);

    a.receive(sessionReady('A', 1, { workspace: '/ws/a', paths: ['chart'] }));
    b.receive(sessionReady('B', 1, { workspace: '/ws/b', path: 'backtest/1', paths: ['backtest/1'], actions: [] }));

    expect(channel.clients()).toBe(2);
    expect(channel.readyPath('A')).toBe('chart');
    expect(channel.readyPath('B')).toBe('backtest/1');
    expect(channel.paths('A')).toEqual(['chart']);
    expect(channel.paths('B')).toEqual(['backtest/1']);
    expect(channel.actions('B')).toEqual([]);
    // 互不接管:两边都没有收到 superseded。
    expect(a.frames()).toEqual([]);
    expect(b.frames()).toEqual([]);
    channel.dispose();
  });

  test('request 带会话时只发给该会话的活动页面', async () => {
    const channel = createChannel();
    const a = new FakeSocket();
    const b = new FakeSocket();
    channel.attach(a);
    channel.attach(b);
    a.receive(sessionReady('A', 1));
    b.receive(sessionReady('B', 1));

    const pending = channel.request('chart.get_state', { probe: true }, 5000, 'A');
    const [req] = a.frames() as Array<Extract<HostFrame, { ch: 'req' }>>;
    expect(req).toMatchObject({ ch: 'req', action: 'chart.get_state', args: { probe: true } });
    expect(b.frames().filter((frame) => frame.ch === 'req')).toEqual([]);

    a.receive({ ch: 'res', id: req!.id, ok: true, result: 'from-a' });
    expect(await pending).toEqual({ ok: true, result: 'from-a' });
    channel.dispose();
  });

  test('A 的新 ready 只接管 A;B 的页面原样', () => {
    const channel = createChannel();
    const a = new FakeSocket();
    const b = new FakeSocket();
    channel.attach(a);
    channel.attach(b);
    a.receive(sessionReady('A', 1));
    b.receive(sessionReady('B', 1));
    const a2 = new FakeSocket();
    channel.attach(a2);

    a2.receive(sessionReady('A', 2, { path: 'backtest/1', paths: ['chart', 'backtest/1'] }));

    expect(channel.readyPath('A')).toBe('backtest/1');
    expect(channel.paths('A')).toEqual(['chart', 'backtest/1']);
    expect(a.frames()).toEqual([{ ch: 'evt', topic: 'superseded' }]);
    expect(b.frames()).toEqual([]);
    expect(channel.readyPath('B')).toBe('chart');
    // 请求仍然落在 B 自己的页面上。
    void channel.request('chart.get_state', {}, 5000, 'B');
    expect(b.frames().filter((frame) => frame.ch === 'req')).toHaveLength(1);
    expect(a2.frames().filter((frame) => frame.ch === 'req')).toEqual([]);
    channel.dispose();
  });

  test('epoch 高水位按会话:A 的新页面不拦 B 的写', () => {
    const channel = createChannel();
    const a = new FakeSocket();
    const b = new FakeSocket();
    channel.attach(a);
    channel.attach(b);
    a.receive(sessionReady('A', 5));
    b.receive(sessionReady('B', 1));

    expect(channel.isCurrentEpoch(4, 'A')).toBe(false);
    expect(channel.isCurrentEpoch(5, 'A')).toBe(true);
    expect(channel.isCurrentEpoch(0, 'B')).toBe(false);
    expect(channel.isCurrentEpoch(1, 'B')).toBe(true);
    // 没有 ready 过的会话与 legacy 都没有水位:任何 epoch 都算当前。
    expect(channel.isCurrentEpoch(1, 'C')).toBe(true);
    expect(channel.isCurrentEpoch(1)).toBe(true);
    channel.dispose();
  });

  test('not-ready 只清目标会话,其它会话照常可操作', async () => {
    const channel = createChannel();
    const a = new FakeSocket();
    const b = new FakeSocket();
    channel.attach(a);
    channel.attach(b);
    a.receive(sessionReady('A', 1));
    b.receive(sessionReady('B', 1));

    a.receive({ ch: 'evt', topic: 'not-ready' });

    expect(channel.readyPath('A')).toBeUndefined();
    expect(channel.paths('A')).toEqual([]);
    expect(channel.readyPath('B')).toBe('chart');
    // 页面还在(连接没断)只是卸载了:可重试的 ui-not-ready。
    expect(await channel.request('chart.get_state', {}, 5000, 'A')).toMatchObject({
      ok: false,
      code: 'ui-not-ready',
    });
    const pending = channel.request('chart.get_state', {}, 5000, 'B');
    const [req] = b.frames() as Array<Extract<HostFrame, { ch: 'req' }>>;
    b.receive({ ch: 'res', id: req!.id, ok: true, result: 'b' });
    expect(await pending).toEqual({ ok: true, result: 'b' });
    channel.dispose();
  });

  test('navigate 指向 A 时只发给 A;目标会话还没有页面时广播并带 sessionId', () => {
    const channel = createChannel();
    const a = new FakeSocket();
    const b = new FakeSocket();
    channel.attach(a);
    channel.attach(b);
    a.receive(sessionReady('A', 1));
    b.receive(sessionReady('B', 1));

    channel.navigate('backtest/1', 'A');
    expect(a.frames()).toContainEqual({
      ch: 'evt', topic: 'navigate', path: 'backtest/1', sessionId: 'A',
    });
    expect(b.frames().filter((frame) => frame.ch === 'evt' && frame.topic === 'navigate')).toEqual([]);

    // C 的页面还没 ready(甚至还没连):广播,由页面按自己的绑定认领。
    const c = new FakeSocket();
    channel.attach(c);
    channel.navigate('chart', 'C');
    expect(c.frames()).toEqual([{ ch: 'evt', topic: 'navigate', path: 'chart', sessionId: 'C' }]);
    // 广播会到达所有连接,但帧里带着 C:别的会话的页面会按自己的绑定丢弃它。
    expect(a.frames()).toContainEqual({
      ch: 'evt', topic: 'navigate', path: 'chart', sessionId: 'C',
    });
    channel.dispose();
  });

  test('旧客户端(ready 不带 sessionId)与带会话的页面共存,legacy 行为不变', async () => {
    const channel = createChannel();
    const legacy = new FakeSocket();
    const a = new FakeSocket();
    channel.attach(legacy);
    channel.attach(a);
    // legacy 的 epoch 更高:若两者共用一格,A 会被拒。
    legacy.receive(ready({ epoch: 9 }));
    a.receive(sessionReady('A', 1));

    expect(channel.readyPath()).toBe('chart');
    expect(channel.readyPath('A')).toBe('chart');
    expect(legacy.frames()).toEqual([]);
    expect(a.frames()).toEqual([]);

    const pending = channel.request('chart.get_state', {}, 5000);
    const [req] = legacy.frames() as Array<Extract<HostFrame, { ch: 'req' }>>;
    expect(a.frames().filter((frame) => frame.ch === 'req')).toEqual([]);
    legacy.receive({ ch: 'res', id: req!.id, ok: true, result: 'legacy' });
    expect(await pending).toEqual({ ok: true, result: 'legacy' });
    channel.dispose();
  });

  test('目标会话完全没有页面时回 client-unavailable(不跨会话借用)', async () => {
    const channel = createChannel();
    const b = new FakeSocket();
    channel.attach(b);
    b.receive(sessionReady('B', 1));

    expect(channel.connected('A')).toBe(false);
    expect(channel.connected('B')).toBe(true);
    expect(await channel.request('chart.get_state', {}, 5000, 'A')).toMatchObject({
      ok: false,
      code: 'client-unavailable',
      retryable: false,
    });
    expect(b.frames().filter((frame) => frame.ch === 'req')).toEqual([]);
    channel.dispose();
  });

  test('同一页换会话自报:旧会话不再指向它', async () => {
    const channel = createChannel();
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive(sessionReady('A', 1));

    // 同一页只有一个壳:后绑定者胜出,重新自报时不再带 sessionId(legacy)。
    socket.receive(ready({ epoch: 2 }));

    expect(channel.readyPath()).toBe('chart');
    expect(channel.readyPath('A')).toBeUndefined();
    expect(await channel.request('chart.get_state', {}, 5000, 'A')).toMatchObject({
      ok: false,
      code: 'client-unavailable',
    });
    channel.dispose();
  });

  test('同一会话的新页面接管后,旧连接断开不影响新 owner', () => {
    const channel = createChannel();
    const first = new FakeSocket();
    const second = new FakeSocket();
    channel.attach(first);
    channel.attach(second);
    first.receive(sessionReady('A', 1));
    second.receive(sessionReady('A', 2));

    first.emitClose();

    expect(channel.readyPath('A')).toBe('chart');
    void channel.request('chart.get_state', {}, 5000, 'A');
    expect(second.frames().filter((frame) => frame.ch === 'req')).toHaveLength(1);
    channel.dispose();
  });

  test('binding 报出活动页面自报的会话与工作区', () => {
    const channel = createChannel();
    const a = new FakeSocket();
    const c = new FakeSocket();
    const legacy = new FakeSocket();
    channel.attach(a);
    channel.attach(c);
    channel.attach(legacy);
    a.receive(sessionReady('A', 1, { workspace: '/ws/a' }));
    c.receive(sessionReady('C', 1));
    legacy.receive(ready());

    expect(channel.binding('A')).toEqual({ sessionId: 'A', workspace: '/ws/a' });
    // 只有会话、没有工作区:字段按有无出现。
    expect(channel.binding('C')).toEqual({ sessionId: 'C' });
    // 没 ready / 旧客户端:没有归属可报。
    expect(channel.binding('B')).toBeUndefined();
    expect(channel.binding()).toBeUndefined();
    channel.dispose();
  });
});

describe('帧里的会话字段', () => {
  test('ready 的 sessionId/workspace 往返;坏值让整帧不合法', () => {
    const frame = ready({ sessionId: 'session-a', workspace: '/ws/a' });
    expect(parseClientFrame(JSON.stringify(frame))).toEqual(frame);

    for (const bad of [
      ready({ sessionId: '' }),
      ready({ sessionId: 42 as unknown as string }),
      ready({ workspace: '' }),
      ready({ workspace: 42 as unknown as string }),
    ]) {
      expect(parseClientFrame(JSON.stringify(bad))).toBeUndefined();
    }
  });

  test('navigate 可带 sessionId,也可不带(旧宿主)', () => {
    const withSession: HostFrame = {
      ch: 'evt', topic: 'navigate', path: 'chart', sessionId: 'session-a',
    };
    expect(parseHostFrame(serializeHostFrame(withSession))).toEqual(withSession);
    expect(parseHostFrame(serializeHostFrame({
      ch: 'evt', topic: 'navigate', path: 'chart',
    }))).toEqual({ ch: 'evt', topic: 'navigate', path: 'chart' });
    expect(parseHostFrame(JSON.stringify({
      ch: 'evt', topic: 'navigate', path: 'chart', sessionId: '',
    }))).toBeUndefined();
    expect(parseHostFrame(JSON.stringify({
      ch: 'evt', topic: 'navigate', path: 'chart', sessionId: 1,
    }))).toBeUndefined();
  });
});
