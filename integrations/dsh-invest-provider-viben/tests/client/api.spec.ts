// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半的 HTTP 客户端:路由、查询参数与失败映射。
 */

import { describe, expect, it, vi } from 'vitest';
import { createVibenApi } from '../../src/client/api.ts';

/** 一个记录请求的 fetch 替身。 */
function makeFetcher(body: unknown, status = 200) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  return { fetcher: fetcher as unknown as typeof fetch, calls };
}

describe('VibenApi', () => {
  it('feed 把 feed/limit/cursor 放进查询串', async () => {
    const { fetcher, calls } = makeFetcher({ feed: 'latest', items: [], hasMore: false });
    const api = createVibenApi({ fetcher });
    await api.feed('following', { cursor: 'c2', limit: 7 });
    const url = calls[0]?.url ?? '';
    expect(url.startsWith('/dsh-invest-viben/feed?')).toBe(true);
    expect(url).toContain('feed=following');
    expect(url).toContain('limit=7');
    expect(url).toContain('cursor=c2');
  });

  it('同一页的 feed 在短缓存内只打一次网络,refresh 才重取', async () => {
    const { fetcher, calls } = makeFetcher({ feed: 'latest', items: [], hasMore: false });
    const api = createVibenApi({ fetcher });
    await api.feed('latest');
    await api.feed('latest');
    expect(calls).toHaveLength(1);
    await api.feed('latest', { refresh: true });
    expect(calls).toHaveLength(2);
  });

  it('preload 只预取发现与推荐(热榜已归首页,不再预取)', async () => {
    const calls: string[] = [];
    const fetcher = vi.fn(async (url: string | URL | Request): Promise<Response> => {
      const path = String(url);
      calls.push(path);
      return new Response(JSON.stringify({ feed: 'latest', items: [], hasMore: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    const api = createVibenApi({ fetcher });
    api.preload();
    await vi.waitFor(() => { expect(calls.length).toBe(2); });
    expect(calls.some((path) => path.includes('/hot'))).toBe(false);
    const before = calls.length;
    await api.feed('latest');
    expect(calls.length).toBe(before);
  });

  it('错误响应保留上游 code', async () => {
    const { fetcher } = makeFetcher({ code: 'login-required' }, 401);
    const api = createVibenApi({ fetcher });
    const result = await api.feed('following');
    expect(result).toMatchObject({ ok: false, code: 'login-required', status: 401 });
  });

  it('没有 code 的错误响应归成 server', async () => {
    const { fetcher } = makeFetcher({}, 500);
    const api = createVibenApi({ fetcher });
    const result = await api.hot();
    expect(result).toMatchObject({ ok: false, code: 'server', status: 500 });
  });

  it('2xx 但不是 JSON 时归成错误,不把 undefined 当数据', async () => {
    const fetcher = vi.fn(async (): Promise<Response> => new Response('<html></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    })) as unknown as typeof fetch;
    const api = createVibenApi({ fetcher });
    const result = await api.feed('latest');
    expect(result).toMatchObject({ ok: false, code: 'bad-json' });
  });

  it('形状不符(缺 items)时归成 server', async () => {
    const { fetcher } = makeFetcher({ feed: 'latest' });
    const api = createVibenApi({ fetcher });
    const result = await api.feed('latest');
    expect(result).toMatchObject({ ok: false, code: 'server' });
  });

  it('网络异常归成 network,不抛错', async () => {
    const fetcher = (async (): Promise<Response> => { throw new Error('down'); }) as unknown as typeof fetch;
    const api = createVibenApi({ fetcher });
    const result = await api.hot();
    expect(result).toMatchObject({ ok: false, code: 'network', status: 0 });
  });
});
