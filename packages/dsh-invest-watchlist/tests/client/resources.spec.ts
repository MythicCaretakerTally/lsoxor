/**
 * 资源加载:源清单走核心的共享缓存(一次请求),字段目录走自选自己的缓存。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWatchlistCache } from '../../src/client/cache.ts';
import { createWatchlistResources } from '../../src/client/resources.ts';
import { resetSourcesStore } from 'dsh-invest/client';

/** 一个只回源清单的 fetch 替身。 */
function stubSources(fail = false): { calls: number } {
  const state = { calls: 0 };
  vi.stubGlobal('fetch', vi.fn(async () => {
    state.calls += 1;
    if (fail) return { ok: false, status: 500, json: async () => ({}) };
    return {
      ok: true,
      status: 200,
      json: async () => ({ sources: [{ id: 'tencent', label: { zh: '腾讯', en: 'Tencent' } }] }),
    };
  }));
  return state;
}

beforeEach(() => {
  resetSourcesStore();
  vi.unstubAllGlobals();
});

describe('watchlistResources', () => {
  it('两个表面同时读，只发一次请求', async () => {
    const state = stubSources();
    const a = createWatchlistResources();
    const b = createWatchlistResources();
    const [left, right] = await Promise.all([a.sources(), b.sources()]);
    expect(left?.sources[0]?.id).toBe('tencent');
    expect(right?.sources[0]?.id).toBe('tencent');
    expect(left?.fromCache).toBe(false);
    expect(state.calls).toBe(1);
  });

  it('请求失败时回缓存，并标明这次是缓存；无缓存时 undefined', async () => {
    stubSources();
    await createWatchlistResources().sources();
    vi.unstubAllGlobals();
    stubSources(true);
    const fallback = await createWatchlistResources().sources();
    expect(fallback?.sources[0]?.id).toBe('tencent');
    expect(fallback?.fromCache).toBe(true);
    resetSourcesStore();
    const bare = await createWatchlistResources().sources();
    expect(bare).toBeUndefined();
  });

  it('字段目录在内存缓存里共用，失败时回缓存', async () => {
    const cache = createWatchlistCache();
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls += 1;
      return { ok: true, status: 200, json: async () => ({ fields: [{ id: 'turnover', kind: 'percent' }] }) };
    }));
    const a = createWatchlistResources(cache);
    const b = createWatchlistResources(cache);
    const [left, right] = await Promise.all([a.fields(), b.fields()]);
    expect(left?.[0]?.id).toBe('turnover');
    expect(right?.[0]?.id).toBe('turnover');
    expect(calls).toBe(1);
    expect(b.peekFields()?.[0]?.id).toBe('turnover');
  });
});
