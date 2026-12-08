// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 跨资产条：六格各自订阅场景；一格失败不拖垮其他格。
 *
 * @module dsh-invest-market/tests/client/modules/cross-asset
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { CrossAssetStrip } from '../../../src/client/components/modules/cross-asset.tsx';
import { createLocaleSource, DICT_EN } from '../../../src/client/i18n.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';
import { framesData } from '../helpers/data.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function quote(id: string, price: number, previousClose: number, change: number) {
  return {
    id,
    price,
    previousClose,
    change,
    changePct: (change / previousClose) * 100,
    marketTime: '2026-12-08',
  };
}

function mountStrip(options: { readonly errors?: Record<string, unknown> } = {}): {
  readonly view: Mounted;
  readonly callsOf: (id: string) => number;
} {
  const fake = framesData({
    'market:cross-asset:vix': quote('vix', 18.23, 17.8, 0.43),
    'market:cross-asset:dxy': quote('dxy', 99.12, 98.9, 0.22),
    'market:cross-asset:us10y': quote('us10y', 4.12, 4.09, 0.03),
    'market:cross-asset:wti': quote('wti', 68.4, 69.1, -0.7),
    'market:cross-asset:brent': quote('brent', 72.3, 72.9, -0.6),
    'market:cross-asset:gold': quote('gold', 3795.42, 3796.6, -1.18),
  }, options.errors === undefined ? {} : { errors: options.errors });
  const view = mount(createElement(CrossAssetStrip, {
    data: fake.api,
    nonce: 0,
    localeSource: createLocaleSource(),
  }));
  return { view, callsOf: fake.callsOf };
}

describe('CrossAssetStrip', () => {
  it('六格都在：VIX / 美元指数 / 10Y / WTI / 布伦特 / 黄金', async () => {
    const { view } = mountStrip();
    mounted = view;
    await flush();
    expect(view.queryAll('.dsh-invest-market-cross-asset-cell')).toHaveLength(6);
    expect(view.text()).toContain('VIX');
    expect(view.text()).toContain('18.23');
    expect(view.text()).toContain('Dollar index');
    expect(view.text()).toContain('99.12');
    // 美债 10Y：收益率带 %，变化按百分点显示。
    expect(view.text()).toContain('4.12%');
    expect(view.text()).toContain('+0.03pp');
    expect(view.text()).toContain('WTI crude');
    expect(view.text()).toContain('COMEX gold');
  });

  it('新浪四格带各自的 asset 参数，VIX / 10Y 不带', async () => {
    const calls: Array<{ id: string; params: unknown }> = [];
    const frames: Record<string, unknown> = {
      'market:cross-asset:dxy': quote('dxy', 99.12, 98.9, 0.22),
      'market:cross-asset:wti': quote('wti', 68.4, 69.1, -0.7),
    };
    const subscribe = (id: string, params: unknown, onData: (frame: unknown) => void, _onError?: unknown, onStatus?: (status: string) => void) => {
      calls.push({ id, params });
      onStatus?.('live');
      onData({ data: frames[id] ?? null, asOf: 1 });
      return () => {};
    };
    const api = {
      subscribe,
      scene: { subscribe, refresh: () => undefined, peek: () => undefined },
      refresh: () => undefined,
      peek: () => undefined,
      status: () => 'live',
    } as unknown as Parameters<typeof CrossAssetStrip>[0]['data'];
    mounted = mount(createElement(CrossAssetStrip, {
      data: api,
      nonce: 0,
      localeSource: createLocaleSource(),
    }));
    await flush();
    expect(calls).toEqual(expect.arrayContaining([
      { id: 'market:cross-asset:dxy', params: { asset: 'dxy' } },
      { id: 'market:cross-asset:wti', params: { asset: 'wti' } },
      { id: 'market:cross-asset:brent', params: { asset: 'brent' } },
      { id: 'market:cross-asset:gold', params: { asset: 'gold' } },
      { id: 'market:cross-asset:vix', params: {} },
      { id: 'market:cross-asset:us10y', params: {} },
    ]));
    expect(calls).toHaveLength(6);
  });

  it('一格失败只把那一格画成可重试，其他格照常出数', async () => {
    const { view, callsOf } = mountStrip({
      errors: { 'market:cross-asset:vix': { code: 'upstream-error', message: 'boom' } },
    });
    mounted = view;
    await flush();
    const vix = view.query('[data-asset="vix"]') ?? view.query('.dsh-invest-market-cross-asset-cell.is-error');
    expect(vix).not.toBeNull();
    expect(view.query('.dsh-invest-market-cross-asset-cell.is-error')?.getAttribute('aria-label'))
      .toContain(DICT_EN['state.retry']);
    expect(view.text()).toContain('99.12');
    const before = callsOf('market:cross-asset:vix');
    await flush(() => {
      (view.query('.dsh-invest-market-cross-asset-cell.is-error') as HTMLElement | null)?.click();
    });
    expect(callsOf('market:cross-asset:vix')).toBeGreaterThan(before);
  });
});
