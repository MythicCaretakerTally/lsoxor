// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { VenueManifest } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';

describe('插件入口', () => {
  it('只注册一次，且每个 manifest 都带 plugin 归属', () => {
    const batches: VenueManifest[][] = [];
    let effects = 0;
    const disposer = (): void => undefined;
    const ctx = {
      effect(callback: () => (() => void) | void) {
        effects += 1;
        callback();
        return disposer;
      },
      invest: {
        provideVenues(manifests: VenueManifest[]) {
          batches.push(manifests);
          return disposer;
        },
      },
    };
    apply(ctx as never);
    expect(effects).toBe(1);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.map((one) => one.plugin)).toEqual(Array.from({ length: 9 }, () => name));
    expect(inject).toEqual(['invest']);
  });
});
