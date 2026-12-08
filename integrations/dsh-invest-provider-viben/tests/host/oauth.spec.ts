// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器 OAuth:loopback 回调、state 校验、会话落点与取消。
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createOAuthFlow, type OAuthFlow } from '../../src/host/oauth.ts';
import { createSessionStore, type SessionStore } from '../../src/host/session.ts';

let flow: OAuthFlow | undefined;

afterEach(() => {
  flow?.dispose();
  flow = undefined;
});

/** 一次合法的回调 URL。 */
function callbackUrl(started: { url: string }, session: unknown, desktopState?: string): string {
  const auth = new URL(started.url);
  const redirect = new URL(auth.searchParams.get('redirect_uri') ?? '');
  const state = desktopState ?? redirect.searchParams.get('desktop_state') ?? '';
  const payload = Buffer.from(JSON.stringify(session)).toString('base64url');
  return `${redirect.origin}/oauth?desktop_state=${encodeURIComponent(state)}&session=${encodeURIComponent(payload)}`;
}

const USER = { id: 'u1', username: 'xichen', displayName: '兮尘', userSlug: 'xichen', avatarUrl: 'https://v.test/a.png' };

/** 预检替身:不访问网络。 */
const noPreflight = async (): Promise<Response> => new Response(null, { status: 500 });

describe('OAuth 回调', () => {
  it('授权地址走 desktop redirect,回调收下 bearer 会话', async () => {
    const session: SessionStore = createSessionStore();
    flow = createOAuthFlow({ baseUrl: () => 'http://viben.test', session, timeoutMs: 5_000, fetcher: noPreflight });
    const started = await flow.start('github');
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    const auth = new URL(started.value.url);
    expect(auth.origin).toBe('http://viben.test');
    expect(auth.pathname).toBe('/api/auth/github');
    expect(auth.searchParams.get('client')).toBe('desktop');
    expect(auth.searchParams.get('state')).toBe(started.value.state);
    const redirect = new URL(auth.searchParams.get('redirect_uri') ?? '');
    expect(redirect.hostname).toBe('127.0.0.1');
    expect(redirect.pathname).toBe('/oauth');
    expect(redirect.searchParams.get('desktop_state')).toBeTruthy();

    const response = await fetch(callbackUrl(started.value, { user: USER, accessToken: 'jwe-token', expiresAt: Date.now() + 60_000 }));
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain('jwe-token');
    expect(session.get()).toEqual({
      auth: { kind: 'bearer', token: 'jwe-token' },
      user: { id: 'u1', name: '兮尘', handle: 'xichen', avatarUrl: 'https://v.test/a.png' },
    });
    expect(flow.poll(started.value.state)).toMatchObject({ status: 'done' });
  });

  it('回调域与 baseUrl 不一致时,改在回调域发起授权', async () => {
    const session: SessionStore = createSessionStore();
    const fetcher = async (): Promise<Response> => new Response(null, {
      status: 307,
      headers: {
        location: 'https://github.com/login/oauth/authorize?client_id=x&redirect_uri=https%3A%2F%2Fviben-web.vercel.app%2Fapi%2Fauth%2Fgithub%2Fcallback&state=x',
      },
    });
    flow = createOAuthFlow({ baseUrl: () => 'https://viben.linxueyuan.online', session, timeoutMs: 5_000, fetcher });
    const started = await flow.start('github');
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const auth = new URL(started.value.url);
    expect(auth.origin).toBe('https://viben-web.vercel.app');
    expect(auth.searchParams.get('redirect_uri')).toContain('127.0.0.1');
    expect(auth.searchParams.get('client')).toBe('desktop');
  });

  it('host 已用默认浏览器打开时回 opened:true,并回传 tabUrl', async () => {
    const session: SessionStore = createSessionStore();
    const opened: string[] = [];
    flow = createOAuthFlow({
      baseUrl: () => 'http://viben.test',
      session,
      timeoutMs: 5_000,
      fetcher: noPreflight,
      openExternal: async (url) => { opened.push(url); return true; },
    });
    const started = await flow.start('github', 'http://127.0.0.1:9999/?token=x');
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.value.opened).toBe(true);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toBe(started.value.url);
    const tab = new URL(started.value.tabUrl);
    expect(new URL(tab.searchParams.get('redirect_uri') ?? '').searchParams.get('mode')).toBe('tab');
  });

  it('tab 模式成功后自动回到 DSH', async () => {
    const session: SessionStore = createSessionStore();
    const returnUrl = 'http://127.0.0.1:9999/?token=x';
    flow = createOAuthFlow({
      baseUrl: () => 'http://viben.test',
      session,
      timeoutMs: 5_000,
      fetcher: noPreflight,
      openExternal: async () => false,
    });
    const started = await flow.start('github', returnUrl);
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const tab = new URL(started.value.tabUrl);
    const redirect = new URL(tab.searchParams.get('redirect_uri') ?? '');
    const state = redirect.searchParams.get('desktop_state') ?? '';
    const payload = Buffer.from(JSON.stringify({ user: USER, accessToken: 'jwe-token', expiresAt: Date.now() + 60_000 })).toString('base64url');
    const response = await fetch(`${redirect.origin}/oauth?desktop_state=${encodeURIComponent(state)}&session=${encodeURIComponent(payload)}&mode=tab`);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('127.0.0.1:9999');
    expect(html).toContain('location.replace');
    expect(session.get()?.auth).toEqual({ kind: 'bearer', token: 'jwe-token' });
  });

  it('desktop_state 不对时 400,且不会把登录算完成', async () => {
    const session: SessionStore = createSessionStore();
    flow = createOAuthFlow({ baseUrl: () => 'http://viben.test', session, timeoutMs: 5_000, fetcher: noPreflight });
    const started = await flow.start('google');
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const response = await fetch(callbackUrl(started.value, { user: USER, accessToken: 't' }, 'wrong-state'));
    expect(response.status).toBe(400);
    expect(session.get()).toBeUndefined();
    expect(flow.poll(started.value.state)).toMatchObject({ status: 'pending' });
  });

  it('cancel 之后轮询返回 expired', async () => {
    const session: SessionStore = createSessionStore();
    flow = createOAuthFlow({ baseUrl: () => 'http://viben.test', session, timeoutMs: 5_000, fetcher: noPreflight });
    const started = await flow.start('github');
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    flow.cancel(started.value.state);
    expect(flow.poll(started.value.state)).toMatchObject({ status: 'expired', code: 'cancelled' });
  });

  it('回调带 error 时是 error,不是 done', async () => {
    const session: SessionStore = createSessionStore();
    flow = createOAuthFlow({ baseUrl: () => 'http://viben.test', session, timeoutMs: 5_000, fetcher: noPreflight });
    const started = await flow.start('github');
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const auth = new URL(started.value.url);
    const redirect = new URL(auth.searchParams.get('redirect_uri') ?? '');
    const state = redirect.searchParams.get('desktop_state') ?? '';
    const response = await fetch(`${redirect.origin}/oauth?desktop_state=${encodeURIComponent(state)}&error=access_denied`);
    expect(response.status).toBe(200);
    expect(flow.poll(started.value.state)).toMatchObject({ status: 'error', code: 'access_denied' });
    expect(session.get()).toBeUndefined();
  });
});
