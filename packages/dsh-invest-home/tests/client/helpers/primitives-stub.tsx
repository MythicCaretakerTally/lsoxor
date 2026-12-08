/**
 * **`@deepseek-ai/dsh-client-ui-primitives` 的替身 —— 只为 jsdom。**
 *
 * 生产走宿主的模块表:产物里对这个包只留一行 `require`,由宿主自己提供。真身
 * (0.2.0-rc.2)没有声明运行期 dependencies,入口却静态 import 了 clsx / shiki /
 * simple-icons / mdast-util-* —— 在 pnpm 的 isolated linker 下 vitest 会在收集阶段
 * 就红(`Cannot find package 'clsx'`)。所以测试里只顶替模块名。
 *
 * 本文件只导出**首页真的 value-import 的那几个成员**(`Modal` / `Button` / `Switch` / `Menu` /
 * `writeClipboard`,与核心 `tests/client/helpers/primitives-stub.tsx` 同一份维护契约):
 * 少一个 → 测试红;多一个 → 一份没人核对的假契约。
 *
 * @module dsh-invest-home/tests/client/helpers/primitives-stub
 */

import { createElement, forwardRef, useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** 按钮替身:保留 variant/size/icon 与原生属性。 */
export const Button = forwardRef<HTMLButtonElement, {
  readonly variant?: 'primary' | 'ghost' | 'outline' | 'toolbar';
  readonly size?: 'md' | 'sm';
  readonly icon?: ReactNode;
  readonly className?: string;
  readonly children?: ReactNode;
} & ButtonHTMLAttributes<HTMLButtonElement>>(function Button(
  { variant = 'ghost', size = 'md', icon, className, children, type, ...rest },
  ref,
) {
  return createElement('button', {
    ...rest,
    ref,
    type: type ?? 'button',
    className,
    'data-variant': variant,
    'data-size': size,
  }, icon === undefined || icon === null ? null : createElement('span', { 'aria-hidden': true }, icon), children);
});

/** 开关替身:role=switch 的 checkbox(jsdom 里可用 `.checked` 断言当前状态)。 */
export function Switch({ checked, onChange, label, disabled, title, className }: {
  readonly checked: boolean;
  readonly onChange: (next: boolean) => void;
  readonly label: string;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly className?: string;
}): ReactNode {
  return createElement('input', {
    type: 'checkbox',
    role: 'switch',
    'aria-label': label,
    'aria-checked': checked,
    ...(title === undefined ? {} : { title }),
    className,
    checked,
    disabled: disabled === true,
    onChange: (event: { readonly target: { readonly checked: boolean } }) => {
      onChange(event.target.checked);
    },
  });
}

/** 弹窗替身:portal、遮罩、Esc、关闭键与真身同形(只保留测试会断言的部分)。 */
export function Modal({ open, onClose, title, closeLabel, children, className, footer }: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly closeLabel: string;
  readonly children?: ReactNode;
  readonly className?: string;
  readonly footer?: ReactNode;
}): ReactNode {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => { document.removeEventListener('keydown', onKeyDown); };
  }, [onClose, open]);
  if (!open) return null;
  return createPortal(createElement('div', null,
    createElement('div', { 'aria-hidden': true, onClick: onClose }),
    createElement('div', {
      role: 'dialog',
      'aria-modal': true,
      'aria-label': title,
      className,
    },
    createElement('h2', null, title),
    createElement('button', { type: 'button', 'aria-label': closeLabel, onClick: onClose }, 'close'),
    children,
    footer ?? null)), document.body);
}

/** 菜单替身:受控展开 + `role=menuitem`，够断言切换项。 */
export function Menu({ open, items, selectedId, onSelect, anchor }: {
  readonly open: boolean;
  readonly items: readonly { readonly id: string; readonly label: string }[];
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

/**
 * 剪贴板替身:真实写入不可用也不该让测试红。引导页的用例自己注入 `copy`,
 * 这里只为满足模块解析。
 * @returns 恒为 true。
 */
export async function writeClipboard(): Promise<boolean> {
  return true;
}
