// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { VenueManifest } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';

describe('插件入口', () => {
  it('一次注册，plugin 归属正确', () => {
    const batches: VenueManifest[][] = [];
    const ctx = {
      effect(callback: () => (() => void) | void) { callback(); },
      invest: { provideVenues(manifests: VenueManifest[]) { batches.push(manifests); return () => undefined; } },
    };
    apply(ctx as never);
    expect(batches).toHaveLength(1);
    expect(batches[0]![0]!.plugin).toBe(name);
    expect(inject).toEqual(['invest']);
  });
});
