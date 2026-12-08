// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `/scenes` 诊断与 exclude 写路由：本机门、HTTP 形状、参数校验。
 *
 * @module tests/host/scenes/routes
 */

import { describe, expect, it, vi } from 'vitest';
import { handleSceneRoute } from '../../../src/host/invest/scenes/routes.ts';
import type { SceneReport } from '../../../src/shared/invest/scene.ts';

const loopback = { remoteAddress: '127.0.0.1' };

/** 一个最小的响应记录器。 */
function recorder() {
  const state = { status: 0, body: '', headers: {} as Record<string, string> };
  return {
    state,
    res: {
      get statusCode() { return state.status; },
      set statusCode(value: number) { state.status = value; },
      setHeader(name: string, value: string) { state.headers[name] = value; },
      end(body?: string) { state.body = body ?? ''; },
    },
  };
}

/** 一个把 body 一次性推给 handler 的请求。 */
function request(overrides: {
  method?: string;
  url?: string;
  socket?: { remoteAddress?: string };
  body?: unknown;
} = {}) {
  const body = overrides.body === undefined ? undefined : JSON.stringify(overrides.body);
  return {
    method: overrides.method ?? 'GET',
    url: overrides.url ?? 'http://x/scenes',
    socket: overrides.socket ?? loopback,
    on(event: string, fn: (chunk?: unknown) => void) {
      queueMicrotask(() => {
        if (event === 'data' && body !== undefined) fn(Buffer.from(body));
        if (event === 'end') fn();
      });
    },
  };
}

/** 一个场景读数。 */
function report(): SceneReport {
  return {
    id: 'market:global',
    version: 1,
    title: { zh: '全球', en: 'global' },
    next: 'sina:global',
    reason: 'max-utility',
    candidates: [{
      source: 'sina:global',
      weight: 1,
      n: 1,
      okRate: 1,
      p50Ms: 100,
      excluded: false,
      blocked: false,
      lastError: null,
      lastSampleAt: 1,
    }],
  };
}

/** 依赖。 */
function deps() {
  const setExcluded = vi.fn();
  return {
    setExcluded,
    deps: {
      reports: () => [report()],
      setExcluded,
      workspaceOf: async () => '/ws/a',
    },
  };
}

describe('handleSceneRoute', () => {
  it('GET /scenes 返回读数', async () => {
    const { deps: d } = deps();
    const { res, state } = recorder();
    const handled = await handleSceneRoute(request(), res, '/scenes', d);
    expect(handled).toBe(true);
    expect(state.status).toBe(200);
    expect(JSON.parse(state.body)).toMatchObject({
      ok: true,
      data: { scenes: [{ id: 'market:global', next: 'sina:global' }], mode: 'auto' },
    });
  });

  it('declared 模式写进读数信封', async () => {
    const { deps: d } = deps();
    const { res, state } = recorder();
    await handleSceneRoute(request(), res, '/scenes', { ...d, mode: () => 'declared' });
    expect(JSON.parse(state.body)).toMatchObject({ ok: true, data: { mode: 'declared' } });
  });

  it('非本机请求拒绝', async () => {
    const { deps: d } = deps();
    const { res, state } = recorder();
    await handleSceneRoute(request({ socket: { remoteAddress: '10.0.0.2' } }), res, '/scenes', d);
    expect(state.status).toBe(403);
  });

  it('PUT exclude 调 setExcluded，workspace 来自解析结果', async () => {
    const { deps: d, setExcluded } = deps();
    const { res, state } = recorder();
    const handled = await handleSceneRoute(
      request({
        method: 'PUT',
        url: 'http://x/scenes/market%3Aglobal/exclude',
        body: { source: 'sina:global', excluded: true },
      }),
      res,
      '/scenes/market%3Aglobal/exclude',
      d,
    );
    expect(handled).toBe(true);
    expect(state.status).toBe(200);
    expect(setExcluded).toHaveBeenCalledWith('/ws/a', 'market:global', 'sina:global', true);
  });

  it('PUT 的 body 不合法时 400，不写', async () => {
    const { deps: d, setExcluded } = deps();
    const { res, state } = recorder();
    await handleSceneRoute(
      request({ method: 'PUT', url: 'http://x/scenes/market%3Aglobal/exclude', body: { source: 'SINA' } }),
      res,
      '/scenes/market%3Aglobal/exclude',
      d,
    );
    expect(state.status).toBe(400);
    expect(setExcluded).not.toHaveBeenCalled();
  });

  it('PUT pin 调 setPinned；source 为 null 表示回到自动', async () => {
    const setPinned = vi.fn();
    const d = { ...deps().deps, setPinned };
    const first = recorder();
    const handled = await handleSceneRoute(
      request({ method: 'PUT', url: 'http://x/scenes/market%3Aglobal/pin', body: { source: 'sina:global' } }),
      first.res,
      '/scenes/market%3Aglobal/pin',
      d,
    );
    expect(handled).toBe(true);
    expect(first.state.status).toBe(200);
    expect(setPinned).toHaveBeenCalledWith('/ws/a', 'market:global', 'sina:global');

    const second = recorder();
    await handleSceneRoute(
      request({ method: 'PUT', url: 'http://x/scenes/market%3Aglobal/pin', body: { source: null } }),
      second.res,
      '/scenes/market%3Aglobal/pin',
      d,
    );
    expect(second.state.status).toBe(200);
    expect(setPinned).toHaveBeenLastCalledWith('/ws/a', 'market:global', null);
  });

  it('PUT pin 的 body 不合法时 400，不写', async () => {
    const setPinned = vi.fn();
    const { res, state } = recorder();
    await handleSceneRoute(
      request({ method: 'PUT', url: 'http://x/scenes/market%3Aglobal/pin', body: { source: 'SINA' } }),
      res,
      '/scenes/market%3Aglobal/pin',
      { ...deps().deps, setPinned },
    );
    expect(state.status).toBe(400);
    expect(setPinned).not.toHaveBeenCalled();
  });

  it('没有接 setPinned 的部署回 503', async () => {
    const { res, state } = recorder();
    await handleSceneRoute(
      request({ method: 'PUT', url: 'http://x/scenes/market%3Aglobal/pin', body: { source: 'sina:global' } }),
      res,
      '/scenes/market%3Aglobal/pin',
      deps().deps,
    );
    expect(state.status).toBe(503);
  });

  it('pin 路由同样只允许本机', async () => {
    const { res, state } = recorder();
    await handleSceneRoute(
      request({ method: 'PUT', socket: { remoteAddress: '10.0.0.2' }, body: { source: null } }),
      res,
      '/scenes/market%3Aglobal/pin',
      { ...deps().deps, setPinned: vi.fn() },
    );
    expect(state.status).toBe(403);
  });

  it('多段平面 id（bars:history:stock:cn）也能 exclude / pin', async () => {
    const setPinned = vi.fn();
    const { deps: d, setExcluded } = deps();
    const plain = recorder();
    await handleSceneRoute(
      request({
        method: 'PUT',
        url: 'http://x/scenes/bars%3Ahistory%3Astock%3Acn/exclude',
        body: { source: 'tencent.sh', excluded: true },
      }),
      plain.res,
      '/scenes/bars%3Ahistory%3Astock%3Acn/exclude',
      d,
    );
    expect(plain.state.status).toBe(200);
    expect(setExcluded).toHaveBeenCalledWith('/ws/a', 'bars:history:stock:cn', 'tencent.sh', true);

    const pinned = recorder();
    await handleSceneRoute(
      request({
        method: 'PUT',
        url: 'http://x/scenes/bars%3Ahistory%3Astock%3Acn/pin',
        body: { source: 'tencent.sh' },
      }),
      pinned.res,
      '/scenes/bars%3Ahistory%3Astock%3Acn/pin',
      { ...d, setPinned },
    );
    expect(pinned.state.status).toBe(200);
    expect(setPinned).toHaveBeenCalledWith('/ws/a', 'bars:history:stock:cn', 'tencent.sh');
  });

  it('未知路径不接管', async () => {
    const { deps: d } = deps();
    const { res } = recorder();
    const handled = await handleSceneRoute(request(), res, '/scenes/other', d);
    expect(handled).toBe(false);
  });
});
