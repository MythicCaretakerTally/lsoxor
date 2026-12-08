import { describe, expect, it, vi } from 'vitest';
import { createAiAccount } from '../../src/host/account.ts';
import type { AiConfig } from '../../src/config.ts';
import type { FetchLike } from '../../src/host/upstream.ts';

const now = Math.floor(Date.now() / 1000);

const CONFIG: AiConfig = {
  baseUrl: 'https://ai.dsh-invest.com',
  openBrowser: false,
  defaultContextWindow: 128_000,
  defaultMaxTokens: 8_192,
};

/** JSON 响应。 */
function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
}

/** 账户接口路由。 */
function routes(overrides: Record<string, () => Response> = {}): FetchLike {
  const table: Record<string, () => Response> = {
    'GET /api/status': () => json({
      success: true,
      data: {
        quota_per_unit: 500_000,
        quota_display_type: 'USD',
        custom_currency_symbol: '$',
        server_address: 'https://ai.dsh-invest.com',
        register_enabled: true,
        password_login_enabled: true,
        password_register_enabled: true,
      },
    }),
    'POST /api/user/login': () => json({
      success: true,
      data: {
        access_token: 'jwt',
        access_expires_at: now + 900,
        user: { id: 1, username: 'lin', quota: 6_200_000, used_quota: 1_600_000, request_count: 24, group: 'default' },
        session: { sid: 's1' },
      },
    }, { headers: { 'set-cookie': 'new_api_refresh=r1; Path=/api/user/auth; HttpOnly' } }),
    'GET /api/token/?p=1&page_size=100': () => json({
      success: true,
      data: { items: [{ id: 7, name: 'DSH Token Plan', status: 1, expired_time: -1, created_time: 1 }] },
    }),
    'POST /api/token/7/key': () => json({ success: true, data: { key: 'abcdef' } }),
    'GET /api/user/self': () => json({
      success: true,
      data: { id: 1, username: 'lin', quota: 6_200_000, used_quota: 1_600_000, request_count: 24, group: 'default' },
    }),
    'GET /api/subscription/self': () => json({
      success: true,
      data: {
        subscriptions: [{
          subscription: {
            plan_id: 2,
            status: 'active',
            amount_total: 2_600_000,
            amount_used: 1_600_000,
            start_time: now - 1000,
            end_time: now + 86_400,
          },
        }],
      },
    }),
    'GET /api/user/models': () => json({ success: true, data: ['z-model', 'a-model'] }),
    'GET /api/subscription/plans': () => json({
      success: true,
      data: [{ plan: { id: 2, title: 'Pro', price_amount: 8, currency: 'USD', total_amount: 2_600_000, duration_unit: 'month', duration_value: 1 } }],
    }),
    'POST /api/subscription/balance/pay': () => json({ success: true, data: null }),
    ...overrides,
  };
  return async (url, init) => {
    const path = new URL(url).pathname + new URL(url).search;
    const key = `${init?.method ?? 'GET'} ${path}`;
    const handler = table[key];
    if (handler === undefined) throw new Error(`unhandled ${key}`);
    return handler();
  };
}

describe('账户面', () => {
  it('登录后组成余额、订阅、模型与 key 状态', async () => {
    const account = createAiAccount({ config: () => CONFIG, fetcher: routes(), openBrowser: async () => true });
    const result = await account.login('lin', 'secret');
    expect(result.ok).toBe(true);
    if (!result.ok || 'twoFactor' in result) throw new Error('expected status');
    expect(result.status.loggedIn).toBe(true);
    expect(result.status.user?.username).toBe('lin');
    expect(result.status.balance?.remainingQuota).toBe(6_200_000);
    expect(result.status.subscription?.amountUsed).toBe(1_600_000);
    expect(result.status.models.count).toBe(2);
    expect(result.status.key).toMatchObject({ configured: true, last4: 'cdef' });
    expect(result.status.oauth).toEqual([]);
    expect(account.models()).toEqual(['a-model', 'z-model']);
    const plans = await account.plans();
    expect(plans[0]?.title).toBe('Pro');
    account.dispose();
  });

  it('读状态只更新快照,不通知订阅者', async () => {
    const account = createAiAccount({ config: () => CONFIG, fetcher: routes(), openBrowser: async () => true });
    await account.login('lin', 'secret');
    let notified = 0;
    account.subscribe(() => { notified += 1; });

    await account.status({ refresh: true });
    await account.status({ refresh: true });
    expect(notified).toBe(0);

    account.recordFailure('ACCOUNT_QUOTA');
    expect(notified).toBe(1);
    account.dispose();
  });

  it('登录期间并发读状态也会补上 key,且只建一次', async () => {
    let selfCalls = 0;
    let tokenListCalls = 0;
    let keyCalls = 0;
    const base = routes();
    const fetcher: FetchLike = async (url, init) => {
      const path = new URL(url).pathname + new URL(url).search;
      if (path === '/api/user/self') selfCalls += 1;
      if (path.startsWith('/api/token/?')) tokenListCalls += 1;
      if (path === '/api/token/7/key') keyCalls += 1;
      return base(url, init);
    };
    const account = createAiAccount({ config: () => CONFIG, fetcher, openBrowser: async () => true });

    const login = account.login('lin', 'secret');
    await vi.waitFor(() => { expect(selfCalls).toBeGreaterThan(0); });
    const status = await account.status();
    const result = await login;

    expect(status.loggedIn).toBe(true);
    expect(status.key).toMatchObject({ configured: true, last4: 'cdef' });
    expect(result.ok).toBe(true);
    expect(tokenListCalls).toBe(1);
    expect(keyCalls).toBe(1);
    account.dispose();
  });

  it('最近一次失败只记码与时间,并保留余额', async () => {
    const account = createAiAccount({ config: () => CONFIG, fetcher: routes(), openBrowser: async () => true });
    await account.login('lin', 'secret');
    account.recordFailure('ACCOUNT_QUOTA');
    const snapshot = account.snapshot();
    expect(snapshot.lastFailure?.code).toBe('ACCOUNT_QUOTA');
    expect(snapshot.balance?.remainingQuota).toBe(6_200_000);
    account.clearFailure();
    expect(account.snapshot().lastFailure).toBeUndefined();
    account.dispose();
  });

  it('用余额购买后重读状态', async () => {
    let paid = false;
    const account = createAiAccount({
      config: () => CONFIG,
      fetcher: routes({
        'POST /api/subscription/balance/pay': () => {
          paid = true;
          return json({ success: true, data: null });
        },
      }),
      openBrowser: async () => true,
    });
    await account.login('lin', 'secret');
    expect(await account.rechargeBalance(2)).toEqual({ ok: true });
    expect(paid).toBe(true);
    account.dispose();
  });

  it('打开充值页返回 URL 与 opened', async () => {
    const opened = vi.fn(async () => true);
    const account = createAiAccount({ config: () => CONFIG, fetcher: routes(), openBrowser: opened });
    expect(await account.openRecharge()).toEqual({
      url: 'https://ai.dsh-invest.com/wallet',
      opened: true,
    });
    expect(opened).toHaveBeenCalledWith('https://ai.dsh-invest.com/wallet');
    account.dispose();
  });

  it('打开注册页返回 URL 与 opened', async () => {
    const opened = vi.fn(async () => true);
    const account = createAiAccount({ config: () => CONFIG, fetcher: routes(), openBrowser: opened });
    expect(await account.openRegister()).toEqual({
      url: 'https://ai.dsh-invest.com/sign-up',
      opened: true,
    });
    expect(opened).toHaveBeenCalledWith('https://ai.dsh-invest.com/sign-up');
    account.dispose();
  });

  it('退出后回到匿名', async () => {
    const account = createAiAccount({ config: () => CONFIG, fetcher: routes(), openBrowser: async () => true });
    await account.login('lin', 'secret');
    const next = await account.logout();
    expect(next.loggedIn).toBe(false);
    expect(next.models.count).toBe(0);
    expect(account.models()).toEqual([]);
    account.dispose();
  });
});
