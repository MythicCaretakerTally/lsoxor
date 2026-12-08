// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 指数估值 tab：一个场景、两种载荷（富字段 / 官方），按字段存在绘制。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { DetailContext, InvestDataApi } from 'dsh-invest/client/service';
import { IndexValuationTab } from '../../../src/client/detail-tabs/index-valuation.tsx';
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

/** 数据面替身：场景入口单独记账，dataset 入口不该被这条 tab 用到。 */
function fakeData(payload: unknown) {
  const calls: Array<{ id: string; params: unknown }> = [];
  const datasetCalls: string[] = [];
  const subscribe = (id: string, params: unknown, onData: (frame: unknown) => void, _onError?: unknown, onStatus?: (status: string) => void) => {
    calls.push({ id, params });
    onStatus?.('live');
    onData({ data: payload, asOf: 1 });
    return () => {};
  };
  const api = {
    subscribe(id: string) { datasetCalls.push(id); return () => {}; },
    refresh: vi.fn(),
    peek: () => undefined,
    status: () => 'live',
    scene: { subscribe, refresh: vi.fn(), peek: () => undefined },
  } as unknown as InvestDataApi;
  return { api, calls, datasetCalls };
}

function tab(data: InvestDataApi) {
  return createElement(IndexValuationTab, {
    ctx: { target: targetOf('eastmoney.index:000300') } as unknown as DetailContext,
    deps: { data, localeSource: createLocaleSource() },
  });
}

describe('market:index-valuation', () => {
  it('走场景：市场 + 指数作为参数，不直连 dataset', async () => {
    const fake = fakeData({ market: 'cn', index: '000300' });
    mounted = mount(tab(fake.api));
    await settle();
    expect(fake.calls[0]).toEqual({ id: 'market:index-valuation', params: { market: 'cn', index: '000300' } });
    expect(fake.datasetCalls).toEqual([]);
  });

  it('官方文件载荷：PE1/PE2 与两档股息率', async () => {
    const fake = fakeData({
      market: 'cn', index: '000300', asOf: '2026-11-19',
      peTotal: 13.77, peCalculation: 15, dividendYieldTotalPercent: 3.04, dividendYieldCalculationPercent: 2.73,
    });
    mounted = mount(tab(fake.api));
    await settle();
    expect(mounted.text()).toContain('13.77');
    expect(mounted.text()).toContain('15.00');
    expect(mounted.text()).toContain('3.04%');
    expect(mounted.text()).toContain('2.73%');
    expect(mounted.text()).toContain('2026-11-19');
  });

  it('富字段载荷：PE-TTM/10 年分位/PB/市值', async () => {
    const fake = fakeData({
      market: 'cn', index: '000300', asOf: '2026-11-20',
      peTtm: 13.53, peTtmPercentile10y: 67.34, pb: 1.34, pbPercentile10y: 21.42,
      dividendYieldPercent: 2.97, dividendYieldPercentile10y: 69.11, marketCap: 64_701_742_815_683.89,
    });
    mounted = mount(tab(fake.api));
    await settle();
    expect(mounted.text()).toContain('13.53');
    expect(mounted.text()).toContain('67.34%');
    expect(mounted.text()).toContain('1.34');
    expect(mounted.text()).toContain('21.42%');
    expect(mounted.text()).toContain('2.97%');
    expect(mounted.text()).toContain('2026-11-20');
  });

  it('一格都没有时给空提示，而不是一排破折号', async () => {
    const fake = fakeData({ market: 'cn', index: '000300' });
    mounted = mount(tab(fake.api));
    await settle();
    expect(mounted.text()).toContain('No valuation data for this index.');
  });
});
