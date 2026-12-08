// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 标签条：纯展示，所有动作靠回调。
 *
 * 唯一值得单独钉住的是「关闭不能顺带切换」—— 一个冒泡就能让用户点 × 的时候
 * 同时切到那张图，而那张图可能正是他要关掉的。
 * @module tests/client/charts/tab-strip
 */

import { describe, expect, test, vi } from 'vitest';
import { ChartsTabStrip } from '../../../src/client/components/charts-tab-strip.tsx';
import type { ChartSummary } from '../../../src/shared/charts.ts';
import { DICT_ZH, interpolate } from '../../../src/client/i18n.ts';
import { flush, mount } from '../helpers/kit.ts';

const t = (key: string, params?: Record<string, string | number>): string =>
  interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

/** 一条摘要。 */
function chart(slug: string, symbol = 'BINANCE:BTCUSDT', extra: Partial<ChartSummary> = {}): ChartSummary {
  return {
    slug,
    name: symbol.replace('BINANCE:', ''),
    instrument: { venue: 'BINANCE', ticker: symbol.replace('BINANCE:', ''), type: 'crypto' },
    timeframe: '60',
    revision: 1,
    updatedAt: 1,
    source: 'file',
    ...extra,
  };
}

/** 默认 props。 */
function props(charts: ChartSummary[], active: string | null = charts[0]?.slug ?? null) {
  return {
    t,
    charts,
    active,
    onSelect: vi.fn(),
    onClose: vi.fn(),
    onCreate: vi.fn(),
    onOpenMenu: vi.fn(),
    onContextMenu: vi.fn(),
    menuOpen: false,
  };
}

describe('ChartsTabStrip', () => {
  test('按传入顺序渲染 tab，active 带 aria-selected', () => {
    const view = mount(<ChartsTabStrip {...props([chart('a', 'BINANCE:BTCUSDT'), chart('b', 'BINANCE:ETHUSDT')], 'b')} />);
    const tabs = view.queryAll('[role="tab"]');
    expect(tabs.map((tab) => tab.getAttribute('data-slug'))).toEqual(['a', 'b']);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('false');
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true');
    expect(tabs[1]?.getAttribute('data-active')).toBe('true');
    view.unmount();
  });

  test('点 tab 只回调 onSelect，不回调 onClose', () => {
    const given = props([chart('a'), chart('b')]);
    const view = mount(<ChartsTabStrip {...given} />);
    view.queryAll('[role="tab"]')[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(given.onSelect).toHaveBeenCalledWith('b');
    expect(given.onClose).not.toHaveBeenCalled();
    view.unmount();
  });

  test('tablist 有自己的 aria-label（不是「图表菜单」）', () => {
    const view = mount(<ChartsTabStrip {...props([chart('a')])} />);
    expect(view.query('.dsh-invest-chart-tabs')?.getAttribute('aria-label')).toBe(t('chartTabs.tabs'));
    view.unmount();
  });

  test('键盘：左右 / Home / End 在 tab 之间移动并选中', async () => {
    const given = props([chart('a', 'BINANCE:BTCUSDT'), chart('b', 'BINANCE:ETHUSDT'), chart('c', 'BINANCE:SOLUSDT')], 'b');
    const view = mount(<ChartsTabStrip {...given} />);
    const second = view.queryAll('[role="tab"]')[1]!;
    second.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(given.onSelect).toHaveBeenLastCalledWith('a');
    second.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(given.onSelect).toHaveBeenLastCalledWith('c');
    second.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(given.onSelect).toHaveBeenLastCalledWith('a');
    view.unmount();
  });

  test('中键关闭只回调 onClose；其它键不动', () => {
    const given = props([chart('a'), chart('b')]);
    const view = mount(<ChartsTabStrip {...given} />);
    const first = view.queryAll('[role="tab"]')[0]!;
    first.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 0 }));
    expect(given.onClose).not.toHaveBeenCalled();
    first.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(given.onClose).toHaveBeenCalledWith('a');
    expect(given.onSelect).not.toHaveBeenCalled();
    view.unmount();
  });

  test('右键 tab 只回调 onContextMenu（带落点），不切换', () => {
    const given = props([chart('a'), chart('b')]);
    const view = mount(<ChartsTabStrip {...given} />);
    const second = view.queryAll('[role="tab"]')[1]!;
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 34 });
    second.dispatchEvent(event);
    expect(given.onContextMenu).toHaveBeenCalledWith('b', { x: 120, y: 34 });
    expect(event.defaultPrevented).toBe(true);
    expect(given.onSelect).not.toHaveBeenCalled();
    view.unmount();
  });

  test('键盘：ContextMenu / Shift+F10 在 tab 左下角唤起同一个菜单', () => {
    const given = props([chart('a')]);
    const view = mount(<ChartsTabStrip {...given} />);
    const tab = view.query('[role="tab"]')!;
    tab.getBoundingClientRect = () => ({
      left: 12, top: 4, width: 80, height: 40, right: 92, bottom: 44, x: 12, y: 4,
      toJSON: () => ({}),
    }) as DOMRect;
    const contextKey = new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true });
    tab.dispatchEvent(contextKey);
    expect(contextKey.defaultPrevented).toBe(true);
    expect(given.onContextMenu).toHaveBeenLastCalledWith('a', { x: 12, y: 44 }, true);
    tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }));
    expect(given.onContextMenu).toHaveBeenLastCalledWith('a', { x: 12, y: 44 }, true);
    view.unmount();
  });

  test('行上只有名字；ticker · 周期只进 tooltip', async () => {
    const view = mount(<ChartsTabStrip {...props([chart('a', 'BINANCE:BTCUSDT')])} />);
    // 标签右边不再摆 ticker · 周期（窄栏里最先被挤掉的那一截）。
    expect(view.query('.dsh-invest-chart-tab-label')?.textContent).toBe('BTCUSDT');
    expect(view.query('.dsh-invest-chart-tab-meta')).toBeNull();
    // 整行只剩「头像 + 名字」，没有 ` · 60` 那一截。
    expect(view.query('[role="tab"]')?.textContent).not.toContain('·');
    const tab = view.query('[role="tab"]')!;
    expect(tab.getAttribute('title')).toBeNull();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    // 固定在 tab 下方：top = tab.bottom + 8，水平居中。
    tab.getBoundingClientRect = () => ({
      left: 100, top: 10, width: 80, height: 40, right: 180, bottom: 50, x: 100, y: 10,
      toJSON: () => ({}),
    }) as DOMRect;
    await flush(() => { tab.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    await new Promise((resolve) => { setTimeout(resolve, 450); });
    await flush(() => {});
    const tip = document.querySelector('[role="tooltip"]') as HTMLElement;
    expect(tip.textContent).toBe('BTCUSDT — BTCUSDT · 60');
    expect(tip.getAttribute('data-side')).toBe('bottom');
    expect(tip.style.top).toBe('58px');
    expect(tip.style.left).toBe('140px');
    await flush(() => { tab.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })); });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    view.unmount();
  });

  test('右键菜单打开时收起气泡（不能让气泡压在菜单上）', async () => {
    const given = props([chart('a', 'BINANCE:BTCUSDT')]);
    const view = mount(<ChartsTabStrip {...given} tipHidden={false} />);
    const tab = view.query('[role="tab"]')!;
    tab.getBoundingClientRect = () => ({
      left: 100, top: 10, width: 80, height: 40, right: 180, bottom: 50, x: 100, y: 10,
      toJSON: () => ({}),
    }) as DOMRect;
    await flush(() => { tab.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    await new Promise((resolve) => { setTimeout(resolve, 450); });
    await flush(() => {});
    expect(document.querySelector('[role="tooltip"]')).not.toBeNull();

    view.rerender(<ChartsTabStrip {...given} tipHidden />);
    await flush(() => {});
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    view.unmount();
  });

  test('起过名字的图：行上就是那个名字，序号由宿主给', () => {
    const view = mount(<ChartsTabStrip {...props([chart('a', 'BINANCE:BTCUSDT', { name: '我的 BTC' })])} />);
    expect(view.query('.dsh-invest-chart-tab-label')?.textContent).toBe('我的 BTC');
    expect(view.query('[role="tab"]')?.textContent).not.toContain('BTCUSDT');
    view.unmount();
  });

  test('点关闭只回调 onClose（不冒泡成切换）', () => {
    const given = props([chart('a'), chart('b')]);
    const view = mount(<ChartsTabStrip {...given} />);
    const close = view.query('.dsh-invest-chart-tab-close');
    expect(close?.getAttribute('aria-label')).toBe(t('chartTabs.closeTab', { name: 'BTCUSDT' }));
    close?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(given.onClose).toHaveBeenCalledWith('a');
    expect(given.onSelect).not.toHaveBeenCalled();
    view.unmount();
  });

  test('菜单按钮是「图标 + 朝向」：关闭朝下、打开朝上', () => {
    const closed = mount(<ChartsTabStrip {...props([chart('a')])} menuOpen={false} />);
    const closedButton = closed.query('.dsh-invest-chart-tabs-menu')!;
    expect(closedButton.getAttribute('data-state')).toBe('closed');
    expect(closed.query('.dsh-invest-chart-tabs-caret svg')?.getAttribute('class')).toContain('chevron-down');
    closed.unmount();

    const open = mount(<ChartsTabStrip {...props([chart('a')])} menuOpen />);
    expect(open.query('.dsh-invest-chart-tabs-menu')?.getAttribute('data-state')).toBe('open');
    expect(open.query('.dsh-invest-chart-tabs-caret svg')?.getAttribute('class')).toContain('chevron-up');
    open.unmount();
  });

  test('新建与菜单按钮各自回调，菜单按钮带 aria-expanded', () => {
    const given = props([chart('a')]);
    const view = mount(<ChartsTabStrip {...given} menuOpen />);
    view.query('.dsh-invest-chart-tabs-new')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    view.query('.dsh-invest-chart-tabs-menu')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(given.onCreate).toHaveBeenCalledTimes(1);
    expect(given.onOpenMenu).toHaveBeenCalledTimes(1);
    expect(view.query('.dsh-invest-chart-tabs-menu')?.getAttribute('aria-expanded')).toBe('true');
    expect(view.query('.dsh-invest-chart-tabs-menu')?.getAttribute('aria-label')).toBe(t('chartTabs.menu'));
    view.unmount();
  });

  test('读不出来的图带 data-broken 与小圆点（不能静默消失）', async () => {
    const view = mount(<ChartsTabStrip {...props([chart('bad', 'BINANCE:BTCUSDT', { broken: 'not-implemented' })])} />);
    const tab = view.query('[role="tab"]');
    expect(tab?.getAttribute('data-broken')).toBe('true');
    expect(view.query('.dsh-invest-chart-tab-dot')).not.toBeNull();
    await flush(() => { tab!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    await new Promise((resolve) => { setTimeout(resolve, 450); });
    await flush(() => {});
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain(t('chartTabs.broken'));
    view.unmount();
  });

  test('宿主给的重名序号原样显示（`BTCUSDT 2`）', () => {
    const view = mount(<ChartsTabStrip {...props([chart('a', 'BINANCE:BTCUSDT', { name: 'BTCUSDT 2' })])} />);
    expect(view.query('.dsh-invest-chart-tab-label')?.textContent).toBe('BTCUSDT 2');
    view.unmount();
  });

  test('头像：有类别时用类别标记', () => {
    const view = mount(<ChartsTabStrip {...props([chart('a', 'BINANCE:BTCUSDT')])} />);
    const avatar = view.query('.dsh-invest-chart-tab-avatar');
    expect(avatar?.textContent).toBe('C');
    expect(avatar?.classList.contains('mark-crypto')).toBe(true);
    view.unmount();
  });

  test('A 股图显示类别 A', () => {
    const view = mount(<ChartsTabStrip {...props([chart('a', 'TENCENT:600519', {
      instrument: { venue: 'tencent', market: 'stock', ticker: '600519', type: 'equity' },
    })])} />);
    const avatar = view.query('.dsh-invest-chart-tab-avatar');
    expect(avatar?.textContent).toBe('A');
    expect(avatar?.classList.contains('mark-a-share')).toBe(true);
    view.unmount();
  });
});

describe('头像的边角', () => {
  test('没有标的（坏图）：头像退回名字首字母', () => {
    const view = mount(<ChartsTabStrip {...props([{
      slug: 'broken', name: 'Broken', timeframe: '', revision: 0, updatedAt: 0, source: 'default', broken: 'io-error',
    }])} />);
    expect(view.query('.dsh-invest-chart-tab-avatar')?.textContent).toBe('B');
    expect(view.query('.dsh-invest-chart-tab-label')?.textContent).toBe('Broken');
    view.unmount();
  });
});
