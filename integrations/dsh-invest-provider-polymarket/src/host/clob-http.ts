/**
 * CLOB HTTP 的最小客户端：拼 URL、L2 HMAC 头、可选 L1 头、JSON 解析。
 *
 * L2 签名原文严格是 `timestamp + METHOD + path + exact_body`，其中 **query string
 * 不参与签名**、body 必须是最终发出去的那串字节。因此这里先 `JSON.stringify`
 * 一次，同一个字符串既进 HMAC 又进 fetch。
 *
 * 证据（2026-12-22）：
 *  · https://docs.polymarket.com/getting-started/api.md#authentication
 *  · https://docs.polymarket.com/trading/manage-orders.md
 *  · github.com/Polymarket/clob-client-v2 `src/signing/hmac.ts`
 *
 * @module dsh-invest-provider-polymarket/host/clob-http
 */

import { createHmac } from 'node:crypto';
import { executionError } from './execution-error.ts';

/** 出站 fetch 的最小响应面（`EgressFetch` 的响应结构兼容）。 */
export interface ClobResponseLike {
  readonly status: number;
  text(): Promise<string>;
}

/** 出站 fetch（可直接传 EgressFetch）。 */
export type ClobFetch = (
  url: string,
  init?: { readonly method?: string; readonly headers?: Record<string, string>; readonly body?: string; readonly signal?: AbortSignal },
) => Promise<ClobResponseLike>;

/** L2 认证三元组 + signer 地址。 */
export interface ClobL2Credentials {
  readonly address: string;
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly passphrase: string;
}

/** 一次请求的结果（HTTP 错误不抛，由调用方映射）。 */
export interface ClobHttpResult {
  readonly status: number;
  readonly body: unknown;
  readonly text: string;
}

/** 一次请求。 */
export interface ClobRequestInput {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** 以 `/` 开头的路径；**不带** query，签名用的就是它。 */
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | boolean | undefined>>;
  readonly body?: unknown;
  readonly l2?: ClobL2Credentials;
  /** L1 头等额外头；与 L2 同时给时 L2 头覆盖同名键。 */
  readonly headers?: Readonly<Record<string, string>>;
  readonly now: () => number;
}

/** CLOB 主要路径。 */
export const CLOB_PATHS = {
  book: '/book',
  order: '/order',
  orders: '/orders',
  dataOrder: '/data/order',
  dataOrders: '/data/orders',
  dataTrades: '/data/trades',
  balanceAllowance: '/balance-allowance',
  balanceAllowanceUpdate: '/balance-allowance/update',
  authApiKey: '/auth/api-key',
  authDeriveApiKey: '/auth/derive-api-key',
  cancelAll: '/cancel-all',
} as const;

/**
 * CLOB 的 HMAC-SHA256 签名（base64url，保留 `=`）。
 *
 * secret 是 base64（或 base64url）文本；原始实现会先把它解码成字节，再以
 * `<timestamp><METHOD><path><body>` 为消息做 HMAC-SHA256。
 * @param secret - base64 / base64url 的 secret。
 * @param timestamp - Unix 秒。
 * @param method - 原样传入的方法（外部都是大写）。
 * @param path - 不带 query 的路径。
 * @param body - 实际发出去的序列化 body（可选）。
 * @returns base64url 签名。
 */
export function hmacSignature(
  secret: string,
  timestamp: number | string,
  method: string,
  path: string,
  body?: string,
): string {
  const normalized = secret.trim().replace(/-/g, '+').replace(/_/g, '/');
  if (normalized === '') throw executionError('unauthorized', 'polymarket-api-secret-missing');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const key = Buffer.from(padded, 'base64');
  if (key.length === 0) throw executionError('unauthorized', 'polymarket-api-secret-invalid');
  const message = `${String(timestamp)}${method}${path}${body ?? ''}`;
  const digest = createHmac('sha256', key).update(message, 'utf8').digest('base64');
  return digest.replace(/\+/g, '-').replace(/\//g, '_');
}

/**
 * 去掉 URL 里的 query / hash，只留签名用的 path。
 * @param pathOrUrl - 路径或 URL。
 * @returns 签名 path。
 */
export function signingPathOf(pathOrUrl: string): string {
  return pathOrUrl.split('#')[0]!.split('?')[0]!;
}

/**
 * 五个 `POLY_*` L2 请求头。
 * @param input - 凭据、请求与时间。
 * @returns 请求头。
 */
export function buildL2Headers(input: {
  readonly credentials: ClobL2Credentials;
  readonly timestamp: number;
  readonly method: string;
  readonly path: string;
  readonly body?: string;
}): Record<string, string> {
  const method = input.method.toUpperCase();
  return {
    POLY_ADDRESS: input.credentials.address,
    POLY_SIGNATURE: hmacSignature(
      input.credentials.apiSecret,
      input.timestamp,
      method,
      signingPathOf(input.path),
      input.body,
    ),
    POLY_TIMESTAMP: String(input.timestamp),
    POLY_API_KEY: input.credentials.apiKey,
    POLY_PASSPHRASE: input.credentials.passphrase,
  };
}

/**
 * 拼带 query 的 URL；query 参数按调用方给的顺序，值 undefined 的跳过。
 * @param base - origin。
 * @param path - 路径。
 * @param query - query 参数。
 * @returns 完整 URL。
 */
export function clobUrl(
  base: string,
  path: string,
  query?: Readonly<Record<string, string | number | boolean | undefined>>,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) params.append(key, String(value));
  }
  const suffix = params.toString();
  return `${base.replace(/\/+$/, '')}${path}${suffix === '' ? '' : `?${suffix}`}`;
}

// 错误体可能回显整个签名请求。只允许固定诊断，不能截取原文。
export function clobErrorMessage(body: unknown, _text: string, status: number): string {
  if (typeof body === 'object' && body !== null
    && (body as Record<string, unknown>)['error'] === 'not enough balance / allowance') {
    return 'not enough balance / allowance';
  }
  return 'HTTP ' + String(status);
}

/**
 * 发一次 CLOB 请求。HTTP 非 2xx **不抛** —— 调用方按上下文把它折成
 * unauthorized / rejected / venue-error；网络错误则抛出 `unknown`（请求可能已到）。
 * @param fetchImpl - 出站面。
 * @param base - CLOB origin。
 * @param input - 请求参数。
 * @returns 状态 + 已解析 body。
 */
export async function clobRequest(
  fetchImpl: ClobFetch,
  base: string,
  input: ClobRequestInput,
): Promise<ClobHttpResult> {
  const method = input.method.toUpperCase();
  const path = signingPathOf(input.path);
  const bodyText = input.body === undefined ? undefined : JSON.stringify(input.body);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(bodyText === undefined ? {} : { 'Content-Type': 'application/json' }),
    ...(input.headers ?? {}),
  };
  if (input.l2 !== undefined) {
    const timestamp = Math.floor(input.now() / 1000);
    Object.assign(headers, buildL2Headers({
      credentials: input.l2,
      timestamp,
      method,
      path,
      ...(bodyText === undefined ? {} : { body: bodyText }),
    }));
  }

  let response: ClobResponseLike;
  let text: string;
  try {
    response = await fetchImpl(clobUrl(base, path, input.query), {
      method,
      headers,
      ...(bodyText === undefined ? {} : { body: bodyText }),
    });
    text = await response.text();
  } catch {
    throw executionError('unknown', 'polymarket-request-failed');
  }

  let body: unknown;
  if (text.trim() !== '') {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = undefined;
    }
  }
  return { status: response.status, body, text };
}

/**
 * 把网络错误 / 非 2xx 折成封闭码（读路径用）。
 * @param result - 请求结果。
 * @param what - 读的是什么（诊断）。
 * @returns 抛出的错误。
 */
export function clobReadError(result: ClobHttpResult, what: string): never {
  const message = clobErrorMessage(result.body, result.text, result.status);
  if (result.status === 401 || result.status === 403) {
    throw executionError('unauthorized', `${what}: HTTP ${String(result.status)} ${message}`);
  }
  throw executionError('venue-error', `${what}: HTTP ${String(result.status)} ${message}`);
}
