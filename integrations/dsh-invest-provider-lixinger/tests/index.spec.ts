// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件入口：注册一份 dataset 与一张配置卡片；服务缺席/注册失败也不抛。
 *
 * @module tests/index
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatasetProvider, ProviderConfigBackend } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';
import {
  COMPANY_ANNOUNCEMENT_DATASET,
  COMPANY_DIVIDEND_DATASET,
  COMPANY_EQUITY_CHANGE_DATASET,
  COMPANY_PLEDGE_DATASET,
  COMPANY_FINANCIALS_DATASET,
  COMPANY_FUNDAMENTAL_DATASET,
  COMPANY_PROFILE_DATASET,
  FUND_DIVIDEND_DATASET,
  FUND_NET_VALUE_DATASET,
  FUND_PROFILE_DATASET,
  INDEX_CANDLESTICK_DATASET,
  INDEX_CONSTITUENTS_DATASET,
  INDEX_FUNDAMENTAL_DATASET,
  INDEX_PROFILE_DATASET,
  TRACKING_FUND_DATASET,
} from '../src/shared/dataset.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  // 降级路径本来就会告警；这里只静音，不断言文案。
  vi.spyOn(console, 'warn').mockImplementation(() => { /* 静音 */ });
});

/** 一个只记录注册的宿主替身。 */
function fakeCtx(options: { providerConfig?: boolean; sceneBinding?: boolean; token?: string } = {}) {
  const datasets: DatasetProvider[] = [];
  const backends: ProviderConfigBackend[] = [];
  const venues: Array<{ id: string; facets: Record<string, unknown> }> = [];
  const disposers: Array<() => void> = [];
  const bindings: Array<{ scene: string; available?: () => boolean | Promise<boolean> }> = [];
  const invest = {
    ...(options.sceneBinding === true
      ? {
          provideSceneBinding: (binding: { scene: string; available?: () => boolean | Promise<boolean> }) => {
            bindings.push(binding);
            return () => {
              const index = bindings.indexOf(binding);
              if (index >= 0) bindings.splice(index, 1);
            };
          },
        }
      : {}),
    provideVenues: (manifests: Array<{ id: string; facets: Record<string, unknown> }>) => {
      venues.push(...manifests);
      return () => {
        for (const manifest of manifests) {
          const index = venues.indexOf(manifest);
          if (index >= 0) venues.splice(index, 1);
        }
      };
    },
    provideDatasets: (providers: readonly DatasetProvider[]) => {
      datasets.push(...providers);
      const dispose = () => {
        for (const provider of providers) {
          const index = datasets.indexOf(provider);
          if (index >= 0) datasets.splice(index, 1);
        }
      };
      return dispose;
    },
    credentials: { resolve: async () => (options.token === undefined ? undefined : { value: options.token }) },
    ...(options.providerConfig === false
      ? {}
      : {
          provideProviderConfig: (backend: ProviderConfigBackend) => {
            backends.push(backend);
            return () => {
              const index = backends.indexOf(backend);
              if (index >= 0) backends.splice(index, 1);
            };
          },
        }),
  };
  const ctx = {
    invest,
    effect: (fn: () => (() => void) | void) => {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
    },
  };
  return { ctx, datasets, backends, venues, bindings, disposers };
}

describe('apply', () => {
  it('插件名是包名，静态 inject 只有 invest', () => {
    expect(name).toBe('dsh-invest-provider-lixinger');
    expect(inject).toEqual(['invest']);
  });

  it('注册一份 dataset（带 plugin 归属）与一张配置卡片', () => {
    const { ctx, datasets, backends } = fakeCtx();
    apply(ctx as never);

    expect(datasets.map((one) => one.id)).toEqual([
      TRACKING_FUND_DATASET,
      INDEX_FUNDAMENTAL_DATASET,
      INDEX_CONSTITUENTS_DATASET,
      INDEX_PROFILE_DATASET,
      COMPANY_FUNDAMENTAL_DATASET,
      COMPANY_FINANCIALS_DATASET,
      COMPANY_PROFILE_DATASET,
      COMPANY_DIVIDEND_DATASET,
      COMPANY_EQUITY_CHANGE_DATASET,
      COMPANY_PLEDGE_DATASET,
      COMPANY_ANNOUNCEMENT_DATASET,
      INDEX_CANDLESTICK_DATASET,
      FUND_PROFILE_DATASET,
      FUND_NET_VALUE_DATASET,
      FUND_DIVIDEND_DATASET,
    ]);
    expect(datasets[0]?.plugin).toBe('dsh-invest-provider-lixinger');
    expect(backends.map((one) => one.id)).toEqual(['lixinger']);
  });

  it('注册详情-only manifest（公告第二源）', () => {
    const { ctx, venues } = fakeCtx();
    apply(ctx as never);
    expect(venues.map((one) => one.id)).toEqual(['lixinger']);
    expect(venues[0]?.facets.detail).toBeDefined();
  });

  it('撤销后两处注册都撤掉', () => {
    const { ctx, datasets, backends, disposers } = fakeCtx();
    apply(ctx as never);
    expect(datasets).toHaveLength(15);
    expect(backends).toHaveLength(1);

    for (const dispose of disposers) dispose();
    expect(datasets).toHaveLength(0);
    expect(backends).toHaveLength(0);
  });

  it('宿主没有配置面时只少一张卡片，dataset 照旧注册', () => {
    const { ctx, datasets, backends } = fakeCtx({ providerConfig: false });
    expect(() => apply(ctx as never)).not.toThrow();
    expect(datasets).toHaveLength(15);
    expect(backends).toHaveLength(0);
  });
});


describe('场景自荐', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('绑定行情与详情场景；没有 Token 时 available=false，有 Token 时 true', async () => {
    vi.stubEnv('LIXINGER_TOKEN', '');
    const missing = fakeCtx({ sceneBinding: true });
    apply(missing.ctx as never);
    expect(missing.bindings).toHaveLength(9);
    expect(missing.bindings[0]).toMatchObject({
      scene: 'market:index-valuation',
      sceneVersion: 1,
      source: INDEX_FUNDAMENTAL_DATASET,
      plugin: name,
    });
    expect(await missing.bindings[0]!.available!()).toBe(false);

    // 详情页成分股：同一份 Token 决定的可用性。
    expect(missing.bindings[1]).toMatchObject({
      scene: 'instrument:index-constituents',
      sceneVersion: 1,
      source: 'lixinger:index-constituents',
      plugin: name,
    });
    expect(await missing.bindings[1]!.available!()).toBe(false);

    // 详情页单源的五条 + 财务 / 分红：同一份 Token 决定的可用性。
    expect(missing.bindings.slice(2).map((one) => one.scene).sort()).toEqual([
      'instrument:company-equity-change',
      'instrument:company-fundamental',
      'instrument:dividend',
      'instrument:financials',
      'instrument:fund-net-value',
      'instrument:fund-profile',
      'instrument:tracking-fund',
    ]);
    for (const binding of missing.bindings.slice(2)) {
      expect(await binding.available!()).toBe(false);
    }

    const present = fakeCtx({ sceneBinding: true, token: 'token' });
    apply(present.ctx as never);
    expect(await present.bindings[0]!.available!()).toBe(true);
    expect(await present.bindings[1]!.available!()).toBe(true);
  });
});
