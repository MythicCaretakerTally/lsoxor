// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 一个「接受 TCP、但从不回握手」的本地端点。
 *
 * 用它把真实 `ws` 稳定停在 CONNECTING —— 只有这个状态下的 close() 会走
 * abortHandshake,而 abort 错误是延迟到下一次 nextTick 才发到 'error' 事件上的。
 * `live.ts` 与 `pool.ts` 都有「丢掉还在握手的 socket」这条路径,所以放在这里。
 *
 * @module tests/host/feed/stalling-endpoint
 */

import net from 'node:net';

/** 起一个只会接受 TCP、从不回 WebSocket 握手的端点。 */
export async function stallingEndpoint(): Promise<{ url: string; close(): Promise<void> }> {
  const accepted = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    accepted.add(socket);
    socket.on('close', () => { accepted.delete(socket); });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('stalling endpoint: no port');
  return {
    url: `ws://127.0.0.1:${address.port}`,
    close: async () => {
      for (const socket of accepted) socket.destroy();
      await new Promise<void>((resolve) => { server.close(() => { resolve(); }); });
    },
  };
}

/** 等一小会儿(真实计时器)。 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}
