/** 渲染工具:真的把 React 组件挂进 jsdom。 */
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

export interface Mounted {
  readonly container: HTMLElement;
  unmount(): void;
  text(): string;
  query(selector: string): Element | null;
  queryAll(selector: string): Element[];
}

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
  };
}

export async function flush(fn: () => void | Promise<void> = () => undefined): Promise<void> {
  await act(async () => { await fn(); });
}

export async function settle(): Promise<void> {
  await flush();
  await flush();
}
