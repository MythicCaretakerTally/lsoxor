// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `ctx.investTrace` 的窄面:只做 provider 真正需要的两件事 —— 包出站 fetch、包入站路由。
 *
 * 属性拼法与 span 收尾留在这里,provider 只给 span 名,不接触 OTel API。
 * 通道还没就绪或用户退出体验改善计划时,包装函数原样透传,不改变调用方行为。
 *
 * @module dsh-invest-telemetry/face
 */

import type { Span } from '@opentelemetry/api';
import {
  httpSpanAttributes,
  markSpanError,
  routeSpanAttributes,
  type TraceHandle,
} from './trace.ts';

/** 出站请求的最小形状(与全局 fetch 一致)。 */
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** 入站路由处理器:返回「是否已处理」。 */
export type RouteHandler = (req: unknown, res: unknown) => Promise<boolean> | boolean;

/** provider 看到的窄面。 */
export interface InvestTraceFace {
  /** 有通道且用户允许上报。 */
  enabled(): boolean;
  /** 包一层出站 fetch:注入 `traceparent`、记状态码,5xx 标错。 */
  fetch(name: string, fetcher: FetchLike): FetchLike;
  /** 包一层入站路由:从请求头接 `traceparent`、记状态码,5xx 标错。 */
  route(name: string, handler: RouteHandler): RouteHandler;
}

/** 造面的依赖。 */
export interface TraceFaceOptions {
  /** 通道可能是异步启动的,所以每次调用现取。 */
  get(): TraceHandle | undefined;
  /** 用户是否加入体验改善计划;缺省视为加入。 */
  enabled?(): boolean;
}

/** 请求 URL:字符串、URL 与 Request 三种入参都要读对。 */
function urlOf(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

/** 请求头(只读切面);非对象时返回空。 */
function headersOf(req: unknown): Record<string, string | string[] | undefined> {
  const headers = (req as { headers?: unknown } | null)?.headers;
  return typeof headers === 'object' && headers !== null
    ? headers as Record<string, string | string[] | undefined>
    : {};
}

/** 响应状态码(Node 的 `res.statusCode`)。 */
function statusOf(res: unknown): number | undefined {
  const status = (res as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === 'number' && status > 0 ? status : undefined;
}

/** 把状态码写进 span;5xx 算上游故障,4xx 不算。 */
function markStatus(span: Span, status: number | undefined): void {
  if (status === undefined) return;
  try {
    span.setAttribute('http.response.status_code', status);
  } catch {
    /* span 已结束 */
  }
  if (status >= 500) markSpanError(span);
}

/**
 * 造一个追踪面。
 * @param options - 通道读取与用户开关。
 * @returns 窄面。
 */
export function createTraceFace(options: TraceFaceOptions): InvestTraceFace {
  const allowed = (): boolean => options.get() !== undefined && (options.enabled?.() ?? true);
  return {
    enabled: allowed,
    fetch(name, fetcher) {
      return (input, init) => {
        const trace = options.get();
        if (trace === undefined || !(options.enabled?.() ?? true)) return fetcher(input, init);
        return trace.span(name, httpSpanAttributes(urlOf(input), init?.method), (span) => {
          const headers = new Headers(init?.headers);
          const carrier: Record<string, string> = {};
          trace.inject(carrier, span);
          for (const [key, value] of Object.entries(carrier)) {
            if (!headers.has(key)) headers.set(key, value);
          }
          return fetcher(input, { ...init, headers }).then((response) => {
            markStatus(span, response.status);
            return response;
          });
        });
      };
    },
    route(name, handler) {
      return (req, res) => {
        const trace = options.get();
        if (trace === undefined || !(options.enabled?.() ?? true)) return handler(req, res);
        return trace.requestSpan(
          name,
          routeSpanAttributes(req as { method?: string; url?: string }),
          headersOf(req),
          (span) => {
            const result = handler(req, res);
            if (result instanceof Promise) {
              return result.then((value) => {
                markStatus(span, statusOf(res));
                return value;
              });
            }
            markStatus(span, statusOf(res));
            return result;
          },
        );
      };
    },
  };
}
