// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { createFutuClient } from '../src/host/client.ts';
import { responseFrame } from '../src/host/frame.ts';
import { Writer } from '../src/host/proto.ts';
import { assertFutuWebSocketUrl, scopeSocketOpener, type LiveSocketLike } from '../src/host/socket.ts';

it('scope.connect 的事件式 LiveSocket 被适配成可用的 SocketLike（二进制 send + 帧队列）', async () => {
  let socket: LiveSocketLike | undefined;
  const opener = scopeSocketOpener(async () => {
    socket = {
      readyState: 1,
      onopen: null,
      onmessage: null,
      onerror: null,
      onclose: null,
      send(data) {
        const bytes = data as unknown as Uint8Array;
        const cmd = new DataView(bytes.buffer, bytes.byteOffset).getUint32(8, false);
        const body = cmd === 1001
          ? new Writer().int(1, 0).bytes(4, new Writer().int(1, 100).int(2, 1).int(3, 9).int(5, 0).finish()).finish()
          : new Writer().int(1, 0).finish();
        queueMicrotask(() => { socket?.onmessage?.({ data: responseFrame({ cmd, body }) }); });
      },
      close() { /* noop */ },
    } as LiveSocketLike & { readyState: number };
    return socket;
  }) as (url: string) => Promise<import('dsh-invest').SocketLike>;

  const client = createFutuClient({ openWebSocket: opener });
  try {
    await client.ready();
    expect(socket).toBeDefined();
    expect(client.connectionId()).toBe(9n);
    const fields = await client.request(2101, new Writer().int(1, 0).finish());
    expect(fields.length).toBeGreaterThan(0);
  } finally {
    client.close();
  }
});

it('OpenD 地址只允许本机 loopback 的 ws/wss', () => {
  expect(() => assertFutuWebSocketUrl('ws://127.0.0.1:33333')).not.toThrow();
  expect(() => assertFutuWebSocketUrl('ws://localhost:33333')).not.toThrow();
  expect(() => assertFutuWebSocketUrl('ws://10.0.0.2:33333')).toThrow(/loopback/);
  expect(() => assertFutuWebSocketUrl('ws://localhost:33333/?token=test')).toThrow(/端口/);
  expect(() => assertFutuWebSocketUrl('ws://user:secret@localhost:33333')).toThrow(/端口/);
  expect(() => assertFutuWebSocketUrl('http://127.0.0.1:33333')).toThrow(/ws/);
});
