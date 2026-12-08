// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 交易所 Key → 卡片派生的**通用生命周期**。
 *
 * 用替身适配器证明服务层不知道任何交易所协议:能力、账户卡、数据源卡都由
 * `ExchangeAdapter` 决定;服务只负责校验、补偿、刷新与移除。Binance 适配器自己的
 * 协议测试在 `binance-exchange.spec.ts`。
 *
 * @module tests/host/trading/exchanges
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExchangeService } from '../../../src/host/trading/exchanges.ts';
import { createExchangeRegistry, type ExchangeAdapter } from '../../../src/host/trading/exchange-registry.ts';
import { createTradingRuntime, type TradingRuntime } from '../../../src/host/trading/runtime.ts';
import { createTestRuntime } from './test-runtime.ts';
import { createSettingsStore, type SettingsStore } from '../../../src/host/settings/store.ts';
import type { EgressFetch } from '../../../src/host/feed/egress.ts';
import type { ExchangeCapabilitySettings } from '../../../src/shared/settings.ts';
import type { ProviderCredentials } from '../../../src/host/trading/credentials.ts';

let root = '';
let runtime: TradingRuntime;
let store: SettingsStore;
let available: { spotData: boolean; perpData: boolean; spotAccount: boolean; perpAccount: boolean };
let spotReadOnly: boolean;
/** 假适配器自己的凭据记录：键是连接 id。核心不碰它。 */
const fakeSecrets = new Map<string, Record<string, string>>();

/** 与真实 provider 同形的凭据面（内存版）。 */
function memoryCredentials(): ProviderCredentials {
  return {
    async read(target) {
      const values = fakeSecrets.get(target.id);
      return values === undefined ? undefined : { ...values };
    },
    async write(target, values) {
      const incoming = Object.fromEntries(
        Object.entries(values).filter(([, value]) => typeof value === 'string' && value.trim() !== ''),
      );
      fakeSecrets.set(target.id, { ...fakeSecrets.get(target.id), ...incoming });
    },
    async remove(target) {
      fakeSecrets.delete(target.id);
    },
  };
}

/** 一个不碰网络的替身出站面。 */
const noopFetch: EgressFetch = async () => ({
  ok: true,
  status: 200,
  text: async () => '{}',
  json: async () => ({}),
});

/** 一个只有两项市场、两项账户能力的假交易所。 */
function fakeAdapter(): ExchangeAdapter {
  return {
    id: 'fake',
    label: 'Fake Exchange',
    modes: ['live', 'testnet'],
    executorIds: ['fake-spot', 'fake-perp'],
    credentialFields: [
      { key: 'apiKey', label: 'API Key', required: true },
      { key: 'apiSecret', label: 'API Secret', secret: true, required: true },
    ],
    credentials: memoryCredentials(),
    capabilities: [
      { id: 'spot-data', label: 'Spot data', kind: 'data', market: 'spot' },
      { id: 'perp-data', label: 'Perp data', kind: 'data', market: 'perp' },
      { id: 'spot-account', label: 'Spot account', kind: 'account', market: 'spot' },
      { id: 'perp-account', label: 'Perp account', kind: 'account', market: 'perp' },
    ],
    async probe() {
      const capability = (id: string, on: boolean): ExchangeCapabilitySettings =>
        on ? { id, available: true, state: 'connected' } : { id, available: false, state: 'unauthorized', message: 'no permission' };
      return {
        capabilities: [
          capability('spot-data', available.spotData),
          capability('perp-data', available.perpData),
          capability('spot-account', available.spotAccount),
          capability('perp-account', available.perpAccount),
        ].map((item) => item.id === 'spot-account' && spotReadOnly && item.available
          ? { ...item, state: 'read-only' as const }
          : item),
        meta: { origin: 'https://fake.test' },
      };
    },
    cards(input) {
      const accounts = input.capabilities.flatMap((capability) => {
        if (!capability.available || capability.kind !== 'account') return [];
        const market = capability.market === 'perp' ? 'perp' : 'spot';
        return [{
          market,
          label: `${input.label} · ${market}`,
          executorId: market === 'perp' ? 'fake-perp' : 'fake-spot',
          ...(capability.state === undefined ? {} : { state: capability.state }),
        }];
      });
      const sources = input.capabilities.flatMap((capability) => {
        if (!capability.available || capability.kind !== 'data') return [];
        const market = capability.market === 'perp' ? 'perp' : 'spot';
        return [{ market, label: `${input.label} · ${market}`, baseUrl: `https://${market}.fake.test` }];
      });
      return { accounts, sources };
    },
    venue() { return undefined; },
  };
}

/** 建服务;默认把假适配器注册进给定表,便于「适配器缺席」用例传 false。 */
function service(registry = createExchangeRegistry(), withFake = true): ReturnType<typeof createExchangeService> {
  if (withFake && registry.get('fake') === undefined) registry.register(fakeAdapter());
  return createExchangeService({
    runtime,
    settings: async () => store,
    exchanges: registry,
    now: () => 1000,
    egress: async () => noopFetch,
  });
}

/** 标准建连接入参。 */
function input(extra: Partial<{ exchange: string; mode: 'live' | 'testnet'; apiKey: string; apiSecret: string }> = {}) {
  return {
    exchange: extra.exchange ?? 'fake',
    mode: extra.mode ?? 'live' as const,
    credentials: {
      apiKey: extra.apiKey ?? 'KEY-12345678',
      apiSecret: extra.apiSecret ?? 'SECRET',
    },
  };
}

beforeEach(async () => {
  fakeSecrets.clear();
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-exchanges-'));
  runtime = createTestRuntime({ root, now: () => 1000 });
  store = createSettingsStore({ file: join(root, 'settings.json') });
  available = { spotData: true, perpData: true, spotAccount: true, perpAccount: true };
  spotReadOnly = false;
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('createExchangeService', () => {
  it('适配器能力 → 两张账户卡 + 两张数据源卡;目录字段跟着落盘', async () => {
    const connection = await service().create(input());
    expect(connection.exchangeId).toBe('fake');
    expect(connection.exchangeLabel).toBe('Fake Exchange');
    expect(connection.capabilities.every((capability) => capability.available)).toBe(true);
    // 目录字段由注册表补,适配器只回 id/available。
    expect(connection.capabilities.find((capability) => capability.id === 'spot-data')?.kind).toBe('data');
    expect(connection.capabilities.find((capability) => capability.id === 'spot-account')?.market).toBe('spot');
    expect(connection.accountIds).toHaveLength(2);
    expect(connection.sourceIds).toHaveLength(2);

    const settings = await store.read();
    expect(settings.exchanges.map((item) => item.id)).toEqual([connection.id]);
    expect(settings.exchangeSources.every((source) => source.exchangeId === 'fake')).toBe(true);
    expect(settings.exchangeSources.map((source) => source.market).sort()).toEqual(['perp', 'spot']);

    const accounts = (await runtime.accounts.read()).items;
    expect(accounts.map((account) => account.id).sort()).toEqual([...connection.accountIds].sort());
    expect(accounts.every((account) => account.connectionId === connection.id)).toBe(true);
    // 密钥落在适配器自己的记录里，账户/设置文件里没有它。
    expect(JSON.stringify([...fakeSecrets.values()])).toContain('SECRET');
    expect(JSON.stringify(await store.read())).not.toContain('SECRET');
    expect(JSON.stringify(await runtime.accounts.read())).not.toContain('SECRET');
  });

  it('只看行情的适配器结果仍可连接:只有数据源卡', async () => {
    available = { spotData: true, perpData: true, spotAccount: false, perpAccount: false };
    const connection = await service().create(input());
    expect(connection.accountIds).toHaveLength(0);
    expect(connection.sourceIds).toHaveLength(2);
    expect((await runtime.accounts.read()).items).toHaveLength(0);
  });

  it('四项全不可用时不落盘,并把能力带在错误里', async () => {
    available = { spotData: false, perpData: false, spotAccount: false, perpAccount: false };
    const failure = await service().create(input()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('都不可用');
    expect((await store.read()).exchanges).toHaveLength(0);
    expect((await runtime.accounts.read()).items).toHaveLength(0);
  });

  it('不填 Key 时用适配器凭据面的环境默认值', async () => {
    const registry = createExchangeRegistry();
    const adapter = fakeAdapter();
    registry.register({
      ...adapter,
      credentials: {
        async read() { return { apiKey: 'ENV-KEY', apiSecret: 'ENV-SECRET' }; },
        async write() {},
        async remove() {},
      },
    });
    const created = await service(registry, false).create({ exchange: 'fake', mode: 'live', credentials: {} });
    expect(created.id).toContain('fake-live');
    expect(JSON.stringify(await runtime.accounts.read())).not.toContain('ENV-SECRET');
  });

  it('必填凭据缺失时拒绝;未知适配器也拒绝', async () => {
    await expect(service().create({
      exchange: 'fake', mode: 'live', credentials: { apiKey: 'KEY' },
    })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(service().create({ ...input(), exchange: 'nope' }))
      .rejects.toMatchObject({ code: 'exchange-unknown' });
  });

  it('刷新更新能力/状态并补建新卡,不删旧卡', async () => {
    available = { spotData: true, perpData: true, spotAccount: true, perpAccount: false };
    const created = await service().create(input());
    expect(created.accountIds).toHaveLength(1);

    available = { spotData: true, perpData: true, spotAccount: true, perpAccount: true };
    spotReadOnly = true;
    const refreshed = await service().refresh(created.id);
    expect(refreshed.accountIds).toHaveLength(2);
    const accounts = (await runtime.accounts.read()).items;
    expect(accounts.find((account) => account.id.endsWith('-spot'))?.state).toBe('read-only');
    expect(accounts.find((account) => account.id.endsWith('-perp'))?.state).toBe('connected');
  });

  it('刷新把执行器 id 对齐适配器,不留下会失效的旧 id', async () => {
    const created = await service().create(input());
    const perpId = created.accountIds.find((id) => id.endsWith('-perp'));
    expect(perpId).toBeDefined();
    await runtime.updateAccount(perpId!, { executorId: 'fake-perp-legacy' });

    await service().refresh(created.id);
    const accounts = (await runtime.accounts.read()).items;
    expect(accounts.find((account) => account.id === perpId)?.executorId).toBe('fake-perp');
  });

  it('没有凭据时明确报 secret-missing', async () => {
    const created = await service().create(input());
    fakeSecrets.delete(created.id);
    await expect(service().refresh(created.id)).rejects.toMatchObject({ code: 'exchange-secret-missing' });
  });

  it('适配器被卸载后刷新明确报 unavailable,连接与卡保留', async () => {
    const registry = createExchangeRegistry();
    const created = await service(registry).create(input());
    const bare = createExchangeRegistry();
    await expect(service(bare, false).refresh(created.id)).rejects.toMatchObject({ code: 'exchange-unavailable' });
    expect((await store.read()).exchanges).toHaveLength(1);
  });

  it('移除连接会删掉派生账户、数据源卡和密钥', async () => {
    const created = await service().create(input());
    await service().remove(created.id);
    expect((await store.read()).exchanges).toHaveLength(0);
    expect((await store.read()).exchangeSources).toHaveLength(0);
    expect((await runtime.accounts.read()).items).toHaveLength(0);
    expect(fakeSecrets.size).toBe(0);
    await expect(service().refresh(created.id)).rejects.toMatchObject({ code: 'exchange-not-found' });
  });
});
