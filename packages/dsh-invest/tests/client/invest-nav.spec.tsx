// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 一级导航组：注册表语义、长按手势、偏好合并、自定义弹层与两档布局。
 *
 * 这里钉的是「插件往组里加一项就能多一个页面」与「长按能改顺序/显隐并落库」
 * 两条契约 —— 与宿主 `sidebar.panellist` 同形；具体页面内容不在这里。
 */

import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { InvestApp, InvestNav } from '../../src/client/components/invest-nav.tsx';
import {
  createInvestNav,
  type InvestNavEntry,
  type InvestNavHost,
} from '../../src/client/invest/nav.ts';
import { NAV_STORAGE_KEY } from '../../src/client/nav-storage.ts';
import type { NavGeometry } from '../../src/client/invest/nav-geometry.ts';
import {
  NAV_PREFERENCE_SCHEMA_VERSION,
  type NavPreferenceRow,
} from '../../src/shared/nav.ts';
import { flush, mount } from './helpers/kit.ts';

/** 回 key 的翻译器：断言落在 key 上，不必维护一份文案。 */
const t = (key: string): string => key;

/** 造一项（不写图标时按钮里就只有文字）。 */
function entry(id: string, order?: number, description?: string): InvestNavEntry {
  return {
    id,
    order,
    title: id.toUpperCase(),
    ...(description === undefined ? {} : { description }),
    component: () => null,
  };
}

/** 导航按钮。 */
function buttons(view: ReturnType<typeof mount>): HTMLElement[] {
  return [...view.queryAll('.dsh-invest-nav-item')] as HTMLElement[];
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** 把一份偏好直接写进 localStorage（模拟上次保存）。 */
function seed(pages: NavPreferenceRow[]): void {
  localStorage.setItem(NAV_STORAGE_KEY, JSON.stringify({
    schemaVersion: NAV_PREFERENCE_SCHEMA_VERSION,
    pages,
    updatedAt: 1,
  }));
}

describe('createInvestNav', () => {
  test('按 order 升序；平手保持注册顺序；同一份快照在变更之间是同一个数组', () => {
    const nav = createInvestNav();
    nav.register(entry('strategy', 30));
    nav.register(entry('chart', 10));
    nav.register(entry('watchlist', 20));
    nav.register(entry('extra', 20));

    expect(nav.list().map((one) => one.id)).toEqual(['chart', 'watchlist', 'extra', 'strategy']);
    expect(nav.list()).toBe(nav.list());
  });

  test('同 id 重复注册抛错；disposer 只撤自己那一项', () => {
    const nav = createInvestNav();
    nav.register(entry('chart', 10));
    expect(() => nav.register(entry('chart', 11))).toThrow();

    const dispose = nav.register(entry('watchlist', 20));
    dispose();
    dispose();
    expect(nav.list().map((one) => one.id)).toEqual(['chart']);
  });

  test('attachHost 补登记已注册页面；之后注册的也立刻登记', () => {
    const nav = createInvestNav();
    nav.register(entry('chart', 10));
    const pages: string[] = [];
    const host: InvestNavHost = {
      setPage: (id) => { pages.push(id); },
      activate: () => { /* 不见 */ },
    };
    nav.attachHost(host);
    expect(pages).toEqual(['chart']);
    nav.register(entry('watchlist', 20));
    expect(pages).toEqual(['chart', 'watchlist']);
  });

  test('show 只对已注册的页面生效；没有页面壳时返回 false', () => {
    const nav = createInvestNav();
    const activated: string[] = [];
    expect(nav.show('chart')).toBe(false);

    nav.register(entry('chart', 10));
    expect(nav.show('chart')).toBe(false);

    nav.attachHost({ setPage: () => { /* 不见 */ }, activate: (id) => { activated.push(id); } });
    expect(nav.show('nope')).toBe(false);
    expect(nav.show('chart')).toBe(true);
    expect(activated).toEqual(['chart']);
  });
});

describe('InvestNav 渲染', () => {
  test('每个条目一个按钮：图标在上、文字在下，当前页带 aria-current', () => {
    const nav = createInvestNav();
    nav.register({
      id: 'chart',
      order: 10,
      title: () => '图表',
      icon: (size, selected) => createElement('svg', {
        'data-icon': 'chart',
        'data-selected': selected ? 'true' : 'false',
        width: size,
      }),
      component: () => null,
    });
    nav.register({
      ...entry('watchlist', 20),
      title: () => '自选',
      icon: (size, selected) => createElement('svg', {
        'data-icon': 'watchlist',
        'data-selected': selected ? 'true' : 'false',
        width: size,
      }),
    });
    nav.register({ ...entry('strategy', 30), title: () => '策略' });

    const selected: string[] = [];
    const view = mount(createElement(InvestNav, {
      entries: nav.list(),
      active: 'watchlist',
      t,
      onSelect: (id: string) => { selected.push(id); },
    }));

    const items = buttons(view);
    expect(items.map((one) => one.getAttribute('data-nav-id'))).toEqual([
      'chart',
      'watchlist',
      'strategy',
    ]);
    expect(items.map((one) => one.textContent)).toEqual(['图表', '自选', '策略']);
    expect(items.map((one) => one.getAttribute('aria-current'))).toEqual([null, 'page', null]);
    expect(items[0]?.getAttribute('aria-label')).toBe('图表');
    // 图标是按钮的第一个子节点、文字是第二个:布局靠 CSS 的上图标下文字。
    expect(items[0]?.children[0]?.className).toBe('dsh-invest-nav-icon');
    expect(items[0]?.children[1]?.className).toBe('dsh-invest-nav-label');
    expect(items[0]?.querySelector('svg')?.getAttribute('data-icon')).toBe('chart');
    // 图标工厂拿到「是否选中」：未选中 false，选中 true（选中用哪枚实心图标由工厂决定）。
    expect(items[0]?.querySelector('svg')?.getAttribute('data-selected')).toBe('false');
    expect(items[1]?.querySelector('svg')?.getAttribute('data-selected')).toBe('true');

    items[2]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(selected).toEqual(['strategy']);
    view.unmount();
  });

  test('一个条目都没有时什么都不画（精简部署/旧核心不出现空导航条）', () => {
    const view = mount(createElement(InvestNav, { entries: [], active: 'chart', t, onSelect: () => { /* 不见 */ } }));
    expect(view.query('.dsh-invest-nav')).toBeNull();
    view.unmount();
  });
});

describe('长按 / 右键打开自定义弹层', () => {
  test('按住 550ms 打开；随后那次 click 不再切页', async () => {
    vi.useFakeTimers();
    const nav = createInvestNav();
    nav.register(entry('chart', 10));
    const opened: HTMLElement[] = [];
    const selected: string[] = [];
    const view = mount(createElement(InvestNav, {
      entries: nav.list(),
      active: 'chart',
      t,
      onSelect: (id: string) => { selected.push(id); },
      onLongPress: (trigger: HTMLElement) => { opened.push(trigger); },
    }));
    const button = buttons(view)[0]!;

    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    await flush(() => { vi.advanceTimersByTime(700); });
    expect(opened).toHaveLength(1);
    expect(opened[0]?.getAttribute('data-nav-id')).toBe('chart');

    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(selected).toEqual([]);
    view.unmount();
  });

  test('短按不触发；移动超过阈值取消长按', async () => {
    vi.useFakeTimers();
    const nav = createInvestNav();
    nav.register(entry('chart', 10));
    const opened = vi.fn();
    const selected: string[] = [];
    const view = mount(createElement(InvestNav, {
      entries: nav.list(),
      active: 'chart',
      t,
      onSelect: (id: string) => { selected.push(id); },
      onLongPress: opened,
    }));
    const button = buttons(view)[0]!;

    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    await flush(() => { vi.advanceTimersByTime(200); });
    button.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(opened).not.toHaveBeenCalled();
    expect(selected).toEqual(['chart']);

    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    button.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 40, clientY: 10 }));
    await flush(() => { vi.advanceTimersByTime(700); });
    expect(opened).not.toHaveBeenCalled();
    view.unmount();
  });

  test('右键与 Shift+F10 也能打开（桌面/键盘入口）', () => {
    const nav = createInvestNav();
    nav.register(entry('chart', 10));
    const opened = vi.fn();
    const view = mount(createElement(InvestNav, {
      entries: nav.list(),
      active: 'chart',
      t,
      onSelect: () => { /* 不见 */ },
      onLongPress: opened,
    }));
    const button = buttons(view)[0]!;

    const context = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    button.dispatchEvent(context);
    expect(context.defaultPrevented).toBe(true);
    expect(opened).toHaveBeenCalledTimes(1);

    const key = new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true });
    button.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(true);
    expect(opened).toHaveBeenCalledTimes(2);
    view.unmount();
  });
});

describe('InvestApp：偏好合并、隐藏当前页与保存', () => {
  /** 让这次渲染量到一个固定尺寸。 */
  function withWidth(width: number, height = 800): void {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width,
      height,
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: width,
      bottom: height,
      toJSON: () => ({}),
    } as DOMRect);
  }

  /** 造一个带三页的注册表。 */
  function threePages(): ReturnType<typeof createInvestNav> {
    const nav = createInvestNav();
    nav.register(entry('chart', 10, 'K 线图'));
    nav.register(entry('watchlist', 20, '自选表'));
    nav.register(entry('strategy', 30, '策略与运行'));
    return nav;
  }

  test('宽面板：data-layout=rail；已存顺序/显隐立即生效', async () => {
    withWidth(900);
    seed([
      { id: 'strategy', position: 0, visible: true, updatedAt: 1 },
      { id: 'chart', position: 1, visible: false, updatedAt: 1 },
    ]);
    const selected: string[] = [];
    const view = mount(createElement(InvestApp, {
      nav: threePages(),
      active: 'strategy',
      t,
      onSelect: (id: string) => { selected.push(id); },
      children: createElement('div', null, 'page'),
    }));
    expect(view.query('.dsh-invest-app')?.getAttribute('data-layout')).toBe('rail');
    // 策略在前；图表被隐藏；自选是新项，追加在已保存项之后但显示。
    expect(buttons(view).map((one) => one.getAttribute('data-nav-id'))).toEqual(['strategy', 'watchlist']);
    expect(selected).toEqual([]);
    view.unmount();
  });

  test('当前页被隐藏时切到第一个可见页面', async () => {
    withWidth(900);
    seed([{ id: 'chart', position: 0, visible: false, updatedAt: 1 }]);
    const selected: string[] = [];
    const view = mount(createElement(InvestApp, {
      nav: threePages(),
      active: 'chart',
      t,
      onSelect: (id: string) => { selected.push(id); },
      children: null,
    }));
    expect(selected).toEqual(['watchlist']);
    view.unmount();
  });

  test('插件在挂载后注册新页面：导航条立刻多一个按钮（扩展契约）', async () => {
    const nav = createInvestNav();
    nav.register(entry('chart', 10));
    const view = mount(createElement(InvestApp, {
      nav,
      active: 'chart',
      t,
      onSelect: () => { /* 不见 */ },
      children: null,
    }));
    expect(buttons(view)).toHaveLength(1);

    let dispose = (): void => { /* 注册后赋值 */ };
    await flush(() => {
      dispose = nav.register({ ...entry('extra', 40), title: () => '插件页' });
    });
    expect(buttons(view)).toHaveLength(2);
    expect(view.query('.dsh-invest-nav-item[data-nav-id="extra"]')?.textContent).toBe('插件页');

    await flush(() => { dispose(); });
    expect(buttons(view)).toHaveLength(1);
    view.unmount();
  });

  test('右键打开自定义弹层：卡片含说明；勾掉一页并保存，导航随之更新', async () => {
    withWidth(900);
    const view = mount(createElement(InvestApp, {
      nav: threePages(),
      active: 'chart',
      t,
      onSelect: () => { /* 不见 */ },
      children: null,
    }));

    const chartButton = buttons(view)[0]!;
    chartButton.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await flush(() => { /* 打开弹层 */ });
    expect(view.query('.dsh-invest-nav-editor-sheet')).not.toBeNull();
    const rows = [...view.queryAll('.dsh-invest-nav-editor-row')] as HTMLElement[];
    expect(rows.map((row) => row.getAttribute('data-nav-id'))).toEqual(['chart', 'watchlist', 'strategy']);
    expect(rows[0]?.textContent).toContain('CHART');
    expect(rows[0]?.textContent).toContain('K 线图');

    // 勾掉图表。
    const toggle = rows[0]?.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    await flush(() => { toggle.click(); });
    expect(toggle.checked).toBe(false);

    const save = view.query('.dsh-invest-nav-editor-save') as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    await flush(async () => {
      save.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const stored = JSON.parse(localStorage.getItem(NAV_STORAGE_KEY) ?? 'null') as {
      pages: Array<{ id: string; position: number; visible: boolean }>;
    };
    expect(stored.pages.map((page) => [page.id, page.position, page.visible])).toEqual([
      ['chart', 0, false],
      ['watchlist', 1, true],
      ['strategy', 2, true],
    ]);
    expect(view.query('.dsh-invest-nav-editor-sheet')).toBeNull();
    expect(buttons(view).map((one) => one.getAttribute('data-nav-id'))).toEqual(['watchlist', 'strategy']);
    view.unmount();
  });

  test('宽面板 rail、矮面板 bottom、窄面板 bottom', () => {
    for (const [width, height, expected] of [
      [900, 800, 'rail'],
      [900, 390, 'bottom'],
      [390, 800, 'bottom'],
    ] as const) {
      withWidth(width, height);
      const nav = createInvestNav();
      nav.register(entry('chart', 10));
      const view = mount(createElement(InvestApp, {
        nav,
        active: 'chart',
        t,
        onSelect: () => { /* 不见 */ },
        children: createElement('div', { 'data-testid': 'page-node' }, 'page'),
      }));
      expect(view.query('.dsh-invest-app')?.getAttribute('data-layout')).toBe(expected);
      // 两档共用同一份 DOM：页面节点没有被换掉。
      expect(view.query('[data-testid="page-node"]')).not.toBeNull();
      view.unmount();
      vi.restoreAllMocks();
    }
  });
});

describe('InvestApp：导航条是浮层，几何写给页面', () => {
  /** 造一份 DOMRect 形状。 */
  function rect(x: number, y: number, width: number, height: number): DOMRect {
    return {
      x, y, width, height,
      top: y, left: x, right: x + width, bottom: y + height,
      toJSON: () => ({}),
    } as DOMRect;
  }

  /** 只给 app 与 nav 两份真实矩形；其余元素（含 body）给零。 */
  function withRects(app: DOMRect, nav: DOMRect): void {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('dsh-invest-nav')) {
        // 收起时真实浏览器把它平移出左缘；jsdom 不跑 transition，按 data 属性模拟。
        const host = document.querySelector('.dsh-invest-app');
        return host?.getAttribute('data-nav-revealed') === 'false'
          ? rect(-200, nav.y, nav.width, nav.height)
          : nav;
      }
      if (this.classList.contains('dsh-invest-app')) return app;
      return rect(0, 0, 0, 0);
    });
  }

  /** 让 matchMedia 报告「能悬停的精细指针」或相反。 */
  function withFinePointer(fine: boolean): void {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: fine,
      media: query,
      onchange: null,
      addEventListener: () => { /* 不看变化 */ },
      removeEventListener: () => { /* 不看变化 */ },
      addListener: () => { /* 旧内核 */ },
      removeListener: () => { /* 旧内核 */ },
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList);
  }

  /** 一个只有单页的注册表。 */
  function onePage(): ReturnType<typeof createInvestNav> {
    const nav = createInvestNav();
    nav.register(entry('chart', 10));
    return nav;
  }

  test('宽档：竖栏量到「离左缘多远才越过它」，页面在 app 根上直接读 CSS 变量', () => {
    withRects(rect(0, 0, 900, 800), rect(8, 0, 60, 800));
    const geometries: NavGeometry[] = [];
    const view = mount(createElement(InvestApp, {
      nav: onePage(),
      active: 'chart',
      t,
      onSelect: () => { /* 不见 */ },
      onNavGeometry: (next: NavGeometry) => { geometries.push(next); },
      children: createElement('div', { 'data-testid': 'page-node' }, 'page'),
    }));

    const app = view.query('.dsh-invest-app') as HTMLElement;
    // 胶囊离左缘 8px：内容要让到 68px，而不是只让 60px 的宽度。
    expect(app.style.getPropertyValue('--dsh-invest-nav-inset-left')).toBe('68px');
    expect(app.style.getPropertyValue('--dsh-invest-nav-inset-bottom')).toBe('0px');
    expect(app.style.getPropertyValue('--dsh-invest-nav-width')).toBe('60px');
    expect(app.style.getPropertyValue('--dsh-invest-nav-height')).toBe('800px');

    const last = geometries[geometries.length - 1];
    expect(last).toMatchObject({
      dock: 'rail',
      thickness: 60,
      inset: { top: 0, right: 0, bottom: 0, left: 68 },
      rect: { left: 8, top: 0, width: 60, height: 800 },
    });
    // 页面节点还在原处：量尺寸不会 remount 页面。
    expect(view.query('[data-testid="page-node"]')).not.toBeNull();
    view.unmount();
  });

  test('窄档：底部横栏量到「离底边多远才越过它」，含安全区那一段也照实反映', () => {
    withRects(rect(0, 0, 500, 800), rect(8, 730, 484, 70));
    const geometries: NavGeometry[] = [];
    const view = mount(createElement(InvestApp, {
      nav: onePage(),
      active: 'chart',
      t,
      onSelect: () => { /* 不见 */ },
      onNavGeometry: (next: NavGeometry) => { geometries.push(next); },
      children: null,
    }));

    const app = view.query('.dsh-invest-app') as HTMLElement;
    expect(app.getAttribute('data-layout')).toBe('bottom');
    expect(app.style.getPropertyValue('--dsh-invest-nav-inset-bottom')).toBe('70px');
    expect(app.style.getPropertyValue('--dsh-invest-nav-inset-left')).toBe('0px');
    expect(app.style.getPropertyValue('--dsh-invest-nav-height')).toBe('70px');

    const last = geometries[geometries.length - 1];
    expect(last).toMatchObject({
      dock: 'bottom',
      thickness: 70,
      inset: { top: 0, right: 0, bottom: 70, left: 0 },
    });
    view.unmount();
  });

  test('被整页盖住时导航条让位：inert、aria-hidden、data-nav-covered', () => {
    withRects(rect(0, 0, 900, 800), rect(0, 0, 60, 800));
    const nav = onePage();
    const view = mount(createElement(InvestApp, {
      nav,
      active: 'chart',
      t,
      onSelect: () => { /* 不见 */ },
      covered: true,
      children: null,
    }));

    const app = view.query('.dsh-invest-app') as HTMLElement;
    const element = view.query('.dsh-invest-nav') as HTMLElement;
    expect(app.getAttribute('data-nav-covered')).toBe('true');
    expect(element.getAttribute('data-covered')).toBe('true');
    expect(element.getAttribute('aria-hidden')).toBe('true');
    expect((element as HTMLElement & { inert?: boolean }).inert).toBe(true);
    // 隐藏不影响量尺寸：页面栈退场后导航条立刻回到正确位置。
    expect(app.style.getPropertyValue('--dsh-invest-nav-inset-left')).toBe('60px');
    view.unmount();
  });

  test('宽档自动收起：初始收起、左缘滑出、离开后自动收回，左边距为 0', async () => {
    withRects(rect(0, 0, 900, 800), rect(8, 0, 60, 800));
    withFinePointer(true);
    vi.useFakeTimers();
    const view = mount(createElement(InvestApp, {
      nav: onePage(),
      active: 'chart',
      t,
      onSelect: () => { /* 不见 */ },
      children: createElement('div', { 'data-testid': 'page-node' }, 'page'),
    }));
    const app = view.query('.dsh-invest-app') as HTMLElement;

    expect(app.getAttribute('data-nav-autohide')).toBe('true');
    // 刚打开先亮着：收起态的提示线太安静，得让人看见导航在哪。
    expect(app.getAttribute('data-nav-revealed')).toBe('true');
    // 自动收起时导航条是纯浮层：页面不再为它留左边距。
    expect(app.style.getPropertyValue('--dsh-invest-nav-inset-left')).toBe('0px');

    // 亮几秒后自己收。
    await flush(() => { vi.advanceTimersByTime(3_050); });
    expect(app.getAttribute('data-nav-revealed')).toBe('false');

    // 热区是 28px；40px 已经不触发，24px 仍在里面。
    await flush(() => {
      app.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 40, clientY: 400 }));
    });
    expect(app.getAttribute('data-nav-revealed')).toBe('false');
    await flush(() => {
      app.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 24, clientY: 400 }));
    });
    expect(app.getAttribute('data-nav-revealed')).toBe('true');

    await flush(() => {
      app.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 500, clientY: 400 }));
    });
    // 离开不是立刻收：留一段余量给「从按钮挪进浮层」那类移动。
    expect(app.getAttribute('data-nav-revealed')).toBe('true');
    await flush(() => { vi.advanceTimersByTime(400); });
    expect(app.getAttribute('data-nav-revealed')).toBe('false');
    view.unmount();
  });

  test('键盘焦点进导航会把它拉出来；焦点离开后自动收起', async () => {
    withRects(rect(0, 0, 900, 800), rect(8, 0, 60, 800));
    withFinePointer(true);
    vi.useFakeTimers();
    const view = mount(createElement(InvestApp, {
      nav: onePage(),
      active: 'chart',
      t,
      onSelect: () => { /* 不见 */ },
      children: null,
    }));
    const app = view.query('.dsh-invest-app') as HTMLElement;
    const button = view.query('.dsh-invest-nav-item') as HTMLElement;

    await flush(() => { button.focus(); });
    expect(app.getAttribute('data-nav-revealed')).toBe('true');

    await flush(() => { button.blur(); });
    await flush(() => { vi.advanceTimersByTime(400); });
    expect(app.getAttribute('data-nav-revealed')).toBe('false');
    view.unmount();
  });

  test('从底部换到左边时也先亮几秒再收', async () => {
    let appRect = rect(0, 0, 500, 800);
    const callbacks: Array<() => void> = [];
    class FakeResizeObserver {
      constructor(callback: () => void) { callbacks.push(callback); }
      observe(): void { /* 由用例手动触发 */ }
      disconnect(): void { /* 不跑 */ }
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver as never);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('dsh-invest-nav')) {
        const host = document.querySelector('.dsh-invest-app');
        return host?.getAttribute('data-layout') === 'rail' ? rect(8, 0, 60, 800) : rect(8, 730, 484, 70);
      }
      if (this.classList.contains('dsh-invest-app')) return appRect;
      return rect(0, 0, 0, 0);
    });
    withFinePointer(true);
    vi.useFakeTimers();
    const view = mount(createElement(InvestApp, {
      nav: onePage(),
      active: 'chart',
      t,
      onSelect: () => { /* 不见 */ },
      children: null,
    }));
    const app = view.query('.dsh-invest-app') as HTMLElement;
    expect(app.getAttribute('data-layout')).toBe('bottom');
    expect(app.getAttribute('data-nav-revealed')).toBe('true');

    appRect = rect(0, 0, 900, 800);
    await flush(() => { for (const callback of callbacks) callback(); });
    expect(app.getAttribute('data-layout')).toBe('rail');
    // 换到左侧同样先亮几秒，不是立刻收起。
    expect(app.getAttribute('data-nav-revealed')).toBe('true');
    await flush(() => { vi.advanceTimersByTime(3_050); });
    expect(app.getAttribute('data-nav-revealed')).toBe('false');
    view.unmount();
  });

  test('触摸/不可悬停的宽档不自动收起，页面照旧让出竖栏', () => {
    withRects(rect(0, 0, 900, 800), rect(8, 0, 60, 800));
    withFinePointer(false);
    const view = mount(createElement(InvestApp, {
      nav: onePage(),
      active: 'chart',
      t,
      onSelect: () => { /* 不见 */ },
      children: null,
    }));
    const app = view.query('.dsh-invest-app') as HTMLElement;
    expect(app.getAttribute('data-nav-autohide')).toBe('false');
    expect(app.getAttribute('data-nav-revealed')).toBe('true');
    expect(app.style.getPropertyValue('--dsh-invest-nav-inset-left')).toBe('68px');
    view.unmount();
  });
});

/** 与组件一致的悬停延迟（测试只关心这段时间的边界，不复制实现常量）。 */
const POPOVER_HOVER_MS = 150;
/** 与组件一致的收起延迟：离开按钮后还要留出挪进浮层的时间。 */
const POPOVER_CLOSE_MS = 220;

describe('图表按钮的悬停/再次点击浮层', () => {
  /** 造一个带浮层的导航 + 一块应用容器（浮层定位的参照系）。 */
  function popoverView(options: {
    active?: string;
    dock?: 'rail' | 'bottom';
    onSelect?: (id: string) => void;
    onPick?: () => void;
  } = {}) {
    const nav = createInvestNav();
    nav.register({
      ...entry('chart', 10),
      popover: (props) => createElement('div', { 'data-testid': 'quick-list' }, [
        createElement('button', {
          key: 'pick',
          type: 'button',
          className: 'dsh-invest-nav-popover-item',
          'data-testid': 'pick',
          'data-active': 'true',
          onClick: () => { options.onPick?.(); props.close(); },
        }, 'pick'),
        createElement('button', {
          key: 'go',
          type: 'button',
          'data-testid': 'go',
          onClick: props.navigate,
        }, 'go'),
      ]),
    });
    nav.register(entry('watchlist', 20));
    const selected: string[] = [];
    const view = mount(createElement('div', { className: 'dsh-invest-app' }, createElement(InvestNav, {
      entries: nav.list(),
      active: options.active ?? 'chart',
      t,
      ...(options.dock === undefined ? {} : { dock: options.dock }),
      onSelect: (id: string) => { selected.push(id); options.onSelect?.(id); },
    })));
    return { view, selected, chart: buttons(view)[0]! };
  }

  /** 模拟「鼠标从外面移进某个元素」。 */
  function hoverIn(node: Element): void {
    node.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
  }

  /** 模拟「鼠标从某个元素移到外面」。 */
  function hoverOut(node: Element): void {
    node.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
  }

  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('悬停防抖 150ms 后才展开；数据是展开后异步取的（这里只验证浮层挂载点）', async () => {
    vi.useFakeTimers();
    const { view, chart } = popoverView();
    hoverIn(chart);
    await flush(() => { vi.advanceTimersByTime(POPOVER_HOVER_MS - 10); });
    expect(view.query('.dsh-invest-nav-popover')).toBeNull();
    await flush(() => { vi.advanceTimersByTime(20); });
    expect(view.query('.dsh-invest-nav-popover')).not.toBeNull();
    expect(view.query('[data-testid="quick-list"]')).not.toBeNull();
    view.unmount();
  });

  test('指针移入浮层不会把它关掉；离开浮层后延迟收起', async () => {
    vi.useFakeTimers();
    const { view, chart } = popoverView();
    hoverIn(chart);
    await flush(() => { vi.advanceTimersByTime(160); });
    const popover = view.query('.dsh-invest-nav-popover')!;
    hoverOut(chart);
    hoverIn(popover);
    await flush(() => { vi.advanceTimersByTime(POPOVER_HOVER_MS); });
    expect(view.query('.dsh-invest-nav-popover')).not.toBeNull();

    hoverOut(popover);
    await flush(() => { vi.advanceTimersByTime(POPOVER_CLOSE_MS); });
    expect(view.query('.dsh-invest-nav-popover')).toBeNull();
    view.unmount();
  });

  test('当前页再次点击展开，再点一次收起', async () => {
    const { view, chart } = popoverView();
    await flush(() => { chart.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(view.query('.dsh-invest-nav-popover')).not.toBeNull();
    await flush(() => { chart.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(view.query('.dsh-invest-nav-popover')).toBeNull();
    view.unmount();
  });

  test('不是当前页时点击仍是切页，不展开浮层', async () => {
    const { view, chart, selected } = popoverView({ active: 'watchlist' });
    await flush(() => { chart.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(selected).toEqual(['chart']);
    expect(view.query('.dsh-invest-nav-popover')).toBeNull();
    view.unmount();
  });

  test('键盘：方向键也能展开，焦点落到当前图表行', async () => {
    const { view, chart } = popoverView();
    await flush(() => {
      chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    });
    const popover = view.query('.dsh-invest-nav-popover');
    expect(popover).not.toBeNull();
    expect(document.activeElement?.getAttribute('data-testid')).toBe('pick');
    view.unmount();
  });

  test('点击空白处立即收起；浮层里的条目仍能触发切换', async () => {
    const picked: string[] = [];
    const { view, chart } = popoverView({ onPick: () => { picked.push('picked'); } });
    await flush(() => { chart.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => {
      view.query('[data-testid="pick"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(picked).toEqual(['picked']);
    expect(view.query('.dsh-invest-nav-popover')).toBeNull();

    await flush(() => { chart.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => {
      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(view.query('.dsh-invest-nav-popover')).toBeNull();
    view.unmount();
  });

  test('浮层跟随锚点：竖栏贴按钮右侧，底部横栏贴按钮上方', async () => {
    const buttonsRect = (left: number, top: number, width = 60, height = 52): DOMRect => ({
      x: left, y: top, width, height,
      left, top, right: left + width, bottom: top + height,
      toJSON: () => ({}),
    } as DOMRect);
    const app = buttonsRect(0, 0, 900, 800);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('dsh-invest-app')) return app;
      if (this.classList.contains('dsh-invest-nav-item')) return buttonsRect(8, 100);
      return buttonsRect(0, 0, 0, 0);
    });

    const rail = popoverView();
    await flush(() => { rail.chart.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const railStyle = (rail.view.query('.dsh-invest-nav-popover') as HTMLElement).style;
    expect(railStyle.left).toBe('76px');
    expect(railStyle.top).toBe('100px');
    expect(railStyle.width).toBe('320px');
    expect(railStyle.maxHeight).toBe('692px');
    rail.view.unmount();
    vi.restoreAllMocks();

    const appBottom = buttonsRect(0, 0, 390, 800);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('dsh-invest-app')) return appBottom;
      if (this.classList.contains('dsh-invest-nav-item')) return buttonsRect(160, 730, 56, 48);
      return buttonsRect(0, 0, 0, 0);
    });
    const bottom = popoverView({ dock: 'bottom' });
    await flush(() => { bottom.chart.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const bottomStyle = (bottom.view.query('.dsh-invest-nav-popover') as HTMLElement).style;
    expect(bottomStyle.bottom).toBe('78px');
    expect(bottomStyle.top).toBe('');
    expect(bottomStyle.maxHeight).toBe('360px');
    bottom.view.unmount();
  });

  test('整页盖住导航时浮层收起', async () => {
    const nav = createInvestNav();
    nav.register({
      ...entry('chart', 10),
      popover: () => createElement('div', { 'data-testid': 'quick-list' }, 'list'),
    });
    const view = mount(createElement('div', { className: 'dsh-invest-app' }, createElement(InvestNav, {
      entries: nav.list(),
      active: 'chart',
      t,
      onSelect: () => { /* 不见 */ },
    })));
    await flush(() => {
      buttons(view)[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(view.query('.dsh-invest-nav-popover')).not.toBeNull();
    view.rerender(createElement('div', { className: 'dsh-invest-app' }, createElement(InvestNav, {
      entries: nav.list(),
      active: 'chart',
      t,
      onSelect: () => { /* 不见 */ },
      covered: true,
    })));
    await flush(() => { /* 收起 */ });
    expect(view.query('.dsh-invest-nav-popover')).toBeNull();
    view.unmount();
  });

  test('浮层拿到与页面同源的会话/工作区', async () => {
    const seen: Array<{ sessionId?: string; workspace?: string }> = [];
    const nav = createInvestNav();
    nav.register({
      ...entry('watchlist', 20),
      popover: (props) => {
        seen.push({
          ...(props.sessionId === undefined ? {} : { sessionId: props.sessionId }),
          ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
        });
        return createElement('div', { 'data-testid': 'quick-list' }, 'list');
      },
    });
    const view = mount(createElement('div', { className: 'dsh-invest-app' }, createElement(InvestNav, {
      entries: nav.list(),
      active: 'watchlist',
      t,
      sessionId: 's-1',
      workspace: '/w',
      onSelect: () => { /* 不见 */ },
    })));
    await flush(() => {
      buttons(view)[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(seen).toEqual([{ sessionId: 's-1', workspace: '/w' }]);
    view.unmount();
  });

  test('自动收起（collapsed）时浮层一起收掉', async () => {
    const nav = createInvestNav();
    nav.register({
      ...entry('chart', 10),
      popover: () => createElement('div', { 'data-testid': 'quick-list' }, 'list'),
    });
    const element = (collapsed: boolean) => createElement('div', { className: 'dsh-invest-app' }, createElement(InvestNav, {
      entries: nav.list(),
      active: 'chart',
      t,
      onSelect: () => { /* 不见 */ },
      collapsed,
    }));
    const view = mount(element(false));
    await flush(() => {
      buttons(view)[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(view.query('.dsh-invest-nav-popover')).not.toBeNull();
    view.rerender(element(true));
    await flush(() => { /* 收起 */ });
    expect(view.query('.dsh-invest-nav-popover')).toBeNull();
    view.unmount();
  });
});
