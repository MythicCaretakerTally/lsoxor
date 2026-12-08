// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * OAuth:开一个临时 loopback 回调,把授权码交给站点自己的 `/api/oauth/:provider`。
 *
 * 与 viben 的差别在于**交换仍在站点完成**:站点持有 client secret,本机只拿
 * `code` + `state` 调一次站点的回调接口,然后从响应里收会话。所以前提是 OAuth
 * 提供方允许 `http://127.0.0.1:<port>/oauth` 作为 redirect_uri。端口由系统分配
 * (`listen(0)`),每次登录都不同,不能在 OAuth App 里登记带端口的回调;GitHub
 * 需要额外登记 `http://127.0.0.1/oauth`(不带端口),它的 loopback 规则据此放行
 * 任意端口。只登记站点回调时,授权页会拒绝这个随机端口。
 *
 * @module dsh-invest-ai/host/oauth
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { timingSafeEqual } from 'node:crypto';
import { OAUTH_TIMEOUT_MS } from '../shared/descriptor.ts';
import type { AiAccount } from './account.ts';
import type { SiteInfo } from './upstream.ts';

/** 一次等待中的登录。 */
interface Pending {
  readonly state: string;
  readonly provider: string;
  status: 'pending' | 'done' | 'error' | 'expired';
  code?: string;
  readonly server: Server;
  readonly timer: NodeJS.Timeout;
  closed: boolean;
}

/** 流程面。 */
export interface AiOAuthFlow {
  start(provider: string): Promise<
    | { readonly ok: true; readonly state: string; readonly url: string; readonly opened: boolean }
    | { readonly ok: false; readonly code: string }
  >;
  poll(state: string): { readonly status: 'pending' | 'done' | 'error' | 'expired'; readonly code?: string };
  cancel(state: string): void;
  dispose(): void;
}

/** 同时最多等几个。 */
const MAX_PENDING = 3;

/** 等长比较。 */
function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** HTML 转义。 */
function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 回调页。 */
function page(ok: boolean, message: string): string {
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Token Plan — ${ok ? '登录成功' : '登录失败'}</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f5f5f5;color:#222;font-family:system-ui,-apple-system,sans-serif}
.card{max-width:360px;margin:16px;padding:32px;border-radius:16px;background:#fff;box-shadow:0 8px 30px rgba(0,0,0,.08);text-align:center}
.icon{font-size:40px}.title{margin:12px 0 6px;font-size:18px;font-weight:600}.text{margin:0;color:#666;font-size:14px;line-height:1.5}
</style></head><body><div class="card"><div class="icon">${ok ? '✅' : '⚠️'}</div>
<div class="title">${ok ? '登录成功' : '登录失败'}</div><p class="text">${escapeAttr(message)}</p>
</div></body></html>`;
}

/** 发 HTML。 */
function sendHtml(res: import('node:http').ServerResponse, status: number, html: string): void {
  res.statusCode = status;
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(html);
}

/**
 * 造一个 OAuth 流程。
 * @param options - 账户面、打开浏览器、超时与诊断。
 */
export function createOAuthFlow(options: {
  readonly account: AiAccount;
  readonly openExternal?: (url: string) => Promise<boolean>;
  readonly timeoutMs?: number;
  readonly warn?: (message: string) => void;
}): AiOAuthFlow {
  const timeoutMs = options.timeoutMs ?? OAUTH_TIMEOUT_MS;
  const warn = options.warn ?? (() => undefined);
  const pending = new Map<string, Pending>();

  const close = (record: Pending): void => {
    if (record.closed) return;
    record.closed = true;
    clearTimeout(record.timer);
    try {
      record.server.close();
    } catch {
      /* 已关闭 */
    }
  };

  const finish = (record: Pending, status: Pending['status'], code?: string): void => {
    record.status = status;
    if (code !== undefined) record.code = code;
    close(record);
    const timer = setTimeout(() => { pending.delete(record.state); }, timeoutMs);
    timer.unref?.();
  };

  const buildUrl = (
    provider: string,
    site: SiteInfo,
    state: string,
    redirect: string,
  ): string | undefined => {
    const url = (() => {
      if (provider === 'github') return new URL('https://github.com/login/oauth/authorize');
      if (provider === 'discord') return new URL('https://discord.com/oauth2/authorize');
      if (provider === 'linuxdo') return new URL('https://connect.linux.do/oauth2/authorize');
      if (provider === 'oidc') return site.oidcEndpoint === undefined ? undefined : new URL(site.oidcEndpoint);
      return undefined;
    })();
    if (url === undefined) return undefined;
    const clientId = provider === 'github'
      ? site.githubClientId
      : provider === 'discord'
        ? site.discordClientId
        : provider === 'oidc'
          ? site.oidcClientId
          : site.linuxdoClientId;
    if (clientId === undefined || clientId === '') return undefined;
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirect);
    url.searchParams.set('state', state);
    url.searchParams.set('response_type', 'code');
    if (provider === 'github') url.searchParams.set('scope', 'user:email');
    else if (provider === 'discord') url.searchParams.set('scope', 'identify email');
    else if (provider === 'oidc') url.searchParams.set('scope', 'openid profile email');
    return url.toString();
  };

  return {
    async start(provider) {
      if (pending.size >= MAX_PENDING) return { ok: false, code: 'too-many' };
      const site = await options.account.site();
      if (site === undefined) return { ok: false, code: 'oauth-unavailable' };
      if (!site.oauthProviders.includes(provider)) return { ok: false, code: 'oauth-unavailable' };
      const state = await options.account.oauthState(provider);
      if (state === undefined) return { ok: false, code: 'oauth-unavailable' };
      let server: Server;
      try {
        server = createServer();
      } catch (error) {
        warn(`OAuth server 创建失败:${error instanceof Error ? error.message : String(error)}`);
        return { ok: false, code: 'oauth-unavailable' };
      }
      let record: Pending | undefined;
      server.on('request', (req, res) => {
        try {
          if (record === undefined) {
            sendHtml(res, 503, page(false, '登录还没准备好,请回到 DSH 重试。'));
            return;
          }
          const url = new URL(req.url ?? '/', 'http://127.0.0.1');
          if (url.pathname !== '/oauth') {
            sendHtml(res, 404, page(false, '未知的回调地址。'));
            return;
          }
          const callbackState = url.searchParams.get('state') ?? '';
          if (!sameSecret(callbackState, record.state)) {
            sendHtml(res, 400, page(false, '回调校验失败,请回到 DSH 重新发起登录。'));
            return;
          }
          const error = url.searchParams.get('error');
          if (error !== null && error !== '') {
            finish(record, 'error', error);
            sendHtml(res, 200, page(false, '授权被取消,可以回到 DSH 重试。'));
            return;
          }
          const code = url.searchParams.get('code') ?? '';
          if (code === '') {
            finish(record, 'error', 'missing-code');
            sendHtml(res, 200, page(false, '没有拿到授权码,请回到 DSH 重试。'));
            return;
          }
          void options.account.oauthExchange(record.provider, code, record.state).then((result) => {
            if (result.ok && 'status' in result) {
              finish(record!, 'done');
              sendHtml(res, 200, page(true, '可以回到 DSH 继续。'));
              return;
            }
            const failureCode = result.ok && 'twoFactor' in result ? 'two-factor' : (!result.ok ? result.code : 'oauth-failed');
            finish(record!, 'error', failureCode);
            sendHtml(res, 200, page(false, '登录没有完成,请回到 DSH 重试。'));
          }).catch((failure: unknown) => {
            warn(`OAuth 交换失败:${failure instanceof Error ? failure.message : String(failure)}`);
            finish(record!, 'error', 'oauth-failed');
            sendHtml(res, 200, page(false, '登录没有完成,请回到 DSH 重试。'));
          });
        } catch (failure) {
          warn(`OAuth 回调处理失败:${failure instanceof Error ? failure.message : String(failure)}`);
          sendHtml(res, 500, page(false, '回调处理失败,请回到 DSH 重试。'));
        }
      });
      const timer = setTimeout(() => {
        if (record !== undefined && record.status === 'pending') finish(record, 'expired', 'timeout');
      }, timeoutMs);
      timer.unref?.();
      try {
        await new Promise<void>((resolve, reject) => {
          server.once('error', reject);
          server.listen(0, '127.0.0.1', () => { resolve(); });
        });
        const address = server.address() as AddressInfo | null;
        if (address === null || typeof address.port !== 'number') throw new Error('没有拿到回调端口');
        const redirect = `http://127.0.0.1:${String(address.port)}/oauth`;
        const url = buildUrl(provider, site, state, redirect);
        if (url === undefined) {
          clearTimeout(timer);
          server.close();
          return { ok: false, code: 'oauth-unavailable' };
        }
        record = {
          state,
          provider,
          status: 'pending',
          server,
          timer,
          closed: false,
        };
        pending.set(state, record);
        let opened = false;
        if (options.openExternal !== undefined) {
          try {
            opened = await options.openExternal(url);
          } catch {
            /* 打不开浏览器时让页面拿 URL 自己开 */
          }
        }
        return { ok: true, state, url, opened };
      } catch (error) {
        clearTimeout(timer);
        if (record !== undefined) finish(record, 'error', 'oauth-unavailable');
        else {
          try {
            server.close();
          } catch {
            /* 未监听 */
          }
        }
        warn(`OAuth 启动失败:${error instanceof Error ? error.message : String(error)}`);
        return { ok: false, code: 'oauth-unavailable' };
      }
    },
    poll(state) {
      const record = pending.get(state);
      if (record === undefined) return { status: 'expired', code: 'unknown-state' };
      return { status: record.status, ...(record.code === undefined ? {} : { code: record.code }) };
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
