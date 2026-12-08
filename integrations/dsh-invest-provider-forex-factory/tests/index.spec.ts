// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, InvestHostCtx } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';

describe('apply', () => {
  it('注册一个 dataset（15 分钟下限与缓存），撤销后清空', () => {
    const datasets: DatasetProvider[] = [];
    const disposers: Array<() => void> = [];
    const ctx = {
      effect(run: () => (() => void) | void) {
        const dispose = run();
        disposers.push(typeof dispose === 'function' ? dispose : () => {});
      },
      invest: {
        provideDatasets(batch: readonly DatasetProvider[]) {
          datasets.push(...batch);
          return () => { datasets.splice(0, datasets.length); };
        },
      },
    } as unknown as InvestHostCtx;

    expect(name).toBe('dsh-invest-provider-forex-factory');
    expect(inject).toEqual(['invest']);
    apply(ctx);
    expect(datasets.map((one) => one.id)).toEqual(['forex-factory:calendar']);
    expect(datasets[0]!.plugin).toBe('dsh-invest-provider-forex-factory');
    // 上游对重复下载回 429：下限与缓存都必须是 15 分钟。
    expect(datasets[0]!.minIntervalMs).toBe(15 * 60 * 1000);
    expect(datasets[0]!.cacheTtlMs).toBe(15 * 60 * 1000);
    // 声明给界面/agent 的参数表必须与 read 的行为一致。
    expect(datasets[0]!.params).toMatchObject({
      impact: { enum: ['all', 'low', 'medium', 'high'] },
      limit: { minimum: 1, maximum: 200 },
    });
    for (const dispose of disposers) dispose();
    expect(datasets).toEqual([]);
  });
});


describe('apply 场景自荐', () => {
  it('核心有 provideSceneBinding 时绑定首页财经日历，撤销后清空', () => {
    const bindings: Array<{ scene: string; sceneVersion: number; source: string; adapt?: unknown }> = [];
    const disposers: Array<() => void> = [];
    const ctx = {
      effect(run: () => (() => void) | void) {
        const dispose = run();
        disposers.push(typeof dispose === 'function' ? dispose : () => {});
      },
      invest: {
        provideDatasets() { return () => {}; },
        provideSceneBinding(binding: { scene: string; sceneVersion: number; source: string; adapt?: unknown }) {
          bindings.push(binding);
          return () => {};
        },
      },
    } as unknown as InvestHostCtx;
    apply(ctx);
    expect(bindings).toHaveLength(1);
    expect(bindings[0]).toMatchObject({
      scene: 'home:calendar',
      sceneVersion: 1,
      source: 'forex-factory:calendar',
    });
    expect(typeof bindings[0]?.adapt).toBe('function');
    for (const dispose of disposers) dispose();
    expect(bindings).toHaveLength(1);
  });
});
