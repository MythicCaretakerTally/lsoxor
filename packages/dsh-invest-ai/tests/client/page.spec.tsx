// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { createTokenPlanPage } from '../../src/client/components/page.tsx';
import { TokenPlanStore } from '../../src/client/store.ts';
import { createLocaleSource } from '../../src/client/i18n.ts';
import type { TokenPlanApi } from '../../src/client/api.ts';
import type { AiStatus } from '../../src/shared/wire.ts';
import { flush, mount } from './kit.ts';

const now = Math.floor(Date.now() / 1000);

/** 登录状态。 */
function loggedIn(overrides: Partial<AiStatus> = {}): AiStatus {
  return {
    loggedIn: true,
    user: { id: 1, username: 'lin', displayName: 'Lin', email: 'lin@example.com' },
    credentials: 'host',
    balance: {
      remainingQuota: 6_200_000,
      usedQuota: 1_600_000,
      requestCount: 24,
      perUnit: 500_000,
      currency: 'USD',
      symbol: '$',
      display: 'currency',
    },
    subscription: {
      planId: 2,
      title: 'Pro',
      status: 'active',
      amountTotal: 2_600_000,
      amountUsed: 1_600_000,
      remaining: 1_000_000,
      startTime: now - 1000,
      endTime: now + 86_400,
    },
    models: { count: 2, updatedAt: 1 },
    key: { configured: true, last4: 'cdef' },
    oauth: [],
    endpoints: {
      baseUrl: 'https://ai.dsh-invest.com',
      siteUrl: 'https://ai.dsh-invest.com',
      rechargeUrl: 'https://ai.dsh-invest.com/wallet',
    },
    ...overrides,
  };
}

/** 匿名状态。 */
function anonymous(): AiStatus {
  return {
    loggedIn: false,
    credentials: 'host',
    models: { count: 0 },
    key: { configured: false },
    oauth: [],
    endpoints: {
      baseUrl: 'https://ai.dsh-invest.com',
      siteUrl: 'https://ai.dsh-invest.com',
      rechargeUrl: 'https://ai.dsh-invest.com/wallet',
    },
  };
}

/** 假 API。 */
function fakeApi(status: AiStatus, options: {
  models?: readonly string[];
  statusError?: string;
} = {}): TokenPlanApi & { recharge: ReturnType<typeof vi.fn> } {
  return {
    status: async () => options.statusError === undefined
      ? { ok: true, value: status }
      : { ok: false, code: options.statusError, message: options.statusError },
    refresh: async () => options.statusError === undefined
      ? { ok: true, value: status }
      : { ok: false, code: options.statusError, message: options.statusError },
    models: async () => ({ ok: true, value: { models: options.models ?? [], count: options.models?.length ?? 0 } }),
    plans: async () => ({
      ok: true,
      value: {
        plans: [{ id: 2, title: 'Pro', price: 8, currency: 'USD', totalAmount: 2_600_000, allowBalancePay: true, durationUnit: 'month', durationValue: 1 }],
      },
    }),
    recharge: vi.fn(async (planId: number) => ({ ok: true as const, value: { planId, status } })),
    login: async () => ({ ok: true, value: { status } }),
    login2fa: async () => ({ ok: true, value: { status } }),
    turnstilePoll: async () => ({ ok: true, value: { status: 'pending' } }),
    turnstileCancel: async () => ({ ok: true, value: undefined }),
    logout: async () => ({ ok: true, value: anonymous() }),
    oauthStart: async () => ({ ok: true, value: { state: 's', url: 'https://example.com', opened: true } }),
    oauthPoll: async () => ({ ok: true, value: { status: 'pending' } }),
    oauthCancel: async () => ({ ok: true, value: undefined }),
  } as unknown as TokenPlanApi & { recharge: ReturnType<typeof vi.fn> };
}

/** 造 store 并读一次。 */
async function storeOf(status: AiStatus, options: { models?: readonly string[]; statusError?: string } = {}): Promise<TokenPlanStore> {
  const store = new TokenPlanStore(fakeApi(status, options));
  await store.refresh();
  return store;
}

/** 渲染页面。 */
function renderPage(store: TokenPlanStore) {
  const Page = createTokenPlanPage(store, createLocaleSource());
  return mount(createElement(Page, { params: {}, back: () => undefined, t: (key: string) => key }));
}


/** 写一个受控 input 并让 React 收到 change。 */
function setInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Token Plan 页面', () => {
  it('未登录:只有登录入口与网页注册', async () => {
    const store = await storeOf(anonymous());
    const view = renderPage(store);
    await flush();
    expect(view.text()).toContain('Sign in');
    expect(view.text()).toContain('No account yet?');
    expect(view.text()).toContain('Register on the website');
    expect(view.text()).not.toContain('Available models');
    const webRegister = view.query('[data-testid="token-plan-web-register"]') as HTMLAnchorElement | null;
    expect(webRegister?.getAttribute('href')).toBe('https://ai.dsh-invest.com/sign-up');
    expect(view.query('[data-testid="token-plan-site"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    view.unmount();
    store.dispose();
  });

  it('登录入口打开宿主弹窗:只有用户名/密码,网页注册在底部', async () => {
    const store = await storeOf(anonymous());
    const view = renderPage(store);
    await flush();
    const open = view.query('[data-testid="token-plan-sign-in"]') as HTMLButtonElement | null;
    expect(open).not.toBeNull();
    await flush(() => { open?.click(); });
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('aria-label')).toBe('Sign in to Token Plan');
    expect(dialog?.textContent).toContain('Username');
    expect(dialog?.textContent).toContain('Password');
    expect(dialog?.textContent).not.toContain('Email');
    expect(dialog?.querySelectorAll('[role="tab"]')).toHaveLength(0);
    const registered = dialog?.querySelector('[data-testid="token-plan-dialog-web-register"]') as HTMLAnchorElement | null;
    expect(registered?.getAttribute('href')).toBe('https://ai.dsh-invest.com/sign-up');

    const password = dialog?.querySelector('#dsh-invest-ai-password') as HTMLInputElement | null;
    expect(password?.getAttribute('type')).toBe('password');
    const toggle = dialog?.querySelector('button[aria-label="Show password"]') as HTMLButtonElement | null;
    await flush(() => { toggle?.click(); });
    expect(password?.getAttribute('type')).toBe('text');
    const hide = dialog?.querySelector('button[aria-label="Hide password"]') as HTMLButtonElement | null;
    await flush(() => { hide?.click(); });
    expect(password?.getAttribute('type')).toBe('password');

    const close = dialog?.querySelector('button[aria-label="Close"]') as HTMLButtonElement | null;
    await flush(() => { close?.click(); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    view.unmount();
    store.dispose();
  });

  it('Turnstile:提交后显示挑战页,回调结果落到登录态', async () => {
    const status = loggedIn();
    const api = fakeApi({ ...anonymous(), turnstile: true });
    const login = vi.fn(async () => ({
      ok: true as const,
      value: { turnstile: { state: 'flow-1', url: 'https://ai.dsh-invest.com/turnstile.html?redirect=callback' } },
    }));
    api.login = login;
    api.turnstilePoll = vi.fn(async () => ({
      ok: true as const,
      value: { status: 'done' as const, result: { ok: true as const, status } },
    }));
    const store = new TokenPlanStore(api);
    await store.refresh();
    const view = renderPage(store);
    await flush();
    await flush(() => { (view.query('[data-testid="token-plan-sign-in"]') as HTMLButtonElement).click(); });
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelector('#dsh-invest-ai-username')).not.toBeNull();
    await flush(() => {
      setInput(dialog?.querySelector('#dsh-invest-ai-username') as HTMLInputElement, 'lin');
      setInput(dialog?.querySelector('#dsh-invest-ai-password') as HTMLInputElement, 'secret');
    });
    await flush(() => { (dialog?.querySelector('button[type="submit"]') as HTMLButtonElement).click(); });
    const pending = dialog?.querySelector('[data-testid="token-plan-turnstile"]');
    expect(pending).not.toBeNull();
    const open = dialog?.querySelector('[data-testid="token-plan-turnstile-open"]') as HTMLAnchorElement | null;
    expect(open?.getAttribute('href')).toBe('https://ai.dsh-invest.com/turnstile.html?redirect=callback');
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 900)); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(view.text()).toContain('$12.40');
    expect(login).toHaveBeenCalledWith('lin', 'secret');
    view.unmount();
    store.dispose();
  });

  it('弹窗里填完用户名与密码后调用登录,成功后弹窗关闭', async () => {
    const status = loggedIn();
    const api = fakeApi(anonymous());
    const login = vi.fn(async () => ({ ok: true as const, value: { status } }));
    api.login = login;
    const store = new TokenPlanStore(api);
    await store.refresh();
    const view = renderPage(store);
    await flush();
    await flush(() => { (view.query('[data-testid="token-plan-sign-in"]') as HTMLButtonElement).click(); });
    const dialog = document.querySelector('[role="dialog"]');
    const submit = dialog?.querySelector('button[type="submit"]') as HTMLButtonElement | null;
    await flush(() => {
      setInput(dialog?.querySelector('#dsh-invest-ai-username') as HTMLInputElement, 'lin');
      setInput(dialog?.querySelector('#dsh-invest-ai-password') as HTMLInputElement, 'secret');
    });
    await flush(() => { submit?.click(); });
    await flush();
    expect(login).toHaveBeenCalledWith('lin', 'secret');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    view.unmount();
    store.dispose();
  });

  it('已登录:余额、本期用量、套餐与模型清单', async () => {
    const store = await storeOf(loggedIn(), { models: ['a-model', 'z-model'] });
    const view = renderPage(store);
    await flush();
    expect(view.text()).toContain('$12.40');
    expect(view.text()).toContain('$3.20');
    expect(view.text()).toContain('Pro');
    expect(view.text()).toContain('Renew with balance');
    expect(view.text()).toContain('a-model');
    expect(view.text()).toContain('z-model');
    expect(view.text()).toContain('sk-••••••••••••cdef');
    expect(view.text()).toContain('Token Plan');
    const site = view.query('[data-testid="token-plan-site"]') as HTMLAnchorElement | null;
    expect(site?.getAttribute('href')).toBe('https://ai.dsh-invest.com');
    const recharge = view.query('[data-testid="token-plan-recharge"]') as HTMLAnchorElement | null;
    expect(recharge?.getAttribute('href')).toBe('https://ai.dsh-invest.com/wallet');
    expect(recharge?.getAttribute('target')).toBe('_blank');
    view.unmount();
    store.dispose();
  });

  it('余额不足:续期按钮禁用,并说明还差多少与充值入口', async () => {
    const status = loggedIn({
      balance: {
        remainingQuota: 0,
        usedQuota: 0,
        requestCount: 0,
        perUnit: 500_000,
        currency: 'USD',
        symbol: '$',
        display: 'currency',
      },
    });
    const store = await storeOf(status);
    const view = renderPage(store);
    await flush();
    const renew = view.queryAll('button').find((button) => button.textContent?.includes('Renew with balance')) as HTMLButtonElement | undefined;
    expect(renew?.disabled).toBe(true);
    expect(view.text()).toContain('Not enough balance: $0.00 available, $8.00 required.');
    expect(view.query('[data-testid="token-plan-recharge"]')).not.toBeNull();
    view.unmount();
    store.dispose();
  });

  it('额度不足与最近一次失败同屏可见', async () => {
    const store = await storeOf(loggedIn({
      balance: {
        remainingQuota: 0,
        usedQuota: 1_600_000,
        requestCount: 24,
        perUnit: 500_000,
        currency: 'USD',
        symbol: '$',
        display: 'currency',
      },
      lastFailure: { code: 'ACCOUNT_QUOTA', at: Date.now() - 120_000 },
    }), { models: ['a-model'] });
    const view = renderPage(store);
    await flush();
    expect(view.text()).toContain('$0.00');
    expect(view.text()).toContain('Quota exhausted.');
    expect(view.text()).toContain('Last failure');
    view.unmount();
    store.dispose();
  });

  it('读取失败:可读文案与重试入口', async () => {
    const store = await storeOf(anonymous(), { statusError: 'network' });
    const view = renderPage(store);
    await flush();
    expect(view.text()).toContain('The network is unavailable');
    expect(view.text()).toContain('Retry');
    view.unmount();
    store.dispose();
  });

  it('用余额续期要确认,确认后调用充值接口', async () => {
    const api = fakeApi(loggedIn());
    const store = new TokenPlanStore(api);
    await store.refresh();
    const view = renderPage(store);
    await flush();
    const renew = view.queryAll('button').find((button) => button.textContent?.includes('Renew with balance'));
    expect(renew).toBeDefined();
    await flush(() => { (renew as HTMLButtonElement).click(); });
    expect(view.text()).toContain('Buy now');
    const confirm = view.queryAll('button').find((button) => button.textContent?.includes('Buy now'));
    await flush(() => { (confirm as HTMLButtonElement).click(); });
    expect(api.recharge).toHaveBeenCalledWith(2);
    view.unmount();
    store.dispose();
  });
});
