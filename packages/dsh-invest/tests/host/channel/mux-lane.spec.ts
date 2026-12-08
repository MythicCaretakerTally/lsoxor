// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * T6 的端到端接线：**真** channel + **真** mux server + lane。
 *
 * 这一条补的是 e2e 缺的那半：一个页面用 mux 上的逻辑车道代替独立动作通道之后，
 * 宿主发起的动作请求与回执是否仍然走得通 ——
 *
 *   channel.request() → lane.send() → mux 控制车道 → socket 上出现 `{ch:'req'}`
 *   socket 上收到 `{ch:'res'}` → lane.deliver() → channel 结算 → request() 返回
 *
 * 与 `server.spec.ts` 的 lane 用例相比，这里两半都换成真实现（真通道的会话/epoch/回执
 * 关联、真 mux server 的车道与写序），只有物理 socket 是替身。
 *
 * @module tests/host/channel/mux-lane
 */

import { describe, expect, test } from 'vitest';
import { createChannel } from '../../../src/host/channel/server.ts';
import { createMuxServer, type MuxSocket } from '../../../src/host/mux/server.ts';
import type { ClientFrame, HostFrame } from '../../../src/shared/mux/wire.ts';
import { parseHostFrame } from '../../../src/shared/mux/wire.ts';

/** 假 socket：把写出的文本记下来，并能模拟客户端发帧。 */
class FakeSocket implements MuxSocket {
  readonly sent: string[] = [];
  bufferedAmount = 0;
  private readonly listeners = {
    message: [] as Array<(data: unknown) => void>,
    close: [] as Array<() => void>,
    error: [] as Array<(error: unknown) => void>,
    pong: [] as Array<() => void>,
  };

  send(data: string): void { this.sent.push(data); }
  close(): void { for (const listener of this.listeners.close) listener(); }
  ping(): void {}
  terminate(): void {}
  on(event: 'message' | 'close' | 'error' | 'pong', listener: ((data: unknown) => void) | (() => void)): void {
    if (event === 'message') this.listeners.message.push(listener as (data: unknown) => void);
    else if (event === 'error') this.listeners.error.push(listener as (error: unknown) => void);
    else if (event === 'pong') this.listeners.pong.push(listener as () => void);
    else this.listeners.close.push(listener as () => void);
  }

  receive(frame: ClientFrame): void {
    const bytes = new TextEncoder().encode(JSON.stringify(frame));
    for (const listener of this.listeners.message) listener(bytes);
  }

  frames(): HostFrame[] {
    return this.sent
      .map((text) => parseHostFrame(text))
      .filter((frame): frame is HostFrame => frame !== undefined);
  }

  /** 第一条 `req`（动作请求）。 */
  firstRequest(): Extract<HostFrame, { ch: 'req' }> | undefined {
    return this.frames().find((frame): frame is Extract<HostFrame, { ch: 'req' }> => frame.ch === 'req');
  }
}

/** 排空微任务（mux 的泵是 queueMicrotask，通道的回执走 promise）。 */
async function flush(rounds = 20): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

/** 一次完整的「页面连上来并自报 ready」。 */
async function pageOn(
  server: ReturnType<typeof createMuxServer>,
  socket: FakeSocket,
  sessionId: string,
): Promise<void> {
  server.attach(socket);
  socket.receive({ ch: 'hello', protocol: 1, revision: 'lane', sessionId });
  await flush();
  socket.receive({
    ch: 'page',
    path: 'chart',
    paths: ['chart'],
    actions: [{ name: 'chart.screenshot', side: 'client', class: 'render', title: 'shot', args: { type: 'object' } }],
    indicatorEngines: [],
    epoch: 1,
    sessionId,
  });
  await flush();
}

describe('动作通道走 mux 车道（真 channel + 真 mux server）', () => {
  test('channel.request 发到 mux 上；res 回来之后 promise 结算', async () => {
    const channel = createChannel({ defaultTimeoutMs: 5_000 });
    const server = createMuxServer({
      heartbeatIntervalMs: 0,
      lane: (lane) => channel.attach(lane),
    });
    const socket = new FakeSocket();
    await pageOn(server, socket, 's1');

    // 页面就绪的动作清单必须出现在通道里（否则工具会判 unknown、根本不发请求）。
    expect(channel.actions('s1').map((one) => one.name)).toContain('chart.screenshot');
    expect(channel.connected('s1')).toBe(true);

    const pending = channel.request('chart.screenshot', { reason: 'test' }, 5_000, 's1');
    await flush();
    const request = socket.firstRequest();
    expect(request, `mux 上应该有 req，实际写出:${JSON.stringify(socket.sent.slice(0, 6))}`).toBeDefined();
    expect(request?.action).toBe('chart.screenshot');
    expect(request?.args).toEqual({ reason: 'test' });

    // 页面回执：同一信封回到 lane，通道按 id 结算。
    socket.receive({ ch: 'res', id: request!.id, ok: true, result: { dataUrl: 'data:image/png;base64,AA' } });
    await flush();
    const result = await pending;
    expect(result).toMatchObject({ ok: true, result: { dataUrl: 'data:image/png;base64,AA' } });

    expect(channel.clients()).toBe(1);
    server.close();
    channel.dispose();
  });

  test('页面的 ready 绑在别的会话：工具会看到空动作表 —— E5 最可能的坑', async () => {
    const channel = createChannel({ defaultTimeoutMs: 5_000 });
    const server = createMuxServer({
      heartbeatIntervalMs: 0,
      lane: (lane) => channel.attach(lane),
    });
    const socket = new FakeSocket();
    await pageOn(server, socket, 'panel-session');

    /*
     * 这是**既有**的 per-session 路由语义（不是本次改动引入）：客户端动作只属于
     * 「自报了这个会话的那一页」。所以 agent 在另一个会话里调 `invest_action` 时，
     * 动作表是空的 → 工具判 unknown → **一条 `req` 都不会发**。
     * e2e 里三次尝试都拿到 0 条 `req`，最可能就是撞在这里。
     */
    expect(channel.actions('panel-session')).toHaveLength(1);
    expect(channel.actions('agent-session')).toHaveLength(0);
    const outcome = await channel.request('chart.screenshot', {}, 500, 'agent-session');
    expect(outcome.ok).toBe(false);
    expect(socket.firstRequest()).toBeUndefined();

    server.close();
    channel.dispose();
  });

  test('两条会话各自的页面：请求只会落到自己那一页', async () => {
    const channel = createChannel({ defaultTimeoutMs: 5_000 });
    const server = createMuxServer({
      heartbeatIntervalMs: 0,
      lane: (lane) => channel.attach(lane),
    });
    const a = new FakeSocket();
    const b = new FakeSocket();
    await pageOn(server, a, 'sa');
    await pageOn(server, b, 'sb');

    const pending = channel.request('chart.screenshot', {}, 5_000, 'sb');
    await flush();
    expect(a.firstRequest()).toBeUndefined();
    const request = b.firstRequest();
    expect(request).toBeDefined();
    b.receive({ ch: 'res', id: request!.id, ok: false, code: 'ui-not-ready', message: '还没画完' });
    await flush();
    expect(await pending).toMatchObject({ ok: false, code: 'ui-not-ready' });

    server.close();
    channel.dispose();
  });
});
