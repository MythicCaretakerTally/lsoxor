// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * EIP-712 的通用哈希 / 签名：域分隔符、encodeType（含依赖排序）、hashStruct。
 *
 * 只覆盖 Polymarket 用到的字段类型（uint* / int* / address / bool / bytes* /
 * string / 结构体 / 数组），但按 EIP-712 的编码规则实现，便于用公开的
 * Ether Mail 向量交叉验证，而不是只给订单写一套特例。
 *
 * @module dsh-invest-provider-polymarket/host/crypto/eip712
 */

import {
  bytesToBigInt,
  bytesToHex,
  concatBytes,
  hexToBytes,
  uint256Bytes,
  utf8Bytes,
  type Bytes,
} from './bytes.ts';
import { keccak256 } from './keccak.ts';
import { signDigest, signatureToHex, signatureFromHex, recoverAddress } from './secp256k1.ts';

/** 一个 EIP-712 字段。 */
export interface Eip712Field {
  readonly name: string;
  readonly type: string;
}

/** 类型表。 */
export type Eip712Types = Readonly<Record<string, readonly Eip712Field[]>>;

/** EIP-712 域；字段是按 EIP-712 的顺序可选的子集。 */
export interface Eip712Domain {
  readonly name?: string;
  readonly version?: string;
  readonly chainId?: number | bigint | string;
  readonly verifyingContract?: string;
  readonly salt?: string;
}

/** 一份 typed data。 */
export interface Eip712TypedData {
  readonly domain: Eip712Domain;
  readonly types: Eip712Types;
  readonly primaryType: string;
  readonly message: Readonly<Record<string, unknown>>;
}

/** EIP712Domain 的五个标准字段，顺序固定。 */
const DOMAIN_FIELDS: readonly (Eip712Field & { readonly key: keyof Eip712Domain })[] = [
  { name: 'name', type: 'string', key: 'name' },
  { name: 'version', type: 'string', key: 'version' },
  { name: 'chainId', type: 'uint256', key: 'chainId' },
  { name: 'verifyingContract', type: 'address', key: 'verifyingContract' },
  { name: 'salt', type: 'bytes32', key: 'salt' },
];

/**
 * 规范化 Ethereum 地址（小写、带 0x）。接受不带 0x 的写法，但只认 20 字节。
 * @param text - 地址文本。
 * @returns 规范小写地址。
 */
export function normalizeAddress(text: string): string {
  const trimmed = text.trim();
  const body = trimmed.startsWith('0x') || trimmed.startsWith('0X') ? trimmed.slice(2) : trimmed;
  if (!/^[0-9a-fA-F]{40}$/.test(body)) throw new Error('address-invalid');
  return `0x${body.toLowerCase()}`;
}

function baseTypeOf(type: string): string {
  const at = type.lastIndexOf('[');
  return at === -1 ? type : type.slice(0, at);
}

function dependenciesOf(typeName: string, types: Eip712Types): string[] {
  const found = new Set<string>();
  const visit = (name: string): void => {
    const fields = types[name];
    if (fields === undefined) return;
    for (const field of fields) {
      const base = baseTypeOf(field.type);
      if (types[base] === undefined || found.has(base)) continue;
      found.add(base);
      visit(base);
    }
  };
  visit(typeName);
  return [...found].sort();
}

/**
 * EIP-712 的 encodeType：主类型在前，被引用的结构体按名称排序在后。
 * @param primaryType - 主类型名。
 * @param types - 类型表。
 * @returns 规范 type 字符串。
 */
export function encodeType(primaryType: string, types: Eip712Types): string {
  const fields = types[primaryType];
  if (fields === undefined) throw new Error(`eip712-type-missing:${primaryType}`);
  const encodeOne = (name: string): string =>
    `${name}(${types[name]!.map((field) => `${field.type} ${field.name}`).join(',')})`;
  return [primaryType, ...dependenciesOf(primaryType, types)].map(encodeOne).join('');
}

/** encodeType 的 keccak256。 */
export function typeHashOf(primaryType: string, types: Eip712Types): Bytes {
  return keccak256(utf8Bytes(encodeType(primaryType, types)));
}

function bigintOf(value: unknown, bits: number, signed: boolean): bigint {
  let parsed: bigint;
  if (typeof value === 'bigint') parsed = value;
  else if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isInteger(value)) throw new Error('eip712-integer-invalid');
    parsed = BigInt(value);
  } else if (typeof value === 'string') {
    const text = value.trim();
    if (!/^-?\d+$/.test(text)) throw new Error('eip712-integer-invalid');
    parsed = BigInt(text);
  } else {
    throw new Error('eip712-integer-invalid');
  }
  const limit = 1n << BigInt(bits);
  if (signed) {
    const half = limit >> 1n;
    if (parsed < -half || parsed >= half) throw new Error('eip712-integer-range');
    return parsed < 0n ? limit + parsed : parsed;
  }
  if (parsed < 0n || parsed >= limit) throw new Error('eip712-integer-range');
  return parsed;
}

function encodeField(type: string, value: unknown, types: Eip712Types): Bytes {
  if (type.endsWith(']')) {
    const at = type.lastIndexOf('[');
    const elementType = type.slice(0, at);
    if (!Array.isArray(value)) throw new Error(`eip712-array-invalid:${type}`);
    return keccak256(concatBytes(value.map((element) => encodeField(elementType, element, types))));
  }

  if (types[type] !== undefined) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`eip712-struct-invalid:${type}`);
    return hashStruct(type, value as Readonly<Record<string, unknown>>, types);
  }
  if (type === 'string') {
    if (typeof value !== 'string') throw new Error('eip712-string-invalid');
    return keccak256(utf8Bytes(value));
  }
  if (type === 'bytes') {
    if (typeof value !== 'string') throw new Error('eip712-bytes-invalid');
    return keccak256(hexToBytes(value));
  }
  if (type === 'address') {
    if (typeof value !== 'string') throw new Error('eip712-address-invalid');
    const body = normalizeAddress(value).slice(2);
    return uint256Bytes(BigInt(`0x${body}`));
  }
  if (type === 'bool') {
    if (typeof value !== 'boolean') throw new Error('eip712-bool-invalid');
    return uint256Bytes(value ? 1n : 0n);
  }
  const fixedBytes = /^bytes(\d+)$/.exec(type);
  if (fixedBytes !== null) {
    const size = Number(fixedBytes[1]);
    if (size < 1 || size > 32 || typeof value !== 'string') throw new Error('eip712-bytes-invalid');
    const bytes = hexToBytes(value);
    if (bytes.length !== size) throw new Error('eip712-bytes-size');
    const padded = new Uint8Array(32);
    padded.set(bytes);
    return padded;
  }
  const integer = /^(u?int)(\d+)$/.exec(type);
  if (integer !== null) {
    const bits = Number(integer[2]);
    if (!Number.isInteger(bits) || bits < 8 || bits > 256 || bits % 8 !== 0) throw new Error('eip712-integer-type');
    return uint256Bytes(bigintOf(value, bits, integer[1] === 'int'));
  }
  throw new Error(`eip712-type-unsupported:${type}`);
}

/**
 * hashStruct：对结构体做 `keccak256(typeHash ‖ encodeData(...))`。
 * @param primaryType - 结构体名。
 * @param data - 消息。
 * @param types - 类型表。
 * @returns 32 字节。
 */
export function hashStruct(
  primaryType: string,
  data: Readonly<Record<string, unknown>>,
  types: Eip712Types,
): Bytes {
  const fields = types[primaryType];
  if (fields === undefined) throw new Error(`eip712-type-missing:${primaryType}`);
  const parts: Bytes[] = [typeHashOf(primaryType, types)];
  for (const field of fields) {
    if (!(field.name in data)) throw new Error(`eip712-field-missing:${primaryType}.${field.name}`);
    parts.push(encodeField(field.type, data[field.name], types));
  }
  return keccak256(concatBytes(parts));
}

function domainTypeOf(domain: Eip712Domain): Eip712Types {
  const fields: Eip712Field[] = [];
  for (const field of DOMAIN_FIELDS) {
    if (domain[field.key] !== undefined) fields.push({ name: field.name, type: field.type });
  }
  if (fields.length === 0) throw new Error('eip712-domain-empty');
  return { EIP712Domain: fields };
}

/**
 * EIP-712 域分隔符。
 * @param domain - 域（只编码出现的标准字段）。
 * @returns 32 字节。
 */
export function domainSeparatorOf(domain: Eip712Domain): Bytes {
  const types = domainTypeOf(domain);
  const message: Record<string, unknown> = {};
  for (const field of DOMAIN_FIELDS) {
    const value = domain[field.key];
    if (value !== undefined) message[field.name] = value;
  }
  return hashStruct('EIP712Domain', message, types);
}

/**
 * `\x19\x01 ‖ domainSeparator ‖ hashStruct`。
 * @param typedData - 完整 typed data。
 * @returns 32 字节摘要。
 */
export function hashTypedData(typedData: Eip712TypedData): Bytes {
  return keccak256(concatBytes([
    new Uint8Array([0x19, 0x01]),
    domainSeparatorOf(typedData.domain),
    hashStruct(typedData.primaryType, typedData.message, typedData.types),
  ]));
}

/**
 * 对 typed data 签名（EIP-712）。
 * @param privateKey - 私钥标量。
 * @param typedData - typed data。
 * @returns 65 字节签名（0x + 130 hex）。
 */
export function signTypedData(privateKey: bigint, typedData: Eip712TypedData): string {
  return signatureToHex(signDigest(hashTypedData(typedData), privateKey));
}

/**
 * 从 typed data 签名恢复地址（验证用）。
 * @param typedData - typed data。
 * @param signature - 65 字节签名。
 * @returns 小写地址；签名无效时 undefined。
 */
export function recoverTypedDataAddress(typedData: Eip712TypedData, signature: string): string | undefined {
  const parsed = signatureFromHex(signature);
  if (parsed === undefined) return undefined;
  return recoverAddress(hashTypedData(typedData), parsed);
}

/** 字节工具再导出，订单模块用得到。 */
export { bytesToHex, hexToBytes, bytesToBigInt };
