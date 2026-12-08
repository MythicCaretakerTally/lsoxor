// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 内嵌探测的浏览器侧客户端：响应形状再证与「永远不抛」。
 *
 * 探测只是注释：读不到、超时、路由不在，页面都要照旧内嵌。
 * @module tests/client/browser-probe
 */

import { describe, expect, it, vi } from 'vitest';
import { browserProbeResultOf, createBrowserProbeApi } from '../../src/client/browser-probe.ts';
import type { FetchLike } from '../../src/client/shell.ts';

/** 造一个只回 JSON 的响应替身。 */
function okResponse(body: unknown): { ok: boolean; status: number; json: () => Promise<unknown> } {
  return { ok: true, status: 200, json: async () => body };
}

describe('browserProbeResultOf', () => {
  it('只捡认识的字段', () => {
    expect(browserProbeResultOf(undefined)).toEqual({ reachable: false });
    expect(browserProbeResultOf({ reachable: true, url: 'https://x/', status: 200 })).toEqual({
      reachable: true, url: 'https://x/', status: 200,
    });
    expect(browserProbeResultOf({
      reachable: true, xFrameOptions: 'DENY', frameAncestors: ['*', 3],
    })).toEqual({ reachable: true, xFrameOptions: 'DENY', frameAncestors: ['*'] });
    expect(browserProbeResultOf({ reachable: 'yes' })).toEqual({ reachable: false });
  });
});

describe('createBrowserProbeApi', () => {
  it('把地址编码进查询串并带回线上结果', async () => {
    const fetchImpl = vi.fn(async () => okResponse({ ok: true, probe: { reachable: true, status: 200 } })) as unknown as FetchLike;
    const api = createBrowserProbeApi({ fetchImpl });
    const result = await api.probe('https://example.com/a?b=1&c=2');
    expect(result).toEqual({ reachable: true, status: 200 });
    expect(fetchImpl).toHaveBeenCalledWith(
      `/dsh-invest/browser-probe?url=${encodeURIComponent('https://example.com/a?b=1&c=2')}`,
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('非 2xx / 抛错 / 形状不认识都折成不可达，不抛', async () => {
    const notOk = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })) as unknown as FetchLike;
    expect(await createBrowserProbeApi({ fetchImpl: notOk }).probe('https://example.com/')).toEqual({ reachable: false });

    const thrown = vi.fn(async () => { throw new Error('offline'); }) as unknown as FetchLike;
    expect(await createBrowserProbeApi({ fetchImpl: thrown }).probe('https://example.com/')).toEqual({ reachable: false });

    const malformed = vi.fn(async () => ({ ok: true, status: 200, json: async () => 'nope' })) as unknown as FetchLike;
    expect(await createBrowserProbeApi({ fetchImpl: malformed }).probe('https://example.com/')).toEqual({ reachable: false });
  });

  it('超时中止这次探测；已经取消的 signal 不发请求', async () => {
    const hanging = vi.fn((_input: string, init: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    })) as unknown as FetchLike;
    expect(await createBrowserProbeApi({ fetchImpl: hanging, timeoutMs: 5 }).probe('https://example.com/')).toEqual({ reachable: false });

    const never = vi.fn(async () => okResponse({ ok: true, probe: { reachable: true } })) as unknown as FetchLike;
    const controller = new AbortController();
    controller.abort();
    expect(await createBrowserProbeApi({ fetchImpl: never }).probe('https://example.com/', controller.signal)).toEqual({ reachable: false });
    expect(never).not.toHaveBeenCalled();
  });
});
