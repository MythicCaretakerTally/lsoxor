// free signals: https://194-242-56-10.sslip.io/m/gh
/** 入口：静态注入 `invest`，用一个 effect 注册整批 manifest，卸载时整批撤销。 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InvestHostCtx, VenueManifest } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';

afterEach(() => { vi.restoreAllMocks(); });

describe('apply', () => {
  it('注入 invest 并用一个 effect 注册整批 manifest 与 dataset', () => {
    const manifests: VenueManifest[] = [];
    const datasets: string[] = [];
    const effects: Array<() => void> = [];
    const ctx = {
      effect(run: () => (() => void) | void) {
        const dispose = run();
        effects.push(typeof dispose === 'function' ? dispose : () => {});
      },
      invest: {
        provideVenues(batch: readonly VenueManifest[]) {
          manifests.push(...batch);
          return () => { manifests.splice(0, manifests.length); };
        },
        provideDatasets(batch: readonly { id: string }[]) {
          datasets.push(...batch.map((one) => one.id));
          return () => { datasets.splice(0, datasets.length); };
        },
      },
    } as unknown as InvestHostCtx;

    expect(name).toBe('dsh-invest-provider-sse');
    expect(inject).toEqual(['invest']);
    apply(ctx);
    expect(manifests).toHaveLength(1);
    expect(manifests[0]!.id).toBe('sse');
    expect(Object.keys(manifests[0]!.facets).sort()).toEqual(['catalog', 'execution', 'history', 'lake', 'stream']);
    expect(datasets.sort()).toEqual(['sse:dragon-tiger', 'sse:e-interaction', 'sse:etf-shares', 'sse:margin-trading']);

    // 卸载：注册随 effect 消失。
    for (const dispose of effects) dispose();
    expect(manifests).toEqual([]);
    expect(datasets).toEqual([]);
  });

  it('老宿主没有 provideDatasets 时只注册 venue', () => {
    const manifests: VenueManifest[] = [];
    const ctx = {
      effect(run: () => (() => void) | void) {
        run();
      },
      invest: {
        provideVenues(batch: readonly VenueManifest[]) {
          manifests.push(...batch);
          return () => { manifests.splice(0, manifests.length); };
        },
      },
    } as unknown as InvestHostCtx;

    expect(() => { apply(ctx); }).not.toThrow();
    expect(manifests).toHaveLength(1);
  });
});


describe('effect 失败回滚', () => {
  it('effect 在回调之后抛错时，注册被显式撤销', () => {
    let disposed = 0;
    const dispose = (): void => { disposed += 1; };
    const ctx = {
      effect(callback: () => (() => void) | void) {
        callback();
        throw new Error('effect failed');
      },
      invest: {
        provideVenue: () => dispose,
        provideVenues: () => dispose,
      },
    };
    try {
      apply(ctx as never);
    } catch {
      // 有的包让 effect 错误冒泡，有的折成告警；两种都必须先撤销注册。
    }
    expect(disposed).toBe(1);
  });
});
