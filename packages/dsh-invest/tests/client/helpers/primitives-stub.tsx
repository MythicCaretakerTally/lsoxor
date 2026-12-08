// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * **`@deepseek-ai/dsh-client-ui-primitives` 的替身 —— 只为 jsdom。**
 *
 * 生产走**宿主模块表**:产物里对这个包只留一行 `require`,由宿主的
 * `PLATFORM_MODULES`(`client/web/src/platform.ts`)+ `seed.ts` 的静态 import 提供 ——
 * 每个 GUI 用户本来就在加载它,所以插件用它的运行期成本是一个 require。
 * 本文件**不进产物**,别名只写在 `vitest.config.ts` 的 client 项目里。
 *
 * ## 为什么必须有它
 *
 * 发布出来的 `0.2.0-rc.2` **没有声明任何 `dependencies`**(只有 peer `@deepseek-ai/cordis`),
 * 而它的入口 `lib/index.js` 静态 import 了 `clsx` / `shiki` / `simple-icons` /
 * `mdast-util-*` 等一大票东西 —— 那些在宿主的打包里由宿主自己保证,在 pnpm 的
 * isolated linker 下一个都解析不到。实测(2026-10):直接 value import 真身时
 * vitest 在**收集阶段**就红,`Cannot find package 'clsx'`,一条用例都没跑。
 * 换依赖清单去凑齐真身的整个依赖图是另一个方向的错误(那等于把宿主的打包清单
 * 抄进本包,并且会随宿主换版本持续腐烂)。
 *
 * 所以这里只顶替**模块名**,形状照真身写:
 * `packages/client/ui-primitives/src/icons/index.tsx` 的图标是
 * `(props: {size?, className?}) => svg`(默认 `size = 16`、`viewBox="0 0 16 16"`、
 * `fill: none`、自带 `aria-hidden="true"`,笔画色跟 `currentColor` 走)。
 *
 * ## 维护契约(加图标时照这条办)
 *
 * 本文件只需导出**产品代码真的 value-import 的那几个成员**。少一个 → 测试红;
 * 多一个 → 一份永远没人核对的假契约。所以**不要**预先铺开真身的导出面。
 * 形状若漂移(比如宿主把 `size` 改名),jsdom 这一层**测不出来** —— 它测的是
 * 「我们的代码在拿到这个模块时怎么用它」,不是「宿主模块长什么样」。
 *
 * @module tests/client/helpers/primitives-stub
 */

import { createElement, forwardRef, useEffect, useRef, type HTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** 与真身 `icons/props.ts` 的 `IconProps` 同形(只声明我们真的会传的两个)。 */
export interface IconProps {
  /** 边长(px);省略时用 16,与真身 `IconCloseOutlineArtwork` 的画布一致。 */
  readonly size?: number | undefined;
  /** 额外类名;颜色跟 `currentColor` 走。 */
  readonly className?: string | undefined;
}

/**
 * 宿主 `Tooltip` 的最小替身：只渲染锚点。
 *
 * 真身要测量锚点、portal 气泡并按视口翻转；这些在 jsdom 里都没有意义，而
 * 产品代码只用它包一层可访问名称（`aria-label` 由锚点自己给）。
 */
export function Tooltip({ children }: {
  readonly label?: string | (() => string) | undefined;
  readonly side?: 'top' | 'bottom' | 'left' | 'right' | undefined;
  readonly delayMs?: number | undefined;
  readonly children?: ReactNode | undefined;
}): ReactNode {
  return children ?? null;
}

/**
 * 宿主 `HoverCard` 的替身：位置、悬停延迟与 portal 归原语自己的测试。
 * 会话面板只验证锚点与卡的结构，替身只渲染锚点。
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

/**
 * 宿主 `MenuSurface` 的最小替身：一张菜单材质的卡片。
 *
 * 真身在 macOS 上还要在卡片后面铺一层不透明背衬；替身只保留 div 与 ref。
 */
export const MenuSurface = forwardRef<HTMLDivElement, {
  readonly className?: string;
  readonly children?: ReactNode;
  readonly role?: string;
  readonly 'aria-label'?: string;
}>(function MenuSurface({ className, children, ...rest }, ref) {
  return createElement('div', { ...rest, ref, className }, children);
});



/** 宿主 `SegmentedTabs` 的最小替身：tablist + 选中/键盘，面板由调用方持有。 */
export function SegmentedTabs<Value extends string>({ items, value, onChange, label, className }: {
  readonly items: readonly { readonly value: Value; readonly label: ReactNode; readonly id: string; readonly panelId: string }[];
  readonly value: Value;
  readonly onChange: (value: Value) => void;
  readonly label: string;
  readonly className?: string;
}) {
  return createElement('div', { role: 'tablist', 'aria-label': label, className },
    items.map((item) => createElement('button', {
      key: item.value,
      type: 'button',
      role: 'tab',
      id: item.id,
      'aria-controls': item.panelId,
      'aria-selected': item.value === value,
      tabIndex: item.value === value ? 0 : -1,
      onClick: () => onChange(item.value),
    }, item.label)));
}

/** 宿主 `PathLabel` 的最小替身：完整路径即文本，完整路径即 `title`。 */
export function PathLabel({ path, className, ...attributes }: {
  readonly path: string;
} & Omit<HTMLAttributes<HTMLSpanElement>, 'children' | 'title'>) {
  return createElement('span', { ...attributes, className, title: path }, path);
}

/**
 * 宿主 `SegmentedControl` 的最小替身：tablist + `role="tab"` + `aria-selected`。
 *
 * 指示器位移、方向键行走、`id-<value>` 与面板 id 的配对属于上游；替身保留 tab 的
 * 可访问语义与「点已选中的那一段不回调」这条契约，用例只据此断言选中态。
 */
export function SegmentedControl<Value extends string>({ id, value, options, onChange, label, disabled = false, className }: {
  readonly id: string;
  readonly value: Value;
  readonly options: readonly { readonly value: Value; readonly label: string; readonly disabled?: boolean; readonly title?: string }[];
  readonly onChange: (next: Value) => void;
  readonly label: string;
  readonly disabled?: boolean;
  readonly className?: string;
}) {
  return createElement('div', { role: 'tablist', 'aria-label': label, className },
    options.map((option) => createElement('button', {
      key: option.value,
      type: 'button',
      role: 'tab',
      id: `${id}-${option.value}`,
      'aria-controls': `${id}-${option.value}-panel`,
      'aria-selected': option.value === value,
      tabIndex: option.value === value ? 0 : -1,
      disabled: disabled || option.disabled === true,
      ...(option.title === undefined ? {} : { title: option.title }),
      onClick: () => { if (option.value !== value) onChange(option.value); },
    }, option.label)));
}

/** 宿主 `Checkbox` 的最小替身：label 包住原生 checkbox（点击文字即切换）。 */
export function Checkbox({ checked, onChange, label, disabled = false, title, className }: {
  readonly checked: boolean;
  readonly onChange: (next: boolean) => void;
  readonly label: string;
  readonly disabled?: boolean;
  readonly title?: string | undefined;
  readonly className?: string | undefined;
}) {
  return createElement('label', { className, ...(title === undefined ? {} : { title }) },
    createElement('input', {
      type: 'checkbox',
      checked,
      disabled,
      onChange: (event: { target: { checked: boolean } }) => { onChange(event.target.checked); },
    }),
    createElement('span', null, label));
}

/** 宿主 `Button` 的最小替身：原生 button + variant/size 数据属性。 */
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
  }, (icon === undefined ? children : createElement('span', { className: 'stub-button-icon' }, icon as ReactNode, children as ReactNode)) as ReactNode);
});

/** 宿主 `Input` 的最小替身：外层 span + 原生 input（属性透传到 input）。 */
export const Input = forwardRef<HTMLInputElement, {
  readonly icon?: ReactNode;
  readonly className?: string;
} & Record<string, unknown>>(function Input({ icon, className, ...rest }, ref) {
  return createElement('span', { className: className === undefined ? 'stub-input' : `stub-input ${className}` },
    icon as ReactNode,
    createElement('input', { ...rest, ref }));
});

/** 宿主 `Pill` 的最小替身：active 时 data-active。 */
export const Pill = forwardRef<HTMLButtonElement, {
  readonly active?: boolean;
  readonly className?: string;
} & Record<string, unknown>>(function Pill({ active, className, children, ...rest }, ref) {
  return createElement('button', {
    ...rest, ref,
    type: (rest['type'] as string | undefined) ?? 'button',
    className,
    'data-active': String(active === true),
  }, children as ReactNode);
});

/** 宿主 `Tag` 的最小替身。 */
export function Tag({ tone = 'outline', className, children }: {
  readonly tone?: string;
  readonly className?: string;
  readonly children?: ReactNode;
}) {
  return createElement('span', { className, 'data-tone': tone }, children);
}

/**
 * 宿主 `Switch` 的最小替身。
 *
 * 真身的形状是按钮上的 `role="switch"` + `aria-checked` + 必填的 `aria-label`
 * (那是它拒绝省略可访问名称的方式)。视觉层(拇指、过渡)属于上游,这里不复刻。
 * @param props - 受控状态与回调。
 * @returns 开关按钮。
 */
/** 宿主 `StateDot` 的最小替身：只带语义与尺寸，渲染由 CSS 决定。 */
export function StateDot({ state, size = 10, className }: { state: 'done' | 'warning' | 'ongoing' | 'error' | 'idle'; size?: number; className?: string }) {
  return createElement('span', { 'aria-hidden': 'true', 'data-state': state, className, style: { width: size, height: size } });
}

export function Switch({ checked, onChange, label, disabled = false, title, className }: {
  readonly checked: boolean;
  readonly onChange: (next: boolean) => void;
  readonly label: string;
  readonly disabled?: boolean;
  readonly title?: string | undefined;
  readonly className?: string | undefined;
}) {
  return createElement('button', {
    type: 'button',
    role: 'switch',
    'aria-checked': checked,
    'aria-label': label,
    ...(title === undefined ? {} : { title }),
    disabled,
    className,
    onClick: () => { onChange(!checked); },
  }, createElement('span', { className: 'stub-switch-thumb' }));
}

/** 下拉箭头(真身同名导出的最小替身)。 */
export function IconChevronDownOutlineRegular({ size = 14, className }: IconProps) {
  return createElement('svg', {
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    fill: 'none',
    className,
    xmlns: 'http://www.w3.org/2000/svg',
    'aria-hidden': 'true',
    strokeWidth: 1,
  }, createElement('path', { d: 'M4 6l4 4 4-4', stroke: 'currentColor' }));
}

/** 关闭窗口的图标(真身同名导出的最小替身)。 */
export function IconCloseOutlineRegular({ size = 16, className }: IconProps) {
  return createElement('svg', {
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    fill: 'none',
    className,
    xmlns: 'http://www.w3.org/2000/svg',
    'aria-hidden': 'true',
    strokeWidth: 1,
  }, [
    createElement('path', { key: 'a', d: 'M2.5 2.5L13.5 13.5', stroke: 'currentColor' }),
    createElement('path', { key: 'b', d: 'M13.5 2.5L2.5 13.5', stroke: 'currentColor' }),
  ]);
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


/**
 * 宿主 `Modal` 的最小替身。
 *
 * **只实现我们依赖的那条契约**:打开时 portal 到 body、`role="dialog"` +
 * `aria-modal` + `aria-label`,关闭按钮、遮罩与 Esc 三路都调 `onClose`。
 *
 * 真身的层栈(只关最上层)、Tab 圈禁、焦点归还、IME 守卫、`data-modal-autofocus`
 * 都是**上游契约**,这里**不复刻** —— 复刻就等于在替身里养第二套实现,而它永远不会
 * 跟着宿主升级。断言那些行为属于上游的测试;我们只测「关命令到达我们这里之后
 * 我们怎么处理」(例如忙碌时拒绝关闭)。
 */
export function Modal({ open, onClose, title, closeLabel, children, className, headless = false, footer, contentClassName }: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly closeLabel?: string;
  readonly children?: ReactNode;
  readonly className?: string;
  readonly headless?: boolean;
  readonly footer?: ReactNode;
  readonly contentClassName?: string;
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    createElement('div', { className: 'stub-modal-root' },
      createElement('div', { className: 'stub-modal-mask', 'data-testid': 'stub-modal-mask', 'aria-hidden': 'true', onClick: onClose }),
      createElement('div', { className, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        headless === true ? children : createElement('div', { className: 'stub-modal-chrome' },
          createElement('header', null,
            createElement('h2', null, title),
            closeLabel === undefined ? null : createElement('button', { type: 'button', 'aria-label': closeLabel, onClick: onClose }, '×')),
          createElement('div', { className: contentClassName }, children),
          footer === undefined ? null : createElement('footer', null, footer)))),
    document.body,
  );
}

/**
 * 宿主 `useModalLayer` 的最小替身:打开时 Esc 调一次关闭命令。
 *
 * 焦点圈禁与层栈同样属于上游;抽屉自己的布局与关闭守卫才是我们要测的。
 * @param _dialog - 弹层根(真身用它圈禁焦点,替身不用)。
 * @param open - 是否启用。
 * @param onClose - 关闭命令。
 */
export function useModalLayer(_dialog: { readonly current: HTMLElement | null }, open: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); };
  }, [open, onClose]);
}

/**
 * 宿主 `Toast` 的最小替身:portal 到 body + `role="alert"`。
 *
 * 真身的自动消失计时、淡出与 `onDone` 属于上游;这里只保留「通知不占页面布局、
 * 测试能从 body 上读到它」这一条契约。
 */
export function Toast({ text, tone }: {
  readonly text: string;
  readonly tone?: 'success';
  readonly onDone?: () => void;
  readonly icon?: ReactNode;
  readonly anchor?: HTMLElement | null;
  readonly holdMs?: number;
  readonly actions?: readonly { readonly prefix?: string; readonly label: string; readonly onClick: () => void }[];
}) {
  return createPortal(
    createElement('div', { role: 'alert', 'data-tone': tone }, text),
    document.body,
  );
}

/** Stubs for the executor-session tabs/status icons used by the current UI. */
function stubIcon(name: string) {
  return function StubIcon({ size = 16, className }: IconProps) {
    return createElement('svg', {
      width: size,
      height: size,
      viewBox: '0 0 16 16',
      fill: 'none',
      className,
      xmlns: 'http://www.w3.org/2000/svg',
      'aria-hidden': 'true',
      'data-icon-stub': name,
      strokeWidth: 1,
    });
  };
}
export const IconCheckOutlineRegular = stubIcon('check');
export const IconCheckCircleFillRegular = stubIcon('check-circle-fill');
export const IconEllipsisOutlineRegular = stubIcon('ellipsis');
export const IconInfoOutlineRegular = stubIcon('info');
export const IconPluginPinwheelOutlineRegular = stubIcon('pinwheel');
export const IconPlusOutlineRegular = stubIcon('plus');
export const IconWarningOutlineRegular = stubIcon('warning');
export const IconChevronUpOutlineMedium = stubIcon('chevron-up');
export const IconGaugeOutlineRegular = stubIcon('gauge');
