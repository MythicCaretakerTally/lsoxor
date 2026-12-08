/**
 * symbol search 的呈现入口:窄屏页面栈、宽屏弹窗、选中后的关闭/替换。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { createPages } from '../../src/client/invest/pages.ts';
import {
  openSymbolSearchSurface,
  preferSymbolSearchPage,
  SYMBOL_SEARCH_PAGE_KIND,
  SymbolSearchSurfacePage,
  type SymbolSearchSurfaceCloseInfo,
  type SymbolSearchSurfaceHandle,
} from '../../src/client/symbol-search/surface.tsx';
import { PageStackView } from '../../src/client/pages/page-stack-view.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('motion/react', () => {
  const { createElement: h, forwardRef } = require('react') as typeof import('react');
  const passthrough = ({ children }: { children?: unknown }) => children;
  const wrap = (tag: string) => forwardRef((props: Record<string, unknown>, ref) => h(tag, { ...props, ref }));
  return {
    motion: { section: wrap('section'), h2: wrap('h2'), h3: wrap('h3'), button: wrap('button'), span: wrap('span'), div: wrap('div') },
    AnimatePresence: passthrough,
    LayoutGroup: passthrough,
    MotionConfig: passthrough,
    useReducedMotion: () => true,
  };
});

const t = (key: string) => key;

describe('preferSymbolSearchPage', () => {
  it('窄于是 640 用整页;更宽与读不到宽度都用弹窗', () => {
    expect(preferSymbolSearchPage(390)).toBe(true);
    expect(preferSymbolSearchPage(639)).toBe(true);
    expect(preferSymbolSearchPage(640)).toBe(false);
    expect(preferSymbolSearchPage(1440)).toBe(false);
    expect(preferSymbolSearchPage(0)).toBe(false);
  });
});

describe('openSymbolSearchSurface', () => {
  let container: HTMLDivElement;
  let root: Root;
  let surface: SymbolSearchSurfaceHandle | undefined;

  function frame(pages: ReturnType<typeof createPages>): void {
    act(() => {
      root.render(createElement(PageStackView, { pages, t, seat: 'tab' }));
    });
  }

  afterEach(() => {
    surface?.close();
    surface = undefined;
    act(() => { root.unmount(); });
    container.remove();
    document.body.replaceChildren();
  });

  function setup(): { pages: ReturnType<typeof createPages>; closed: SymbolSearchSurfaceCloseInfo[] } {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    const pages = createPages();
    pages.register({ kind: SYMBOL_SEARCH_PAGE_KIND, transient: true, component: SymbolSearchSurfacePage });
    pages.register({ kind: 'detail', component: () => createElement('p', { 'data-testid': 'detail' }, 'detail') });
    // 页面栈只有在席位真的挂着时才会渲染。
    pages.retainSeat('tab');
    pages.setSeat('tab');
    frame(pages);
    return { pages, closed: [] };
  }

  function button(testId: string): HTMLButtonElement {
    const node = document.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);
    if (node === null) throw new Error(`按钮 ${testId} 不在`);
    return node;
  }

  it('窄屏压页面栈;选中时回调自己压的详情页替换搜索页,不把它退掉', () => {
    const { pages, closed } = setup();
    act(() => {
      surface = openSymbolSearchSurface({
        pages,
        mode: 'panel',
        title: 'pick.title',
        onClose: (info) => { closed.push(info); },
        render: ({ pick }) => createElement('button', {
          'data-testid': 'pick',
          onClick: () => { pick(() => { pages.open({ kind: 'detail', params: {} }); })({}); },
        }, 'pick'),
      });
    });
    expect(pages.stack()).toHaveLength(1);
    expect(pages.top()?.kind).toBe(SYMBOL_SEARCH_PAGE_KIND);
    expect(button('pick')).not.toBeNull();

    act(() => { button('pick').click(); });
    expect(pages.stack()).toHaveLength(1);
    expect(pages.top()?.kind).toBe('detail');
    expect(closed).toEqual([{ mode: 'panel', picked: true }]);
  });

  it('窄屏按返回退栈时回调收到未选中的关闭', () => {
    const { pages, closed } = setup();
    act(() => {
      surface = openSymbolSearchSurface({
        pages,
        mode: 'panel',
        title: 'pick.title',
        onClose: (info) => { closed.push(info); },
        render: ({ close }) => createElement('button', {
          'data-testid': 'close',
          onClick: close,
        }, 'close'),
      });
    });
    act(() => { pages.back(); });
    expect(pages.stack()).toHaveLength(0);
    expect(closed).toEqual([{ mode: 'panel', picked: false }]);
  });

  it('update 换内容但不退栈', () => {
    const { pages } = setup();
    act(() => {
      surface = openSymbolSearchSurface({
        pages,
        mode: 'panel',
        title: 'pick.title',
        render: () => createElement('span', { 'data-testid': 'first' }, 'first'),
      });
    });
    expect(document.querySelector('[data-testid="first"]')).not.toBeNull();
    act(() => {
      surface?.update(() => createElement('span', { 'data-testid': 'second' }, 'second'));
    });
    expect(document.querySelector('[data-testid="first"]')).toBeNull();
    expect(document.querySelector('[data-testid="second"]')).not.toBeNull();
    expect(pages.stack()).toHaveLength(1);
  });

  it('宽屏挂弹窗;选中后关闭并通知一次', () => {
    const closed: SymbolSearchSurfaceCloseInfo[] = [];
    let opened: SymbolSearchSurfaceHandle | undefined;
    act(() => {
      opened = openSymbolSearchSurface({
        width: 1440,
        title: 'pick.title',
        onClose: (info) => { closed.push(info); },
        render: ({ pick }) => createElement('button', {
          'data-testid': 'pick',
          onClick: () => { pick(() => { /* 打开详情 */ })({}); },
        }, 'pick'),
      });
      surface = opened;
    });
    expect(opened?.mode).toBe('dialog');
    act(() => { button('pick').click(); });
    expect(closed).toEqual([{ mode: 'dialog', picked: true }]);
  });
});
