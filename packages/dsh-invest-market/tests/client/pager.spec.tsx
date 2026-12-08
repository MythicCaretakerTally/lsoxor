/**
 * 手势判定与翻页器接线。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { decideSwipe, decideWheel, Pager, tallerOf, wheelPixels } from '../../src/client/components/pager.tsx';
import { flush, mount, type Mounted } from './helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 造一个带坐标的 pointer 事件(jsdom 没有 PointerEvent 构造器)。 */
function pointer(type: string, options: { clientX: number; clientY?: number; pointerId?: number }): Event {
  const event = new Event(type, { bubbles: true });
  Object.defineProperties(event, {
    clientX: { value: options.clientX },
    clientY: { value: options.clientY ?? 0 },
    pointerId: { value: options.pointerId ?? 1 },
    pointerType: { value: 'touch' },
    button: { value: 0 },
  });
  return event;
}

describe('decideSwipe', () => {
  it('位移超过页宽的 18% 就翻页', () => {
    expect(decideSwipe(-80, 400, 0)).toBe(1);
    expect(decideSwipe(80, 400, 0)).toBe(-1);
  });

  it('位移不够但甩得快也翻页', () => {
    expect(decideSwipe(-6, 400, -0.9)).toBe(1);
    expect(decideSwipe(6, 400, 0.9)).toBe(-1);
  });

  it('慢慢拖一点不翻页', () => {
    expect(decideSwipe(-20, 400, 0)).toBe(0);
    expect(decideSwipe(20, 400, 0)).toBe(0);
  });

  it('量不到宽度时用像素下限,不会一碰就翻', () => {
    expect(decideSwipe(-20, 0, 0)).toBe(0);
    expect(decideSwipe(-40, 0, 0)).toBe(1);
  });
});

describe('Pager', () => {
  it('横向拖动越过阈值时请求翻页,并清掉拖动样式', async () => {
    const onShift = vi.fn();
    mounted = mount(createElement(Pager, { index: 0, count: 2, onShift },
      createElement('div', null, 'page')));
    const viewport = mounted.query('.dsh-invest-market-pager-viewport') as HTMLElement;
    const track = mounted.query('.dsh-invest-market-pager') as HTMLElement;
    await flush(() => { viewport.dispatchEvent(pointer('pointerdown', { clientX: 200 })); });
    await flush(() => { viewport.dispatchEvent(pointer('pointermove', { clientX: 120, clientY: 2 })); });
    expect(track.dataset['dragging']).toBe('true');
    // 手指走了 80px,但轴锁吃掉 8px 不跟随,所以内容位移是 72px(起手没有跳变)。
    expect(track.style.transform).toContain('-72px');
    await flush(() => { viewport.dispatchEvent(pointer('pointerup', { clientX: 120, clientY: 2 })); });
    expect(onShift).toHaveBeenCalledWith(1);
    expect(track.style.transform).toContain('translate3d(0px, 0px, 0px)');
    expect(track.dataset['dragging']).toBe('false');
  });

  it('纵向手势不翻页', async () => {
    const onShift = vi.fn();
    mounted = mount(createElement(Pager, { index: 0, count: 3, onShift },
      createElement('div', null, 'page')));
    const viewport = mounted.query('.dsh-invest-market-pager-viewport') as HTMLElement;
    await flush(() => { viewport.dispatchEvent(pointer('pointerdown', { clientX: 100, clientY: 100 })); });
    await flush(() => { viewport.dispatchEvent(pointer('pointermove', { clientX: 104, clientY: 200 })); });
    await flush(() => { viewport.dispatchEvent(pointer('pointerup', { clientX: 104, clientY: 200 })); });
    expect(onShift).not.toHaveBeenCalled();
  });

  it('第一页继续往右拖有阻尼,而且不翻页', async () => {
    const onShift = vi.fn();
    mounted = mount(createElement(Pager, { index: 0, count: 2, onShift },
      createElement('div', null, 'page')));
    const viewport = mounted.query('.dsh-invest-market-pager-viewport') as HTMLElement;
    const track = mounted.query('.dsh-invest-market-pager') as HTMLElement;
    await flush(() => { viewport.dispatchEvent(pointer('pointerdown', { clientX: 100 })); });
    await flush(() => { viewport.dispatchEvent(pointer('pointermove', { clientX: 260 })); });
    // 阻尼后的位移远小于手指位移。
    expect(track.style.transform).not.toContain('160.0px');
    await flush(() => { viewport.dispatchEvent(pointer('pointerup', { clientX: 260 })); });
    expect(onShift).not.toHaveBeenCalled();
  });

  it('拖向更高的邻居页时视口取两者的高度,松手回到当前页', async () => {
    const rect = (height: number): DOMRect => ({
      height, width: 400, top: 0, left: 0, right: 400, bottom: height, x: 0, y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    const proto = HTMLElement.prototype as unknown as { getBoundingClientRect: () => DOMRect };
    const original = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: HTMLElement): DOMRect {
      return rect(Number(this.dataset['height'] ?? '0'));
    };
    try {
      const onShift = vi.fn();
      mounted = mount(createElement(Pager, { index: 0, count: 2, onShift },
        createElement('div', { 'data-height': '100' }, 'short'),
        createElement('div', { 'data-height': '300' }, 'tall')));
      const viewport = mounted.query('.dsh-invest-market-pager-viewport') as HTMLElement;
      await flush();
      expect(viewport.style.height).toBe('100px');
      await flush(() => { viewport.dispatchEvent(pointer('pointerdown', { clientX: 200 })); });
      await flush(() => { viewport.dispatchEvent(pointer('pointermove', { clientX: 120, clientY: 2 })); });
      expect(viewport.style.height).toBe('300px');
      await flush(() => { viewport.dispatchEvent(pointer('pointerup', { clientX: 120, clientY: 2 })); });
      expect(viewport.style.height).toBe('100px');
    } finally {
      proto.getBoundingClientRect = original;
    }
  });

  it('tallerOf 忽略量不到的页', () => {
    expect(tallerOf(120, 340)).toBe(340);
    expect(tallerOf(120, 0)).toBe(120);
    expect(tallerOf(Number.NaN, 80)).toBe(80);
    expect(tallerOf(0, 0)).toBe(0);
  });

  it('触控板横向累积越过阈值就翻页;纵向为主时不翻', () => {
    // 第一个参数是「含本次」的累积位移。正向 deltaX = 双指左滑 = 下一页。
    expect(decideWheel(60, 60, 4)).toBe(1);
    expect(decideWheel(-60, -60, 4)).toBe(-1);
    expect(decideWheel(60, 30, 0)).toBe(1);
    expect(decideWheel(44, 4, 0)).toBe(0);
    expect(decideWheel(70, 10, 80)).toBe(0);
  });

  it('空白处横滑翻页', async () => {
    const onShift = vi.fn();
    mounted = mount(createElement(Pager, { index: 1, count: 3, onShift },
      createElement('div', null, createElement('div', { 'data-row': 'true' }, 'row'))));
    const viewport = mounted.query('.dsh-invest-market-pager-viewport') as HTMLElement;
    await flush(() => {
      viewport.dispatchEvent(new WheelEvent('wheel', { deltaX: 120, deltaY: 0, bubbles: true }));
    });
    expect(onShift).toHaveBeenCalledWith(1);
  });

  it('可横向滚动的子区域里的横滑不翻页', async () => {
    const onShift = vi.fn();
    mounted = mount(createElement(Pager, { index: 1, count: 3, onShift },
      createElement('div', null, createElement('div', { 'data-row': 'true' }, 'row'))));
    const row = mounted.query('[data-row="true"]') as HTMLElement;
    row.style.overflowX = 'auto';
    Object.defineProperty(row, 'scrollWidth', { value: 400, configurable: true });
    Object.defineProperty(row, 'clientWidth', { value: 100, configurable: true });
    // 首个事件就是它:不能被冷却时间掩盖(Vitest 用真实计时器,同一毫秒的第二次
    // 事件会直接返回,那样这条用例就没有真正碰到守卫)。
    await flush(() => {
      row.dispatchEvent(new WheelEvent('wheel', { deltaX: 120, deltaY: 0, bubbles: true }));
    });
    expect(onShift).not.toHaveBeenCalled();
  });

  it('纵向滚动时攒下的横向漂移不会变成一次翻页', async () => {
    const onShift = vi.fn();
    mounted = mount(createElement(Pager, { index: 1, count: 3, onShift },
      createElement('div', null, createElement('div', null, 'page'))));
    const viewport = mounted.query('.dsh-invest-market-pager-viewport') as HTMLElement;
    // 滚一屏动态:每次都有 1-5px 的手抖横向漂移(纵向为主)。
    for (let i = 0; i < 12; i += 1) {
      await flush(() => {
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaX: 5, deltaY: 30, bubbles: true }));
      });
    }
    // 然后手指轻轻侧推一下:不该把刚才那 60px 漂移算成一次横滑。
    await flush(() => {
      viewport.dispatchEvent(new WheelEvent('wheel', { deltaX: 1, deltaY: 0, bubbles: true }));
    });
    expect(onShift).not.toHaveBeenCalled();
  });

  it('按行/按页的滚轮增量折算成像素', () => {
    expect(wheelPixels(1, 0)).toBe(1);
    expect(wheelPixels(3, 1)).toBe(48);
    expect(wheelPixels(1, 2)).toBe(800);
  });

  it('视口自身装得下不止一页宽,也照样翻页(只查视口以内的祖先)', async () => {
    const onShift = vi.fn();
    mounted = mount(createElement(Pager, { index: 1, count: 3, onShift },
      createElement('div', null, createElement('div', { 'data-row': 'true' }, 'row'))));
    const viewport = mounted.query('.dsh-invest-market-pager-viewport') as HTMLElement;
    // track 有 n 页宽:视口自己的 scrollWidth 永远大于 clientWidth。把它算成
    // 「可横向滚动」的守卫会把每一次横滑都吃掉(真实页面里就是这么坏的)。
    Object.defineProperty(viewport, 'scrollWidth', { value: 1200, configurable: true });
    Object.defineProperty(viewport, 'clientWidth', { value: 400, configurable: true });
    const row = mounted.query('[data-row="true"]') as HTMLElement;
    await flush(() => {
      row.dispatchEvent(new WheelEvent('wheel', { deltaX: 120, deltaY: 0, bubbles: true }));
    });
    expect(onShift).toHaveBeenCalledWith(1);
  });

  it('内容比卡片宽、但卡片是 overflow: hidden 时照常翻页', async () => {
    const onShift = vi.fn();
    mounted = mount(createElement(Pager, { index: 1, count: 3, onShift },
      createElement('div', null, createElement('div', { 'data-card': 'true' }, 'card'))));
    const card = mounted.query('[data-card="true"]') as HTMLElement;
    card.style.overflowX = 'hidden';
    Object.defineProperty(card, 'scrollWidth', { value: 400, configurable: true });
    Object.defineProperty(card, 'clientWidth', { value: 100, configurable: true });
    await flush(() => {
      card.dispatchEvent(new WheelEvent('wheel', { deltaX: 120, deltaY: 0, bubbles: true }));
    });
    expect(onShift).toHaveBeenCalledWith(1);
  });

  it('跨多页的跳转不播位移(中间那些页可能根本没挂载)', async () => {
    mounted = mount(createElement(Pager, { index: 0, count: 4, onShift: () => undefined },
      createElement('div', null, 'a'), createElement('div', null, 'b'),
      createElement('div', null, 'c'), createElement('div', null, 'd')));
    const track = (): HTMLElement => mounted!.query('.dsh-invest-market-pager') as HTMLElement;
    mounted.rerender(createElement(Pager, { index: 3, count: 4, onShift: () => undefined },
      createElement('div', null, 'a'), createElement('div', null, 'b'),
      createElement('div', null, 'c'), createElement('div', null, 'd')));
    expect(track().dataset['instant']).toBe('true');
    // 相邻一跳恢复动画。
    mounted.rerender(createElement(Pager, { index: 2, count: 4, onShift: () => undefined },
      createElement('div', null, 'a'), createElement('div', null, 'b'),
      createElement('div', null, 'c'), createElement('div', null, 'd')));
    expect(track().dataset['instant']).toBe('false');
  });

  it('一次触控板手势只翻一页:惯性尾巴不会再来一次', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const onShift = vi.fn();
      mounted = mount(createElement(Pager, { index: 1, count: 4, onShift },
        createElement('div', null, 'page')));
      const viewport = mounted.query('.dsh-invest-market-pager-viewport') as HTMLElement;
      const at = (ms: number): void => { vi.setSystemTime(new Date(Date.parse('2026-11-19T00:00:00Z') + ms)); };
      const wheel = async (dx: number): Promise<void> => {
        await flush(() => {
          viewport.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: 0, bubbles: true }));
        });
      };
      // 一次真实的触控板横滑:事件每 ~16ms 一个,手指离场后惯性还会持续几百毫秒。
      let t = 0;
      const momentum = async (dx: number): Promise<void> => {
        at(t);
        await wheel(dx);
        t += 16;
      };
      await momentum(120);
      expect(onShift).toHaveBeenCalledTimes(1);
      for (const dx of [120, 110, 90, 70, 50, 30, 10, 6, 3, 1]) await momentum(dx);
      expect(onShift).toHaveBeenCalledTimes(1);
      // 停顿超过手势间隔,才是下一次手势。
      at(2000);
      await wheel(120);
      expect(onShift).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('起手不跳:轴锁吃掉的那几像素之后一直补偿掉', async () => {
    const onShift = vi.fn();
    mounted = mount(createElement(Pager, { index: 1, count: 3, onShift },
      createElement('div', null, 'page')));
    const viewport = mounted.query('.dsh-invest-market-pager-viewport') as HTMLElement;
    const track = mounted.query('.dsh-invest-market-pager') as HTMLElement;
    await flush(() => { viewport.dispatchEvent(pointer('pointerdown', { clientX: 100 })); });
    // 只走 9px:刚过轴锁阈值。内容应该跟 1px,而不是一下子跳 9px。
    await flush(() => { viewport.dispatchEvent(pointer('pointermove', { clientX: 91, clientY: 0 })); });
    expect(track.style.transform).toContain('-1px');
    await flush(() => { viewport.dispatchEvent(pointer('pointerup', { clientX: 91, clientY: 0 })); });
  });

  it('拖动中不许有高度过渡,松手后恢复', async () => {
    const onShift = vi.fn();
    mounted = mount(createElement(Pager, { index: 1, count: 3, onShift },
      createElement('div', { 'data-height': '100' }, 'a'),
      createElement('div', { 'data-height': '100' }, 'b'),
      createElement('div', { 'data-height': '100' }, 'c')));
    const viewport = mounted.query('.dsh-invest-market-pager-viewport') as HTMLElement;
    const track = mounted.query('.dsh-invest-market-pager') as HTMLElement;
    await flush(() => { viewport.dispatchEvent(pointer('pointerdown', { clientX: 200 })); });
    // 轴锁那一帧就把过渡关掉:否则第一段位移会被 220ms 的过渡吃掉。
    await flush(() => { viewport.dispatchEvent(pointer('pointermove', { clientX: 180, clientY: 0 })); });
    expect(track.style.transition).toBe('none');
    await flush(() => { viewport.dispatchEvent(pointer('pointerup', { clientX: 180, clientY: 0 })); });
    expect(track.style.transition).toBe('');
    expect(viewport.style.transition).toBe('');
  });

  it('拖动期间一次布局都不读(高度与宽度都是缓存的)', async () => {
    const read = vi.fn();
    const proto = HTMLElement.prototype as unknown as { getBoundingClientRect: () => DOMRect };
    const original = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: HTMLElement): DOMRect {
      read();
      return { height: 120, width: 400, top: 0, left: 0, right: 400, bottom: 120, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    };
    try {
      mounted = mount(createElement(Pager, { index: 1, count: 3, onShift: vi.fn() },
        createElement('div', null, 'a'), createElement('div', null, 'b'), createElement('div', null, 'c')));
      const viewport = mounted.query('.dsh-invest-market-pager-viewport') as HTMLElement;
      read.mockClear();
      await flush(() => { viewport.dispatchEvent(pointer('pointerdown', { clientX: 200 })); });
      await flush(() => { viewport.dispatchEvent(pointer('pointermove', { clientX: 120, clientY: 2 })); });
      await flush(() => { viewport.dispatchEvent(pointer('pointermove', { clientX: 40, clientY: 2 })); });
      expect(read).not.toHaveBeenCalled();
      await flush(() => { viewport.dispatchEvent(pointer('pointerup', { clientX: 40, clientY: 2 })); });
    } finally {
      proto.getBoundingClientRect = original;
    }
  });

  it('拖动中邻居页长高:视口跟上,不缩回当前页高度', async () => {
    const callbacks: Array<() => void> = [];
    const scope = globalThis as { ResizeObserver?: unknown };
    const previous = scope.ResizeObserver;
    scope.ResizeObserver = class {
      constructor(callback: () => void) { callbacks.push(callback); }
      observe(): void { /* 手动触发 */ }
      disconnect(): void { /* 无 */ }
    };
    const proto = HTMLElement.prototype as unknown as { getBoundingClientRect: () => DOMRect };
    const original = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: HTMLElement): DOMRect {
      const seeded = Number(this.dataset['height'] ?? '0');
      return { height: seeded, width: 400, top: 0, left: 0, right: 400, bottom: seeded, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    };
    try {
      mounted = mount(createElement(Pager, { index: 0, count: 3, onShift: vi.fn() },
        createElement('div', { 'data-height': '100' }, 'a'),
        createElement('div', { 'data-height': '100' }, 'b'),
        createElement('div', { 'data-height': '100' }, 'c')));
      const viewport = mounted.query('.dsh-invest-market-pager-viewport') as HTMLElement;
      const track = mounted.query('.dsh-invest-market-pager') as HTMLElement;
      await flush(() => { viewport.dispatchEvent(pointer('pointerdown', { clientX: 200 })); });
      await flush(() => { viewport.dispatchEvent(pointer('pointermove', { clientX: 120, clientY: 2 })); });
      expect(viewport.style.height).toBe('100px');
      // 邻居页(例如预取回来的「推荐」)在这时候撑高。
      (track.children[1] as HTMLElement).dataset['height'] = '300';
      await flush(() => { for (const callback of callbacks) callback(); });
      expect(viewport.style.height).toBe('300px');
      await flush(() => { viewport.dispatchEvent(pointer('pointerup', { clientX: 120, clientY: 2 })); });
    } finally {
      proto.getBoundingClientRect = original;
      if (previous === undefined) delete scope.ResizeObserver;
      else scope.ResizeObserver = previous;
    }
  });
});
