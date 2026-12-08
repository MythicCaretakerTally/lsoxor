// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 全球指数报价 tab：订阅 market:world-indices 场景，按模板给「有图/无图」说明。
 *
 * @module dsh-invest-market/tests/client/detail-tabs/world-quote
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { DetailContext, InvestDataApi } from 'dsh-invest/client/service';
import { WorldQuoteTab } from '../../../src/client/detail-tabs/world-quote.tsx';
import { createLocaleSource, DICT_EN } from '../../../src/client/i18n.ts';
import { mount, settle, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 固定载荷的 data 替身，分别记录 dataset 与场景订阅。 */
function fakeData(payload: unknown): {
  readonly api: InvestDataApi;
  readonly calls: Array<{ id: string }>;
  readonly sceneCalls: Array<{ id: string; params: unknown }>;
} {
  const calls: Array<{ id: string }> = [];
  const sceneCalls: Array<{ id: string; params: unknown }> = [];
  const api = {
    subscribe(id: string, _params: unknown, onData: (frame: unknown) => void, _onError?: unknown, onStatus?: (status: string) => void) {
      calls.push({ id });
      onStatus?.('live');
      onData({ data: payload, asOf: 1 });
      return () => {};
    },
    refresh: vi.fn(),
    peek: () => undefined,
    status: () => 'live',
    scene: {
      subscribe(id: string, params: unknown, onData: (frame: unknown) => void, _onError?: unknown, onStatus?: (status: string) => void) {
        sceneCalls.push({ id, params });
        onStatus?.('live');
        onData({ data: payload, asOf: 1 });
        return () => {};
      },
      refresh: vi.fn(),
      peek: () => undefined,
    },
  } as unknown as InvestDataApi;
  return { api, calls, sceneCalls };
}

/** 挂 tab。 */
function tab(data: InvestDataApi, target: { readonly venue: string; readonly ticker: string }, template: string): ReturnType<typeof createElement> {
  return createElement(WorldQuoteTab, {
    ctx: { target, template } as unknown as DetailContext,
    deps: { data, localeSource: createLocaleSource() },
  });
}

const PAYLOAD = {
  quotes: [{ id: 'hsi', price: 22410.8, change: -430.8, changePct: -1.89, previousClose: 22841.6, open: 22800, high: 22900, low: 22300 }],
  unavailable: [],
};

describe('market:world-quote', () => {
  it('tencent.index 的指数页：订阅 market:world-indices 场景，显示报价并说明两段来源', async () => {
    const fake = fakeData(PAYLOAD);
    mounted = mount(tab(fake.api, { venue: 'tencent.index.world', ticker: 'hkHSI' }, 'market:index'));
    await settle();
    expect(fake.sceneCalls[0]).toEqual({ id: 'market:world-indices', params: {} });
    expect(fake.calls).toEqual([]);
    expect(mounted.text()).toContain('22,410.8');
    expect(mounted.text()).toContain('-1.89%');
    expect(mounted.text()).toContain(DICT_EN['globalQuote.worldSource']);
  });

  it('quote-only 页：说清没有可用的 K 线', async () => {
    const nikkei = { ...PAYLOAD, quotes: [{ ...PAYLOAD.quotes[0]!, id: 'nikkei', price: 44946.64 }] };
    mounted = mount(tab(fakeData(nikkei).api, { venue: 'sina.world-indices', ticker: 'nikkei' }, 'market:quote'));
    await settle();
    expect(mounted.text()).toContain(DICT_EN['globalQuote.worldNoChart']);
  });

  it('不是全球指数时不画', async () => {
    mounted = mount(tab(fakeData(PAYLOAD).api, { venue: 'sina', ticker: 'hk:00700' }, 'market:quote'));
    await settle();
    expect(mounted.text()).toContain(DICT_EN['globalQuote.notGlobal']);
  });
});
