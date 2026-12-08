import { describe, expect, it } from 'vitest';
import type { DatasetProvider, InvestHostCtx, VenueManifest } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';
import { XBRL_DATASET } from '../src/shared/xbrl.ts';

describe('apply', () => {
  it('注册 detail-only sec manifest 与 sec:xbrl dataset，撤销后各自清空', () => {
    const manifests: VenueManifest[] = [];
    const datasets: DatasetProvider[] = [];
    const disposers: Array<() => void> = [];
    const ctx = {
      effect(run: () => (() => void) | void) {
        const dispose = run();
        disposers.push(typeof dispose === 'function' ? dispose : () => {});
      },
      invest: {
        provideVenues(batch: readonly VenueManifest[]) {
          manifests.push(...batch);
          return () => { manifests.splice(0, manifests.length); };
        },
        provideDatasets(batch: readonly DatasetProvider[]) {
          datasets.push(...batch);
          return () => { datasets.splice(0, datasets.length); };
        },
      },
    } as unknown as InvestHostCtx;

    expect(name).toBe('dsh-invest-provider-sec');
    expect(inject).toEqual(['invest']);
    apply(ctx);

    expect(manifests).toHaveLength(1);
    expect(manifests[0]!.id).toBe('sec');
    expect(manifests[0]!.plugin).toBe('dsh-invest-provider-sec');
    expect(manifests[0]!.markets).toEqual([]);
    expect(Object.keys(manifests[0]!.facets)).toEqual(['detail']);
    expect(manifests[0]!.facets.detail!.caps.sections).toEqual(['announcements', 'profile']);

    expect(datasets).toHaveLength(1);
    expect(datasets[0]!.id).toBe(XBRL_DATASET);
    expect(datasets[0]!.id).toBe('sec:xbrl');
    expect(datasets[0]!.plugin).toBe('dsh-invest-provider-sec');

    for (const dispose of disposers) dispose();
    expect(manifests).toEqual([]);
    expect(datasets).toEqual([]);
  });
});
