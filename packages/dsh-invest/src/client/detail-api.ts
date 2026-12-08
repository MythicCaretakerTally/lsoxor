// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「标的详情」的 HTTP 客户端。
 *
 * 只做三件事：拼 `/dsh-invest/detail/:venue/:ticker/:section`、带会话头、
 * 把非 2xx 折成带机器码的 `DetailClientError`。provider 选择与缓存都在宿主。
 *
 * @module dsh-invest/client/detail-api
 */

import type {
  DetailErrorCode,
  DetailResponse,
  DetailSection,
  NewsFeed,
  ProfileDocument,
} from '../shared/detail.ts';
import { isFeedSection } from '../shared/detail.ts';
import { withSessionHeader } from './session.ts';

/** 一次详情读取的客户端参数。 */
export interface DetailClientQuery {
  readonly venue: string;
  readonly ticker: string;
  /** 结构化身份；调用方已知就直传，宿主不再从 ticker 猜市场。 */
  readonly assetClass?: string;
  readonly market?: string;
  readonly family?: string;
  readonly locale: 'zh' | 'en';
  readonly limit?: number;
  readonly cursor?: string;
  readonly signal?: AbortSignal;
}

/** 客户端 API。 */
export interface DetailApi {
  news(query: DetailClientQuery): Promise<DetailResponse<NewsFeed>>;
  /** 公告/披露；与 `news` 同形状，但走独立 section（provider 回退链也独立）。 */
  announcements(query: DetailClientQuery): Promise<DetailResponse<NewsFeed>>;
  profile(query: DetailClientQuery): Promise<DetailResponse<ProfileDocument>>;
}

/** 客户端 fetch 的最小面（与 shell 的结构相同）。 */
export type DetailFetchLike = (
  input: string,
  init?: {
    readonly method?: string;
    readonly headers?: Record<string, string>;
    readonly signal?: AbortSignal;
  },
) => Promise<{ readonly ok: boolean; readonly status: number; json(): Promise<unknown> }>;

/** 构造参数。 */
export interface DetailApiOptions {
  readonly fetchImpl?: DetailFetchLike;
  readonly locale?: () => 'zh' | 'en';
  readonly timeoutMs?: number;
}

/** 客户端可见的失败。 */
export class DetailClientError extends Error {
  readonly code: DetailErrorCode;
  readonly retryable: boolean;

  constructor(code: DetailErrorCode, message: string, retryable: boolean) {
    super(message);
    this.name = 'DetailClientError';
    this.code = code;
    this.retryable = retryable;
  }
}

/** 把未知体收成对象。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 组合调用方信号与超时；返回 signal 与清理函数。 */
function withTimeout(signal: AbortSignal | undefined, timeoutMs: number): {
  readonly signal: AbortSignal;
  cleanup(): void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => { controller.abort(new Error('detail request timeout')); }, timeoutMs);
  const onAbort = (): void => { controller.abort(signal?.reason); };
  if (signal !== undefined) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    },
  };
}

/**
 * 造一个详情客户端。
 * @param options - fetch / 默认语言 / 超时。
 * @returns 三类读取。
 */
export function createDetailApi(options: DetailApiOptions = {}): DetailApi {
  const doFetch: DetailFetchLike = options.fetchImpl
    ?? ((input, init) => globalThis.fetch(input, init) as unknown as ReturnType<DetailFetchLike>);
  const timeoutMs = options.timeoutMs ?? 15_000;

  async function read<T>(section: DetailSection, query: DetailClientQuery): Promise<DetailResponse<T>> {
    const params = new URLSearchParams({ locale: query.locale });
    if (query.assetClass !== undefined) params.set('assetClass', query.assetClass);
    if (query.market !== undefined) params.set('market', query.market);
    if (query.family !== undefined) params.set('family', query.family);
    if (isFeedSection(section) && query.limit !== undefined) params.set('limit', String(query.limit));
    if (isFeedSection(section) && query.cursor !== undefined) params.set('cursor', query.cursor);
    const url = `/dsh-invest/detail/${encodeURIComponent(query.venue)}/${encodeURIComponent(query.ticker)}/${section}?${params.toString()}`;
    const timed = withTimeout(query.signal, timeoutMs);
    try {
      const response = await doFetch(url, {
        method: 'GET',
        headers: withSessionHeader(),
        signal: timed.signal,
      });
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new DetailClientError('upstream-error', '详情响应不是合法 JSON。', true);
      }
      const record = recordOf(body);
      if (!response.ok) {
        const code = typeof record?.['code'] === 'string' ? record['code'] as DetailErrorCode : 'upstream-error';
        const message = typeof record?.['message'] === 'string' ? record['message'] : `详情请求失败（HTTP ${response.status}）。`;
        const retryable = typeof record?.['retryable'] === 'boolean'
          ? record['retryable']
          : code !== 'not-covered' && code !== 'bad-args';
        throw new DetailClientError(code, message, retryable);
      }
      if (record === undefined || (record['ok'] !== true && record['ok'] !== false)) {
        throw new DetailClientError('upstream-error', '详情响应形状不符。', true);
      }
      return record as unknown as DetailResponse<T>;
    } catch (error) {
      if (error instanceof DetailClientError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new DetailClientError('upstream-error', message, true);
    } finally {
      timed.cleanup();
    }
  }

  return {
    news: (query) => read<NewsFeed>('news', query),
    announcements: (query) => read<NewsFeed>('announcements', query),
    profile: (query) => read<ProfileDocument>('profile', query),
  };
}

/** 默认语言（给不传 locale 的调用方）。 */
export function defaultDetailLocale(options: DetailApiOptions): 'zh' | 'en' {
  return options.locale?.() ?? 'zh';
}
