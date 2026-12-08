// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest-ai/*` 的本机路由。
 *
 * 三条边界:
 *  1. 只允许本机访问;
 *  2. 响应里永远没有 access token / refresh token / sk- key(只有掩码后四位);
 *  3. 失败只回机器码,文案由浏览器半按当前语言折。
 *
 * `GET /events` 是 SSE:只在状态变化时推 `changed`,不新开轮询。
 *
 * @module dsh-invest-ai/host/routes
 */

import { BODY_LIMIT, ROUTE_PREFIX, SSE_HEARTBEAT_MS } from '../shared/descriptor.ts';
import type { AiErrorPayload, AiStatus } from '../shared/wire.ts';
import type { AiAccount } from './account.ts';
import type { AiTurnstileFlow } from './turnstile.ts';
import type { AiConfig } from '../config.ts';

/** 请求面。 */
export interface AiRequestLike {
  readonly url?: string;
  readonly method?: string;
  readonly headers?: Record<string, string | string[] | undefined>;
  readonly socket?: { readonly remoteAddress?: string };
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  destroy?(): void;
}

/** 响应面。 */
export interface AiResponseLike {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
  write?(body: string): void;
  flushHeaders?(): void;
  on?(event: string, listener: () => void): unknown;
}

/** 路由依赖。 */
export interface AiRouteDeps {
  readonly account: AiAccount;
  readonly config: () => AiConfig;
  readonly oauth?: {
    start(provider: string): Promise<{ readonly ok: true; readonly state: string; readonly url: string; readonly opened: boolean } | { readonly ok: false; readonly code: string }>;
    poll(state: string): { readonly status: 'pending' | 'done' | 'error' | 'expired'; readonly code?: string };
    cancel(state: string): void;
  };
  /** Turnstile 站点:挑战页 → 本机回调 → 带 token 登录。 */
  readonly turnstile?: AiTurnstileFlow;
  readonly warn?: (message: string) => void;
}

/** 只允许本机。 */
export function isLoopback(req: AiRequestLike): boolean {
  const address = req.socket?.remoteAddress ?? '';
  return address === '127.0.0.1' || address === '::1'
    || address === '::ffff:127.0.0.1' || address === '::ffff:7f00:1';
}

/** 发 JSON。 */
function send(res: AiResponseLike, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

/** 发错误。 */
function fail(res: AiResponseLike, status: number, code: string, message?: string): void {
  const body: AiErrorPayload = { code, ...(message === undefined ? {} : { message }) };
  send(res, status, body);
}

/** 读 body(带上限)。 */
async function readBody(req: AiRequestLike): Promise<string | undefined> {
  if (typeof req.on !== 'function') return undefined;
  const on = req.on.bind(req);
  return new Promise((resolve) => {
    let size = 0;
    let done = false;
    const chunks: Uint8Array[] = [];
    const finish = (value: string | undefined): void => {
      if (done) return;
      done = true;
      resolve(value);
    };
    on('data', (chunk: unknown) => {
      const bytes = chunk instanceof Uint8Array
        ? chunk
        : new TextEncoder().encode(typeof chunk === 'string' ? chunk : String(chunk));
      size += bytes.byteLength;
      if (size > BODY_LIMIT) { finish(undefined); return; }
      chunks.push(bytes);
    });
    on('end', () => {
      const merged = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
      finish(new TextDecoder().decode(merged));
    });
    on('error', () => finish(undefined));
    on('aborted', () => finish(undefined));
  });
}

/** header 的第一个值。 */
function headerOf(req: AiRequestLike, name: string): string | undefined {
  const raw = req.headers?.[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 只接受 JSON 请求体。 */
function isJson(req: AiRequestLike): boolean {
  return /^application\/json\b/iu.test(headerOf(req, 'content-type') ?? '');
}

/** 解析 JSON 对象。 */
function objectOf(raw: unknown): Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
}

/** 非空字符串。 */
function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 路由句柄。 */
export interface AiRouteHandler {
  readonly handle: (req: AiRequestLike, res: AiResponseLike) => Promise<boolean>;
  /** 推一次 changed。 */
  broadcast(): void;
  /** 关掉所有 SSE。 */
  close(): void;
}

/**
 * 造一个路由句柄。
 * @param deps - 账户、配置与 OAuth。
 * @returns 句柄。
 */
export function createAiRouteHandler(deps: AiRouteDeps): AiRouteHandler {
  const clients = new Set<AiResponseLike>();
  const heartbeats = new Map<AiResponseLike, ReturnType<typeof setInterval>>();
  let closed = false;

  const drop = (res: AiResponseLike): void => {
    clients.delete(res);
    const timer = heartbeats.get(res);
    if (timer !== undefined) clearInterval(timer);
    heartbeats.delete(res);
  };

  const broadcast = (): void => {
    if (closed) return;
    for (const res of [...clients]) {
      try {
        res.write?.('event: changed\ndata: {}\n\n');
      } catch {
        drop(res);
      }
    }
  };

  const events = (req: AiRequestLike, res: AiResponseLike): void => {
    res.statusCode = 200;
    res.setHeader('content-type', 'text/event-stream; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('connection', 'keep-alive');
    res.setHeader('x-accel-buffering', 'no');
    res.flushHeaders?.();
    clients.add(res);
    try {
      res.write?.('event: changed\ndata: {}\n\n');
    } catch {
      drop(res);
      return;
    }
    const timer = setInterval(() => {
      try {
        res.write?.(': ping\n\n');
      } catch {
        drop(res);
      }
    }, SSE_HEARTBEAT_MS);
    (timer as { unref?: () => void }).unref?.();
    heartbeats.set(res, timer);
    const close = (): void => { drop(res); };
    req.on?.('close', close);
    req.on?.('aborted', close);
    res.on?.('close', close);
  };

  const handle = async (req: AiRequestLike, res: AiResponseLike): Promise<boolean> => {
    const url = new URL(req.url ?? '/', 'http://dsh-invest-ai.local');
    if (!url.pathname.startsWith(`${ROUTE_PREFIX}/`)) return false;
    if (!isLoopback(req)) {
      fail(res, 403, 'forbidden');
      return true;
    }
    const method = (req.method ?? 'GET').toUpperCase();
    const path = url.pathname.slice(ROUTE_PREFIX.length);

    if (path === '/status' && method === 'GET') {
      const status = await deps.account.status({ refresh: url.searchParams.get('refresh') === '1' });
      send(res, 200, status satisfies AiStatus);
      return true;
    }
    if (path === '/events' && method === 'GET') {
      events(req, res);
      return true;
    }
    if (path === '/models' && method === 'GET') {
      const status = await deps.account.status({ refresh: url.searchParams.get('refresh') === '1' });
      send(res, 200, {
        models: deps.account.models(),
        count: deps.account.models().length,
        ...(status.models.updatedAt === undefined ? {} : { updatedAt: status.models.updatedAt }),
      });
      return true;
    }
    if (path === '/plans' && method === 'GET') {
      send(res, 200, { plans: await deps.account.plans() });
      return true;
    }

    if (method === 'POST') {
      if (!isJson(req)) { fail(res, 415, 'unsupported-media-type'); return true; }
      const text = await readBody(req);
      if (text === undefined) { fail(res, 413, 'too-large'); return true; }
      let raw: unknown;
      try { raw = text === '' ? {} : JSON.parse(text); } catch { fail(res, 400, 'bad-json'); return true; }
      const body = objectOf(raw);

      if (path === '/login') {
        const username = textOf(body['username']);
        const password = typeof body['password'] === 'string' ? body['password'] : '';
        if (username === '' || password === '') { fail(res, 400, 'bad-args'); return true; }
        const result = await deps.account.login(username, password);
        if (!result.ok && result.code === 'turnstile' && deps.turnstile !== undefined) {
          const started = await deps.turnstile.start({ username, password, siteUrl: deps.account.snapshot().endpoints.siteUrl });
          if (!started.ok) { fail(res, 503, started.code); return true; }
          send(res, 200, { turnstile: { state: started.state, url: started.url } });
          return true;
        }
        send(res, result.ok ? 200 : 401, result);
        return true;
      }
      if (path === '/turnstile/cancel') {
        const state = textOf(body['state']);
        if (state === '') { fail(res, 400, 'bad-args'); return true; }
        deps.turnstile?.cancel(state);
        send(res, 200, { ok: true });
        return true;
      }
      if (path === '/login/2fa') {
        const flowToken = textOf(body['flowToken']);
        const code = textOf(body['code']);
        if (flowToken === '' || code === '') { fail(res, 400, 'bad-args'); return true; }
        const result = await deps.account.login2fa(flowToken, code);
        send(res, result.ok ? 200 : 401, result);
        return true;
      }
      if (path === '/logout') {
        send(res, 200, await deps.account.logout());
        return true;
      }
      if (path === '/refresh') {
        send(res, 200, await deps.account.refresh());
        return true;
      }
      if (path === '/recharge/balance') {
        const planId = typeof body['planId'] === 'number' ? body['planId'] : Number(body['planId']);
        if (!Number.isFinite(planId) || planId <= 0) { fail(res, 400, 'bad-args'); return true; }
        const result = await deps.account.rechargeBalance(planId);
        if (!result.ok) { fail(res, 502, result.code ?? 'recharge-failed'); return true; }
        send(res, 200, { planId, status: deps.account.snapshot() });
        return true;
      }
      if (path === '/open-recharge') {
        const result = await deps.account.openRecharge();
        send(res, 200, result);
        return true;
      }
      if (path === '/oauth/start') {
        if (deps.oauth === undefined) { fail(res, 503, 'oauth-unavailable'); return true; }
        const provider = textOf(body['provider']);
        if (provider === '') { fail(res, 400, 'bad-args'); return true; }
        const result = await deps.oauth.start(provider);
        if (!result.ok) { fail(res, 503, result.code); return true; }
        send(res, 200, { state: result.state, url: result.url, opened: result.opened });
        return true;
      }
      if (path === '/oauth/cancel') {
        const state = textOf(body['state']);
        if (state === '') { fail(res, 400, 'bad-args'); return true; }
        deps.oauth?.cancel(state);
        send(res, 200, { status: 'expired', code: 'cancelled' });
        return true;
      }
      fail(res, 404, 'not-found');
      return true;
    }

    if (path === '/turnstile/poll' && method === 'GET') {
      if (deps.turnstile === undefined) { fail(res, 503, 'turnstile-unavailable'); return true; }
      const state = url.searchParams.get('state') ?? '';
      if (state === '') { fail(res, 400, 'bad-args'); return true; }
      send(res, 200, deps.turnstile.poll(state));
      return true;
    }

    if (path === '/oauth/poll' && method === 'GET') {
      if (deps.oauth === undefined) { fail(res, 503, 'oauth-unavailable'); return true; }
      const state = url.searchParams.get('state') ?? '';
      if (state === '') { fail(res, 400, 'bad-args'); return true; }
      send(res, 200, deps.oauth.poll(state));
      return true;
    }

    fail(res, 404, 'not-found');
    return true;
  };

  return {
    handle,
    broadcast,
    close() {
      closed = true;
      for (const res of [...clients]) {
        try { res.end(); } catch { /* 已关闭 */ }
        drop(res);
      }
    },
  };
}
