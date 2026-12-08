// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * host 路由测试的请求/响应替身。
 *
 * 两个 spec（旧 `/chart`、新 `/charts`）都要能灌分片、带 epoch 头、模拟中断 —— 这套
 * 细节复制两份只会让一处修好、另一处继续错。所以它住在这里，断言留在各自的 spec。
 *
 * @module tests/host/helpers/http
 */

import { EventEmitter } from 'node:events';

/** 处理器宽类型：形参 `never` 是刻意的（逆变位置可赋任意宿主切面）。 */
export type Handler = (req: never, res: never) => void | Promise<void>;

/** 响应替身。 */
export interface FakeResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

/** 请求替身：它同时是 EventEmitter（POST 的 body 从它上面流出来）。 */
export interface FakeRequest {
  url: string;
  method: string;
  socket: { remoteAddress: string };
  headers?: Record<string, string>;
  destroyed?: number;
  on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  destroy?: () => void;
}

/** 一次调用的入参。 */
export interface InvokeOptions {
  method?: string;
  url?: string;
  address?: string;
  /** 请求体分片（省略 = 没有事件流，模拟「没有 body 的 POST」）。 */
  chunks?: Array<string | Uint8Array>;
  /** 请求头（epoch 门用）。 */
  headers?: Record<string, string>;
  /** 流结束的方式。 */
  ending?: 'end' | 'error' | 'aborted';
  /** 延迟到下一个宏任务再灌数据（处理器先 await 过别的异步时才收得到）。 */
  deferred?: boolean;
}

/**
 * 发一次请求。
 *
 * POST 的 body 必须在 handler **注册监听之后**才 emit —— 所以先调用 handler（它同步
 * 注册监听并返回一个 pending promise），再灌数据。
 * @param handler - 路由处理器。
 * @param options - 方法 / URL / 远端地址 / body。
 * @returns 响应替身。
 */
export async function invoke(handler: Handler, options: InvokeOptions = {}): Promise<FakeResponse> {
  const res: FakeResponse = { statusCode: 0, headers: {}, body: '' };
  const response = {
    set statusCode(value: number) { res.statusCode = value; },
    get statusCode() { return res.statusCode; },
    setHeader(key: string, value: string) { res.headers[key] = value; },
    end(body?: string) { res.body = body ?? ''; },
  };
  const req: FakeRequest = {
    method: options.method ?? 'GET',
    url: options.url ?? '/',
    socket: { remoteAddress: options.address ?? '127.0.0.1' },
    ...(options.headers === undefined ? {} : { headers: options.headers }),
  };
  let emitter: EventEmitter | undefined;
  if (options.chunks !== undefined) {
    emitter = new EventEmitter();
    req.on = (event, listener) => { emitter!.on(event, listener); return req; };
    req.destroy = () => { req.destroyed = (req.destroyed ?? 0) + 1; };
  }
  const outcome = (handler as unknown as (req: unknown, res: unknown) => void | Promise<void>)(
    req,
    response,
  );
  const pump = (): void => {
    for (const chunk of options.chunks ?? []) emitter!.emit('data', chunk);
    emitter!.emit(options.ending ?? 'end');
  };
  if (emitter !== undefined) {
    if (options.deferred === true) setTimeout(pump, 100);
    else pump();
  }
  if (outcome !== undefined) await outcome;
  return res;
}

/** 解析 JSON 响应体。 */
export function json(res: FakeResponse): Record<string, unknown> {
  return JSON.parse(res.body) as Record<string, unknown>;
}
