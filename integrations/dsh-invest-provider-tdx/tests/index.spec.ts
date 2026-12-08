import { describe, expect, it } from 'vitest';
import type { DatasetProvider, InvestHostCtx, VenueManifest } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';

describe('apply', () => {
  it('注册一个 venue 与一个 dataset，撤销后清空', () => {
    const datasets: DatasetProvider[] = [];
    const venues: VenueManifest[] = [];
    const disposers: Array<() => void> = [];
    const ctx = {
      effect(run: () => (() => void) | void) {
        const dispose = run();
        disposers.push(typeof dispose === 'function' ? dispose : () => {});
      },
      invest: {
        homeDir: '/tmp/tdx-test-home',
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

    expect(name).toBe('dsh-invest-provider-tdx');
    expect(inject).toEqual(['invest']);
    apply(ctx);
    expect(venues.map((one) => one.id)).toEqual(['tdx']);
    expect(venues[0]?.plugin).toBe('dsh-invest-provider-tdx');
    expect(Object.keys(venues[0]?.facets ?? {}).sort()).toEqual(['catalog', 'execution', 'history', 'lake', 'snapshot']);
    expect(datasets.map((one) => one.id)).toEqual(['tdx:daily-package']);
    expect(datasets.every((one) => one.plugin === 'dsh-invest-provider-tdx')).toBe(true);
    for (const dispose of disposers) dispose();
    expect(datasets).toEqual([]);
    expect(venues).toEqual([]);
  });
});
