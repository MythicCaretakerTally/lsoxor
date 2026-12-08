// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * host 半接线：注册三份官方 dataset，并自荐 `market:index-valuation` 场景。
 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, InvestHostCtx, SceneBinding } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';

describe('apply', () => {
  it('注册 dataset 与场景绑定，supports 只认 A 股 6 位指数', () => {
    const datasets: DatasetProvider[] = [];
    const bindings: Array<SceneBinding & { supports?: (query: { params: unknown }) => boolean }> = [];
    const ctx = {
      effect(run: () => (() => void) | void) { run(); },
      invest: {
        provideDatasets(batch: readonly DatasetProvider[]) {
          datasets.push(...batch);
          return () => {};
        },
        provideSceneBinding(binding: SceneBinding) {
          bindings.push(binding as SceneBinding & { supports?: (query: { params: unknown }) => boolean });
          return () => {};
        },
      },
    } as unknown as InvestHostCtx;

    expect(inject).toEqual(['invest']);
    apply(ctx);
    expect(datasets.map((one) => one.id)).toEqual([
      'cnindex:csi-constituents',
      'cnindex:cni-constituents',
      'cnindex:index-valuation',
    ]);
    expect(bindings).toHaveLength(3);
    expect(bindings[0]).toMatchObject({
      scene: 'market:index-valuation',
      sceneVersion: 1,
      source: 'cnindex:index-valuation',
      plugin: name,
    });
    // 成分股两个号段各一条：官方文件只覆盖自己的段，找不到时上游 404 折 not-covered。
    expect(bindings.slice(1).map((one) => one.source).sort())
      .toEqual(['cnindex:cni-constituents', 'cnindex:csi-constituents']);
    for (const one of bindings.slice(1)) {
      expect(one).toMatchObject({ scene: 'instrument:index-constituents', sceneVersion: 1, plugin: name });
      expect(one.supports?.({ params: { index: '000300' } })).toBe(true);
      expect(one.supports?.({ params: { index: 'HSI' } })).toBe(false);
    }
    const supports = bindings[0]?.supports;
    expect(supports?.({ params: { market: 'cn', index: '000300' } })).toBe(true);
    expect(supports?.({ params: { market: 'hk', index: 'HSI' } })).toBe(false);
    expect(supports?.({ params: { market: 'cn', index: '12345' } })).toBe(false);
    expect(supports?.({ params: 'x' })).toBe(false);
  });
});
