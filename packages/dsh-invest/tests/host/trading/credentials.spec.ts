// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 凭据接缝与 provider 自有存储。
 *
 * 这里刻意**不**碰 `<root>/credentials.json`：核心不再有那套文件；密钥落在
 * provider 选定的介质里（默认实现走官方凭据域），启动环境只是默认值。
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTradingRuntime, type TradingRuntime } from '../../../src/host/trading/runtime.ts';
import { createTestRuntime } from './test-runtime.ts';
import {
  createCredentialSeam,
  createSeamCredentialStore,
  type CredentialServiceLike,
  type ProviderCredentials,
} from '../../../src/host/trading/credentials.ts';
import { createWorkspaceCredentials } from '../../../src/host/trading/workspace-credentials.ts';
import { DEFAULT_RISK_LIMITS, orderPrice, parseAccount, parseStrategy } from '../../../src/shared/trading/index.ts';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-credentials-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** 一个内存版官方凭据域：记录 + 引用，足以验证接缝的两套键空间。 */
function fakeCredentials(environment: Record<string, string> = {}): {
  readonly service: CredentialServiceLike;
  readonly records: Map<string, unknown>;
  readonly refs: Map<string, string>;
} {
  const records = new Map<string, unknown>();
  const refs = new Map<string, string>();
  const service: CredentialServiceLike = {
    async resolve(ref) {
      const value = refs.get(String(ref));
      return value === undefined ? undefined : { value, source: 'file' };
    },
    async describe(ref) {
      const value = refs.get(String(ref));
      return value === undefined
        ? { configured: false, writable: true }
        : { configured: true, source: 'file', writable: true, masked: `••••${value.slice(-4)}` };
    },
    async set(ref, value) { refs.set(String(ref), value); },
    async unset(ref) { refs.delete(String(ref)); },
    async readRecord(key) { return records.get(String(key)); },
    async modifyRecord(key, mutate) { records.set(String(key), mutate(records.get(String(key)))); },
    async deleteRecord(key) { records.delete(String(key)); },
  };
  // 环境只用于提供者默认值，不写进 refs（模拟 `.env`/启动环境）。
  void environment;
  return { service, records, refs };
}

describe('provider credential store', () => {
  const fields = [
    { key: 'apiKey', label: 'API Key', required: true, env: 'TEST_API_KEY' },
    { key: 'apiSecret', label: 'API Secret', secret: true, required: true, env: 'TEST_API_SECRET' },
  ] as const;

  function storeOf(service: CredentialServiceLike, environment: Record<string, string> = {}): ProviderCredentials {
    const seam = createCredentialSeam(() => service, () => environment);
    return createSeamCredentialStore({
      scope: 'dsh-invest-test',
      fields,
      seam: () => seam,
      idOf: (target) => target.connectionId ?? target.id,
    });
  }

  it('启动环境作默认值；记录里没有值时读得到', async () => {
    const { service } = fakeCredentials();
    const store = storeOf(service, { TEST_API_KEY: 'env-key', TEST_API_SECRET: 'env-secret' });
    await expect(store.read({ id: 'acct', mode: 'live' })).resolves.toEqual({
      apiKey: 'env-key', apiSecret: 'env-secret',
    });
  });

  it('启动环境优先于全局凭据域；记录优先于两者', async () => {
    const { service, refs, records } = fakeCredentials();
    refs.set('TEST_API_KEY', 'stored-key');
    const store = storeOf(service, { TEST_API_KEY: 'env-key', TEST_API_SECRET: 'env-secret' });
    await expect(store.read({ id: 'acct', mode: 'live' })).resolves.toEqual({
      apiKey: 'env-key', apiSecret: 'env-secret',
    });
    await store.write({ id: 'acct', mode: 'live' }, { apiKey: 'own-key' });
    await expect(store.read({ id: 'acct', mode: 'live' })).resolves.toEqual({
      apiKey: 'own-key', apiSecret: 'env-secret',
    });
    expect([...records.keys()]).toEqual(['dsh-invest-test/acct']);
  });

  it('空字符串表示保留原值；删除后回退到引用/环境', async () => {
    const { service } = fakeCredentials();
    const store = storeOf(service, { TEST_API_KEY: 'env-key', TEST_API_SECRET: 'env-secret' });
    await store.write({ id: 'acct', mode: 'live' }, { apiKey: 'own-key', apiSecret: '' });
    await expect(store.read({ id: 'acct', mode: 'live' })).resolves.toEqual({
      apiKey: 'own-key', apiSecret: 'env-secret',
    });
    await store.remove({ id: 'acct', mode: 'live' });
    await expect(store.read({ id: 'acct', mode: 'live' })).resolves.toEqual({
      apiKey: 'env-key', apiSecret: 'env-secret',
    });
  });

  it('describe 只给可用状态与掩码，不返回完整值', async () => {
    const { service } = fakeCredentials();
    const store = storeOf(service, { TEST_API_SECRET: 'env-secret' });
    await store.write({ id: 'acct', mode: 'live' }, { apiKey: 'own-key-value', apiSecret: 'own-secret-value' });
    const states = await store.describe!({ id: 'acct', mode: 'live' });
    const key = states.find((state) => state.key === 'apiKey');
    expect(key).toMatchObject({ configured: true, source: 'record' });
    // 非 secret 字段不生成掩码（它本来就会显示在表单里）。
    expect(key?.masked).toBeUndefined();
    const secret = states.find((state) => state.key === 'apiSecret');
    expect(secret).toMatchObject({ configured: true, source: 'record', masked: '••••alue' });
  });

  it('没有凭据域时写失败、读退到启动环境', async () => {
    const seam = createCredentialSeam(() => undefined, () => ({ TEST_API_KEY: 'env-key' }));
    const store = createSeamCredentialStore({ scope: 'dsh-invest-test', fields, seam: () => seam });
    await expect(store.read({ id: 'acct', mode: 'live' })).resolves.toEqual({ apiKey: 'env-key' });
    await expect(store.write({ id: 'acct', mode: 'live' }, { apiKey: 'x' }))
      .rejects.toThrow(/credentials-unavailable/);
  });
});

describe('CredentialSeam 工作区优先级', () => {
  it('工作区 .env > 启动环境 > 全局凭据域', async () => {
    const official = fakeCredentials();
    official.refs.set('DEMO_TOKEN', 'from-global');
    const workspace = createWorkspaceCredentials(() => root);
    const seam = createCredentialSeam(
      () => official.service,
      () => ({ DEMO_TOKEN: 'from-env' }),
      workspace,
    );

    expect(await seam.resolve('DEMO_TOKEN')).toEqual({ value: 'from-env', source: 'env' });
    await writeFile(join(root, '.env'), 'DEMO_TOKEN=from-workspace-env\n', 'utf8');
    expect(await seam.resolve('DEMO_TOKEN')).toEqual({ value: 'from-workspace-env', source: 'workspace-env' });

    const described = await seam.describe('DEMO_TOKEN');
    expect(described).toMatchObject({ configured: true, source: 'workspace-env', masked: '••••-env' });
  });

  it('显式工作区根覆盖默认根（桌面端 cwd 不是用户工作区）', async () => {
    const other = await mkdtemp(join(tmpdir(), 'dsh-invest-explicit-root-'));
    try {
      await writeFile(join(other, '.env'), 'DEMO_TOKEN=from-caller-workspace\n', 'utf8');
      const seam = createCredentialSeam(
        () => undefined,
        () => ({}),
        createWorkspaceCredentials(() => root),
      );
      // 默认根（root）里没有 .env；只有调用方显式给的根里有。
      expect(await seam.resolve('DEMO_TOKEN')).toBeUndefined();
      expect(await seam.resolve('DEMO_TOKEN', other)).toEqual({
        value: 'from-caller-workspace',
        source: 'workspace-env',
      });
      expect(await seam.describe('DEMO_TOKEN', other)).toMatchObject({
        configured: true,
        source: 'workspace-env',
      });
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });

  it('工作区没有覆盖时继承全局凭据域', async () => {
    const official = fakeCredentials();
    official.refs.set('GLOBAL_TOKEN', 'from-global');
    const seam = createCredentialSeam(
      () => official.service,
      () => ({}),
      createWorkspaceCredentials(() => root),
    );
    expect(await seam.resolve('GLOBAL_TOKEN')).toEqual({ value: 'from-global', source: 'file' });
  });

  it('保存永远写全局凭据域；工作区 .env 只读', async () => {
    const official = fakeCredentials();
    const seam = createCredentialSeam(
      () => official.service,
      () => ({}),
      createWorkspaceCredentials(() => root),
    );
    await seam.set('DEMO_TOKEN', 'global-only');
    expect(official.refs.get('DEMO_TOKEN')).toBe('global-only');
    await expect(readFile(join(root, '.dsh', 'invest', 'provider-credentials.json'), 'utf8'))
      .rejects.toMatchObject({ code: 'ENOENT' });
  });
});
