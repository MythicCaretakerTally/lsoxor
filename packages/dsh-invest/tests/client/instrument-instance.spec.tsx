// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 实例工厂与 View：模板渲染、插槽、两个实例互不影响、贡献错误隔离、模态返回。
 */

import { describe, expect, test, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import type { DetailApi } from '../../src/client/detail-api.ts';
import { createInstrumentDetailInstance } from '../../src/client/instrument/instance.tsx';
import {
  createNeedBus,
  installNeedBus,
  resetNeedBusForTest,
  type NeedTransport,
} from '../../src/client/mux/needs.ts';
import { createSlotRegistry, createTemplateRegistry } from '../../src/client/instrument/registry.ts';
import type {
  DetailContext,
  InstrumentDetailInstance,
  InstrumentDetailInstanceDeps,
  InstrumentDetailSnapshot,
  InstrumentDetailTemplateProps,
} from '../../src/client/instrument/types.ts';
import { flush, mount } from './helpers/kit.ts';

function installTickerBus() {
  const calls: Array<Parameters<NeedTransport['subscribe']>[1]> = [];
  const transport: NeedTransport = {
    subscribe(_need, handlers) {
      calls.push(handlers);
      return { stop: () => {}, refresh: () => {}, get status() { return 'live' as const; } };
    },
  };
  installNeedBus(createNeedBus({ transport: () => transport, debounceMs: 0 }));
  return calls;
}

function deps(id = 'detail:1', overrides: Partial<InstrumentDetailInstanceDeps> = {}) {
  const api = {
    news: vi.fn(async () => ({ ok: false as const, code: 'not-covered' as const, message: 'no news', retryable: false })),
    announcements: vi.fn(async () => ({ ok: false as const, code: 'not-covered' as const, message: 'no announcements', retryable: false })),
    profile: vi.fn(async () => ({ ok: false as const, code: 'not-covered' as const, message: 'no profile', retryable: false })),
  } satisfies DetailApi;
  const templates = createTemplateRegistry({ warn: () => { /* 静音 */ }, features: [] });
  templates.register({
    id: 'default',
    title: 'Default',
    defaults: { tabs: ['core:depth', 'core:news'] },
    render: (props: InstrumentDetailTemplateProps) => createElement('div', { 'data-testid': 'tpl' },
      props.slots.header(),
      createElement('button', {
        type: 'button',
        'data-testid': 'to-news',
        onClick: () => { props.controller.setTab('core:news'); },
      }, 'news'),
      props.slots.tabs(),
      props.slots.tabBody()),
  });
  const slots = createSlotRegistry({ warn: () => { /* 静音 */ }, features: [] });
  slots.registerTab({ id: 'core:depth', core: true, title: 'Depth', order: 10, render: () => createElement('div', { 'data-testid': 'body-depth' }, 'book') });
  slots.registerTab({ id: 'core:news', core: true, title: 'News', order: 20, render: () => createElement('div', { 'data-testid': 'body-news' }, 'news') });
  slots.registerHeader({ id: 'core:header', priority: -100, render: () => createElement('span', { 'data-testid': 'hdr' }, 'header') });
  return {
    api,
    deps: {
      api,
      locale: () => 'zh',
      templates,
      slots,
      nextId: () => id,
      translate: (key: string) => key,
      warn: vi.fn(),
      ...overrides,
    } satisfies InstrumentDetailInstanceDeps,
  };
}

async function settle(): Promise<void> {
  await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

function render(instance: InstrumentDetailInstance) {
  return mount(createElement(instance.View));
}

describe('createInstrumentDetailInstance', () => {
  test('模板渲染 header / tabs / 当前 tab body', async () => {
    const { deps: d } = deps();
    const instance = createInstrumentDetailInstance(d, {
      target: { venue: 'binance', ticker: 'BTCUSDT' },
      visible: true,
    });
    const view = render(instance);
    await settle();
    expect(view.query('[data-testid="tpl"]')).not.toBeNull();
    expect(view.query('[data-testid="hdr"]')).not.toBeNull();
    expect(view.query('[data-testid="body-depth"]')?.textContent).toBe('book');
    expect(view.queryAll('[role="tab"]').map((one) => one.textContent)).toEqual(['Depth', 'News']);
    view.unmount();
    instance.dispose();
  });

  test('点 tab 后切到对应 body', async () => {
    const { deps: d } = deps();
    const instance = createInstrumentDetailInstance(d, { target: { venue: 'binance', ticker: 'BTCUSDT' }, visible: true });
    const view = render(instance);
    await settle();
    await flush(() => { (view.query('[data-testid="to-news"]') as HTMLButtonElement).click(); });
    await settle();
    expect(view.query('[data-testid="body-news"]')).not.toBeNull();
    view.unmount();
    instance.dispose();
  });

  test('tab 条键盘导航：End 到最后一个，ArrowLeft 回上一个', async () => {
    const { deps: d } = deps();
    const instance = createInstrumentDetailInstance(d, { target: { venue: 'binance', ticker: 'BTCUSDT' }, visible: true });
    const view = render(instance);
    await settle();
    expect(view.query('[data-testid="instrument-detail-tab-core:depth"]')?.getAttribute('aria-selected')).toBe('true');
    const tablist = view.query('[role="tablist"]') as HTMLElement;
    await flush(() => { tablist.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })); });
    await settle();
    expect(view.query('[data-testid="body-news"]')).not.toBeNull();
    expect(view.query('[data-testid="instrument-detail-tab-core:news"]')?.getAttribute('aria-selected')).toBe('true');
    await flush(() => { tablist.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); });
    await settle();
    expect(view.query('[data-testid="body-depth"]')).not.toBeNull();
    view.unmount();
    instance.dispose();
  });

  test('dock 变体按标的模板取 tab：插件按 templates 注册的 tab 也在', async () => {
    const { deps: d } = deps();
    d.templates.register({
      id: 'stock',
      title: 'Stock',
      defaults: { tabs: ['core:depth', 'core:news'] },
      render: () => createElement('div'),
    });
    d.slots.registerTab({
      id: 'demo:research',
      templates: ['stock'],
      title: 'Research',
      order: 40,
      render: () => createElement('div', { 'data-testid': 'body-research' }, 'research'),
    });
    const instance = createInstrumentDetailInstance(d, {
      target: { venue: 'tencent', ticker: '600519', assetClass: 'equity' },
      variant: 'dock',
      visible: true,
    });
    const view = render(instance);
    await settle();
    // dock 是变体：布局仍是 dock 面板，但 tab 集合来自解析出来的 stock 模板。
    expect(view.query('[data-testid="stock-detail-panel"]')).not.toBeNull();
    expect(view.query('[data-testid="instrument-detail-tab-core:news"]')).not.toBeNull();
    expect(view.query('[data-testid="instrument-detail-tab-demo:research"]')).not.toBeNull();
    view.unmount();
    instance.dispose();
  });

  test('两个实例互不影响', async () => {
    const first = deps('detail:1');
    const second = deps('detail:2');
    const a = createInstrumentDetailInstance(first.deps, { target: { venue: 'binance', ticker: 'BTCUSDT' }, visible: true });
    const b = createInstrumentDetailInstance(second.deps, { target: { venue: 'binance', ticker: 'ETHUSDT' }, visible: true });
    await settle();
    expect(a.controller.getSnapshot().target).toMatchObject({ venue: 'binance', ticker: 'BTCUSDT' });
    expect(b.controller.getSnapshot().target).toMatchObject({ venue: 'binance', ticker: 'ETHUSDT' });
    await flush(() => { a.controller.setTarget({ venue: 'binance', ticker: 'SOLUSDT' }); });
    expect(b.controller.getSnapshot().target).toMatchObject({ venue: 'binance', ticker: 'ETHUSDT' });
    a.dispose();
    b.dispose();
  });

  test('mount 到容器并在 dispose 后清空', async () => {
    const { deps: d } = deps();
    const instance = createInstrumentDetailInstance(d, { target: { venue: 'binance', ticker: 'BTCUSDT' }, visible: true });
    const container = document.createElement('div');
    document.body.appendChild(container);
    let unmount = (): void => undefined;
    act(() => { unmount = instance.mount(container); });
    await settle();
    expect(container.querySelector('[data-testid="tpl"]')).not.toBeNull();
    act(() => { unmount(); });
    expect(container.textContent).toBe('');
    container.remove();
    instance.dispose();
  });

  test('chain 贡献返回 false 是否决，不是弃权', async () => {
    const { deps: d } = deps();
    d.slots.registerHeader({ id: 'demo:veto', priority: 0, render: () => false });
    const instance = createInstrumentDetailInstance(d, { target: { venue: 'binance', ticker: 'BTCUSDT' }, visible: true });
    const view = render(instance);
    await settle();
    expect(view.query('[data-testid="hdr"]')).toBeNull();
    expect(view.query('[data-testid="tpl"]')).not.toBeNull();
    view.unmount();
    instance.dispose();
  });

  test('贡献抛错只坏自己，整页仍在', async () => {
    const { deps: d } = deps();
    d.slots.registerTab({ id: 'demo:boom', title: 'Boom', order: 5, render: () => { throw new Error('boom'); } });
    const instance = createInstrumentDetailInstance(d, { target: { venue: 'binance', ticker: 'BTCUSDT' }, visible: true });
    const view = render(instance);
    await settle();
    expect(view.query('[data-testid="hdr"]')).not.toBeNull();
    await flush(() => { instance.controller.setTab('demo:boom'); });
    await settle();
    expect(view.query('[data-testid="detail-contribution-error-demo:boom"]')?.textContent).toContain('boom');
    view.unmount();
    instance.dispose();
  });

  test('用户交互把焦点交给 onFocus', async () => {
    const { deps: d } = deps();
    const onFocus = vi.fn();
    const instance = createInstrumentDetailInstance(d, {
      target: { venue: 'binance', ticker: 'BTCUSDT' },
      visible: true,
      onFocus,
    });
    const view = render(instance);
    await settle();
    await flush(() => {
      (view.query('[data-testid="instrument-detail-dialog"]') as HTMLElement)
        .dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(onFocus).toHaveBeenCalled();
    view.unmount();
    instance.dispose();
  });

  test('modal 的 Esc 走 onBack', async () => {
    const { deps: d } = deps();
    const onBack = vi.fn();
    const instance = createInstrumentDetailInstance(d, {
      target: { venue: 'binance', ticker: 'BTCUSDT' },
      visible: true,
      modal: true,
      onBack,
    });
    const view = render(instance);
    await settle();
    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(onBack).toHaveBeenCalled();
    view.unmount();
    instance.dispose();
  });

  test('header 价格来自 ticker，未到达时用 quoteHint', async () => {
    const calls = installTickerBus();
    const { deps: d } = deps();
    d.slots.registerHeader({
      id: 'demo:price',
      priority: 10,
      render: (_ctx, parts) => createElement('div', { 'data-testid': 'demo-price' }, parts.price()),
    });
    const instance = createInstrumentDetailInstance(d, {
      target: { venue: 'binance', ticker: 'BTCUSDT' },
      quoteHint: { price: 1, changePct: 0.5 },
      visible: true,
    });
    const view = render(instance);
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
    const header = view.query('[data-testid="instrument-detail-header-quote"]') as HTMLElement | null;
    expect(header?.textContent).toContain('1.00');
    expect(calls).toHaveLength(1);
    await flush(() => { calls[0]!.onFrame({ last: 2, timestamp: 9 }); });
    expect(view.query('[data-testid="instrument-detail-header-quote"]')?.textContent).toContain('2.00');
    view.unmount();
    instance.dispose();
    resetNeedBusForTest();
  });

  test('ticker 帧只更新报价，不重渲染当前 tab 正文', async () => {
    const calls = installTickerBus();
    const heavy = vi.fn();
    const { deps: d } = deps();
    d.slots.registerHeader({
      id: 'demo:price',
      priority: 10,
      render: (_ctx, parts) => createElement('div', { 'data-testid': 'demo-price' }, parts.price()),
    });
    d.slots.registerTab({
      id: 'demo:heavy',
      title: 'Heavy',
      order: 5,
      render: () => {
        heavy();
        return createElement('div', { 'data-testid': 'body-heavy' }, 'heavy');
      },
    });
    const instance = createInstrumentDetailInstance(d, {
      target: { venue: 'binance', ticker: 'BTCUSDT' },
      quoteHint: { price: 1, changePct: 0.5 },
      visible: true,
    });
    const view = render(instance);
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
    await flush(() => { instance.controller.setTab('demo:heavy'); });
    await settle();
    expect(view.query('[data-testid="body-heavy"]')).not.toBeNull();
    const renders = heavy.mock.calls.length;
    await flush(() => { calls[0]!.onFrame({ last: 2, timestamp: 9 }); });
    expect(heavy).toHaveBeenCalledTimes(renders);
    expect(view.query('[data-testid="demo-price"]')?.textContent).toContain('2.00');
    view.unmount();
    instance.dispose();
    resetNeedBusForTest();
  });

  test('模板 pending 时画骨架，不渲染模板', () => {
    const { deps: d } = deps();
    const instance = createInstrumentDetailInstance(d);
    const view = render(instance);
    expect(view.query('[data-testid="instrument-detail-skeleton"]')).not.toBeNull();
    expect(view.query('[data-testid="tpl"]')).toBeNull();
    view.unmount();
    instance.dispose();
  });

  test('相邻 tab 延迟预挂：正文进离屏宿主，页面 DOM 只有当前 tab 的一份', async () => {
    vi.useFakeTimers();
    try {
      const { deps: d } = deps();
      const renderSide = vi.fn(() => createElement('div', { 'data-testid': 'body-side' }, 'side'));
      d.slots.registerTab({ id: 'demo:side', title: 'Side', order: 30, render: renderSide });
      const instance = createInstrumentDetailInstance(d, {
        target: { venue: 'binance', ticker: 'BTCUSDT' },
        visible: true,
      });
      const view = render(instance);
      await flush(async () => { await Promise.resolve(); });

      // 首帧不付相邻 tab 的渲染：延迟没到之前什么都不挂。
      expect(renderSide).not.toHaveBeenCalled();
      expect(view.query('[data-testid="instrument-detail-tab-demo:side"]')?.getAttribute('data-warm')).toBeNull();

      await flush(() => { vi.advanceTimersByTime(600); });

      // 延迟到点：tab 条上标出预热，正文确实渲染过（在离屏宿主里）。
      expect(renderSide).toHaveBeenCalledTimes(1);
      expect(view.query('[data-testid="instrument-detail-tab-demo:side"]')?.getAttribute('data-warm')).toBe('1');
      expect(view.query('[data-testid="body-side"]')).toBeNull();
      expect(view.queryAll('[data-testid^="instrument-detail-panel-"]')).toHaveLength(1);

      const active = view.query('[data-testid="instrument-detail-panel-core:depth"]');
      expect(active?.getAttribute('role')).toBe('tabpanel');
      expect(active?.id).toBe('dsh-invest-instrument-panel-core:depth');

      // 点过去：正文出现，方向来自 tab 次序（depth → side 是向后）。
      await flush(() => {
        (view.query('[data-testid="instrument-detail-tab-demo:side"]') as HTMLElement).click();
      });
      expect(view.query('[data-testid="body-side"]')).not.toBeNull();
      expect(view.query('[data-testid="instrument-detail-panel-demo:side"]')?.getAttribute('data-enter'))
        .toBe('forward');
      expect(view.query('[data-testid="instrument-detail-tab-demo:side"]')?.getAttribute('data-warm')).toBeNull();
      // 预热正文是从离屏宿主换到页面里的：重挂一次，但数据已经在缓存里。
      expect(renderSide.mock.calls.length).toBeGreaterThan(1);

      // 新 tab 稳定后再按它的左右邻居重排预热表。
      await flush(() => { vi.advanceTimersByTime(600); });
      expect(view.query('[data-testid="instrument-detail-tab-core:depth"]')?.getAttribute('data-warm')).toBe('1');
      expect(view.query('[data-testid="instrument-detail-tab-core:news"]')?.getAttribute('data-warm')).toBe('1');

      view.unmount();
      instance.dispose();
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  test('详情不可见时不预热，可见之后才排延迟', async () => {
    vi.useFakeTimers();
    try {
      const { deps: d } = deps();
      const renderSide = vi.fn(() => createElement('div', { 'data-testid': 'body-side' }, 'side'));
      d.slots.registerTab({ id: 'demo:side', title: 'Side', order: 30, render: renderSide });
      const instance = createInstrumentDetailInstance(d, {
        target: { venue: 'binance', ticker: 'BTCUSDT' },
        visible: false,
      });
      const view = render(instance);
      await flush(async () => { await Promise.resolve(); });

      await flush(() => { vi.advanceTimersByTime(1_000); });
      expect(renderSide).not.toHaveBeenCalled();

      await flush(() => { instance.controller.setVisible(true); });
      await flush(() => { vi.advanceTimersByTime(600); });
      expect(renderSide).toHaveBeenCalledTimes(1);
      expect(view.query('[data-testid="instrument-detail-tab-demo:side"]')?.getAttribute('data-warm')).toBe('1');

      view.unmount();
      instance.dispose();
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});

// 让 TypeScript 知道这些类型在测试里被使用（契约的编译面）。
const _types: ReadonlyArray<DetailContext | InstrumentDetailSnapshot | ReactNode> = [];
void _types;
