// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createTurnstileFlow } from '../../src/host/turnstile.ts';
import type { AiAccount } from '../../src/host/account.ts';
import type { AiStatus } from '../../src/shared/wire.ts';

const STATUS: AiStatus = {
  loggedIn: true,
  credentials: 'host',
  models: { count: 1 },
  key: { configured: true, last4: 'cdef' },
  oauth: [],
  endpoints: { baseUrl: 'https://ai.dsh-invest.com', siteUrl: 'https://ai.dsh-invest.com', rechargeUrl: 'https://ai.dsh-invest.com/wallet' },
};

describe('Turnstile 挑战流', () => {
  it('挑战页回跳本机后带 token 登录,轮询拿到状态', async () => {
    const login = vi.fn(async () => ({ ok: true as const, status: STATUS }));
    const account = { login } as unknown as AiAccount;
    const flow = createTurnstileFlow({ account });

    const started = await flow.start({
      username: 'lin',
      password: 'secret',
      siteUrl: 'https://ai.dsh-invest.com',
    });
    if (!started.ok) throw new Error(started.code);
    const challenge = new URL(started.url);
    expect(challenge.pathname).toBe('/turnstile.html');
    const callback = challenge.searchParams.get('redirect');
    expect(callback).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/turnstile\?state=/);

    const response = await fetch(`${callback}&turnstile=token-1`);
    expect(response.status).toBe(200);
    expect(login).toHaveBeenCalledWith('lin', 'secret', 'token-1');
    expect(flow.poll(started.state)).toEqual({
      status: 'done',
      result: { ok: true, status: STATUS },
    });
    flow.dispose();
  });

  it('没有 token 就回调:进入错误态,不登录', async () => {
    const login = vi.fn(async () => ({ ok: true as const, status: STATUS }));
    const account = { login } as unknown as AiAccount;
    const flow = createTurnstileFlow({ account });
    const started = await flow.start({ username: 'lin', password: 'secret', siteUrl: 'https://ai.dsh-invest.com' });
    if (!started.ok) throw new Error(started.code);
    const callback = new URL(started.url).searchParams.get('redirect');
    await fetch(callback ?? '');
    expect(login).not.toHaveBeenCalled();
    expect(flow.poll(started.state)).toEqual({ status: 'error', code: 'turnstile' });
    flow.dispose();
  });
});
