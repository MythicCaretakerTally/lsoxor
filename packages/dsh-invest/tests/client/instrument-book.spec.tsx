import { afterEach, describe, expect, test, vi } from 'vitest';
import { createElement } from 'react';
import { BookBody } from '../../src/client/instrument/book-body.tsx';
import type { DetailContext } from '../../src/client/instrument/types.ts';
import {
  createNeedBus,
  installNeedBus,
  resetNeedBusForTest,
  type NeedTransport,
  type WireNeed,
} from '../../src/client/mux/needs.ts';
import { flush, mount } from './helpers/kit.ts';

interface Call {
  readonly need: WireNeed;
  readonly handlers: Parameters<NeedTransport['subscribe']>[1];
  readonly stop: ReturnType<typeof vi.fn>;
  readonly refresh: ReturnType<typeof vi.fn>;
}

function install() {
  const calls: Call[] = [];
  const transport: NeedTransport = {
    subscribe(need, handlers) {
      const stop = vi.fn();
      const refresh = vi.fn();
      calls.push({ need, handlers, stop, refresh });
      return { stop, refresh, get status() { return 'live' as const; } };
    },
  };
  const bus = createNeedBus({ transport: () => transport, debounceMs: 0, graceMs: 0 });
  installNeedBus(bus);
  return { calls, bus };
}

function callOf(calls: readonly Call[], kind: string): Call {
  const found = calls.find((one) => one.need.kind === kind);
  if (found === undefined) throw new Error(`没有 ${kind} 订阅`);
  return found;
}

function context(patch: Partial<DetailContext> = {}): DetailContext {
  return {
    locale: 'zh',
    target: { ticker: '600519', venue: 'tencent' },
    symbols: [],
    chrome: { back: false, search: false, pager: false, chart: true },
    colors: {},
    template: 'stock',
    variant: 'page',
    visible: true,
    tab: 'core:depth',
    sections: { news: { status: 'loading' }, announcements: { status: 'loading' }, profile: { status: 'loading' } },
    market: {} as DetailContext['market'],
    setTab: () => {},
    openSymbol: () => {},
    refresh: () => {},
    back: () => {},
    search: () => {},
    pager: () => {},
    loadMore: () => {},
    attachChart: () => {},
    toast: () => {},
    ...patch,
  };
}

async function settle(): Promise<void> {
  await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
}

/** 一条完整的五档快照。 */
const BOOK = {
  bids: [{ price: 9.99, volume: 800 }, { price: 9.98, volume: 200 }],
  asks: [{ price: 10.01, volume: 300 }],
  asOf: 1_700_000_000_000,
  currency: 'CNY',
};

afterEach(() => {
  resetNeedBusForTest();
});

describe('BookBody', () => {
  test('同时订 orderbook 与 trades；五档与逐笔各自渲染，不画最新价', async () => {
    const { calls } = install();
    const view = mount(createElement(BookBody, { ctx: context() }));
    await settle();
    expect(calls.map((one) => one.need.kind).sort()).toEqual(['orderbook', 'trades']);
    expect(callOf(calls, 'orderbook').need).toMatchObject({
      kind: 'orderbook',
      key: { venue: 'tencent', symbol: '600519' },
    });
    expect(callOf(calls, 'trades').need).toMatchObject({
      kind: 'trades',
      key: { venue: 'tencent', symbol: '600519' },
    });

    await flush(() => { callOf(calls, 'orderbook').handlers.onFrame(BOOK); });
    expect(view.query('[data-testid="stock-detail-bid-1"]')?.textContent).toContain('9.99');
    expect(view.query('[data-testid="stock-detail-ask-1"]')?.textContent).toContain('10.01');
    expect(view.query('[data-testid="stock-detail-best-bid"]')?.textContent).toContain('9.99');
    expect(view.query('[data-testid="stock-detail-spread"]')?.textContent).toContain('0.02');
    const head = view.query('[data-testid="stock-detail-depth-head"]')?.textContent ?? '';
    expect(head).toContain('价格(元)');
    expect(head).toContain('数量(股)');
    expect(head).toContain('合计(股)');
    expect(view.query('[data-testid="stock-detail-last"]')).toBeNull();

    await flush(() => {
      callOf(calls, 'trades').handlers.onFrame({
        id: 't1',
        price: 10.01,
        amount: 200,
        side: 'buy',
        timestamp: Date.parse('2026-11-05T14:32:05+08:00'),
      });
    });
    expect(view.query('[data-testid="stock-detail-trades-count"]')?.textContent).toBe('1');
    const row = view.query('[data-testid="stock-detail-trade"]');
    expect(row?.getAttribute('data-side')).toBe('buy');
    expect(row?.textContent).toContain('14:32:05');
    expect(row?.textContent).toContain('10.01');
    expect(row?.textContent).toContain('200.00');
    view.unmount();
  });

  test('加密盘口：三列表头、无档位标签、合计用计价金额累计', async () => {
    const { calls } = install();
    const view = mount(createElement(BookBody, { ctx: context({ target: { ticker: 'BTCUSDT', venue: 'binance', assetClass: 'crypto' } }) }));
    await settle();
    await flush(() => {
      callOf(calls, 'orderbook').handlers.onFrame({
        bids: [{ price: 60706, volume: 0.5 }, { price: 60705, volume: 1 }],
        asks: [{ price: 60707, volume: 0.2 }, { price: 60708, volume: 2 }],
        asOf: 1_700_000_000_000,
      });
    });
    const head = view.query('[data-testid="stock-detail-depth-head"]')?.textContent ?? '';
    expect(head).toContain('价格(USDT)');
    expect(head).toContain('数量(BTC)');
    expect(head).toContain('合计(USDT)');
    // 加密没有「卖1/买1」档位列。
    expect(view.query('[data-testid="stock-detail-ask-1"]')?.textContent).not.toContain('卖1');
    // 卖盘：卖一是最优档(最小的累计)，卖二是远档(更大的累计)。
    expect(view.query('[data-testid="stock-detail-ask-1"]')?.textContent).toContain('12.14K');
    expect(view.query('[data-testid="stock-detail-ask-2"]')?.textContent).toContain('133.56K');
    expect(view.query('[data-testid="stock-detail-bid-1"]')?.textContent).toContain('30.35K');
    expect(view.query('[data-testid="stock-detail-bid-2"]')?.textContent).toContain('91.06K');
    view.unmount();
  });

  test('卸载即退订；隐藏实例不订阅', async () => {
    const first = install();
    const view = mount(createElement(BookBody, { ctx: context() }));
    await settle();
    expect(first.calls).toHaveLength(2);
    view.unmount();
    await settle();
    expect(first.calls[0]!.stop).toHaveBeenCalledTimes(1);
    expect(first.calls[1]!.stop).toHaveBeenCalledTimes(1);

    resetNeedBusForTest();
    const second = install();
    const hidden = mount(createElement(BookBody, { ctx: context({ visible: false }) }));
    await settle();
    expect(second.calls).toHaveLength(0);
    hidden.unmount();
  });

  test('逐笔 not-covered：隐藏逐笔列，五档占满宽度并给说明', async () => {
    const { calls } = install();
    const view = mount(createElement(BookBody, { ctx: context() }));
    await settle();
    await flush(() => { callOf(calls, 'orderbook').handlers.onFrame(BOOK); });
    await flush(() => { callOf(calls, 'trades').handlers.onError?.('not-covered', '没有逐笔'); });
    await settle();
    expect(view.query('[data-testid="stock-detail-trades"]')).toBeNull();
    expect(view.query('[data-testid="stock-detail-trades-note"]')?.textContent).toContain('不提供逐笔成交');
    expect(view.query('[data-testid="stock-detail-trades-retry"]')).toBeNull();
    expect(view.query('[data-testid="stock-detail-depth"]')?.getAttribute('data-tape')).toBe('off');
    expect(view.query('[data-testid="stock-detail-bid-1"]')?.textContent).toContain('9.99');
    view.unmount();
  });

  test('逐笔其它错误：只影响逐笔列，五档仍然渲染；重试走逐笔自己的句柄', async () => {
    const { calls } = install();
    const view = mount(createElement(BookBody, { ctx: context() }));
    await settle();
    await flush(() => { callOf(calls, 'orderbook').handlers.onFrame(BOOK); });
    await flush(() => { callOf(calls, 'trades').handlers.onError?.('upstream-error', '上游崩了'); });
    expect(view.query('[data-testid="stock-detail-trades-error"]')?.textContent).toContain('上游崩了');
    expect(view.query('[data-testid="stock-detail-bid-1"]')?.textContent).toContain('9.99');
    const retry = view.query('[data-testid="stock-detail-trades-retry"]') as HTMLElement | null;
    expect(retry).not.toBeNull();
    await flush(() => { retry?.click(); });
    expect(callOf(calls, 'trades').refresh).toHaveBeenCalledTimes(1);
    expect(callOf(calls, 'orderbook').refresh).not.toHaveBeenCalled();
    view.unmount();
  });

  test('盘口失败不影响已有逐笔', async () => {
    const { calls } = install();
    const view = mount(createElement(BookBody, { ctx: context() }));
    await settle();
    await flush(() => {
      callOf(calls, 'trades').handlers.onFrame({
        id: 't1', price: 9.9, amount: 100, side: 'sell', timestamp: 1_700_000_000_000,
      });
    });
    await flush(() => { callOf(calls, 'orderbook').handlers.onError?.('upstream-error', '盘口崩了'); });
    expect(view.query('[data-testid="stock-detail-error"]')?.textContent).toContain('盘口崩了');
    expect(view.query('[data-testid="stock-detail-trade"]')?.textContent).toContain('9.90');
    view.unmount();
  });

  test('逐笔最新在上，并按 id 去重', async () => {
    const { calls } = install();
    const view = mount(createElement(BookBody, { ctx: context() }));
    await settle();
    await flush(() => { callOf(calls, 'orderbook').handlers.onFrame(BOOK); });
    const first = { id: 'a', price: 9.99, amount: 100, side: 'sell' as const, timestamp: 1_700_000_000_000 };
    const second = { id: 'b', price: 10.02, amount: 50, side: 'buy' as const, timestamp: 1_700_000_001_000 };
    await flush(() => {
      callOf(calls, 'trades').handlers.onFrame(first);
      callOf(calls, 'trades').handlers.onFrame(second);
      callOf(calls, 'trades').handlers.onFrame(second);
    });
    const rows = view.queryAll('[data-testid="stock-detail-trade"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('10.02');
    expect(rows[1]?.textContent).toContain('9.99');
    expect(view.query('[data-testid="stock-detail-trades-count"]')?.textContent).toBe('2');
    view.unmount();
  });

  test('切标的重置逐笔', async () => {
    const { calls } = install();
    const view = mount(createElement(BookBody, { ctx: context() }));
    await settle();
    await flush(() => { callOf(calls, 'orderbook').handlers.onFrame(BOOK); });
    await flush(() => {
      callOf(calls, 'trades').handlers.onFrame({
        id: 'a', price: 9.99, amount: 100, side: 'buy', timestamp: 1_700_000_000_000,
      });
    });
    expect(view.queryAll('[data-testid="stock-detail-trade"]')).toHaveLength(1);

    view.rerender(createElement(BookBody, { ctx: context({ target: { ticker: '000001', venue: 'tencent' } }) }));
    await settle();
    expect(view.queryAll('[data-testid="stock-detail-trade"]')).toHaveLength(0);
    view.unmount();
  });

  test('not-covered 显示不支持 + 重试', async () => {
    const { calls } = install();
    const view = mount(createElement(BookBody, { ctx: context() }));
    await settle();
    await flush(() => { callOf(calls, 'orderbook').handlers.onError?.('not-covered', '没有盘口'); });
    expect(view.text()).toContain('暂不支持盘口');
    expect(view.query('[data-testid="stock-detail-retry"]')).not.toBeNull();
    view.unmount();
  });

  test('空载荷显示暂无盘口', async () => {
    const { calls } = install();
    const view = mount(createElement(BookBody, { ctx: context() }));
    await settle();
    await flush(() => { callOf(calls, 'orderbook').handlers.onFrame({}); });
    expect(view.text()).toContain('暂无盘口数据');
    view.unmount();
  });
});
