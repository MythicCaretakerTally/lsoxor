// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, InvestHostCtx, VenueManifest } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';

describe('插件入口', () => {
  it('注册一个 venue 与一个 dataset，各自带 plugin 归属，撤销后都清空', () => {
    const venues: VenueManifest[] = [];
    const datasets: DatasetProvider[] = [];
    const bindings: Array<{ scene: string; source: string; sceneVersion: number; plugin?: string }> = [];
    const disposers: Array<() => void> = [];
    let effects = 0;
    const ctx = {
      effect(run: () => (() => void) | void) {
        effects += 1;
        const dispose = run();
        disposers.push(typeof dispose === 'function' ? dispose : () => {});
        return () => undefined;
      },
      invest: {
        provideVenues(batch: readonly VenueManifest[]) {
          venues.push(...batch);
          return () => { venues.splice(0, venues.length); };
        },
        provideDatasets(batch: readonly DatasetProvider[]) {
          datasets.push(...batch);
          return () => { datasets.splice(0, datasets.length); };
        },
        provideSceneBinding(binding: { scene: string; source: string; sceneVersion: number; plugin?: string }) {
          bindings.push(binding);
          return () => { bindings.length = 0; };
        },
      },
    } as unknown as InvestHostCtx;

    expect(name).toBe('dsh-invest-provider-cboe');
    expect(inject).toEqual(['invest']);

    apply(ctx);
    expect(effects).toBe(3);
    expect(venues.map((one) => one.id)).toEqual(['cboe']);
    expect(venues.map((one) => one.plugin)).toEqual(['dsh-invest-provider-cboe']);
    expect(datasets.map((one) => one.id)).toEqual(['cboe:vix']);
    expect(datasets.map((one) => one.plugin)).toEqual(['dsh-invest-provider-cboe']);
    expect(bindings).toMatchObject([
      { scene: 'market:cross-asset:vix', source: 'cboe:vix', sceneVersion: 1, plugin: 'dsh-invest-provider-cboe' },
    ]);

    for (const dispose of disposers) dispose();
    expect(venues).toEqual([]);
    expect(datasets).toEqual([]);
    expect(bindings).toEqual([]);
  });
});
