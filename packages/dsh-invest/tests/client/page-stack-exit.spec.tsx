// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { createPages } from '../../src/client/invest/pages.ts';
import { PageStackView } from '../../src/client/pages/page-stack-view.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const t = (key: string) => key;

describe('PageStackView exit', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
  });
  const renderView = (element: ReactElement): void => { act(() => { root.render(element); }); };

  it('退栈到空时保留退出层，动画结束才移除', async () => {
    const pages = createPages();
    pages.register({ kind: 'x', title: () => 'X', component: () => createElement('p', null, 'body') });
    act(() => { pages.open({ kind: 'x', params: {} }); pages.setSeat('tab'); });
    renderView(createElement(PageStackView, { pages, t, seat: 'tab' }));
    const entered = container.querySelector<HTMLElement>('[data-dsh-invest-page-stack]');
    expect(entered).toBeTruthy();
    // 进入帧从右侧 24px 开始，证明首帧不是直接落位。
    expect(entered!.style.transform).toContain('translateX(24px)');

    act(() => { pages.back(); });
    renderView(createElement(PageStackView, { pages, t, seat: 'tab' }));
    // 退栈后第一帧仍在：AnimatePresence 的退出层不能被 PageStackView 的早退吞掉。
    expect(container.querySelector('[data-dsh-invest-page-stack]')).toBeTruthy();

    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    expect(container.querySelector('[data-dsh-invest-page-stack]')).toBeNull();
  });
});
