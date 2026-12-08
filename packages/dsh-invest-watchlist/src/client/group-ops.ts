// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分组的数据操作（纯函数）。
 *
 * 分组管理页与分组页签的右键菜单共用这一份：改名、同层移动、级联删除、成员计数。
 * 两处各写一遍时，删除的级联范围与排序的“同层”判据会慢慢分叉。
 *
 * @module dsh-invest-watchlist/client/group-ops
 */

import type { WatchlistGroup, WatchlistItem } from 'dsh-invest/client/service';
import { GROUP_ALL, byOrderThenName } from './query.ts';

/** 一组分组的 id：自己 + 全部后代。 */
export function groupSubtreeIds(groups: readonly WatchlistGroup[], id: string): ReadonlySet<string> {
  const ids = new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const group of groups) {
      if (group.parentId !== null && ids.has(group.parentId) && !ids.has(group.id)) {
        ids.add(group.id);
        changed = true;
      }
    }
  }
  return ids;
}

/** 组内 membership（含子组，保持文档顺序）。 */
export function groupItemsOf(
  groups: readonly WatchlistGroup[],
  items: readonly WatchlistItem[],
  id: string,
): WatchlistItem[] {
  const ids = groupSubtreeIds(groups, id);
  return items.filter((item) => ids.has(item.groupId));
}

/** 一组分组（含子组）里的 membership 数。 */
export function groupMemberCount(
  groups: readonly WatchlistGroup[],
  items: readonly WatchlistItem[],
  id: string,
): number {
  return groupItemsOf(groups, items, id).length;
}

/** 同层兄弟：同一个父分组（顶层为 `null`），按显示顺序。 */
export function groupSiblings(
  groups: readonly WatchlistGroup[],
  group: WatchlistGroup,
): WatchlistGroup[] {
  return groups
    .filter((one) => (one.parentId ?? null) === (group.parentId ?? null))
    .sort(byOrderThenName);
}

/**
 * 在同一个父分组内上移 / 下移一位。
 *
 * 返回新数组（同层 `order` = 下标，其余字段原样）；已在端点或未知 id 时
 * `undefined`，调用方据此不写盘。
 */
export function moveGroupAmongSiblings(
  groups: readonly WatchlistGroup[],
  id: string,
  delta: -1 | 1,
): WatchlistGroup[] | undefined {
  const target = groups.find((one) => one.id === id);
  if (target === undefined) return undefined;
  const siblings = groupSiblings(groups, target);
  const at = siblings.findIndex((one) => one.id === id);
  const to = at + delta;
  if (at < 0 || to < 0 || to >= siblings.length) return undefined;
  const next = [...siblings];
  [next[at], next[to]] = [next[to]!, next[at]!];
  const orders = new Map(next.map((one, index) => [one.id, index]));
  return groups.map((one) => (
    orders.has(one.id) ? { ...one, order: orders.get(one.id)! } : one
  ));
}

/** 整份文档里是否已有这个名字（去首尾空白后精确比较）。 */
export function groupNameTaken(
  groups: readonly WatchlistGroup[],
  name: string,
  exceptId?: string,
): boolean {
  const wanted = name.trim();
  if (wanted === '') return false;
  return groups.some((one) => one.id !== exceptId && one.name.trim() === wanted);
}

/** 改名的结果；没写盘的原因分开给，弹窗据此显示。 */
export type GroupRenameOutcome =
  | { readonly ok: true; readonly groups: WatchlistGroup[] }
  | { readonly ok: false; readonly reason: 'empty' | 'unchanged' | 'duplicate' | 'missing' };

/** 改名；`empty` / `unchanged` / `duplicate` / `missing` 都不产生新数组。 */
export function renameGroup(
  groups: readonly WatchlistGroup[],
  id: string,
  name: string,
): GroupRenameOutcome {
  const wanted = name.trim();
  if (wanted === '') return { ok: false, reason: 'empty' };
  const target = groups.find((one) => one.id === id);
  if (target === undefined) return { ok: false, reason: 'missing' };
  if (target.name.trim() === wanted) return { ok: false, reason: 'unchanged' };
  if (groupNameTaken(groups, wanted, id)) return { ok: false, reason: 'duplicate' };
  return {
    ok: true,
    groups: groups.map((one) => (one.id === id ? { ...one, name: wanted } : one)),
  };
}

/** 删除一组分组、它的子树与其中全部 membership；未知 id 时 `undefined`。 */
export function deleteGroupTree(
  groups: readonly WatchlistGroup[],
  items: readonly WatchlistItem[],
  id: string,
): { readonly groups: WatchlistGroup[]; readonly items: WatchlistItem[] } | undefined {
  if (!groups.some((one) => one.id === id)) return undefined;
  const ids = groupSubtreeIds(groups, id);
  return {
    groups: groups.filter((one) => !ids.has(one.id)),
    items: items.filter((one) => !ids.has(one.groupId)),
  };
}

/** 删除后的落点：父分组，其次「全部」。 */
export function groupFallbackAfterDelete(
  groups: readonly WatchlistGroup[],
  deletedId: string,
): string {
  const target = groups.find((one) => one.id === deletedId);
  const parentId = target?.parentId ?? null;
  if (parentId !== null && groups.some((one) => one.id === parentId)) return parentId;
  return GROUP_ALL;
}
