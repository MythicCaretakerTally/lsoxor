/** 设置面动作：读得到、写得上、改一项不把别的打回出厂值。 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBroker } from '../../../src/host/actions/broker.ts';
import { createActionRegistry, type ActionRegistry } from '../../../src/host/actions/registry.ts';
import { registerSettingsActions } from '../../../src/host/actions/settings.ts';
import { createInvestRuntime, type InvestRuntime } from '../../../src/host/settings/runtime.ts';
import { createProviderConfigRegistry, type ProviderConfigRegistry } from '../../../src/host/invest/provider-config.ts';
import { createCredentialSeam } from '../../../src/host/trading/credentials.ts';
import { createWorkspaceCredentials } from '../../../src/host/trading/workspace-credentials.ts';
import type { ProviderConfigBackend } from '../../../src/shared/provider-config.ts';

let root = '';
let runtime: InvestRuntime;
let registry: ActionRegistry;
let broker: ReturnType<typeof createBroker>;
let dispose: () => void;
let providerConfigs: ProviderConfigRegistry;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-settings-actions-'));
  runtime = createInvestRuntime({
    resolveRoot: async () => root,
    // 更新检查由装配侧接上插件管理器;这里给一份固定结论,动作只需原样转交。
    updateCheck: async () => ({
      check: { state: 'available', bundle: { name: 'dsh-invest-workbench', installed: '0.2.0' }, latest: '0.2.1' },
      channel: 'latest',
      checkedAt: 5,
      cached: false,
    }),
    fetchImpl: (async () => { throw new Error('offline'); }) as unknown as typeof fetch,
  });
  registry = createActionRegistry();
  providerConfigs = createProviderConfigRegistry();
  dispose = registerSettingsActions(registry, runtime, {
    providerConfigs,
    workspaceRoot: async (hints) => (typeof hints.cwd === 'string' ? hints.cwd : root),
    // 两条插件源：一条带资产类别/市场类型，一条不带（缺字段时不该被伪造）。
    pluginSources: () => [{
      id: 'plugin-bare', label: { zh: 'Plugin Bare', en: 'Plugin Bare' }, description: { zh: 'b', en: 'b' }, builtin: false,
      dynamicScreen: false, order: 100,
    }, {
      id: 'plugin-x', label: { zh: 'Plugin X', en: 'Plugin X' }, description: { zh: 'x', en: 'x' }, builtin: false,
      dynamicScreen: false, assetClass: 'equity', marketType: 'spot', order: 99,
    }],
  });
  broker = createBroker({ hostActions: registry, clientActions: () => [], indicatorEngines: () => [] });
});

afterEach(async () => {
  dispose();
  /*
   * 有些动作在返回后还在落盘（journal append），rm 会撞上 ENOTEMPTY。
   * 这不是被测行为，重试几次就够；`force` 已在，缺的是「目录刚好又被写了一条」。
   */
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

/** 一个最小 provider 配置后端。 */
function demoBackend(): ProviderConfigBackend & { readonly state: Record<string, unknown> } {
  const state: Record<string, unknown> = { apiKey: 'super-secret-value', region: 'us' };
  return {
    id: 'demo',
    label: { zh: '示例', en: 'Demo' },
    fields: [
      { key: 'apiKey', label: { zh: 'API Key', en: 'API Key' }, kind: 'secret' },
      { key: 'region', label: { zh: '区域', en: 'Region' }, kind: 'text' },
    ],
    state,
    async read() { return { ...state }; },
    async write(values) { Object.assign(state, values); return { ...state }; },
  };
}

describe('settings actions', () => {
  it('provider.list 不回显 secret；provider.configure 只写声明字段', async () => {
    const backend = demoBackend();
    providerConfigs.register(backend);
    const listed = await broker.dispatch('provider.list', {}, { cwd: root });
    expect(listed).toMatchObject({ ok: true });
    expect(JSON.stringify(listed)).not.toContain('super-secret-value');
    expect(JSON.stringify(listed)).toContain('provider');
    const configured = await broker.dispatch('provider.configure', {
      id: 'demo', values: { apiKey: 'agent-key-value', region: 'eu', unknown: 'dropped' },
    }, { cwd: root });
    expect(configured).toMatchObject({ ok: true, result: { values: { region: 'eu' } } });
    expect(backend.state['region']).toBe('eu');
    expect(backend.state['unknown']).toBeUndefined();
  });


  it('provider.list 按调用方 cwd 读工作区 .env（不是进程 cwd）', async () => {
    const seam = createCredentialSeam(
      () => undefined,
      () => ({}),
      createWorkspaceCredentials(() => '/nonexistent-workspace'),
    );
    const backend: ProviderConfigBackend = {
      id: 'workspace-demo',
      label: { zh: '工作区示例', en: 'Workspace demo' },
      fields: [{ key: 'token', label: { zh: 'Token', en: 'Token' }, kind: 'secret', env: 'WS_DEMO_TOKEN' }],
      async read(workspaceRoot) {
        return { token: (await seam.resolve('WS_DEMO_TOKEN', workspaceRoot))?.value ?? '' };
      },
      async write(_values, workspaceRoot) {
        return backend.read(workspaceRoot);
      },
    };
    providerConfigs.register(backend);
    await writeFile(join(root, '.env'), 'WS_DEMO_TOKEN=from-workspace-env\n', 'utf8');

    const listed = await broker.dispatch('provider.list', {}, { cwd: root });
    expect(listed).toMatchObject({
      ok: true,
      result: { providers: [expect.objectContaining({ id: 'workspace-demo', configured: true })] },
    });
    expect(JSON.stringify(listed)).not.toContain('from-workspace-env');
  });

  it('provider.list 默认只给摘要;id 或 detail:"full" 才回字段', async () => {
    providerConfigs.register(demoBackend());
    const compact = await broker.dispatch('provider.list', {}, { cwd: root });
    if (!compact.ok) throw new Error(compact.message);
    const compactRows = (compact.result as { providers: Array<Record<string, unknown>> }).providers;
    expect(compactRows[0]).toMatchObject({ id: 'demo', configured: expect.any(Boolean) });
    expect(compactRows[0]?.['fields']).toBeUndefined();
    expect(compactRows[0]?.['secrets']).toBeUndefined();

    const one = await broker.dispatch('provider.list', { id: 'demo' }, { cwd: root });
    if (!one.ok) throw new Error(one.message);
    expect((one.result as { providers: Array<Record<string, unknown>> }).providers[0])
      .toMatchObject({ id: 'demo', fields: expect.any(Array), secrets: expect.any(Object) });

    const full = await broker.dispatch('provider.list', { detail: 'full' }, { cwd: root });
    if (!full.ok) throw new Error(full.message);
    expect((full.result as { providers: Array<Record<string, unknown>> }).providers[0])
      .toHaveProperty('fields');
  });

  it('读当前设置', async () => {
    const result = await broker.dispatch('settings.get', {}, { cwd: root });
    expect(result).toMatchObject({ ok: true, result: { schemaVersion: expect.any(Number) } });
  });

  it('写设置只改提到的那几项', async () => {
    const before = await runtime.read();
    await expect(broker.dispatch('settings.set', {
      settings: { proxy: { enabled: true, url: 'http://127.0.0.1:7890' } },
    }, { cwd: root })).resolves.toMatchObject({ ok: true, result: { proxy: { enabled: true } } });
    const after = await runtime.read();
    // 没提到的那部分必须原样留着（否则 agent 改一项会把代理清掉）。
    expect(after.builtins).toEqual(before.builtins);
  });

  it('单点启用一个源（不碰开关以外的任何东西）', async () => {
    await runtime.write({
      ...await runtime.read(),
      custom: [{ id: 'mine', label: 'Mine', urlTemplate: 'https://mine.example/{ticker}', enabled: true, proxy: { mode: 'inherit' } }],
    });
    await expect(broker.dispatch('source.configure', { id: 'mine', enabled: true }, { cwd: root })).resolves.toMatchObject({
      ok: true,
      result: { source: { id: 'mine', enabled: true } },
    });
    await expect(broker.dispatch('source.configure', { id: 'mine', enabled: false }, { cwd: root })).resolves.toMatchObject({
      ok: true, result: { source: { enabled: false } },
    });
    await expect(broker.dispatch('source.configure', { id: 'nope', enabled: true }, { cwd: root })).resolves.toMatchObject({
      ok: false, code: 'script-error',
    });
    // 内置预设已随微内核清空:旧 id 现在就是「未知源」。
    await expect(broker.dispatch('source.configure', { id: 'coinbase', enabled: true }, { cwd: root })).resolves.toMatchObject({
      ok: false, code: 'script-error',
    });
  });

  it('自定义源用 urlTemplate 改地址', async () => {
    await runtime.write({
      ...await runtime.read(),
      custom: [{ id: 'mine', label: 'Mine', urlTemplate: 'https://old.example/{ticker}', enabled: true, proxy: { mode: 'inherit' } }],
    });
    await expect(broker.dispatch('source.configure', { id: 'mine', urlTemplate: 'https://new.example/{ticker}' }, { cwd: root })).resolves.toMatchObject({
      ok: true, result: { source: { id: 'mine', urlTemplate: 'https://new.example/{ticker}' } },
    });
    // 只给 id 的调用是空 patch：两份表都不动。
    const before = await runtime.read();
    await expect(broker.dispatch('source.configure', { id: 'mine' }, { cwd: root })).resolves.toMatchObject({ ok: true });
    expect((await runtime.read()).custom).toEqual(before.custom);
  });

  it('更新检查读的是提供首页的那个 bundle（不再是 GitHub tag）', async () => {
    const result = await broker.dispatch('update.check', {}, { cwd: root });
    expect(result).toMatchObject({ ok: true });
    expect((result as { result: { check: { state: string; latest?: string } } }).result).toMatchObject({
      check: { state: 'available', latest: '0.2.1' },
    });
  });

  it('没有任何会话线索时也能读（落到运行时自己的解析）', async () => {
    // 工具可以被非会话调用方触发（旧客户端、诊断）：不该因为缺 cwd 就失败。
    await expect(broker.dispatch('settings.get', {}, {})).resolves.toMatchObject({ ok: true });
  });

  it('带上会话线索时也传给设置运行时（按会话解析工作区）', async () => {
    // 这条不是覆盖数字：`sessionId` 是宿主解析工作区的第二条线索，
    // 只测 cwd 会让「同一个 cwd、不同会话」那条路永远没人走过。
    await expect(broker.dispatch('settings.get', {}, { cwd: root, sessionId: 's1' })).resolves.toMatchObject({ ok: true });
  });

  it('没有插件数据源时列表就是空的（核心没有内置源）', async () => {
    const local = createActionRegistry();
    const off = registerSettingsActions(local, runtime);
    const localBroker = createBroker({ hostActions: local, clientActions: () => [], indicatorEngines: () => [] });
    try {
      const listed = await localBroker.dispatch('source.list', {}, {});
      if (!listed.ok) throw new Error(listed.message);
      expect(listed.result).toMatchObject({ total: 0, sources: [] });
    } finally {
      off();
    }
  });

  it('列数据源：只列插件源，且缺字段不伪造', async () => {
    const result = await broker.dispatch('source.list', {}, {});
    if (!result.ok) throw new Error(result.message);
    const list = (result.result as { sources: Array<{ id: string; builtin: boolean }> }).sources;
    expect(list.map((item) => item.id)).toEqual(['plugin-bare', 'plugin-x']);
    expect(list.every((item) => item.builtin === false)).toBe(true);
    expect(list.find((item) => item.id === 'plugin-x')).toMatchObject({ builtin: false, assetClass: 'equity' });
    // 缺 assetClass / marketType 的源不补假值。
    const bare = list.find((item) => item.id === 'plugin-bare') as unknown as Record<string, unknown>;
    expect(bare).toBeDefined();
    expect('assetClass' in bare).toBe(false);
    expect('marketType' in bare).toBe(false);
  });

  it('列数据源：分页给 total / nextOffset / counts,默认只回一页', async () => {
    const page = await broker.dispatch('source.list', { limit: 1 }, {});
    if (!page.ok) throw new Error(page.message);
    const result = page.result as {
      total: number; sources: unknown[]; nextOffset?: number;
      counts: { builtin: number; plugin: number; byAssetClass: Record<string, number> };
    };
    expect(result.total).toBe(2);
    expect(result.sources).toHaveLength(1);
    expect(result.nextOffset).toBe(1);
    expect(result.counts).toMatchObject({ builtin: 0, plugin: 2, byAssetClass: { equity: 1 } });

    const second = await broker.dispatch('source.list', { limit: 1, offset: 1 }, {});
    if (!second.ok) throw new Error(second.message);
    expect((second.result as { sources: Array<{ id: string }>; nextOffset?: number }).sources.map((one) => one.id))
      .toEqual(['plugin-x']);
    expect((second.result as { nextOffset?: number }).nextOffset).toBeUndefined();
  });

  /*
   * 过滤参数存在的理由就是「长尾把结果撑到被渲染层截断」:按 id 排在中后段的源
   * 只有窄查询才能稳定读到。所以这里断言的是**命中与排除**,不是数量。
   */
  it('列数据源：query 按 id / 双语 label 子串命中', async () => {
    const byId = await broker.dispatch('source.list', { query: 'PLUGIN-x' }, {});
    if (!byId.ok) throw new Error(byId.message);
    expect((byId.result as { sources: Array<{ id: string }> }).sources.map((item) => item.id)).toEqual(['plugin-x']);

    const byEnLabel = await broker.dispatch('source.list', { query: 'bare' }, {});
    if (!byEnLabel.ok) throw new Error(byEnLabel.message);
    expect((byEnLabel.result as { sources: Array<{ id: string }> }).sources.map((item) => item.id)).toEqual(['plugin-bare']);
  });

  it('列数据源：assetClass / marketType / builtin 各自过滤，且未声明类别的源不被算进去', async () => {
    const equity = await broker.dispatch('source.list', { assetClass: 'equity' }, {});
    if (!equity.ok) throw new Error(equity.message);
    expect((equity.result as { sources: Array<{ id: string }> }).sources.map((item) => item.id)).toEqual(['plugin-x']);

    const spot = await broker.dispatch('source.list', { marketType: 'spot' }, {});
    if (!spot.ok) throw new Error(spot.message);
    expect((spot.result as { sources: Array<{ id: string }> }).sources.map((item) => item.id)).toEqual(['plugin-x']);

    // 核心没有内置源,所以「只要内置」是空结果 —— 而不是把插件源当成内置。
    const builtin = await broker.dispatch('source.list', { builtin: true }, {});
    if (!builtin.ok) throw new Error(builtin.message);
    expect(builtin.result).toMatchObject({ total: 0, sources: [] });

    // 多个条件是与关系:assetClass 命中、marketType 不命中就没有结果。
    const both = await broker.dispatch('source.list', { assetClass: 'equity', marketType: 'perp' }, {});
    if (!both.ok) throw new Error(both.message);
    expect(both.result).toMatchObject({ total: 0, sources: [] });
  });
});
