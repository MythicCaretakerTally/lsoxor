// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 只画 tablist 的导航条（面板由调用方渲染在别处）。
 *
 * 负责 roving tabindex、方向键/Home/End、`aria-controls` 与焦点跟随，适合面板已经
 * 在页面别处渲染（首页、行情页的分类页签）的场景。
 *
 * 所有页签都要写 `aria-controls` 指向外部面板，所以这里保留 WAI-ARIA 的 tablist 行为，
 * 但不持有一套内部 content 生命周期。
 *
 * @module dsh-invest-ui-primitives/tab-list
 */

import { useCallback, useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { useUiPrimitivesStyles } from './use-styles.ts';

/** 一个导航页签。 */
export interface TabListItem {
  readonly value: string;
  readonly label: ReactNode;
  readonly disabled?: boolean;
  /** 额外的 data-*（例如行情页的 `data-category`）。 */
  readonly data?: Readonly<Record<string, string>>;
}

/** tablist 入参。 */
export interface TabListProps {
  readonly items: readonly TabListItem[];
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  /** 无障碍名字。 */
  readonly label: string;
  /** value → 页签 DOM id。 */
  readonly idOf: (value: string, index: number) => string;
  /** value → 外部面板 DOM id（所有页签都写 aria-controls）。 */
  readonly panelIdOf: (value: string, index: number) => string;
  readonly orientation?: 'horizontal' | 'vertical';
  readonly className?: string;
  readonly itemClassName?: string;
}

/** 把节点滚进可视区；jsdom 没有它时静默跳过。 */
function reveal(node: HTMLElement | undefined): void {
  if (node === undefined) return;
  try {
    node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  } catch {
    /* 老内核/测试环境没有 scrollIntoView */
  }
}

/**
 * 导航 tablist。
 * @param props - 见 {@link TabListProps}。
 * @returns tablist 节点。
 */
export function TabList({
  items,
  value,
  onValueChange,
  label,
  idOf,
  panelIdOf,
  orientation = 'horizontal',
  className,
  itemClassName,
}: TabListProps): ReactElement {
  useUiPrimitivesStyles();
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const activeIndex = items.findIndex((item) => item.value === value);

  useEffect(() => {
    reveal(buttons.current.get(value));
  }, [value]);

  const move = useCallback((step: 1 | -1, from: number): number => {
    if (items.length === 0) return -1;
    let next = from;
    for (let attempt = 0; attempt < items.length; attempt += 1) {
      next = (next + step + items.length) % items.length;
      if (items[next]?.disabled !== true) return next;
    }
    return -1;
  }, [items]);

  const onKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (items.length === 0) return;
    const from = activeIndex < 0 ? 0 : activeIndex;
    const nextKey = orientation === 'vertical' ? ['ArrowDown', 'ArrowUp'] : ['ArrowRight', 'ArrowLeft'];
    let next = -1;
    if (event.key === nextKey[0]) next = move(1, from);
    else if (event.key === nextKey[1]) next = move(-1, from);
    else if (event.key === 'Home') next = items.findIndex((item) => item.disabled !== true);
    else if (event.key === 'End') {
      for (let at = items.length - 1; at >= 0; at -= 1) {
        if (items[at]?.disabled !== true) { next = at; break; }
      }
    } else return;
    const target = items[next];
    if (target === undefined) return;
    event.preventDefault();
    onValueChange(target.value);
    /*
     * 选择是受控状态更新；等下一帧 tabindex 落位后再移动焦点，读屏才会念新项。
     */
    setTimeout(() => {
      const node = buttons.current.get(target.value);
      reveal(node);
      node?.focus();
    }, 0);
  }, [activeIndex, items, move, onValueChange, orientation]);

  return (
    <div
      className={clsx('dsh-invest-ui-tablist', className)}
      role="tablist"
      aria-label={label}
      aria-orientation={orientation}
      onKeyDown={onKeyDown}
    >
      {items.map((item, index) => (
        <button
          key={item.value}
          ref={(node) => {
            if (node === null) buttons.current.delete(item.value);
            else buttons.current.set(item.value, node);
          }}
          id={idOf(item.value, index)}
          type="button"
          role="tab"
          className={clsx('dsh-invest-ui-tablist-trigger', itemClassName)}
          aria-selected={item.value === value}
          aria-controls={panelIdOf(item.value, index)}
          tabIndex={item.value === value ? 0 : -1}
          disabled={item.disabled === true}
          onClick={() => { if (item.disabled !== true) onValueChange(item.value); }}
          {...item.data}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
