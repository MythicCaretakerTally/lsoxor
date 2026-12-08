/**
 * 场景诊断客户端：URL、方法、body 与错误折成一句话。
 *
 * @module tests/client/scenes-api
 */

import { describe, expect, it, vi } from 'vitest';
import { createScenesApi, sceneReportOf } from '../../src/client/scenes-api.ts';
import type { FetchLike } from '../../src/client/shell.ts';

/** 一个记录请求的 fetch 替身。 */
function fakeFetch(response: { ok?: boolean; status?: number; body?: unknown; fail?: string }): {
  fetchImpl: FetchLike;
  calls: Array<{ url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }>;
} {
  const calls: Array<{ url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    if (response.fail !== undefined) throw new Error(response.fail);
    return {
      ok: response.ok ?? true,
      status: response.status ?? 200,
      json: async () => response.body,
    };
  };
  return { fetchImpl, calls };
}

const REPORT = {
  id: 'market:global',
  version: 1,
  title: { zh: '全球', en: 'Global' },
  next: 'a:x',
  reason: 'max-utility',
  candidates: [{
    source: 'a:x', weight: 1, n: 1, okRate: 1, p50Ms: 100,
    excluded: false, configured: false, blocked: false, lastError: null, lastSampleAt: 1,
  }],
};

describe('createScenesApi', () => {
  it('GET /dsh-invest/scenes，按形状收窄', async () => {
    const { fetchImpl, calls } = fakeFetch({ body: { ok: true, data: { scenes: [REPORT] } } });
    const api = createScenesApi({ fetchImpl });
    const state = await api.list();
    expect(calls[0]?.url).toBe('/dsh-invest/scenes');
    expect(calls[0]?.init?.method).toBe('GET');
    expect(state.mode).toBe('auto');
    expect(state.scenes).toHaveLength(1);
    expect(state.scenes[0]?.candidates[0]?.source).toBe('a:x');
    expect(state.scenes[0]?.candidates[0]?.configured).toBe(false);
  });

  it('declared 模式原样读出', async () => {
    const { fetchImpl } = fakeFetch({ body: { ok: true, data: { scenes: [REPORT], mode: 'declared' } } });
    const api = createScenesApi({ fetchImpl });
    expect((await api.list()).mode).toBe('declared');
  });

  it('PUT exclude：编码 scene、body 带 source/excluded', async () => {
    const { fetchImpl, calls } = fakeFetch({ body: { ok: true } });
    const api = createScenesApi({ fetchImpl });
    await api.setExcluded('market:global', 'sina:global', true);
    expect(calls[0]?.url).toBe('/dsh-invest/scenes/market%3Aglobal/exclude');
    expect(calls[0]?.init?.method).toBe('PUT');
    expect(JSON.parse(calls[0]?.init?.body ?? '')).toEqual({ source: 'sina:global', excluded: true });
  });

  it('非 2xx 折成错误说明', async () => {
    const { fetchImpl } = fakeFetch({
      ok: false,
      status: 400,
      body: { ok: false, error: { code: 'bad-request', message: 'bad body' } },
    });
    const api = createScenesApi({ fetchImpl });
    await expect(api.setExcluded('market:global', 'a:x', true)).rejects.toThrow('bad body');
  });

  it('形状不认识时拒绝整份响应', () => {
    expect(sceneReportOf({ id: 'x', version: 1, title: {} })).toBeUndefined();
    expect(sceneReportOf(REPORT)?.id).toBe('market:global');
  });
});
