// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { InvestHostCtx, VenueManifest } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';

describe('插件入口', () => {
  it('注册一个 venue，带 plugin 归属，撤销后清空', () => {
    const venues: VenueManifest[] = [];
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
      },
    } as unknown as InvestHostCtx;

    expect(name).toBe('dsh-invest-provider-jpx');
    expect(inject).toEqual(['invest']);

    apply(ctx);
    expect(effects).toBe(1);
    expect(venues.map((one) => one.id)).toEqual(['jpx']);
    expect(venues.map((one) => one.plugin)).toEqual(['dsh-invest-provider-jpx']);
    expect(venues[0]?.requiresApiKey).toBe(true);

    for (const dispose of disposers) dispose();
    expect(venues).toEqual([]);
  });
});
