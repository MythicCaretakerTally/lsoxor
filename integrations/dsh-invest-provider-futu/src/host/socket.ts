/** OpenD WebSocket：统一成 `SocketLike`，并只允许本机地址。 */

import type { SocketLike } from 'dsh-invest';

/** 与 `ExecutorScope.connect` 的 `LiveSocket` 结构一致（核心未导出该类型）。 */
export interface LiveSocketLike {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

export type FutuOpenWebSocket = (url: string) => Promise<SocketLike>;

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const DEFAULT_TIMEOUT_MS = 5_000;

/** OpenD 是本机网关：任何非 loopback 的地址都拒绝（与宿主 EgressPort 同一条边界）。 */
export function assertFutuWebSocketUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Futu OpenD 地址不合法`);
  }
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    throw new Error(`Futu OpenD 只允许 ws:// 或 wss://（收到 ${url.protocol}）`);
  }
  if (!LOOPBACK.has(url.hostname)) {
    throw new Error(`Futu OpenD 只允许本机 loopback 主机（收到 ${url.hostname}）`);
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Futu OpenD 地址只允许协议、主机与端口');
  }
  return url;
}

async function bytesOf(data: unknown): Promise<Uint8Array | undefined> {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (typeof (data as { arrayBuffer?: unknown } | undefined)?.arrayBuffer === 'function') {
    const buffer = await (data as { arrayBuffer(): Promise<ArrayBuffer> }).arrayBuffer();
    return new Uint8Array(buffer);
  }
  return undefined;
}

function queueOf(): {
  push(bytes: Uint8Array): void;
  receive(): Promise<Uint8Array>;
  fail(error: Error): void;
} {
  const frames: Uint8Array[] = [];
  let waiter: { resolve(value: Uint8Array): void; reject(error: Error): void } | undefined;
  let failure: Error | undefined;
  return {
    push(bytes) {
      if (waiter !== undefined) {
        const one = waiter;
        waiter = undefined;
        const timer = (one as unknown as { timer?: ReturnType<typeof setTimeout> }).timer;
        if (timer !== undefined) clearTimeout(timer);
        one.resolve(bytes);
        return;
      }
      frames.push(bytes);
    },
    receive() {
      const queued = frames.shift();
      if (queued !== undefined) return Promise.resolve(queued);
      if (failure !== undefined) return Promise.reject(failure);
      return new Promise<Uint8Array>((resolve, reject) => {
        waiter = { resolve, reject };
        const timer = setTimeout(() => {
          waiter = undefined;
          reject(new Error('OpenD WebSocket 接收超时'));
        }, 10_000);
        (timer as unknown as { unref?: () => void }).unref?.();
        (waiter as unknown as { timer?: ReturnType<typeof setTimeout> }).timer = timer;
      });
    },
    fail(error) {
      failure = error;
      if (waiter !== undefined) {
        const one = waiter;
        waiter = undefined;
        const timer = (one as unknown as { timer?: ReturnType<typeof setTimeout> }).timer;
        if (timer !== undefined) clearTimeout(timer);
        one.reject(error);
      }
    },
  };
}

/** 运行时空闲时用 Node 的全局 WebSocket（与宿主 feed 的 ws 出站同一实现家族）。 */
export async function defaultFutuOpenWebSocket(raw: string): Promise<SocketLike> {
  const url = assertFutuWebSocketUrl(raw);
  const Impl = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
  if (Impl === undefined) throw new Error('当前运行时没有 WebSocket 实现');
  const ws = new Impl(url.toString());
  ws.binaryType = 'arraybuffer';
  const queue = queueOf();

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { reject(new Error('Futu OpenD 连接超时')); ws.close(); }, DEFAULT_TIMEOUT_MS);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('Futu OpenD WebSocket 连接失败'));
    }, { once: true });
  });

  let closed = false;
  ws.addEventListener('message', (event: MessageEvent) => {
    void bytesOf(event.data).then((bytes) => {
      if (bytes !== undefined) queue.push(bytes);
    }, () => undefined);
  });
  ws.addEventListener('close', () => {
    closed = true;
    queue.fail(new Error('OpenD WebSocket 已关闭'));
  });
  ws.addEventListener('error', () => {
    closed = true;
    queue.fail(new Error('OpenD WebSocket 错误'));
  });

  return {
    send(bytes) {
      if (closed) throw new Error('OpenD WebSocket 已关闭');
      ws.send(bytes as unknown as string);
    },
    receive: () => queue.receive(),
    close() {
      if (closed) return;
      closed = true;
      try { ws.close(); } catch { /* 已关闭 */ }
      queue.fail(new Error('OpenD WebSocket 已关闭'));
    },
  };
}

/** 把 `ExecutorScope.connect` 返回的 LiveSocket（事件回调式）适配成 SocketLike。 */
export async function liveSocketAsSocketLike(ws: LiveSocketLike): Promise<SocketLike> {
  const queue = queueOf();
  const readyState = (ws as unknown as { readyState?: number }).readyState;
  try {
    (ws as unknown as { binaryType?: string }).binaryType = 'arraybuffer';
  } catch { /* 只读或旧实现 */ }

  await new Promise<void>((resolve, reject) => {
    if (readyState === 1) {
      resolve();
      return;
    }
    const timer = setTimeout(() => { reject(new Error('Futu OpenD 连接超时')); ws.close(); }, DEFAULT_TIMEOUT_MS);
    ws.onopen = () => { clearTimeout(timer); resolve(); };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('Futu OpenD WebSocket 连接失败')); };
    ws.onclose = () => { clearTimeout(timer); reject(new Error('Futu OpenD WebSocket 已关闭')); };
  });

  let closed = false;
  ws.onmessage = (event) => {
    void bytesOf(event.data).then((bytes) => {
      if (bytes !== undefined) queue.push(bytes);
    }, () => undefined);
  };
  ws.onerror = () => { closed = true; queue.fail(new Error('OpenD WebSocket 错误')); };
  ws.onclose = () => { closed = true; queue.fail(new Error('OpenD WebSocket 已关闭')); };

  return {
    send(bytes) {
      if (closed) throw new Error('OpenD WebSocket 已关闭');
      ws.send(bytes as unknown as string);
    },
    receive: () => queue.receive(),
    close() {
      if (closed) return;
      closed = true;
      try { ws.close(); } catch { /* 已关闭 */ }
      queue.fail(new Error('OpenD WebSocket 已关闭'));
    },
  };
}

/** 用工作区注入的 `scope.connect`（已应用代理设置）造一个 SocketLike opener。 */
export function scopeSocketOpener(
  connect: (url: string) => Promise<LiveSocketLike>,
): FutuOpenWebSocket {
  return async (url) => {
    assertFutuWebSocketUrl(url);
    return await liveSocketAsSocketLike(await connect(url));
  };
}
