/**
 * 详情页「分时」tab 的浏览器半行为。
 *
 * 断言的是**状态里的可读文本与订阅时机**：加载中 / 今日暂无分时 / 分时不可用 + 重试
 * 各有自己的话；隐藏时不订阅（否则 tab 没选中也在按 30s 打上游）。画线本身只断言
 * 三条元素在（价格线 / 均价线 / 昨收虚线），不比较像素。
 *
 * @module tests/client/intraday-tab
 */

import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DatasetEvent,
  DetailContext,
  InvestDataApi,
} from 'dsh-invest/client/service';
import { INTRADAY_TAB_ID, IntradayTab, registerIntradayTab } from '../../src/client/intraday-tab.tsx';
import { SYMBOL_TRENDS_DATASET, type SymbolTrendPayload } from '../../src/shared/trends.ts';

const mounted: Array<{ root: Root; container: HTMLElement }> = [];

afterEach(() => {
  act(() => {
    for (const { root } of mounted) root.unmount();
  });
  for (const { container } of mounted) container.remove();
  mounted.length = 0;
});

/** 挂进 jsdom，返回容器。 */
function mount(element: ReactElement): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root: Root | undefined;
  act(() => {
    root = createRoot(container);
    root.render(element);
  });
  mounted.push({ root: root as Root, container });
  return container;
}

/** 找一个纯文本节点（避免匹配到包含子元素的父节点）。 */
function byText(container: HTMLElement, text: string): HTMLElement {
  for (const element of container.querySelectorAll<HTMLElement>('*')) {
    if (element.children.length === 0 && element.textContent === text) return element;
  }
  throw new Error(`没有找到文本「${text}」：${container.textContent ?? ''}`);
}

/** 在 act 里点一下。 */
function click(element: Element): void {
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

/** 一条订阅的替身（只保留本 tab 用到的四面）。 */
interface SubscribeCall {
  readonly dataset: string;
  readonly params: unknown;
}

function fakeData(): {
  readonly api: InvestDataApi;
  readonly calls: SubscribeCall[];
  readonly unsubscribes: number;
  emit(event: DatasetEvent): void;
  fail(message: string): void;
} {
  const calls: SubscribeCall[] = [];
  let onData: ((event: DatasetEvent) => void) | undefined;
  let onError: ((error: { message: string }) => void) | undefined;
  const state = {
    calls,
    unsubscribes: 0,
    emit(event: DatasetEvent): void { onData?.(event); },
    fail(message: string): void { onError?.({ message }); },
  };
  return {
    ...state,
    get unsubscribes() { return state.unsubscribes; },
    api: {
      subscribe(dataset, params, data, error) {
        calls.push({ dataset, params });
        onData = data;
        onError = error as never;
        return () => { state.unsubscribes += 1; };
      },
      refresh() {},
      peek() { return undefined; },
      status() { return 'live'; },
      scene: {
        subscribe() { return () => {}; },
        refresh() {},
        peek() { return undefined; },
      },
    },
  };
}

/** 详情 context 的替身（只填 tab 真读的字段）。 */
function detailCtx(instrumentId: string, visible = true): DetailContext {
  return {
    locale: 'zh',
    target: { instrumentId, ticker: instrumentId.split(':').pop() ?? instrumentId },
    symbols: [],
    chrome: { back: false, search: false, pager: false },
    colors: { up: '#e5484d', down: '#0ecb81' },
    template: 'stock',
    variant: 'pane',
    visible,
    tab: INTRADAY_TAB_ID,
    sections: {} as never,
    market: {} as never,
    setTab() {},
    openSymbol() {},
    refresh() {},
    back() {},
    search() {},
    pager() {},
    loadMore() {},
    attachChart() {},
    toast() {},
  } as DetailContext;
}

/** 一份合法载荷：5 分钟，价格在昨收上下各走一段。 */
const PAYLOAD: SymbolTrendPayload = {
  ticker: '600519',
  market: 'cn',
  previousClose: 100,
  points: [
    { time: '2026-11-27 09:31', price: 101, averagePrice: 100.8, volume: 300 },
    { time: '2026-11-27 09:32', price: 102, averagePrice: 101.2, volume: 420 },
    { time: '2026-11-27 09:33', price: 99.5, averagePrice: 101.1, volume: 360 },
    { time: '2026-11-27 09:34', price: 103, averagePrice: 101.6, volume: 500 },
    { time: '2026-11-27 09:35', price: 104, averagePrice: 102.1, volume: 640 },
  ],
};

describe('IntradayTab', () => {
  it('订阅按 ticker 参数走，加载中有可读文本', () => {
    const data = fakeData();
    const container = mount(createElement(IntradayTab, { ctx: detailCtx('tencent:sh600519'), data: data.api }));
    expect(data.calls).toEqual([{ dataset: SYMBOL_TRENDS_DATASET, params: { ticker: 'sh600519' } }]);
    byText(container, '分时加载中…');
  });

  it('有数据时画价格线 / 均价线 / 昨收虚线，并给最新与涨跌', () => {
    const data = fakeData();
    const container = mount(createElement(IntradayTab, { ctx: detailCtx('tencent:sh600519'), data: data.api }));
    act(() => { data.emit({ data: PAYLOAD, asOf: Date.now() }); });

    expect(container.querySelector('.dsh-invest-eastmoney-trend-price')).not.toBeNull();
    expect(container.querySelector('.dsh-invest-eastmoney-trend-average')).not.toBeNull();
    expect(container.querySelector('.dsh-invest-eastmoney-trend-baseline')).not.toBeNull();
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe('600519 分时');
    byText(container, '104.00');
    byText(container, '+4.00 4.00%');
    byText(container, '102.10');
    byText(container, '100.00');
  });

  it('纵轴以昨收为中轴，带五条网格、量柱与时间刻度', () => {
    const data = fakeData();
    const container = mount(createElement(IntradayTab, { ctx: detailCtx('tencent:sh600519'), data: data.api }));
    act(() => { data.emit({ data: PAYLOAD, asOf: Date.now() }); });

    // 左轴中点 = 昨收，右轴中点 = +0.00%：涨的线只在上半部。
    const priceAxis = container.querySelector('.dsh-invest-eastmoney-chart-axis.is-price');
    const percentAxis = container.querySelector('.dsh-invest-eastmoney-chart-axis.is-percent');
    expect(priceAxis?.textContent).toContain('100.00');
    expect(percentAxis?.textContent).toContain('+0.00%');
    expect(container.querySelectorAll('.dsh-invest-eastmoney-trend-grid')).toHaveLength(5);
    // 每分钟一根量柱。
    expect(container.querySelectorAll('.dsh-invest-eastmoney-trend-volume')).toHaveLength(PAYLOAD.points.length);
    const timeAxis = container.querySelector('.dsh-invest-eastmoney-chart-time');
    expect(timeAxis?.textContent).toContain('09:31');
    expect(timeAxis?.textContent).toContain('09:35');
  });

  it('空的点是「今日暂无分时」，不是格式错误也不是空图', () => {
    const data = fakeData();
    const container = mount(createElement(IntradayTab, { ctx: detailCtx('tencent:sh600519'), data: data.api }));
    act(() => { data.emit({ data: { ...PAYLOAD, points: [] }, asOf: Date.now() }); });
    byText(container, '今日暂无分时。');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('订阅失败写「分时不可用」，重试会换一条订阅', () => {
    const data = fakeData();
    const container = mount(createElement(IntradayTab, { ctx: detailCtx('tencent:sh600519'), data: data.api }));
    act(() => { data.fail('上游 429'); });
    byText(container, '分时不可用');
    byText(container, '上游 429');

    click(byText(container, '重试'));
    expect(data.calls).toHaveLength(2);
    expect(data.unsubscribes).toBe(1);
  });

  it('12s 没有首帧就转失败，不留空白转圈', () => {
    vi.useFakeTimers();
    try {
      const data = fakeData();
      const container = mount(createElement(IntradayTab, { ctx: detailCtx('tencent:sh600519'), data: data.api }));
      act(() => { vi.advanceTimersByTime(12_000); });
      byText(container, '分时不可用');
      byText(container, '分时第一帧等待超时（12s）。');
    } finally {
      vi.useRealTimers();
    }
  });

  it('不可见时不订阅', () => {
    const data = fakeData();
    mount(createElement(IntradayTab, { ctx: detailCtx('tencent:sh600519', false), data: data.api }));
    expect(data.calls).toEqual([]);
  });

  it('旧的一帧带上 stale 时照画，并说明可能过期', () => {
    const data = fakeData();
    const container = mount(createElement(IntradayTab, { ctx: detailCtx('tencent:sh600519'), data: data.api }));
    act(() => { data.emit({ data: PAYLOAD, asOf: Date.now(), stale: true }); });
    byText(container, '行情可能已过期');
    expect(container.querySelector('.dsh-invest-eastmoney-trend-price')).not.toBeNull();
  });
});

describe('registerIntradayTab', () => {
  /** 记录注册项的详情面替身。 */
  function detailFace(): {
    readonly registered: Array<Record<string, unknown>>;
    readonly slots: { registerTab(tab: Record<string, unknown>): () => void };
  } {
    const registered: Array<Record<string, unknown>> = [];
    return {
      registered,
      slots: {
        registerTab(tab) {
          registered.push(tab);
          return () => { registered.length = 0; };
        },
      },
    };
  }

  it('只挂个股与 ETF 模板，排序在盘口之前', () => {
    const face = detailFace();
    const dispose = registerIntradayTab(face as never, fakeData().api);
    const tab = face.registered[0]!;
    expect(tab['id']).toBe(INTRADAY_TAB_ID);
    expect(tab['order']).toBe(5);
    expect(tab['templates']).toEqual(['stock', 'etf', 'market:etf']);
    expect((tab['title'] as () => string)()).toBe('分时');
    dispose();
    expect(face.registered).toEqual([]);
  });

  it('when 只看代码形状，不发请求；折不出代码的标的不出现', () => {
    const face = detailFace();
    registerIntradayTab(face as never, fakeData().api);
    const when = face.registered[0]!['when'] as (ctx: DetailContext) => boolean;
    expect(when(detailCtx('tencent:sh600519'))).toBe(true);
    expect(when(detailCtx('yahoo.us:AAPL'))).toBe(true);
    expect(when(detailCtx('eastmoney.sh.etf:510050'))).toBe(true);
    expect(when(detailCtx('binance:BTC/USDT'))).toBe(false);
  });
});
