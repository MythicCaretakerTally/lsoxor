// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 一个够用的原生 WebSocket 客户端。
 *
 * Kalshi 的 WebSocket 握手要带 `KALSHI-ACCESS-*` 请求头，而平台自带的全局
 * WebSocket 不能加自定义头；本包又声明「零运行期依赖」（`ws` 进不了 node_modules）。
 * 所以这里用 `node:https` 的 Upgrade 请求 + 最小 RFC 6455 帧编解码：
 *
 *  - 握手带任意请求头；
 *  - 只发 masked 文本/close/ping 帧，处理服务端 ping/pong/close 与分片；
 *  - 每 20 秒发一次 ping，10 秒收不到 pong 就判死（重连由执行器的 watch 负责）。
 *
 * 不协商 `permessage-deflate`：JSON 小消息的解压收益抵不上实现面。
 *
 * @module dsh-invest-provider-kalshi/host/websocket
 */

import { Buffer } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { Duplex } from 'node:stream';

/** 与 `LiveSocket` 同形；`onmessage.data` 是字符串或 Buffer。 */
export interface KalshiSocket {
  onopen: ((event?: unknown) => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event?: unknown) => void) | null;
  onclose: ((event?: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

/** 测试注入点：给定 URL 与请求头，返回已连接的 socket。 */
export type KalshiSocketFactory = (
  url: string,
  headers: Readonly<Record<string, string>>,
) => Promise<KalshiSocket>;

/** WebSocket 握手用的固定 GUID。 */
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** 单帧载荷上限（服务端消息不会接近它；防止坏帧把内存吃光）。 */
const MAX_FRAME_BYTES = 8 * 1024 * 1024;

/** 一条完整的 WebSocket 帧。 */
export interface WsFrame {
  readonly fin: boolean;
  readonly opcode: number;
  readonly payload: Buffer;
}

/**
 * 增量解析帧。传入字节块，吐出已经完整的帧。
 */
export class FrameReader {
  private buffer: Buffer = Buffer.alloc(0);

  /**
   * 压入一段字节。
   * @param chunk - 新到达的字节。
   * @returns 本次能解出的完整帧。
   */
  push(chunk: Buffer): WsFrame[] {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    const frames: WsFrame[] = [];
    for (;;) {
      if (this.buffer.length < 2) break;
      const first = this.buffer[0]!;
      const second = this.buffer[1]!;
      const fin = (first & 0x80) !== 0;
      const opcode = first & 0x0f;
      const masked = (second & 0x80) !== 0;
      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (this.buffer.length < 4) break;
        length = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (this.buffer.length < 10) break;
        const big = this.buffer.readBigUInt64BE(2);
        if (big > BigInt(MAX_FRAME_BYTES)) throw new Error('kalshi-ws-frame-too-large');
        length = Number(big);
        offset = 10;
      }
      if (length > MAX_FRAME_BYTES) throw new Error('kalshi-ws-frame-too-large');
      let mask: Buffer | undefined;
      if (masked) {
        if (this.buffer.length < offset + 4) break;
        mask = this.buffer.subarray(offset, offset + 4);
        offset += 4;
      }
      if (this.buffer.length < offset + length) break;
      const payload = Buffer.from(this.buffer.subarray(offset, offset + length));
      if (mask !== undefined) {
        for (let i = 0; i < payload.length; i += 1) payload[i] = payload[i]! ^ mask[i % 4]!;
      }
      this.buffer = this.buffer.subarray(offset + length);
      frames.push({ fin, opcode, payload });
    }
    return frames;
  }
}

/**
 * 编一帧客户端帧（总是 FIN + masked）。
 * @param opcode - 1 文本 / 2 二进制 / 8 close / 9 ping / 10 pong。
 * @param payload - 载荷。
 * @returns 待写入 socket 的字节。
 */
export function encodeClientFrame(opcode: number, payload: Uint8Array | string): Buffer {
  const data = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload);
  const mask = randomBytes(4);
  let header: Buffer;
  if (data.length < 126) {
    header = Buffer.alloc(6);
    header[1] = 0x80 | data.length;
  } else if (data.length <= 0xffff) {
    header = Buffer.alloc(8);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(data.length, 2);
  } else {
    header = Buffer.alloc(14);
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(data.length), 2);
  }
  header[0] = 0x80 | (opcode & 0x0f);
  const maskOffset = header.length - 4;
  mask.copy(header, maskOffset);
  const body = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i += 1) body[i] = data[i]! ^ mask[i % 4]!;
  return Buffer.concat([header, body]);
}

/** 可选的心跳参数（测试可缩短）。 */
export interface KalshiSocketOptions {
  readonly pingIntervalMs?: number;
  readonly pongTimeoutMs?: number;
  readonly handshakeTimeoutMs?: number;
}

/** 期望的 Sec-WebSocket-Accept。 */
function acceptOf(key: string): string {
  return createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');
}

/** 定时器 `unref`（类型在 DOM/Node 下不同，统一结构探测）。 */
function unref(handle: ReturnType<typeof setTimeout>): void {
  (handle as unknown as { unref?: () => void }).unref?.();
}

/**
 * 建一个带自定义握手头的 WebSocket。
 * @param url - `wss://…`（或测试用的 `ws://…`）。
 * @param headers - 握手头（含 Kalshi 认证头）。
 * @param options - 心跳/握手超时。
 * @returns 已升级的 socket。
 */
export function openKalshiSocket(
  url: string,
  headers: Readonly<Record<string, string>>,
  options: KalshiSocketOptions = {},
): Promise<KalshiSocket> {
  const target = new URL(url);
  const secure = target.protocol === 'wss:';
  if (!secure && target.protocol !== 'ws:') return Promise.reject(new Error('kalshi-ws-url-invalid'));
  const pingIntervalMs = options.pingIntervalMs ?? 20_000;
  const pongTimeoutMs = options.pongTimeoutMs ?? 10_000;
  const handshakeTimeoutMs = options.handshakeTimeoutMs ?? 15_000;
  const key = randomBytes(16).toString('base64');
  const expectedAccept = acceptOf(key);

  return new Promise<KalshiSocket>((resolve, reject) => {
    let settled = false;
    const fail = (message: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(handshakeTimer);
      reject(new Error(message));
    };
    const requestFn = secure ? httpsRequest : httpRequest;
    const req = requestFn({
      protocol: secure ? 'https:' : 'http:',
      hostname: target.hostname,
      port: target.port === '' ? undefined : Number(target.port),
      path: `${target.pathname}${target.search}`,
      method: 'GET',
      agent: false,
      headers: {
        ...headers,
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
      },
    });
    const handshakeTimer = setTimeout(() => {
      if (settled) return;
      fail('kalshi-ws-handshake-timeout');
      req.destroy();
    }, handshakeTimeoutMs);
    unref(handshakeTimer);
    req.on('response', (response) => {
      response.resume();
      fail(`kalshi-ws-handshake-failed: HTTP ${String(response.statusCode ?? 0)}`);
    });
    req.on('error', (error: Error) => {
      fail(`kalshi-ws-connect-failed: ${error.message}`);
    });
    req.on('upgrade', (response, socket, head) => {
      if (settled) {
        socket.destroy();
        return;
      }
      clearTimeout(handshakeTimer);
      if (response.statusCode !== 101) {
        socket.destroy();
        fail(`kalshi-ws-handshake-failed: HTTP ${String(response.statusCode ?? 0)}`);
        return;
      }
      const accept = response.headers['sec-websocket-accept'];
      if (typeof accept !== 'string' || accept !== expectedAccept) {
        socket.destroy();
        fail('kalshi-ws-handshake-invalid');
        return;
      }
      settled = true;
      resolve(socketOf(socket, head, pingIntervalMs, pongTimeoutMs));
    });
    req.end();
  });
}

/**
 * 把升级后的裸 socket 包成帧级 API。
 * @param socket - 升级后的连接。
 * @param head - 与 101 一起到达的首批字节。
 * @param pingIntervalMs - 主动 ping 的周期。
 * @param pongTimeoutMs - 等 pong 的超时。
 * @returns 客户端 socket。
 */
function socketOf(socket: Duplex, head: Buffer, pingIntervalMs: number, pongTimeoutMs: number): KalshiSocket {
  const reader = new FrameReader();
  let closed = false;
  let fragments: Buffer[] = [];
  let fragmentOpcode: number | undefined;
  let awaitingPong = false;
  let pongTimer: ReturnType<typeof setTimeout> | undefined;
  let pingTimer: ReturnType<typeof setInterval> | undefined;

  const api: KalshiSocket = {
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send(data: string) {
      if (closed) return;
      write(1, Buffer.from(data, 'utf8'));
    },
    close() {
      if (closed) return;
      write(8, Buffer.from([0x03, 0xe8]));
      socket.end();
      const timer = setTimeout(() => { finalize(); }, 500);
      unref(timer);
    },
  };

  const emitError = (error: unknown): void => {
    try { api.onerror?.(error); } catch { /* 观察者的异常不该打断连接清理 */ }
  };

  const clearTimers = (): void => {
    if (pongTimer !== undefined) { clearTimeout(pongTimer); pongTimer = undefined; }
    if (pingTimer !== undefined) { clearInterval(pingTimer); pingTimer = undefined; }
  };

  function finalize(): void {
    if (closed) return;
    closed = true;
    awaitingPong = false;
    clearTimers();
    try { socket.destroy(); } catch { /* 已经关了 */ }
    try { api.onclose?.({}); } catch { /* 同上 */ }
  }

  function write(opcode: number, payload: Uint8Array): void {
    try {
      socket.write(encodeClientFrame(opcode, payload), (error) => {
        if (error !== null && error !== undefined) {
          emitError(error);
          finalize();
        }
      });
    } catch (error) {
      emitError(error);
      finalize();
    }
  }

  function deliver(opcode: number, payload: Buffer): void {
    try {
      if (opcode === 1) api.onmessage?.({ data: payload.toString('utf8') });
      else if (opcode === 2) api.onmessage?.({ data: payload });
    } catch (error) {
      emitError(error);
    }
  }

  function onFrame(frame: WsFrame): void {
    const { fin, opcode, payload } = frame;
    if (opcode === 0x8) {
      // 关闭帧：回一个 close，然后收尾。
      if (!closed) write(8, payload.subarray(0, 125));
      finalize();
      return;
    }
    if (opcode === 0x9) {
      write(0xa, payload.subarray(0, 125));
      return;
    }
    if (opcode === 0xa) {
      awaitingPong = false;
      if (pongTimer !== undefined) { clearTimeout(pongTimer); pongTimer = undefined; }
      return;
    }
    if (opcode === 0x0) {
      if (fragmentOpcode === undefined) return;
      fragments.push(payload);
      if (!fin) return;
      const joined = Buffer.concat(fragments);
      const op = fragmentOpcode;
      fragments = [];
      fragmentOpcode = undefined;
      deliver(op, joined);
      return;
    }
    if (opcode === 1 || opcode === 2) {
      if (fin) {
        deliver(opcode, payload);
        return;
      }
      fragmentOpcode = opcode;
      fragments = [payload];
      return;
    }
    // 未知 opcode 忽略（保留位/扩展帧）。
  }

  socket.on('data', (chunk: Buffer) => {
    let frames: WsFrame[];
    try {
      frames = reader.push(chunk);
    } catch (error) {
      emitError(error);
      finalize();
      return;
    }
    for (const frame of frames) {
      if (closed) break;
      onFrame(frame);
    }
  });
  socket.on('error', (error: Error) => {
    emitError(error);
    finalize();
  });
  socket.on('end', () => { finalize(); });
  socket.on('close', () => { finalize(); });

  pingTimer = setInterval(() => {
    if (closed || awaitingPong) return;
    awaitingPong = true;
    write(0x9, Buffer.from('heartbeat'));
    pongTimer = setTimeout(() => {
      if (closed) return;
      emitError(new Error('kalshi-ws-heartbeat-timeout'));
      finalize();
    }, pongTimeoutMs);
    unref(pongTimer);
  }, pingIntervalMs);
  if (typeof pingTimer === 'object' && pingTimer !== null) {
    const handle = pingTimer as unknown as { unref?: () => void };
    handle.unref?.();
  }

  // 握手 101 与首批数据帧可能一起到；先接上回调再投喂，别丢 head。
  if (head.length > 0) {
    let frames: WsFrame[];
    try {
      frames = reader.push(head);
    } catch (error) {
      emitError(error);
      finalize();
      frames = [];
    }
    for (const frame of frames) onFrame(frame);
  }
  // 调用方拿到对象后才会挂回调；下一拍触发 onopen（连接已经建立）。
  const openTimer = setTimeout(() => {
    if (closed) return;
    try { api.onopen?.({}); } catch (error) { emitError(error); }
  }, 0);
  unref(openTimer);

  return api;
}
