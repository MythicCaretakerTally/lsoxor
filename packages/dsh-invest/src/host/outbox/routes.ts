/**
 * `/dsh-invest/outbox` 的 HTTP 面。
 *
 *  · `GET  /dsh-invest/outbox?limit=` → `{ items, unread }`;
 *  · `POST /dsh-invest/outbox`        → `{ item }`（同 id 幂等）;
 *  · `POST /dsh-invest/outbox/read`   → `{ updated, unread }`。
 *
 * 只允许本机访问由核心处理器在分派前统一把门；这里只做形状与方法校验。
 * 错误信封与 watchlist 一致（扁平 `{ code, message }`）。
 *
 * @module dsh-invest/host/outbox/routes
 */

import type { InvestOutboxService, OutboxMessageInput } from '../../shared/invest/outbox.ts';
import { OutboxInputError } from './service.ts';

/** 请求面（只声明用到的字段）。 */
export interface OutboxRequestLike {
  readonly url?: string;
  readonly method?: string;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  destroy?(): void;
}

/** 响应面。 */
export interface OutboxResponseLike {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** 路由依赖。 */
export interface OutboxRouteOptions {
  readonly service: InvestOutboxService;
}

/** 请求体上限：消息是短文本，64 KiB 已经远超真实需要。 */
export const OUTBOX_BODY_LIMIT = 64 * 1024;

function sendJson(res: OutboxResponseLike, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

function readBody(req: OutboxRequestLike): Promise<{ status: 'ok'; text: string } | { status: 'too-large' } | { status: 'unreadable' }> {
  return new Promise((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    let settled = false;
    const finish = (result: { status: 'ok'; text: string } | { status: 'too-large' } | { status: 'unreadable' }): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const onData = (chunk: unknown): void => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      size += buffer.byteLength;
      if (size > OUTBOX_BODY_LIMIT) {
        finish({ status: 'too-large' });
        req.destroy?.();
        return;
      }
      chunks.push(buffer);
    };
    const onEnd = (): void => { finish({ status: 'ok', text: Buffer.concat(chunks).toString('utf8') }); };
    const onError = (): void => { finish({ status: 'unreadable' }); };
    req.on?.('data', onData);
    req.on?.('end', onEnd);
    req.on?.('error', onError);
  });
}

async function readJson(req: OutboxRequestLike, res: OutboxResponseLike): Promise<Record<string, unknown> | undefined> {
  const body = await readBody(req);
  if (body.status === 'too-large') {
    sendJson(res, 413, { code: 'payload-too-large', message: '请求体超过 64 KiB。' });
    return undefined;
  }
  if (body.status === 'unreadable') {
    sendJson(res, 400, { code: 'bad-args', message: '请求体读不出来。' });
    return undefined;
  }
  let payload: unknown;
  try {
    payload = JSON.parse(body.text);
  } catch {
    sendJson(res, 400, { code: 'bad-args', message: '请求体不是合法 JSON。' });
    return undefined;
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    sendJson(res, 400, { code: 'bad-args', message: '请求体必须是对象。' });
    return undefined;
  }
  return payload as Record<string, unknown>;
}

function pushInputOf(payload: Record<string, unknown>): OutboxMessageInput {
  return payload as unknown as OutboxMessageInput;
}

/**
 * 分派 outbox 路由。
 * @param req - 请求。
 * @param res - 响应。
 * @param route - 归一化后的相对路径。
 * @param options - outbox 服务。
 * @returns 是否已处理。
 */
export async function handleOutboxRoute(
  req: OutboxRequestLike,
  res: OutboxResponseLike,
  route: string,
  options: OutboxRouteOptions,
): Promise<boolean> {
  if (route !== '/outbox' && !route.startsWith('/outbox/')) return false;
  const method = (req.method ?? 'GET').toUpperCase();

  if (route === '/outbox') {
    if (method === 'GET' || method === 'HEAD') {
      const url = new URL(req.url ?? route, 'http://dsh-invest.local');
      const raw = url.searchParams.get('limit');
      const parsed = raw === null ? Number.NaN : Number(raw);
      const limit = Number.isFinite(parsed) ? Math.min(Math.max(Math.trunc(parsed), 1), 500) : 100;
      sendJson(res, 200, options.service.list({ limit }));
      return true;
    }
    if (method === 'POST') {
      const payload = await readJson(req, res);
      if (payload === undefined) return true;
      try {
        const item = options.service.push(pushInputOf(payload));
        sendJson(res, 200, { item });
      } catch (error) {
        if (error instanceof OutboxInputError) {
          sendJson(res, 400, { code: error.code, message: error.message });
        } else {
          sendJson(res, 500, { code: 'internal', message: error instanceof Error ? error.message : String(error) });
        }
      }
      return true;
    }
    sendJson(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
    return true;
  }

  if (route === '/outbox/read') {
    if (method !== 'POST') {
      sendJson(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
      return true;
    }
    const payload = await readJson(req, res);
    if (payload === undefined) return true;
    const all = payload['all'] === true;
    const ids = payload['ids'];
    if (!all && (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || id === ''))) {
      sendJson(res, 400, { code: 'bad-args', message: 'ids 必须是字符串数组，或者 all: true。' });
      return true;
    }
    try {
      const result = all
        ? options.service.markRead('all')
        : options.service.markRead(ids as string[]);
      sendJson(res, 200, result);
    } catch (error) {
      sendJson(res, 500, { code: 'internal', message: error instanceof Error ? error.message : String(error) });
    }
    return true;
  }

  sendJson(res, 404, { code: 'not-found', message: '未知的 outbox 接口。' });
  return true;
}
