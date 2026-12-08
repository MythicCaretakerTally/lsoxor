// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件入口：注册一份 venue、十个 dataset 与一张配置卡片；任一块缺席都不该抛。
 *
 * @module tests/index
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatasetProvider, ProviderConfigBackend, VenueManifest } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  // 降级路径本来就会打日志；这里只静音，不断言文案（断言的是注册结果）。
  vi.spyOn(console, 'warn').mockImplementation(() => { /* 静音 */ });
  vi.spyOn(console, 'info').mockImplementation(() => { /* 静音 */ });
});

/**
 * 一个只记录注册的宿主替身。
 * @param options - 关掉某一块服务，模拟旧核心。
 * @returns ctx 与三本账。
 */
function fakeCtx(options: {
  datasets?: boolean;
  providerConfig?: boolean;
  sceneBinding?: boolean;
  token?: string;
} = {}) {
  const venues: VenueManifest[] = [];
  const datasets: DatasetProvider[] = [];
  const backends: ProviderConfigBackend[] = [];
  const disposers: Array<() => void> = [];
  const effects: string[] = [];
  const bindings: Array<{
    scene: string;
    source: string;
    adapt?: (data: unknown) => unknown;
    available?: () => boolean | Promise<boolean>;
    supports?: (query: { params: unknown }) => boolean | Promise<boolean>;
  }> = [];
  const invest = {
    ...(options.sceneBinding === true
      ? {
          provideSceneBinding: (binding: {
            scene: string;
            source: string;
            adapt?: (data: unknown) => unknown;
            available?: () => boolean | Promise<boolean>;
            supports?: (query: { params: unknown }) => boolean | Promise<boolean>;
          }) => {
            bindings.push(binding);
            return () => {
              const index = bindings.indexOf(binding);
              if (index >= 0) bindings.splice(index, 1);
            };
          },
        }
      : {}),
    provideVenues: (manifests: readonly VenueManifest[]) => {
      venues.push(...manifests);
      return () => {
        for (const manifest of manifests) {
          const index = venues.indexOf(manifest);
          if (index >= 0) venues.splice(index, 1);
        }
      };
    },
    ...(options.datasets === false
      ? {}
      : {
          provideDatasets: (providers: readonly DatasetProvider[]) => {
            datasets.push(...providers);
            return () => {
              for (const provider of providers) {
                const index = datasets.indexOf(provider);
                if (index >= 0) datasets.splice(index, 1);
              }
            };
          },
        }),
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
    credentials: { resolve: async () => (options.token === undefined ? undefined : { value: options.token }) },
  };
  const ctx = {
    invest,
    effect: (fn: () => (() => void) | void, label?: string) => {
      if (label !== undefined) effects.push(label);
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
    },
    logger: () => ({ warn: () => { /* 静音 */ }, info: () => { /* 静音 */ } }),
  };
  return { ctx, venues, datasets, backends, bindings, disposers, effects };
}

describe('apply', () => {
  it('插件名是包名，静态 inject 只有 invest', () => {
    expect(name).toBe('dsh-invest-provider-tushare');
    expect(inject).toEqual(['invest']);
  });

  it('注册一份 venue、二十个 dataset 与一张配置卡片', () => {
    const { ctx, venues, datasets, backends } = fakeCtx();
    apply(ctx as never);

    expect(venues.map((manifest) => manifest.id)).toEqual([
      'tushare.sh.stock',
      'tushare.sz.stock',
      'tushare.bj.stock',
    ]);
    expect(venues.every((manifest) => manifest.plugin === 'dsh-invest-provider-tushare')).toBe(true);
    expect(datasets.map((one) => one.id)).toEqual([
      'tushare:daily-basic',
      'tushare:financials',
      'tushare:fina-indicator',
      'tushare:moneyflow',
      'tushare:top-list',
      'tushare:holder-number',
      'tushare:dividend',
      'tushare:margin',
      'tushare:margin-detail',
      'tushare:limit-list',
      'tushare:stk-limit',
      'tushare:share-float',
      'tushare:block-trade',
      'tushare:holder-trade',
      'tushare:suspend',
      'tushare:trade-calendar',
      'tushare:top-inst',
      'tushare:cyq',
      'tushare:index-valuation',
      'tushare:market-breadth',
    ]);
    // 归属：provider 状态表据此把这些 dataset 归到本包。
    expect(datasets.every((one) => one.plugin === 'dsh-invest-provider-tushare')).toBe(true);
    expect(backends.map((backend) => backend.id)).toEqual(['tushare']);
  });

  it('三块各用独立的 effect，一块坏了另外两块还在', () => {
    const { ctx, venues, effects } = fakeCtx();
    apply(ctx as never);
    expect(effects).toEqual(['tushare:venues', 'tushare:datasets', 'dsh-invest-provider-tushare:provider-config']);
    expect(venues).toHaveLength(3);
  });

  it('旧核心没有 provideDatasets / provideProviderConfig 时不抛，行情照旧', () => {
    const { ctx, venues, datasets, backends } = fakeCtx({ datasets: false, providerConfig: false });
    expect(() => apply(ctx as never)).not.toThrow();
    expect(venues).toHaveLength(3);
    expect(datasets).toHaveLength(0);
    expect(backends).toHaveLength(0);
  });

  it('卸载时把三块都撤掉', () => {
    const { ctx, venues, datasets, backends, disposers } = fakeCtx();
    apply(ctx as never);
    expect(disposers).toHaveLength(3);
    for (const dispose of disposers) dispose();
    expect(venues).toHaveLength(0);
    expect(datasets).toHaveLength(0);
    expect(backends).toHaveLength(0);
  });

  it('dataset 注册抛错时只告警，不把 apply 拖下去', () => {
    const { ctx, venues } = fakeCtx();
    const invest = ctx.invest as unknown as Record<string, unknown>;
    invest['provideDatasets'] = () => { throw new Error('注册表坏了'); };
    expect(() => apply(ctx as never)).not.toThrow();
    expect(venues).toHaveLength(3);
  });
});


describe('场景自荐', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('绑定 market:index-valuation；没有 Token 时 available=false，有 Token 时 true', async () => {
    vi.stubEnv('TUSHARE_TOKEN', '');
    const missing = fakeCtx({ sceneBinding: true });
    apply(missing.ctx as never);
    expect(missing.bindings).toHaveLength(10);
    expect(missing.bindings[0]).toMatchObject({
      scene: 'market:index-valuation',
      sceneVersion: 1,
      source: 'tushare:index-valuation',
      plugin: name,
    });
    expect(await missing.bindings[0]!.available!()).toBe(false);

    // 行情页「龙虎榜」的兜底：同样按 Token 判可用性，映射函数随绑定走。
    const lhbScene = missing.bindings.find((one) => one.scene === 'market:a-share-lhb');
    expect(lhbScene).toMatchObject({ sceneVersion: 1, source: 'tushare:top-list', plugin: name });
    expect(typeof lhbScene?.adapt).toBe('function');
    expect(await lhbScene!.available!()).toBe(false);

    // 详情页财务 / 分红：理杏仁是主源，TuShare 只在失败时接（列名不同，走 adapt）。
    for (const scene of [
      'instrument:financials',
      'instrument:dividend',
      'instrument:shareholder-count',
      'instrument:company-fundamental',
    ]) {
      const found = missing.bindings.find((one) => one.scene === scene);
      expect(found).toMatchObject({ sceneVersion: 1, plugin: name });
      expect(typeof found?.adapt).toBe('function');
      expect(await found!.available!()).toBe(false);
    }

    // 行情页两融 / 涨停池：东财在前，TuShare 是失败后才接的第二源，列名不同走 adapt。
    const marginScene = missing.bindings.find((one) => one.scene === 'market:a-share-margin');
    expect(marginScene).toMatchObject({ sceneVersion: 1, source: 'tushare:margin-detail', plugin: name });
    expect(typeof marginScene?.adapt).toBe('function');
    expect(await marginScene!.available!()).toBe(false);
    const limitUpScene = missing.bindings.find((one) => one.scene === 'market:a-share-limit-up');
    expect(limitUpScene).toMatchObject({ sceneVersion: 1, source: 'tushare:limit-list', plugin: name });
    expect(typeof limitUpScene?.adapt).toBe('function');
    expect(await limitUpScene!.available!()).toBe(false);

    const present = fakeCtx({ sceneBinding: true, token: 'token' });
    apply(present.ctx as never);
    expect(await present.bindings[0]!.available!()).toBe(true);
    expect(await present.bindings[0]!.supports!({ params: { market: 'cn', index: '000300' } })).toBe(true);
    expect(await present.bindings[0]!.supports!({ params: { market: 'hk', index: 'HSI' } })).toBe(false);
    // 指数估值只认枚举表里的那几只：北证 50 不在表里，交给理杏仁/中证。
    expect(await present.bindings[0]!.supports!({ params: { market: 'cn', index: '899050' } })).toBe(false);
  });

  it('绑定行情页涨跌家数：没有 Token 时 available=false', async () => {
    vi.stubEnv('TUSHARE_TOKEN', '');
    const missing = fakeCtx({ sceneBinding: true });
    apply(missing.ctx as never);
    const breadth = missing.bindings.find((one) => one.scene === 'market:breadth');
    expect(breadth).toMatchObject({ source: 'tushare:market-breadth' });
    expect(await breadth!.available!()).toBe(false);
  });

  it('绑定首页龙虎榜：没有 Token 时 available=false，载荷走 adapt', async () => {
    vi.stubEnv('TUSHARE_TOKEN', '');
    const missing = fakeCtx({ sceneBinding: true });
    apply(missing.ctx as never);
    const lhb = missing.bindings.find((one) => one.scene === 'home:ranking:eastmoney.a-share-lhb');
    expect(lhb).toMatchObject({ source: 'tushare:top-list' });
    expect(await lhb!.available!()).toBe(false);
    expect(typeof lhb!.adapt).toBe('function');
  });
});
