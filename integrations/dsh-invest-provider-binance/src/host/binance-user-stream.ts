// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance 用户数据流（listenKey）的共用接线。
 *
 * 现货与 USDⓈ-M 的流程一致：`POST` 取 listenKey → 建 WebSocket → 25 分钟续期 →
 * 断线按退避重连并重新取密钥。差别只有 REST 路径与 WebSocket 地址，由调用方传。
 *
 * 推送只报粗粒度的账户事件：消费方收到后去拉最新状态，不在推送里
 * 解析成交事实。
 *
 * @module dsh-invest-provider-binance/host/binance-user-stream
 */

import type { TradingAccount } from 'dsh-invest';
import type { BinanceCredentials } from './binance-rest.ts';

/** 与核心 `ExecutorAccountEvent` 同形的粗粒度事件。 */
export interface BinanceAccountEvent {
  readonly kind: 'account' | 'order';
  readonly at: number;
  readonly clientOrderId?: string;
}

/** 这条流只需要的最小 socket 面。 */
export interface BinanceSocket {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  close(): void;
}

export interface BinanceUserStreamOptions {
  readonly account: TradingAccount;
  readonly credentials: BinanceCredentials;
  readonly request: (
    account: TradingAccount,
    method: string,
    path: string,
    params?: Record<string, string>,
    credentials?: BinanceCredentials,
  ) => Promise<unknown>;
  /** `POST` / `PUT` listenKey 的路径。 */
  readonly listenPath: string;
  /** listenKey → WebSocket 地址。 */
  readonly wsUrlOf: (listenKey: string) => string;
  /** `PUT` 续期时的 query 参数；现货要带 `listenKey`，永续不用。 */
  readonly keepAliveParamsOf?: (listenKey: string) => Record<string, string>;
  /** 已解码的一帧 → 粗粒度事件；不关心就返回 undefined。 */
  readonly parse: (frame: Record<string, unknown>) => BinanceAccountEvent | undefined;
  readonly onEvent: (event: BinanceAccountEvent) => void;
  readonly connectOf?: (url: string) => BinanceSocket | Promise<BinanceSocket>;
  readonly keepAliveMs?: number;
}

const DEFAULT_KEEPALIVE_MS = 25 * 60_000;

function textOf(data: unknown): string | undefined {
  if (typeof data === 'string') return data;
  return data instanceof Uint8Array ? Buffer.from(data).toString('utf8') : undefined;
}

/** 订阅用户数据流；返回退订函数（幂等，可重复调用）。 */
export function watchBinanceUserStream(options: BinanceUserStreamOptions): () => void {
  const keepAliveMs = options.keepAliveMs ?? DEFAULT_KEEPALIVE_MS;
  let disposed = false;
  let socket: BinanceSocket | undefined;
  let keepAlive: ReturnType<typeof setInterval> | undefined;
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  let backoffMs = 1_000;
  let currentListenKey = '';

  const scheduleReconnect = (): void => {
    if (disposed || reconnect !== undefined) return;
    reconnect = setTimeout(() => {
      reconnect = undefined;
      void open();
    }, backoffMs);
    backoffMs = Math.min(backoffMs * 2, 30_000);
  };

  const open = async (): Promise<void> => {
    if (disposed) return;
    let listenKey: string;
    try {
      const body = await options.request(options.account, 'POST', options.listenPath, {}, options.credentials);
      const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
      const key = typeof record['listenKey'] === 'string' ? record['listenKey'] : '';
      if (key === '') throw new Error('listenKey missing');
      listenKey = key;
      currentListenKey = key;
    } catch {
      scheduleReconnect();
      return;
    }
    if (disposed) return;
    let connected: BinanceSocket;
    try {
      const factory = options.connectOf
        ?? ((url: string) => new WebSocket(url) as unknown as BinanceSocket);
      connected = await factory(options.wsUrlOf(listenKey));
    } catch {
      scheduleReconnect();
      return;
    }
    if (disposed) {
      try { connected.close(); } catch { /* 已断开 */ }
      return;
    }
    socket = connected;
    socket.onmessage = (event) => {
      const text = textOf(event.data);
      if (text === undefined || text === '') return;
      let frame: Record<string, unknown>;
      try {
        const parsed = JSON.parse(text) as unknown;
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
        frame = parsed as Record<string, unknown>;
      } catch {
        return;
      }
      if (frame['e'] === 'listenKeyExpired') {
        try { socket?.close(); } catch { /* 已断开 */ }
        return;
      }
      const parsed = options.parse(frame);
      if (parsed !== undefined) options.onEvent(parsed);
    };
    socket.onerror = () => { /* 交给 onclose 走同一条重连路径 */ };
    socket.onclose = () => {
      if (disposed) return;
      scheduleReconnect();
    };
    socket.onopen = () => {
      backoffMs = 1_000;
    };
    // 续期：币安要求 60 分钟内至少一次，25 分钟留了两倍余量。
    if (keepAlive === undefined) {
      keepAlive = setInterval(() => {
        const params = options.keepAliveParamsOf?.(currentListenKey) ?? {};
        void options.request(options.account, 'PUT', options.listenPath, params, options.credentials).catch(() => {
          /* 下一次续期再试 */
        });
      }, keepAliveMs);
      const handle = keepAlive as unknown as { unref?: () => void };
      try {
        if (typeof handle.unref === 'function') handle.unref();
      } catch { /* 假定时器 */ }
    }
  };

  void open();
  return () => {
    if (disposed) return;
    disposed = true;
    if (reconnect !== undefined) { clearTimeout(reconnect); reconnect = undefined; }
    if (keepAlive !== undefined) { clearInterval(keepAlive); keepAlive = undefined; }
    try { socket?.close(); } catch { /* 已断开 */ }
    socket = undefined;
  };
}
