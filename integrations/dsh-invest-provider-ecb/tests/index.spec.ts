import { describe, expect, it } from 'vitest';
import type { DatasetProvider, InvestHostCtx, VenueManifest } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';

describe('apply', () => {
  it('注册三个 dataset 与 ecb.fx，撤销后清空', () => {
    const datasets: DatasetProvider[] = [];
    const venues: VenueManifest[] = [];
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
        provideVenues(batch: readonly VenueManifest[]) {
          venues.push(...batch);
          return () => { venues.splice(0, venues.length); };
        },
      },
    } as unknown as InvestHostCtx;

    expect(name).toBe('dsh-invest-provider-ecb');
    expect(inject).toEqual(['invest']);
    apply(ctx);
    expect(datasets.map((one) => one.id)).toEqual([
      'ecb:yield-curve',
      'ecb:policy-rate',
      'ecb:hicp',
    ]);
    // 归属由 apply 补：核心按 `plugin` 把 dataset 归到包。
    expect(datasets.map((one) => one.plugin)).toEqual([
      'dsh-invest-provider-ecb',
      'dsh-invest-provider-ecb',
      'dsh-invest-provider-ecb',
    ]);
    expect(venues.map((one) => one.id)).toEqual(['ecb.fx']);
    expect(venues[0]?.assetClass).toBe('fx');
    expect(venues[0]?.facets.catalog).toBeDefined();
    expect(venues[0]?.facets.history).toBeDefined();
    expect(venues[0]?.defaultInstrument).toEqual({ ticker: 'EURUSD' });
    for (const dispose of disposers) dispose();
    expect(datasets).toEqual([]);
    expect(venues).toEqual([]);
  });
});
