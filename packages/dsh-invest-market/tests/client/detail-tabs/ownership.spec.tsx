// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 资金与股东 tab：五段独立状态；股东户数走场景，其余四段走 bundle。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { DetailContext, InvestDataApi } from 'dsh-invest/client/service';
import { OwnershipTab } from '../../../src/client/detail-tabs/ownership.tsx';
import { createLocaleSource, DICT_EN } from '../../../src/client/i18n.ts';
import { mount, settle, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const PAYLOAD = {
  venue: 'eastmoney.sh.stock',
  ticker: '600519',
  sections: {
    dragonTiger: { status: 'ready', rows: [{ date: '2026-11-18', reason: '日涨幅偏离值达7%', netBuy: 12345678 }] },
    margin: { status: 'ready', rows: [{ date: '2026-11-19', financingBalance: 1000000, totalBalance: 1200000 }] },
    holders: { status: 'ready', rows: [{ date: '2026-09-30', holderNum: 999999, changeRatio: 9.9 }] },
    dividends: { status: 'empty', rows: [] },
    blockTrades: { status: 'error', rows: [], message: 'boom' },
  },
};

const HOLDERS = {
  ticker: '600519',
  rows: [{ date: '2026-09-30', holderNum: 120000, changeRatio: -3.2 }],
};

/** 固定载荷的 data 替身；bundle 与场景各记一条。 */
function fakeData(payloads: Record<string, unknown>) {
  const calls: Array<{ id: string; params: unknown }> = [];
  const sceneCalls: Array<{ id: string; params: unknown }> = [];
  const recorder = (log: Array<{ id: string; params: unknown }>) =>
    (id: string, params: unknown, onData: (frame: unknown) => void, _onError?: unknown, onStatus?: (status: string) => void) => {
      log.push({ id, params });
      onStatus?.('live');
      onData({ data: payloads[id] ?? null, asOf: 1 });
      return () => {};
    };
  const api = {
    subscribe: recorder(calls),
    refresh: vi.fn(),
    peek: () => undefined,
    status: () => 'live',
    scene: { subscribe: recorder(sceneCalls), refresh: vi.fn(), peek: () => undefined },
  } as unknown as InvestDataApi;
  return { api, calls, sceneCalls };
}

function tab(data: InvestDataApi) {
  return createElement(OwnershipTab, {
    ctx: { target: { instrumentId: 'tencent:600519', venue: 'tencent', ticker: '600519' } } as unknown as DetailContext,
    deps: { data, localeSource: createLocaleSource() },
  });
}

describe('market:ownership', () => {
  it('五段标题都在；单段 error/empty 各有文案', async () => {
    const fake = fakeData({
      'instrument:stock-ownership': PAYLOAD,
      'instrument:shareholder-count': HOLDERS,
    });
    mounted = mount(tab(fake.api));
    await settle();
    expect(fake.sceneCalls[0]?.id).toBe('instrument:stock-ownership');
    expect(fake.sceneCalls[1]).toMatchObject({
      id: 'instrument:shareholder-count',
      params: { market: 'cn', venue: 'tencent', ticker: '600519' },
    });
    expect(mounted.text()).toContain(DICT_EN['ownership.dragon']);
    expect(mounted.text()).toContain(DICT_EN['ownership.margin']);
    expect(mounted.text()).toContain(DICT_EN['ownership.holders']);
    expect(mounted.text()).toContain(DICT_EN['ownership.dividends']);
    expect(mounted.text()).toContain(DICT_EN['ownership.block']);
    expect(mounted.text()).toContain('120,000');
    expect(mounted.text()).toContain('-3.20%');
    expect(mounted.text()).toContain(DICT_EN['ownership.sectionError']);
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
  });
});
