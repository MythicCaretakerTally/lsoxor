/**
 * AI 列的 HTTP 面。
 *
 *  · `GET  /dsh-invest-watchlist/ai/values?groupId=…` → 一个分组的值与运行状态；
 *  · `POST /dsh-invest-watchlist/ai/refresh` → 刷新一列并同步返回。
 *
 * 定义走 watchlist 文档,不经这里写。作用域只从请求头/查询参数解析,客户端不发路径。
 *
 * @module dsh-invest-watchlist/host/ai/routes
 */

import type { WatchlistScope } from 'dsh-invest/client/service';
import { isLoopback, type DynamicRequestLike, type DynamicResponseLike, type SessionsLike } from '../dynamic.ts';
import type { AiService } from './service.ts';

/** 路由前缀。 */
export const AI_PREFIX = '/dsh-invest-watchlist/ai';

/** 请求体上限。 */
export const AI_BODY_LIMIT = 1024 * 1024;

/** 路由依赖。 */
export interface AiRouteDeps {
  readonly service: AiService;
  readonly sessions?: SessionsLike;
}

function send(res: DynamicResponseLike, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

function headerOf(req: DynamicRequestLike, name: string): string | undefined {
  const raw = req.headers?.[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  const text = typeof value === 'string' ? value.trim() : '';
  return text === '' ? undefined : text;
}

function decodeWorkspaceHeader(value: string): string {
  if (!value.startsWith('enc:')) return value;
  try {
    return decodeURIComponent(value.slice('enc:'.length));
  } catch {
    return value;
  }
}

function isAbsolute(value: string): boolean {
  return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value);
}

/** 从请求解析作用域。 */
function scopeOf(req: DynamicRequestLike, sessions: SessionsLike | undefined): WatchlistScope {
  const url = new URL(req.url ?? '/', 'http://dsh-invest.local');
  if (url.searchParams.get('scope') === 'global') return { kind: 'global' };
  const sessionId = headerOf(req, 'x-dsh-invest-session');
  if (sessionId !== undefined) {
    const cwd = sessions?.get(sessionId)?.header?.cwd;
    if (typeof cwd === 'string' && isAbsolute(cwd)) return { kind: 'workspace', workspace: cwd };
  }
  const workspace = headerOf(req, 'x-dsh-invest-workspace');
  if (workspace !== undefined) {
    const decoded = decodeWorkspaceHeader(workspace);
    if (isAbsolute(decoded)) return { kind: 'workspace', workspace: decoded };
  }
  throw new Error('缺少可解析的工作区(会话或 x-dsh-invest-workspace)');
}

async function readBody(req: DynamicRequestLike): Promise<string | undefined> {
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
      if (size > AI_BODY_LIMIT) { finish(undefined); return; }
      chunks.push(bytes);
    });
    on('end', () => {
      if (done) return;
      const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
      finish(new TextDecoder().decode(merged));
    });
    on('error', () => finish(undefined));
  });
}

function failureStatus(code: string): number {
  if (code === 'ai-busy') return 429;
  if (code === 'llm-unavailable') return 503;
  if (code === 'ai-group-missing' || code === 'ai-column-missing' || code === 'ai-row-missing') return 404;
  if (code === 'bad-args') return 400;
  return 500;
}

function sendFailure(res: DynamicResponseLike, failure: { code: string; message: string; retryAfterMs?: number }): void {
  const body = {
    ok: false,
    code: failure.code,
    message: failure.message,
    ...(failure.retryAfterMs === undefined ? {} : { retryAfterMs: failure.retryAfterMs }),
  };
  if (failure.retryAfterMs !== undefined) {
    res.setHeader('retry-after', String(Math.max(1, Math.ceil(failure.retryAfterMs / 1000))));
  }
  send(res, failureStatus(failure.code), body);
}

/**
 * 处理一条 AI 路由。
 * @param req - 请求。
 * @param res - 响应。
 * @param deps - 服务。
 * @returns 是否已处理。
 */
export async function handleAiRoute(
  req: DynamicRequestLike,
  res: DynamicResponseLike,
  deps: AiRouteDeps,
): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://dsh-invest.local');
  if (!url.pathname.startsWith(`${AI_PREFIX}/`)) return false;
  if (!isLoopback(req)) {
    send(res, 403, { ok: false, code: 'forbidden', message: 'AI 列路由只允许本机访问。' });
    return true;
  }
  const route = url.pathname.slice(`${AI_PREFIX}/`.length);
  const method = (req.method ?? 'GET').toUpperCase();
  if ((method === 'POST' || method === 'PUT' || method === 'PATCH') && !isJsonRequest(req)) {
    send(res, 415, { ok: false, code: 'unsupported-media-type', message: '只接受 application/json。' });
    return true;
  }
  let scope: WatchlistScope;
  try {
    scope = scopeOf(req, deps.sessions);
  } catch (error) {
    send(res, 400, { ok: false, code: 'bad-scope', message: error instanceof Error ? error.message : String(error) });
    return true;
  }
  if (route === 'values') {
    if (method !== 'GET') { send(res, 405, { ok: false, code: 'method-not-allowed' }); return true; }
    const groupId = url.searchParams.get('groupId')?.trim() ?? '';
    if (groupId === '') { send(res, 400, { ok: false, code: 'bad-args', message: 'groupId 必填' }); return true; }
    const result = await deps.service.values(scope, groupId);
    if (!result.ok) sendFailure(res, result);
    else send(res, 200, { ok: true, ...result.snapshot });
    return true;
  }
  if (route === 'refresh') {
    if (method !== 'POST') { send(res, 405, { ok: false, code: 'method-not-allowed' }); return true; }
    const text = await readBody(req);
    if (text === undefined) { send(res, 413, { ok: false, code: 'too-large' }); return true; }
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { send(res, 400, { ok: false, code: 'bad-json' }); return true; }
    const body = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {};
    const groupId = typeof body['groupId'] === 'string' ? body['groupId'].trim() : '';
    const columnId = typeof body['columnId'] === 'string' ? body['columnId'].trim() : '';
    const membershipId = typeof body['membershipId'] === 'string' && body['membershipId'].trim() !== ''
      ? body['membershipId'].trim()
      : undefined;
    const locale = body['locale'] === 'en' ? 'en' : 'zh';
    if (groupId === '' || columnId === '') {
      send(res, 400, { ok: false, code: 'bad-args', message: 'groupId 与 columnId 必填' });
      return true;
    }
    const result = await deps.service.refresh(scope, groupId, columnId, locale, membershipId);
    if (!result.ok) sendFailure(res, result);
    else send(res, 200, {
      ok: true,
      ...result.snapshot,
      calls: result.calls,
      usage: result.usage,
      failed: result.failed,
      truncated: result.truncated,
    });
    return true;
  }
  if (route === 'runs') {
    if (method !== 'GET') { send(res, 405, { ok: false, code: 'method-not-allowed' }); return true; }
    const groupId = url.searchParams.get('groupId')?.trim() ?? '';
    const columnId = url.searchParams.get('columnId')?.trim() ?? '';
    if (groupId === '' || columnId === '') {
      send(res, 400, { ok: false, code: 'bad-args', message: 'groupId 与 columnId 必填' });
      return true;
    }
    const rawLimit = Number(url.searchParams.get('limit') ?? '');
    const result = await deps.service.runs(scope, groupId, columnId, Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : undefined);
    if (!result.ok) sendFailure(res, result);
    else send(res, 200, { ok: true, runs: result.runs });
    return true;
  }
  send(res, 404, { ok: false, code: 'not-found' });
  return true;
}

function isJsonRequest(req: DynamicRequestLike): boolean {
  const raw = req.headers?.['content-type'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value.trim() === '') return true;
  return /^application\/json(?:\s*;|$)/iu.test(value.trim());
}
