// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * WebSocket 帧：请求 20 字节头（sign 8 + cmd u32 + section u64 + body），
 * 响应 44 字节头（多 error i32 + errmsg 20）。见 docs/protocol.md。
 */

import { RESPONSE_HEADER_BYTES } from '../shared/descriptor.ts';

const SIGN = new TextEncoder().encode('ft-v1.0');

export function requestFrame(cmd: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(20 + body.length);
  out.set(SIGN, 0);
  const view = new DataView(out.buffer);
  view.setUint32(8, cmd, false);
  view.setBigUint64(12, 0n, false);
  out.set(body, 20);
  return out;
}

export interface ResponseFrame {
  readonly cmd: number;
  readonly error: number;
  readonly errmsg: string;
  readonly body: Uint8Array;
}

export function responseOf(bytes: Uint8Array): ResponseFrame {
  if (bytes.length < RESPONSE_HEADER_BYTES) throw new Error(`响应帧只有 ${bytes.length} 字节`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const cmd = view.getUint32(8, false);
  const error = view.getInt32(20, false);
  const errmsg = new TextDecoder().decode(bytes.subarray(24, 44)).replace(/\0/g, '');
  return { cmd, error, errmsg, body: bytes.subarray(RESPONSE_HEADER_BYTES) };
}

/** 测试与诊断用：造一个响应帧。 */
export function responseFrame(input: { cmd: number; body: Uint8Array; error?: number; errmsg?: string }): Uint8Array {
  const out = new Uint8Array(RESPONSE_HEADER_BYTES + input.body.length);
  out.set(SIGN, 0);
  const view = new DataView(out.buffer);
  view.setUint32(8, input.cmd, false);
  view.setInt32(20, input.error ?? 0, false);
  if (input.errmsg !== undefined) out.set(new TextEncoder().encode(input.errmsg).subarray(0, 20), 24);
  out.set(input.body, RESPONSE_HEADER_BYTES);
  return out;
}
