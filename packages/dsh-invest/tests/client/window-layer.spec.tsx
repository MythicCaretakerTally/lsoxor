// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 窗口层(React + jsdom)的单测。
 *
 * 这一层测的是**替身环境测不到的东西**:真 React 渲染、事件处理、拖动期间的 DOM 直写、
 * abort 路径、以及"一个窗口崩了不拖垮别的窗口"。`scripts/verify.mjs` 刻意不装渲染器,
 * 所以那些断言不能写在那里。
 *
 * 两条约定:
 * - **改 store 一律走 act**。`useSyncExternalStore` 的更新会被 React 排进调度,
 *   不在 act 里改的话断言读到的还是上一帧 —— 而失败信息会是"什么都没渲染",很难查。
 * - **调度器是注入的假实现**,所以"每帧最多写一次 DOM"是确定性可断言的,不用等真 rAF。
 */

import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { instrumentId } from '../../src/shared/market/ids.ts';
import { createInvestWorkbenchService, type InvestWorkbenchService } from '../../src/client/invest/service.ts';
import { fakeDetailFace } from './helpers/detail-face.ts';
import { globalScope, sessionScope, type InvestScope } from '../../src/client/invest/scope.ts';
import { WindowLayer } from '../../src/client/invest/window-layer.tsx';
import type { WindowGeometry, WindowPatch } from '../../src/client/invest/types.ts';
import type { FrameScheduler } from '../../src/client/frame-batch.ts';
import type { Translate } from '../../src/client/i18n.ts';
import { DICT_EN, DICT_ZH } from '../../src/client/i18n.ts';
import { mount, type Mounted } from './helpers/kit.ts';

/** 界面文案。跑**真的字典**(与提交给用户的那一份一致),不是测试副本。 */
const t: Translate = (key, params) => {
  const raw = (DICT_ZH as Record<string, string>)[key]
    ?? (DICT_EN as Record<string, string>)[key]
    ?? key;
  if (params === undefined) return raw;
  return Object.entries(params).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    raw,
  );
};

/** 一个可以手动推进的假调度器。 */
function fakeScheduler() {
  const queued = new Map<number, () => void>();
  let next = 1;
  const frames = { requested: 0 };
  const scheduler: FrameScheduler = {
    request(callback) {
      frames.requested += 1;
      const handle = next;
      next += 1;
      queued.set(handle, callback);
      return handle;
    },
    cancel(handle) { queued.delete(handle); },
  };
  /** 推进一帧。 */
  const frame = (): void => {
    for (const [handle, callback] of [...queued]) {
      queued.delete(handle);
      act(() => { callback(); });
    }
  };
  return { scheduler, frame, frames };
}

/** 一个可由测试注入行为的窗口内容。 */
let body: () => unknown = () => createElement('p', null, '内容');

/** 造一个服务,并注册两个最小窗口类型。 */
function makeService(): InvestWorkbenchService {
  const service = createInvestWorkbenchService({ warn: () => { /* 静音 */ }, instrumentDetail: fakeDetailFace() });
  service.registerWindowType({ id: 'test:chart', title: '图表', component: () => body() as never });
  service.registerWindowType({ id: 'test:other', title: '另一个', component: () => createElement('p', null, '别的内容') as never });
  return service;
}

/** 当前挂载的界面(每个用例结束时清理)。 */
const mounted: Mounted[] = [];

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount();
  body = () => createElement('p', null, '内容');
});

/** 挂载窗口层,并给出**在 act 里**改 store 的包装。 */
function show(scope: InvestScope = globalScope(), frame?: { width: number; height: number }) {
  const invest = makeService();
  const { scheduler, frame: advance, frames } = fakeScheduler();
  const view = mount(createElement(WindowLayer, {
    ctx: {} as never,
    invest,
    scope,
    t,
    scheduler,
    ...(frame === undefined ? {} : { frame }),
  }));
  mounted.push(view);
  return {
    invest,
    scope,
    view,
    advance,
    frames,
    /** 开窗(在 act 里 —— 否则 React 不会把新窗口画出来)。 */
    open(typeId: string, geometry?: Partial<WindowGeometry>): string {
      let id = '';
      act(() => {
        id = invest.openWindow(geometry === undefined ? { typeId } : { typeId, geometry }, scope);
      });
      return id;
    },
    /** 改窗口。 */
    update(id: string, patch: WindowPatch): void {
      act(() => { invest.updateWindow(id, patch, scope); });
    },
  };
}

/** 在 window 上派发一个指针事件。 */
function pointer(type: string, options: { clientX?: number; clientY?: number; button?: number } = {}): void {
  act(() => {
    window.dispatchEvent(new MouseEvent(type, {
      bubbles: true,
      clientX: options.clientX ?? 0,
      clientY: options.clientY ?? 0,
      button: options.button ?? 0,
    }));
  });
}

/** 在某个元素上按下主键。 */
function press(element: Element | null, options: { clientX?: number; clientY?: number; button?: number } = {}): void {
  if (element === null) throw new Error('要按的元素不存在');
  act(() => {
    element.dispatchEvent(new MouseEvent('pointerdown', {
      bubbles: true,
      clientX: options.clientX ?? 0,
      clientY: options.clientY ?? 0,
      button: options.button ?? 0,
    }));
  });
}

/** 取某个窗口的节点。 */
function nodeOf(view: Mounted, id: string): HTMLElement {
  const node = view.query(`[data-dsh-invest-window="${id}"]`);
  if (node === null) throw new Error(`窗口 ${id} 没画出来`);
  return node as HTMLElement;
}

describe('窗口层', () => {
  it('把窗口按几何画出来,并带上层序与可见性', () => {
    const { view, open } = show();
    open('test:chart', { x: 10, y: 20, w: 300, h: 200 });
    const node = view.query('[data-dsh-invest-window]') as HTMLElement | null;
    expect(node).not.toBeNull();
    expect(node?.style.left).toBe('10px');
    expect(node?.style.top).toBe('20px');
    expect(node?.style.width).toBe('300px');
    expect(node?.style.height).toBe('200px');
    expect(node?.getAttribute('data-dsh-invest-window-z')).toBe('1');
    expect(node?.getAttribute('data-dsh-invest-window-visible')).toBe('true');
    expect(view.text()).toContain('内容');
    expect(view.text()).toContain('图表');
  });

  it('作用域隔离:画的是本作用域的窗口', () => {
    const { invest, view, open } = show(sessionScope('s1'));
    act(() => { invest.openWindow({ typeId: 'test:chart' }, sessionScope('s2')); });
    expect(view.queryAll('[data-dsh-invest-window]')).toHaveLength(0);
    open('test:chart');
    expect(view.queryAll('[data-dsh-invest-window]')).toHaveLength(1);
    expect(view.query('[data-dsh-invest-window-layer]')?.getAttribute('data-dsh-invest-window-layer'))
      .toBe('session:s1');
  });

  it('关闭按钮关掉窗口', () => {
    const { invest, view, open } = show();
    open('test:chart');
    const close = view.query('.dsh-invest-window-close');
    expect(close?.getAttribute('aria-label')).toBe('关闭窗口');
    /*
     * 关闭图是**宿主原语**(`@deepseek-ai/dsh-client-ui-primitives` 的
     * IconCloseOutlineRegular),不是 `×` 文本 —— 这条断言钉住那次真实 value import:
     * 退回文本就等于这个 peer 声明不再落地(见 COMPATIBILITY.md §1)。
     * jsdom 里走的替身(`tests/client/helpers/primitives-stub.tsx`)形状与真身同:
     * 一个 aria-hidden 的 svg,名字只由 button 的 aria-label 承担。
     */
    expect(close?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    act(() => { (close as HTMLElement).click(); });
    expect(view.queryAll('[data-dsh-invest-window]')).toHaveLength(0);
    expect(invest.getSnapshot(globalScope()).windows).toEqual([]);
  });

  it('最小化 = 收成标题栏(不写高度),而不是消失', () => {
    const { view, open, update } = show();
    const id = open('test:chart', { x: 0, y: 0, w: 300, h: 200 });
    update(id, { state: 'minimized' });
    const node = nodeOf(view, id);
    expect(node.getAttribute('data-dsh-invest-window-visible')).toBe('false');
    expect(node.className).toContain('dsh-invest-window-collapsed');
    expect(node.style.height).toBe('');
    // 正文不画了,但标题栏还在 —— 能拖回来。
    expect(view.query('.dsh-invest-window-body')).toBeNull();
    expect(view.query('.dsh-invest-window-title')).not.toBeNull();
  });

  it('点窗口任何地方都把它提到最上', () => {
    const { invest, view, open } = show();
    const first = open('test:chart');
    const second = open('test:other');
    expect(invest.getSnapshot(globalScope()).windows.map((win) => win.id)).toEqual([first, second]);
    press(view.query(`[data-dsh-invest-window="${first}"]`));
    expect(invest.getSnapshot(globalScope()).windows.map((win) => win.id)).toEqual([second, first]);
  });

  it('拖动标题栏:拖动期间直写 DOM、**不进 store**;松手才提交', () => {
    const { invest, view, open, advance, frames } = show();
    const id = open('test:chart', { x: 100, y: 100, w: 300, h: 200 });
    const node = nodeOf(view, id);

    press(view.query('.dsh-invest-window-title'), { clientX: 100, clientY: 100 });
    pointer('pointermove', { clientX: 160, clientY: 140 });
    // 还没到帧:DOM 与 store 都没动。
    expect(node.style.left).toBe('100px');
    expect(invest.getSnapshot(globalScope()).windows[0]?.geometry.x).toBe(100);
    // 一帧内多次移动只排一帧。
    pointer('pointermove', { clientX: 180, clientY: 160 });
    pointer('pointermove', { clientX: 200, clientY: 180 });
    expect(frames.requested).toBe(1);
    advance();
    expect(node.style.left).toBe('200px');
    expect(node.style.top).toBe('180px');
    // 拖动期间 store 仍然没动。
    expect(invest.getSnapshot(globalScope()).windows[0]?.geometry).toMatchObject({ x: 100, y: 100 });

    pointer('pointerup', { clientX: 200, clientY: 180 });
    expect(invest.getSnapshot(globalScope()).windows[0]?.geometry).toMatchObject({ x: 200, y: 180, w: 300, h: 200 });
  });

  it('中断(pointercancel)丢弃位移并把视觉恢复成已提交的那一份,且**不写 store**', () => {
    const { invest, view, open, advance } = show();
    const id = open('test:chart', { x: 100, y: 100, w: 300, h: 200 });
    const node = nodeOf(view, id);
    press(view.query('.dsh-invest-window-title'), { clientX: 0, clientY: 0 });
    pointer('pointermove', { clientX: 50, clientY: 50 });
    advance();
    expect(node.style.left).toBe('150px');
    pointer('pointercancel', { clientX: 50, clientY: 50 });
    expect(node.style.left).toBe('100px');
    expect(invest.getSnapshot(globalScope()).windows[0]?.geometry).toMatchObject({ x: 100, y: 100 });
  });

  it('lostpointercapture 也走中断路径(它同样会让拖拽永久卡住)', () => {
    const { invest, view, open, advance } = show();
    const id = open('test:chart', { x: 0, y: 0, w: 300, h: 200 });
    const node = nodeOf(view, id);
    press(view.query('.dsh-invest-window-title'), { clientX: 0, clientY: 0 });
    pointer('pointermove', { clientX: 30, clientY: 0 });
    advance();
    expect(node.style.left).toBe('30px');
    pointer('lostpointercapture');
    expect(node.style.left).toBe('0px');
    expect(invest.getSnapshot(globalScope()).windows[0]?.geometry.x).toBe(0);
  });

  it('缩放:八个把手都在,且右下把手会改宽高', () => {
    const { invest, view, open, advance } = show();
    const id = open('test:chart', { x: 0, y: 0, w: 300, h: 200 });
    const handles = view.queryAll('.dsh-invest-window-handle');
    expect(handles.map((handle) => handle.getAttribute('data-handle')))
      .toEqual(['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se']);
    press(view.query('[data-handle="se"]'), { clientX: 300, clientY: 200 });
    pointer('pointermove', { clientX: 340, clientY: 240 });
    advance();
    pointer('pointerup', { clientX: 340, clientY: 240 });
    const node = nodeOf(view, id);
    expect(node.style.width).toBe('340px');
    expect(node.style.height).toBe('240px');
    expect(invest.getSnapshot(globalScope()).windows[0]?.geometry).toMatchObject({ x: 0, y: 0, w: 340, h: 240 });
  });

  it('右键不开始拖动(它在窗口管理器里另有语义)', () => {
    const { view, open, frames } = show();
    open('test:chart');
    press(view.query('.dsh-invest-window-title'), { button: 2 });
    pointer('pointermove', { clientX: 50, clientY: 50 });
    expect(frames.requested).toBe(0);
  });

  it('量到帧时几何被夹进帧内;量不到就不夹(见文件头第 2 条)', () => {
    const withFrame = show(globalScope(), { width: 800, height: 600 });
    withFrame.open('test:chart', { x: 5_000, y: 5_000, w: 300, h: 200 });
    const clamped = withFrame.view.query('[data-dsh-invest-window]') as HTMLElement;
    expect(clamped.style.left).toBe('752px');
    expect(clamped.style.top).toBe('552px');

    const noFrame = show();
    noFrame.open('test:chart', { x: 5_000, y: 5_000, w: 300, h: 200 });
    const unclamped = noFrame.view.query('[data-dsh-invest-window]') as HTMLElement;
    expect(unclamped.style.left).toBe('5000px');
  });

  it('量帧:有 ResizeObserver 时跟着它走', () => {
    const callbacks: Array<() => void> = [];
    class StubObserver {
      constructor(callback: () => void) { callbacks.push(callback); }
      observe(): void { /* 由测试手动触发 */ }
      disconnect(): void { callbacks.length = 0; }
    }
    const original = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    // jsdom 没有它(所以上面那条用例走的是"只量一次"的路);装个替身把另一条路也走一遍。
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = StubObserver;
    try {
      const view = mount(createElement(WindowLayer, {
        ctx: {} as never,
        invest: makeService(),
        scope: globalScope(),
        t,
        scheduler: fakeScheduler().scheduler,
      }));
      mounted.push(view);
      expect(callbacks).toHaveLength(1);
      // 触发一次观察回调:量不到尺寸时仍然是 null,不该抛。
      act(() => { callbacks[0]?.(); });
      expect(view.query('[data-dsh-invest-window-layer]')).not.toBeNull();
    } finally {
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = original;
    }
  });

  it('类型被注销后窗口还在,正文换成一句说明(而不是白屏或丢弃)', () => {
    const invest = createInvestWorkbenchService({ warn: () => { /* 静音 */ }, instrumentDetail: fakeDetailFace() });
    const off = invest.registerWindowType({
      id: 'test:gone',
      title: '会消失的',
      component: () => createElement('p', null, '原来的内容') as never,
    });
    const view = mount(createElement(WindowLayer, {
      ctx: {} as never, invest, scope: globalScope(), t, scheduler: fakeScheduler().scheduler,
    }));
    mounted.push(view);
    act(() => { invest.openWindow({ typeId: 'test:gone' }, globalScope()); });
    expect(view.text()).toContain('原来的内容');
    // 注销**必须**让界面重画 —— 否则窗口会停在旧内容上,而用户不知道发生了什么。
    act(() => { off(); });
    expect(view.text()).toContain('这个窗口的类型已经被注销了');
    expect(view.queryAll('[data-dsh-invest-window]')).toHaveLength(1);
    expect(view.text()).not.toContain('原来的内容');
  });

  it('一个窗口渲染抛错不拖垮别的窗口(每个窗口一个边界)', () => {
    body = () => { throw new Error('这个窗口坏了'); };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => { /* React 会打日志 */ });
    try {
      const { view, open } = show();
      open('test:chart');
      // 边界接住异常并给出可重试的兜底文案。
      expect(view.text()).toContain('这一块没能画出来');
      expect(view.text()).toContain('这个窗口坏了');
      expect(view.query('.dsh-invest-retry')).not.toBeNull();
      // 别的窗口照常渲染 —— 一个子插件的异常只弄坏它自己那一格。
      open('test:other');
      expect(view.text()).toContain('别的内容');
    } finally {
      spy.mockRestore();
    }
  });

  it('点标题栏上的关闭按钮不会顺便把窗口拖走', () => {
    const { invest, view, open, frames } = show();
    const id = open('test:chart', { x: 0, y: 0, w: 300, h: 200 });
    press(view.query('.dsh-invest-window-close'));
    pointer('pointermove', { clientX: 40, clientY: 40 });
    expect(frames.requested).toBe(0);
    expect(invest.getSnapshot(globalScope()).windows).toHaveLength(1);
    expect(nodeOf(view, id)).toBeDefined();
  });

  it('活动标的会跟随到窗口的 data 属性上(联动位的可见证据)', () => {
    const { invest, view, open } = show();
    expect(view.queryAll('[data-dsh-invest-window]')).toHaveLength(0);
    act(() => { invest.setActiveInstrument({ venue: 'test', ticker: 'inst-1' }, globalScope()); });
    open('test:chart');
    const node = view.query('[data-dsh-invest-window]');
    expect(node?.getAttribute('data-instrument-venue')).toBe('test');
    expect(node?.getAttribute('data-instrument-ticker')).toBe('inst-1');
  });
});
