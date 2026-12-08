// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { InvestHostCtx, VenueManifest } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';

describe('apply', () => {
  it('注册一份只有 detail 的 cninfo manifest，撤销后清空', () => {
    const manifests: VenueManifest[] = [];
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
      },
    } as unknown as InvestHostCtx;

    expect(name).toBe('dsh-invest-provider-cninfo');
    expect(inject).toEqual(['invest']);
    apply(ctx);

    expect(manifests).toHaveLength(1);
    expect(manifests[0]!.id).toBe('cninfo');
    expect(manifests[0]!.markets).toEqual([]);
    expect(Object.keys(manifests[0]!.facets)).toEqual(['detail']);
    expect(manifests[0]!.facets.detail!.caps.sections).toEqual(['announcements', 'profile']);

    for (const dispose of disposers) dispose();
    expect(manifests).toEqual([]);
  });
});
