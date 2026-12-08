// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * **`@deepseek-ai/dsh-client-ui-primitives` 的替身 —— 只为 jsdom。**
 *
 * 发布出来的原语包没有声明 `dependencies`,入口却静态 import 了 clsx / shiki /
 * mdast-* 等(由宿主的打包保证)。pnpm 的 isolated linker 下一个都解析不到,
 * vitest 会在收集阶段就红(`Cannot find package 'clsx'`),所以测试里只换模块名。
 *
 * 只实现产品代码真的值的契约:菜单项、选择标记、子菜单、portal 标记、Esc/外部
 * 点击关闭,以及弹窗的 portal 与 Esc;宿主的焦点归还、键盘走位、CSS 锚点定位都
 * 留给宿主自己的测试。
 *
 * @module tests/client/helpers/primitives-stub
 */

import { createElement, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** `Modal` 的替身入参(只覆盖本插件用到的字段)。 */
export interface StubModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly headless?: boolean;
  readonly closeLabel?: string;
  readonly description?: string;
  readonly footer?: ReactNode;
  readonly className?: string;
  readonly contentClassName?: string;
  readonly children?: ReactNode;
}

/**
 * 宿主 `Modal` 的最小替身:portal 到 body、`role="dialog"`、标题/说明/页脚、Esc 关闭。
 *
 * 焦点陷阱、焦点归还与遮罩材质是原语自己的测试面,这里不复制;本插件只依赖
 * 「卡片挂在 body 上、标题进了 aria-label、Esc 走 onClose、页脚按钮可点」这几条。
 */
export function Modal(props: StubModalProps): ReactNode {
  const { open, onClose } = props;
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(createElement('div', {
    className: props.className,
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': props.title,
  },
  props.headless
    ? props.children
    : createElement('div', { className: props.contentClassName },
      createElement('h2', null, props.title),
      props.closeLabel === undefined
        ? null
        : createElement('button', { type: 'button', 'aria-label': props.closeLabel, onClick: onClose }, '×'),
      props.description === undefined ? null : createElement('p', null, props.description),
      props.children),
  props.footer === undefined ? null : createElement('div', null, props.footer)), document.body);
}

/** `Switch` 的替身:真身是 `role="switch"` 的按钮,这里保持同一条语义。 */
export interface StubSwitchProps {
  readonly checked: boolean;
  readonly onChange: (next: boolean) => void;
  readonly label: string;
  readonly disabled?: boolean;
}

/**
 * 宿主 `Switch` 的最小替身。
 *
 * 视觉与动效归原语自己;本插件只依赖「按钮上带 role/aria-checked、点击回调
 * 请求相反的状态、disabled 时不响应」这几条。
 */
export function Switch(props: StubSwitchProps): ReturnType<typeof createElement> {
  return createElement('button', {
    type: 'button',
    role: 'switch',
    'aria-checked': props.checked,
    'aria-label': props.label,
    disabled: props.disabled === true,
    onClick: () => { props.onChange(!props.checked); },
  });
}

/**
 * 宿主 `HoverCard` 的替身：真实位置/悬停延迟/portal 归原语自己的测试；会话面板
 * 用例只验证触发器的结构，所以这里只渲染 anchor，content 仅在展开时才出现。
 */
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

/** `HoverCardGroup` 的替身：不接管指针，只保留行容器。 */
export function HoverCardGroup(props: {
  readonly children?: ReactNode;
  readonly className?: string;
}): ReturnType<typeof createElement> {
  return createElement('div', { className: props.className }, props.children);
}

/** 菜单项(只覆盖本插件用到的字段)。 */
export interface StubMenuEntry {
  readonly id: string;
  readonly type?: 'separator' | 'label';
  readonly text?: string;
  readonly label?: ReactNode;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  readonly danger?: boolean;
  readonly submenu?: readonly StubMenuEntry[];
}

/** `Menu` 的替身入参。 */
export interface StubMenuProps {
  readonly open: boolean;
  readonly anchor: ReactNode;
  readonly items?: readonly StubMenuEntry[];
  readonly selectedIds?: readonly string[] | undefined;
  readonly onSelect?: (id: string) => void;
  readonly onClose?: () => void;
  readonly listClassName?: string;
  readonly portal?: boolean;
  readonly contextual?: boolean;
  readonly align?: 'start' | 'end';
  readonly anchorPoint?: { readonly x: number; readonly y: number } | undefined;
  readonly compact?: boolean;
  readonly autoFocus?: boolean;
  readonly returnFocus?: (() => HTMLElement | null) | undefined;
}

/**
 * 宿主 `Menu` 的最小替身。
 *
 * 点选只回调 `onSelect`(真身也不自动关菜单,关不关由所有者决定);Esc 与菜单外
 * 的 pointerdown 回调 `onClose`,让用例能验证我们接上了关闭路径。
 */
export function Menu(props: StubMenuProps): ReturnType<typeof createElement> {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [openSubmenu, setOpenSubmenu] = useState<string | null>(null);
  const { open, onClose } = props;

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: Event): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (listRef.current?.contains(target) === true) return;
      // 触发器自己负责开合;点它不算「点外面」。
      if (target instanceof Element && target.closest('[data-menu-anchor]') !== null) return;
      onClose?.();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose?.();
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const selected = (id: string): boolean => props.selectedIds?.includes(id) ?? false;

  const rows = (entries: readonly StubMenuEntry[], level: number): ReactNode[] => entries.flatMap((entry): ReactNode[] => {
    if (entry.type === 'separator') {
      return [createElement('div', { key: entry.id, role: 'separator', 'data-level': String(level) })];
    }
    if (entry.type === 'label') {
      return [createElement('div', { key: entry.id, 'data-menu-label': entry.text ?? '' }, entry.text)];
    }
    const active = selected(entry.id);
    return [
      createElement('button', {
        key: entry.id,
        type: 'button',
        role: 'menuitem',
        disabled: entry.disabled === true,
        'data-selected': active ? '' : undefined,
        'data-level': String(level),
        onClick: () => {
          if (entry.submenu !== undefined) {
            setOpenSubmenu((current) => (current === entry.id ? null : entry.id));
            return;
          }
          props.onSelect?.(entry.id);
        },
      },
      entry.icon === undefined ? null : createElement('span', { 'data-menu-icon': '' }, entry.icon),
      createElement('span', null, entry.label)),
      ...(entry.submenu !== undefined && openSubmenu === entry.id
        ? [createElement('div', { key: `${entry.id}:children`, role: 'menu', 'data-submenu': '' },
          ...rows(entry.submenu, level + 1))]
        : []),
    ];
  });

  const list = open
    ? createElement('div', {
      ref: listRef,
      role: 'menu',
      className: props.listClassName,
      'data-portal': String(props.portal === true),
      'data-align': props.align ?? 'start',
      'data-context-menu': props.contextual === true ? '' : undefined,
      'data-compact': props.compact === true ? '' : undefined,
      ...(props.anchorPoint === undefined
        ? {}
        : { 'data-anchor-point': `${props.anchorPoint.x},${props.anchorPoint.y}` }),
    },
    ...rows(props.items ?? [], 0))
    : null;

  return createElement('span', { 'data-menu-anchor': '' }, props.anchor,
    props.portal === true && list !== null ? createPortal(list, document.body) : list);
}
