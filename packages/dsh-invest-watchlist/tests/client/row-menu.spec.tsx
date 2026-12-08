/**
 * 行菜单 → 宿主 Menu 条目:图标、子菜单与按 id 回查。
 */

import { describe, expect, it } from 'vitest';
import { rowActionById, rowMenuEntries } from '../../src/client/components/row-menu.tsx';
import type { RowAction } from '../../src/client/actions.ts';

const actions: RowAction[] = [
  { id: 'a', label: 'A', icon: 'remove', run: () => undefined },
  {
    id: 'b',
    label: 'B',
    icon: 'move',
    run: () => undefined,
    children: [{ id: 'b1', label: 'B1', run: () => undefined }],
  },
  { id: 'c', label: 'C', run: () => undefined },
];

describe('row-menu', () => {
  it('内建动作带图标;没有语义名的注入动作只画文字', () => {
    const entries = rowMenuEntries(actions);
    expect(entries.map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
    expect(entries[0]).toHaveProperty('icon');
    expect(entries[1]).toHaveProperty('icon');
    expect(entries[2]).not.toHaveProperty('icon');
  });

  it('子动作成为宿主的子菜单', () => {
    const entries = rowMenuEntries(actions);
    expect(entries[1]).toMatchObject({ submenu: [{ id: 'b1', label: 'B1' }] });
    expect(entries[0]).not.toHaveProperty('submenu');
  });

  it('按 id 找动作:顶层与子菜单都能找到', () => {
    expect(rowActionById(actions, 'a')).toBe(actions[0]);
    expect(rowActionById(actions, 'b1')).toBe(actions[1]?.children?.[0]);
    expect(rowActionById(actions, 'missing')).toBeUndefined();
  });
});
