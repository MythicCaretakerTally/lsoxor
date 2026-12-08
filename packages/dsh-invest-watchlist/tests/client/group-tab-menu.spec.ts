// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分组页签菜单模型：条目、顺序、禁用与颜色子菜单。
 */

import { describe, expect, it } from 'vitest';
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives';
import type { WatchlistGroup, WatchlistItem } from 'dsh-invest/client/service';
import {
  GROUP_COLOR_ACTION_PREFIX,
  GROUP_TAB_ACTION,
  groupTabMenuEntries,
  type GroupTabMenuInput,
  type GroupTabMenuTarget,
} from '../../src/client/components/group-tab-menu.tsx';
import { DICT_EN, interpolate, type Translate } from '../../src/client/i18n.ts';

const t: Translate = (key, vars) => interpolate(DICT_EN[key as keyof typeof DICT_EN] ?? String(key), vars);

function group(id: string, patch: Partial<WatchlistGroup> = {}): WatchlistGroup {
  return { id, name: id.toUpperCase(), parentId: null, order: 0, ...patch };
}

const GROUPS: readonly WatchlistGroup[] = [
  group('g1', { order: 0, color: 'blue' }),
  group('g2', { order: 1 }),
  group('g1a', { parentId: 'g1', order: 0 }),
  group('gd', {
    order: 2,
    dynamic: { prompt: 'x', provider: 'p', model: 'm', refreshMode: 'sql' },
  }),
];

function item(id: string, groupId: string): WatchlistItem {
  return { id, venue: 'tencent', ticker: id, groupId, order: 0, addedAt: 1 };
}

const ITEMS: readonly WatchlistItem[] = [item('600519', 'g1'), item('000001', 'g1a')];

function entries(target: GroupTabMenuTarget, patch: Partial<GroupTabMenuInput> = {}): MenuEntry[] {
  return groupTabMenuEntries({
    target,
    groups: GROUPS,
    items: ITEMS,
    dynamicBusy: false,
    locale: 'en',
    t,
    ...patch,
  });
}

function ids(rows: readonly MenuEntry[]): string[] {
  return rows.map((row) => ('type' in row ? `${row.type}:${row.id}` : row.id));
}

function rowOf(rows: readonly MenuEntry[], id: string): Extract<MenuEntry, { id: string }> {
  const row = rows.find((one) => one.id === id && !('type' in one));
  if (row === undefined) throw new Error(`missing row ${id}`);
  return row as Extract<MenuEntry, { id: string }>;
}

describe('groupTabMenuEntries', () => {
  it('普通分组：目标名 + 改名 / 颜色 / 上移下移 / 分享 / 删除 / 管理', () => {
    const rows = entries({ kind: 'group', groupId: 'g2' });
    expect(ids(rows)).toEqual([
      'label:group-target',
      GROUP_TAB_ACTION.rename,
      GROUP_TAB_ACTION.color,
      'separator:structure-separator',
      GROUP_TAB_ACTION.moveUp,
      GROUP_TAB_ACTION.moveDown,
      GROUP_TAB_ACTION.share,
      'separator:delete-separator',
      GROUP_TAB_ACTION.delete,
      GROUP_TAB_ACTION.manage,
    ]);
    const label = rows[0]!;
    expect('type' in label && label.type === 'label' && label.text).toBe('G2 · 0 symbols');
    expect(rowOf(rows, GROUP_TAB_ACTION.moveUp)).toMatchObject({ disabled: false });
    expect(rowOf(rows, GROUP_TAB_ACTION.moveDown)).toMatchObject({ disabled: false });
    expect(rows.at(-2)).toMatchObject({ danger: true });
  });

  it('同层端点禁用移动；子分组只与同层兄弟比较', () => {
    const single = entries({ kind: 'group', groupId: 'g1a' });
    expect(rowOf(single, GROUP_TAB_ACTION.moveUp)).toMatchObject({ disabled: true });
    expect(rowOf(single, GROUP_TAB_ACTION.moveDown)).toMatchObject({ disabled: true });

    const top = entries({ kind: 'group', groupId: 'gd' });
    expect(rowOf(top, GROUP_TAB_ACTION.moveDown)).toMatchObject({ disabled: true });
  });

  it('颜色子菜单有五项，当前色在色点里画勾', () => {
    const rows = entries({ kind: 'group', groupId: 'g1' });
    const color = rowOf(rows, GROUP_TAB_ACTION.color);
    if (!('submenu' in color) || color.submenu === undefined) throw new Error('expected color submenu');
    expect(color.submenu.map((one) => one.id))
      .toEqual(['accent', 'blue', 'green', 'red', 'muted'].map((id) => `${GROUP_COLOR_ACTION_PREFIX}${id}`));
    expect(color.submenu.map((one) => ('label' in one ? one.label : '')))
      .toEqual(['Accent', 'Blue', 'Green', 'Red', 'Muted']);
  });

  it('动态分组在改名之前插入刷新 / 编辑条件；忙碌时都禁用', () => {
    const rows = entries({ kind: 'group', groupId: 'gd' });
    expect(ids(rows).slice(0, 6)).toEqual([
      'label:group-target',
      GROUP_TAB_ACTION.dynamicRefresh,
      GROUP_TAB_ACTION.dynamicEdit,
      'separator:dynamic-separator',
      GROUP_TAB_ACTION.rename,
      GROUP_TAB_ACTION.color,
    ]);
    const busy = entries({ kind: 'group', groupId: 'gd' }, { dynamicBusy: true });
    for (const id of [GROUP_TAB_ACTION.dynamicRefresh, GROUP_TAB_ACTION.dynamicEdit]) {
      expect(rowOf(busy, id)).toMatchObject({ disabled: true });
    }
    expect(rowOf(busy, GROUP_TAB_ACTION.dynamicRefresh))
      .toMatchObject({ label: DICT_EN['dynamic.refreshing'] });
  });

  it('全部 / 持仓给各自的哨兵动作；目标分组不存在时为空', () => {
    expect(ids(entries({ kind: 'all' }))).toEqual([
      GROUP_TAB_ACTION.createGroup,
      GROUP_TAB_ACTION.createDynamic,
      GROUP_TAB_ACTION.importJson,
      'separator:all-separator',
      GROUP_TAB_ACTION.manage,
    ]);
    expect(ids(entries({ kind: 'positions' }))).toEqual([GROUP_TAB_ACTION.manage]);
    expect(entries({ kind: 'group', groupId: 'missing' })).toEqual([]);
  });
});
