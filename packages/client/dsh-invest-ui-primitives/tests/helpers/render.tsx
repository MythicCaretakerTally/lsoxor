// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/** 一个已挂载的界面。 */
export interface Mounted {
  readonly container: HTMLElement;
  query(selector: string): Element | null;
  queryAll(selector: string): Element[];
  text(): string;
  rerender(element: ReactElement): void;
  unmount(): void;
}

/**
 * 挂载并同步 flush。
 * @param element - 待挂载节点。
 * @returns 挂载句柄。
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
    query: (selector) => container.querySelector(selector),
    queryAll: (selector) => [...container.querySelectorAll(selector)],
    text: () => container.textContent ?? '',
    rerender(next) { act(() => { root?.render(next); }); },
    unmount() {
      act(() => { root?.unmount(); });
      container.remove();
    },
  };
}

/**
 * 在 act 里跑一段可能触发更新的操作。
 * @param fn - 待执行代码。
 */
export async function flush(fn: () => void | Promise<void>): Promise<void> {
  await act(async () => { await fn(); });
}
