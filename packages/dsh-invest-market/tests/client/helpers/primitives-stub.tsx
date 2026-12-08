// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * **`@deepseek-ai/dsh-client-ui-primitives` 的替身 —— 只为 jsdom。**
 *
 * 真身没有声明运行期 dependencies，入口却静态 import 了 clsx / shiki，pnpm 的
 * isolated linker 下 vitest 在收集阶段就会红。这里只导出核心 symbol search 面板
 * 真正 value-import 的 `Menu`。
 *
 * @module dsh-invest-market/tests/client/helpers/primitives-stub
 */

import { createElement, type ReactNode } from 'react';

/** 菜单替身：受控展开 + `role=menuitem`。 */
export function Menu({ open, items, selectedId, onSelect, anchor }: {
  readonly open: boolean;
  readonly items: readonly { readonly id: string; readonly label: ReactNode }[];
  readonly selectedId?: string;
  readonly onSelect: (id: string) => void;
  readonly onClose: () => void;
  readonly anchor?: ReactNode;
  readonly align?: 'start' | 'end';
  readonly portal?: boolean;
  readonly selection?: 'fill' | 'none';
}): ReactNode {
  return createElement('div', null,
    anchor,
    open
      ? createElement('div', { role: 'menu' },
        items.map((item) => createElement('button', {
          key: item.id,
          type: 'button',
          role: 'menuitem',
          'aria-checked': item.id === selectedId,
          onClick: () => onSelect(item.id),
        }, item.label)))
      : null);
}
