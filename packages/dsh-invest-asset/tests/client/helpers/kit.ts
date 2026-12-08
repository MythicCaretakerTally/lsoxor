// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 渲染工具:真的把 React 组件挂进 jsdom。
 * @module tests/client/helpers/kit
 */

import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/** 一个已挂载的界面。 */
export interface Mounted {
  readonly container: HTMLElement;
  unmount(): void;
  text(): string;
  query(selector: string): Element | null;
  queryAll(selector: string): Element[];
  rerender(element: ReactElement): void;
}

/**
 * 挂载。
 * @param element - 待挂载元素。
 * @returns 句柄。
 */
export function mount(element: ReactElement): Mounted {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root: Root | undefined;
  act(() => {
    root = createRoot(container);
    root.render(element);
  });
  return {
    container,
    unmount() {
      act(() => { root?.unmount(); });
      container.remove();
    },
    text: () => container.textContent ?? '',
    query: (selector) => container.querySelector(selector),
    queryAll: (selector) => [...container.querySelectorAll(selector)],
    rerender(next) {
      act(() => { root?.render(next); });
    },
  };
}

/**
 * 在 act 里跑一段会触发更新的代码。
 * @param fn - 代码。
 */
export async function flush(fn: () => void | Promise<void> = () => undefined): Promise<void> {
  await act(async () => { await fn(); });
}

/**
 * 等一轮 fetch 的微任务链落定。
 * @returns 落定后的 Promise。
 */
export async function settle(): Promise<void> {
  await flush();
  await flush();
}
