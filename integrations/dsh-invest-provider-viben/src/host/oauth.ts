// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器 OAuth:开一个**临时** loopback 回调服务,把 Viben 桌面端的登录流程接到 DSH。
 *
 * 复用上游桌面端已验证的那条路:
 *  1. 浏览器打开 `<base>/api/auth/<provider>?client=desktop&redirect_uri=http://127.0.0.1:<port>/oauth?desktop_state=…`;
 *  2. Viben 登录/注册后把 `session=<base64url JSON>` 送回这个 loopback;
 *  3. 取出 `accessToken`(JWE),作为 `Authorization: Bearer` 发给上游。
 *
 * 为什么不用 `viben://` deep link:DSH 是网页/桌面壳,没有注册那个 scheme;
 * loopback 的 `http://127.0.0.1` 正是 Viben 允许的 desktop redirect 形状。
 *
 * 只监听 127.0.0.1、只认一个 `desktop_state`、默认 5 分钟过期;回调页不回显 token。
 *
 * @module dsh-invest-provider-viben/host/oauth
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { OAUTH_TIMEOUT_MS } from '../shared/descriptor.ts';
import type {
  VibenOAuthProvider,
  VibenOAuthStartPayload,
  VibenOAuthStatus,
  VibenOAuthStatusPayload,
} from '../shared/wire.ts';
import type { SessionStore } from './session.ts';
import { normalizeUser, type FetchLike, type Result } from './viben.ts';

/** 一次等待中的登录。 */
interface PendingLogin {
  readonly state: string;
  readonly desktopState: string;
  readonly expiresAt: number;
  status: VibenOAuthStatus;
  code?: string;
  /** 同标签页模式回到 DSH 的地址(已校验 loopback)。 */
  readonly returnUrl?: string;
  readonly server: Server;
  readonly timer: NodeJS.Timeout;
  closed: boolean;
}

/** OAuth 流程面。 */
export interface OAuthFlow {
  start(provider: VibenOAuthProvider, returnUrl?: string): Promise<Result<VibenOAuthStartPayload>>;
  poll(state: string): VibenOAuthStatusPayload;
  cancel(state: string): void;
  dispose(): void;
}

/** 同一时间最多等几个(用户连点/多开时别无限建 server)。 */
const MAX_PENDING = 3;

/** 等长比较,避免把 state 比成时序侧信道。 */
function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** 只允许回到本机的 DSH 页面,避免开放重定向。 */
export function safeReturnUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw === '') return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    const host = url.hostname;
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]' && host !== '::1') return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

/** HTML 属性转义。 */
function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 回调页(成功/失败都不含凭据)。 */
function page(
  ok: boolean,
  message: string,
  options: { returnUrl?: string | undefined; close?: boolean } = {},
): string {
  const returnUrl = options.returnUrl;
  const link = returnUrl === undefined
    ? ''
    : `<a class="btn" href="${escapeAttr(returnUrl)}">返回 DSH</a>`;
  const redirectScript = returnUrl === undefined
    ? ''
    : `<script>setTimeout(function(){location.replace(${JSON.stringify(returnUrl)})},${ok ? 600 : 2500})</script>`;
  const closeScript = options.close === true ? '<script>setTimeout(function(){window.close()},600)</script>' : '';
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Viben — ${ok ? '登录成功' : '登录失败'}</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f5f5f5;color:#222;font-family:system-ui,-apple-system,sans-serif}
.card{max-width:360px;margin:16px;padding:32px;border-radius:16px;background:#fff;box-shadow:0 8px 30px rgba(0,0,0,.08);text-align:center}
.icon{font-size:40px}.title{margin:12px 0 6px;font-size:18px;font-weight:600}.text{margin:0 0 20px;color:#666;font-size:14px;line-height:1.5}
.btn{display:inline-block;padding:10px 20px;border-radius:10px;background:#18181b;color:#fff;text-decoration:none;font-size:14px}
</style></head><body><div class="card"><div class="icon">${ok ? '✅' : '⚠️'}</div>
<div class="title">${ok ? '登录成功' : '登录失败'}</div><p class="text">${message}</p>
${link}${redirectScript}${closeScript}
</div></body></html>`;
}

/** 发一个 HTML 响应。 */
function sendHtml(res: import('node:http').ServerResponse, status: number, html: string): void {
  res.statusCode = status;
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(html);
}

/** 解析回调里的 session。 */
function readSession(raw: string | null): { token: string; user: NonNullable<ReturnType<typeof normalizeUser>> } | undefined {
  if (raw === null || raw === '') return undefined;
  try {
    const json = Buffer.from(raw, 'base64url').toString('utf8');
    const payload = JSON.parse(json) as unknown;
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined;
    const record = payload as Record<string, unknown>;
    const token = typeof record['accessToken'] === 'string' ? record['accessToken'].trim() : '';
    const user = normalizeUser(record['user']);
    if (token === '' || user === undefined) return undefined;
    const expiresAt = typeof record['expiresAt'] === 'number' ? record['expiresAt'] : 0;
    if (expiresAt > 0 && expiresAt < Date.now()) return undefined;
    return { token, user };
  } catch {
    return undefined;
  }
}

/**
 * 造一个 OAuth 流程。
 * @param options - 现读的 baseUrl、会话存储、warn、超时。
 */
export function createOAuthFlow(options: {
  readonly baseUrl: () => string;
  readonly session: SessionStore;
  readonly warn?: (message: string) => void;
  readonly timeoutMs?: number;
  /** 预检上游回调域(测试可注入;缺省用全局 fetch)。 */
  readonly fetcher?: FetchLike;
  /** 用默认浏览器打开授权页;返回是否成功起进程。 */
  readonly openExternal?: (url: string) => Promise<boolean>;
}): OAuthFlow {
  const warn = options.warn ?? (() => undefined);
  const timeoutMs = options.timeoutMs ?? OAUTH_TIMEOUT_MS;
  const pending = new Map<string, PendingLogin>();
  const fetcher = options.fetcher ?? (globalThis.fetch as FetchLike | undefined);

  /**
   * 有些部署把 `NEXT_PUBLIC_APP_URL` 写成了另一个域名(例如自定义域代理到
   * `*.vercel.app`):授权页在自定义域上,回调却落在 vercel.app,`oauth_state`
   * cookie 于是对不上,浏览器会跳到 `/login?error=invalid_state`。
   *
   * 先不跟随重定向地问一次授权入口,从 GitHub 的 `redirect_uri` 里读出实际的
   * 回调域;不一致就把浏览器改到那个域上发起授权 —— cookie 与回调同域,状态
   * 才能对上。读不到就沿用 baseUrl。
   */
  const resolveAuthUrl = async (authUrl: URL): Promise<URL> => {
    if (fetcher === undefined) return authUrl;
    let signal: AbortSignal | undefined;
    try {
      signal = AbortSignal.timeout(3_000);
    } catch {
      signal = undefined;
    }
    try {
      const response = await fetcher(authUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: { accept: 'text/html' },
        ...(signal === undefined ? {} : { signal }),
      });
      const location = response.headers.get('location');
      if (location === null) return authUrl;
      const upstream = new URL(location);
      const callback = upstream.searchParams.get('redirect_uri');
      if (callback === null) return authUrl;
      const callbackUrl = new URL(callback);
      if (!callbackUrl.pathname.includes('/api/auth/')) return authUrl;
      if (callbackUrl.origin === authUrl.origin) return authUrl;
      const rebased = new URL(authUrl.toString());
      rebased.protocol = callbackUrl.protocol;
      rebased.host = callbackUrl.host;
      warn(`Viben 的 OAuth 回调域是 ${callbackUrl.origin},与 baseUrl 的 ${authUrl.origin} 不一致;本次授权改在回调域发起。建议把 Viben 的 NEXT_PUBLIC_APP_URL 改成 baseUrl。`);
      return rebased;
    } catch {
      return authUrl;
    }
  };

  const forgetLater = (state: string): void => {
    setTimeout(() => { pending.delete(state); }, timeoutMs).unref?.();
  };

  const close = (record: PendingLogin): void => {
    if (record.closed) return;
    record.closed = true;
    clearTimeout(record.timer);
    try {
      record.server.close();
    } catch {
      /* 已关闭 */
    }
  };

  const finish = (record: PendingLogin, status: VibenOAuthStatus, code?: string): void => {
    record.status = status;
    if (code !== undefined) record.code = code;
    close(record);
    forgetLater(record.state);
  };

  const handleCallback = (record: PendingLogin, res: import('node:http').ServerResponse, url: URL): void => {
    if (url.pathname !== '/oauth') {
      sendHtml(res, 404, page(false, '未知的回调地址。'));
      return;
    }
    const desktopState = url.searchParams.get('desktop_state') ?? '';
    if (!sameSecret(desktopState, record.desktopState)) {
      // 不把这次请求算成失败:实际的浏览器回调可能稍后才到。
      sendHtml(res, 400, page(false, '回调校验失败,请回到 DSH 重新发起登录。'));
      return;
    }
    const mode = url.searchParams.get('mode') === 'tab' ? 'tab' : 'popup';
    const back = mode === 'tab' ? record.returnUrl : undefined;
    const error = url.searchParams.get('error');
    if (error !== null && error !== '') {
      finish(record, 'error', error);
      sendHtml(res, 200, page(false, '授权被取消,可以回到 DSH 重试。', { returnUrl: back }));
      return;
    }
    const parsed = readSession(url.searchParams.get('session'));
    if (parsed === undefined) {
      finish(record, 'error', 'session-unreadable');
      sendHtml(res, 200, page(false, '没有拿到可用的会话,请回到 DSH 重试。', { returnUrl: back }));
      return;
    }
    options.session.set({ auth: { kind: 'bearer', token: parsed.token }, user: parsed.user });
    finish(record, 'done');
    sendHtml(res, 200, page(
      true,
      mode === 'tab' ? '已登录 Viben,正在返回 DSH。' : '已登录 Viben,可以关闭这个页面回到 DSH。',
      { ...(back === undefined ? {} : { returnUrl: back }), close: mode !== 'tab' },
    ));
  };

  return {
    async start(provider, returnUrl) {
      if (provider !== 'github' && provider !== 'google') {
        return { ok: false, code: 'bad-provider', status: 400 };
      }
      // 只数还在等回调的;已完成/已取消的记录还留着给 poll 读,不该挡住下一次登录。
      let active = 0;
      for (const record of pending.values()) {
        if (record.status === 'pending') active += 1;
      }
      if (active >= MAX_PENDING) {
        return { ok: false, code: 'too-many', status: 429 };
      }
      const state = randomBytes(18).toString('base64url');
      const desktopState = randomBytes(24).toString('base64url');
      let server: Server;
      try {
        server = createServer();
      } catch (error) {
        return { ok: false, code: 'oauth-unavailable', status: 503, message: String(error) };
      }
      let record: PendingLogin | undefined;
      server.on('request', (req, res) => {
        try {
          if (record === undefined) {
            sendHtml(res, 503, page(false, '登录还没准备好,请回到 DSH 重试。'));
            return;
          }
          const url = new URL(req.url ?? '/', 'http://127.0.0.1');
          handleCallback(record, res, url);
        } catch (error) {
          warn(`OAuth 回调处理失败:${error instanceof Error ? error.message : String(error)}`);
          sendHtml(res, 500, page(false, '回调处理失败,请回到 DSH 重试。'));
        }
      });
      const timer = setTimeout(() => {
        if (record !== undefined && record.status === 'pending') {
          finish(record, 'expired', 'timeout');
        }
      }, timeoutMs);
      timer.unref?.();
      try {
        await new Promise<void>((resolve, reject) => {
          server.once('error', reject);
          server.listen(0, '127.0.0.1', () => { resolve(); });
        });
        const address = server.address() as AddressInfo | null;
        if (address === null || typeof address.port !== 'number') throw new Error('没有拿到回调端口');
        const port = address.port;
        const baseRedirect = `http://127.0.0.1:${port}/oauth?desktop_state=${encodeURIComponent(desktopState)}`;
        const popupRedirect = `${baseRedirect}&mode=popup`;
        const tabRedirect = `${baseRedirect}&mode=tab`;
        const initial = new URL(`${options.baseUrl()}/api/auth/${provider}`);
        initial.searchParams.set('redirect_uri', popupRedirect);
        initial.searchParams.set('client', 'desktop');
        initial.searchParams.set('state', state);
        const resolved = await resolveAuthUrl(initial);
        const origin = resolved.origin;
        const authFor = (redirect: string): string => {
          const url = new URL(resolved.toString());
          url.searchParams.set('redirect_uri', redirect);
          return url.toString();
        };
        const url = authFor(popupRedirect);
        const tabUrl = authFor(tabRedirect);
        const opened = options.openExternal === undefined ? false : await options.openExternal(url);
        record = {
          state,
          desktopState,
          expiresAt: Date.now() + timeoutMs,
          status: 'pending',
          ...(safeReturnUrl(returnUrl) === undefined ? {} : { returnUrl: safeReturnUrl(returnUrl) }),
          server,
          timer,
          closed: false,
        };
        pending.set(state, record);
        const current = record;
        return { ok: true, value: { url, tabUrl, opened, state, expiresAt: current.expiresAt } };
      } catch (error) {
        clearTimeout(timer);
        try {
          server.close();
        } catch {
          /* 未监听 */
        }
        return { ok: false, code: 'oauth-unavailable', status: 503, message: error instanceof Error ? error.message : String(error) };
      }
    },

    poll(state) {
      const record = pending.get(state);
      if (record === undefined) return { status: 'expired', code: 'unknown-state' };
      return {
        status: record.status,
        ...(record.code === undefined ? {} : { code: record.code }),
      };
    },

    cancel(state) {
      const record = pending.get(state);
      if (record === undefined) return;
      if (record.status === 'pending') finish(record, 'expired', 'cancelled');
    },

    dispose() {
      for (const record of pending.values()) close(record);
      pending.clear();
    },
  };
}
