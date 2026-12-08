// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 行菜单的宿主 Menu 条目。
 *
 * 图标按动作的语义名映射(见 `actions.ts` 的 `RowActionIcon`);第三方插件注入的
 * 行动作没有语义名,只画文字 —— 不认识的 id 猜一个图标比没有图标更糟。
 *
 * @module dsh-invest-watchlist/client/components/row-menu
 */

import { createElement } from 'react';
import { Copy, FolderInput, Pin, PinOff, Trash2, type LucideIcon } from 'lucide-react';
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives';
import type { RowAction, RowActionIcon } from '../actions.ts';

/** 语义图标名 → 组件。 */
const ROW_MENU_ICONS: Readonly<Record<RowActionIcon, LucideIcon>> = {
  remove: Trash2,
  pin: Pin,
  unpin: PinOff,
  move: FolderInput,
  copy: Copy,
};

/**
 * 动作树 → 菜单条目。子动作(移到分组)成为宿主的子菜单。
 * @param actions - 行级动作。
 * @returns 菜单条目。
 */
export function rowMenuEntries(actions: readonly RowAction[]): MenuEntry[] {
  return actions.map((action) => ({
    id: action.id,
    label: action.label,
    ...(action.icon === undefined ? {} : {
      icon: createElement(ROW_MENU_ICONS[action.icon], {
        size: 14,
        strokeWidth: 1.75,
        'aria-hidden': 'true',
      }),
    }),
    ...(action.children === undefined ? {} : { submenu: rowMenuEntries(action.children) }),
  }));
}

/**
 * 按 id 找动作(含子菜单里的一层)。
 * @param actions - 行级动作。
 * @param id - 菜单项 id。
 * @returns 命中的动作。
 */
export function rowActionById(actions: readonly RowAction[], id: string): RowAction | undefined {
  for (const action of actions) {
    if (action.id === id) return action;
    if (action.children === undefined) continue;
    const child = rowActionById(action.children, id);
    if (child !== undefined) return child;
  }
  return undefined;
}
