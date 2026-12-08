// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { VenueManifest } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';

describe('插件入口', () => {
  it('一次注册四个 venue', () => {
    const batches: VenueManifest[][] = [];
    const ctx = {
      effect(callback: () => (() => void) | void) { callback(); },
      invest: { provideVenues(manifests: VenueManifest[]) { batches.push(manifests); return () => undefined; } },
    };
    apply(ctx as never);
    expect(batches[0]).toHaveLength(4);
    expect(batches[0]!.every((one) => one.plugin === name)).toBe(true);
    expect(inject).toEqual(['invest']);
  });
});
