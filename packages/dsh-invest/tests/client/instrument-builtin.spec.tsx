// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 内置模板、布局、header、tab 与 chart 贡献。
 *
 * 真实 Vela 不在这里跑：chart 组件被替身接住，只断言「port 交给了实例」。
 */

import { describe, expect, test, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';

vi.mock('../../src/client/components/instrument-detail-chart.tsx', async () => {
  const { createElement: h } = await import('react');
  return {
    InstrumentDetailChart: (props: {
      symbol: string;
      onPort?: (port: unknown) => void;
      onSymbolChange?: (instrument: { venue: string; ticker: string; market?: string }) => Promise<void>;
    }) => {
      props.onPort?.({ fake: true });
      return h('div', null,
        h('div', { 'data-testid': 'fake-chart' }, props.symbol),
        h('button', { 'data-testid': 'fake-change', onClick: () => { void props.onSymbolChange?.({ venue: 'binance', market: 'spot', ticker: 'ETHUSDT' }); } }, 'change'),
      );
    },
  };
});

import { CoreChart, nextSymbolFor } from '../../src/client/instrument/builtin/chart.tsx';
import { DockLayout } from '../../src/client/instrument/builtin/dock.tsx';
import { CoreHeader } from '../../src/client/instrument/builtin/header.tsx';
import { StandardLayout } from '../../src/client/instrument/builtin/layout.tsx';
import { registerBuiltinTemplates } from '../../src/client/instrument/builtin/templates.tsx';
import { registerCoreTabs } from '../../src/client/instrument/builtin/tabs.tsx';
import { initialDetailState } from '../../src/client/detail-model.ts';
import { createSlotRegistry, createTemplateRegistry } from '../../src/client/instrument/registry.ts';
import type {
  DetailContext,
  DetailHeaderParts,
  DetailQuote,
  InstrumentDetailSnapshot,
  InstrumentDetailTemplateSlots,
  InstrumentDetailTemplateProps,
} from '../../src/client/instrument/types.ts';
import { flush, mount } from './helpers/kit.ts';

const market = {
  bars: async () => [],
  symbols: async () => [],
  symbolInfo: async () => undefined,
  capabilities: async () => ({ enumerate: false, stream: false, symbolInfo: false }),
  subscribe: () => () => undefined,
};

function context(patch: Partial<DetailContext> = {}): DetailContext {
  return {
    locale: 'zh',
    target: { venue: 'binance', ticker: 'BTCUSDT', name: '比特币', code: 'BTCUSDT', market: 'linear-usdt' },
    symbols: [{ venue: 'binance', ticker: 'BTCUSDT' }, { venue: 'binance', ticker: 'ETHUSDT' }],
    chrome: { back: true, search: true, pager: true, chart: true },
    colors: {},
    template: 'stock',
    variant: 'page',
    visible: true,
    tab: 'core:depth',
    sections: initialDetailState(),
    market: market as unknown as DetailContext['market'],
    setTab: vi.fn(),
    openSymbol: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    search: vi.fn(),
    pager: vi.fn(),
    loadMore: vi.fn(),
    attachChart: vi.fn(),
    toast: vi.fn(),
    ...patch,
  };
}

function snapshot(patch: Partial<InstrumentDetailSnapshot> = {}): InstrumentDetailSnapshot {
  return {
    id: 'detail:1',
    target: { venue: 'binance', ticker: 'BTCUSDT', name: '比特币', code: 'BTCUSDT', market: 'linear-usdt' },
    symbols: [{ venue: 'binance', ticker: 'BTCUSDT' }],
    template: { id: 'stock', resolvedBy: 'match', status: 'ready' },
    tab: 'core:depth',
    tabs: [{ id: 'core:depth', title: '盘口', order: 10, source: 'core' }],
    visible: true,
    sections: initialDetailState(),
    version: 1,
    ...patch,
  };
}

function slots(): InstrumentDetailTemplateSlots {
  return {
    header: () => createElement('div', { 'data-testid': 'slot-header' }, 'header'),
    headerActions: () => createElement('span', { 'data-testid': 'slot-actions' }, 'actions'),
    facts: () => createElement('div', { 'data-testid': 'slot-facts' }, 'facts'),
    chart: () => createElement('div', { 'data-testid': 'slot-chart' }, 'chart'),
    chartOverlay: () => createElement('div', { 'data-testid': 'slot-overlay' }, 'overlay'),
    chartToolbar: () => createElement('div', { 'data-testid': 'slot-toolbar' }, 'toolbar'),
    splitter: () => createElement('div', { 'data-testid': 'slot-splitter' }, 'splitter'),
    tabs: () => createElement('div', { 'data-testid': 'slot-tabs' }, 'tabs'),
    tabBody: () => createElement('div', { 'data-testid': 'slot-body' }, 'body'),
  };
}

function parts(ctx: DetailContext): DetailHeaderParts {
  return {
    back: () => createElement('button', { 'data-testid': 'part-back', onClick: () => ctx.back() }, 'back'),
    identity: () => null,
    price: () => createElement('span', { 'data-testid': 'part-price' }, 'price'),
    pager: (side) => createElement('button', {
      'data-testid': `part-${side}`,
      onClick: () => ctx.pager(side === 'prev' ? -1 : 1),
    }, side),
    search: () => createElement('button', { 'data-testid': 'part-search', onClick: () => ctx.search() }, 'search'),
    actions: () => createElement('span', { 'data-testid': 'part-actions' }, 'actions'),
  };
}

describe('registerBuiltinTemplates', () => {
  test('注册 5 个模板 + default，以及 core tabs/header/chart', async () => {
    const templates = createTemplateRegistry({ warn: () => { /* 静音 */ }, features: [] });
    const slotRegistry = createSlotRegistry({ warn: () => { /* 静音 */ }, features: [] });
    const dispose = registerBuiltinTemplates({ templates, slots: slotRegistry, translate: (key) => key });
    expect(templates.list().map((one) => one.id)).toEqual([
      'stock', 'etf', 'index', 'crypto-spot', 'crypto-perp', 'default',
    ]);
    expect(slotRegistry.snapshot().tabs.map((one) => one.id)).toEqual(['core:depth', 'core:news', 'core:announcements', 'core:profile']);
    expect(slotRegistry.snapshot().headers[0]?.id).toBe('core:header');
    expect(slotRegistry.snapshot().charts[0]?.id).toBe('core:chart');
    await expect(templates.resolve({ venue: 'x', ticker: 'index', assetClass: 'index' }))
      .resolves.toMatchObject({ id: 'index' });
    await expect(templates.resolve({ venue: 'x', ticker: 'perp', assetClass: 'crypto', market: 'linear-usdt' }))
      .resolves.toMatchObject({ id: 'crypto-perp' });
    dispose();
    expect(templates.list()).toEqual([]);
    expect(slotRegistry.snapshot().tabs).toEqual([]);
  });

  test('index 模板默认没有盘口', async () => {
    const templates = createTemplateRegistry({ warn: () => { /* 静音 */ }, features: [] });
    const slotRegistry = createSlotRegistry({ warn: () => { /* 静音 */ }, features: [] });
    registerBuiltinTemplates({ templates, slots: slotRegistry, translate: (key) => key });
    const index = templates.get('index');
    expect(index?.defaults.tabs).toEqual(['core:news', 'core:profile']);
  });
});

/** jsdom 的 MouseEvent 没有 pointerType；React 读 nativeEvent.pointerType。 */
function pointer(type: string, init: MouseEventInit, pointerType: string): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, ...init });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  return event;
}

describe('CoreHeader', () => {
  test('渲染身份、合约徽标、pager 与动作', () => {
    const ctx = context();
    const view = mount(createElement(CoreHeader, { ctx, parts: parts(ctx) }));
    expect(view.query('[data-testid="instrument-detail-identity"]')?.textContent).toContain('比特币');
    expect(view.query('[data-testid="instrument-detail-identity"]')?.textContent).toContain('BTCUSDT');
    expect(view.query('[data-testid="instrument-detail-identity"]')?.textContent).toContain('BINANCE');
    expect(view.query('.dsh-invest-instrument-contract')?.textContent).toBe('永续');
    // 宽档 header 的价格位：窄档由 CSS 收起，DOM 里始终给一份（不和报价块共用）。
    expect(view.query('[data-testid="instrument-detail-header-price"] [data-testid="part-price"]')).not.toBeNull();
    (view.query('[data-testid="part-prev"]') as HTMLButtonElement).click();
    expect(ctx.pager).toHaveBeenCalledWith(-1);
    const switcher = view.query('[data-testid="instrument-detail-switcher"]') as HTMLElement;
    switcher.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 220, clientY: 80 }));
    switcher.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 120, clientY: 84 }));
    expect(ctx.pager).toHaveBeenLastCalledWith(1);
    switcher.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 120, clientY: 80 }));
    switcher.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 210, clientY: 78 }));
    expect(ctx.pager).toHaveBeenLastCalledWith(-1);
    (view.query('[data-testid="part-search"]') as HTMLButtonElement).click();
    expect(ctx.search).toHaveBeenCalled();
    view.unmount();
  });
});

describe('StandardLayout', () => {
  test('header 外置，quote/facts/chart/tabs/body 都在滚动区里', async () => {
    const ctx = context({
      quote: { price: 100, changePct: 1.5, open: 99, high: 101, low: 98, prevClose: 98.5, volume: 1_000, amount: 2_000 },
    });
    const props: InstrumentDetailTemplateProps = {
      ctx,
      state: snapshot({
        tabs: [
          { id: 'core:depth', title: '盘口', order: 10, source: 'core' },
          { id: 'core:news', title: '资讯', order: 20, source: 'core' },
        ],
      }),
      controller: {} as never,
      slots: slots(),
    };
    const view = mount(createElement(StandardLayout, props));
    expect(view.query('[data-testid="instrument-detail-page"]')).not.toBeNull();
    expect(view.query('[data-testid="instrument-detail-price"]')?.textContent).toContain('100.00');
    for (const id of ['slot-header', 'slot-facts', 'slot-chart', 'slot-overlay', 'slot-toolbar', 'slot-splitter', 'slot-tabs', 'slot-body']) {
      expect(view.query(`[data-testid="${id}"]`), id).not.toBeNull();
    }
    const body = view.query('[data-testid="instrument-detail-body"]') as HTMLElement;
    await flush(() => {
      body.dispatchEvent(pointer('pointerdown', { clientX: 320, clientY: 420 }, 'touch'));
      body.dispatchEvent(pointer('pointerup', { clientX: 160, clientY: 422 }, 'touch'));
    });
    expect(ctx.setTab).toHaveBeenCalledWith('core:news');

    // 鼠标划词不是切 tab 手势：按住拖过阈值也不能切页。
    (ctx.setTab as ReturnType<typeof vi.fn>).mockClear();
    await flush(() => {
      body.dispatchEvent(pointer('pointerdown', { clientX: 320, clientY: 420 }, 'mouse'));
      body.dispatchEvent(pointer('pointerup', { clientX: 160, clientY: 422 }, 'mouse'));
    });
    expect(ctx.setTab).not.toHaveBeenCalled();
    view.unmount();
  });

  test('报价变化只更新报价块，不重建正文', async () => {
    let quote: DetailQuote | undefined = {
      price: 100,
      changePct: 1,
      open: 99,
      high: 101,
      low: 98,
      prevClose: 98.5,
      volume: 1_000,
      amount: 2_000,
    };
    const listeners = new Set<() => void>();
    const ctx = context();
    Object.defineProperty(ctx, 'quote', { get: () => quote });
    Object.defineProperty(ctx, 'subscribeQuote', {
      value: (listener: () => void) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    });
    const body = vi.fn(() => createElement('div', { 'data-testid': 'slot-body' }, 'body'));
    const view = mount(createElement(StandardLayout, {
      ctx,
      state: snapshot(),
      controller: {} as never,
      slots: { ...slots(), tabBody: body },
    }));
    expect(view.query('[data-testid="instrument-detail-price"]')?.textContent).toContain('100.00');
    const renders = body.mock.calls.length;
    await flush(() => {
      quote = { price: 200, changePct: 2 };
      for (const listener of [...listeners]) listener();
    });
    expect(view.query('[data-testid="instrument-detail-price"]')?.textContent).toContain('200.00');
    expect(body).toHaveBeenCalledTimes(renders);
    view.unmount();
  });

  test('chrome.chart=false：图表块、图表插槽与工具条都不挂载', () => {
    const ctx = context({ chrome: { back: false, search: false, pager: false, chart: false } });
    const view = mount(createElement(StandardLayout, {
      ctx,
      state: snapshot(),
      controller: {} as never,
      slots: slots(),
    }));
    expect(view.query('[data-testid="instrument-detail-page"]')?.getAttribute('data-chart')).toBe('false');
    expect(view.query('[data-testid="instrument-detail-splitter"]')).toBeNull();
    expect(view.query('[data-testid="slot-chart"]')).toBeNull();
    expect(view.query('[data-testid="slot-overlay"]')).toBeNull();
    expect(view.query('[data-testid="slot-toolbar"]')).toBeNull();
    expect(view.query('[data-testid="slot-splitter"]')).toBeNull();
    // tab 与 body 仍在。
    expect(view.query('[data-testid="slot-tabs"]')).not.toBeNull();
    expect(view.query('[data-testid="slot-body"]')).not.toBeNull();
    view.unmount();
  });
});

describe('DockLayout', () => {
  test('tab 条 portal 到 Vela header，body 只放当前 tab', () => {
    const header = document.createElement('div');
    document.body.append(header);
    const ctx = context({ headerSlot: header });
    const dockSlots = {
      ...slots(),
      tabs: () => createElement('div', { 'data-testid': 'dock-tabs' }, 'tabs'),
      tabBody: () => createElement('div', { 'data-testid': 'dock-body' }, 'body'),
    };
    const view = mount(createElement(DockLayout, {
      ctx,
      state: snapshot({
        tabs: [
          { id: 'core:depth', title: '盘口', order: 10, source: 'core' },
          { id: 'core:news', title: '资讯', order: 20, source: 'core' },
        ],
      }),
      controller: {} as never,
      slots: dockSlots,
    }));
    // tab 条是模板插槽的实现，dock 只负责把它放进 Vela header。
    expect(header.querySelector('[data-testid="dock-tabs"]')).not.toBeNull();
    expect(view.query('[data-testid="dock-tabs"]')).toBeNull();
    expect(view.query('[data-testid="dock-body"]')).not.toBeNull();
    expect(view.query('[data-testid="stock-detail-panel"]')?.getAttribute('data-variant')).toBe('dock');
    view.unmount();
    header.remove();
  });
});

describe('CoreChart', () => {
  test('换标的后交回结构化目标，不经过字符串', () => {
    expect(nextSymbolFor({ venue: 'binance', market: 'spot', ticker: 'ETHUSDT' }))
      .toEqual({ venue: 'binance', ticker: 'ETHUSDT', market: 'spot' });
    expect(nextSymbolFor({ venue: 'coinbase', ticker: 'BTC-USD' }))
      .toEqual({ venue: 'coinbase', ticker: 'BTC-USD' });
  });

  test('图换标的时把结构交给 openSymbol', () => {
    const ctx = context({
      target: { venue: 'binance', ticker: 'BTCUSDT', market: 'spot' },
    });
    const view = mount(createElement('div', null, CoreChart(ctx)));
    (view.query('[data-testid="fake-change"]') as HTMLElement).click();
    expect(ctx.openSymbol).toHaveBeenCalledWith({
      venue: 'binance', ticker: 'ETHUSDT', market: 'spot',
    });
  });

  test('把 port 交给实例', () => {
    const ctx = context();
    const view = mount(createElement('div', null, CoreChart(ctx)));
    expect(view.query('[data-testid="fake-chart"]')?.textContent).toBe('binance:BTCUSDT');
    expect(ctx.attachChart).toHaveBeenCalledWith({ fake: true });
    view.unmount();
  });
});

describe('registerCoreTabs', () => {
  test('四个核心 tab；盘口是独立订阅，内容 tab 走 DetailSectionBody', () => {
    const collected: Array<{ id: string; render(ctx: DetailContext): ReactNode }> = [];
    registerCoreTabs((tab) => { collected.push(tab); }, (key) => key);
    expect(collected.map((one) => one.id)).toEqual(['core:depth', 'core:news', 'core:announcements', 'core:profile']);
    const depth = collected.find((one) => one.id === 'core:depth');
    const view = mount(createElement('div', null, depth?.render(context())));
    expect(view.text()).toContain('正在读取盘口');
    view.unmount();
  });
});
