// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半的 HTTP 客户端:只碰本插件的 `/dsh-invest-viben/*`,不跨域。
 *
 * 每个方法都返回判别联合,而不是抛错:界面要能对**每一种**失败给出可断言的文案,
 * 而 `try/catch` 很容易把失败吞成「永远转圈」。
 *
 * @module dsh-invest-provider-viben/client/api
 */

import { DEFAULT_PAGE_SIZE } from '../shared/descriptor.ts';
import { ROUTES } from '../shared/routes.ts';
import type {
  VibenErrorPayload,
  VibenFeedKind,
  VibenFeedPayload,
  VibenHotPayload,
} from '../shared/wire.ts';

/** 一次请求的结果。 */
export type ApiResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: string; readonly status: number; readonly message?: string };

/** 客户端面(登录路由仍留在 host,浏览器半不再调用)。 */
export interface VibenApi {
  feed(kind: VibenFeedKind, options?: { cursor?: string; limit?: number; refresh?: boolean }): Promise<ApiResult<VibenFeedPayload>>;
  hot(): Promise<ApiResult<VibenHotPayload>>;
  /** 预取首页默认打开的几路数据(失败不影响任何界面状态)。 */
  preload(): void;
}

/** 把未知值收窄成普通对象(数组不算)。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** 一次请求的超时:卡住的请求必须变成「可重试的失败」,不能永远转圈。 */
const CLIENT_TIMEOUT_MS = 12_000;

/** 浏览器侧短缓存:宿主已经有 60s 的本地缓存,这里只负责把同一帧里的重复请求并掉。 */
const MEMO_MS = 15_000;

/** 一次响应的内部形状。 */
interface Envelope {
  readonly status: number;
  readonly body: unknown;
  readonly error?: string;
}

/** 发一次请求并解析 JSON。 */
async function call(fetcher: typeof fetch, url: string, init: RequestInit): Promise<Envelope> {
  let signal: AbortSignal | undefined;
  try {
    signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(CLIENT_TIMEOUT_MS)
      : undefined;
  } catch {
    signal = undefined;
  }
  try {
    const response = await fetcher(url, {
      ...init,
      ...(signal === undefined ? {} : { signal }),
      credentials: 'same-origin',
      headers: { accept: 'application/json', ...(init.headers ?? {}) },
    });
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      /*
       * 2xx 但不是 JSON:说明请求落到了别的处理链(例如 SPA 回退把 index.html
       * 当成 200 返回)。绝不能把它当成成功 —— 那会让面板把一个 undefined 当
       * 数据用,然后永远停在「正在读取」。
       */
      return { status: 502, body: { code: 'bad-json' } };
    }
    return { status: response.status, body };
  } catch (error) {
    return { status: 0, body: undefined, error: error instanceof Error ? error.message : String(error) };
  }
}

/** 把一次响应收窄成结果。 */
function resultOf<T>(response: Envelope): ApiResult<T> {
  if (response.error !== undefined) {
    return { ok: false, code: 'network', status: 0, message: response.error };
  }
  if (response.status >= 200 && response.status < 300) {
    return { ok: true, value: response.body as T };
  }
  const error = asRecord(response.body) as VibenErrorPayload | null;
  const code = typeof error?.code === 'string' && error.code !== '' ? error.code : 'server';
  return {
    ok: false,
    code,
    status: response.status,
    ...(typeof error?.message === 'string' && error.message !== '' ? { message: error.message } : {}),
  };
}

/**
 * 造一个客户端。
 * @param options - 注入 fetch(测试用)与基址(默认同源)。
 * @returns 客户端面。
 */
export function createVibenApi(options: {
  readonly fetcher?: typeof fetch;
  readonly basePath?: string;
} = {}): VibenApi {
  const fetcher = options.fetcher ?? (globalThis.fetch as typeof fetch);
  const base = options.basePath ?? '';
  const url = (path: string): string => `${base}${path}`;
  const memo = new Map<string, { at: number; result: ApiResult<unknown> }>();
  /** 同一 key 的并发请求只发一次:预取与面板首屏可能同时到。 */
  const inflight = new Map<string, Promise<ApiResult<unknown>>>();

  const cached = async <T>(key: string, load: () => Promise<ApiResult<T>>, refresh = false): Promise<ApiResult<T>> => {
    const hit = memo.get(key);
    if (!refresh && hit !== undefined && Date.now() - hit.at <= MEMO_MS) {
      return hit.result as ApiResult<T>;
    }
    if (!refresh) {
      const pending = inflight.get(key);
      if (pending !== undefined) return pending as Promise<ApiResult<T>>;
    }
    const promise = load().then((result) => {
      inflight.delete(key);
      if (result.ok) memo.set(key, { at: Date.now(), result: result as ApiResult<unknown> });
      else memo.delete(key);
      return result as ApiResult<unknown>;
    }, (error: unknown) => {
      inflight.delete(key);
      memo.delete(key);
      throw error;
    });
    inflight.set(key, promise);
    return promise as Promise<ApiResult<T>>;
  };

  const get = <T>(path: string): Promise<ApiResult<T>> =>
    call(fetcher, url(path), { method: 'GET' }).then(resultOf<T>);

  /** 形状不符时归成 server:界面据此给「可重试的失败」,而不是把 undefined 当数据。 */
  const shape = <T>(result: ApiResult<unknown>, guard: (record: Record<string, unknown>) => boolean): ApiResult<T> => {
    if (!result.ok) return result;
    const record = asRecord(result.value);
    if (record === null || !guard(record)) return { ok: false, code: 'server', status: 200 };
    return { ok: true, value: result.value as T };
  };

  return {
    feed: async (kind, feedOptions = {}) => {
      const params = new URLSearchParams({
        feed: kind,
        limit: String(feedOptions.limit ?? DEFAULT_PAGE_SIZE),
      });
      if (feedOptions.cursor !== undefined && feedOptions.cursor !== '') params.set('cursor', feedOptions.cursor);
      const key = `feed:${params.toString()}`;
      return cached(key, async () => shape<VibenFeedPayload>(
        await get<unknown>(`${ROUTES.feed}?${params.toString()}`),
        (record) => Array.isArray(record['items']),
      ), feedOptions.refresh === true);
    },
    hot: async () => cached('hot', async () => shape<VibenHotPayload>(
      await get<unknown>(ROUTES.hot),
      (record) => Array.isArray(record['items']) && typeof record['source'] === 'string',
    )),
    preload() {
      /*
       * 首页默认打开发现;推荐是相邻页。预取只填缓存,不 setState,任何失败都留给
       * 对应面板在激活时给可重试的错误。
       */
      void this.feed('latest').catch(() => undefined);
      void this.feed('recommended').catch(() => undefined);
    },
  };
}
