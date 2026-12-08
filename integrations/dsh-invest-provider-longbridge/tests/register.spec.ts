import { afterEach, describe, expect, it, vi } from 'vitest';
import { apply, name } from '../src/index.ts';
import type { InjectedCtxLike } from '../src/shared/context.ts';
import { host } from './helpers.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('apply', () => {
  it('插件名与宿主 loader 的诊断名一致', () => {
    expect(name).toBe('dsh-invest-provider-longbridge');
  });

  it('行情源注册为 manifest，执行器/交易所/详情都随切面走', () => {
    const { ctx, manifests } = host();
    apply(ctx);

    expect(manifests).toHaveLength(1);
    const manifest = manifests[0]!;
    expect(manifest.id).toBe('longbridge');
    expect(manifest.defaultInstrument).toEqual({ ticker: '700.HK' });
    expect(manifest.display.zh).toBeTruthy();
    expect(manifest.display.en).toBeTruthy();
    expect(manifest.markets[0]!.family).toBe('stock');
    const facet = manifest.facets.execution!;
    expect(facet.caps).toMatchObject({ modes: ['testnet', 'live'], markets: ['stock'] });
    const executor = facet.create!('testnet', {
      root: '/tmp/work',
      now: () => 0,
      egress: async () => {
        throw new Error('not used');
      },
      credentialStore: () => { throw new Error('paper executor should not read credentials'); },
    });
    expect(executor.id).toBe('testnet:longbridge:stock');
    expect(executor.modes).toEqual(['testnet']);
    // 真实账户必须能给出快照;缺了它核心会报 snapshot-unavailable。
    expect(typeof executor.snapshot).toBe('function');

    expect(facet.adapter).toBeDefined();
    expect(facet.adapter!.id).toBe('longbridge');
  });

  it('详情 provider 进 manifest detail 切面（盘口走 market orderbook）', () => {
    const { ctx, manifests } = host();
    apply(ctx);

    const provider = manifests[0]!.facets.detail!;
    expect(provider.caps.sections).toEqual(['news', 'profile']);
    expect(provider.accepts({ venue: 'longbridge', symbol: '700.HK' })).toBe(true);
    expect(provider.accepts({ venue: 'longbridge', symbol: 'BTCUSDT' })).toBe(false);
    expect(typeof provider.news).toBe('function');
    expect(typeof provider.profile).toBe('function');
  });

  it('卸载时撤销全部注册', () => {
    const { ctx, manifests, disposers } = host();
    apply(ctx);
    expect(disposers).toHaveLength(1);
    for (const dispose of disposers) dispose();
    expect(manifests).toEqual([]);
  });

  it('没有 ctx.inject 时不抛(宿主启动链不被拖下去)', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => apply({} as never)).not.toThrow();
  });

  it('最小 ctx 下 apply 不抛', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    apply({
      inject(_deps: readonly string[], fn: (injected: InjectedCtxLike) => void) {
        fn({ get: () => undefined, effect: (callback: () => (() => void) | void) => { callback(); } });
      },
      effect: (callback: () => (() => void) | void) => { callback(); },
      invest: { provideVenues: () => () => {} },
    } as never);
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
