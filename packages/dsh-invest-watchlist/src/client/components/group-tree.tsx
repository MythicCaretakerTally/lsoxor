// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分组树(最多两级)。
 *
 * 计数与均值来自纯函数 `groupStats`;选中父分组时表格包含它的直接子分组,
 * 所以这里的计数与表格行数能对上(「全部」按标的去重)。
 *
 * @module dsh-invest-watchlist/client/components/group-tree
 */

import { createElement, type ReactElement } from 'react';
import type { WatchlistGroup } from 'dsh-invest/client/service';
import type { Translate } from '../i18n.ts';
import { GROUP_ALL, byOrderThenName, type GroupStat } from '../query.ts';

/** props。 */
export interface GroupTreeProps {
  readonly groups: readonly WatchlistGroup[];
  readonly stats: ReadonlyMap<string, GroupStat>;
  readonly activeGroup: string;
  readonly t: Translate;
  onSelect(groupId: string): void;
}

/**
 * 「全部」值不值得单独占一行。
 *
 * 只有一个分组时它与那个分组是同一批 membership:两行内容一样,看起来像两个视图,
 * 还让选中态指着树里画不出来的哨兵 id。0 个分组时「全部」仍是唯一入口,保留。
 * 分组下拉复用同一个判断,免得下拉里多出一条树上没有的选项。
 * @param groups - 全部分组。
 * @returns 是否画「全部」行。
 */
export function showAllRow(groups: readonly WatchlistGroup[]): boolean {
  return groups.length !== 1;
}

/** 一层的排序。 */
function sortLayer(groups: readonly WatchlistGroup[], parentId: string | null): WatchlistGroup[] {
  return groups
    .filter((group) => (group.parentId ?? null) === parentId)
    .sort(byOrderThenName);
}

/**
 * 分组树。
 * @param props - 分组、统计、选中与回调。
 * @returns 导航节点。
 */
export function GroupTree(props: GroupTreeProps): ReactElement {
  /*
   * 计数/均值只在**分组自己的行**上写:
   *  · 「全部」不写 —— 顶上那行状态已经写了总数与总均值,同一句话不说两遍;
   *  · 只有一个分组时也不写 —— 它说的就是「全部」。
   * 两个以上分组时,每行自己的计数是唯一能看到它的地方,保留。
   */
  const metaOf = (group: WatchlistGroup | null): ReactElement | null => {
    if (group === null || props.groups.length === 1) return null;
    const stat = props.stats.get(group.id);
    const pct = stat?.avgPct;
    return createElement('span', { className: 'dsh-invest-watchlist-group-meta' },
      `${props.t('group.count', { n: stat?.count ?? 0 })} · `
      + (pct === undefined ? '—' : `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`));
  };

  const button = (group: WatchlistGroup | null, level: number): ReactElement => {
    const id = group?.id ?? GROUP_ALL;
    const active = props.activeGroup === id;
    const name = group?.name ?? props.t('group.all');
    return createElement('button', {
      key: id,
      type: 'button',
      className: `dsh-invest-watchlist-group${active ? ' is-active' : ''}${level > 0 ? ' is-child' : ''}`,
      'aria-pressed': active,
      'data-group-id': id,
      onClick: () => props.onSelect(id),
    },
    createElement('span', null, name),
    metaOf(group));
  };

  const nodes: ReactElement[] = showAllRow(props.groups) ? [button(null, 0)] : [];
  for (const parent of sortLayer(props.groups, null)) {
    nodes.push(button(parent, 0));
    for (const child of sortLayer(props.groups, parent.id)) {
      nodes.push(button(child, 1));
    }
  }
  return createElement('nav', {
    className: 'dsh-invest-watchlist-sidebar',
    'aria-label': props.t('surface.groups'),
  }, ...nodes);
}
