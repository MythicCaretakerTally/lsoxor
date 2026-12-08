// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 相关 ETF tab。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { DetailContext, InvestDataApi } from 'dsh-invest/client/service';
import { RelatedEtfsTab } from '../../../src/client/detail-tabs/related-etfs.tsx';
import { createLocaleSource, DICT_EN } from '../../../src/client/i18n.ts';
import { flush, mount, settle, type Mounted } from '../helpers/kit.ts';

/** 测试夹具：按 id 补齐详情 target 的结构字段。 */
function targetOf(instrumentId: string) {
  const [venue = '', ...rest] = instrumentId.split(':');
  return { instrumentId, venue, ticker: rest.join(':') };
}


let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function fakeData(payload: unknown) {
  const calls: Array<{ id: string; params: unknown }> = [];
  const subscribe = (id: string, params: unknown, onData: (frame: unknown) => void, _onError?: unknown, onStatus?: (status: string) => void) => {
    calls.push({ id, params });
    onStatus?.('live');
    onData({ data: payload, asOf: 1 });
    return () => {};
  };
  const api = {
    subscribe,
    scene: { subscribe, refresh: vi.fn(), peek: () => undefined },
    refresh: vi.fn(),
    peek: () => undefined,
    status: () => 'live',
  } as unknown as InvestDataApi;
  return { api, calls };
}

function tab(data: InvestDataApi, open = vi.fn()) {
  return createElement(RelatedEtfsTab, {
    ctx: { target: targetOf('eastmoney.index:000300'), openSymbol: open } as unknown as DetailContext,
    deps: { data, localeSource: createLocaleSource() },
  });
}

describe('market:related-etfs', () => {
  it('按指数订阅，点 ETF 用对应交易所 venue', async () => {
    const fake = fakeData({
      index: '000300',
      rows: [
        { code: '510300', name: '华泰柏瑞沪深300ETF', shortName: '沪深300ETF', market: 'sh' },
        { code: '159919', name: '嘉实沪深300ETF', shortName: '300ETF', market: 'sz' },
      ],
    });
    const open = vi.fn();
    mounted = mount(tab(fake.api, open));
    await settle();
    expect(fake.calls[0]).toEqual({ id: 'instrument:tracking-fund', params: { index: '000300' } });
    expect(mounted.text()).toContain('沪深300ETF');
    await flush(() => {
      (mounted!.queryAll('.dsh-invest-market-board-row')[1] as HTMLElement | undefined)?.click();
    });
    expect(open).toHaveBeenCalledWith({ venue: 'eastmoney.sz.etf', ticker: '159919' });
  });

  it('空列表显示空态', async () => {
    mounted = mount(tab(fakeData({ index: '000001', rows: [] }).api));
    await settle();
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
  });
});
