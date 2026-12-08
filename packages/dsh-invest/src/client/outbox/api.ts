// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest/outbox` 的浏览器客户端。
 *
 * 三个方法只做「发请求 + 把 `{code,message}` 与网络错误折成同一个结果形状」；
 * 缓存、乐观更新与 toast 在 store 里。
 *
 * @module dsh-invest/client/outbox/api
 */

import { isOutboxMessage, type OutboxListResult, type OutboxMessage, type OutboxMessageInput, type OutboxReadResult } from '../../shared/invest/outbox.ts';
import { withSessionHeader } from '../session.ts';
import { errorCodeOf, errorMessageOf, jsonOf } from '../wire.ts';

/** 失败。 */
export interface OutboxApiFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

/** 成功。 */
export interface OutboxApiSuccess<T> {
  readonly ok: true;
  readonly value: T;
}

/** 结果。 */
export type OutboxApiResult<T> = OutboxApiSuccess<T> | OutboxApiFailure;

/** 客户端面。 */
export interface OutboxApi {
  list(limit?: number): Promise<OutboxApiResult<OutboxListResult>>;
  push(input: OutboxMessageInput): Promise<OutboxApiResult<OutboxMessage>>;
  markRead(input: { readonly ids: readonly string[] } | { readonly all: true }): Promise<OutboxApiResult<OutboxReadResult>>;
}

/** 一次 fetch 的最小契约（测试注入）。 */
export type OutboxFetch = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** 构造参数。 */
export interface CreateOutboxApiOptions {
  readonly fetchImpl?: OutboxFetch;
  readonly basePath?: string;
  readonly timeoutMs?: number;
}

function messageOf(value: unknown): OutboxMessage | undefined {
  return isOutboxMessage(value) ? value : undefined;
}

/**
 * 造一个客户端。
 * @param options - 请求实现与超时。
 * @returns 客户端面。
 */
export function createOutboxApi(options: CreateOutboxApiOptions = {}): OutboxApi {
  const doFetch: OutboxFetch = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const base = options.basePath ?? '/dsh-invest/outbox';
  const timeoutMs = options.timeoutMs ?? 10_000;

  const call = async (
    path: string,
    init: { readonly method?: string; readonly body?: unknown } = {},
  ): Promise<OutboxApiResult<Record<string, unknown>>> => {
    let response: { ok: boolean; status: number; json(): Promise<unknown> };
    try {
      response = await doFetch(`${base}${path}`, {
        method: init.method ?? 'GET',
        headers: withSessionHeader(init.body === undefined ? { accept: 'application/json' } : {
          accept: 'application/json',
          'content-type': 'application/json',
        }),
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      return {
        ok: false,
        code: 'network',
        message: error instanceof Error ? error.message : String(error),
      };
    }
    const body = await jsonOf(response);
    if (response.ok && body !== null) return { ok: true, value: body };
    return {
      ok: false,
      code: errorCodeOf(body) ?? `http-${String(response.status)}`,
      message: errorMessageOf(body) ?? `HTTP ${String(response.status)}`,
    };
  };

  return {
    async list(limit = 300) {
      const result = await call(`?limit=${String(limit)}`);
      if (!result.ok) return result;
      const raw = result.value['items'];
      const items = Array.isArray(raw)
        ? raw.map(messageOf).filter((one): one is OutboxMessage => one !== undefined)
        : [];
      const unread = typeof result.value['unread'] === 'number' ? result.value['unread'] : items.filter((one) => one.readAt === undefined).length;
      return { ok: true, value: { items, unread } };
    },

    async push(input) {
      const result = await call('', { method: 'POST', body: input });
      if (!result.ok) return result;
      const item = messageOf(result.value['item']);
      return item === undefined
        ? { ok: false, code: 'bad-response', message: '响应缺少 item' }
        : { ok: true, value: item };
    },

    async markRead(input) {
      const result = await call('/read', {
        method: 'POST',
        body: 'all' in input ? { all: true } : { ids: input.ids },
      });
      if (!result.ok) return result;
      const updated = typeof result.value['updated'] === 'number' ? result.value['updated'] : 0;
      const unread = typeof result.value['unread'] === 'number' ? result.value['unread'] : 0;
      return { ok: true, value: { updated, unread } };
    },
  };
}
