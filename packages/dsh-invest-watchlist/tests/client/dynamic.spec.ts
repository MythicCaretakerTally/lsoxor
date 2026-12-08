// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 动态分组 wire 层：模型默认项、创建/刷新、错误消息。
 */
import { describe, expect, it, vi } from 'vitest';
import { createDynamicApi } from '../../src/client/dynamic.ts';
import type { FetchInitLike, FetchResponseLike } from '../../src/client/api.ts';

function response(status: number, body: unknown): FetchResponseLike {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function fakeFetch(handler: (url: string, init?: FetchInitLike) => FetchResponseLike | Promise<FetchResponseLike>) {
  const calls: Array<{ url: string; init?: FetchInitLike }> = [];
  return {
    calls,
    fetcher: async (url: string, init?: FetchInitLike) => {
      calls.push({ url, ...(init === undefined ? {} : { init }) });
      return handler(url, init);
    },
  };
}

const CREATE_INPUT = {
  prompt: 'p', provider: 'deepseek-account', model: 'deepseek-flash',
};

describe('动态 API', () => {
  it('模型列表带默认项;会话头存在', async () => {
    const fetch = fakeFetch(() => response(200, {
      models: [{ provider: 'deepseek-account', id: 'deepseek-flash', name: 'Flash' }],
      default: { provider: 'deepseek-account', id: 'deepseek-flash' },
    }));
    const api = createDynamicApi({ fetcher: fetch.fetcher, sessionId: () => 's' });
    const result = await api.models();
    expect(result).toMatchObject({
      ok: true,
      default: { provider: 'deepseek-account', id: 'deepseek-flash' },
    });
    expect(fetch.calls[0]?.url).toBe('/dsh-invest-watchlist/dynamic/models');
    expect(fetch.calls[0]?.init?.headers).toMatchObject({ 'x-dsh-invest-session': 's' });
  });

  it('模型列表坏形状/HTTP 错误给出消息', async () => {
    const broken = fakeFetch(() => response(200, { models: {} }));
    expect(await createDynamicApi({ fetcher: broken.fetcher }).models()).toEqual({
      ok: false, message: '模型列表形状不对',
    });
    const down = fakeFetch(() => response(502, { message: 'no key' }));
    expect(await createDynamicApi({ fetcher: down.fetcher }).models()).toEqual({
      ok: false, message: 'no key',
    });
    const thrown = fakeFetch(() => { throw new Error('offline'); });
    expect(await createDynamicApi({ fetcher: thrown.fetcher }).models()).toEqual({
      ok: false, message: 'Error: offline',
    });
  });

  it('create/run 返回 groupId;缺 groupId 视为失败', async () => {
    const fetch = fakeFetch((url) => response(200, { groupId: url.endsWith('/create') ? 'g-new' : 'g-old' }));
    const api = createDynamicApi({ fetcher: fetch.fetcher });
    expect(await api.create(CREATE_INPUT)).toEqual({ ok: true, groupId: 'g-new' });
    expect(await api.run({ groupId: 'g-old' })).toEqual({ ok: true, groupId: 'g-old' });
    expect(fetch.calls[0]?.init?.method).toBe('POST');
    expect(fetch.calls[0]?.init?.body).toContain('"prompt":"p"');
    // 刷新只发 groupId；重跑 SQL 还是按问句重写由宿主让模型决定。
    expect(fetch.calls[1]?.init?.body).toBe('{"groupId":"g-old"}');

    const missing = fakeFetch(() => response(200, {}));
    expect(await createDynamicApi({ fetcher: missing.fetcher }).create(CREATE_INPUT)).toEqual({
      ok: false, message: '创建结果缺少 groupId',
    });
  });

  it('create/run 解析运行结果（CSV 路径/行数）', async () => {
    const fetch = fakeFetch(() => response(200, {
      groupId: 'g-new',
      outcome: { rowCount: 60, truncated: false, csvPath: '/tmp/dsh-invest/dynamic/a.csv' },
    }));
    const api = createDynamicApi({ fetcher: fetch.fetcher });
    expect(await api.create(CREATE_INPUT)).toEqual({
      ok: true,
      groupId: 'g-new',
      outcome: { rowCount: 60, truncated: false, csvPath: '/tmp/dsh-invest/dynamic/a.csv' },
    });
    expect(await api.run({ groupId: 'g-new' })).toMatchObject({
      ok: true,
      outcome: { rowCount: 60, csvPath: '/tmp/dsh-invest/dynamic/a.csv' },
    });
  });

  it('global scope 带在请求 URL 上', async () => {
    const fetch = fakeFetch(() => response(200, { models: [] }));
    const api = createDynamicApi({ fetcher: fetch.fetcher, scope: 'global' });
    await api.models();
    expect(fetch.calls[0]?.url).toBe('/dsh-invest-watchlist/dynamic/models?scope=global');
  });

  it('手动刷新可以要求落完整结果', async () => {
    const fetch = fakeFetch(() => response(200, { groupId: 'g-old' }));
    const api = createDynamicApi({ fetcher: fetch.fetcher });
    await api.run({ groupId: 'g-old', persistResult: true });
    expect(fetch.calls[0]?.init?.body).toBe('{"groupId":"g-old","persistResult":true}');
  });

});
