// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 纯 TypeScript 的 Keccak-256（Ethereum 用的原始 Keccak，不是 NIST SHA3-256）。
 *
 * 仓库没有加密依赖，而 EIP-712 / 地址派生 / 订单哈希都只认这一个哈希。
 * 算法就是 Keccak-f[1600]：rate 136、padding 0x01…0x80、24 轮；
 * 已知向量（`keccak256("")` 等）在 `tests/crypto.spec.ts` 里钉住。
 *
 * @module dsh-invest-provider-polymarket/host/crypto/keccak
 */

import type { Bytes } from './bytes.ts';
import { bytesToHex, utf8Bytes } from './bytes.ts';

const RATE = 136;
const MASK = (1n << 64n) - 1n;

/** 旋转常量 `ROT[x][y]`（Keccak 规范表）。 */
const ROT: readonly (readonly number[])[] = [
  [0, 36, 3, 41, 18],
  [1, 44, 10, 45, 2],
  [62, 6, 43, 15, 61],
  [28, 55, 25, 21, 56],
  [27, 20, 39, 8, 14],
];

/** 24 轮轮常量。 */
const RC: readonly bigint[] = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

function rotl(value: bigint, shift: number): bigint {
  if (shift === 0) return value & MASK;
  return ((value << BigInt(shift)) | (value >> BigInt(64 - shift))) & MASK;
}

/** Keccak-f[1600] 置换，原地修改 25 条 lane。 */
function permute(state: bigint[]): void {
  for (let round = 0; round < 24; round += 1) {
    const columns: bigint[] = new Array<bigint>(5).fill(0n);
    for (let x = 0; x < 5; x += 1) {
      columns[x] = state[x]! ^ state[x + 5]! ^ state[x + 10]! ^ state[x + 15]! ^ state[x + 20]!;
    }
    const deltas: bigint[] = new Array<bigint>(5).fill(0n);
    for (let x = 0; x < 5; x += 1) {
      deltas[x] = columns[(x + 4) % 5]! ^ rotl(columns[(x + 1) % 5]!, 1);
    }
    for (let x = 0; x < 5; x += 1) {
      for (let y = 0; y < 5; y += 1) {
        state[x + 5 * y] = state[x + 5 * y]! ^ deltas[x]!;
      }
    }

    const moved: bigint[] = new Array<bigint>(25).fill(0n);
    for (let x = 0; x < 5; x += 1) {
      for (let y = 0; y < 5; y += 1) {
        const nextX = y;
        const nextY = (2 * x + 3 * y) % 5;
        moved[nextX + 5 * nextY] = rotl(state[x + 5 * y]!, ROT[x]![y]!);
      }
    }

    for (let x = 0; x < 5; x += 1) {
      for (let y = 0; y < 5; y += 1) {
        const index = x + 5 * y;
        state[index] = moved[index]!
          ^ (~moved[(x + 1) % 5 + 5 * y]! & moved[(x + 2) % 5 + 5 * y]!);
      }
    }
    state[0] = state[0]! ^ RC[round]!;
  }
}

/**
 * Keccak-256。
 * @param input - 待哈希字节。
 * @returns 32 字节摘要。
 */
export function keccak256(input: Bytes): Bytes {
  const blocks = Math.floor((input.length + 1 + RATE - 1) / RATE);
  const padded = new Uint8Array(blocks * RATE);
  padded.set(input);
  padded[input.length] = padded[input.length]! ^ 0x01;
  padded[padded.length - 1] = padded[padded.length - 1]! ^ 0x80;

  const state: bigint[] = new Array<bigint>(25).fill(0n);
  for (let block = 0; block < blocks; block += 1) {
    const offset = block * RATE;
    for (let lane = 0; lane < RATE / 8; lane += 1) {
      let value = 0n;
      for (let byte = 7; byte >= 0; byte -= 1) {
        value = (value << 8n) | BigInt(padded[offset + lane * 8 + byte]!);
      }
      state[lane] = state[lane]! ^ value;
    }
    permute(state);
  }

  const out = new Uint8Array(32);
  for (let lane = 0; lane < 4; lane += 1) {
    let value = state[lane]!;
    for (let byte = 0; byte < 8; byte += 1) {
      out[lane * 8 + byte] = Number(value & 0xffn);
      value >>= 8n;
    }
  }
  return out;
}

/**
 * Keccak-256 的十六进制形式。
 * @param input - 字节或 UTF-8 文本。
 * @returns `0x` + 64 位十六进制。
 */
export function keccak256Hex(input: Bytes | string): string {
  return bytesToHex(keccak256(typeof input === 'string' ? utf8Bytes(input) : input));
}
