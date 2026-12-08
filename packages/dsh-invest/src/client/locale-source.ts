// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 语言服务面的持有者。
 *
 * 为什么需要一层持有者,而不是把语言面直接传进组件:`locale` 走**延迟注入**
 * (见 `index.ts` 里那条「静态 inject 只有必需一种语义」的取舍),它可能在 tab
 * 已经注册之后才到。一条迟到的服务必须能让**已经渲染**的面板重渲染,否则界面
 * 会永远停在打开时的语言上 —— 而且不报错。
 *
 * 于是它落进这个外部 store,由 React 通过 `useSyncExternalStore` 订阅。
 * @module dsh-invest/client/locale-source
 */

import type { LocaleFace } from './types.ts';

/** 语言面的可观察持有者。 */
export interface LocaleSource {
  subscribe(listener: () => void): () => void;
  /** 当前语言面;未到时为 undefined(界面走默认语言)。 */
  getSnapshot(): LocaleFace | undefined;
  /**
   * 语言面到达或离开。
   * @param face - 新的语言面;undefined 表示服务已卸载。
   */
  set(face: LocaleFace | undefined): void;
}

/**
 * 建立一个持有者。
 * @returns 空的持有者(语言面未到)。
 */
export function createLocaleSource(): LocaleSource {
  let face: LocaleFace | undefined;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => face,
    set(next) {
      if (next === face) return;
      face = next;
      for (const listener of listeners) listener();
    },
  };
}
