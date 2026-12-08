// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 长桥 OpenAPI 的请求签名(HMAC-SHA256)。
 *
 * 协议事实来自官方 SDK `longbridge/openapi` @ main 的
 * `rust/crates/httpclient/src/signature.rs` 与 `request.rs`。这里逐字复刻它的
 * 规范化字符串,因为签名错一个字符就只剩一句 401,而 401 不会告诉你是哪一段错了。
 *
 * 规范化字符串(空行与 `|` 都是协议的一部分,不要重排):
 *
 * ```text
 * METHOD|PATH|QUERY|authorization:{token}\nx-api-key:{key}\nx-timestamp:{ts}\n|authorization;x-api-key;x-timestamp|SHA1(body)
 * ```
 *
 * 再取 `HMAC-SHA256|<SHA1(上面这行)>` 作为 HMAC 的输入,密钥是 app secret;
 * 结果以十六进制写进 `X-Api-Signature`。query 是**原样发送**的那串(含编码),
 * 所以调用方必须先拼好 query 再签名 —— 见 `host/rest.ts`。
 *
 * @module dsh-invest-provider-longbridge/host/sign
 */

import { createHash, createHmac } from 'node:crypto';

/** 参与签名的请求头(顺序即协议顺序;Go SDK 的 `plainText` 也按这个顺序拼接)。 */
export const SIGNED_HEADERS = 'authorization;x-api-key;x-timestamp';

/** 签名的输入。 */
export interface SignatureInput {
  readonly method: string;
  /** URL 的 path 部分,例如 `/v1/trade/order`。 */
  readonly path: string;
  /** 已经编码好的 query(不含 `?`);没有时传空串。 */
  readonly query: string;
  readonly appKey: string;
  readonly appSecret: string;
  readonly accessToken: string;
  /** Unix **秒**(官方 SDK 的 `Timestamp` 是 `as_secs`)。 */
  readonly timestamp: number;
  /** 请求体原文;没有 body 时省略(注意与空串不同:空串也不该追加哈希)。 */
  readonly body?: string;
}

/** SHA1 的十六进制。 */
function sha1Hex(value: string): string {
  return createHash('sha1').update(value, 'utf8').digest('hex');
}

/**
 * 规范化字符串(签名前的第一层)。
 *
 * 导出它是为了让用例逐字钉住协议:签名函数的输出只能证明「同样的算法」,
 * 而协议错位通常发生在拼接顺序/换行上。
 * @param input - 签名输入。
 * @returns 第一层的规范化字符串。
 */
export function canonicalString(input: SignatureInput): string {
  const signedValues = `authorization:${input.accessToken}\n`
    + `x-api-key:${input.appKey}\n`
    + `x-timestamp:${String(input.timestamp)}\n`;
  let plain = `${input.method.toUpperCase()}|${input.path}|${input.query}|${signedValues}|${SIGNED_HEADERS}|`;
  if (input.body !== undefined && input.body !== '') plain += sha1Hex(input.body);
  return plain;
}

/**
 * 算出签名值(十六进制)。
 * @param input - 签名输入。
 * @returns 64 个十六进制字符。
 */
export function signatureOf(input: SignatureInput): string {
  const textToSign = `HMAC-SHA256|${sha1Hex(canonicalString(input))}`;
  return createHmac('sha256', input.appSecret).update(textToSign, 'utf8').digest('hex');
}

/**
 * 完整的 `X-Api-Signature` 头。
 * @param input - 签名输入。
 * @returns 网关认的整行头值。
 */
export function signatureHeader(input: SignatureInput): string {
  return `HMAC-SHA256 SignedHeaders=${SIGNED_HEADERS}, Signature=${signatureOf(input)}`;
}
