// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 期权链 tab。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { DetailContext, InvestDataApi } from 'dsh-invest/client/service';
import { OptionsTab } from '../../../src/client/detail-tabs/options.tsx';
import { createLocaleSource } from '../../../src/client/i18n.ts';
import { mount, settle, type Mounted } from '../helpers/kit.ts';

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

function tab(data: InvestDataApi) {
  return createElement(OptionsTab, {
    ctx: { target: targetOf('eastmoney.sh.etf:510050') } as unknown as DetailContext,
    deps: { data, localeSource: createLocaleSource() },
  });
}

describe('market:options', () => {
  it('按 ETF 订阅并显示 call/put', async () => {
    const fake = fakeData({
      underlying: '510050', month: '2026-11',
      rows: [
        {
          code: '1', name: 'CALL-2650', type: 'call', strike: 2.65, last: 0.19, changePct: 1.2,
          openInterest: 1006, delta: 0.5123, ivPct: 10.67,
        },
        { code: '3', name: 'PUT-2650', type: 'put', strike: 2.65, last: 0.2, changePct: -2.3, openInterest: 900 },
      ],
    });
    mounted = mount(tab(fake.api));
    await settle();
    expect(fake.calls[0]).toEqual({ id: 'instrument:option-chain', params: { underlying: '510050' } });
    expect(mounted.text()).toContain('CALL-2650');
    expect(mounted.text()).toContain('PUT-2650');
    expect(mounted.text()).toContain('1.20%');
    // 希腊字母与 IV 同一行;缺值时是占位符,不是 0。
    expect(mounted.text()).toContain('Delta');
    expect(mounted.text()).toContain('0.5123');
    expect(mounted.text()).toContain('10.67%');
  });
});
