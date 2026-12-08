/**
 * 首页的 tab 条。
 *
 * 行为（WAI-ARIA tabs、roving tabindex、方向键/Home/End、焦点跟随）已收口到
 * `dsh-invest-ui-primitives` 的 `TabList`；这里只把 `HomeTab` 映射成它的条目，
 * 并保留首页自己的 `dsh-invest-home-stick` / `dsh-invest-home-tab` 视觉类。
 *
 * @module dsh-invest-home/client/components/tab-strip
 */

import { createElement, type ReactElement } from 'react';
import { TabList } from 'dsh-invest-ui-primitives';
import type { HomeTab } from '../slots.ts';

/** tab 条的 props。 */
export interface TabStripProps {
  readonly tabs: readonly HomeTab[];
  readonly activeId: string;
  readonly onSelect: (id: string) => void;
  /** 无障碍名字（首页字典里的「首页内容标签」）。 */
  readonly label: string;
  /** 第 index 个标签的 DOM id（与面板的 aria-labelledby 对应）。 */
  readonly idOf: (index: number) => string;
  /** 第 index 个面板的 DOM id（标签的 aria-controls）。 */
  readonly panelIdOf: (index: number) => string;
}

/**
 * tab 条。
 * @param props - 标签、当前项与回调。
 * @returns tablist 节点。
 */
export function TabStrip(props: TabStripProps): ReactElement {
  return createElement(TabList, {
    items: props.tabs.map((tab) => ({ value: tab.id, label: tab.title })),
    value: props.activeId,
    onValueChange: props.onSelect,
    label: props.label,
    idOf: (_value: string, index: number) => props.idOf(index),
    panelIdOf: (_value: string, index: number) => props.panelIdOf(index),
    className: 'dsh-invest-home-stick',
    itemClassName: 'dsh-invest-home-tab',
  });
}
