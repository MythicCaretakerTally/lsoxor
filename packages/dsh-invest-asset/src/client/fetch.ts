// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半共用的最小 fetch 契约（测试注入替身）。
 *
 * @module dsh-invest-asset/client/fetch
 */

/** 最小 fetch 响应面。 */
export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

/** 最小请求面。 */
export interface FetchInitLike {
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly body?: string;
  readonly signal?: unknown;
}

/** fetch 的结构类型。 */
export type FetchLike = (input: string, init?: FetchInitLike) => Promise<FetchResponseLike>;
