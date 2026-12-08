import { describe, expect, it } from 'vitest';
import type { DatasetProvider, InvestHostCtx } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';

describe('apply', () => {
  it('注册三个 dataset，撤销后清空', () => {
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

    expect(name).toBe('dsh-invest-provider-defillama');
    expect(inject).toEqual(['invest']);
    apply(ctx);
    expect(datasets.map((one) => one.id)).toEqual([
      'defillama:chains',
      'defillama:chain-tvl',
      'defillama:stablecoins',
    ]);
    for (const one of datasets) {
      expect(one.plugin).toBe('dsh-invest-provider-defillama');
      expect(one.minIntervalMs).toBe(5 * 60 * 1000);
      expect(one.cacheTtlMs).toBe(5 * 60 * 1000);
    }
    for (const dispose of disposers) dispose();
    expect(datasets).toEqual([]);
  });
});
