// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 全部分类页：九类索引、覆盖度与切换。
 *
 * @module dsh-invest-market/tests/client/tabs/all-categories-tab
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { AllCategoriesTab } from '../../../src/client/tabs/all-categories-tab.tsx';
import { createLocaleSource } from '../../../src/client/i18n.ts';
import { CATEGORY_META } from '../../../src/client/category-meta.ts';
import type { MarketCategory, MarketTabProps } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';
import { framesData } from '../helpers/data.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 真实注册表（icon 给一个可断言的占位节点）。 */
const CATEGORIES: readonly MarketCategory[] = CATEGORY_META.map((meta) => ({
  ...meta,
  icon: (size: number) => createElement('span', { 'data-icon-size': size }, meta.id.slice(0, 1)),
  component: () => null,
}) as unknown as MarketCategory);

/** 挂全部分类页。 */
function mountAll(options: {
  readonly activeId?: MarketTabProps['activeId'];
  readonly onRestartGuide?: () => void;
} = {}): { view: Mounted; calls: () => number; selectTab: ReturnType<typeof vi.fn> } {
  const fake = framesData({});
  const selectTab = vi.fn();
  const props: MarketTabProps = {
    data: fake.api,
    localeSource: createLocaleSource(),
    nonce: 0,
    active: true,
    activeId: options.activeId ?? 'all',
    categories: CATEGORIES,
    selectTab,
    ...(options.onRestartGuide === undefined ? {} : { onRestartGuide: options.onRestartGuide }),
  };
  return { view: mount(createElement(AllCategoriesTab, props)), calls: fake.calls, selectTab };
}

describe('AllCategoriesTab', () => {
  it('九行、不含「全部分类」自己，顺序与注册表一致', async () => {
    const { view } = mountAll();
    mounted = view;
    await flush();
    const rows = view.queryAll('.dsh-invest-market-category-row');
    expect(rows.map((one) => one.getAttribute('data-category'))).toEqual([
      'global', 'a-share', 'hk', 'us', 'crypto', 'etf', 'futures', 'gold', 'convertible',
    ]);
    expect(view.text()).toContain('A-shares');
  });

  it('覆盖度徽标：每行都有，完整与部分各归各位', async () => {
    const { view } = mountAll();
    mounted = view;
    await flush();
    const badge = (id: string): string => {
      const row = view.queryAll('.dsh-invest-market-category-row')
        .find((one) => one.getAttribute('data-category') === id);
      return row?.querySelector('.dsh-invest-market-category-badge')?.textContent ?? '';
    };
    expect(badge('global')).toBe('Full');
    expect(badge('crypto')).toBe('Full');
    expect(badge('hk')).toBe('Partial');
    expect(badge('etf')).toBe('Partial');
    // 十个分类都有界面后不再有 none；每行都仍必须带一个徽标。
    const badges = view.queryAll('.dsh-invest-market-category-badge');
    expect(badges).toHaveLength(9);
    const row = view.queryAll('.dsh-invest-market-category-row')
      .find((one) => one.getAttribute('data-category') === 'futures');
    expect(row?.querySelector('.dsh-invest-market-category-badge')?.className).toContain('is-partial');
  });

  it('点一行切到那个分类', async () => {
    const { view, selectTab } = mountAll();
    mounted = view;
    await flush();
    const row = view.queryAll('.dsh-invest-market-category-row')
      .find((one) => one.getAttribute('data-category') === 'a-share') as HTMLElement | undefined;
    await flush(() => { row?.click(); });
    expect(selectTab).toHaveBeenCalledWith('a-share');
  });

  it('当前分类标 aria-current=page', async () => {
    const { view } = mountAll({ activeId: 'hk' });
    mounted = view;
    await flush();
    const current = view.queryAll('.dsh-invest-market-category-row')
      .filter((one) => one.getAttribute('aria-current') === 'page');
    expect(current).toHaveLength(1);
    expect(current[0]?.getAttribute('data-category')).toBe('hk');
  });

  it('本页不订阅任何 dataset', async () => {
    const { calls } = mountAll();
    await flush();
    expect(calls()).toBe(0);
  });

  it('只给引导入口，不写数据源说明', async () => {
    const onRestartGuide = vi.fn();
    const { view } = mountAll({ onRestartGuide });
    mounted = view;
    await flush();
    expect(view.text()).not.toContain('About the data');
    const action = view.query('.dsh-invest-market-guide-entry .dsh-invest-market-empty-card-action') as HTMLElement | null;
    await flush(() => { action?.click(); });
    expect(onRestartGuide).toHaveBeenCalledTimes(1);
  });

  it('图标拿到统一的尺寸（不靠 CSS 猜）', async () => {
    const { view } = mountAll();
    mounted = view;
    await flush();
    expect(view.queryAll('.dsh-invest-market-category-icon [data-icon-size]')).toHaveLength(9);
  });
});
