// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { createPages } from '../../src/client/invest/pages.ts';
import { decideBackRelease } from '../../src/client/pages/back-swipe.ts';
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
    // 落位立即完成：不依赖过渡事件，jsdom 里也能确定地断言。
    useReducedMotion: () => true,
  };
});

const t = (key: string) => key;

/** 造一个可冒泡、带 touches/changedTouches 的触摸事件。 */
function touch(target: EventTarget, type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel', x: number, y = 200): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const point = { clientX: x, clientY: y };
  const active = type === 'touchstart' || type === 'touchmove' ? [point] : [];
  Object.defineProperty(event, 'touches', { value: active });
  Object.defineProperty(event, 'changedTouches', { value: [point] });
  target.dispatchEvent(event);
}

describe('decideBackRelease', () => {
  it('按位移比例/下限与速度判退栈', () => {
    expect(decideBackRelease(63, 390, 0)).toBe(false);
    expect(decideBackRelease(120, 390, 0)).toBe(true);
    expect(decideBackRelease(20, 0, 0.6)).toBe(true);
    expect(decideBackRelease(-40, 390, 2)).toBe(false);
  });
});

describe('PageStackView 返回手势', () => {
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

  const render = (pages: ReturnType<typeof createPages>): void => {
    pages.setSeat('tab');
    act(() => {
      root.render(createElement(PageStackView, { pages, t, seat: 'tab' }));
    });
  };

  function openPage(pages: ReturnType<typeof createPages>, content: ReactElement | null = createElement('p', null, 'body')): void {
    pages.register({ kind: 'x', title: () => 'X', component: () => content });
    act(() => { pages.open({ kind: 'x', params: {} }); });
  }

  function sheet(): HTMLElement {
    const node = container.querySelector<HTMLElement>('.dsh-invest-page-stack-sheet');
    if (node === null) throw new Error('页面 sheet 不在');
    return node;
  }

  it('左缘右滑跟随手指，超过阈值后退栈', () => {
    const pages = createPages();
    openPage(pages);
    render(pages);
    const target = sheet();

    act(() => { touch(target, 'touchstart', 4); touch(target, 'touchmove', 100); });
    expect(container.querySelector('[data-dsh-invest-page-stack]')?.getAttribute('data-dragging')).toBe('true');
    expect(sheet().style.transform).toContain('translate3d(');
    expect(sheet().style.transform).not.toBe('translate3d(0, 0, 0)');

    act(() => { touch(target, 'touchend', 120); });
    expect(pages.stack()).toHaveLength(0);
  });

  it('不足阈值弹回原位、不退栈', () => {
    const pages = createPages();
    openPage(pages);
    render(pages);
    const target = sheet();

    act(() => { touch(target, 'touchstart', 4); touch(target, 'touchmove', 40); touch(target, 'touchend', 40); });
    expect(pages.stack()).toHaveLength(1);
    expect(sheet().style.transform).toBe('');
    expect(container.querySelector('[data-dsh-invest-page-stack]')?.getAttribute('data-dragging')).toBe('false');
  });

  it('从页面中间起手、或向左滑，都不抢', () => {
    const pages = createPages();
    openPage(pages);
    render(pages);
    const target = sheet();

    act(() => { touch(target, 'touchstart', 200); touch(target, 'touchmove', 280); touch(target, 'touchend', 300); });
    expect(sheet().style.transform).toBe('');
    expect(pages.stack()).toHaveLength(1);

    act(() => { touch(target, 'touchstart', 4); touch(target, 'touchmove', -40); touch(target, 'touchend', -60); });
    expect(sheet().style.transform).toBe('');
    expect(pages.stack()).toHaveLength(1);
  });

  it('UI 用 touch-action 声明了横向手势时让位', () => {
    const pages = createPages();
    openPage(pages, createElement('div', {
      'data-testid': 'pager',
      style: { touchAction: 'pan-y' },
    }, 'pager'));
    render(pages);
    const pager = container.querySelector<HTMLElement>('[data-testid="pager"]');
    if (pager === null) throw new Error('pager 不在');

    act(() => { touch(pager, 'touchstart', 4); touch(pager, 'touchmove', 100); touch(pager, 'touchend', 120); });
    expect(sheet().style.transform).toBe('');
    expect(pages.stack()).toHaveLength(1);
  });

  it('显式退让属性与横向滚动容器都算 UI 已处理', () => {
    const pages = createPages();
    openPage(pages, createElement('div', null,
      createElement('div', { 'data-testid': 'optout', 'data-dsh-invest-back-swipe': 'off' }, 'opt-out'),
      createElement('div', { 'data-testid': 'scroller', style: { overflowX: 'auto' } }, 'scroll')));
    render(pages);
    const optout = container.querySelector<HTMLElement>('[data-testid="optout"]');
    const scroller = container.querySelector<HTMLElement>('[data-testid="scroller"]');
    if (optout === null || scroller === null) throw new Error('用例节点不在');
    Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: 400 });
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 200 });
    Object.defineProperty(scroller, 'scrollLeft', { configurable: true, value: 40 });

    act(() => { touch(optout, 'touchstart', 4); touch(optout, 'touchmove', 100); touch(optout, 'touchend', 120); });
    expect(pages.stack()).toHaveLength(1);

    act(() => { touch(scroller, 'touchstart', 4); touch(scroller, 'touchmove', 100); touch(scroller, 'touchend', 120); });
    expect(pages.stack()).toHaveLength(1);
    expect(sheet().style.transform).toBe('');
  });

  it('横向滚动容器滚到头之后，页面手势接手', () => {
    const pages = createPages();
    openPage(pages, createElement('div', { 'data-testid': 'scroller', style: { overflowX: 'auto' } }, 'scroll'));
    render(pages);
    const scroller = container.querySelector<HTMLElement>('[data-testid="scroller"]');
    if (scroller === null) throw new Error('scroller 不在');
    Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: 400 });
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 200 });
    Object.defineProperty(scroller, 'scrollLeft', { configurable: true, value: 0 });

    act(() => { touch(scroller, 'touchstart', 4); touch(scroller, 'touchmove', 100); });
    expect(container.querySelector('[data-dsh-invest-page-stack]')?.getAttribute('data-dragging')).toBe('true');
    act(() => { touch(scroller, 'touchend', 120); });
    expect(pages.stack()).toHaveLength(0);
  });

  it('横滑后换页/退栈不会留下拖拽态', () => {
    const pages = createPages();
    openPage(pages);
    render(pages);
    const target = sheet();
    act(() => { touch(target, 'touchstart', 4); touch(target, 'touchmove', 100); });
    expect(container.querySelector('[data-dsh-invest-page-stack]')?.getAttribute('data-dragging')).toBe('true');

    act(() => { pages.back(); });
    expect(pages.stack()).toHaveLength(0);
  });
});
