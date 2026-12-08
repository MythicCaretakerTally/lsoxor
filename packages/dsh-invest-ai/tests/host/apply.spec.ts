import { describe, expect, it, vi } from 'vitest';
import { apply, type HostCtx } from '../../src/index.ts';
import type { AiConfig } from '../../src/config.ts';

const CONFIG: AiConfig = {
  baseUrl: 'https://ai.dsh-invest.com',
  openBrowser: false,
  defaultContextWindow: 128_000,
  defaultMaxTokens: 8_192,
};

/** JSON。 */
function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

/** 假宿主。 */
function makeHost() {
  const injections: Array<{ deps: readonly string[]; run: (injected: { get(name: string): unknown }) => (() => void) | void }> = [];
  const effects: Array<() => void> = [];
  const routes: Array<{ kind: string; path: string; handler: unknown }> = [];
  const registrations: unknown[] = [];
  const actions: Array<{ name: string }> = [];
  const hints: string[] = [];
  const adapters: Array<{ providers: string[]; adapter: unknown; dispose: () => void }> = [];
  const ctx: HostCtx = {
    effect(fn) {
      const off = fn();
      if (typeof off === 'function') effects.push(off);
    },
    inject(deps, fn) {
      injections.push({ deps, run: fn });
    },
    emit: vi.fn(),
    logger: { warn: () => undefined, info: () => undefined },
  };
  const credentials = {
    async resolve(ref: string) {
      return ref === 'DSH_INVEST_AI_TOKEN' ? { value: 'sk-key' } : undefined;
    },
    async set() { /* noop */ },
    async unset() { /* noop */ },
    async readRecord() {
      return {
        kind: 'grant',
        payload: {
          refreshToken: 'r',
          sessionId: 's',
          accessToken: 'jwt',
          accessExpiresAt: Date.now() + 900_000,
        },
      };
    },
    async modifyRecord() { return undefined; },
    async deleteRecord() { /* noop */ },
  };
  const llm = {
    registerAdapter(providers: string[], adapter: unknown) {
      const face = adapter as { providerInfo(provider: string): { id: string; name: string }; providerRetryPolicy(provider: string): unknown };
      const info = face.providerInfo(providers[0] as string);
      if (info.id !== providers[0]) throw new Error('providerInfo id mismatch');
      face.providerRetryPolicy(providers[0] as string);
      let disposed = false;
      const handle = () => { disposed = true; };
      adapters.push({ providers, adapter, dispose: handle });
      return handle;
    },
  };
  const investActions = {
    register(action: unknown) {
      actions.push(action as { name: string });
      return () => undefined;
    },
    describe(_id: string, text: string) {
      hints.push(text);
      return () => undefined;
    },
  };
  const webServer = {
    register(route: { kind: string; path: string; handler: unknown }) {
      routes.push(route);
      return () => undefined;
    },
  };
  return { ctx, injections, effects, routes, registrations, actions, hints, adapters, credentials, llm, investActions, webServer };
}

describe('host apply', () => {
  it('注册路由、动作,并在恢复会话后注册 provider', async () => {
    const host = makeHost();
    const fetchImpl = vi.fn(async (url: string) => {
      const path = new URL(url).pathname;
      if (path === '/api/status') {
        return json({
          success: true,
          data: {
            quota_per_unit: 500_000,
            quota_display_type: 'USD',
            custom_currency_symbol: '$',
            server_address: 'https://ai.dsh-invest.com',
            password_login_enabled: true,
            register_enabled: true,
          },
        });
      }
      if (path === '/api/user/self') {
        return json({ success: true, data: { id: 1, username: 'lin', quota: 500_000, used_quota: 0, request_count: 0 } });
      }
      if (path === '/api/subscription/self') return json({ success: true, data: { subscriptions: [] } });
      if (path === '/api/user/models') return json({ success: true, data: ['m1', 'm2'] });
      throw new Error(`unhandled ${path}`);
    });

    apply(host.ctx, { baseUrl: 'https://ai.dsh-invest.com' }, {
      fetcher: fetchImpl as never,
      openExternal: async () => false,
    });

    const values: Record<string, unknown> = {
      credentials: host.credentials,
      llm: host.llm,
      investActions: host.investActions,
      webServer: host.webServer,
    };
    for (const injection of host.injections) {
      const injected = { get: (name: string) => values[name] };
      const cleanup = injection.run(injected);
      if (typeof cleanup === 'function') host.effects.push(cleanup);
    }

    // 恢复会话是异步的:让 fetch 链跑完。
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    await new Promise((resolve) => { setTimeout(resolve, 0); });

    expect(host.routes.map((route) => route.path)).toContain('/dsh-invest-ai');
    const names = host.actions.map((action) => action.name);
    expect(names).toContain('me.token_plan.login');
    expect(names).toContain('me.token_plan.recharge_balance');
    expect(host.hints.join('\n')).toContain('me.token_plan.*');
    expect(host.adapters).toHaveLength(1);
    expect(host.adapters[0]?.providers).toEqual(['dsh-invest-ai']);

    for (const dispose of host.effects.splice(0).reverse()) dispose();
    expect(host.adapters[0]?.dispose).toBeTypeOf('function');
    expect(CONFIG.baseUrl).toBe('https://ai.dsh-invest.com');
  });
});
