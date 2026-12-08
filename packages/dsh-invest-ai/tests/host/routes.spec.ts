// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createAiRouteHandler, type AiRequestLike, type AiResponseLike } from '../../src/host/routes.ts';
import type { AiAccount } from '../../src/host/account.ts';
import type { AiConfig } from '../../src/config.ts';
import type { AiStatus } from '../../src/shared/wire.ts';

const CONFIG: AiConfig = {
  baseUrl: 'https://ai.dsh-invest.com',
  openBrowser: false,
  defaultContextWindow: 128_000,
  defaultMaxTokens: 8_192,
};

const STATUS: AiStatus = {
  loggedIn: true,
  user: { id: 1, username: 'lin' },
  credentials: 'host',
  balance: { remainingQuota: 6_200_000, usedQuota: 1_600_000, requestCount: 24, perUnit: 500_000, currency: 'USD', symbol: '$', display: 'currency' },
  models: { count: 2, updatedAt: 1 },
  key: { configured: true, last4: 'cdef' },
  oauth: [],
  endpoints: { baseUrl: 'https://ai.dsh-invest.com', siteUrl: 'https://ai.dsh-invest.com', rechargeUrl: 'https://ai.dsh-invest.com/wallet' },
};

/** 账户替身。 */
function account(): AiAccount {
  return {
    status: vi.fn(async () => STATUS),
    models: () => ['a-model', 'z-model'],
    plans: async () => [{ id: 2, title: 'Pro', price: 8, currency: 'USD', totalAmount: 1, allowBalancePay: true, durationUnit: 'month', durationValue: 1 }],
    login: async () => ({ ok: true, status: STATUS }),
    register: async () => ({ ok: true, status: STATUS }),
    login2fa: async () => ({ ok: true, status: STATUS }),
    logout: async () => ({ ...STATUS, loggedIn: false }),
    refresh: async () => STATUS,
    rechargeBalance: async () => ({ ok: true }),
    openRecharge: async () => ({ url: 'https://ai.dsh-invest.com/wallet', opened: true }),
    openRegister: async () => ({ url: 'https://ai.dsh-invest.com/sign-up', opened: true }),
    snapshot: () => STATUS,
    recordFailure: () => undefined,
    subscribe: () => () => undefined,
    onModels: () => () => undefined,
    attachCredentials: () => undefined,
    restore: async () => undefined,
    modelsRefresh: async () => ({ models: [], count: 0 }),
    refreshModels: async () => ({ models: ['a-model', 'z-model'], count: 2 }),
    apiKey: async () => 'sk-x',
    invalidateKey: async () => undefined,
    site: async () => undefined,
    oauthState: async () => undefined,
    oauthExchange: async () => ({ ok: true, status: STATUS }),
    session: () => ({}),
    dispose: () => undefined,
  } as unknown as AiAccount;
}

/** 请求替身。 */
function request(input: {
  url: string;
  method?: string;
  body?: string;
  contentType?: string | null;
  remote?: string;
}): AiRequestLike {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  return {
    url: input.url,
    method: input.method ?? 'GET',
    headers: {
      ...(input.contentType === null ? {} : { 'content-type': input.contentType ?? 'application/json' }),
    },
    socket: { remoteAddress: input.remote ?? '127.0.0.1' },
    on(event, listener) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      return undefined;
    },
    destroy() {
      /* noop */
    },
    ...(input.body === undefined ? {} : {}),
  };
}

/** 响应替身。 */
function response(): AiResponseLike & { body: string; headers: Record<string, string> } {
  const out = {
    statusCode: 0,
    body: '',
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) {
      out.headers[name] = value;
    },
    end(body?: string) {
      out.body += body ?? '';
    },
    write(body: string) {
      out.body += body;
    },
    flushHeaders() {
      /* noop */
    },
    on() {
      return undefined;
    },
  };
  return out;
}

/** 带 body 的 POST 请求。 */
function post(url: string, body: string, contentType = 'application/json'): AiRequestLike {
  const base = request({ url, method: 'POST', body, contentType });
  return {
    ...base,
    on(event, listener) {
      if (event === 'data') queueMicrotask(() => listener(new TextEncoder().encode(body)));
      if (event === 'end') queueMicrotask(() => listener());
      return undefined;
    },
  };
}

describe('本机路由', () => {
  it('只处理自己的前缀,非本机拒绝', async () => {
    const handler = createAiRouteHandler({ account: account(), config: () => CONFIG });
    const foreign = response();
    expect(await handler.handle(request({ url: '/dsh-invest/health' }), foreign)).toBe(false);
    const denied = response();
    expect(await handler.handle(request({ url: '/dsh-invest-ai/status', remote: '10.0.0.1' }), denied)).toBe(true);
    expect(denied.statusCode).toBe(403);
    handler.close();
  });

  it('GET /status 返回快照,refresh=1 传下去', async () => {
    const fake = account();
    const handler = createAiRouteHandler({ account: fake, config: () => CONFIG });
    const res = response();
    await handler.handle(request({ url: '/dsh-invest-ai/status?refresh=1' }), res);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ loggedIn: true });
    expect(fake.status).toHaveBeenCalledWith({ refresh: true });
    handler.close();
  });

  it('GET /models 与 /plans 返回清单', async () => {
    const handler = createAiRouteHandler({ account: account(), config: () => CONFIG });
    const models = response();
    await handler.handle(request({ url: '/dsh-invest-ai/models' }), models);
    expect(JSON.parse(models.body)).toMatchObject({ models: ['a-model', 'z-model'], count: 2 });
    const plans = response();
    await handler.handle(request({ url: '/dsh-invest-ai/plans' }), plans);
    expect(JSON.parse(plans.body).plans[0].title).toBe('Pro');
    handler.close();
  });

  it('POST /login 收 JSON,非 JSON 415,bad JSON 400', async () => {
    const handler = createAiRouteHandler({ account: account(), config: () => CONFIG });
    const wrong = response();
    await handler.handle(request({ url: '/dsh-invest-ai/login', method: 'POST', contentType: 'text/plain' }), wrong);
    expect(wrong.statusCode).toBe(415);
    const bad = response();
    await handler.handle(post('/dsh-invest-ai/login', '{'), bad);
    expect(bad.statusCode).toBe(400);
    const ok = response();
    await handler.handle(post('/dsh-invest-ai/login', '{"username":"lin","password":"secret"}'), ok);
    expect(ok.statusCode).toBe(200);
    expect(JSON.parse(ok.body)).toMatchObject({ ok: true, status: { loggedIn: true } });
    handler.close();
  });

  it('POST /recharge/balance 与 /open-recharge', async () => {
    const handler = createAiRouteHandler({ account: account(), config: () => CONFIG });
    const pay = response();
    await handler.handle(post('/dsh-invest-ai/recharge/balance', '{"planId":2}'), pay);
    expect(pay.statusCode).toBe(200);
    expect(JSON.parse(pay.body)).toMatchObject({ planId: 2 });
    const open = response();
    await handler.handle(post('/dsh-invest-ai/open-recharge', '{}'), open);
    expect(JSON.parse(open.body)).toMatchObject({ opened: true });
    handler.close();
  });

  it('GET /events 是 SSE,broadcast 推 changed', async () => {
    const handler = createAiRouteHandler({ account: account(), config: () => CONFIG });
    const res = response();
    await handler.handle(request({ url: '/dsh-invest-ai/events' }), res);
    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(res.body).toContain('event: changed');
    res.body = '';
    handler.broadcast();
    expect(res.body).toBe('event: changed\ndata: {}\n\n');
    handler.close();
  });

  it('OAuth 未接线时 503', async () => {
    const handler = createAiRouteHandler({ account: account(), config: () => CONFIG });
    const res = response();
    await handler.handle(post('/dsh-invest-ai/oauth/start', '{"provider":"github"}'), res);
    expect(res.statusCode).toBe(503);
    handler.close();
  });
});
