// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 内嵌探测的浏览器侧客户端（`GET /browser-probe`）。
 *
 * 探测只是**注释**，不是页面能不能画的前提：读不到、超时、路由不在（老 host）、
 * 响应形状不认识，一律折成 `{ reachable: false }` —— 页面照旧内嵌。永远不抛。
 *
 * @module dsh-invest/client/browser-probe
 */

import { withSessionHeader } from './session.ts';
import type { FetchLike, FetchResponseLike } from './shell.ts';
import type { BrowserProbeResult } from '../shared/browser.ts';

/** 比 host 自己的 8s 探测时限略长：先让 host 判超时。 */
const DEFAULT_TIMEOUT_MS = 10_000;

/** 客户端面。 */
export interface BrowserProbeApi {
  /**
   * 探一个地址能否内嵌。
   * @param url - 绝对 http(s) 地址。
   * @param signal - 页面卸载时用来放弃这次探测。
   * @returns 探测结果；任何失败都是 `{ reachable: false }`。
   */
  probe(url: string, signal?: AbortSignal): Promise<BrowserProbeResult>;
}

/** 构造参数。 */
export interface BrowserProbeOptions {
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
}

/** 收窄线上结果；不认识的形状当作没探到。 */
export function browserProbeResultOf(value: unknown): BrowserProbeResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { reachable: false };
  const record = value as Record<string, unknown>;
  const xFrameOptions = typeof record['xFrameOptions'] === 'string' ? record['xFrameOptions'] : undefined;
  const frameAncestors = Array.isArray(record['frameAncestors'])
    ? record['frameAncestors'].filter((source): source is string => typeof source === 'string')
    : undefined;
  return {
    reachable: record['reachable'] === true,
    ...(typeof record['url'] === 'string' ? { url: record['url'] } : {}),
    ...(typeof record['status'] === 'number' ? { status: record['status'] } : {}),
    ...(xFrameOptions === undefined ? {} : { xFrameOptions }),
    ...(frameAncestors === undefined ? {} : { frameAncestors }),
  };
}

/**
 * 造一个探测客户端。
 * @param options - 注入的 fetch 与超时。
 * @returns 客户端。
 */
export function createBrowserProbeApi(options: BrowserProbeOptions = {}): BrowserProbeApi {
  const doFetch: FetchLike = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    async probe(url, signal) {
      if (signal?.aborted === true) return { reachable: false };
      const controller = new AbortController();
      const timer = setTimeout(() => { controller.abort(); }, timeoutMs);
      const onAbort = (): void => { controller.abort(); };
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        const response: FetchResponseLike = await doFetch(
          `/dsh-invest/browser-probe?url=${encodeURIComponent(url)}`,
          { method: 'GET', headers: withSessionHeader(), signal: controller.signal },
        );
        if (!response.ok) return { reachable: false };
        const body: unknown = await response.json();
        const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
        return browserProbeResultOf(record['probe']);
      } catch {
        return { reachable: false };
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    },
  };
}
