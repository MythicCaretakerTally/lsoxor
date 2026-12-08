// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * **`@deepseek-ai/dsh-client-ui-primitives` 的替身 —— 只为 jsdom。**
 *
 * 发布出来的原语包入口静态 import 了 `clsx` / `shiki` / `simple-icons` 等一大票
 * 由宿主打包保证的东西；pnpm 的 isolated linker 下一个都解析不到，直接 value
 * import 真身会让 vitest 在收集阶段红（`Cannot find package 'clsx'`）。生产走宿主
 * 模块表，产物里对这个包只留一行 `require`，所以替身不进产物。
 *
 * 只导出本包产品代码真的 value-import 的成员（`Modal` / `Button`），形状照真身写；
 * 加新原语时再补，不要预先铺开整个导出面。
 *
 * @module dsh-invest-asset/tests/client/helpers/primitives-stub
 */

import { createElement, forwardRef, useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** 宿主 `Button` 的最小替身：variant/size 落成 data 属性，原生属性透传。 */
export const Button = forwardRef<HTMLButtonElement, {
  readonly variant?: 'primary' | 'ghost' | 'outline' | 'toolbar';
  readonly size?: 'md' | 'sm';
  readonly icon?: ReactNode;
} & Record<string, unknown>>(function Button({ variant = 'ghost', size = 'md', icon, children, ...rest }, ref) {
  return createElement('button', {
    ...rest,
    ref,
    type: (rest['type'] as string | undefined) ?? 'button',
    'data-variant': variant,
    'data-size': size,
  }, (icon === undefined ? children : createElement('span', null, icon as ReactNode, children as ReactNode)) as ReactNode);
});

/**
 * 宿主 `Modal` 的最小替身：portal 到 body，`role="dialog"` 带标题。
 *
 * 真身的焦点圈禁、层栈与遮罩动画属于上游；这里保留「弹窗不在页面容器里、
 * 测试能从 body 上读到它」这一条契约。
 */
export function Modal({ open, onClose, title, closeLabel, description, children, footer }: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly closeLabel?: string;
  readonly description?: string;
  readonly children?: ReactNode;
  readonly footer?: ReactNode;
}) {
  if (!open) return null;
  return createPortal(
    createElement('div', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      createElement('header', null,
        createElement('h2', null, title),
        closeLabel === undefined ? null : createElement('button', { type: 'button', 'aria-label': closeLabel, onClick: onClose }, '×')),
      description === undefined ? null : createElement('p', null, description),
      createElement('div', null, children),
      footer === undefined ? null : createElement('footer', null, footer)),
    document.body,
  );
}

/** 菜单项的替身形状(只覆盖我们使用的 id/label/icon/分隔线)。 */
export interface StubMenuItem {
  readonly id: string;
  readonly label?: ReactNode;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  readonly danger?: boolean;
  readonly type?: 'separator' | 'label';
  readonly text?: string;
}

/**
 * 宿主 `Menu` 的最小替身。测试只断言「锚点存在、打开后出现 menuitem、点选回调」,
 * 不复制真身的光标/焦点逻辑;那部分由宿主自己的测试负责。
 *
 * 关闭契约要遵循:Esc / 点外面关掉,并把焦点还给触发器 —— 用 `Menu` 的地方正是
 * 靠这条替代原先手写的 `useDismiss`。
 */
export function Menu({
  open, anchor, items = [], children, onSelect, onClose, listClassName, portal, align, selectedId, contextual,
}: {
  readonly open: boolean;
  readonly anchor: ReactNode;
  readonly items?: readonly StubMenuItem[];
  /** 组件行(真身把它们排在同一张列表里、数据行之后);替身照排。 */
  readonly children?: ReactNode;
  readonly onSelect?: (id: string) => void;
  readonly onClose?: () => void;
  readonly listClassName?: string;
  /** 真身用它决定是否 portal 到 body;替身只把选择暴露成 data 属性供断言。 */
  readonly portal?: boolean;
  readonly align?: 'start' | 'end';
  readonly selectedId?: string | undefined;
  /** 真身的右键菜单面(收掉原生菜单、右键点菜单自身即关);替身只给断言留标记。 */
  readonly contextual?: boolean;
}) {
  const rootRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!open) return undefined;
    const trigger = rootRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? null;
    const onPointer = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (rootRef.current?.contains(target) === true) return;
      onClose?.();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      onClose?.();
      trigger?.focus();
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);
  // listClassName 是唯一能到达弹层卡片的样式钩子:替身把它挂到 role=menu 上,
  // 用例才能断言「菜单 max-width」这条约定真的接上了(真身把它挂在卡片上)。
  return createElement('span', { ref: rootRef, className: 'stub-menu' }, anchor, open ? createElement('div', {
    role: 'menu',
    className: listClassName,
    'data-portal': String(portal === true),
    'data-context-menu': contextual === true ? '' : undefined,
    ...(align === undefined ? {} : { 'data-align': align }),
  }, [
    ...items.filter((item) => item.type === undefined).map((item) => createElement('button', {
      key: item.id,
      type: 'button',
      role: 'menuitem',
      'data-selected': String(item.id === selectedId),
      disabled: item.disabled === true,
      'data-danger': item.danger === true ? 'true' : undefined,
      onClick: () => { onSelect?.(item.id); onClose?.(); },
    }, item.icon === undefined ? item.label : createElement('span', { className: 'stub-menu-content' }, item.icon, item.label))),
    children,
  ]) : null);
}

/** 组件行的替身:与真身同形(role=menuitem、点击即选中)。 */
export function MenuItemButton({ children, icon, disabled, onSelect }: {
  readonly children?: ReactNode;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}) {
  return createElement('button', {
    type: 'button',
    role: 'menuitem',
    disabled,
    onClick: onSelect,
  }, icon === undefined ? children : createElement('span', { className: 'stub-menu-content' }, icon, children));
}



export function HoverCard(props: {
  readonly anchor: ReactNode;
  readonly content?: ReactNode;
  readonly grouped?: boolean;
  readonly side?: 'start' | 'end';
  readonly gap?: number;
  readonly surface?: 'dark' | 'theme';
  readonly openDelayMs?: number;
  readonly disabled?: boolean;
}): ReturnType<typeof createElement> {
  return createElement('span', { 'data-hover-card-stub': '' }, props.anchor);
}

/**
 * 宿主 `MenuSurface` 的最小替身：一张菜单材质的卡片。
 *
 * 真身在 macOS 上还要在卡片后面铺一层不透明背衬；替身只保留 div 与 ref。
 */
