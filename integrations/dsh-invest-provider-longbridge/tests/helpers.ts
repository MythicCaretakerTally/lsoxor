// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { FetchJson, InvestHostCtx, VenueManifest } from 'dsh-invest';
import type { CtxLike } from '../src/shared/context.ts';

/** 一次请求的记录。 */
export interface Call {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: string | undefined;
}

/** 假响应的最小形状。 */
export interface FakeResponse {
  readonly status: number;
  readonly body: string;
}

/** 按 URL/init 造响应;抛错也允许(测网络失败)。 */
export type Handler = (call: Call) => FakeResponse | Promise<FakeResponse>;

function callOf(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Call {
  return {
    url,
    method: (init?.method ?? 'GET').toUpperCase(),
    headers: init?.headers ?? {},
    body: init?.body,
  };
}

/**
 * 交易/适配器用的假出站面:返回原文,并记录每次请求。
 * @param handler - 按请求造响应。
 * @returns `fetch` 与调用记录。
 */
export function fakeTransport(handler: Handler) {
  const calls: Call[] = [];
  const fetch = async (
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
  ) => {
    const call = callOf(url, init);
    calls.push(call);
    const response = await handler(call);
    return { status: response.status, text: async () => response.body };
  };
  return { fetch, calls };
}

/**
 * 行情 venue 用的假 `FetchJson`:核心先把 JSON 解析好再交给 venue。
 * @param handler - 按请求造响应;`body` 是已经解析的 JSON。
 * @returns `fetchJson` 与调用记录。
 */
export function fakeFetchJson(handler: (call: Call) => { status: number; body: unknown } | Promise<{ status: number; body: unknown }>) {
  const calls: Call[] = [];
  const fetchJson: FetchJson = async (url, init) => {
    const call = callOf(url, init);
    calls.push(call);
    return await handler(call);
  };
  return { fetchJson, calls };
}

/** 造一个替身宿主：只有 `ctx.invest` 与 `ctx.effect`（注册面已收敛到 manifest）。 */
export function host() {
  const manifests: VenueManifest[] = [];
  const disposers: (() => void)[] = [];
  let insideEffect = false;
  const ctx = {
    effect(callback: () => (() => void) | void) {
      insideEffect = true;
      let dispose: (() => void) | void;
      try {
        dispose = callback();
      } finally {
        insideEffect = false;
      }
      if (typeof dispose === 'function') disposers.push(dispose);
      return dispose;
    },
    invest: {
      provideVenues(batch: readonly VenueManifest[]) {
        if (!insideEffect) throw new Error('provideVenues 必须在 ctx.effect 内');
        manifests.push(...batch);
        return () => { manifests.splice(0, manifests.length); };
      },
    },
  } as unknown as InvestHostCtx & CtxLike;
  return { ctx, manifests, disposers };
}

/** 解析一个 JSON 请求体。 */
export function jsonBody(call: Call): Record<string, unknown> {
  if (call.body === undefined) throw new Error(`请求没有 body:${call.method} ${call.url}`);
  return JSON.parse(call.body) as Record<string, unknown>;
}
