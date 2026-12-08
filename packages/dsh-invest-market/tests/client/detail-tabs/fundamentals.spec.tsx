// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 个股「基本面」tab：订阅理杏仁的 `lixinger:company-fundamental`。
 *
 * @module tests/detail-tabs/fundamentals
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { DetailContext, InvestDataApi } from 'dsh-invest/client/service';
import { FundamentalsTab } from '../../../src/client/detail-tabs/fundamentals.tsx';
import { createLocaleSource } from '../../../src/client/i18n.ts';
import { mount, settle, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 造一个按 id 回一帧的数据面；`extras` 按 dataset id 覆盖默认载荷。 */
function fakeData(payload: unknown, extras: Record<string, unknown> = {}) {
  const calls: Array<{ id: string; params: unknown }> = [];
  const subscribe = (
    id: string,
    params: unknown,
    onData: (frame: unknown) => void,
    _onError?: unknown,
    onStatus?: (status: string) => void,
  ) => {
    calls.push({ id, params });
    onStatus?.('live');
    const data = extras[id] ?? payload;
    onData({ data, asOf: 1 });
    return () => {};
  };
  const api = {
    subscribe,
    refresh: vi.fn(),
    peek: () => undefined,
    status: () => 'live',
    // 场景面与 dataset 面共用同一套载荷表：tab 只认 id。
    scene: { subscribe, refresh: vi.fn(), peek: () => undefined },
  } as unknown as InvestDataApi;
  return { api, calls };
}

/** 挂 tab；`instrumentId` 默认是一只有效的 A 股个股。 */
function tab(data: InvestDataApi, instrumentId = 'tencent:600519') {
  return createElement(FundamentalsTab, {
    ctx: {
      target: (() => {
        const at = instrumentId.indexOf(':');
        return { instrumentId, venue: at < 0 ? '' : instrumentId.slice(0, at), ticker: at < 0 ? instrumentId : instrumentId.slice(at + 1) };
      })(),
    } as unknown as DetailContext,
    deps: { data, localeSource: createLocaleSource() },
  });
}

describe('market:fundamentals', () => {
  it('按 ticker 订阅理杏仁，显示 PE/PB/股息率与 10 年分位', async () => {
    const fake = fakeData({
      ticker: '600519',
      name: '贵州茅台',
      fsTableType: 'non_financial',
      asOf: '2026-11-20',
      peTtm: 22.61,
      peTtmPercentile10y: 19.85,
      pb: 6.85,
      pbPercentile10y: 9.31,
      psTtm: 10.65,
      dividendYieldPercent: 3.5,
      dividendYieldPercentile10y: 81.96,
      marketCap: 1857308738685.75,
    });
    mounted = mount(tab(fake.api));
    await settle();

    expect(fake.calls[0]).toEqual({
      id: 'instrument:company-fundamental',
      params: { market: 'cn', ticker: '600519' },
    });
    expect(mounted.text()).toContain('22.61');
    expect(mounted.text()).toContain('19.85%');
    expect(mounted.text()).toContain('6.85');
    expect(mounted.text()).toContain('9.31%');
    expect(mounted.text()).toContain('3.50%');
    expect(mounted.text()).toContain('2026-11-20');
  });

  it('年报指标表：最近 5 期，金额按亿/万显示', async () => {
    const fake = fakeData(
      { ticker: '600519', peTtm: 22.61 },
      {
        'instrument:financials': {
          ticker: '600519',
          rows: [
            { period: '2025-12-31', revenue: 172054171891, netProfit: 82320067102, roePercent: 32.53 },
            { period: '2024-12-31', revenue: 174144069958, netProfit: 86228146422, roePercent: 36.02 },
          ],
        },
      },
    );
    mounted = mount(tab(fake.api));
    await settle();
    expect(fake.calls.map((one) => one.id)).toContain('instrument:financials');
    const text = mounted.text();
    expect(text).toContain('2025-12-31');
    expect(text).toContain('172.05B');
    expect(text).toContain('82.32B');
    expect(text).toContain('32.53%');
  });

  it('分红与股本变动各一张小表', async () => {
    const fake = fakeData(
      { market: 'cn', ticker: '600519', peTtm: 22.61 },
      {
        'instrument:dividend': {
          market: 'cn',
          ticker: '600519',
          rows: [
            { date: '2025-06-20', dividendPerShare: 23.8, exDate: '2025-06-26' },
            { date: '2024-06-19', content: '末期息HKD 5.30' },
          ],
        },
        'instrument:company-equity-change': {
          market: 'cn',
          ticker: '600519',
          rows: [{ date: '2026-06-30', totalShares: 1250081601, changeReason: '定期报告' }],
        },
      },
    );
    mounted = mount(tab(fake.api));
    await settle();
    const text = mounted.text();
    expect(text).toContain('Dividends');
    expect(text).toContain('23.800');
    expect(text).toContain('2025-06-26');
    // 港股那种只有说明的记录显示原文。
    expect(text).toContain('末期息HKD 5.30');
    expect(text).toContain('Share capital');
    expect(text).toContain('1.25B');
    expect(text).toContain('定期报告');
  });

  it('tencent:sh600519 也能取到同一个 ticker', async () => {
    const fake = fakeData({ ticker: '600519' });
    mounted = mount(tab(fake.api, 'tencent:sh600519'));
    await settle();
    expect(fake.calls[0]?.params).toEqual({ market: 'cn', ticker: '600519' });
  });

  it('港股走 hk（长桥 700.HK），美股走 us（FMP）', async () => {
    const hk = fakeData({ market: 'hk', ticker: '00700' });
    mounted = mount(tab(hk.api, 'longbridge:700.HK'));
    await settle();
    expect(hk.calls[0]).toEqual({
      id: 'instrument:company-fundamental',
      params: { market: 'hk', ticker: '700' },
    });

    const us = fakeData({ market: 'us', ticker: 'AAPL' });
    mounted = mount(tab(us.api, 'fmp:stock:AAPL'));
    await settle();
    expect(us.calls[0]).toEqual({
      id: 'instrument:company-fundamental',
      params: { market: 'us', ticker: 'AAPL' },
    });
  });

  it('不是个股时不订阅，直接说清楚', async () => {
    const fake = fakeData({ ticker: '600519' });
    mounted = mount(tab(fake.api, 'eastmoney.index:000300'));
    await settle();
    expect(fake.calls).toHaveLength(0);
    expect(mounted.text()).toContain('No company data for this instrument');
  });
});
