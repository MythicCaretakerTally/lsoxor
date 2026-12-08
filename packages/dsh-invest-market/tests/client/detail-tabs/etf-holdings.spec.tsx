/**
 * ETF 持仓 tab：A 股/美股的 source 由 instrument:etf-holdings 场景选，权重与点行。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { DetailContext, InvestDataApi } from 'dsh-invest/client/service';
import { EtfHoldingsTab } from '../../../src/client/detail-tabs/etf-holdings.tsx';
import { createLocaleSource, DICT_EN } from '../../../src/client/i18n.ts';
import { etfHoldingsOf } from '../../../src/client/instrument-link.ts';
import { flush, mount, settle, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function fakeData(payload: unknown) {
  const calls: Array<{ id: string; params: unknown }> = [];
  const sceneCalls: Array<{ id: string; params: unknown }> = [];
  const api = {
    subscribe(id: string, params: unknown, onData: (frame: unknown) => void, _onError?: unknown, onStatus?: (status: string) => void) {
      calls.push({ id, params });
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

function tab(data: InvestDataApi, instrumentId: string, open = vi.fn()) {
  return createElement(EtfHoldingsTab, {
    ctx: {
      target: (() => {
        const at = instrumentId.indexOf(':');
        return { instrumentId, venue: at < 0 ? '' : instrumentId.slice(0, at), ticker: at < 0 ? instrumentId : instrumentId.slice(at + 1) };
      })(),
      openSymbol: open,
    } as unknown as DetailContext,
    deps: { data, localeSource: createLocaleSource() },
  });
}

describe('etfHoldingsOf', () => {
  it('只返回市场与代码，不再挑数据源；股票不算 ETF', () => {
    // venue 原样透传（场景只把市场与代码交给选源器）。
    expect(etfHoldingsOf({ venue: 'eastmoney.sh.etf', ticker: '510050' }))
      .toEqual({ market: 'cn', ticker: '510050', venue: 'eastmoney.sh.etf' });
    expect(etfHoldingsOf({ venue: 'sse', ticker: '510050' }))
      .toEqual({ market: 'cn', ticker: '510050', venue: 'sse' });
    // 腾讯的 ETF 可以是带前缀的写法。
    expect(etfHoldingsOf({ venue: 'tencent', ticker: 'sh510300' }))
      .toEqual({ market: 'cn', ticker: '510300', venue: 'tencent' });
    expect(etfHoldingsOf({ venue: 'tencent', ticker: '159919' }))
      .toEqual({ market: 'cn', ticker: '159919', venue: 'tencent' });
    expect(etfHoldingsOf({ venue: 'fmp', ticker: 'SPY' }))
      .toEqual({ market: 'us', ticker: 'SPY', venue: 'fmp' });
    expect(etfHoldingsOf({ venue: 'eastmoney.sh.stock', ticker: '600519' })).toBeUndefined();
    expect(etfHoldingsOf({ venue: 'longbridge', ticker: '0700.HK' })).toBeUndefined();
  });
});

describe('market:etf-holdings', () => {
  it('A 股 ETF 订阅天天基金并显示权重/点击', async () => {
    const fake = fakeData({
      venue: 'eastmoney.sh.etf', ticker: '510050', asOf: '2026-09-30',
      rows: [{ code: '600519', name: '贵州茅台', weightPercent: 9.12 }],
    });
    const open = vi.fn();
    mounted = mount(tab(fake.api, 'eastmoney.sh.etf:510050', open));
    await settle();
    expect(fake.sceneCalls[0]).toMatchObject({
      id: 'instrument:etf-holdings',
      params: { market: 'cn', venue: 'eastmoney.sh.etf', ticker: '510050' },
    });
    expect(fake.sceneCalls.map((one) => one.id)).not.toContain('eastmoney:etf-holdings');
    expect(fake.sceneCalls.map((one) => one.id)).toContain('instrument:constituent-quotes');
    expect(mounted.text()).toContain('9.12%');
    expect(mounted.query('.dsh-invest-market-constituent-column-price')).not.toBeNull();
    await flush(() => {
      (mounted!.query('[data-testid="market-constituent"]') as HTMLElement | null)?.click();
    });
    expect(open).toHaveBeenCalledWith({ venue: 'tencent', ticker: 'sh600519' });
  });

  it('FMP ETF 用 ticker 参数，点美股行走 FMP 详情', async () => {
    const fake = fakeData({ ticker: 'SPY', rows: [{ code: 'AAPL', name: 'Apple', weightPercent: 7.1 }] });
    const open = vi.fn();
    mounted = mount(tab(fake.api, 'fmp:SPY', open));
    await settle();
    expect(fake.sceneCalls[0]).toMatchObject({
      id: 'instrument:etf-holdings',
      params: { market: 'us', venue: 'fmp', ticker: 'SPY' },
    });
    expect(fake.calls).toEqual([]);
    expect(mounted.text()).toContain('Apple');
    expect(mounted.text()).toContain('7.10%');
    expect(mounted.query('.dsh-invest-market-constituent-column-price')).toBeNull();
    await flush(() => {
      (mounted!.query('[data-testid="market-constituent"]') as HTMLElement | null)?.click();
    });
    expect(open).toHaveBeenCalledWith({ venue: 'fmp', ticker: 'AAPL' });
  });

  it('空持仓显示空态', async () => {
    mounted = mount(tab(fakeData({ ticker: 'SPY', rows: [] }).api, 'fmp:SPY'));
    await settle();
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
  });
});
