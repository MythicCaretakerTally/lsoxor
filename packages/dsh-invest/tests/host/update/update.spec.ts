/**
 * 插件更新检查:从 DSH 插件管理器的 bundle/版本列表里挑出该更新什么,以及 24h 缓存。
 *
 * 断言的重点是**语义结论**:找不到提供首页的 bundle、开发装、只有不兼容的新版、
 * registry 网络失败,各自是不同的一种结果 —— 界面据此决定画不画按钮。
 * @module tests/host/update
 */

import { describe, expect, it } from 'vitest';
import { createInvestUpdateService, pickInvestBundle } from '../../../src/host/update/index.ts';
import { pickUpdateTarget, type InvestUpdateVersion } from '../../../src/shared/update.ts';

/** 一个 bundle 的形状(只写测试关心的字段)。 */
function bundle(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: 'dsh-invest-workbench',
    installed: true,
    enabled: true,
    version: '0.2.0',
    update: 'registry',
    rows: [{ rowId: 'dsh-invest-home', moduleName: 'dsh-invest-home' }],
    ...overrides,
  };
}

/** 一条版本记录;默认属于正式通道(`latest` tag)。 */
function version(value: string, overrides: Partial<InvestUpdateVersion> = {}): InvestUpdateVersion {
  return { version: value, prerelease: false, bundle: true, tags: ['latest'], ...overrides };
}

/** 管理器替身:记录调用次数。 */
function manager(options: {
  readonly bundles?: readonly unknown[];
  readonly versions?: unknown;
  readonly versionsError?: Error;
} = {}): {
  listBundles(): Promise<unknown>;
  listVersions(name: string): Promise<unknown>;
  readonly calls: { bundles: number; versions: string[] };
} {
  const calls = { bundles: 0, versions: [] as string[] };
  return {
    calls,
    async listBundles() {
      calls.bundles += 1;
      return options.bundles ?? [bundle()];
    },
    async listVersions(name: string) {
      calls.versions.push(name);
      if (options.versionsError !== undefined) throw options.versionsError;
      return options.versions ?? { status: 'listed', installed: '0.2.0', versions: [version('0.2.1')] };
    },
  };
}

describe('pickInvestBundle', () => {
  it('按行里的模块名找,而不是按包名猜', () => {
    const other = bundle({ name: 'someone-else', rows: [{ moduleName: 'someone-else' }] });
    expect(pickInvestBundle([other, bundle()])?.name).toBe('dsh-invest-workbench');
  });

  it('workbench 优先于单独装的核心与首页', () => {
    const core = bundle({ name: 'dsh-invest', rows: [{ moduleName: 'dsh-invest' }, { moduleName: 'dsh-invest-home' }] });
    expect(pickInvestBundle([core, bundle()])?.name).toBe('dsh-invest-workbench');
    expect(pickInvestBundle([core])?.name).toBe('dsh-invest');
  });

  it('profile 没声明的副本不参与(只在磁盘上存在不能更新)', () => {
    expect(pickInvestBundle([bundle({ installed: false })])).toBeUndefined();
  });

  it('形状不认识的行被忽略,不抛错', () => {
    expect(pickInvestBundle([{ name: 42 }, null, 'x', bundle({ rows: 'nope' })])).toBeUndefined();
  });
});

describe('pickUpdateTarget', () => {
  it('取第一个稳定、未弃用、声明 bundle、兼容的版本', () => {
    expect(pickUpdateTarget([version('0.3.0'), version('0.2.9')], 'latest')).toEqual({ kind: 'target', version: '0.3.0' });
  });

  it('跳过预发布、弃用与没声明 bundle 的版本', () => {
    expect(pickUpdateTarget([
      version('0.4.0', { prerelease: true }),
      version('0.3.0', { deprecated: 'broken' }),
      version('0.2.5', { bundle: false }),
      version('0.2.4'),
    ], 'latest')).toEqual({ kind: 'target', version: '0.2.4' });
  });

  it('更高的版本被 DSH 拒绝时,选更低的兼容版本而不是报错', () => {
    expect(pickUpdateTarget([
      version('0.3.0', { incompatible: { runtimeVersion: '0.2.0', requirements: { 'engines.dsh': '>=0.3.0' } } }),
      version('0.2.9'),
    ], 'latest')).toEqual({ kind: 'target', version: '0.2.9' });
  });

  it('只有不兼容的稳定版时回答 blocked(带要求)', () => {
    expect(pickUpdateTarget([
      version('0.3.0', { incompatible: { runtimeVersion: '0.2.0', requirements: { 'engines.dsh': '>=0.3.0' } } }),
      version('0.3.1', { prerelease: true }),
    ], 'latest')).toEqual({ kind: 'blocked', version: '0.3.0', required: '>=0.3.0', runtimeVersion: '0.2.0' });
  });

  it('没有可装的版本', () => {
    expect(pickUpdateTarget([], 'latest')).toEqual({ kind: 'none' });
    expect(pickUpdateTarget([version('0.3.0', { prerelease: true })], 'latest')).toEqual({ kind: 'none' });
  });

  it('通道归属只看 dist-tag:next 上的版本对 latest 通道不可见', () => {
    const candidate = version('0.3.0', { tags: ['next'] });
    const formal = version('0.2.1');
    expect(pickUpdateTarget([candidate, formal], 'latest')).toEqual({ kind: 'target', version: '0.2.1' });
    expect(pickUpdateTarget([candidate, formal], 'next')).toEqual({ kind: 'target', version: '0.3.0' });
  });

  it('latest tag 上的预发布版本号也不报价', () => {
    expect(pickUpdateTarget([version('0.3.0', { prerelease: true, tags: ['latest'] })], 'latest'))
      .toEqual({ kind: 'none' });
  });

  it('没有 tag 的版本不属于任何通道', () => {
    expect(pickUpdateTarget([version('0.3.0', { tags: [] })], 'latest')).toEqual({ kind: 'none' });
    expect(pickUpdateTarget([version('0.3.0', { tags: [] })], 'next')).toEqual({ kind: 'none' });
  });
});

describe('createInvestUpdateService', () => {
  it('没有插件管理器 → unavailable/host', async () => {
    const service = createInvestUpdateService({ manager: () => undefined, now: () => 1 });
    await expect(service.check()).resolves.toMatchObject({
      check: { state: 'unavailable', reason: 'host' },
      checkedAt: 1,
      cached: false,
    });
  });

  it('没有提供首页的 bundle → unavailable/missing', async () => {
    const service = createInvestUpdateService({
      manager: () => manager({ bundles: [bundle({ rows: [] })] }),
      now: () => 5,
    });
    await expect(service.check()).resolves.toMatchObject({ check: { state: 'unavailable', reason: 'missing' } });
  });

  it('开发装(link:/git 分支)不能在线更新 → unavailable/install', async () => {
    const service = createInvestUpdateService({
      manager: () => manager({ bundles: [bundle({ update: undefined })] }),
      now: () => 5,
    });
    await expect(service.check()).resolves.toMatchObject({ check: { state: 'unavailable', reason: 'install' } });
  });

  it('有新版 → available,带上 bundle 名、已装版本与目标版本', async () => {
    const service = createInvestUpdateService({
      manager: () => manager({ versions: { status: 'listed', installed: '0.2.0', versions: [version('0.2.1')] } }),
      now: () => 7,
    });
    const snapshot = await service.check();
    expect(snapshot).toMatchObject({
      check: {
        state: 'available',
        latest: '0.2.1',
        bundle: { name: 'dsh-invest-workbench', installed: '0.2.0' },
      },
      checkedAt: 7,
    });
  });

  it('列表为空 → up-to-date', async () => {
    const service = createInvestUpdateService({
      manager: () => manager({ versions: { status: 'listed', installed: '0.2.0', versions: [] } }),
    });
    await expect(service.check()).resolves.toMatchObject({ check: { state: 'up-to-date' } });
  });

  it('只有不兼容版本 → blocked', async () => {
    const service = createInvestUpdateService({
      manager: () => manager({
        versions: {
          status: 'listed', installed: '0.2.0',
          versions: [version('0.3.0', { incompatible: { runtimeVersion: '0.2.2', requirements: { 'engines.dsh': '>=0.3.0' } } })],
        },
      }),
    });
    await expect(service.check()).resolves.toMatchObject({
      check: { state: 'blocked', latest: '0.3.0', required: '>=0.3.0', runtimeVersion: '0.2.2' },
    });
  });

  it('registry 网络失败 → error/network(带可读说明)', async () => {
    const service = createInvestUpdateService({
      manager: () => manager({ versions: { status: 'refused', problem: 'network', reason: 'ECONNRESET' } }),
    });
    await expect(service.check()).resolves.toMatchObject({
      check: { state: 'error', code: 'network', message: 'ECONNRESET' },
    });
  });

  it('pnpm 不可用 → error/pnpm-missing', async () => {
    const service = createInvestUpdateService({
      manager: () => manager({ versionsError: new Error('spawn pnpm ENOENT') }),
    });
    await expect(service.check()).resolves.toMatchObject({ check: { state: 'error', code: 'pnpm-missing' } });
  });

  it('24h 内第二次检查走缓存,但仍读一次 listBundles', async () => {
    const fake = manager();
    let clock = 1_000;
    const service = createInvestUpdateService({
      manager: () => fake,
      now: () => clock,
      ttlMs: 24 * 60 * 60 * 1000,
    });
    await service.check();
    clock += 1_000;
    const second = await service.check();
    expect(second.cached).toBe(true);
    expect(second.checkedAt).toBe(1_000);
    expect(fake.calls.versions).toHaveLength(1);
    expect(fake.calls.bundles).toBe(2);
  });

  it('force 绕过缓存;缓存键带已装版本,装完即失效', async () => {
    let installed = '0.2.0';
    let clock = 1_000;
    const calls: string[] = [];
    const service = createInvestUpdateService({
      manager: () => ({
        async listBundles() {
          return [bundle({ version: installed })];
        },
        async listVersions(name: string) {
          calls.push(name);
          return installed === '0.2.0'
            ? { status: 'listed', installed, versions: [version('0.2.1')] }
            : { status: 'listed', installed, versions: [] };
        },
      }),
      now: () => clock,
    });
    await service.check();
    clock += 10;
    await expect(service.check({ force: true })).resolves.toMatchObject({ cached: false });
    expect(calls).toHaveLength(2);
    // 别处装好了 0.2.1:下一次检查必须重新问,不能继续说「有新版本」。
    installed = '0.2.1';
    await expect(service.check()).resolves.toMatchObject({
      cached: false,
      check: { state: 'up-to-date', bundle: { installed: '0.2.1' } },
    });
    expect(calls).toHaveLength(3);
  });

  it('失败也缓存一天:第二次不再打 registry', async () => {
    const fake = manager({ versions: { status: 'refused', problem: 'network', reason: 'offline' } });
    let clock = 1_000;
    const service = createInvestUpdateService({ manager: () => fake, now: () => clock });
    await service.check();
    clock += 1_000;
    await expect(service.check()).resolves.toMatchObject({ check: { state: 'error' }, cached: true });
    expect(fake.calls.versions).toHaveLength(1);
  });

  it('并发检查单飞', async () => {
    const fake = manager();
    const service = createInvestUpdateService({ manager: () => fake, now: () => 1 });
    await Promise.all([service.check(), service.check(), service.check({ force: true })]);
    expect(fake.calls.versions).toHaveLength(1);
  });

  it('latest 通道看不到只存在于 next 的版本', async () => {
    const service = createInvestUpdateService({
      manager: () => manager({
        versions: {
          status: 'listed',
          installed: '0.2.0',
          versions: [
            { version: '0.3.0', prerelease: false, bundle: true, tags: ['next'] },
            { version: '0.2.1', prerelease: false, bundle: true, tags: ['latest'] },
          ],
        },
      }),
      channel: () => 'latest',
    });
    await expect(service.check()).resolves.toMatchObject({
      channel: 'latest',
      check: { state: 'available', latest: '0.2.1' },
    });
  });

  it('候选通道拿到 next 上的版本,结论带上通道', async () => {
    const service = createInvestUpdateService({
      manager: () => manager({
        versions: {
          status: 'listed',
          installed: '0.2.0',
          versions: [{ version: '0.3.0', prerelease: false, bundle: true, tags: ['next'] }],
        },
      }),
      channel: () => 'next',
    });
    await expect(service.check()).resolves.toMatchObject({
      channel: 'next',
      check: { state: 'available', latest: '0.3.0' },
    });
  });

  it('缓存按通道隔离:换通道必然重回 registry', async () => {
    let channel: 'latest' | 'next' = 'latest';
    let clock = 1_000;
    const calls: string[] = [];
    const versions = {
      status: 'listed',
      installed: '0.2.0',
      versions: [
        { version: '0.3.0', prerelease: false, bundle: true, tags: ['next'] },
        { version: '0.2.1', prerelease: false, bundle: true, tags: ['latest'] },
      ],
    };
    const service = createInvestUpdateService({
      manager: () => ({
        async listBundles() { calls.push('bundles'); return [bundle()]; },
        async listVersions(name: string) { calls.push(name); return versions; },
      }),
      channel: () => channel,
      now: () => clock,
    });
    await expect(service.check()).resolves.toMatchObject({ channel: 'latest', check: { latest: '0.2.1' } });
    clock += 10;
    // 同通道再查:缓存命中,不再问 registry。
    await expect(service.check()).resolves.toMatchObject({ cached: true, channel: 'latest' });
    channel = 'next';
    await expect(service.check()).resolves.toMatchObject({ cached: false, channel: 'next', check: { latest: '0.3.0' } });
    expect(calls.filter((call) => call === 'dsh-invest-workbench')).toHaveLength(2);
  });

  it('bundle 列表抛错 → 可读 error,不 reject', async () => {
    const service = createInvestUpdateService({
      manager: () => ({
        async listBundles(): Promise<unknown> {
          throw new Error('broken profile');
        },
        async listVersions(): Promise<unknown> {
          return { status: 'listed', installed: '0.2.0', versions: [] };
        },
      }),
    });
    const snapshot = await service.check();
    expect(snapshot.check.state).toBe('error');
    expect(snapshot.check.state === 'error' ? snapshot.check.message : '').toContain('broken profile');
  });
});
