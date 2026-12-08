// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主入口:名字、注入的服务名、注册的 detail-only manifest。
 *
 * @module tests/index
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DetailFacet, VenueManifest } from 'dsh-invest';
import { apply, name } from '../src/index.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

/** 造一个只记录 `provideVenue` 的 ctx(连同它的撤销器)。 */
function fakeCtx(): {
  ctx: unknown;
  manifests: VenueManifest[];
  disposers: Array<() => void>;
} {
  const manifests: VenueManifest[] = [];
  const disposers: Array<() => void> = [];
  const ctx = {
    invest: {
      provideVenue: (manifest: VenueManifest) => {
        manifests.push(manifest);
        const dispose = () => {
          const index = manifests.indexOf(manifest);
          if (index >= 0) manifests.splice(index, 1);
        };
        return dispose;
      },
    },
    effect: (fn: () => (() => void) | void) => {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
    },
  };
  return { ctx, manifests, disposers };
}

/** 取出唯一那份 manifest 的详情切面。 */
function facetOf(manifests: readonly VenueManifest[]): DetailFacet {
  const facet = manifests[0]?.facets.detail;
  if (facet === undefined) throw new Error('expected a detail facet');
  return facet;
}

describe('apply', () => {
  it('名字是包名', () => {
    expect(name).toBe('dsh-invest-provider-coindesk');
  });

  it('把 coindesk 这份 detail-only manifest 注册进 invest.provideVenue', () => {
    const { ctx, manifests, disposers } = fakeCtx();

    apply(ctx as never);

    expect(manifests).toHaveLength(1);
    const manifest = manifests[0]!;
    expect(manifest.id).toBe('coindesk');
    expect(manifest.id).not.toContain(':');
    expect(manifest.display).toEqual({ zh: 'CoinDesk', en: 'CoinDesk' });
    expect(manifest.markets).toEqual([]);
    expect(Object.keys(manifest.facets)).toEqual(['detail']);

    const detail = facetOf(manifests);
    expect(detail.caps.sections).toEqual(['news']);
    expect(detail.priority).toBe(40);
    expect(typeof detail.news).toBe('function');
    expect(detail.profile).toBeUndefined();

    for (const dispose of disposers) dispose();
    expect(manifests).toEqual([]);
  });

  it('切面的 accepts 收到的是目标标的 { venue, symbol }', () => {
    const { ctx, manifests } = fakeCtx();
    apply(ctx as never);
    const detail = facetOf(manifests);
    expect(detail.accepts({ venue: 'binance', symbol: 'BTCUSDT' })).toBe(true);
    expect(detail.accepts({ venue: 'gate', symbol: 'BTC/USDT' })).toBe(true);
    expect(detail.accepts({ venue: 'tencent', symbol: '600519' })).toBe(false);
    expect(detail.accepts({ venue: 'fmp', symbol: 'AAPL' })).toBe(false);
  });

  it('核心给了 assetClass 时不再看 venue 白名单', () => {
    const { ctx, manifests } = fakeCtx();
    apply(ctx as never);
    const detail = facetOf(manifests);
    // longbridge 在 NON_CRYPTO 名单里；结构说它是加密，就以结构为准。
    expect(detail.accepts({ venue: 'longbridge', symbol: 'BTCUSDT', assetClass: 'crypto' })).toBe(true);
    expect(detail.accepts({ venue: 'longbridge', symbol: 'BTCUSDT' })).toBe(false);
    expect(detail.accepts({ venue: 'binance', symbol: 'BTCUSDT', assetClass: 'equity' })).toBe(false);
  });

  it('注册失败时不抛', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctx = {
      invest: { provideVenue: () => { throw new Error('duplicate venue'); } },
      effect: (fn: () => void) => { fn(); },
    };
    expect(() => apply(ctx as never)).not.toThrow();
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
