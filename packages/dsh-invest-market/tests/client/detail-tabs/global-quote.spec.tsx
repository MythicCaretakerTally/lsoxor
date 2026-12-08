// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 全球资产 quote-only tab。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { DetailContext, InvestDataApi } from 'dsh-invest/client/service';
import { GlobalQuoteTab } from '../../../src/client/detail-tabs/global-quote.tsx';
import { createLocaleSource, DICT_EN } from '../../../src/client/i18n.ts';
import { mount, settle, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function fakeData(payload: unknown) {
  const calls: Array<{ id: string; params: unknown }> = [];
  const sceneCalls: Array<{ id: string; params: unknown }> = [];
  const recorder = (log: Array<{ id: string; params: unknown }>) =>
    (id: string, params: unknown, onData: (frame: unknown) => void, _onError?: unknown, onStatus?: (status: string) => void) => {
      log.push({ id, params });
      onStatus?.('live');
      onData({ data: payload, asOf: 1 });
      return () => {};
    };
  const subscribe = recorder(calls);
  const subscribeScene = recorder(sceneCalls);
  const api = {
    subscribe,
    refresh: vi.fn(),
    peek: () => undefined,
    status: () => 'live',
    scene: { subscribe: subscribeScene, refresh: vi.fn(), peek: () => undefined },
  } as unknown as InvestDataApi;
  return { api, calls, sceneCalls };
}

function tab(data: InvestDataApi) {
  return createElement(GlobalQuoteTab, {
    ctx: { target: { venue: 'sina-global', ticker: 'kospi' } } as unknown as DetailContext,
    deps: { data, localeSource: createLocaleSource() },
  });
}

describe('market:global-quote', () => {
  it('从 market:global 选一条并显示报价', async () => {
    const fake = fakeData({
      quotes: [{ id: 'kospi', price: 5067.44, change: 98.96, changePct: 1.99, previousClose: 4968.48 }],
    });
    mounted = mount(tab(fake.api));
    await settle();
    expect(fake.sceneCalls[0]).toEqual({ id: 'market:global', params: {} });
    expect(fake.calls).toEqual([]);
    expect(mounted.text()).toContain('5,067.44');
    expect(mounted.text()).toContain('1.99%');
  });

  it('缺这条报价显示空态', async () => {
    mounted = mount(tab(fakeData({ quotes: [] }).api));
    await settle();
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
  });
});
