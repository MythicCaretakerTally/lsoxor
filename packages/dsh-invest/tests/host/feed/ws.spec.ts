// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createWebSocketOpener } from '../../../src/host/feed/ws.ts';

/** 一个够用的假 WebSocket：open 立刻触发，send 回显一帧。 */
class FakeSocket {
  binaryType = 'blob';
  static sent: Uint8Array[] = [];
  private listeners = new Map<string, ((event: unknown) => void)[]>();
  constructor(readonly url: string) {
    queueMicrotask(() => this.emit('open', {}));
  }
  addEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  private emit(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  send(bytes: Uint8Array): void {
    FakeSocket.sent.push(bytes);
    this.emit('message', { data: bytes.buffer });
  }
  close(): void { this.emit('close', {}); }
}

describe('createWebSocketOpener', () => {
  const opener = createWebSocketOpener({ WebSocketImpl: FakeSocket as never, connectTimeoutMs: 100 });

  it('只允许 loopback 的 ws://', async () => {
    await expect(opener('ws://10.0.0.5:33333')).rejects.toThrow(/loopback/);
    await expect(opener('wss://127.0.0.1:33333')).rejects.toThrow(/ws:\/\//);
    await expect(opener('ws://127.0.0.1:80')).rejects.toThrow(/1024/);
  });

  it('连上之后能收发一帧', async () => {
    const socket = await opener('ws://127.0.0.1:33333');
    socket.send(new Uint8Array([1, 2, 3]));
    await expect(socket.receive()).resolves.toEqual(new Uint8Array([1, 2, 3]));
    socket.close();
  });
});
