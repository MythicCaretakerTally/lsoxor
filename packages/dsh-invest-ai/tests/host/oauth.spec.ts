// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createOAuthFlow } from '../../src/host/oauth.ts';
import type { AiAccount } from '../../src/host/account.ts';
import type { SiteInfo } from '../../src/host/upstream.ts';

/** 站点。 */
const SITE: SiteInfo = {
  quotaPerUnit: 500_000,
  displayType: 'currency',
  symbol: '$',
  currency: 'USD',
  rate: 1,
  serverAddress: 'https://ai.dsh-invest.com',
  registerEnabled: true,
  passwordLoginEnabled: true,
  passwordRegisterEnabled: true,
  passwordEncryption: false,
  turnstile: false,
  emailVerification: false,
  oauthProviders: ['github'],
  githubClientId: 'client-1',
};

/** 账户面。 */
function account(overrides: Partial<AiAccount> = {}): AiAccount {
  return {
    site: async () => SITE,
    oauthState: async () => 'state-1',
    oauthExchange: vi.fn(async () => ({ ok: true as const, status: {} as never })),
    ...overrides,
  } as unknown as AiAccount;
}

describe('OAuth loopback', () => {
  it('把 code + state 交给站点交换,并轮询到 done', async () => {
    const exchange = vi.fn(async () => ({ ok: true as const, status: {} as never }));
    const flow = createOAuthFlow({
      account: account({ oauthExchange: exchange }),
      openExternal: async () => true,
      timeoutMs: 5_000,
    });
    const started = await flow.start('github');
    expect(started.ok).toBe(true);
    if (!started.ok) throw new Error('expected start');
    const url = new URL(started.url);
    expect(url.searchParams.get('client_id')).toBe('client-1');
    expect(url.searchParams.get('state')).toBe('state-1');
    const redirect = url.searchParams.get('redirect_uri');
    expect(redirect).toContain('http://127.0.0.1:');
    const callback = new URL(redirect as string);
    callback.searchParams.set('code', 'code-1');
    callback.searchParams.set('state', 'state-1');
    const response = await fetch(callback.toString());
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('登录成功');
    expect(exchange).toHaveBeenCalledWith('github', 'code-1', 'state-1');
    expect(flow.poll('state-1')).toMatchObject({ status: 'done' });
    flow.dispose();
  });

  it('站点未启用该提供商时直接拒绝', async () => {
    const flow = createOAuthFlow({
      account: account({ site: async () => ({ ...SITE, oauthProviders: [] }) }),
      openExternal: async () => true,
    });
    expect(await flow.start('github')).toEqual({ ok: false, code: 'oauth-unavailable' });
    flow.dispose();
  });

  it('state 不匹配的 callback 不消费流程', async () => {
    const flow = createOAuthFlow({
      account: account(),
      openExternal: async () => true,
      timeoutMs: 5_000,
    });
    const started = await flow.start('github');
    if (!started.ok) throw new Error('expected start');
    const redirect = new URL(started.url).searchParams.get('redirect_uri') as string;
    const callback = new URL(redirect);
    callback.searchParams.set('code', 'code-1');
    callback.searchParams.set('state', 'wrong');
    const response = await fetch(callback.toString());
    expect(response.status).toBe(400);
    expect(flow.poll('state-1')).toMatchObject({ status: 'pending' });
    flow.cancel('state-1');
    expect(flow.poll('state-1')).toMatchObject({ status: 'expired', code: 'cancelled' });
    flow.dispose();
  });
});
