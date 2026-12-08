// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件入口:通过 `provideVenue` 注册一份 detail-only manifest;服务缺席/注册失败也不抛。
 * @module tests/index
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatasetProvider, DetailFacet, VenueManifest } from 'dsh-invest';
import { apply, name } from '../src/index.ts';
import { credentialSourceLabel } from '../src/shared/descriptor.ts';
import { TOP_COINS_DATASET } from '../src/shared/top-coins.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => { /* 启动日志不是断言对象 */ });
  vi.spyOn(console, 'warn').mockImplementation(() => { /* 降级路径本来就会告警 */ });
});

/** 造一个只记录 `provideVenue` / `provideDatasets` 的 ctx(连同它们的撤销器)。 */
function fakeCtx(): {
  ctx: unknown;
  manifests: VenueManifest[];
  datasets: DatasetProvider[];
  disposers: Array<() => void>;
} {
  const manifests: VenueManifest[] = [];
  const datasets: DatasetProvider[] = [];
  const disposers: Array<() => void> = [];
  const ctx = {
    get: () => undefined,
    invest: {
      provideVenue: (manifest: VenueManifest) => {
        manifests.push(manifest);
        const dispose = () => {
          const index = manifests.indexOf(manifest);
          if (index >= 0) manifests.splice(index, 1);
        };
        return dispose;
      },
      provideDatasets: (providers: readonly DatasetProvider[]) => {
        datasets.push(...providers);
        const dispose = () => {
          for (const provider of providers) {
            const index = datasets.indexOf(provider);
            if (index >= 0) datasets.splice(index, 1);
          }
        };
        return dispose;
      },
    },
    effect: (fn: () => (() => void) | void) => {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
    },
  };
  return { ctx, manifests, datasets, disposers };
}

/** 取出唯一那份 manifest 的详情切面。 */
function facetOf(manifests: readonly VenueManifest[]): DetailFacet {
  const facet = manifests[0]?.facets.detail;
  if (facet === undefined) throw new Error('expected a detail facet');
  return facet;
}

describe('apply', () => {
  it('插件名是包名', () => {
    expect(name).toBe('dsh-invest-provider-coingecko');
  });

  it('注册 coingecko 这份 detail-only manifest(markets 为空)', () => {
    const { ctx, manifests } = fakeCtx();
    expect(() => apply(ctx as never, { apiKeyEnv: 'MY_COINGECKO_KEY' })).not.toThrow();

    expect(manifests).toHaveLength(1);
    const manifest = manifests[0]!;
    expect(manifest.id).toBe('coingecko');
    expect(manifest.id).not.toContain(':');
    expect(manifest.markets).toEqual([]);
    expect(Object.keys(manifest.facets)).toEqual(['detail']);

    const detail = facetOf(manifests);
    expect(detail.caps.sections).toEqual(['profile']);
    expect(detail.priority).toBe(40);
    expect(typeof detail.profile).toBe('function');
    expect(detail.news).toBeUndefined();
  });

  it('切面的 accepts 收到的是目标标的 { venue, symbol }', () => {
    const { ctx, manifests } = fakeCtx();
    apply(ctx as never);
    const detail = facetOf(manifests);
    expect(detail.accepts({ venue: 'binance', symbol: 'BTCUSDT' })).toBe(true);
    expect(detail.accepts({ venue: 'binance', symbol: 'BTC/USDT' })).toBe(true);
    expect(detail.accepts({ venue: 'fmp', symbol: 'AAPL' })).toBe(false);
    expect(detail.accepts({ venue: 'tencent', symbol: '600519' })).toBe(false);
  });

  it('注册市值榜与总览两个 dataset，并带 plugin 归属', () => {
    const { ctx, datasets } = fakeCtx();
    apply(ctx as never);

    expect(datasets.map((one) => one.id)).toEqual(['coingecko:top-coins', 'coingecko:global-stats']);
    const dataset = datasets[0]!;
    expect(dataset.id).toBe(TOP_COINS_DATASET);
    expect(dataset.id).toBe('coingecko:top-coins');
    expect(dataset.plugin).toBe('dsh-invest-provider-coingecko');
    expect(dataset.minIntervalMs).toBe(30_000);
    expect(dataset.cacheTtlMs).toBe(30_000);
    expect(dataset.maxBytes).toBe(512 * 1024);
  });

  it('凭据来源的日志文本不回显 Key 值', () => {
    const literal = credentialSourceLabel({ literalApiKey: 'super-secret-value', credentialRef: 'CG_KEY' });
    expect(literal).not.toContain('super-secret-value');
    expect(credentialSourceLabel({ credentialRef: 'CG_KEY' })).toContain('CG_KEY');
  });

  it('注册失败时不抛', () => {
    const ctx = {
      get: () => undefined,
      invest: { provideVenue: () => { throw new Error('duplicate venue'); } },
      effect: (fn: () => void) => { fn(); },
    };
    expect(() => apply(ctx as never)).not.toThrow();
  });

  it('dataset 注册失败时不抛', () => {
    const ctx = {
      get: () => undefined,
      invest: {
        provideVenue: () => () => { /* 详情面正常 */ },
        provideDatasets: () => { throw new Error('duplicate dataset'); },
      },
      effect: (fn: () => (() => void) | void) => { fn(); },
    };
    expect(() => apply(ctx as never)).not.toThrow();
  });

  it('宿主没有 provideDatasets 时只告警，详情面照常注册', () => {
    const manifests: VenueManifest[] = [];
    const ctx = {
      get: () => undefined,
      invest: {
        provideVenue: (manifest: VenueManifest) => {
          manifests.push(manifest);
          return () => { manifests.length = 0; };
        },
      },
      effect: (fn: () => (() => void) | void) => { fn(); },
    };
    expect(() => apply(ctx as never)).not.toThrow();
    expect(manifests).toHaveLength(1);
  });

  it('卸载时撤销注册', () => {
    const { ctx, manifests, datasets, disposers } = fakeCtx();
    apply(ctx as never);
    expect(manifests).toHaveLength(1);
    expect(datasets).toHaveLength(2);
    for (const dispose of disposers) dispose();
    expect(manifests).toEqual([]);
    expect(datasets).toEqual([]);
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
