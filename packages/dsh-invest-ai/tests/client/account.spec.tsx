// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 首页账号协议:store 快照映射、登录面板与退出。
 * @module tests/client/account
 */

import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { createTokenPlanAccount } from '../../src/client/account.tsx';
import { createLocaleSource } from '../../src/client/i18n.ts';
import { TokenPlanStore } from '../../src/client/store.ts';
import type { TokenPlanApi } from '../../src/client/api.ts';
import type { AiStatus } from '../../src/shared/wire.ts';
import { createInvestHomeRegistry, readAccountSnapshot } from '../../../dsh-invest-home/src/client/account.ts';
import { flush, mount, settle } from './kit.ts';

const now = Math.floor(Date.now() / 1000);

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

/** 已登录状态。 */
function loggedIn(): AiStatus {
  return {
    ...anonymous(),
    loggedIn: true,
    user: { id: 7, username: 'lin', displayName: 'Lin' },
  };
}

/** 假 API。 */
function fakeApi(status: AiStatus, options: { statusError?: string } = {}): TokenPlanApi {
  return {
    status: async () => options.statusError === undefined
      ? { ok: true, value: status }
      : { ok: false, code: options.statusError, message: options.statusError },
    refresh: async () => options.statusError === undefined
      ? { ok: true, value: status }
      : { ok: false, code: options.statusError, message: options.statusError },
    login: async () => ({ ok: true, value: { status: loggedIn() } }),
    login2fa: async () => ({ ok: true, value: { status: loggedIn() } }),
    turnstilePoll: async () => ({ ok: true, value: { status: 'pending' } }),
    turnstileCancel: async () => ({ ok: true, value: undefined }),
    logout: async () => ({ ok: true, value: anonymous() }),
    models: async () => ({ ok: true, value: { models: [], count: 0 } }),
    plans: async () => ({ ok: true, value: { plans: [] } }),
    recharge: async (planId: number) => ({ ok: true, value: { planId, status: anonymous() } }),
    oauthStart: async () => ({ ok: true, value: { state: 's', url: '', opened: true } }),
    oauthPoll: async () => ({ ok: true, value: { status: 'pending' } }),
    oauthCancel: async () => ({ ok: true, value: undefined }),
  };
}

/** 写一个受控 input 并让 React 收到 change。 */
function setInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function accountOf(status: AiStatus, options: { statusError?: string } = {}) {
  const store = new TokenPlanStore(fakeApi(status, options));
  await store.refresh();
  const account = createTokenPlanAccount({ store, localeSource: createLocaleSource() });
  return { store, account };
}

describe('首页账号协议', () => {
  it('匿名快照与协议名', async () => {
    const { store, account } = await accountOf(anonymous());
    expect(account.id).toBe('dsh-invest-ai');
    expect(account.label()).toBe('Token Plan account');
    expect(account.getSnapshot()).toEqual({ status: 'anonymous' });
    store.dispose();
  });

  it('已登录:用户名映射为展示名与 handle', async () => {
    const { store, account } = await accountOf(loggedIn());
    expect(account.getSnapshot()).toEqual({
      status: 'authenticated',
      user: { id: '7', name: 'Lin', handle: 'lin' },
    });
    store.dispose();
  });

  it('注册进首页注册表后,首页能读到同一份快照', async () => {
    const { store, account } = await accountOf(loggedIn());
    const registry = createInvestHomeRegistry();
    const dispose = registry.registerAccount(account);
    expect(readAccountSnapshot(registry.account())).toMatchObject({
      status: 'authenticated',
      user: { id: '7', name: 'Lin' },
    });
    dispose();
    expect(registry.account()).toBeUndefined();
    store.dispose();
  });

  it('读失败且未登录:归成 unavailable 并给原因', async () => {
    const { store, account } = await accountOf(anonymous(), { statusError: 'network' });
    expect(account.getSnapshot()).toMatchObject({ status: 'unavailable' });
    store.dispose();
  });

  it('退出走 store.logout', async () => {
    const { store, account } = await accountOf(loggedIn());
    const logout = vi.spyOn(store, 'logout');
    await account.signOut?.();
    expect(logout).toHaveBeenCalledTimes(1);
    store.dispose();
  });

  it('登录面板提交后通知首页关闭弹层', async () => {
    const { store, account } = await accountOf(anonymous());
    const AuthPanel = account.AuthPanel;
    expect(AuthPanel).toBeDefined();
    const onSignedIn = vi.fn();
    const view = mount(createElement(AuthPanel!, { onSignedIn }));
    await flush();
    const username = view.query('#dsh-invest-ai-username') as HTMLInputElement | null;
    const password = view.query('#dsh-invest-ai-password') as HTMLInputElement | null;
    expect(username).not.toBeNull();
    expect(password).not.toBeNull();
    await flush(() => {
      setInput(username!, 'lin');
      setInput(password!, 'secret');
    });
    const submit = view.query('button[type="submit"]') as HTMLButtonElement | null;
    await flush(() => { submit?.click(); });
    await settle();
    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect(account.getSnapshot()).toMatchObject({ status: 'authenticated', user: { id: '7' } });
    view.unmount();
    store.dispose();
  });
});
