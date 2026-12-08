// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 出站请求的唯一入口：解析 Key → 过令牌闸 → 带上认证头 → 按状态码折成带码的异常。
 *
 * 状态码的语义在这里定死：`401` 是 Key 无效、`403` 是 Key 没有这个端点的权限
 * （Finnhub 的付费档端点）、`429` 是限流。三者混成一个「请求失败」会让界面本该
 * 分别显示「去配置 Key」「升级套餐」「稍后重试」的动作变成同一句话。
 *
 * @module dsh-invest-provider-finnhub/host/http
 */

import { BASE } from '../shared/descriptor.ts';
import { resolveKey, tokenHeaders, type FinnhubAuthOptions } from './auth.ts';
import type { TokenGate } from './gate.ts';

/** 出站 JSON 读的最小面；`EgressPort.fetchJson` 与 `DetailPorts.fetchJson` 都满足它。 */
export type FetchJsonLike = (
  url: string,
  init?: {
    readonly method?: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
  },
) => Promise<{ readonly status: number; readonly body: unknown }>;

/** 本包会折的失败种类。 */
export type FinnhubErrorCode =
  | 'missing-key'
  | 'unauthorized'
  | 'forbidden'
  | 'rate-limited'
  | 'upstream';

/** 带错误的码的异常；数据面按 `code` 折成客户端错误码。 */
export class FinnhubError extends Error {
  readonly code: FinnhubErrorCode;
  readonly status: number | undefined;

  constructor(code: FinnhubErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'FinnhubError';
    this.code = code;
    this.status = status;
  }
}

/**
 * 没有 Key 时的统一错误：提示去哪里填，而不只是一个空请求。
 * @returns `missing-key` 异常。
 */
export function tokenlessError(): FinnhubError {
  return new FinnhubError('missing-key', '缺少 FINNHUB_API_KEY：在设置里填，或写进工作区 .env。');
}

/** 一次出站读的入参（Key 已解析）。 */
export interface JsonRequestOptions {
  readonly fetch: FetchJsonLike;
  readonly url: string;
  readonly key: string;
  readonly gate?: TokenGate;
  readonly method?: 'GET' | 'POST';
  readonly body?: string;
}

/**
 * 同源出站读一次 JSON。
 * @param options - 出站面、完整 URL、Key 与令牌闸。
 * @returns 解析后的响应体。
 * @throws FinnhubError 非 2xx、限流或传输失败。
 */
export async function requestJson(options: JsonRequestOptions): Promise<unknown> {
  await options.gate?.take();
  let response: { readonly status: number; readonly body: unknown };
  const headers: Record<string, string> = { ...tokenHeaders(options.key) };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  try {
    response = await options.fetch(options.url, {
      ...(options.method === undefined ? {} : { method: options.method }),
      headers,
      ...(options.body === undefined ? {} : { body: options.body }),
    });
  } catch (error) {
    throw new FinnhubError(
      'upstream',
      `Finnhub 请求失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (response.status === 429) {
    throw new FinnhubError('rate-limited', 'Finnhub 限流（HTTP 429），请稍后再读。', 429);
  }
  if (response.status === 401) {
    throw new FinnhubError('unauthorized', 'Finnhub 拒绝了这个 Key（HTTP 401）。', 401);
  }
  if (response.status === 403) {
    throw new FinnhubError('forbidden', 'Finnhub 的 Key 没有这个端点的权限（HTTP 403）。', 403);
  }
  if (response.status < 200 || response.status >= 300) {
    throw new FinnhubError('upstream', `Finnhub 返回 HTTP ${response.status}。`, response.status);
  }
  return response.body;
}

/**
 * 解析 Key 再读一次：数据集、详情、目录这类「每次一个请求」的路径用它。
 * @param options - 出站面、完整 URL、宿主认证面与令牌闸。
 * @returns 响应体。
 */
export async function callFinnhub(options: {
  readonly fetch: FetchJsonLike;
  readonly url: string;
  readonly auth: FinnhubAuthOptions;
  readonly gate?: TokenGate;
  readonly supplied?: Readonly<Record<string, string>> | undefined;
  readonly method?: 'GET' | 'POST';
  readonly body?: string;
}): Promise<unknown> {
  const key = await resolveKey({ ...options.auth, supplied: options.supplied });
  if (key === undefined) throw tokenlessError();
  return await requestJson({
    fetch: options.fetch,
    url: options.url,
    key,
    ...(options.gate === undefined ? {} : { gate: options.gate }),
    ...(options.method === undefined ? {} : { method: options.method }),
    ...(options.body === undefined ? {} : { body: options.body }),
  });
}

/** 把异常折成数据面错误码。 */
export function classifyFinnhubError(
  error: unknown,
): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined {
  if (error instanceof FinnhubError) {
    if (error.code === 'rate-limited') return 'rate-limited';
    // 401/403 是「这把 Key 服务不了这个请求」：重试不会变好，换源才有用。
    if (error.code === 'unauthorized' || error.code === 'forbidden') return 'not-covered';
    return 'upstream-error';
  }
  if (error instanceof Error && /rate-limited/.test(error.message)) return 'rate-limited';
  return undefined;
}

/** 端点 origin（测试可换）。 */
export type BaseUrl = string | undefined;

/**
 * 拼一个端点 URL。
 * @param path - `/api/v1` 之后的路径。
 * @param params - query 参数。
 * @param base - origin；缺省 {@link BASE}。
 * @returns 完整 URL。
 */
export function endpoint(path: string, params: Readonly<Record<string, string>>, base?: BaseUrl): string {
  const url = new URL(`${base ?? BASE}${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}
