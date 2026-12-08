// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Turnstile 登录的挑战页 → 本机 loopback 回调。
 *
 * 站点把 Turnstile 的 site key 绑在站点域名上,插件页面所在的本地 origin 不在
 * 允许列表;所以密码登录分两步:
 *  1. 在浏览器打开站点自己的 `/turnstile.html?redirect=http://127.0.0.1:<port>/...`;
 *  2. 挑战页把 `?turnstile=<token>` 回跳到本机临时服务器,这里立刻拿 token 调登录。
 *
 * token 一次性、约 5 分钟;密码和 token 都不进日志,回调完成后清掉。
 *
 * @module dsh-invest-ai/host/turnstile
 */

import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AiTurnstilePoll } from '../shared/wire.ts';
import type { AiAccount } from './account.ts';

/** 一次等待中的挑战。 */
interface Pending {
  readonly state: string;
  username: string;
  password: string;
  status: 'pending' | 'done' | 'error' | 'expired';
  result?: Extract<AiTurnstilePoll, { status: 'done' }>['result'];
  code?: string;
  readonly server: Server;
  timer: NodeJS.Timeout;
  cleanup?: NodeJS.Timeout;
  closed: boolean;
}

/** 挑战流。 */
export interface AiTurnstileFlow {
  start(input: {
    readonly username: string;
    readonly password: string;
    readonly siteUrl: string;
  }): Promise<
    | { readonly ok: true; readonly state: string; readonly url: string }
    | { readonly ok: false; readonly code: string }
  >;
  poll(state: string): AiTurnstilePoll;
  cancel(state: string): void;
  dispose(): void;
}

/** 挑战等待上限;token 本身也是约 5 分钟。 */
const TTL_MS = 5 * 60_000;
/** 完成后保留结果的时间,够客户端轮询拿到。 */
const KEEP_MS = 60_000;
/** 同时最多等几个。 */
const MAX_PENDING = 3;

/** HTML 转义。 */
function escapeHtml(value: string): string {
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
<title>Token Plan — 人机验证</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f5f5f5;color:#222;font-family:system-ui,-apple-system,sans-serif}
.card{max-width:360px;margin:16px;padding:32px;border-radius:16px;background:#fff;box-shadow:0 8px 30px rgba(0,0,0,.08);text-align:center}
.icon{font-size:40px}.title{margin:12px 0 6px;font-size:18px;font-weight:600}.text{margin:0;color:#666;font-size:14px;line-height:1.5}
</style></head><body><div class="card"><div class="icon">${ok ? '✅' : '⚠️'}</div>
<div class="title">${ok ? '验证完成' : '验证没有完成'}</div><p class="text">${escapeHtml(message)}</p>
</div></body></html>`;
}

/** 发一页 HTML。 */
function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.statusCode = status;
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(html);
}

/**
 * 造一个挑战流。
 * @param options - 账户面、诊断、时限。
 */
export function createTurnstileFlow(options: {
  readonly account: AiAccount;
  readonly warn?: (message: string) => void;
  readonly ttlMs?: number;
  readonly keepMs?: number;
  readonly maxPending?: number;
}): AiTurnstileFlow {
  const ttlMs = options.ttlMs ?? TTL_MS;
  const keepMs = options.keepMs ?? KEEP_MS;
  const maxPending = options.maxPending ?? MAX_PENDING;
  const warn = options.warn ?? (() => undefined);
  const pending = new Map<string, Pending>();

  const closeServer = (record: Pending): void => {
    if (record.closed) return;
    record.closed = true;
    try {
      record.server.close();
    } catch {
      /* 已关闭 */
    }
  };

  const finish = (record: Pending, status: Pending['status'], code?: string): void => {
    if (record.status !== 'pending') return;
    record.status = status;
    if (code !== undefined) record.code = code;
    record.username = '';
    record.password = '';
    clearTimeout(record.timer);
    closeServer(record);
    record.cleanup = setTimeout(() => {
      if (pending.get(record.state) === record) pending.delete(record.state);
    }, keepMs);
    record.cleanup.unref?.();
  };

  const done = (
    record: Pending,
    result: Extract<AiTurnstilePoll, { status: 'done' }>['result'],
  ): void => {
    if (record.status !== 'pending') return;
    record.result = result;
    finish(record, 'done');
  };

  const start: AiTurnstileFlow['start'] = async (input) => {
    if (pending.size >= maxPending) return { ok: false, code: 'busy' };
    const state = randomBytes(16).toString('base64url');
    const record = {} as Pending;
    const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (url.pathname !== '/turnstile') {
        sendHtml(response, 404, page(false, '找不到这个验证回调。'));
        return;
      }
      const stateParam = url.searchParams.get('state') ?? '';
      if (stateParam !== state) {
        sendHtml(response, 410, page(false, '验证已过期，请回到 DSH 重试。'));
        return;
      }
      if (record.status !== 'pending') {
        sendHtml(response, 409, page(false, '这次验证已经完成或过期，请回到 DSH 重试。'));
        return;
      }
      const token = url.searchParams.get('turnstile') ?? '';
      if (token === '') {
        finish(record, 'error', 'turnstile');
        sendHtml(response, 400, page(false, '没有拿到人机验证 token，请回到 DSH 重试。'));
        return;
      }
      try {
        const result = await options.account.login(record.username, record.password, token);
        if (!result.ok) {
          finish(record, 'error', result.code);
          sendHtml(response, 200, page(false, '登录没有完成，请回到 DSH 重试。'));
          return;
        }
        if ('twoFactor' in result) {
          done(record, { ok: true, twoFactor: result.twoFactor });
        } else {
          done(record, { ok: true, status: result.status });
        }
        sendHtml(response, 200, page(true, '可以回到 DSH 了。'));
      } catch (error) {
        warn(`Turnstile 回调登录失败:${error instanceof Error ? error.message : String(error)}`);
        finish(record, 'error', 'server');
        sendHtml(response, 500, page(false, '登录没有完成，请回到 DSH 重试。'));
      }
    };
    const server = createServer((request, response) => {
      void handle(request, response).catch((error: unknown) => {
        warn(`Turnstile 回调失败:${error instanceof Error ? error.message : String(error)}`);
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (address === null || typeof address === 'string') {
      server.close();
      return { ok: false, code: 'server' };
    }
    Object.assign(record, {
      state,
      username: input.username,
      password: input.password,
      status: 'pending' as const,
      server,
      closed: false,
    });
    record.timer = setTimeout(() => { finish(record, 'expired'); }, ttlMs);
    record.timer.unref?.();
    pending.set(state, record);
    const callback = `http://127.0.0.1:${address.port}/turnstile?state=${encodeURIComponent(state)}`;
    const url = `${input.siteUrl.replace(/\/+$/, '')}/turnstile.html?redirect=${encodeURIComponent(callback)}`;
    return { ok: true, state, url };
  };

  return {
    start,
    poll(state) {
      const record = pending.get(state);
      if (record === undefined || record.status === 'expired') return { status: 'expired' };
      if (record.status === 'pending') return { status: 'pending' };
      if (record.status === 'error') {
        return { status: 'error', code: record.code ?? 'turnstile' };
      }
      if (record.result === undefined) return { status: 'expired' };
      return { status: 'done', result: record.result };
    },
    cancel(state) {
      const record = pending.get(state);
      if (record !== undefined) finish(record, 'expired');
      pending.delete(state);
    },
    dispose() {
      for (const record of [...pending.values()]) {
        finish(record, 'expired');
        if (record.cleanup !== undefined) clearTimeout(record.cleanup);
      }
      pending.clear();
    },
  };
}
