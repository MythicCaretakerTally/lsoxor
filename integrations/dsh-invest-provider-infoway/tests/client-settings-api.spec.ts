/**
 * 设置页的纯逻辑:凭据域读写与双语文案(不加载宿主 UI,避免 primitives 的
 * app-bundle 依赖进测试)。
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createSettingsApi } from '../src/client/settings-api.ts';
import { labels } from '../src/client/labels.ts';

describe('settings API', () => {
  it('读「已配置」并写回同一个 provider-config 路由', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fakeFetch = async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (init?.method === 'GET') {
        return { ok: true, json: async () => ({ provider: { secrets: { apiKey: { configured: true } } } }) };
      }
      return { ok: true, json: async () => ({ provider: {} }) };
    };
    const api = createSettingsApi(fakeFetch as unknown as typeof globalThis.fetch);
    await expect(api.readConfigured()).resolves.toBe(true);
    await expect(api.writeSecret('test-key-not-real')).resolves.toBe(true);
    expect(calls[0]!.url).toBe('/dsh-invest/provider-config/infoway');
    expect(calls[1]!.init?.method).toBe('POST');
    expect(JSON.parse(calls[1]!.init?.body as string)).toEqual({ apiKey: 'test-key-not-real' });
  });

  it('未配置 / 网络错误都折成 false,不抛给表单', async () => {
    const notConfigured = createSettingsApi((async () => ({
      ok: true,
      json: async () => ({ provider: { secrets: { apiKey: { configured: false } } } }),
    })) as unknown as typeof globalThis.fetch);
    await expect(notConfigured.readConfigured()).resolves.toBe(false);

    const offline = createSettingsApi((async () => { throw new Error('offline'); }) as unknown as typeof globalThis.fetch);
    await expect(offline.readConfigured()).resolves.toBe(false);
    await expect(offline.writeSecret('x')).resolves.toBe(false);
  });
});

describe('settings labels', () => {
  afterEach(() => {
    delete (globalThis as { document?: unknown }).document;
  });

  it('跟随宿主页面语言:英文', () => {
    (globalThis as { document?: unknown }).document = { documentElement: { lang: 'en-US' } };
    expect(labels().title).toBe('Infoway settings');
    expect(labels().apiKeyConfigured).toBe('Configured');
    expect(labels().save).toBe('Save');
  });

  it('跟随宿主页面语言:中文', () => {
    (globalThis as { document?: unknown }).document = { documentElement: { lang: 'zh-CN' } };
    expect(labels().title).toBe('Infoway 设置');
    expect(labels().apiKeyConfigured).toBe('已配置');
    expect(labels().save).toBe('保存');
  });
});
