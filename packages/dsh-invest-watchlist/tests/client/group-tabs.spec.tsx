// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分组页签条：键盘走位、右键、长按与目标高亮。
 */

import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WatchlistGroup } from 'dsh-invest/client/service';
import { GroupTabStrip } from '../../src/client/components/group-tabs.tsx';
import { DICT_EN, interpolate, type Translate } from '../../src/client/i18n.ts';
import { GROUP_ALL, GROUP_POSITIONS } from '../../src/client/query.ts';
import { flush, mount } from './helpers/kit.ts';

const t: Translate = (key, vars) => interpolate(DICT_EN[key as keyof typeof DICT_EN] ?? String(key), vars);

function group(id: string, patch: Partial<WatchlistGroup> = {}): WatchlistGroup {
  return { id, name: id.toUpperCase(), parentId: null, order: 0, ...patch };
}

const GROUPS: readonly WatchlistGroup[] = [
  group('g1', { order: 0 }),
  group('g2', { order: 1 }),
  group('g1a', { parentId: 'g1', order: 0 }),
  group('gd', { order: 2, dynamic: { prompt: 'x', provider: 'p', model: 'm', refreshMode: 'sql' } }),
];

function props(overrides: Partial<Parameters<typeof GroupTabStrip>[0]> = {}) {
  return {
    t,
    groups: GROUPS,
    activeGroup: 'g1',
    positions: true,
    menuEnabled: true,
    onSelect: vi.fn(),
    onOpenMenu: vi.fn(),
    ...overrides,
  };
}

function rect(): DOMRect {
  return {
    left: 12, top: 4, right: 92, bottom: 44, width: 80, height: 40, x: 12, y: 4,
    toJSON: () => ({}),
  } as DOMRect;
}

function pointer(type: string, x: number, y: number, pointerType: string): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  return event;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('GroupTabStrip', () => {
  it('全部 / 持仓 / 分组树；子分组与动态分组带前缀，选中项可 Tab 进入', () => {
    const view = mount(<GroupTabStrip {...props()} />);
    const tabs = view.queryAll('[role="tab"]');
    expect(tabs.map((one) => one.getAttribute('data-group-id')))
      .toEqual([GROUP_ALL, GROUP_POSITIONS, 'g1', 'g1a', 'g2', 'gd']);
    expect(tabs.map((one) => one.textContent)).toEqual([
      DICT_EN['group.all'], DICT_EN['group.positions'], 'G1', '└ G1A', 'G2', '⚡ GD',
    ]);
    expect(tabs.map((one) => one.getAttribute('tabindex'))).toEqual(['-1', '-1', '0', '-1', '-1', '-1']);
    expect(tabs[2]?.getAttribute('aria-selected')).toBe('true');
    view.unmount();
  });

  it('左键只切组；右键只开菜单（带指针落点），不切组、不弹原生菜单', async () => {
    const given = props();
    const view = mount(<GroupTabStrip {...given} />);
    const tab = view.query('[data-group-id="g2"]')!;
    await flush(() => { tab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(given.onSelect).toHaveBeenCalledWith('g2');

    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 34 });
    await flush(() => { tab.dispatchEvent(event); });
    expect(given.onOpenMenu).toHaveBeenCalledWith('g2', { x: 120, y: 34 }, false);
    expect(event.defaultPrevented).toBe(true);
    expect(given.onSelect).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('ContextMenu / Shift+F10 用页签左下角开菜单，并标记为键盘唤起', async () => {
    const given = props();
    const view = mount(<GroupTabStrip {...given} />);
    const tab = view.query('[data-group-id="g2"]') as HTMLElement;
    tab.getBoundingClientRect = rect;
    await flush(() => {
      tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true }));
    });
    expect(given.onOpenMenu).toHaveBeenLastCalledWith('g2', { x: 12, y: 44 }, true);
    await flush(() => {
      tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }));
    });
    expect(given.onOpenMenu).toHaveBeenLastCalledWith('g2', { x: 12, y: 44 }, true);
    expect(tab.getAttribute('aria-keyshortcuts')).toBe('Shift+F10');
    view.unmount();
  });

  it('方向键 / Home / End 只移动焦点，不切组', async () => {
    const given = props();
    const view = mount(<GroupTabStrip {...given} />);
    const first = view.query('[data-group-id="g1"]') as HTMLElement;
    first.focus();
    for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) {
      await flush(() => {
        (document.activeElement as HTMLElement).dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
        );
      });
    }
    expect(given.onSelect).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(view.query('[data-group-id="gd"]'));
    view.unmount();
  });

  it('触屏长按 550ms 开菜单；随后的 click 不切组；移动超过 8px 取消', async () => {
    vi.useFakeTimers();
    const given = props();
    const view = mount(<GroupTabStrip {...given} />);
    const tab = view.query('[data-group-id="g2"]') as HTMLElement;
    tab.getBoundingClientRect = rect;

    await flush(() => { tab.dispatchEvent(pointer('pointerdown', 100, 100, 'touch')); });
    await act(async () => { vi.advanceTimersByTime(550); });
    expect(given.onOpenMenu).toHaveBeenCalledWith('g2', { x: 12, y: 44 }, true);
    await flush(() => { tab.dispatchEvent(pointer('pointerup', 100, 100, 'touch')); });
    await flush(() => { tab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(given.onSelect).not.toHaveBeenCalled();

    vi.mocked(given.onOpenMenu).mockClear();
    await flush(() => { tab.dispatchEvent(pointer('pointerdown', 100, 100, 'touch')); });
    await flush(() => { tab.dispatchEvent(pointer('pointermove', 120, 100, 'touch')); });
    await act(async () => { vi.advanceTimersByTime(700); });
    expect(given.onOpenMenu).not.toHaveBeenCalled();
    view.unmount();
  });

  it('鼠标长按不开菜单；文档未就绪时不拦截原生右键', async () => {
    vi.useFakeTimers();
    const given = props();
    const view = mount(<GroupTabStrip {...given} />);
    const tab = view.query('[data-group-id="g1"]') as HTMLElement;
    await flush(() => { tab.dispatchEvent(pointer('pointerdown', 10, 10, 'mouse')); });
    await act(async () => { vi.advanceTimersByTime(700); });
    expect(given.onOpenMenu).not.toHaveBeenCalled();

    const disabled = props({ menuEnabled: false });
    view.rerender(<GroupTabStrip {...disabled} />);
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1, clientY: 2 });
    await flush(() => { tab.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(false);
    expect(disabled.onOpenMenu).not.toHaveBeenCalled();
    view.unmount();
  });

  it('菜单打开时目标页签带高亮属性，其它页签没有', () => {
    const view = mount(<GroupTabStrip {...props({ menuTargetId: 'g2' })} />);
    expect(view.query('[data-group-id="g2"]')?.getAttribute('data-tab-menu-target')).toBe('true');
    expect(view.query('[data-group-id="g1"]')?.getAttribute('data-tab-menu-target')).toBeNull();
    view.unmount();
  });
});
