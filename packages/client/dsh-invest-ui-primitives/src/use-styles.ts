// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 组件首次渲染时注入共享样式。
 *
 * 用 `useInsertionEffect`（React 18）而不是 `useEffect`：样式要在浏览器绘制前就位，
 * 否则首帧会闪一下无样式的内容。没有这个 export 的旧 React 退回 `useEffect`。
 *
 * @module dsh-invest-ui-primitives/use-styles
 */

import { useEffect, useInsertionEffect } from 'react';
import { ensureUiPrimitivesStyles } from './styles.ts';

const useInsertion = typeof useInsertionEffect === 'function' ? useInsertionEffect : useEffect;

/** 注入一次；卸载时移除本实例注入的那个 style（如果它是本实例建的）。 */
export function useUiPrimitivesStyles(): void {
  useInsertion(() => ensureUiPrimitivesStyles(), []);
}
