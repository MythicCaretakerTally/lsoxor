// free signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { createPages } from '../../src/client/invest/pages.ts';
import { PageStackView } from '../../src/client/pages/page-stack-view.tsx';
import { usePageExit } from '../../src/client/pages/page-exit.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const t = (key: string) => key;

describe('PageStackView', () => {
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
  const renderView = (element: ReactElement): void => {
    act(() => { root.render(element); });
  };

  it('空栈不渲染；非活动席位不渲染', () => {
    const pages = createPages();
    renderView(createElement(PageStackView, { pages, t, seat: 'tab' }));
    expect(container.firstChild).toBeNull();
    act(() => { pages.setSeat('main'); });
    renderView(createElement(PageStackView, { pages, t, seat: 'tab' }));
    expect(container.firstChild).toBeNull();
  });

  it('打开后整页渲染页面自己的 header 与正文，页面 back 弹栈', () => {
    const pages = createPages();
    pages.register({
      kind: 'x',
      title: () => 'T',
      component: (props) => createElement('div', null,
        createElement('header', null,
          createElement('button', { type: 'button', 'data-page-back': '', onClick: props.back }, 'back')),
        createElement('p', null, `body:${(props.params as { id: string }).id}`)),
    });
    act(() => { pages.open({ kind: 'x', params: { id: 'a' } }); pages.setSeat('tab'); });
    renderView(createElement(PageStackView, { pages, t, seat: 'tab' }));
    expect(container.querySelector('[data-dsh-invest-page-stack]')).toBeTruthy();
    expect(container.textContent).toContain('body:a');
    // 宿主不再画默认 header；back 由页面自己的 header 提供。
    expect(container.querySelector('[data-dsh-invest-page-stack-back]')).toBeNull();
    const back = container.querySelector<HTMLButtonElement>('[data-page-back]');
    expect(back).toBeTruthy();
    act(() => { back!.click(); });
    expect(pages.stack()).toEqual([]);
  });

  it('页面内部从 context 拿到同一组退出口', () => {
    const pages = createPages();
    function Probe(): ReactElement {
      const exit = usePageExit();
      return createElement('div', null,
        createElement('button', { type: 'button', 'data-page-exit-back': '', onClick: () => { exit?.back(); } }, 'back'),
        createElement('button', { type: 'button', 'data-page-exit-home': '', onClick: () => { exit?.home(); } }, 'home'));
    }
    pages.register({ kind: 'x', title: () => 'T', component: Probe });
    act(() => { pages.open({ kind: 'x', params: {} }); pages.setSeat('tab'); });
    renderView(createElement(PageStackView, { pages, t, seat: 'tab' }));
    act(() => { (container.querySelector('[data-page-exit-home]') as HTMLButtonElement).click(); });
    expect(pages.stack()).toEqual([]);
  });

  it('页面渲染抛错时留在栈里，退出口是返回与首页', () => {
    const pages = createPages();
    pages.register({ kind: 'boom', title: () => 'T', component: () => { throw new Error('page boom'); } });
    act(() => { pages.open({ kind: 'boom', params: {} }); pages.setSeat('tab'); });
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => { /* React 会重复上报 */ });
    try {
      renderView(createElement(PageStackView, { pages, t, seat: 'tab' }));
      expect(container.querySelector('[data-dsh-invest-page-stack]')).toBeTruthy();
      expect(container.textContent).toContain('page.renderFailedTitle');
      expect(container.textContent).toContain('page boom');
      const home = container.querySelector<HTMLButtonElement>('[data-page-error-home]');
      expect(container.querySelector('[data-page-error-back]')).toBeTruthy();
      expect(home).toBeTruthy();
      // 首页出口清掉整条栈：不再依赖上一页能不能画。
      act(() => { home!.click(); });
      expect(pages.stack()).toEqual([]);
    } finally {
      quiet.mockRestore();
    }
  });

  it('Esc 只弹栈顶；焦点落在整页层上', () => {
    const pages = createPages();
    pages.register({ kind: 'x', title: () => 'T', component: () => null });
    act(() => { pages.open({ kind: 'x', params: {} }); pages.setSeat('tab'); });
    renderView(createElement(PageStackView, { pages, t, seat: 'tab' }));
    const section = container.querySelector<HTMLElement>('[data-dsh-invest-page-stack]');
    expect(document.activeElement).toBe(section);
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(pages.stack()).toEqual([]);
  });

  it('菜单/Modal 已经吃掉的那次 Esc 不退页', () => {
    /*
     * 宿主的 Menu 在 capture 阶段 `preventDefault()` 表示「这一下归我」。
     * 页面栈的 Esc 在 bubble 阶段，必须尊重这个标记；否则在面包屑下拉里按
     * Esc 会连整页一起退掉。
     */
    const pages = createPages();
    pages.register({ kind: 'x', title: () => 'T', component: () => null });
    act(() => { pages.open({ kind: 'x', params: {} }); pages.setSeat('tab'); });
    renderView(createElement(PageStackView, { pages, t, seat: 'tab' }));
    const swallowed = (event: KeyboardEvent): void => { if (event.key === 'Escape') event.preventDefault(); };
    document.addEventListener('keydown', swallowed, true);
    try {
      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      expect(pages.stack()).toHaveLength(1);
    } finally {
      document.removeEventListener('keydown', swallowed, true);
    }
    // 没有菜单时同一次按键仍然退页。
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(pages.stack()).toEqual([]);
  });
});
