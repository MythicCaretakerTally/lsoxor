// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 自定义导航弹层：卡片内容、勾选、拖拽手柄的键盘排序、保存载荷与失败态。
 *
 * jsdom 没有布局，pointer 拖拽的命中测试放到 e2e；这里钉的是**纯排序语义**与
 * 用户能看到的每一项。
 */

import { createElement } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { NavEditor, moveRowTo, type NavEditorRow } from '../../src/client/components/nav-editor.tsx';
import type { InvestNavEntry } from '../../src/client/invest/nav.ts';
import { flush, mount } from './helpers/kit.ts';

/** 带 `{name}` 插值的翻译器。 */
const t = (key: string, params?: Record<string, string | number>): string => {
  if (params === undefined) return key;
  return `${key} ${Object.values(params).join(' ')}`;
};

/** 造一行。 */
function row(id: string, visible = true, description?: string): NavEditorRow {
  const entry: InvestNavEntry = {
    id,
    title: id.toUpperCase(),
    ...(description === undefined ? {} : { description }),
    icon: (size) => createElement('svg', { 'data-icon': id, width: size }),
    component: () => null,
  };
  return { entry, visible };
}

/** 标准三行。 */
function rows(): NavEditorRow[] {
  return [row('chart', true, 'K 线图'), row('watchlist', true, '自选表'), row('strategy', false, '策略与运行')];
}

/** 渲染。 */
function render(overrides: Partial<Parameters<typeof NavEditor>[0]> = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const view = mount(createElement(NavEditor, {
    rows: rows(),
    t,
    saving: false,
    unavailable: false,
    onCancel,
    onConfirm,
    ...overrides,
  }));
  return { view, onConfirm, onCancel };
}

describe('moveRowTo', () => {
  const list = [row('a'), row('b'), row('c')];

  test('往下拖：目标后半段 = 插到它后面', () => {
    expect(moveRowTo(list, 'a', 2).map((one) => one.entry.id)).toEqual(['b', 'a', 'c']);
  });

  test('往上拖：目标前半段 = 插到它前面', () => {
    expect(moveRowTo(list, 'c', 0).map((one) => one.entry.id)).toEqual(['c', 'a', 'b']);
  });

  test('原地/相邻空操作与越界夹紧', () => {
    expect(moveRowTo(list, 'a', 0).map((one) => one.entry.id)).toEqual(['a', 'b', 'c']);
    expect(moveRowTo(list, 'a', 1).map((one) => one.entry.id)).toEqual(['a', 'b', 'c']);
    expect(moveRowTo(list, 'a', 99).map((one) => one.entry.id)).toEqual(['b', 'c', 'a']);
    expect(moveRowTo(list, 'missing', 0).map((one) => one.entry.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('卡片', () => {
  test('每页一张卡：图标、标题、说明、勾选状态', () => {
    const { view } = render();
    const cards = [...view.queryAll('.dsh-invest-nav-editor-row')] as HTMLElement[];
    expect(cards).toHaveLength(3);
    expect(cards.map((card) => card.getAttribute('data-nav-id'))).toEqual(['chart', 'watchlist', 'strategy']);
    expect(cards[0]?.textContent).toContain('CHART');
    expect(cards[0]?.textContent).toContain('K 线图');
    expect(cards[0]?.querySelector('.dsh-invest-nav-editor-icon svg')?.getAttribute('data-icon')).toBe('chart');
    const toggles = view.queryAll('input[type="checkbox"]') as HTMLInputElement[];
    expect(toggles.map((one) => one.checked)).toEqual([true, true, false]);
    expect(cards.map((card) => card.getAttribute('data-visible'))).toEqual(['true', 'true', 'false']);
    // 手柄是可点/可键盘操作的按钮，不是装饰。
    const handles = [...view.queryAll('.dsh-invest-nav-editor-handle')] as HTMLButtonElement[];
    expect(handles).toHaveLength(3);
    expect(handles[0]?.tagName).toBe('BUTTON');
    view.unmount();
  });

  test('勾选切换可见；全部隐藏时保存禁用并给出可断言的说明', async () => {
    const { view, onConfirm } = render();
    const toggles = view.queryAll('input[type="checkbox"]') as HTMLInputElement[];
    // 第三项初始就是隐藏的；勾掉前两项后全部隐藏。
    await flush(() => { toggles[0]!.click(); toggles[1]!.click(); });
    expect(toggles.map((one) => one.checked)).toEqual([false, false, false]);
    expect(view.query('.dsh-invest-nav-editor-alert')?.textContent).toContain('nav.editor.atLeastOne');
    const save = view.query('.dsh-invest-nav-editor-save') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    save.click();
    expect(onConfirm).not.toHaveBeenCalled();
    view.unmount();
  });
});

describe('排序', () => {
  test('手柄上 ArrowDown / ArrowUp 调整顺序，焦点留在同一个页面', async () => {
    const { view, onConfirm } = render();
    const first = view.query('[data-nav-handle="chart"]') as HTMLButtonElement;
    await flush(() => {
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    });
    let ids = [...view.queryAll('.dsh-invest-nav-editor-row')].map((one) => one.getAttribute('data-nav-id'));
    expect(ids).toEqual(['watchlist', 'chart', 'strategy']);
    expect(document.activeElement).toBe(view.query('[data-nav-handle="chart"]'));

    const chart = view.query('[data-nav-handle="chart"]') as HTMLButtonElement;
    await flush(() => {
      chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    });
    ids = [...view.queryAll('.dsh-invest-nav-editor-row')].map((one) => one.getAttribute('data-nav-id'));
    expect(ids).toEqual(['chart', 'watchlist', 'strategy']);

    // 顺序就是提交顺序。
    const save = view.query('.dsh-invest-nav-editor-save') as HTMLButtonElement;
    save.click();
    expect(onConfirm).toHaveBeenCalledWith([
      { id: 'chart', visible: true },
      { id: 'watchlist', visible: true },
      { id: 'strategy', visible: false },
    ]);
    view.unmount();
  });
});

describe('关闭与失败态', () => {
  test('取消、遮罩、Esc 都只取消草稿', async () => {
    const { view, onCancel } = render();
    (view.query('.dsh-invest-nav-editor-cancel') as HTMLButtonElement).click();
    expect(onCancel).toHaveBeenCalledTimes(1);

    (view.query('.dsh-invest-nav-editor-scrim') as HTMLElement).click();
    expect(onCancel).toHaveBeenCalledTimes(2);

    await flush(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onCancel).toHaveBeenCalledTimes(3);
    view.unmount();
  });

  test('浏览器不能保存（隐私模式）：禁用保存并给出可断言的说明', () => {
    const unavailable = render({ unavailable: true });
    expect((unavailable.view.query('.dsh-invest-nav-editor-save') as HTMLButtonElement).disabled).toBe(true);
    expect(unavailable.view.text()).toContain('nav.editor.unavailable');
    unavailable.view.unmount();
  });

  test('保存失败显示可读原因；保存中按钮禁用并改文案', () => {
    const failed = render({ error: 'disk full' });
    expect(failed.view.query('.dsh-invest-nav-editor-alert')?.textContent).toContain('disk full');
    const saving = render({ saving: true });
    const save = saving.view.query('.dsh-invest-nav-editor-save') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(save.textContent).toBe('nav.editor.saving');
    failed.view.unmount();
    saving.view.unmount();
  });

  test('打开时焦点在标题上（读屏先念对话框名）', () => {
    const { view } = render();
    const title = view.query('.dsh-invest-nav-editor-title');
    expect(document.activeElement).toBe(title);
    view.unmount();
  });
});
