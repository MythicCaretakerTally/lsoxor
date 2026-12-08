// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createSessionStore } from '../../src/host/session.ts';
import {
  createUpstream,
  errorCodeOfMessage,
  refreshCookieOf,
  type FetchLike,
} from '../../src/host/upstream.ts';

/** 一个请求记录。 */
interface Call {
  readonly url: string;
  readonly init?: RequestInit;
}

/** 按路径路由的 fetch 替身。 */
function router(routes: Record<string, (init?: RequestInit) => Response>): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, ...(init === undefined ? {} : { init }) });
    const path = new URL(url).pathname + new URL(url).search;
    const key = `${init?.method ?? 'GET'} ${path}`;
    const handler = routes[key] ?? routes[path] ?? routes[`* ${path}`];
    if (handler === undefined) throw new Error(`unhandled ${key}`);
    return handler(init);
  };
  return { fetch, calls };
}

/** JSON 响应。 */
function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
}

/** 当前秒。 */
const now = Math.floor(Date.now() / 1000);

/** 站点状态响应。 */
function site(overrides: Record<string, unknown> = {}): Response {
  return json({
    success: true,
    data: {
      quota_per_unit: 500_000,
      quota_display_type: 'USD',
      custom_currency_symbol: '$',
      server_address: 'https://ai.dsh-invest.com',
      register_enabled: true,
      password_login_enabled: true,
      password_register_enabled: true,
      password_login_encryption_enabled: false,
      turnstile_check: false,
      email_verification: false,
      github_oauth: false,
      version: 'v1.0.0-rc.52',
      ...overrides,
    },
  });
}

/** 登录响应。 */
function login(): Response {
  return json({
    success: true,
    data: {
      access_token: 'jwt-1',
      access_expires_at: now + 900,
      user: { id: 1, username: 'lin', display_name: 'Lin', quota: 1_000_000, used_quota: 500_000, request_count: 3, group: 'default' },
      session: { sid: 's1' },
    },
  }, { headers: { 'set-cookie': 'new_api_refresh=r1; Path=/api/user/auth; HttpOnly; SameSite=Strict' } });
}

/** 自述响应。 */
function self(): Response {
  return json({
    success: true,
    data: { id: 1, username: 'lin', display_name: 'Lin', quota: 1_000_000, used_quota: 500_000, request_count: 3, group: 'default' },
  });
}

/** 令牌页。 */
function tokens(items: unknown[]): Response {
  return json({ success: true, data: { page: 1, page_size: 20, total: items.length, items } });
}

describe('上游客户端', () => {
  it('登录、续期 cookie、拿模型使用的 sk- key', async () => {
    const fake = router({
      'GET /api/status': () => site(),
      'POST /api/user/login': () => login(),
      'GET /api/token/?p=1&page_size=100': () => tokens([
        { id: 7, name: 'DSH Token Plan', status: 1, expired_time: -1, created_time: 1 },
      ]),
      'POST /api/token/7/key': () => json({ success: true, data: { key: 'abcdef' } }),
    });
    const session = createSessionStore();
    const upstream = createUpstream({ baseUrl: () => 'https://ai.dsh-invest.com', session, fetcher: fake.fetch });

    const result = await upstream.login({ username: 'lin', password: 'secret' });
    expect(result).toEqual({ ok: true, kind: 'done' });
    expect(session.get().accessToken).toBe('jwt-1');
    expect(session.get().refreshToken).toBe('r1');
    expect(session.get().sessionId).toBe('s1');

    const key = await upstream.ensureApiKey();
    expect(key).toEqual({ ok: true, value: 'sk-abcdef' });
    expect(session.get().apiKey).toBe('sk-abcdef');
    const reveal = fake.calls.find((one) => one.url.endsWith('/api/token/7/key'));
    expect(new Headers(reveal?.init?.headers).get('authorization')).toBe('Bearer jwt-1');
  });

  it('站点要求 Turnstile 时登录直接返回 turnstile,不发登录请求', async () => {
    const fake = router({
      'GET /api/status': () => site({ turnstile_check: true }),
    });
    const session = createSessionStore();
    const upstream = createUpstream({ baseUrl: () => 'https://ai.dsh-invest.com', session, fetcher: fake.fetch });
    expect(await upstream.login({ username: 'lin', password: 'secret' })).toEqual({ ok: false, code: 'turnstile' });
    expect(fake.calls.some((one) => one.url.endsWith('/api/user/login'))).toBe(false);
  });

  it('带 Turnstile token 时登录 URL 带 query', async () => {
    const fake = router({
      'GET /api/status': () => site({ turnstile_check: true }),
      'POST /api/user/login?turnstile=t': () => login(),
    });
    const session = createSessionStore();
    const upstream = createUpstream({ baseUrl: () => 'https://ai.dsh-invest.com', session, fetcher: fake.fetch });
    expect(await upstream.login({ username: 'lin', password: 'secret', turnstile: 't' })).toEqual({ ok: true, kind: 'done' });
    expect(fake.calls.some((one) => one.url.endsWith('/api/user/login?turnstile=t'))).toBe(true);
    expect(session.get().accessToken).toBe('jwt-1');
  });

  it('续期轮换 refresh token,并更新 access token', async () => {
    const fake = router({
      'POST /api/user/auth/refresh': () => json({
        success: true,
        data: {
          access_token: 'jwt-2',
          access_expires_at: now + 900,
          user: { id: 1, username: 'lin', quota: 1_000_000, used_quota: 500_000, request_count: 3 },
          session: { sid: 's1' },
        },
      }, { headers: { 'set-cookie': 'new_api_refresh=r2; Path=/api/user/auth; HttpOnly' } }),
    });
    const session = createSessionStore();
    await session.set({ refreshToken: 'r1', sessionId: 's1', accessToken: 'old', accessExpiresAt: 0 });
    const upstream = createUpstream({ baseUrl: () => 'https://ai.dsh-invest.com', session, fetcher: fake.fetch });
    const result = await upstream.refresh();
    expect(result).toEqual({ ok: true });
    expect(session.get().accessToken).toBe('jwt-2');
    expect(session.get().refreshToken).toBe('r2');
    const refreshCall = fake.calls[0];
    expect(new Headers(refreshCall?.init?.headers).get('cookie')).toBe('new_api_refresh=r1');
    expect(new Headers(refreshCall?.init?.headers).get('x-auth-session')).toBe('s1');
    expect(new Headers(refreshCall?.init?.headers).get('origin')).toBe('https://ai.dsh-invest.com');
  });

  it('业务错误是 HTTP 200 + success:false,按消息折成稳定码', async () => {
    const fake = router({
      'GET /api/status': () => site(),
      'POST /api/user/login': () => json({ success: false, message: 'Username or password is incorrect, or user has been banned' }),
    });
    const session = createSessionStore();
    const upstream = createUpstream({ baseUrl: () => 'https://ai.dsh-invest.com', session, fetcher: fake.fetch });
    const result = await upstream.login({ username: 'lin', password: 'bad' });
    expect(result).toEqual({ ok: false, code: 'invalid-credentials', message: 'Username or password is incorrect, or user has been banned' });
    expect(session.get()).toEqual({});
  });

  it('模型清单去重排序;订阅与套餐取 data', async () => {
    const fake = router({
      'GET /api/user/models': () => json({ success: true, data: ['z-model', 'a-model', 'a-model'] }),
      'GET /api/subscription/self': () => json({
        success: true,
        data: {
          subscriptions: [{
            subscription: {
              plan_id: 2,
              status: 'active',
              amount_total: 1000,
              amount_used: 250,
              start_time: now - 100,
              end_time: now + 86_400,
            },
          }],
        },
      }),
      'GET /api/subscription/plans': () => json({
        success: true,
        data: [{ plan: { id: 2, title: 'Pro', price_amount: 8, currency: 'USD', total_amount: 1000, duration_unit: 'month', duration_value: 1 } }],
      }),
    });
    const session = createSessionStore();
    await session.set({ accessToken: 'jwt', accessExpiresAt: Date.now() + 900_000 });
    const upstream = createUpstream({ baseUrl: () => 'https://ai.dsh-invest.com', session, fetcher: fake.fetch });
    expect(await upstream.models()).toEqual({ ok: true, value: ['a-model', 'z-model'] });
    const subscription = await upstream.subscriptions();
    expect(subscription.ok && subscription.value?.amountUsed).toBe(250);
    const plans = await upstream.plans();
    expect(plans.ok && plans.value[0]?.title).toBe('Pro');
  });

  it('没有现成 token 时创建并只取新 token 的 key', async () => {
    let listed = 0;
    const fake = router({
      'GET /api/token/?p=1&page_size=100': () => {
        listed += 1;
        return listed === 1
          ? tokens([])
          : tokens([{ id: 9, name: 'DSH Token Plan', status: 1, expired_time: -1, created_time: 2 }]);
      },
      'POST /api/token/': () => json({ success: true }),
      'POST /api/token/9/key': () => json({ success: true, data: { key: 'newkey' } }),
    });
    const session = createSessionStore();
    await session.set({ accessToken: 'jwt', accessExpiresAt: Date.now() + 900_000 });
    const upstream = createUpstream({ baseUrl: () => 'https://ai.dsh-invest.com', session, fetcher: fake.fetch });
    const result = await upstream.ensureApiKey();
    expect(result).toEqual({ ok: true, value: 'sk-newkey' });
    const create = fake.calls.find((one) => one.url.endsWith('/api/token/') && one.init?.method === 'POST');
    const body = JSON.parse(String(create?.init?.body)) as Record<string, unknown>;
    expect(body['unlimited_quota']).toBe(true);
    expect(body['expired_time']).toBe(-1);
  });

  it('错误码与 cookie 解析', () => {
    expect(errorCodeOfMessage('New user registration has been disabled by administrator')).toBe('register-disabled');
    expect(errorCodeOfMessage('Verification code is incorrect or has expired')).toBe('email-verification');
    expect(errorCodeOfMessage('Username already exists or has been deleted')).toBe('user-exists');
    expect(errorCodeOfMessage('Maximum number of tokens reached (50)')).toBe('token-limit');
    expect(errorCodeOfMessage('Insufficient balance')).toBe('insufficient-balance');
    expect(errorCodeOfMessage('This plan does not allow balance redemption')).toBe('balance-pay-disabled');
    expect(errorCodeOfMessage('Purchase limit for this plan has been reached')).toBe('purchase-limit');
    expect(errorCodeOfMessage('Subscription plan is not enabled')).toBe('plan-unavailable');
    expect(errorCodeOfMessage('Payment, redemption, subscription, and invitation reward features are disabled.')).toBe('payment-disabled');
    const headers = new Headers();
    headers.append('set-cookie', 'new_api_has_session=1; Path=/; SameSite=Strict');
    headers.append('set-cookie', 'new_api_refresh=abc.def; Path=/api/user/auth; HttpOnly');
    expect(refreshCookieOf(headers)).toBe('abc.def');
  });

  it('网络错误折成 network,不抛', async () => {
    const session = createSessionStore();
    const upstream = createUpstream({
      baseUrl: () => 'https://ai.dsh-invest.com',
      session,
      fetcher: vi.fn(async () => { throw new Error('offline'); }) as unknown as FetchLike,
    });
    expect(await upstream.site()).toEqual({ ok: false, code: 'network' });
  });
});
