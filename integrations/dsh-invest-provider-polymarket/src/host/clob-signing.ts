/**
 * Polymarket CLOB 的两套 EIP-712 载荷：L1 `ClobAuth` 与订单 `Order`。
 *
 * 2026-12 的 CLOB v2 订单结构是 11 个字段（salt / maker / signer / tokenId /
 * makerAmount / takerAmount / side / signatureType / timestamp / metadata /
 * builder）——**不包括** `expiration`（它在 POST /order 的 wire body 里，不参与签名）。
 * 域版本：CTF 标准/负风险 `2`，Polymarket Protocol V2 订单簿 `3`。
 *
 * 证据（官方，2026-12-22 读取）：
 *  · https://docs.polymarket.com/trading/place-orders.md
 *  · https://docs.polymarket.com/getting-started/api.md#authentication
 *  · https://github.com/Polymarket/clob-client-v2（`exchangeOrderBuilderV2.ts`）
 *
 * @module dsh-invest-provider-polymarket/host/clob-signing
 */

import {
  domainSeparatorOf,
  hashStruct,
  hashTypedData,
  normalizeAddress,
  signTypedData,
  type Eip712Domain,
  type Eip712Types,
  type Eip712TypedData,
} from './crypto/eip712.ts';
import { bytesToHex, concatBytes, hexToBytes, utf8Bytes } from './crypto/bytes.ts';
import { addressOfPrivateKey, privateKeyScalarOf } from './crypto/secp256k1.ts';

/** Polygon 主网 chain id。 */
export const POLYMARKET_CHAIN_ID = 137;
/** CLOB L1 认证的域。 */
export const CLOB_AUTH_DOMAIN_NAME = 'ClobAuthDomain';
export const CLOB_AUTH_DOMAIN_VERSION = '1';
export const CLOB_AUTH_MESSAGE = 'This message attests that I control the given wallet';
/** 订单 EIP-712 的域名称。 */
export const EXCHANGE_DOMAIN_NAME = 'Polymarket CTF Exchange';
/** CLOB v2 的 Exchange 地址（`version: "2"` 的标准 CTF 市场）。 */
export const EXCHANGE_STANDARD_V2 = '0xE111180000d2663C0091e4f400237545B87B996B';
/** CLOB v2 的负风险 Exchange 地址（CTF `neg_risk: true`）。 */
export const EXCHANGE_NEG_RISK_V2 = '0xe2222d279d744050d28e00520010520000310F59';
/** Polymarket Protocol V2 的 ExchangeV3 地址（订单簿 `version: "v2"`）。 */
export const EXCHANGE_V3 = '0xe3333700cA9d93003F00f0F71f8515005F6c00Aa';
/** bytes32 零值。 */
export const ZERO_BYTES32 = '0x0000000000000000000000000000000000000000000000000000000000000000';

/** 钱包签名类型（2026-12 文档）。 */
export const POLYMARKET_SIGNATURE_TYPE = {
  EOA: 0,
  PROXY: 1,
  SAFE: 2,
  DEPOSIT_WALLET: 3,
} as const;

/** 签名类型取值的联合。 */
export type PolymarketSignatureType = 0 | 1 | 2 | 3;

/** ClobAuth 类型表。 */
export const CLOB_AUTH_TYPES: Eip712Types = {
  ClobAuth: [
    { name: 'address', type: 'address' },
    { name: 'timestamp', type: 'string' },
    { name: 'nonce', type: 'uint256' },
    { name: 'message', type: 'string' },
  ],
};

/** CLOB v2 的 Order 字段（顺序就是 typehash 里的顺序）。 */
export const ORDER_FIELDS = [
  { name: 'salt', type: 'uint256' },
  { name: 'maker', type: 'address' },
  { name: 'signer', type: 'address' },
  { name: 'tokenId', type: 'uint256' },
  { name: 'makerAmount', type: 'uint256' },
  { name: 'takerAmount', type: 'uint256' },
  { name: 'side', type: 'uint8' },
  { name: 'signatureType', type: 'uint8' },
  { name: 'timestamp', type: 'uint256' },
  { name: 'metadata', type: 'bytes32' },
  { name: 'builder', type: 'bytes32' },
] as const;

/** 订单 type 字符串（ERC-7739 包装也要原样带上它）。 */
export const ORDER_TYPE_STRING = `Order(${ORDER_FIELDS.map((field) => `${field.type} ${field.name}`).join(',')})`;

/** TypedDataSign 类型表（Deposit Wallet 的 ERC-7739 包装）。 */
export const TYPED_DATA_SIGN_TYPES: Eip712Types = {
  TypedDataSign: [
    { name: 'contents', type: 'Order' },
    { name: 'name', type: 'string' },
    { name: 'version', type: 'string' },
    { name: 'chainId', type: 'uint256' },
    { name: 'verifyingContract', type: 'address' },
    { name: 'salt', type: 'bytes32' },
  ],
  Order: ORDER_FIELDS,
};

/** 一份订单的签名输入。 */
export interface PolymarketOrderFields {
  readonly salt: string;
  readonly maker: string;
  readonly signer: string;
  readonly tokenId: string;
  readonly makerAmount: string;
  readonly takerAmount: string;
  readonly side: 'buy' | 'sell';
  readonly signatureType: PolymarketSignatureType;
  readonly timestamp: string;
  readonly metadata?: string;
  readonly builder?: string;
}

/** 一个订单域的参数。 */
export interface PolymarketExchangeDomain {
  readonly version: '2' | '3';
  readonly verifyingContract: string;
  readonly chainId?: number;
}

/**
 * 根据订单簿的 `version` / `neg_risk` 选择签名域。
 *
 * Protocol V2 的订单簿（`version: "v2"`）一律走 ExchangeV3 与域版本 3；
 * CTF 订单簿用域版本 2，`neg_risk` 决定标准还是负风险 Exchange。
 * @param input - 订单簿上的版本与 neg_risk。
 * @returns 域参数。
 */
export function exchangeDomainOf(input: {
  readonly bookVersion?: string;
  readonly negRisk?: boolean;
}): PolymarketExchangeDomain {
  if (input.bookVersion === 'v2') return { version: '3', verifyingContract: EXCHANGE_V3 };
  return {
    version: '2',
    verifyingContract: input.negRisk === true ? EXCHANGE_NEG_RISK_V2 : EXCHANGE_STANDARD_V2,
  };
}

/** 订单 typed data。 */
export function orderTypedData(
  order: PolymarketOrderFields,
  exchange: PolymarketExchangeDomain,
): Eip712TypedData {
  const domain: Eip712Domain = {
    name: EXCHANGE_DOMAIN_NAME,
    version: exchange.version,
    chainId: exchange.chainId ?? POLYMARKET_CHAIN_ID,
    verifyingContract: normalizeAddress(exchange.verifyingContract),
  };
  return {
    domain,
    types: { Order: ORDER_FIELDS },
    primaryType: 'Order',
    message: {
      salt: order.salt,
      maker: normalizeAddress(order.maker),
      signer: normalizeAddress(order.signer),
      tokenId: order.tokenId,
      makerAmount: order.makerAmount,
      takerAmount: order.takerAmount,
      side: order.side === 'buy' ? 0 : 1,
      signatureType: order.signatureType,
      timestamp: order.timestamp,
      metadata: order.metadata ?? ZERO_BYTES32,
      builder: order.builder ?? ZERO_BYTES32,
    },
  };
}

/** 订单摘要。 */
export function orderDigest(order: PolymarketOrderFields, exchange: PolymarketExchangeDomain): string {
  return bytesToHex(hashTypedData(orderTypedData(order, exchange)));
}

/** ClobAuth typed data（L1）。 */
export function clobAuthTypedData(input: {
  readonly address: string;
  readonly timestamp: string | number;
  readonly nonce: number | string | bigint;
  readonly chainId?: number;
}): Eip712TypedData {
  return {
    domain: {
      name: CLOB_AUTH_DOMAIN_NAME,
      version: CLOB_AUTH_DOMAIN_VERSION,
      chainId: input.chainId ?? POLYMARKET_CHAIN_ID,
    },
    types: CLOB_AUTH_TYPES,
    primaryType: 'ClobAuth',
    message: {
      address: normalizeAddress(input.address),
      timestamp: String(input.timestamp),
      nonce: input.nonce,
      message: CLOB_AUTH_MESSAGE,
    },
  };
}

/**
 * 给一次 L1 认证签名（真实 EIP-712 签名）。
 * @param input - 私钥、地址、时间戳、nonce 与 chain。
 * @returns 65 字节签名 hex。
 */
export function signClobAuth(input: {
  readonly privateKey: string;
  readonly address?: string;
  readonly timestamp: number | string;
  readonly nonce: number | string;
  readonly chainId?: number;
}): { readonly address: string; readonly signature: string } {
  const scalar = privateKeyScalarOf(input.privateKey);
  const address = input.address === undefined
    ? addressOfPrivateKey(scalar)
    : normalizeAddress(input.address);
  const typed = clobAuthTypedData({
    address,
    timestamp: input.timestamp,
    nonce: input.nonce,
    ...(input.chainId === undefined ? {} : { chainId: input.chainId }),
  });
  return { address, signature: signTypedData(scalar, typed) };
}

function wrapperSignature(
  order: PolymarketOrderFields,
  exchange: PolymarketExchangeDomain,
  scalar: bigint,
): string {
  const chainId = exchange.chainId ?? POLYMARKET_CHAIN_ID;
  const typed = orderTypedData(order, exchange);
  const innerTyped: Eip712TypedData = {
    domain: typed.domain,
    types: TYPED_DATA_SIGN_TYPES,
    primaryType: 'TypedDataSign',
    message: {
      contents: typed.message,
      name: 'DepositWallet',
      version: '1',
      chainId,
      verifyingContract: normalizeAddress(order.signer),
      salt: ZERO_BYTES32,
    },
  };
  const innerSignature = signTypedData(scalar, innerTyped);
  const appDomainSeparator = domainSeparatorOf(typed.domain);
  const contentsHash = hashStruct('Order', typed.message, { Order: ORDER_FIELDS });
  const typeBytes = utf8Bytes(ORDER_TYPE_STRING);
  const length = new Uint8Array([(typeBytes.length >> 8) & 0xff, typeBytes.length & 0xff]);
  return bytesToHex(concatBytes([
    hexToBytes(innerSignature),
    appDomainSeparator,
    contentsHash,
    typeBytes,
    length,
  ]));
}

/**
 * 给一份 CLOB v2 订单签名。
 *
 * EOA / Proxy / Safe 直接对 Exchange Order 签；Deposit Wallet（`signatureType: 3`）
 * 按官方文档做 ERC-7739 `TypedDataSign` 包装（innerSig ‖ appDomainSep ‖
 * contentsHash ‖ typeString ‖ uint16(len)）。不是 stub，也不会把类型 3 当 EOA 签。
 * @param order - 订单字段。
 * @param exchange - 域。
 * @param privateKey - 私钥。
 * @returns 65 字节或包装后的签名 hex。
 */
export function signOrder(
  order: PolymarketOrderFields,
  exchange: PolymarketExchangeDomain,
  privateKey: string,
): string {
  const scalar = privateKeyScalarOf(privateKey);
  if (order.signatureType === POLYMARKET_SIGNATURE_TYPE.DEPOSIT_WALLET) {
    return wrapperSignature(order, exchange, scalar);
  }
  return signTypedData(scalar, orderTypedData(order, exchange));
}
