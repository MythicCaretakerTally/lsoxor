// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 粘滞 tab 条：ARIA tabs 模式、键盘与 reveal。
 *
 * @module dsh-invest-market/tests/client/tab-strip
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { MarketTabStrip } from '../../src/client/components/tab-strip.tsx';
import { MARKET_CATEGORY_IDS } from '../../src/client/category-meta.ts';
import type { MarketCategory, MarketCategoryId } from '../../src/client/types.ts';
import { flush, mount, type Mounted } from './helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 只给 tab 条用的最小分类（icon/component 不会被渲染）。 */
function category(id: MarketCategoryId): MarketCategory {
  return {
    id,
    titleKey: 'category.global',
    summaryKey: 'category.global.summary',
    coverage: 'full',
    datasets: [],
    icon: () => null,
    component: () => null,
  } as unknown as MarketCategory;
}

const CATEGORIES = MARKET_CATEGORY_IDS.map(category);

/** tab 条元素（当前项 + 选择回调）。 */
function strip(activeId: MarketCategoryId, onSelect: (id: MarketCategoryId) => void) {
  return createElement(MarketTabStrip, {
    categories: CATEGORIES,
    activeId,
    onSelect,
    label: '行情分类',
    titleOf: (one) => one.id,
    idOf: (index) => `tab-${index}`,
    panelIdOf: (index) => `panel-${index}`,
  });
}

describe('MarketTabStrip', () => {
  it('role=tablist，十项按注册顺序，只有当前项 aria-selected', () => {
    mounted = mount(strip('a-share', vi.fn()));
    const list = mounted.query('[role="tablist"]');
    expect(list?.getAttribute('aria-label')).toBe('行情分类');
    expect(list?.getAttribute('aria-orientation')).toBe('horizontal');
    const tabs = mounted.queryAll('[role="tab"]');
    expect(tabs.map((one) => one.textContent)).toEqual([...MARKET_CATEGORY_IDS]);
    expect(tabs.filter((one) => one.getAttribute('aria-selected') === 'true')).toHaveLength(1);
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true');
    // aria-controls 指向对应面板，id 与面板的 aria-labelledby 对得上。
    expect(tabs[1]?.getAttribute('aria-controls')).toBe('panel-1');
    expect(tabs[1]?.getAttribute('id')).toBe('tab-1');
  });

  it('roving tabindex：只有选中项在 Tab 顺序里', () => {
    mounted = mount(strip('hk', vi.fn()));
    const tabs = mounted.queryAll('[role="tab"]');
    expect(tabs.map((one) => one.getAttribute('tabindex'))).toEqual(
      tabs.map((_, index) => (index === 2 ? '0' : '-1')),
    );
  });

  it('点击标签调用 onSelect(id)', async () => {
    const onSelect = vi.fn();
    mounted = mount(strip('global', onSelect));
    const tabs = mounted.queryAll('[role="tab"]');
    await flush(() => { (tabs[3] as HTMLElement).click(); });
    expect(onSelect).toHaveBeenCalledWith('us');
  });

  it('键盘：ArrowRight/ArrowLeft 循环，Home/End 到端点', async () => {
    const onSelect = vi.fn();
    mounted = mount(strip('a-share', onSelect));
    const list = mounted.query('[role="tablist"]') as HTMLElement;
    const press = async (key: string): Promise<void> => {
      await flush(() => {
        list.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    };
    await press('ArrowRight');
    expect(onSelect).toHaveBeenLastCalledWith('hk');
    await press('ArrowLeft');
    expect(onSelect).toHaveBeenLastCalledWith('global');
    await press('Home');
    expect(onSelect).toHaveBeenLastCalledWith('global');
    await press('End');
    expect(onSelect).toHaveBeenLastCalledWith('all');
    // 选择是受控的：把当前项挪回第一项，再往左才谈得上回绕。
    mounted.rerender(strip('global', onSelect));
    await flush();
    await press('ArrowLeft');
    expect(onSelect).toHaveBeenLastCalledWith('all');
  });

  it('切页后把当前项滚进可视区（最近距离，不滚整页）', async () => {
    mounted = mount(strip('global', vi.fn()));
    const tabs = mounted.queryAll('[role="tab"]') as HTMLElement[];
    const reveal = vi.fn();
    tabs[3]!.scrollIntoView = reveal;
    mounted.rerender(strip('us', vi.fn()));
    await flush();
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(reveal).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
  });
});
