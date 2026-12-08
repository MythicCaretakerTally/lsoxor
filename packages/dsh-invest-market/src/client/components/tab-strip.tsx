/**
 * 行情页的分类 tab 条。
 *
 * 行为与首页同源，已收口到 `dsh-invest-ui-primitives` 的 `TabList`；这里只把
 * `MarketCategory` 映射成条目并保留行情页自己的视觉类。
 *
 * @module dsh-invest-market/client/components/tab-strip
 */

import { createElement, type ReactElement } from 'react';
import { TabList } from 'dsh-invest-ui-primitives';
import type { MarketCategory, MarketCategoryId } from '../types.ts';

/** tab 条的入参。 */
export interface MarketTabStripProps {
  readonly categories: readonly MarketCategory[];
  readonly activeId: MarketCategoryId;
  readonly onSelect: (id: MarketCategoryId) => void;
  /** 无障碍名字（字典里的「行情分类」）。 */
  readonly label: string;
  /** 一个分类的显示名（由壳从语言面求值）。 */
  readonly titleOf: (category: MarketCategory) => string;
  /** 第 index 个标签的 DOM id（与面板的 aria-labelledby 对应）。 */
  readonly idOf: (index: number) => string;
  /** 第 index 个面板的 DOM id（标签的 aria-controls）。 */
  readonly panelIdOf: (index: number) => string;
}

/**
 * 分类 tab 条。
 * @param props - 分类、当前项与回调。
 * @returns tablist 节点。
 */
export function MarketTabStrip(props: MarketTabStripProps): ReactElement {
  return createElement(TabList, {
    items: props.categories.map((category) => ({
      value: category.id,
      label: props.titleOf(category),
      data: { 'data-category': category.id },
    })),
    value: props.activeId,
    onValueChange: (value: string) => { props.onSelect(value as MarketCategoryId); },
    label: props.label,
    idOf: (_value: string, index: number) => props.idOf(index),
    panelIdOf: (_value: string, index: number) => props.panelIdOf(index),
    className: 'dsh-invest-market-stick',
    itemClassName: 'dsh-invest-market-tab',
  });
}
