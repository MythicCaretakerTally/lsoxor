// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 本机 WebSocket 出站（Futu 这类「本机网关」用）。
 *
 * 只允许 loopback：这条能力面能连任意 `ws://` 就等于给插件一个内网探测工具。
 * 端口限 1024–65535；连接与单帧都有超时。
 *
 * @module dsh-invest/host/feed/ws
 */

import type { SocketLike } from '../../shared/invest/manifest.ts';

/** 允许的主机名。 */
const LOOPBACK = new Set(['127.0.0.1', '::1', '[::1]', 'localhost']);

/** 打开一条本机 WebSocket 连接。 */
export type WebSocketOpener = (url: string) => Promise<SocketLike>;

/**
 * 造一个 opener。
 * @param options - 测试注入的 WebSocket 实现与超时。
 * @returns opener。
 */
export function createWebSocketOpener(options: {
  readonly WebSocketImpl?: typeof WebSocket;
  readonly connectTimeoutMs?: number;
  readonly receiveTimeoutMs?: number;
} = {}): WebSocketOpener {
  const Impl = options.WebSocketImpl ?? (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
  const connectTimeout = options.connectTimeoutMs ?? 5_000;
  const receiveTimeout = options.receiveTimeoutMs ?? 10_000;

  return async (raw) => {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new Error(`WebSocket 地址不合法：${raw}`);
    }
    if (url.protocol !== 'ws:') throw new Error(`只允许 ws://（收到 ${url.protocol}）`);
    if (!LOOPBACK.has(url.hostname)) throw new Error(`只允许 loopback 主机（收到 ${url.hostname}）`);
    // `ws://host` 与 `ws://host:80` 在 URL 里都解析成空 port（80 是 ws 的默认口）。
    const port = url.port === '' ? 80 : Number(url.port);
    if (port < 1024 || port > 65535) throw new Error(`端口必须在 1024–65535（收到 ${String(port)}）`);
    if (Impl === undefined) throw new Error('当前运行时没有 WebSocket 实现');

    const socket = new Impl(raw);
    socket.binaryType = 'arraybuffer';
    const frames: Uint8Array[] = [];
    let waiter: ((frame: Uint8Array) => void) | undefined;
    let failure: Error | undefined;

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WebSocket 连接超时')), connectTimeout);
      socket.addEventListener('open', () => { clearTimeout(timer); resolve(); });
      socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('WebSocket 连接失败')); });
    });

    socket.addEventListener('message', (event: MessageEvent) => {
      const data = event.data;
      const frame = data instanceof ArrayBuffer ? new Uint8Array(data) : typeof data === 'string' ? undefined : undefined;
      if (frame === undefined) return;
      if (waiter !== undefined) {
        const resolve = waiter;
        waiter = undefined;
        resolve(frame);
        return;
      }
      frames.push(frame);
    });
    socket.addEventListener('close', () => { failure = new Error('WebSocket 已关闭'); });
    socket.addEventListener('error', () => { failure = new Error('WebSocket 错误'); });

    return {
      send(bytes) {
        if (failure !== undefined) throw failure;
        socket.send(bytes as never);
      },
      receive() {
        const queued = frames.shift();
        if (queued !== undefined) return Promise.resolve(queued);
        if (failure !== undefined) return Promise.reject(failure);
        return new Promise<Uint8Array>((resolve, reject) => {
          const timer = setTimeout(() => {
            waiter = undefined;
            reject(new Error('WebSocket 接收超时'));
          }, receiveTimeout);
          waiter = (frame) => { clearTimeout(timer); resolve(frame); };
        });
      },
      close() {
        try { socket.close(); } catch { /* 已关闭 */ }
      },
    };
  };
}
