// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 指数详情页的 facts：今开 / 最高 / 最低 / 昨收 / 成交额。
 *
 * @module dsh-invest-market/tests/client/detail-tabs/index-facts
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { DetailContext, InvestDataApi } from 'dsh-invest/client/service';
import { IndexFacts } from '../../../src/client/detail-tabs/index-facts.tsx';
import { createLocaleSource, DICT_EN } from '../../../src/client/i18n.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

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

const PAYLOAD = {
  marketStatus: 'closed',
  quotes: [{
    id: 'sse', ticker: 'sh000001', price: 3533.79, previousClose: 3578,
    open: 3570, high: 3580, low: 3520, change: -44.21, changePct: -1.23,
    amount: 650_000_000_000, marketTime: '2026-11-20 15:00:00',
  }],
  unavailable: [],
};

/** 挂 facts。 */
function facts(instrumentId: string, template = 'index'): { view: Mounted; calls: string[] } {
  const calls: string[] = [];
  const subscribe = (id: string, _params: unknown, onData: (frame: unknown) => void, _onError?: unknown, onStatus?: (status: string) => void) => {
    calls.push(id);
    onStatus?.('live');
    onData({ data: PAYLOAD, asOf: 1 });
    return () => {};
  };
  const api = {
    subscribe() { return () => {}; },
    refresh: vi.fn(),
    peek: () => undefined,
    status: () => 'live',
    scene: { subscribe, refresh: vi.fn(), peek: () => undefined },
  } as unknown as InvestDataApi;
  const view = mount(createElement(IndexFacts, {
    ctx: { target: targetOf(instrumentId), template } as unknown as DetailContext,
    data: api,
    localeSource: createLocaleSource(),
  }));
  return { view, calls };
}

describe('IndexFacts', () => {
  it('指数页补上五格：今开 / 最高 / 最低 / 昨收 / 成交额', async () => {
    const { view, calls } = facts('tencent.index:sh000001');
    mounted = view;
    await flush();
    expect(calls).toEqual(['market:a-share-indices']);
    expect(view.text()).toContain(DICT_EN['globalQuote.open']);
    expect(view.text()).toContain('3,570.00');
    expect(view.text()).toContain('3,580.00');
    expect(view.text()).toContain('3,520.00');
    expect(view.text()).toContain('3,578.00');
    expect(view.text()).toContain(DICT_EN['globalQuote.amount']);
    expect(view.text()).toContain('650.00B');
  });

  it('非指数或非 index 模板不订阅、不画', async () => {
    const { view, calls } = facts('eastmoney.sh.etf:510300', 'etf');
    mounted = view;
    await flush();
    expect(calls).toEqual([]);
    expect(view.text()).toBe('');
  });
});
