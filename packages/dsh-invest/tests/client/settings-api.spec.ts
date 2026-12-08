// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 设置/更新检查的浏览器侧客户端。
 *
 * 断言的是**协议面**:方法、头、以及「宿主返回的形状不对时抛一句人话」。UI 的
 * 状态机在 `preferences-dialog` 的用例里,这一层不重复。
 * @module tests/client/settings-api
 */

import { describe, expect, it } from 'vitest';
import { createSettingsApi } from '../../src/client/settings-api.ts';
import type { FetchInitLike, FetchLike, FetchResponseLike } from '../../src/client/shell.ts';
import { DEFAULT_SETTINGS, normalizeSettings } from '../../src/shared/settings.ts';

/** 一次 fetch 调用。 */
interface Call {
  url: string;
  init?: FetchInitLike;
}

/** 造一个固定响应的 fetch。 */
function fakeFetch(response: FetchResponseLike | Error): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, ...(init === undefined ? {} : { init }) });
      if (response instanceof Error) throw response;
      return response;
    },
  };
}

/** JSON 响应。 */
function ok(body: unknown): FetchResponseLike {
  return { ok: true, status: 200, json: async () => body };
}

/** 失败响应。 */
function fail(status: number, body: unknown): FetchResponseLike {
  return { ok: false, status, json: async () => body };
}

describe('read', () => {
  it('GET /dsh-invest/settings,带会话头与时限,返回规整后的设置', async () => {
    const { fetch, calls } = fakeFetch(ok({ settings: { ...DEFAULT_SETTINGS, proxy: { enabled: true, url: 'http://127.0.0.1:7890' } } }));
    const api = createSettingsApi({ fetchImpl: fetch });
    const settings = await api.read();
    expect(settings.proxy.enabled).toBe(true);
    expect(calls[0]?.url).toBe('/dsh-invest/settings');
    expect(calls[0]?.init?.method).toBe('GET');
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('响应里没有 settings → 形状错误(不把默认值说成当前设置)', async () => {
    const api = createSettingsApi({ fetchImpl: fakeFetch(ok({ document: {} })).fetch });
    await expect(api.read()).rejects.toThrow(/缺 settings/);
  });

  it('settings 不是对象 → 形状错误', async () => {
    const api = createSettingsApi({ fetchImpl: fakeFetch(ok({ settings: [] })).fetch });
    await expect(api.read()).rejects.toThrow(/缺 settings/);
  });

  it('HTTP 失败:优先用响应里的说明', async () => {
    const api = createSettingsApi({
      fetchImpl: fakeFetch(fail(503, { code: 'not-implemented', message: '没有接上 settings.json' })).fetch,
    });
    await expect(api.read()).rejects.toThrow('没有接上 settings.json');
  });

  it('HTTP 失败且没有说明 → 用状态码', async () => {
    const api = createSettingsApi({ fetchImpl: fakeFetch(fail(500, {})).fetch });
    await expect(api.read()).rejects.toThrow(/HTTP 500/);
  });

  it('嵌套错误信封也认', async () => {
    const api = createSettingsApi({
      fetchImpl: fakeFetch(fail(403, { error: { message: '只允许本机' } })).fetch,
    });
    await expect(api.read()).rejects.toThrow('只允许本机');
  });

  it('响应不是 JSON → 失败,不是空设置', async () => {
    const api = createSettingsApi({
      fetchImpl: fakeFetch({ ok: true, status: 200, json: async () => { throw new Error('bad'); } }).fetch,
    });
    await expect(api.read()).rejects.toThrow(/缺 settings/);
  });
});

describe('write', () => {
  it('PUT 整份设置,返回宿主规整后的那份', async () => {
    const { fetch, calls } = fakeFetch(ok({ settings: { ...DEFAULT_SETTINGS, proxy: { enabled: true, url: 'http://127.0.0.1:7890' } } }));
    const api = createSettingsApi({ fetchImpl: fetch });
    const sent = normalizeSettings({ proxy: { enabled: false, url: '' } });
    const saved = await api.write(sent);
    expect(saved.proxy.enabled).toBe(true);
    expect(calls[0]?.init?.method).toBe('PUT');
    expect(calls[0]?.init?.headers?.['content-type']).toBe('application/json');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual(sent);
  });

  it('保存失败 → 一句可读的 Error', async () => {
    const api = createSettingsApi({
      fetchImpl: fakeFetch(fail(500, { message: '设置保存失败:磁盘满' })).fetch,
    });
    await expect(api.write(DEFAULT_SETTINGS)).rejects.toThrow('磁盘满');
  });

  it('成功但形状不对 → 形状错误', async () => {
    const api = createSettingsApi({ fetchImpl: fakeFetch(ok({})).fetch });
    await expect(api.write(DEFAULT_SETTINGS)).rejects.toThrow(/缺 settings/);
  });
});
