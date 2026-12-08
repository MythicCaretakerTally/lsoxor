// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 窄屏动态分组页：把同一份表单投给核心页面栈。
 *
 * 表单状态仍在自选表面里（打开/关闭、选组、通知都归它）；页面组件只读这里
 * 发布的表单面，按 `variant: 'page'` 画整页。与 onboarding 的做法一致：
 * 弹窗与页面共用一份表单，窄屏由页面栈承载返回/Esc/手势。
 *
 * @module dsh-invest-watchlist/client/dynamic-page
 */

import { createElement, useSyncExternalStore, type ReactElement } from 'react';
import { DynamicGroupDialog, type DynamicGroupDialogProps } from './components/dynamic-group-dialog.tsx';

/*
 * 表面在按需 chunk 里，页面组件在入口 bundle 里；两个 bundle 会各自打一份本
 * 模块。用 `Symbol.for` 把同一份 state 挂到 globalThis，两份模块实例才看得见
 * 同一个表单面（否则页面拿到的是另一份空 state，整页是白的）。
 */
interface DynamicPageStore {
  current?: DynamicGroupDialogProps;
  readonly listeners: Set<() => void>;
}

const STORE_KEY = Symbol.for('dsh-invest-watchlist.dynamic-page');

function storeOf(): DynamicPageStore {
  const holder = globalThis as unknown as Record<symbol, DynamicPageStore | undefined>;
  let store = holder[STORE_KEY];
  if (store === undefined) {
    store = { listeners: new Set() };
    holder[STORE_KEY] = store;
  }
  return store;
}

/** 发布当前表单面；`undefined` 表示没有要画的动态分组。 */
export function setDynamicPageFace(next: DynamicGroupDialogProps | undefined): void {
  const store = storeOf();
  if (next === store.current) return;
  store.current = next;
  for (const listener of [...store.listeners]) listener();
}

/** 只在当前值仍是 `expected` 时清空（页面卸载/表面卸载用）。 */
export function clearDynamicPageFace(expected: DynamicGroupDialogProps | undefined): void {
  if (storeOf().current !== expected) return;
  setDynamicPageFace(undefined);
}

/** 读当前表单面。 */
export function dynamicPageFace(): DynamicGroupDialogProps | undefined {
  return storeOf().current;
}

/** 订阅表单面变化。 */
export function subscribeDynamicPageFace(listener: () => void): () => void {
  const store = storeOf();
  store.listeners.add(listener);
  return () => { store.listeners.delete(listener); };
}

/**
 * 页面栈里的动态分组表单。
 * @returns 整页；没有表单面时什么都不画（页面已被表面关掉）。
 */
export function WatchlistDynamicPage(): ReactElement | null {
  const face = useSyncExternalStore(subscribeDynamicPageFace, dynamicPageFace, dynamicPageFace);
  if (face === undefined) return null;
  return createElement(DynamicGroupDialog, { ...face, variant: 'page' });
}
