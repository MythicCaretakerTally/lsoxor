// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * secp256k1 的最小实现：公钥派生、RFC6979 确定性 ECDSA、low-s 与公钥恢复。
 *
 * 用途只有一个：为 Polymarket 的 EIP-712 消息产出 **真实** 的 65 字节签名
 * `r || s || v`，且 v 由自己算出的 R 点偶数/奇数决定（不靠猜、不靠随机签名）。
 * 这里不引入 viem / ethers / noble；曲线运算与 RFC6979 都是 BigInt + node:crypto
 * 的 HMAC-SHA256。
 *
 * @module dsh-invest-provider-polymarket/host/crypto/secp256k1
 */

import { createHmac } from 'node:crypto';
import {
  bytesToBigInt,
  bytesToHex,
  concatBytes,
  hexToBytes,
  uint256Bytes,
  type Bytes,
} from './bytes.ts';
import { keccak256 } from './keccak.ts';

/** 曲线素数。 */
const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
/** 曲线阶。 */
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
/** 生成元。 */
const GX = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n;
const GY = 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n;

/** 仿射点。 */
export interface AffinePoint {
  readonly x: bigint;
  readonly y: bigint;
}

interface JacobianPoint {
  readonly x: bigint;
  readonly y: bigint;
  readonly z: bigint;
}

const INFINITY: JacobianPoint = { x: 0n, y: 1n, z: 0n };
const GENERATOR: AffinePoint = { x: GX, y: GY };

/** 一次 ECDSA 签名。 */
export interface EcdsaSignature {
  readonly r: bigint;
  readonly s: bigint;
  /** 恢复 id（0–3）；v 为 `27 + recoveryId`。 */
  readonly recoveryId: number;
  readonly v: number;
}

function mod(value: bigint, modulus: bigint): bigint {
  const result = value % modulus;
  return result >= 0n ? result : result + modulus;
}

function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n;
  let factor = mod(base, modulus);
  let power = exponent;
  while (power > 0n) {
    if ((power & 1n) === 1n) result = (result * factor) % modulus;
    factor = (factor * factor) % modulus;
    power >>= 1n;
  }
  return result;
}

function modInv(value: bigint, modulus: bigint): bigint {
  let oldR = modulus;
  let r = mod(value, modulus);
  let oldT = 0n;
  let t = 1n;
  while (r !== 0n) {
    const quotient = oldR / r;
    [oldR, r] = [r, oldR - quotient * r];
    [oldT, t] = [t, oldT - quotient * t];
  }
  if (oldR !== 1n) throw new Error('secp256k1-inverse-missing');
  return mod(oldT, modulus);
}

function jDouble(point: JacobianPoint): JacobianPoint {
  if (point.z === 0n || point.y === 0n) return INFINITY;
  const y2 = (point.y * point.y) % P;
  const s = (4n * point.x * y2) % P;
  const m = (3n * point.x * point.x) % P;
  const x = mod(m * m - 2n * s, P);
  const y = mod(m * (s - x) - 8n * y2 * y2, P);
  const z = (2n * point.y * point.z) % P;
  return { x, y, z };
}

function jAdd(left: JacobianPoint, right: JacobianPoint): JacobianPoint {
  if (left.z === 0n) return right;
  if (right.z === 0n) return left;
  const z1z1 = (left.z * left.z) % P;
  const z2z2 = (right.z * right.z) % P;
  const u1 = (left.x * z2z2) % P;
  const u2 = (right.x * z1z1) % P;
  const s1 = (left.y * z2z2 % P * right.z) % P;
  const s2 = (right.y * z1z1 % P * left.z) % P;
  if (u1 === u2) {
    if (s1 !== s2) return INFINITY;
    return jDouble(left);
  }
  const h = mod(u2 - u1, P);
  const r = mod(s2 - s1, P);
  const h2 = (h * h) % P;
  const h3 = (h2 * h) % P;
  const u1h2 = (u1 * h2) % P;
  const x = mod(r * r - h3 - 2n * u1h2, P);
  const y = mod(r * (u1h2 - x) - s1 * h3, P);
  const z = (h * left.z % P * right.z) % P;
  return { x, y, z };
}

function toJacobian(point: AffinePoint): JacobianPoint {
  return { x: mod(point.x, P), y: mod(point.y, P), z: 1n };
}

function toAffine(point: JacobianPoint): AffinePoint | undefined {
  if (point.z === 0n) return undefined;
  const zInv = modInv(point.z, P);
  const zInv2 = (zInv * zInv) % P;
  const zInv3 = (zInv2 * zInv) % P;
  return { x: mod(point.x * zInv2, P), y: mod(point.y * zInv3, P) };
}

function scalarMultiply(point: AffinePoint | JacobianPoint, scalar: bigint): AffinePoint | undefined {
  let factor: JacobianPoint = 'z' in point ? point : toJacobian(point);
  let acc: JacobianPoint = INFINITY;
  let k = mod(scalar, N);
  while (k > 0n) {
    if ((k & 1n) === 1n) acc = jAdd(acc, factor);
    factor = jDouble(factor);
    k >>= 1n;
  }
  return toAffine(acc);
}

function pointAdd(left: AffinePoint, right: AffinePoint): AffinePoint | undefined {
  return toAffine(jAdd(toJacobian(left), toJacobian(right)));
}

function pointNegate(point: AffinePoint): AffinePoint {
  return { x: point.x, y: mod(-point.y, P) };
}

/**
 * 私钥文本 → 标量。接受带或不带 `0x` 的 32 字节十六进制。
 * @param text - 私钥十六进制。
 * @returns 1 ≤ d < N。
 */
export function privateKeyScalarOf(text: string): bigint {
  const trimmed = text.trim();
  const hex = trimmed.startsWith('0x') || trimmed.startsWith('0X') ? trimmed.slice(2) : trimmed;
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error('secp256k1-private-key-invalid');
  const value = BigInt(`0x${hex}`);
  if (value <= 0n || value >= N) throw new Error('secp256k1-private-key-invalid');
  return value;
}

/** 私钥 → 公钥。 */
export function publicKeyOfPrivateKey(privateKey: bigint): AffinePoint {
  const point = scalarMultiply(GENERATOR, privateKey);
  if (point === undefined) throw new Error('secp256k1-public-key-invalid');
  return point;
}

/** 公钥 → Ethereum 地址（小写）。 */
export function addressOfPublicKey(point: AffinePoint): string {
  const bytes = concatBytes([uint256Bytes(point.x), uint256Bytes(point.y)]);
  return bytesToHex(keccak256(bytes).slice(12));
}

/** 私钥 → Ethereum 地址（小写）。 */
export function addressOfPrivateKey(privateKey: bigint): string {
  return addressOfPublicKey(publicKeyOfPrivateKey(privateKey));
}

function hmac(key: Bytes, ...parts: readonly Bytes[]): Bytes {
  const hash = createHmac('sha256', key);
  for (const part of parts) hash.update(part);
  return new Uint8Array(hash.digest());
}

function bitScalarOf(digest: Bytes): bigint {
  let value = bytesToBigInt(digest);
  if (value >= N) value -= N;
  return value;
}

/**
 * RFC6979 的确定性 nonce 序列（HMAC-SHA256）。
 * @param privateKey - 私钥标量。
 * @param digest - 32 字节摘要。
 * @returns 逐个候选 k（已过滤到 [1, N-1]）；签名失败时继续取下一个。
 */
function* rfc6979(privateKey: bigint, digest: Bytes): Generator<bigint> {
  const x = uint256Bytes(privateKey);
  const h1 = bitScalarOf(digest);
  let v: Bytes = new Uint8Array(32).fill(1);
  let k: Bytes = new Uint8Array(32).fill(0);
  const one = new Uint8Array([1]);
  const zero = new Uint8Array([0]);

  k = hmac(k, v, zero, x, uint256Bytes(h1));
  v = hmac(k, v);
  k = hmac(k, v, one, x, uint256Bytes(h1));
  v = hmac(k, v);

  for (;;) {
    v = hmac(k, v);
    const candidate = bytesToBigInt(v);
    const valid = candidate >= 1n && candidate < N;
    // 无论这个候选是否被接受，下一次候选都必须从 RFC6979 的下一步开始。
    k = hmac(k, v, zero);
    v = hmac(k, v);
    if (valid) yield candidate;
  }
}

/**
 * 对 32 字节摘要做 RFC6979 + low-s ECDSA 签名。
 * @param digest - 32 字节摘要。
 * @param privateKey - 私钥标量。
 * @returns r/s/recoveryId。
 */
export function signDigest(digest: Bytes, privateKey: bigint): EcdsaSignature {
  if (digest.length !== 32) throw new Error('secp256k1-digest-invalid');
  const z = bytesToBigInt(digest);
  for (const nonce of rfc6979(privateKey, digest)) {
    const point = scalarMultiply(GENERATOR, nonce);
    if (point === undefined) continue;
    const r = point.x % N;
    if (r === 0n) continue;
    let s = (modInv(nonce, N) * ((z + r * privateKey) % N)) % N;
    if (s === 0n) continue;
    let recoveryId = Number(point.y & 1n);
    if (point.x >= N) recoveryId += 2;
    if (s > N / 2n) {
      s = N - s;
      recoveryId ^= 1;
    }
    return { r, s, recoveryId, v: 27 + recoveryId };
  }
  throw new Error('secp256k1-sign-failed');
}

/**
 * 从签名恢复公钥。
 * @param digest - 32 字节摘要。
 * @param signature - r/s/recoveryId。
 * @returns 公钥；签名无效或 x 不在曲线上时 undefined。
 */
export function recoverPublicKey(digest: Bytes, signature: EcdsaSignature): AffinePoint | undefined {
  if (digest.length !== 32) return undefined;
  const { r, s, recoveryId } = signature;
  if (r <= 0n || r >= N || s <= 0n || s >= N) return undefined;
  if (recoveryId < 0 || recoveryId > 3) return undefined;
  const x = recoveryId >= 2 ? r + N : r;
  if (x >= P) return undefined;
  const ySquared = mod(x * x * x + 7n, P);
  let y = modPow(ySquared, (P + 1n) / 4n, P);
  if ((y * y) % P !== ySquared) return undefined;
  if (Number(y & 1n) !== (recoveryId & 1)) y = P - y;
  const rPoint: AffinePoint = { x, y };
  if (scalarMultiply(rPoint, N) !== undefined) return undefined;

  const e = bytesToBigInt(digest);
  const rInv = modInv(r, N);
  const sR = scalarMultiply(rPoint, s);
  if (sR === undefined) return undefined;
  const eG = scalarMultiply(GENERATOR, e % N);
  if (eG === undefined) return undefined;
  const sum = pointAdd(sR, pointNegate(eG));
  if (sum === undefined) return undefined;
  const recovered = scalarMultiply(sum, rInv);
  return recovered;
}

/**
 * 签名 → 65 字节 `r || s || v` 的十六进制。
 * @param signature - 签名。
 * @returns `0x` 开头的十六进制。
 */
export function signatureToHex(signature: EcdsaSignature): string {
  const bytes = concatBytes([
    uint256Bytes(signature.r),
    uint256Bytes(signature.s),
    new Uint8Array([signature.v]),
  ]);
  return bytesToHex(bytes);
}

/**
 * 恢复地址。
 * @param digest - 32 字节摘要。
 * @param signature - 签名。
 * @returns 小写地址；无效时 undefined。
 */
export function recoverAddress(digest: Bytes, signature: EcdsaSignature): string | undefined {
  const point = recoverPublicKey(digest, signature);
  return point === undefined ? undefined : addressOfPublicKey(point);
}

/** 65 字节签名 → EcdsaSignature；v 接受 27/28 或 0/1。 */
export function signatureFromHex(hex: string): EcdsaSignature | undefined {
  let bytes: Bytes;
  try {
    bytes = hexToBytes(hex);
  } catch {
    return undefined;
  }
  if (bytes.length !== 65) return undefined;
  const r = bytesToBigInt(bytes.slice(0, 32));
  const s = bytesToBigInt(bytes.slice(32, 64));
  const last = bytes[64]!;
  const recoveryId = last >= 27 ? last - 27 : last;
  return { r, s, recoveryId, v: 27 + recoveryId };
}

/**
 * 校验签名是否由私钥对应的地址给出。
 * @param digest - 摘要。
 * @param signature - 签名。
 * @param address - 期望地址（大小写不敏感）。
 * @returns 匹配时 true。
 */
export function verifyAddress(digest: Bytes, signature: EcdsaSignature, address: string): boolean {
  const recovered = recoverAddress(digest, signature);
  if (recovered === undefined) return false;
  const expected = address.trim().toLowerCase();
  return recovered.toLowerCase() === expected || `0x${recovered.toLowerCase()}` === expected;
}
