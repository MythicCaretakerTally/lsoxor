// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 登录代理与只读路由:本机门、登录、会话、动态规范化、热榜退路。
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createVibenCache } from '../../src/host/cache.ts';
import { normalizeBaseUrl, readConfig } from '../../src/config.ts';
import { handleVibenRoute, type VibenRequestLike, type VibenResponseLike } from '../../src/host/routes.ts';
import { createSessionStore } from '../../src/host/session.ts';
import { createVibenClient, normalizeFeedItem, sessionCookieOf } from '../../src/host/viben.ts';
import { ROUTE_PREFIX } from '../../src/shared/descriptor.ts';

/** 捕获到的响应。 */
interface Captured {
  status: number;
  body: unknown;
}

/** 一个响应替身。 */
function response(): { res: VibenResponseLike; captured: Captured } {
  const captured: Captured = { status: 0, body: undefined };
  const res: VibenResponseLike = {
    statusCode: 0,
    setHeader: () => undefined,
    end(body?: string) {
      captured.status = res.statusCode;
      captured.body = body === undefined ? undefined : JSON.parse(body);
    },
  };
  return { res, captured };
}

/** 一个请求替身(GET)。 */
function get(path: string, options: { remote?: string } = {}): VibenRequestLike {
  return {
    url: `http://127.0.0.1:3099${path}`,
    method: 'GET',
    socket: { remoteAddress: options.remote ?? '127.0.0.1' },
    headers: {},
  };
}

/** 一个带 JSON body 的请求替身(`json: false` 用来模拟跨站表单)。 */
function post(path: string, body: unknown, options: { remote?: string; json?: boolean } = {}): VibenRequestLike {
  const text = JSON.stringify(body);
  return {
    url: `http://127.0.0.1:3099${path}`,
    method: 'POST',
    socket: { remoteAddress: options.remote ?? '127.0.0.1' },
    headers: options.json === false ? {} : { 'content-type': 'application/json' },
    on(event: string, listener: (...args: unknown[]) => void) {
      if (event === 'data') queueMicrotask(() => listener(new TextEncoder().encode(text)));
      if (event === 'end') queueMicrotask(() => listener());
      return this;
    },
  };
}

/** 一个上游响应。 */
function upstream(body: unknown, init: { status?: number; setCookie?: string } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      'content-type': 'application/json',
      ...(init.setCookie === undefined ? {} : { 'set-cookie': init.setCookie }),
    },
  });
}

/** 一个按 URL 路由的 fetch 替身。 */
function makeFetcher(routes: Record<string, (url: URL) => Response>) {
  const calls: string[] = [];
  const fetcher = async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(String(input));
    calls.push(`${url.pathname}${url.search}`);
    const key = `${url.pathname}${url.search}`;
    const handler = routes[key] ?? routes[url.pathname];
    if (handler === undefined) return upstream({ error: 'not-found' }, { status: 404 });
    return handler(url);
  };
  return { fetcher, calls };
}

/** 组装路由依赖。 */
function deps(fetcher: (input: string | URL | Request, init?: RequestInit) => Promise<Response>) {
  const session = createSessionStore();
  const client = createVibenClient({ baseUrl: () => 'http://viben.test', fetcher });
  return { config: () => ({ baseUrl: 'http://viben.test', openBrowser: true }), session, client };
}

describe('边界', () => {
  it('非本机请求拒绝;别的路径不接管', async () => {
    const { fetcher } = makeFetcher({});
    let { res, captured } = response();
    expect(await handleVibenRoute(get(`${ROUTE_PREFIX}/session`, { remote: '10.0.0.7' }), res, deps(fetcher))).toBe(true);
    expect(captured.status).toBe(403);

    ({ res, captured } = response());
    expect(await handleVibenRoute(get('/dsh-invest/health'), res, deps(fetcher))).toBe(false);
  });

  it('未知路径 404,方法不符 405', async () => {
    const { fetcher } = makeFetcher({});
    let { res, captured } = response();
    await handleVibenRoute(get(`${ROUTE_PREFIX}/nope`), res, deps(fetcher));
    expect(captured.status).toBe(404);
    ({ res, captured } = response());
    await handleVibenRoute({ ...get(`${ROUTE_PREFIX}/login`), method: 'GET' }, res, deps(fetcher));
    expect(captured.status).toBe(405);
  });
});

describe('登录与会话', () => {
  it('没登录时 /session 回 anonymous,不打上游', async () => {
    const { fetcher, calls } = makeFetcher({});
    const { res, captured } = response();
    await handleVibenRoute(get(`${ROUTE_PREFIX}/session`), res, deps(fetcher));
    expect(captured.body).toMatchObject({ status: 'anonymous' });
    expect(calls).toEqual([]);
  });

  it('登录成功:收下上游 cookie,之后 /session 直接回 authenticated', async () => {
    const { fetcher, calls } = makeFetcher({
      '/api/auth/login': () => upstream({ success: true }, { setCookie: 'session=abc123; Path=/; HttpOnly' }),
      '/api/auth/info': () => upstream({ user: { id: 'u1', userSlug: 'xichen', displayName: '兮尘', avatarUrl: 'https://v.test/a.png' } }),
    });
    const shared = deps(fetcher);

    let { res, captured } = response();
    await handleVibenRoute(post(`${ROUTE_PREFIX}/login`, { email: 'a@b.c', password: 'pw' }), res, shared);
    expect(captured.status).toBe(200);
    expect(captured.body).toMatchObject({
      status: 'authenticated',
      user: { id: 'u1', name: '兮尘', handle: 'xichen', avatarUrl: 'https://v.test/a.png' },
    });
    expect(shared.session.get()?.auth).toEqual({ kind: 'cookie', cookie: 'session=abc123' });

    ({ res, captured } = response());
    await handleVibenRoute(get(`${ROUTE_PREFIX}/session`), res, shared);
    expect(captured.body).toMatchObject({ status: 'authenticated', user: { id: 'u1' } });
    // /session 是纯本地读取:打开首页不再等上游。
    expect(calls.filter((one) => one.startsWith('/api/auth/login'))).toHaveLength(1);
  });

  it('密码错误回 401 invalid-credentials', async () => {
    const { fetcher } = makeFetcher({ '/api/auth/login': () => upstream({ error: 'Invalid credentials' }, { status: 401 }) });
    const { res, captured } = response();
    await handleVibenRoute(post(`${ROUTE_PREFIX}/login`, { email: 'a@b.c', password: 'bad' }), res, deps(fetcher));
    expect(captured.status).toBe(401);
    expect(captured.body).toMatchObject({ code: 'invalid-credentials' });
  });

  it('上游没给 cookie 时不假装登录成功', async () => {
    const { fetcher } = makeFetcher({ '/api/auth/login': () => upstream({ success: true }) });
    const { res, captured } = response();
    await handleVibenRoute(post(`${ROUTE_PREFIX}/login`, { email: 'a@b.c', password: 'pw' }), res, deps(fetcher));
    expect(captured.status).toBe(502);
    expect(captured.body).toMatchObject({ code: 'no-session-cookie' });
  });

  it('POST 不带 application/json 时 415(挡跨站表单)', async () => {
    const { fetcher, calls } = makeFetcher({});
    const { res, captured } = response();
    await handleVibenRoute(
      post(`${ROUTE_PREFIX}/login`, { email: 'a@b.c', password: 'pw' }, { json: false }),
      res,
      deps(fetcher),
    );
    expect(captured.status).toBe(415);
    expect(calls).toEqual([]);
  });

  it('缺字段回 400,不转发上游', async () => {
    const { fetcher, calls } = makeFetcher({});
    const { res, captured } = response();
    await handleVibenRoute(post(`${ROUTE_PREFIX}/login`, { email: '', password: '' }), res, deps(fetcher));
    expect(captured.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('退出清掉本地会话,并尽力通知上游', async () => {
    const { fetcher, calls } = makeFetcher({
      '/api/auth/login': () => upstream({ success: true }, { setCookie: 'session=abc; Path=/' }),
      '/api/auth/info': () => upstream({ user: { id: 'u1', displayName: 'A' } }),
      '/api/auth/logout': () => upstream({ ok: true }),
    });
    const shared = deps(fetcher);
    let { res } = response();
    await handleVibenRoute(post(`${ROUTE_PREFIX}/login`, { email: 'a@b.c', password: 'pw' }), res, shared);
    expect(shared.session.get()).toBeDefined();

    const built = response();
    await handleVibenRoute(post(`${ROUTE_PREFIX}/logout`, {}), built.res, shared);
    expect(built.captured.body).toMatchObject({ status: 'anonymous' });
    expect(shared.session.get()).toBeUndefined();
    expect(calls.some((one) => one.startsWith('/api/auth/logout'))).toBe(true);
  });

  it('feed 401 会清掉已经过期的会话', async () => {
    const { fetcher } = makeFetcher({
      '/api/auth/login': () => upstream({ success: true }, { setCookie: 'session=abc; Path=/' }),
      '/api/auth/info': () => upstream({ user: { id: 'u1', displayName: 'A' } }),
      '/api/moments/feed?feed_type=latest&limit=20': () => upstream({ error: 'Unauthorized' }, { status: 401 }),
    });
    const shared = deps(fetcher);
    const { res } = response();
    await handleVibenRoute(post(`${ROUTE_PREFIX}/login`, { email: 'a@b.c', password: 'pw' }), res, shared);
    expect(shared.session.get()).toBeDefined();
    const feed = response();
    await handleVibenRoute(get(`${ROUTE_PREFIX}/feed?feed=latest&limit=20`), feed.res, shared);
    expect(feed.captured.status).toBe(401);
    expect(shared.session.get()).toBeUndefined();
  });
});

describe('注册', () => {
  it('注册成功:收下会话,直接算已登录', async () => {
    const { fetcher, calls } = makeFetcher({
      '/api/auth/register': () => upstream({ success: true, userId: 'u-new' }, { setCookie: 'session=fresh; Path=/' }),
      '/api/auth/info': () => upstream({ user: { id: 'u-new', username: 'newbie', userSlug: 'newbie', displayName: '新用户' } }),
    });
    const shared = deps(fetcher);
    const { res, captured } = response();
    await handleVibenRoute(post(`${ROUTE_PREFIX}/register`, {
      email: 'new@viben.test',
      username: 'newbie',
      displayName: '新用户',
      password: 'Passw0rd!',
    }), res, shared);
    expect(captured.status).toBe(200);
    expect(captured.body).toMatchObject({
      status: 'authenticated',
      user: { id: 'u-new', name: '新用户', handle: 'newbie' },
      siteUrl: 'http://viben.test',
    });
    expect(shared.session.get()?.auth).toEqual({ kind: 'cookie', cookie: 'session=fresh' });
    expect(calls.some((one) => one.startsWith('/api/auth/register'))).toBe(true);
  });

  it('显示名留空时用用户名补上', async () => {
    const { fetcher } = makeFetcher({
      '/api/auth/register': () => upstream({ success: true }, { setCookie: 'session=fresh; Path=/' }),
      '/api/auth/info': () => upstream({ user: { id: 'u2', username: 'plainname', userSlug: 'plainname' } }),
    });
    const { res, captured } = response();
    await handleVibenRoute(post(`${ROUTE_PREFIX}/register`, {
      email: 'plain@viben.test',
      username: 'plainname',
      password: 'Passw0rd!',
    }), res, deps(fetcher));
    expect(captured.status).toBe(200);
    expect(captured.body).toMatchObject({ user: { name: 'plainname' } });
  });

  it('用户名/邮箱被占:400 account-taken', async () => {
    const { fetcher } = makeFetcher({
      '/api/auth/register': () => upstream({ error: 'Email or username already taken' }, { status: 400 }),
    });
    const { res, captured } = response();
    await handleVibenRoute(post(`${ROUTE_PREFIX}/register`, {
      email: 'taken@viben.test',
      username: 'taken',
      password: 'Passw0rd!',
    }), res, deps(fetcher));
    expect(captured.status).toBe(400);
    expect(captured.body).toMatchObject({ code: 'account-taken' });
  });

  it('本地形状校验不过时不打上游', async () => {
    const { fetcher, calls } = makeFetcher({});
    const bad = [
      { email: 'a@b.c', username: 'x', password: 'Passw0rd!' },
      { email: 'a@b.c', username: 'newbie', password: 'short' },
      { email: '', username: 'newbie', password: 'Passw0rd!' },
      { email: 'a@b.c', username: 'newbie', password: 'Passw0rd!', displayName: 'x'.repeat(101) },
    ];
    for (const body of bad) {
      const { res, captured } = response();
      await handleVibenRoute(post(`${ROUTE_PREFIX}/register`, body), res, deps(fetcher));
      expect(captured.status).toBe(400);
      expect(captured.body).toMatchObject({ code: 'invalid-register-input' });
    }
    expect(calls).toEqual([]);
  });

  it('注册也要求 JSON content-type', async () => {
    const { fetcher, calls } = makeFetcher({});
    const { res, captured } = response();
    await handleVibenRoute(post(`${ROUTE_PREFIX}/register`, {
      email: 'a@b.c', username: 'newbie', password: 'Passw0rd!',
    }, { json: false }), res, deps(fetcher));
    expect(captured.status).toBe(415);
    expect(calls).toEqual([]);
  });
});

describe('动态与热榜', () => {
  const FEED_BODY = {
    items: [
      {
        moment: {
          id: 'm1',
          body: 'hello viben',
          created_at: '2026-11-15T00:00:00.000Z',
          like_count: 3,
          comment_count: 2,
          repost_count: 1,
        },
        author: { user_slug: 'xichen', display_name: '兮尘', avatar_url: 'https://v.test/a.png' },
        topics: ['btc', { name: 'macro' }],
        attachments: [{ title: '图表' }],
      },
    ],
    next_cursor: 'c2',
    has_more: true,
    fallback_feed_type: null,
  };

  it('关注流未登录时 401 login-required', async () => {
    const { fetcher } = makeFetcher({});
    const { res, captured } = response();
    await handleVibenRoute(get(`${ROUTE_PREFIX}/feed?feed=following`), res, deps(fetcher));
    expect(captured.status).toBe(401);
    expect(captured.body).toMatchObject({ code: 'login-required' });
  });

  it('发现流投影成客户端形状(href 是绝对地址)', async () => {
    const { fetcher, calls } = makeFetcher({ '/api/moments/feed': () => upstream(FEED_BODY) });
    const { res, captured } = response();
    await handleVibenRoute(get(`${ROUTE_PREFIX}/feed?feed=latest&limit=10`), res, deps(fetcher));
    expect(captured.status).toBe(200);
    expect(calls[0]).toContain('feed_type=latest');
    expect(calls[0]).toContain('limit=10');
    expect(captured.body).toMatchObject({
      feed: 'latest',
      hasMore: true,
      nextCursor: 'c2',
      items: [{
        id: 'm1',
        body: 'hello viben',
        author: { name: '兮尘', handle: 'xichen' },
        topics: ['btc', 'macro'],
        href: 'http://viben.test/moment/m1',
        likeCount: 3,
      }],
    });
  });

  it('feed 参数不认时 400', async () => {
    const { fetcher } = makeFetcher({});
    const { res, captured } = response();
    await handleVibenRoute(get(`${ROUTE_PREFIX}/feed?feed=weird`), res, deps(fetcher));
    expect(captured.status).toBe(400);
  });

  it('热榜:有排名快照就用快照', async () => {
    const { fetcher } = makeFetcher({
      '/api/rankings/published_page': () => upstream({
        items: [{ rank: 1, title: '冠军页', description: '一句话', read_url: '/u/p?tab=read' }],
      }),
    });
    const { res, captured } = response();
    await handleVibenRoute(get(`${ROUTE_PREFIX}/hot`), res, deps(fetcher));
    expect(captured.body).toMatchObject({
      source: 'ranking',
      items: [{ rank: 1, title: '冠军页', subtitle: '一句话', href: 'http://viben.test/u/p?tab=read' }],
    });
  });

  it('热榜:没有快照时退回热门搜索,并标明来源', async () => {
    const { fetcher } = makeFetcher({
      '/api/rankings/published_page': () => upstream({ items: [] }),
      '/api/search/hot': () => upstream([{ query: 'agent', count: 12 }]),
    });
    const { res, captured } = response();
    await handleVibenRoute(get(`${ROUTE_PREFIX}/hot`), res, deps(fetcher));
    expect(captured.body).toMatchObject({
      source: 'hot-search',
      items: [{ rank: 1, title: 'agent', subtitle: '12', href: 'http://viben.test/search?q=agent' }],
    });
  });
});

describe('规范化与配置', () => {
  it('sessionCookieOf 只挑带 session 的 cookie', () => {
    expect(sessionCookieOf(['theme=dark; Path=/', 'session=abc; Path=/; HttpOnly'])).toBe('session=abc');
    expect(sessionCookieOf(['theme=dark'])).toBeUndefined();
  });

  it('normalizeFeedItem 丢掉没有 id 的条目', () => {
    expect(normalizeFeedItem({ moment: {}, author: {} }, 'http://v.test')).toBeUndefined();
  });

  it('baseUrl 只接受 http(s),去掉尾斜杠与查询', () => {
    expect(normalizeBaseUrl('http://localhost:3000/')).toBe('http://localhost:3000');
    expect(normalizeBaseUrl('https://viben.example/base?x=1')).toBe('https://viben.example/base');
    expect(normalizeBaseUrl('ftp://nope')).toBe('https://viben.linxueyuan.online');
    expect(normalizeBaseUrl('nonsense')).toBe('https://viben.linxueyuan.online');
    expect(normalizeBaseUrl(undefined)).toBe('https://viben.linxueyuan.online');
    expect(readConfig({ baseUrl: ' https://v.test/ ' }).baseUrl).toBe('https://v.test');
  });
});

describe('本地缓存', () => {
  it('feed 在 TTL 内直接回缓存,不再打上游', async () => {
    let calls = 0;
    const fetcher = async (): Promise<Response> => {
      calls += 1;
      return upstream({ items: [], has_more: false });
    };
    const dir = mkdtempSync(join(tmpdir(), 'viben-routes-'));
    const cache = createVibenCache({ file: join(dir, 'viben.sqlite') });
    expect(cache).toBeDefined();
    const shared = { ...deps(fetcher), cache };
    const first = response();
    await handleVibenRoute(get(`${ROUTE_PREFIX}/feed?feed=latest&limit=20`), first.res, shared);
    expect(calls).toBe(1);
    expect(first.captured.body).toMatchObject({ cachedAt: expect.any(Number), stale: false });
    const second = response();
    await handleVibenRoute(get(`${ROUTE_PREFIX}/feed?feed=latest&limit=20`), second.res, shared);
    expect(calls).toBe(1);
    expect(second.captured.body).toMatchObject({ stale: false });
    cache?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('上游失败时回退到新鲜窗口外的旧缓存,并标 stale', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'viben-routes-'));
    const cache = createVibenCache({ file: join(dir, 'viben.sqlite') });
    cache?.writeHttp('feed:latest:20::u=anon', { feed: 'latest', items: [], hasMore: false }, Date.now() - 120_000);
    const fetcher = async (): Promise<Response> => { throw new Error('down'); };
    const shared = { ...deps(fetcher), cache };
    const { res, captured } = response();
    await handleVibenRoute(get(`${ROUTE_PREFIX}/feed?feed=latest&limit=20`), res, shared);
    expect(captured.status).toBe(200);
    expect(captured.body).toMatchObject({ stale: true, feed: 'latest' });
    cache?.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
