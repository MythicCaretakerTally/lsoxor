// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 内存里的路由调用：宿主动作与页面/HTTP 共用同一条命令路径。
 *
 * 动作不经过网络，也不伪造 HTTP 语义之外的东西：同一个 handler、同一套
 * 400/404/409 语义。调用方只负责把状态折成失败码，校验不复制第二份。
 *
 * @module dsh-invest/host/actions/in-memory-route
 */

import { codedError } from '../../shared/actions.ts';
import type { HttpRequestLike, HttpResponseLike } from '../lake/http.ts';

/** 一次内存调用的结果：状态码 + 已解析的 JSON 正文。 */
export interface InMemoryReply {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

/** 路由处理器；`body` 同时以对象和流两种形状提供，两种读法都能用。 */
export type InMemoryRouteHandler = (
  req: HttpRequestLike & { readonly body?: unknown },
  res: HttpResponseLike,
  route: string,
) => Promise<boolean>;

/** 调用参数。 */
export interface InMemoryRouteCall {
  readonly method: 'GET' | 'POST' | 'DELETE';
  readonly path: string;
  readonly body?: Record<string, unknown>;
  /** 路由归属，只用于「没有处理这条路由」的说明（如 `湖` / `目录`）。 */
  readonly owner: string;
}

/**
 * 调一条路由。
 * @param handler - 路由处理器。
 * @param call - 方法、路径、请求体与归属。
 * @returns 状态码与正文。
 */
export async function callInMemoryRoute(
  handler: InMemoryRouteHandler,
  call: InMemoryRouteCall,
): Promise<InMemoryReply> {
  const payload = call.body === undefined ? undefined : JSON.stringify(call.body);
  const request: HttpRequestLike & { readonly body?: unknown } = {
    method: call.method,
    url: call.path,
    ...(call.body === undefined ? {} : { body: call.body }),
    on(event, listener) {
      if (event === 'data' && payload !== undefined) queueMicrotask(() => { listener(payload); });
      if (event === 'end') queueMicrotask(() => { listener(); });
    },
  };
  let status = 200;
  let raw = '';
  let settle: ((value: InMemoryReply) => void) | undefined;
  const finished = new Promise<InMemoryReply>((resolve) => { settle = resolve; });
  const response: HttpResponseLike = {
    get statusCode() { return status; },
    set statusCode(value: number) { status = value; },
    setHeader() { /* 内存适配器不关心响应头 */ },
    end(value?: string) {
      raw = value ?? '';
      settle?.({ status, body: parseJson(raw) });
    },
  };
  const route = call.path.split('?')[0] ?? call.path;
  const handled = await handler(request, response, route);
  if (!handled) throw codedError('not-implemented', `${call.owner}没有处理这条路由：${call.path}`);
  return finished;
}

function parseJson(raw: string): Record<string, unknown> {
  if (raw === '') return {};
  try {
    const value = JSON.parse(raw) as unknown;
    return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}
