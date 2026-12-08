// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 入口:导出 `apply` / 插件名,并通过 `provideVenue` 注册一份 detail-only manifest。
 * @module tests/index
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DetailFacet, VenueManifest } from 'dsh-invest';
import { apply, name, RSS_URL, VENUE_ID } from '../src/index.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

/** 记录 `provideVenue` 收到的 manifest(连同撤销器)。 */
function harness(): {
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
  it('插件名与包名一致', () => {
    expect(name).toBe('dsh-invest-provider-theblock');
  });

  it('只注册一份 detail-only manifest,id 是 theblock', () => {
    const { ctx, manifests } = harness();
    apply(ctx as never);

    expect(manifests).toHaveLength(1);
    const manifest = manifests[0]!;
    expect(manifest.id).toBe(VENUE_ID);
    expect(manifest.id).toBe('theblock');
    expect(manifest.id).not.toContain(':');
    expect(manifest.display).toEqual({ zh: 'The Block', en: 'The Block' });
    expect(manifest.markets).toEqual([]);
    expect(Object.keys(manifest.facets)).toEqual(['detail']);

    const detail = facetOf(manifests);
    expect(detail.caps.sections).toEqual(['news']);
    expect(detail.priority).toBe(45);
    expect(typeof detail.news).toBe('function');
    expect(detail.profile).toBeUndefined();
  });

  it('切面的 accepts 收到的是目标标的 { venue, symbol }', () => {
    const { ctx, manifests } = harness();
    apply(ctx as never);
    const detail = facetOf(manifests);
    expect(detail.accepts({ venue: 'binance', symbol: 'BTCUSDT' })).toBe(true);
    expect(detail.accepts({ venue: 'some-new-exchange', symbol: 'ETHUSDT' })).toBe(true);
    expect(detail.accepts({ venue: 'tencent', symbol: '600519' })).toBe(false);
    expect(detail.accepts({ venue: 'fmp', symbol: 'AAPL' })).toBe(false);
  });

  it('核心给了 assetClass 时不再看 venue 白名单', () => {
    const { ctx, manifests } = harness();
    apply(ctx as never);
    const detail = facetOf(manifests);
    // longbridge 在 NON_CRYPTO 名单里；结构说它是加密，就以结构为准。
    expect(detail.accepts({ venue: 'longbridge', symbol: 'BTCUSDT', assetClass: 'crypto' })).toBe(true);
    expect(detail.accepts({ venue: 'longbridge', symbol: 'BTCUSDT' })).toBe(false);
  });

  it('planeOf 读 family，不从 ticker 推', () => {
    const { ctx, manifests } = harness();
    apply(ctx as never);
    const detail = facetOf(manifests);
    expect(detail.planeOf?.({ venue: 'binance', symbol: 'BTCUSDT', family: 'perp' })).toBe('crypto:perp');
    expect(detail.planeOf?.({ venue: 'binance', symbol: 'BTC/USDT:USDT', family: 'spot' })).toBe('crypto:spot');
    expect(detail.planeOf?.({ venue: 'binance', symbol: 'BTCUSDT', market: 'linear-usdt' })).toBe('crypto:perp');
  });

  it('注册失败时不抛', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctx = {
      invest: { provideVenue: () => { throw new Error('duplicate venue'); } },
      effect: (fn: () => void) => { fn(); },
    };
    expect(() => apply(ctx as never)).not.toThrow();
  });

  it('卸载时撤销注册', () => {
    const { ctx, manifests, disposers } = harness();
    apply(ctx as never);
    expect(manifests).toHaveLength(1);
    for (const dispose of disposers) dispose();
    expect(manifests).toEqual([]);
  });

  it('RSS 地址是公开 URL,不需要 Key', () => {
    expect(RSS_URL).toBe('https://www.theblock.co/rss.xml');
    expect(RSS_URL).not.toContain('key');
    expect(RSS_URL).not.toContain('token');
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
