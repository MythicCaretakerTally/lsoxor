// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 面板自有的页面栈。
 *
 * 侧栏面板里的「列表 → 标的详情」不是宿主的整页路由：宿主的 page stack 会盖住
 * 整个工作台，而这里只是面板内部的一次导航。栈根永远在（列表），push 只追加，
 * 所以 pop 不会把面板退成空白。
 *
 * 与宿主的栈刻意分开：面板被关掉/重开时由面板自己决定栈的寿命，宿主不知道
 * 也管不到这些页。
 *
 * @module dsh-invest-watchlist/client/panel-stack
 */

import { useCallback, useState } from 'react';

/** 一个面板页面栈。 */
export interface PanelStack<T> {
  /** 从栈根到栈顶；长度至少 1。 */
  readonly pages: readonly T[];
  /** 栈顶页（窄布局里唯一显示的那一页）。 */
  readonly top: T;
  /** 页数；1 表示还在栈根。 */
  readonly depth: number;
  push(page: T): void;
  /** 替换栈顶；不增加深度。 */
  replace(page: T): void;
  /** 弹到上一页；栈根上调用是空操作。 */
  pop(): void;
  /** 清空并换一个新的栈根。 */
  reset(page: T): void;
}

/**
 * 页面栈状态。
 * @param root - 栈根页，或返回它的惰性函数。
 * @returns 栈。
 */
export function usePanelStack<T>(root: T | (() => T)): PanelStack<T> {
  const [pages, setPages] = useState<readonly T[]>(() => [
    typeof root === 'function' ? (root as () => T)() : root,
  ]);
  const push = useCallback((page: T): void => {
    setPages((current) => [...current, page]);
  }, []);
  const replace = useCallback((page: T): void => {
    setPages((current) => [...current.slice(0, -1), page]);
  }, []);
  const pop = useCallback((): void => {
    setPages((current) => (current.length <= 1 ? current : current.slice(0, -1)));
  }, []);
  const reset = useCallback((page: T): void => {
    setPages([page]);
  }, []);
  return { pages, top: pages[pages.length - 1] as T, depth: pages.length, push, replace, pop, reset };
}
