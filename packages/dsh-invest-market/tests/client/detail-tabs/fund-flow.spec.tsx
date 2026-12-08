// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 资金流 tab：summary、表格与空态。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { DetailContext, InvestDataApi } from 'dsh-invest/client/service';
import { FundFlowTab } from '../../../src/client/detail-tabs/fund-flow.tsx';
import { createLocaleSource, DICT_EN } from '../../../src/client/i18n.ts';
import { mount, settle, type Mounted } from '../helpers/kit.ts';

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
  return createElement(FundFlowTab, {
    ctx: { target: { instrumentId: 'tencent:600519', venue: 'tencent', ticker: '600519' }, openSymbol: vi.fn() } as unknown as DetailContext,
    deps: { data, localeSource: createLocaleSource() },
  });
}

describe('market:fund-flow', () => {
  it('渲染 summary 与日表', async () => {
    const fake = fakeData({
      venue: 'eastmoney.sh.stock',
      ticker: '600519',
      summary: { date: '2026-11-19', mainNet: 26182688, mainPct: 0.42 },
      points: [
        { date: '2026-11-19', mainNet: 26182688, mainPct: 0.42, superLargeNet: 22989584 },
      ],
    });
    mounted = mount(tab(fake.api));
    await settle();
    expect(fake.calls[0]).toEqual({
      id: 'instrument:stock-fund-flow',
      params: { venue: 'tencent', ticker: '600519', days: 20 },
    });
    expect(mounted.text()).toContain(DICT_EN['fundFlow.latest']);
    expect(mounted.text()).toContain('0.42%');
    expect(mounted.text()).toContain('2026-11-19');
  });

  it('空态有说明', async () => {
    mounted = mount(tab(fakeData({ venue: 'eastmoney.sh.stock', ticker: '600519', points: [] }).api));
    await settle();
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
  });
});
