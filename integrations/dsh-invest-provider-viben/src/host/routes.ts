// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest-viben/*` 的只读路由 + 登录。
 *
 * 三条边界:
 *  1. **只允许本机**:与自选插件的动态分组路由同一条判据,别把登录代理开给局域网;
 *  2. **不返回凭据**:会话只在本机缓存/内存里,响应里永远没有 token/cookie;
 *  3. **不猜语言**:失败只回机器码,文案由浏览器半按当前语言折。
 *
 * @module dsh-invest-provider-viben/host/routes
 */

import {
  CACHE_FRESH_MS,
  CACHE_STALE_MS,
  DEFAULT_PAGE_SIZE,
  LOGIN_BODY_LIMIT,
  ROUTE_PREFIX,
} from '../shared/descriptor.ts';
import { ROUTES } from '../shared/routes.ts';
import type {
  VibenErrorPayload,
  VibenFeedKind,
  VibenFeedPayload,
  VibenHotPayload,
  VibenOAuthProvider,
  VibenSessionPayload,
} from '../shared/wire.ts';
import type { VibenConfig } from '../config.ts';
import type { VibenCache } from './cache.ts';
import type { OAuthFlow } from './oauth.ts';
import type { SessionStore } from './session.ts';
import type { VibenClient } from './viben.ts';

/** 请求面(只需要用到的字段)。 */
export interface VibenRequestLike {
  readonly url?: string;
  readonly method?: string;
  readonly headers?: Record<string, string | string[] | undefined>;
  readonly socket?: { readonly remoteAddress?: string };
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  destroy?(): void;
}

/** 响应面。 */
export interface VibenResponseLike {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** 路由依赖。 */
export interface VibenRouteDeps {
  /** 每次请求现读(配置是 volatile 的)。 */
  readonly config: () => VibenConfig;
  readonly session: SessionStore;
  readonly client: VibenClient;
  /** 本地响应缓存;缺失时直连上游(测试/老宿主)。 */
  readonly cache?: VibenCache | undefined;
  /** 浏览器 OAuth;缺失时 oauth 路由回 503。 */
  readonly oauth?: OAuthFlow | undefined;
  readonly warn?: (message: string) => void;
}

/** 只允许本机。 */
export function isLoopback(req: VibenRequestLike): boolean {
  const address = req.socket?.remoteAddress ?? '';
  return address === '127.0.0.1' || address === '::1'
    || address === '::ffff:127.0.0.1' || address === '::ffff:7f00:1';
}

/** 发 JSON。 */
function send(res: VibenResponseLike, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

/** 发错误。 */
function fail(res: VibenResponseLike, status: number, code: string, message?: string): void {
  const body: VibenErrorPayload = { code, ...(message === undefined ? {} : { message }) };
  send(res, status, body);
}

/** 读 body(带上限)。 */
async function readBody(req: VibenRequestLike): Promise<string | undefined> {
  if (typeof req.on !== 'function') return undefined;
  const on = req.on.bind(req);
  return new Promise((resolve) => {
    let size = 0;
    let done = false;
    const chunks: Uint8Array[] = [];
    const finish = (value: string | undefined): void => {
      if (done) return;
      done = true;
      resolve(value);
    };
    on('data', (chunk: unknown) => {
      const bytes = chunk instanceof Uint8Array
        ? chunk
        : new TextEncoder().encode(typeof chunk === 'string' ? chunk : String(chunk));
      size += bytes.byteLength;
      if (size > LOGIN_BODY_LIMIT) { finish(undefined); return; }
      chunks.push(bytes);
    });
    on('end', () => {
      const merged = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
      finish(new TextDecoder().decode(merged));
    });
    on('error', () => finish(undefined));
    on('aborted', () => finish(undefined));
  });
}

/** 从 header 取第一个值。 */
function headerOf(req: VibenRequestLike, name: string): string | undefined {
  const raw = req.headers?.[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 解析一页的 limit。 */
function limitOf(url: URL): number {
  const raw = Number(url.searchParams.get('limit'));
  return Number.isFinite(raw) && raw >= 1 ? Math.min(Math.round(raw), 50) : DEFAULT_PAGE_SIZE;
}

/** 用户名规则与上游一致(字母或下划线开头,3–30 位,可含数字/下划线/连字符)。 */
export const USERNAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]{2,29}$/;

/** 注册请求体的最小形状(格式细节交给上游,这里只挡明显不合法的)。 */
interface RegisterBody {
  readonly email: string;
  readonly username: string;
  readonly displayName: string;
  readonly password: string;
}

/**
 * 收窄注册请求。
 * @param raw - 解析后的 JSON。
 * @returns 合法输入;不合法时 undefined。
 */
export function registrationOf(raw: unknown): RegisterBody | undefined {
  const record = typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const email = typeof record['email'] === 'string' ? record['email'].trim() : '';
  const username = typeof record['username'] === 'string' ? record['username'].trim() : '';
  const password = typeof record['password'] === 'string' ? record['password'] : '';
  const displayNameRaw = typeof record['displayName'] === 'string' ? record['displayName'].trim() : '';
  if (email === '' || email.length > 320) return undefined;
  if (!USERNAME_PATTERN.test(username)) return undefined;
  if (password.length < 8 || password.length > 256) return undefined;
  if (displayNameRaw.length > 100) return undefined;
  return {
    email,
    username,
    // 显示名留空时用用户名:上游要求它非空,而让人少填一格。
    displayName: displayNameRaw === '' ? username : displayNameRaw,
    password,
  };
}

/** 解析 feed 种类(没给按 latest)。 */
function kindOf(url: URL): VibenFeedKind | undefined {
  const raw = url.searchParams.get('feed');
  if (raw === null || raw === '') return 'latest';
  return raw === 'following' || raw === 'latest' || raw === 'recommended' ? raw : undefined;
}

/** 把 client 的错误按「客户端该做什么」映射成 HTTP 状态。 */
function statusOf(code: string): number {
  if (code === 'login-required' || code === 'invalid-credentials') return 401;
  if (code === 'account-taken' || code === 'invalid-register-input') return 400;
  if (code === 'rate-limited') return 429;
  if (code === 'network') return 502;
  return 502;
}

/** 缓存里的这份数据还新不新。 */
function fresh(at: number, now = Date.now()): boolean {
  return now - at <= CACHE_FRESH_MS;
}

/** 上游失败时还能不能把旧数据拿出来。 */
function usableStale(at: number, now = Date.now()): boolean {
  return now - at <= CACHE_STALE_MS;
}

/** 从缓存里读一页动态(形状不对就当没有)。 */
function cachedFeed(hit: { body: unknown; fetchedAt: number } | undefined): VibenFeedPayload | undefined {
  if (hit === undefined || typeof hit.body !== 'object' || hit.body === null) return undefined;
  const record = hit.body as Record<string, unknown>;
  if (!Array.isArray(record['items'])) return undefined;
  return hit.body as VibenFeedPayload;
}

/** 从缓存里读热榜。 */
function cachedHot(hit: { body: unknown; fetchedAt: number } | undefined): VibenHotPayload | undefined {
  if (hit === undefined || typeof hit.body !== 'object' || hit.body === null) return undefined;
  const record = hit.body as Record<string, unknown>;
  if (!Array.isArray(record['items'])) return undefined;
  return hit.body as VibenHotPayload;
}

/**
 * 处理一条 `/dsh-invest-viben/*` 请求。
 * @param req - 请求。
 * @param res - 响应。
 * @param deps - 配置、会话与上游客户端。
 * @returns 是否处理了这条请求。
 */
export async function handleVibenRoute(
  req: VibenRequestLike,
  res: VibenResponseLike,
  deps: VibenRouteDeps,
): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://dsh-invest-viben.local');
  if (!url.pathname.startsWith(`${ROUTE_PREFIX}/`)) return false;
  if (!isLoopback(req)) {
    fail(res, 403, 'forbidden');
    return true;
  }
  const method = (req.method ?? 'GET').toUpperCase();
  const path = url.pathname;
  // 站点根地址给面板拼外链用;不是凭据,每次现读配置。
  const siteUrl = deps.config().baseUrl;

  if (path === ROUTES.session) {
    if (method !== 'GET') { fail(res, 405, 'method-not-allowed'); return true; }
    const current = deps.session.get();
    if (current === undefined) {
      send(res, 200, { status: 'anonymous', siteUrl } satisfies VibenSessionPayload);
      return true;
    }
    /*
     * 直接回本地会话(打开首页不等上游):失效的凭据会在 feed/hot 的 401 上清掉。
     * 这样 `session` 是纯本地读取,不参与「每次打开都卡住」的那条链。
     */
    send(res, 200, { status: 'authenticated', user: current.user, siteUrl } satisfies VibenSessionPayload);
    return true;
  }

  if (path === ROUTES.oauthStart) {
    if (method !== 'POST') { fail(res, 405, 'method-not-allowed'); return true; }
    if (!/^application\/json\b/iu.test(headerOf(req, 'content-type') ?? '')) {
      fail(res, 415, 'unsupported-media-type');
      return true;
    }
    if (deps.oauth === undefined) { fail(res, 503, 'oauth-unavailable'); return true; }
    const text = await readBody(req);
    if (text === undefined) { fail(res, 413, 'too-large'); return true; }
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { fail(res, 400, 'bad-json'); return true; }
    const body = typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? raw as Record<string, unknown>
      : {};
    const provider = body['provider'];
    if (provider !== 'github' && provider !== 'google') {
      fail(res, 400, 'bad-provider');
      return true;
    }
    // 同标签页兜底回跳用;OAuth 流程里会再校验一次(只允许 loopback)。
    const returnUrl = typeof body['returnUrl'] === 'string' ? body['returnUrl'] : undefined;
    const started = await deps.oauth.start(provider as VibenOAuthProvider, returnUrl);
    if (!started.ok) { fail(res, statusOf(started.code), started.code, started.message); return true; }
    send(res, 200, started.value);
    return true;
  }

  if (path === ROUTES.oauthPoll) {
    if (method !== 'GET') { fail(res, 405, 'method-not-allowed'); return true; }
    if (deps.oauth === undefined) { fail(res, 503, 'oauth-unavailable'); return true; }
    const state = url.searchParams.get('state') ?? '';
    if (state === '') { fail(res, 400, 'bad-state'); return true; }
    send(res, 200, deps.oauth.poll(state));
    return true;
  }

  if (path === ROUTES.oauthCancel) {
    if (method !== 'POST') { fail(res, 405, 'method-not-allowed'); return true; }
    if (!/^application\/json\b/iu.test(headerOf(req, 'content-type') ?? '')) {
      fail(res, 415, 'unsupported-media-type');
      return true;
    }
    if (deps.oauth === undefined) { fail(res, 503, 'oauth-unavailable'); return true; }
    const text = await readBody(req);
    if (text === undefined) { fail(res, 413, 'too-large'); return true; }
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { fail(res, 400, 'bad-json'); return true; }
    const state = typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)['state']
      : undefined;
    if (typeof state !== 'string' || state === '') { fail(res, 400, 'bad-state'); return true; }
    deps.oauth.cancel(state);
    send(res, 200, { status: 'expired', code: 'cancelled' });
    return true;
  }

  if (path === ROUTES.register) {
    if (method !== 'POST') { fail(res, 405, 'method-not-allowed'); return true; }
    if (!/^application\/json\b/iu.test(headerOf(req, 'content-type') ?? '')) {
      fail(res, 415, 'unsupported-media-type');
      return true;
    }
    const text = await readBody(req);
    if (text === undefined) { fail(res, 413, 'too-large'); return true; }
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { fail(res, 400, 'bad-json'); return true; }
    const input = registrationOf(raw);
    if (input === undefined) {
      fail(res, 400, 'invalid-register-input');
      return true;
    }
    const created = await deps.client.signUp(input);
    if (!created.ok) {
      fail(res, statusOf(created.code), created.code, created.message);
      return true;
    }
    deps.session.set({ auth: { kind: 'cookie', cookie: created.value.cookie }, user: created.value.user });
    send(res, 200, {
      status: 'authenticated',
      user: created.value.user,
      siteUrl,
    } satisfies VibenSessionPayload);
    return true;
  }

  if (path === ROUTES.login) {
    if (method !== 'POST') { fail(res, 405, 'method-not-allowed'); return true; }
    /*
     * 只收 JSON:跨站表单 POST 带不了这个 content-type(浏览器会先发预检,而这条
     * 路由不答预检),所以这条检查挡住「恶意页面把你登录进别人的账号」。
     */
    if (!/^application\/json\b/iu.test(headerOf(req, 'content-type') ?? '')) {
      fail(res, 415, 'unsupported-media-type');
      return true;
    }
    const text = await readBody(req);
    if (text === undefined) { fail(res, 413, 'too-large'); return true; }
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { fail(res, 400, 'bad-json'); return true; }
    const record = typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? raw as Record<string, unknown>
      : {};
    const email = typeof record['email'] === 'string' ? record['email'].trim() : '';
    const password = typeof record['password'] === 'string' ? record['password'] : '';
    if (email === '' || password === '' || email.length > 320 || password.length > 256) {
      fail(res, 400, 'bad-credentials-shape');
      return true;
    }
    const signed = await deps.client.signIn(email, password);
    if (!signed.ok) {
      fail(res, statusOf(signed.code), signed.code, signed.message);
      return true;
    }
    deps.session.set({ auth: { kind: 'cookie', cookie: signed.value.cookie }, user: signed.value.user });
    send(res, 200, { status: 'authenticated', user: signed.value.user, siteUrl } satisfies VibenSessionPayload);
    return true;
  }

  if (path === ROUTES.logout) {
    if (method !== 'POST') { fail(res, 405, 'method-not-allowed'); return true; }
    if (!/^application\/json\b/iu.test(headerOf(req, 'content-type') ?? '')) {
      fail(res, 415, 'unsupported-media-type');
      return true;
    }
    const current = deps.session.get();
    deps.session.clear();
    if (current !== undefined) await deps.client.logout(current.auth);
    send(res, 200, { status: 'anonymous', siteUrl } satisfies VibenSessionPayload);
    return true;
  }

  if (path === ROUTES.feed) {
    if (method !== 'GET') { fail(res, 405, 'method-not-allowed'); return true; }
    const kind = kindOf(url);
    if (kind === undefined) { fail(res, 400, 'invalid-feed'); return true; }
    const current = deps.session.get();
    if (kind === 'following' && current === undefined) {
      fail(res, 401, 'login-required');
      return true;
    }
    const cursor = url.searchParams.get('cursor') ?? undefined;
    const limit = limitOf(url);
    /*
     * 登录后的流可能是按人算的:缓存 key 必须带用户 id,否则 A 的关注流会在
     * TTL 内被 B 看到。匿名流用 anon。
     */
    const owner = current === undefined ? 'anon' : encodeURIComponent(current.user.id);
    const key = `feed:${kind}:${limit}:${cursor ?? ''}:u=${owner}`;
    const hit = deps.cache?.readHttp(key);
    const cached = cachedFeed(hit);
    if (hit !== undefined && cached !== undefined && fresh(hit.fetchedAt)) {
      send(res, 200, { ...cached, cachedAt: hit.fetchedAt, stale: false });
      return true;
    }
    const result = await deps.client.fetchFeed({
      kind,
      limit,
      ...(cursor === undefined || cursor === '' ? {} : { cursor }),
      ...(current === undefined ? {} : { auth: current.auth }),
    });
    if (!result.ok) {
      // 关注流 401 说明凭据过期:清掉,让下一次 /session 回到未登录。
      if (result.code === 'login-required') deps.session.clear();
      // 401 之后不能再把旧用户的关注流当缓存回给界面。
      if (result.code !== 'login-required' && cached !== undefined && hit !== undefined && usableStale(hit.fetchedAt)) {
        send(res, 200, { ...cached, cachedAt: hit.fetchedAt, stale: true });
        return true;
      }
      fail(res, statusOf(result.code), result.code, result.message);
      return true;
    }
    deps.cache?.writeHttp(key, result.value);
    send(res, 200, { ...result.value, cachedAt: Date.now(), stale: false });
    return true;
  }

  if (path === ROUTES.hot) {
    if (method !== 'GET') { fail(res, 405, 'method-not-allowed'); return true; }
    const key = 'hot';
    const hit = deps.cache?.readHttp(key);
    const cached = cachedHot(hit);
    if (hit !== undefined && cached !== undefined && fresh(hit.fetchedAt)) {
      send(res, 200, { ...cached, cachedAt: hit.fetchedAt, stale: false });
      return true;
    }
    const current = deps.session.get();
    const result = await deps.client.fetchHot(current?.auth);
    if (!result.ok) {
      if (cached !== undefined && hit !== undefined && usableStale(hit.fetchedAt)) {
        send(res, 200, { ...cached, cachedAt: hit.fetchedAt, stale: true });
        return true;
      }
      fail(res, statusOf(result.code), result.code, result.message);
      return true;
    }
    deps.cache?.writeHttp(key, result.value);
    send(res, 200, { ...result.value, cachedAt: Date.now(), stale: false });
    return true;
  }

  fail(res, 404, 'not-found');
  return true;
}
