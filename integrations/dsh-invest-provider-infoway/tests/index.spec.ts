// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件入口:九个 venue + 一张配置卡片;任一块缺席都不该抛。
 */

import { describe, expect, it } from 'vitest';
import type { ProviderConfigBackend, VenueManifest } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';
import { PLUGIN_NAME } from '../src/shared/descriptor.ts';

/**
 * 一个只记录注册的宿主替身。
 * @param options - 关掉配置面,模拟旧核心。
 * @returns ctx 与三本账。
 */
function fakeCtx(options: { providerConfig?: boolean } = {}) {
  const venues: VenueManifest[] = [];
  const backends: ProviderConfigBackend[] = [];
  const datasets: Array<{ id: string }> = [];
  const bindings: Array<{ scene: string; source: string; available?: () => boolean | Promise<boolean> }> = [];
  const disposers: Array<() => void> = [];
  const effects: string[] = [];
  const warnings: string[] = [];
  const invest = {
    provideVenues: (manifests: readonly VenueManifest[]) => {
      venues.push(...manifests);
      return () => {
        for (const manifest of manifests) {
          const index = venues.indexOf(manifest);
          if (index >= 0) venues.splice(index, 1);
        }
      };
    },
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
    provideDatasets: (batch: readonly { id: string }[]) => {
      datasets.push(...batch);
      return () => {};
    },
    provideSceneBinding: (binding: { scene: string; source: string; available?: () => boolean | Promise<boolean> }) => {
      bindings.push(binding);
      return () => {};
    },
    credentials: { resolve: async () => undefined },
  };
  const ctx = {
    invest,
    effect: (fn: () => (() => void) | void, label?: string) => {
      if (label !== undefined) effects.push(label);
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
    },
    logger: () => ({ warn: (message: string) => warnings.push(message), info: () => { /* 静音 */ } }),
  };
  return { ctx, venues, backends, datasets, bindings, disposers, effects, warnings };
}

describe('apply', () => {
  it('注册现货金银 dataset 与首页黄金白银绑定', async () => {
    const fake = fakeCtx();
    apply(fake.ctx as never);
    expect(fake.datasets.map((one) => one.id)).toEqual(['infoway:metals']);
    expect(fake.bindings).toHaveLength(1);
    expect(fake.bindings[0]).toMatchObject({
      scene: 'home:ranking:sina.metals',
      source: 'infoway:metals',
    });
    expect(await fake.bindings[0]!.available!()).toBe(false);
  });

  it('导出宿主认识的 name 与静态 inject', () => {
    expect(name).toBe(PLUGIN_NAME);
    expect(inject).toEqual(['invest']);
  });

  it('注册九个 venue,每个都归到这个插件', () => {
    const { ctx, venues, effects } = fakeCtx();
    apply(ctx as never);
    expect(venues.map((venue) => venue.id)).toEqual([
      'infoway.us',
      'infoway.hk',
      'infoway.cn',
      'infoway.jp',
      'infoway.in',
      'infoway.kr',
      'infoway.tw',
      'infoway.crypto',
      'infoway.fx',
    ]);
    expect(venues.every((venue) => venue.plugin === PLUGIN_NAME)).toBe(true);
    expect(effects).toContain('infoway:venues');
  });

  it('注册一张配置卡片,id 是 infoway', () => {
    const { ctx, backends } = fakeCtx();
    apply(ctx as never);
    expect(backends).toHaveLength(1);
    expect(backends[0]!.id).toBe('infoway');
    expect(backends[0]!.plugin).toBe(PLUGIN_NAME);
  });

  it('撤销时把 venue 与配置卡片一起撤掉', () => {
    const { ctx, venues, backends, disposers } = fakeCtx();
    apply(ctx as never);
    for (const dispose of disposers) dispose();
    expect(venues).toHaveLength(0);
    expect(backends).toHaveLength(0);
  });

  it('旧核心没有配置面时:行情照旧注册,只告警', () => {
    const { ctx, venues, warnings } = fakeCtx({ providerConfig: false });
    expect(() => apply(ctx as never)).not.toThrow();
    expect(venues).toHaveLength(9);
    expect(warnings.join('\n')).toMatch(/配置面/);
  });
});
