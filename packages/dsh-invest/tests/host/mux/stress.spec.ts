// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 双车道的压力判据：行情洪峰下，宿主发起的 `req` 只能排在**一个 tick** 的数据之后。
 *
 * T6 的验收原话是「行情洪峰下 `req` 往返 P95 < 100ms」。这里的假 socket 没有网络，
 * 用墙钟测出来的毫秒数没有意义；但**排队位置**是确定的，而它才是那 100ms 的来源：
 * 只要控制帧被压在 N 条数据帧之后，N 越大延迟越高。所以这里钉的是 N：
 *
 *   - 每轮先灌 500 条数据帧，再发一条 `req`；
 *   - `req` 之前写出的数据帧数必须 ≤ `dataFramesPerTick`（缺省 8）；
 *   - 数据帧一条都不丢（没有背压时），`req` 恰好出现一次。
 *
 * @module tests/host/mux/stress
 */

import { describe, expect, test } from 'vitest';
import { createMuxServer, type MuxOpener, type MuxServer, type MuxSink, type MuxSocket } from '../../../src/host/mux/server.ts';
import { DEFAULT_MUX_LIMITS } from '../../../src/shared/mux/limits.ts';
import { parseHostFrame, type HostFrame } from '../../../src/shared/mux/wire.ts';

/** 记录写序的假 socket。 */
class FakeSocket implements MuxSocket {
  readonly sent: string[] = [];
  bufferedAmount = 0;
  private readonly listeners: {
    message: Array<(data: unknown) => void>;
    close: Array<() => void>;
    error: Array<(error: unknown) => void>;
    pong: Array<() => void>;
  } = { message: [], close: [], error: [], pong: [] };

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

  receive(text: string): void {
    const bytes = new TextEncoder().encode(text);
    for (const listener of this.listeners.message) listener(bytes);
  }

  frames(): HostFrame[] {
    return this.sent.map((text) => {
      const frame = parseHostFrame(text);
      if (frame === undefined) throw new Error(`测试写出的不是合法宿主帧:${text}`);
      return frame;
    });
  }
}

/** 排空微任务（泵是 queueMicrotask）。 */
async function flush(rounds = 60): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

function captureSink(): { open: MuxOpener; sink: () => MuxSink } {
  let captured: MuxSink | undefined;
  return {
    open: async (request) => {
      captured = request.sink;
      return { stop: () => {} };
    },
    sink: () => {
      if (captured === undefined) throw new Error('opener 还没被调用');
      return captured;
    },
  };
}

async function connected(server: MuxServer): Promise<{ socket: FakeSocket; id: string }> {
  const socket = new FakeSocket();
  const handle = server.attach(socket);
  socket.receive(JSON.stringify({ ch: 'hello', protocol: 1, revision: 'stress' }));
  await flush(4);
  return { socket, id: handle.id };
}

describe('洪峰下的控制车道', () => {
  test('50 轮 × 500 条数据帧：req 之前的数据帧不超过一个 tick，且一条不丢', async () => {
    const capture = captureSink();
    const server = createMuxServer({ open: capture.open, heartbeatIntervalMs: 0 });
    const { socket, id } = await connected(server);
    socket.receive(JSON.stringify({ ch: 'sub', id: 'bars:x', kind: 'bars', key: {} }));
    await flush(4);
    const sink = capture.sink();
    const tick = DEFAULT_MUX_LIMITS.dataFramesPerTick;
    const positions: number[] = [];

    for (let round = 0; round < 50; round += 1) {
      const before = socket.frames().length;
      for (let i = 0; i < 500; i += 1) sink.push({ round, i });
      const requestId = `r${String(round)}`;
      expect(server.request(id, { id: requestId, action: 'chart.snapshot', args: {} })).toBe(true);
      await flush(4);

      const frames = socket.frames().slice(before);
      const at = frames.findIndex((frame) => frame.ch === 'req' && frame.id === requestId);
      expect(at, `第 ${String(round)} 轮的 req 没写出来`).toBeGreaterThanOrEqual(0);
      positions.push(frames.slice(0, at).filter((frame) => frame.ch === 'frame').length);
    }

    // 每一轮的控制帧都只让一个 tick 的数据先走 —— 这是 100ms 的来源，不是墙钟。
    expect(Math.max(...positions)).toBeLessThanOrEqual(tick);
    expect(Math.min(...positions)).toBeGreaterThanOrEqual(0);

    /*
     * 没有背压时不丢帧：50 × 500 条数据帧全部写出（外加 ack/req/ready 之类）。
     * 泵一轮最多 `dataFramesPerTick`（默认 8）帧（§12.1 的限量轮转），所以这里要跑到
     * 25000 / 8 ≈ 3125 轮才排空 —— 换成"跑够为止"而不是拍一个固定轮数。
     */
    // 25000 / 8 ≈ 3125 个泵轮次；多给一些余量（不在每轮里重新解析整帧数组，那是 O(n²)）。
    await flush(4_000);
    const dataFrames = socket.frames().filter((frame) => frame.ch === 'frame');
    expect(dataFrames).toHaveLength(50 * 500);
    server.close();
  });
});
