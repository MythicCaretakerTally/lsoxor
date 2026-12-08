/**
 * provider 配置：注册表校验、安全投影、HTTP 读写。
 *
 * 核心不解释字段；这里钉住的是「secret 永不回显」与「写只接受声明过的字段」。
 *
 * @module tests/host/invest/provider-config
 */

import { describe, expect, it } from 'vitest';
import { createProviderConfigRegistry } from '../../../src/host/invest/provider-config.ts';
import {
  handleProviderConfigRoute,
  projectProviderConfig,
  writeProviderConfig,
} from '../../../src/host/invest/provider-config-routes.ts';
import type { ProviderConfigBackend } from '../../../src/shared/provider-config.ts';

/** 一个最小 provider 后端；值活在闭包里。 */
function demoBackend(): ProviderConfigBackend & { readonly state: Record<string, unknown> } {
  const state: Record<string, unknown> = {
    apiKey: 'sekret-value',
    apiSecret: 'super-secret-value',
    region: 'us',
    enabled: true,
  };
  return {
    id: 'demo',
    label: { zh: '示例', en: 'Demo' },
    description: { zh: '演示配置', en: 'Demo config' },
    plugin: 'dsh-invest-test',
    fields: [
      { key: 'apiKey', label: { zh: 'API Key', en: 'API Key' }, kind: 'secret', env: 'DEMO_API_KEY' },
      { key: 'apiSecret', label: { zh: 'API Secret', en: 'API Secret' }, kind: 'secret' },
      {
        key: 'region',
        label: { zh: '区域', en: 'Region' },
        kind: 'select',
        options: [{ value: 'us', label: { zh: '美国', en: 'US' } }, { value: 'eu', label: { zh: '欧洲', en: 'EU' } }],
      },
      { key: 'enabled', label: { zh: '启用', en: 'Enabled' }, kind: 'boolean', default: true },
    ],
    state,
    async read() { return { ...state }; },
    async write(values) {
      Object.assign(state, values);
      return { ...state };
    },
  };
}

/** 请求/响应替身。 */
function harness(
  registry: ReturnType<typeof createProviderConfigRegistry>,
  onChanged?: (id: string) => void,
) {
  async function call(
    path: string,
    method: string,
    body?: unknown,
    rawBody?: string,
    workspaceRoot?: string,
  ): Promise<{ status: number; body: any }> {
    let status = 0;
    let text = '';
    const listeners = new Map<string, (chunk?: unknown) => void>();
    const req = {
      method,
      on(event: string, listener: (chunk?: unknown) => void) { listeners.set(event, listener); },
      destroy() {},
    };
    const res = {
      statusCode: 0,
      setHeader() {},
      end(bodyText?: string) { status = res.statusCode; text = bodyText ?? ''; },
    };
    const handled = handleProviderConfigRoute(req as never, res as never, path, method, registry, onChanged, workspaceRoot);
    const payload = rawBody ?? (body === undefined
      ? ((method === 'POST' || method === 'PUT') ? '{}' : undefined)
      : JSON.stringify(body));
    if (payload !== undefined) {
      const encoded = new TextEncoder().encode(payload);
      listeners.get('data')?.(encoded);
      listeners.get('end')?.();
    }
    await handled;
    return { status, body: text === '' ? undefined : JSON.parse(text) };
  }
  return { call };
}

describe('provider config registry', () => {
  it('同 id 重复注册抛错；disposer 只删自己；revision 变化', () => {
    const registry = createProviderConfigRegistry();
    const first = demoBackend();
    const dispose = registry.register(first);
    expect(registry.revision()).toBe(1);
    expect(() => registry.register(demoBackend())).toThrow(/already registered/);
    dispose();
    expect(registry.revision()).toBe(2);
    expect(registry.get('demo')).toBeUndefined();
    // 幂等：第二次调用不改变 revision。
    dispose();
    expect(registry.revision()).toBe(2);
  });

  it('非法 id / 字段 / select 在注册时明确拒绝', () => {
    const registry = createProviderConfigRegistry();
    const base = demoBackend();
    expect(() => registry.register({ ...base, id: 'Bad Id' })).toThrow(/id is invalid/);
    expect(() => registry.register({ ...base, fields: [{ key: 'x', label: { zh: '', en: '' }, kind: 'text' }] })).toThrow(/empty label/);
    expect(() => registry.register({ ...base, fields: [{ key: 'x', label: { zh: 'X', en: 'X' }, kind: 'select' }] })).toThrow(/without options/);
  });
});

describe('provider config projection', () => {
  it('secret 只留 configured/masked，其余字段按声明归一并补默认值', async () => {
    const view = await projectProviderConfig(demoBackend());
    expect(view.values).toEqual({ region: 'us', enabled: true });
    expect(view.values['apiKey']).toBeUndefined();
    expect(view.values['apiSecret']).toBeUndefined();
    expect(view.secrets['apiKey']).toMatchObject({ configured: true });
    expect(view.secrets['apiKey']?.masked).toBe('••••alue');
    expect(view.configured).toBe(true);
    expect(view.fields.map((field) => field.key)).toEqual(['apiKey', 'apiSecret', 'region', 'enabled']);
  });
});

describe('provider config projection', () => {
  it('没有 secret 值就是未配置，列表据此把未配置的挡在卡片外', async () => {
    const backend = demoBackend();
    backend.state['apiKey'] = '';
    backend.state['apiSecret'] = '';
    const view = await projectProviderConfig(backend);
    expect(view.configured).toBe(false);
    expect(view.secrets['apiKey']).toEqual({ configured: false });
  });
});

describe('provider config HTTP', () => {
  it('GET 列表与单条都不返回 secret 值', async () => {
    const registry = createProviderConfigRegistry();
    registry.register(demoBackend());
    const { call } = harness(registry);
    const list = await call('/provider-config', 'GET');
    expect(list.status).toBe(200);
    expect(list.body.providers).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain('super-secret-value');
    expect(JSON.stringify(list.body)).not.toContain('sekret-value');
    const one = await call('/provider-config/demo', 'GET');
    expect(one.body.provider.id).toBe('demo');
  });

  it('POST 只写声明过的字段，并返回新投影', async () => {
    const registry = createProviderConfigRegistry();
    const backend = demoBackend();
    registry.register(backend);
    const { call } = harness(registry);
    const result = await call('/provider-config/demo', 'POST', {
      apiKey: 'rotated-key-value',
      region: 'eu',
      unknown: 'dropped',
    });
    expect(result.status).toBe(200);
    expect(backend.state['region']).toBe('eu');
    expect(backend.state['unknown']).toBeUndefined();
    expect(result.body.provider.values.region).toBe('eu');
    expect(result.body.provider.secrets.apiKey.masked).toBe('••••alue');
    expect(JSON.stringify(result.body)).not.toContain('rotated-key-value');
  });

  it('写成功后通知 onChanged；读/失败不通知', async () => {
    const registry = createProviderConfigRegistry();
    registry.register(demoBackend());
    const changed: string[] = [];
    const { call } = harness(registry, (id) => { changed.push(id); });
    await call('/provider-config/demo', 'GET');
    expect(changed).toEqual([]);
    await call('/provider-config/demo', 'POST', { region: 'eu' });
    expect(changed).toEqual(['demo']);
    await call('/provider-config/demo', 'POST', undefined, '{');
    expect(changed).toEqual(['demo']);
  });

  it('未知 id / 方法 / 坏 body 都有可读响应', async () => {
    const registry = createProviderConfigRegistry();
    registry.register(demoBackend());
    const { call } = harness(registry);
    expect(await call('/provider-config/nope', 'GET')).toMatchObject({ status: 404, body: { code: 'provider-config-not-found' } });
    expect(await call('/provider-config/demo', 'DELETE')).toMatchObject({ status: 405 });
    // 空对象 = 不改任何字段；坏 JSON 明确 400。
    const empty = await call('/provider-config/demo', 'POST');
    expect(empty.status).toBe(200);
    const bad = await call('/provider-config/demo', 'POST', undefined, '{');
    expect(bad).toMatchObject({ status: 400, body: { code: 'bad-args' } });
  });

  it('把调用方工作区传给后端：project / write / HTTP 三条路都传', async () => {
    const roots: Array<string | undefined> = [];
    const backend: ProviderConfigBackend = {
      id: 'ws-demo',
      label: { zh: '工作区示例', en: 'Workspace demo' },
      fields: [{ key: 'token', label: { zh: 'Token', en: 'Token' }, kind: 'secret', env: 'WS_DEMO_TOKEN' }],
      async read(workspaceRoot) {
        roots.push(workspaceRoot);
        return { token: '' };
      },
      async write(_values, workspaceRoot) {
        roots.push(workspaceRoot);
        return { token: '' };
      },
    };
    const registry = createProviderConfigRegistry();
    registry.register(backend);
    await projectProviderConfig(backend, '/ws');
    await writeProviderConfig(registry, 'ws-demo', { token: 'x' }, '/ws');
    const { call } = harness(registry);
    await call('/provider-config/ws-demo', 'GET', undefined, undefined, '/ws');
    // write 之后会再投影一次（read），所以一次 write 记两条。
    expect(roots).toEqual(['/ws', '/ws', '/ws', '/ws']);
  });

  it('writeProviderConfig 与 HTTP 共用同一套字段过滤', async () => {
    const registry = createProviderConfigRegistry();
    const backend = demoBackend();
    registry.register(backend);
    const view = await writeProviderConfig(registry, 'demo', { apiKey: 'agent-key-value', unknown: 'x' });
    expect(view.secrets.apiKey?.masked).toBe('••••alue');
    expect(backend.state['unknown']).toBeUndefined();
    await expect(writeProviderConfig(registry, 'nope', {})).rejects.toThrow(/provider-config-not-found/);
  });
});
