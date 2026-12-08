/**
 * 分组数据操作:改名、同层移动、级联删除、成员计数。
 */

import { describe, expect, it } from 'vitest';
import type { WatchlistGroup, WatchlistItem } from 'dsh-invest/client/service';
import {
  deleteGroupTree,
  groupFallbackAfterDelete,
  groupMemberCount,
  groupNameTaken,
  groupSiblings,
  groupSubtreeIds,
  moveGroupAmongSiblings,
  renameGroup,
} from '../../src/client/group-ops.ts';
import { GROUP_ALL } from '../../src/client/query.ts';

function group(id: string, patch: Partial<WatchlistGroup> = {}): WatchlistGroup {
  return { id, name: id.toUpperCase(), parentId: null, order: 0, ...patch };
}

const GROUPS: readonly WatchlistGroup[] = [
  group('g1', { order: 0 }),
  group('g2', { order: 1 }),
  group('g1a', { parentId: 'g1', order: 0 }),
  group('g1b', { parentId: 'g1', order: 1 }),
];

function item(id: string, groupId: string): WatchlistItem {
  return { id, venue: 'tencent', ticker: id, groupId, order: 0, addedAt: 1 };
}

const ITEMS: readonly WatchlistItem[] = [
  item('600519', 'g1'),
  item('000001', 'g1a'),
  item('300750', 'g2'),
];

describe('groupSubtreeIds / groupMemberCount', () => {
  it('自己 + 全部后代;成员数只算这些分组里的 membership', () => {
    expect([...groupSubtreeIds(GROUPS, 'g1')].sort()).toEqual(['g1', 'g1a', 'g1b']);
    expect(groupMemberCount(GROUPS, ITEMS, 'g1')).toBe(2);
    expect(groupMemberCount(GROUPS, ITEMS, 'g2')).toBe(1);
    expect(groupMemberCount(GROUPS, ITEMS, 'g1b')).toBe(0);
  });
});

describe('groupSiblings / moveGroupAmongSiblings', () => {
  it('同层兄弟按显示顺序;上下移动只改同层 order', () => {
    expect(groupSiblings(GROUPS, group('g1a', { parentId: 'g1' })).map((one) => one.id))
      .toEqual(['g1a', 'g1b']);

    const moved = moveGroupAmongSiblings(GROUPS, 'g1a', 1);
    expect(moved?.filter((one) => one.parentId === 'g1').map((one) => [one.id, one.order]))
      .toEqual([['g1a', 1], ['g1b', 0]]);
    // 顶层分组不被这次移动改 order。
    expect(moved?.find((one) => one.id === 'g1')?.order).toBe(0);

    expect(moveGroupAmongSiblings(GROUPS, 'g1b', 1)).toBeUndefined();
    expect(moveGroupAmongSiblings(GROUPS, 'g1a', -1)).toBeUndefined();
    expect(moveGroupAmongSiblings(GROUPS, 'missing', 1)).toBeUndefined();
  });

  it('父分组移动时子树跟着父分组,子分组 order 不变', () => {
    const moved = moveGroupAmongSiblings(GROUPS, 'g1', 1);
    expect(moved?.filter((one) => one.parentId === null).map((one) => [one.id, one.order]))
      .toEqual([['g1', 1], ['g2', 0]]);
    expect(moved?.find((one) => one.id === 'g1a')?.order).toBe(0);
  });
});

describe('groupNameTaken / renameGroup', () => {
  it('去首尾空白后整份文档精确比较;大小写不同不算同名', () => {
    expect(groupNameTaken(GROUPS, ' G1 ')).toBe(true);
    expect(groupNameTaken(GROUPS, 'G1', 'g1')).toBe(false);
    expect(groupNameTaken(GROUPS, 'g1')).toBe(false);
    expect(groupNameTaken(GROUPS, '')).toBe(false);
  });

  it('改名成功返回新数组;空 / 未变 / 同名 / 未知 id 各自给出原因', () => {
    const renamed = renameGroup(GROUPS, 'g1', ' 科技 ');
    expect(renamed.ok && renamed.groups.find((one) => one.id === 'g1')?.name).toBe('科技');
    expect(renameGroup(GROUPS, 'g1', '   ')).toEqual({ ok: false, reason: 'empty' });
    expect(renameGroup(GROUPS, 'g1', ' G1 ')).toEqual({ ok: false, reason: 'unchanged' });
    expect(renameGroup(GROUPS, 'g1', 'G2')).toEqual({ ok: false, reason: 'duplicate' });
    expect(renameGroup(GROUPS, 'missing', '科技')).toEqual({ ok: false, reason: 'missing' });
  });
});

describe('deleteGroupTree / groupFallbackAfterDelete', () => {
  it('删父分组时子树与成员一起删,其它分组不动', () => {
    const next = deleteGroupTree(GROUPS, ITEMS, 'g1');
    expect(next?.groups.map((one) => one.id)).toEqual(['g2']);
    expect(next?.items.map((one) => one.id)).toEqual(['300750']);
    expect(deleteGroupTree(GROUPS, ITEMS, 'missing')).toBeUndefined();
  });

  it('落点是父分组,顶层分组回到「全部」', () => {
    expect(groupFallbackAfterDelete(GROUPS, 'g1a')).toBe('g1');
    expect(groupFallbackAfterDelete(GROUPS, 'g1')).toBe(GROUP_ALL);
    expect(groupFallbackAfterDelete(GROUPS, 'missing')).toBe(GROUP_ALL);
  });
});
