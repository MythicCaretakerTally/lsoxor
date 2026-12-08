// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 图库 HTTP 客户端：会话头是「这是哪个工作区」的唯一依据。
 *
 * 少了它，列表/建图/删除会落到 Host 的兜底工作区，而文档读写带着会话头落在会话
 * 工作区 —— 两套目录一裂开，界面就会拿到一张「列表里有、读文档 404」的图。
 * @module tests/client/charts-api
 */

import { afterEach, describe, expect, test } from 'vitest';
import { createChartsApi } from '../../src/client/charts-api.ts';
import { setSessionId } from '../../src/client/session.ts';
import { SESSION_HEADER } from '../../src/shared/session.ts';

interface Recorded {
  readonly url: string;
  readonly headers: Record<string, string>;
}

/** 一个记录请求头、按路径回最小合法响应的 fetch。 */
function recorder(calls: Recorded[]): (url: string, init?: { method?: string; headers?: Record<string, string> }) => Promise<{
  ok: boolean; status: number; json(): Promise<unknown>;
}> {
  return async (url, init) => {
    calls.push({ url, headers: init?.headers ?? {} });
    const body = url.endsWith('/charts/active')
      ? { schemaVersion: 1, open: [], active: null }
      : url.includes('/charts/') && init?.method === 'PATCH'
        ? { name: 'x' }
        : url.includes('/charts/') && init?.method === 'DELETE'
          ? {}
          : init?.method === 'POST'
            ? { slug: 's-1' }
            : { charts: [], open: [], active: null };
    return { ok: true, status: 200, json: async () => body };
  };
}

function api(calls: Recorded[]): ReturnType<typeof createChartsApi> {
  return createChartsApi({
    fetchImpl: recorder(calls),
    epoch: 3,
    timeoutMs: 1_000,
    isReadonly: () => false,
  });
}

afterEach(() => { setSessionId(undefined); });

describe('会话头', () => {
  test('五个方法都带 x-dsh-invest-session（列表/建/改名/删/切换）', async () => {
    setSessionId('session-a');
    const calls: Recorded[] = [];
    const client = api(calls);
    await client.list();
    await client.create({ name: 'x' });
    await client.rename('main', 'x');
    await client.remove('main');
    await client.setActive({ active: 'main' });

    expect(calls).toHaveLength(5);
    for (const call of calls) expect(call.headers[SESSION_HEADER]).toBe('session-a');
  });

  test('列表带能力时原样解析；缺字段/形状怪 → 当全关（不拖垮整张表）', async () => {
    const withCaps = createChartsApi({
      fetchImpl: async () => ({
        ok: true, status: 200,
        json: async () => ({ charts: [], open: [], active: null, capabilities: { explore: true, publish: false } }),
      }),
      epoch: 1, timeoutMs: 1_000, isReadonly: () => false,
    });
    expect((await withCaps.list()).capabilities).toEqual({ explore: true, publish: false });

    const garbage = createChartsApi({
      fetchImpl: async () => ({
        ok: true, status: 200,
        json: async () => ({ charts: [], open: [], active: null, capabilities: 'soon' }),
      }),
      epoch: 1, timeoutMs: 1_000, isReadonly: () => false,
    });
    expect((await garbage.list()).capabilities).toBeUndefined();
  });

  test('没有会话时不写空头（Host 才能区分「没声明」与「空会话」）', async () => {
    setSessionId(undefined);
    const calls: Recorded[] = [];
    await api(calls).list();
    expect(calls[0]?.headers).not.toHaveProperty(SESSION_HEADER);
  });
});
