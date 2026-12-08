// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 渲染与查询工具:真的把 React 组件挂进 jsdom。
 *
 * 与 `scripts/verify.mjs` 的分工:那一层用替身宿主验证**产物接线**(banner、席位
 * key、路由),它刻意不装渲染器;这一层装**真的** React,于是 hooks 规则、
 * reconciliation、事件处理、以及「服务晚到时界面是否重渲染」都能被测出来。
 * @module tests/client/helpers/kit
 */

import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/** 一个已挂载的界面。 */
export interface Mounted {
  /** 挂载容器(在 document.body 下)。 */
  container: HTMLElement;
  /** 卸载并移除容器。 */
  unmount(): void;
  /** 容器内的纯文本(断言文案用)。 */
  text(): string;
  /** 通过 CSS 选择器查询(断言结构与数据属性用)。 */
  query(selector: string): Element | null;
  /** 查询全部匹配。 */
  queryAll(selector: string): Element[];
  /** 重渲染同一容器(断言「偏好变化 → 界面变化」用)。 */
  rerender(element: ReactElement): void;
}

/**
 * 把元素挂进一个新的 jsdom 容器,并同步刷新。
 * @param element - 待挂载的元素。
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
    unmount() {
      act(() => { root?.unmount(); });
      container.remove();
    },
    text: () => container.textContent ?? '',
    query: (selector: string) => container.querySelector(selector),
    queryAll: (selector: string) => [...container.querySelectorAll(selector)],
    rerender(next: ReactElement) {
      act(() => { root?.render(next); });
    },
  };
}

/**
 * 在一个 act 作用域里跑一段会触发 React 更新的代码。
 *
 * 必须包 act:否则 React 会把更新排到微任务里,而断言在那一刻读到的还是上一帧。
 * @param fn - 待执行的代码(可以是 async)。
 * @returns `fn` 的返回值。
 */
export async function flush(fn: () => void | Promise<void>): Promise<void> {
  await act(async () => { await fn(); });
}
