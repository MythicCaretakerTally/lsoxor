// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Viben 上游的规范化投影:把它的字段名/嵌套/统计口径都关在这个文件里。
 *
 * 只做**只读**请求与一次登录;不缓存(宿主重启/切 profile 都不应该留下旧数据),
 * 也不把用户密码写进任何地方 —— 密码只出现在 `signIn` 的请求体里。
 *
 * @module dsh-invest-provider-viben/host/viben
 */

import { DEFAULT_BASE_URL, REQUEST_TIMEOUT_MS } from '../shared/descriptor.ts';
import type { HostSessionAuth } from './session.ts';
import type {
  VibenFeedItem,
  VibenFeedKind,
  VibenFeedPayload,
  VibenHotItem,
  VibenHotPayload,
  VibenUser,
} from '../shared/wire.ts';

/** 出站 fetch(测试可注入)。 */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** 一次上游 JSON 响应。 */
interface JsonResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly body: unknown;
  readonly setCookies: readonly string[];
  /** 网络层错误(没有 HTTP 响应时)。 */
  readonly error?: string;
}

/** 一个上游结果。 */
export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: string; readonly status: number; readonly message?: string };

/** 上游客户端。 */
export interface VibenClient {
  /** 旧的邮箱登录路径(host 路由保留;浏览器半已改用 OAuth)。 */
  signIn(email: string, password: string): Promise<Result<{ cookie: string; user: VibenUser }>>;
  signUp(input: {
    email: string;
    username: string;
    displayName: string;
    password: string;
  }): Promise<Result<{ cookie: string; user: VibenUser }>>;
  fetchUser(auth: HostSessionAuth): Promise<Result<VibenUser | undefined>>;
  logout(auth: HostSessionAuth): Promise<void>;
  fetchFeed(input: {
    kind: VibenFeedKind;
    limit: number;
    cursor?: string;
    auth?: HostSessionAuth;
  }): Promise<Result<VibenFeedPayload>>;
  fetchHot(auth?: HostSessionAuth): Promise<Result<VibenHotPayload>>;
}

/** 把未知值收窄成普通对象(数组不算)。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** 非空字符串。 */
function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 有限非负数(缺省 0)。 */
function asCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : 0;
}

/** 拼一个绝对地址;相对路径才拼 base,非法时退回 base 本身。 */
function absolute(baseUrl: string, path: unknown): string {
  const text = asString(path);
  if (text === undefined) return baseUrl;
  try {
    return new URL(text, `${baseUrl}/`).toString();
  } catch {
    return baseUrl;
  }
}

/** 从 `set-cookie` 里取出 session cookie(旧登录路径)。 */
export function sessionCookieOf(setCookies: readonly string[]): string | undefined {
  for (const raw of setCookies) {
    const match = /(?:^|[,;]\s*)([A-Za-z0-9_-]*session[A-Za-z0-9_-]*)=([^;,]+)/i.exec(raw);
    if (match?.[1] !== undefined && match[2] !== undefined && match[2] !== '') {
      return `${match[1]}=${match[2]}`;
    }
  }
  return undefined;
}

/** 把会话凭据转成上游请求头。 */
export function authHeaders(auth: HostSessionAuth | undefined): Record<string, string> {
  if (auth === undefined) return {};
  return auth.kind === 'bearer'
    ? { authorization: `Bearer ${auth.token}` }
    : { cookie: auth.cookie };
}

/** 发一个带超时的 JSON 请求。 */
async function requestJson(
  fetcher: FetchLike,
  url: string,
  init: RequestInit,
): Promise<JsonResponse> {
  let signal: AbortSignal | undefined;
  try {
    signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      : undefined;
  } catch {
    signal = undefined;
  }
  let response: Response;
  try {
    response = await fetcher(url, { ...init, ...(signal === undefined ? {} : { signal }) });
  } catch (error) {
    return { ok: false, status: 0, body: undefined, setCookies: [], error: error instanceof Error ? error.message : String(error) };
  }
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const setCookies = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : (() => {
      const raw = response.headers.get('set-cookie');
      return raw === null ? [] : [raw];
    })();
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  return { ok: response.ok, status: response.status, body, setCookies };
}

/** 把上游用户投影成我们的形状。 */
export function normalizeUser(raw: unknown): VibenUser | undefined {
  const record = asRecord(raw);
  if (record === null) return undefined;
  const id = asString(record['id']);
  const name = asString(record['displayName']) ?? asString(record['username']) ?? asString(record['userSlug']);
  if (id === undefined || name === undefined) return undefined;
  const handle = asString(record['userSlug']) ?? asString(record['username']);
  const avatarUrl = asString(record['avatarUrl']);
  return {
    id,
    name,
    ...(handle === undefined ? {} : { handle }),
    ...(avatarUrl === undefined ? {} : { avatarUrl }),
  };
}

/** 话题可以是字符串,也可以是 `{ name }`。 */
function topicsOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const text = asString(item) ?? asString(asRecord(item)?.['name']) ?? asString(asRecord(item)?.['title']);
    if (text !== undefined && !out.includes(text)) out.push(text);
  }
  return out.slice(0, 6);
}

/** 一条动态的投影。 */
export function normalizeFeedItem(raw: unknown, baseUrl: string): VibenFeedItem | undefined {
  const item = asRecord(raw);
  const moment = asRecord(item?.['moment']);
  const author = asRecord(item?.['author']);
  const id = asString(moment?.['id']);
  if (item === null || moment === null || id === undefined) return undefined;
  const body = asString(moment['body']) ?? asString(moment['quote_text']) ?? '';
  const handle = asString(author?.['user_slug']);
  const name = asString(author?.['display_name']) ?? handle ?? '';
  const avatarUrl = asString(author?.['avatar_url']);
  const createdAt = asString(moment['created_at']) ?? '';
  const attachments: Array<{ title: string; coverUrl?: string }> = [];
  if (Array.isArray(item['attachments'])) {
    for (const entry of item['attachments']) {
      const record = asRecord(entry);
      const title = asString(record?.['title']);
      if (title === undefined) continue;
      const coverUrl = asString(record?.['cover_url']);
      attachments.push({ title, ...(coverUrl === undefined ? {} : { coverUrl }) });
      if (attachments.length >= 2) break;
    }
  }
  return {
    id,
    body,
    author: {
      name,
      ...(handle === undefined ? {} : { handle }),
      ...(avatarUrl === undefined ? {} : { avatarUrl }),
    },
    createdAt,
    likeCount: asCount(moment['like_count']),
    commentCount: asCount(moment['comment_count']),
    repostCount: asCount(moment['repost_count']),
    topics: topicsOf(item['topics']),
    attachments,
    href: absolute(baseUrl, `/moment/${encodeURIComponent(id)}`),
  };
}

/** 一页动态的投影。 */
export function normalizeFeed(raw: unknown, baseUrl: string, fallbackKind: VibenFeedKind): VibenFeedPayload {
  const record = asRecord(raw);
  const items: VibenFeedItem[] = [];
  if (Array.isArray(record?.['items'])) {
    for (const entry of record['items']) {
      const item = normalizeFeedItem(entry, baseUrl);
      if (item !== undefined) items.push(item);
    }
  }
  const next = asString(record?.['next_cursor']);
  const fallback = asString(record?.['fallback_feed_type']);
  return {
    feed: fallbackKind,
    items,
    hasMore: record?.['has_more'] === true,
    ...(next === undefined ? {} : { nextCursor: next }),
    ...(fallback === 'following' || fallback === 'latest' || fallback === 'recommended'
      ? { fallback }
      : {}),
  };
}

/** 排名快照的投影。 */
export function normalizeHotRanking(raw: unknown, baseUrl: string): VibenHotItem[] {
  const record = asRecord(raw);
  if (!Array.isArray(record?.['items'])) return [];
  const items: VibenHotItem[] = [];
  for (const [index, entry] of record['items'].entries()) {
    const item = asRecord(entry);
    const title = asString(item?.['title']);
    if (title === undefined) continue;
    const rank = typeof item?.['rank'] === 'number' && Number.isFinite(item['rank'])
      ? Math.round(item['rank'])
      : index + 1;
    const author = asString(item?.['author_display_name']) ?? asString(item?.['user_slug']);
    const description = asString(item?.['description']);
    const subtitle = description ?? author;
    items.push({
      rank,
      title,
      ...(subtitle === undefined ? {} : { subtitle }),
      href: absolute(baseUrl, item?.['read_url'] ?? undefined),
    });
  }
  return items;
}

/** 热门搜索词的投影(排名快照还没有生成时的退路)。 */
export function normalizeHotSearches(raw: unknown, baseUrl: string): VibenHotItem[] {
  if (!Array.isArray(raw)) return [];
  const items: VibenHotItem[] = [];
  for (const [index, entry] of raw.entries()) {
    const item = asRecord(entry);
    const title = asString(item?.['query']) ?? asString(entry);
    if (title === undefined) continue;
    const count = asCount(item?.['count']);
    items.push({
      rank: index + 1,
      title,
      ...(count === 0 ? {} : { subtitle: String(count) }),
      href: absolute(baseUrl, `/search?q=${encodeURIComponent(title)}`),
    });
  }
  return items;
}

/** 造一个上游客户端。 */
export function createVibenClient(options: {
  /** 每次请求现读(配置是 volatile 的)。 */
  readonly baseUrl: () => string;
  readonly fetcher?: FetchLike | undefined;
}): VibenClient {
  const call = (url: string, init: RequestInit): Promise<JsonResponse> => {
    const fetcher = options.fetcher ?? (globalThis.fetch as FetchLike | undefined);
    if (fetcher === undefined) {
      return Promise.resolve({ ok: false, status: 0, body: undefined, setCookies: [], error: '宿主没有 fetch' });
    }
    return requestJson(fetcher, url, init);
  };

  /** 读当前登录用户;多处共用,所以先定义再挂进返回对象。 */
  const fetchUser = async (auth: HostSessionAuth): Promise<Result<VibenUser | undefined>> => {
    const response = await call(`${options.baseUrl()}/api/auth/info`, {
      method: 'GET',
      headers: authHeaders(auth),
    });
    if (response.error !== undefined) {
      return { ok: false, code: 'network', status: 0, message: response.error };
    }
    if (!response.ok) {
      return { ok: false, code: 'session-unreadable', status: response.status };
    }
    const user = normalizeUser(asRecord(response.body)?.['user']);
    return { ok: true, value: user };
  };

  /**
   * 登录/注册成功后的共同收尾:收 cookie、问一次用户。
   *
   * 没有 cookie 就不算成功 —— 上游 2xx 也可能是「创建了账号但没给会话」。
   */
  const establish = async (response: JsonResponse): Promise<Result<{ cookie: string; user: VibenUser }>> => {
    const cookie = sessionCookieOf(response.setCookies);
    if (cookie === undefined) {
      return { ok: false, code: 'no-session-cookie', status: response.status };
    }
    const user = await fetchUser({ kind: 'cookie', cookie });
    if (!user.ok) return user;
    if (user.value === undefined) {
      return { ok: false, code: 'no-session-user', status: response.status };
    }
    return { ok: true, value: { cookie, user: user.value } };
  };

  return {
    async signIn(email, password) {
      const base = options.baseUrl();
      const response = await call(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (response.error !== undefined) {
        return { ok: false, code: 'network', status: 0, message: response.error };
      }
      if (response.status === 401) {
        return { ok: false, code: 'invalid-credentials', status: 401 };
      }
      if (!response.ok) {
        const message = asString(asRecord(response.body)?.['error']);
        return { ok: false, code: 'login-failed', status: response.status, ...(message === undefined ? {} : { message }) };
      }
      return establish(response);
    },

    async signUp(input) {
      const base = options.baseUrl();
      const response = await call(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: input.email,
          username: input.username,
          displayName: input.displayName,
          password: input.password,
        }),
      });
      if (response.error !== undefined) {
        return { ok: false, code: 'network', status: 0, message: response.error };
      }
      // 上游对「邮箱/用户名被占」和「字段不合法」都回 400,靠错误文案区分。
      const upstreamError = asString(asRecord(response.body)?.['error']) ?? '';
      if (response.status === 400) {
        return {
          ok: false,
          code: /already taken/iu.test(upstreamError) ? 'account-taken' : 'invalid-register-input',
          status: 400,
          ...(upstreamError === '' ? {} : { message: upstreamError }),
        };
      }
      if (response.status === 429) {
        return { ok: false, code: 'rate-limited', status: 429 };
      }
      if (!response.ok) {
        return { ok: false, code: 'register-failed', status: response.status };
      }
      return establish(response);
    },

    fetchUser,

    async logout(auth) {
      // bearer 会话由上游 OAuth 发放,没有对应的注销端点;本地清掉即可。
      if (auth.kind !== 'cookie') return;
      try {
        await call(`${options.baseUrl()}/api/auth/logout`, {
          method: 'POST',
          headers: authHeaders(auth),
        });
      } catch {
        /* 退出是尽力而为:本地的会话无论如何都要清掉 */
      }
    },

    async fetchFeed(input) {
      const params = new URLSearchParams({
        feed_type: input.kind,
        limit: String(input.limit),
      });
      if (input.cursor !== undefined && input.cursor !== '') params.set('cursor', input.cursor);
      const response = await call(`${options.baseUrl()}/api/moments/feed?${params.toString()}`, {
        method: 'GET',
        headers: authHeaders(input.auth),
      });
      if (response.error !== undefined) {
        return { ok: false, code: 'network', status: 0, message: response.error };
      }
      if (response.status === 401) return { ok: false, code: 'login-required', status: 401 };
      if (!response.ok) {
        return { ok: false, code: 'feed-failed', status: response.status };
      }
      return { ok: true, value: normalizeFeed(response.body, options.baseUrl() || DEFAULT_BASE_URL, input.kind) };
    },

    async fetchHot(auth) {
      const base = options.baseUrl();
      const ranking = await call(`${base}/api/rankings/published_page?time_window=7d&limit=20`, {
        method: 'GET',
        headers: authHeaders(auth),
      });
      // 排名接口可能还是空的(快照没生成),那就退回热门搜索词。
      const ranked = normalizeHotRanking(ranking.body, base);
      if (ranking.ok && ranked.length > 0) {
        return { ok: true, value: { source: 'ranking', items: ranked } };
      }
      const searches = await call(`${base}/api/search/hot?limit=10`, { method: 'GET', headers: {} });
      if (searches.error !== undefined) {
        return { ok: false, code: 'network', status: 0, message: searches.error };
      }
      if (!searches.ok) return { ok: false, code: 'hot-failed', status: searches.status };
      return { ok: true, value: { source: 'hot-search', items: normalizeHotSearches(searches.body, base) } };
    },
  };
}
