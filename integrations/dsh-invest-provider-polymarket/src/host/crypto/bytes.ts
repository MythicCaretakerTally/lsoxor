/**
 * 十六进制 / UTF-8 / 大整数之间的最小转换集。
 *
 * 加密原语只认 `Uint8Array`；这一层不碰密钥内容，也不做 `Buffer` 之类的
 * 宿主类型假设，方便同一份实现被单测直接调用。
 *
 * @module dsh-invest-provider-polymarket/host/crypto/bytes
 */

/** 字节串。 */
export type Bytes = Uint8Array;

const HEX = /^[0-9a-fA-F]*$/;

/**
 * 十六进制 → 字节。`0x` 前缀可有可无。
 * @param input - 十六进制文本。
 * @returns 字节。
 */
export function hexToBytes(input: string): Bytes {
  const text = input.startsWith('0x') || input.startsWith('0X') ? input.slice(2) : input;
  if (text.length % 2 !== 0 || !HEX.test(text)) throw new Error('hex-invalid');
  const out = new Uint8Array(text.length / 2);
  for (let index = 0; index < out.length; index += 1) {
    out[index] = Number.parseInt(text.slice(index * 2, index * 2 + 2), 16);
  }
  return out;
}

/**
 * 字节 → 小写十六进制。
 * @param bytes - 字节。
 * @param prefix - 是否带 `0x`。
 * @returns 十六进制文本。
 */
export function bytesToHex(bytes: Bytes, prefix = true): string {
  let text = '';
  for (const byte of bytes) text += byte.toString(16).padStart(2, '0');
  return prefix ? `0x${text}` : text;
}

/** UTF-8 编码。 */
export function utf8Bytes(text: string): Bytes {
  return new TextEncoder().encode(text);
}

/** 拼接字节串。 */
export function concatBytes(parts: readonly Bytes[]): Bytes {
  const size = parts.reduce((total, part) => total + part.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * 32 字节大端整数（无符号）。
 * @param value - 0 ≤ value < 2^256。
 * @returns 32 字节。
 */
export function uint256Bytes(value: bigint): Bytes {
  if (value < 0n || value >= 1n << 256n) throw new Error('uint256-out-of-range');
  const out = new Uint8Array(32);
  let rest = value;
  for (let index = 31; index >= 0; index -= 1) {
    out[index] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return out;
}

/** 32 字节大端整数 → bigint。 */
export function bytesToBigInt(bytes: Bytes): bigint {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  return value;
}
