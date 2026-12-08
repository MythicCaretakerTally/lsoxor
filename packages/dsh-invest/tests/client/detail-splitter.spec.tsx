// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宽屏分隔条：拖动 / 键盘 / 双击复位，CSS 变量与本地存储。
 *
 * 组件不依赖模板，只沿 DOM 找最近的 `.dsh-invest-instrument-scroll`；测试把
 * 宽度钉在 1200px，jsdom 没有布局也能验证百分比换算。
 */

import { afterEach, describe, expect, test } from 'vitest';
import { createElement } from 'react';
import { DetailSplitter } from '../../src/client/instrument/builtin/splitter.tsx';
import {
  DETAIL_SPLIT_DEFAULT_PCT,
  DETAIL_SPLIT_STORAGE_KEY,
} from '../../src/client/detail-split.ts';
import type { DetailContext } from '../../src/client/instrument/types.ts';
import { flush, mount } from './helpers/kit.ts';

const ctx = { locale: 'zh' } as unknown as DetailContext;

/** React 读 nativeEvent.pointerType；jsdom 31 的 PointerEvent 支持 pointerId 与指针捕获。 */
function pointer(type: string, init: PointerEventInit, pointerType: string): PointerEvent {
  return new PointerEvent(type, { bubbles: true, pointerId: 1, ...init, pointerType });
}

/** 把滚动容器的宽度钉住（jsdom 里所有 getBoundingClientRect 都是 0）。 */
function pinWidth(node: HTMLElement, width: number): void {
  node.getBoundingClientRect = () => ({
    x: 0, y: 0, width, height: 800, top: 0, right: width, bottom: 800,
    left: 0, toJSON: () => ({}),
  });
}

afterEach(() => {
  try {
    globalThis.localStorage?.removeItem(DETAIL_SPLIT_STORAGE_KEY);
  } catch {
    // 存储不可用的环境里没有东西可清。
  }
});

describe('DetailSplitter', () => {
  test('初始占比取自本地存储，挂载即写到滚动容器的 CSS 变量', () => {
    globalThis.localStorage?.setItem(DETAIL_SPLIT_STORAGE_KEY, '63');
    const view = mount(createElement('div', { className: 'dsh-invest-instrument-scroll' },
      createElement(DetailSplitter, { ctx })));
    const scroll = view.container.firstElementChild as HTMLElement;
    const splitter = view.query('[data-testid="instrument-detail-splitter"]') as HTMLElement;
    expect(scroll.style.getPropertyValue('--dsh-detail-chart-share')).toBe('63%');
    expect(splitter.getAttribute('role')).toBe('separator');
    expect(splitter.getAttribute('aria-orientation')).toBe('vertical');
    expect(splitter.getAttribute('aria-valuenow')).toBe('63');
    expect(view.query('.dsh-invest-instrument-splitter-grip')).not.toBeNull();
    view.unmount();
  });

  test('拖动按滚动容器宽度折算百分比，松手落盘', async () => {
    const view = mount(createElement('div', { className: 'dsh-invest-instrument-scroll' },
      createElement(DetailSplitter, { ctx })));
    const scroll = view.container.firstElementChild as HTMLElement;
    pinWidth(scroll, 1200);
    const splitter = view.query('[data-testid="instrument-detail-splitter"]') as HTMLElement;
    await flush(() => {
      splitter.dispatchEvent(pointer('pointerdown', { clientX: 720, clientY: 300, button: 0 }, 'mouse'));
      splitter.dispatchEvent(pointer('pointermove', { clientX: 600, clientY: 300 }, 'mouse'));
      splitter.dispatchEvent(pointer('pointerup', { clientX: 600, clientY: 300 }, 'mouse'));
    });
    expect(splitter.getAttribute('aria-valuenow')).toBe('50');
    expect(scroll.style.getPropertyValue('--dsh-detail-chart-share')).toBe('50%');
    expect(globalThis.localStorage?.getItem(DETAIL_SPLIT_STORAGE_KEY)).toBe('50');
    view.unmount();
  });

  test('键盘：左右各 2、Home/End 到区间端点、双击回默认', async () => {
    const view = mount(createElement('div', { className: 'dsh-invest-instrument-scroll' },
      createElement(DetailSplitter, { ctx })));
    const scroll = view.container.firstElementChild as HTMLElement;
    pinWidth(scroll, 1200);
    const splitter = view.query('[data-testid="instrument-detail-splitter"]') as HTMLElement;

    await flush(() => {
      splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(splitter.getAttribute('aria-valuenow')).toBe(String(DETAIL_SPLIT_DEFAULT_PCT + 2));

    await flush(() => {
      splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    expect(splitter.getAttribute('aria-valuenow')).toBe('34');

    await flush(() => {
      splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    expect(splitter.getAttribute('aria-valuenow')).toBe('72');

    await flush(() => {
      splitter.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(splitter.getAttribute('aria-valuenow')).toBe(String(DETAIL_SPLIT_DEFAULT_PCT));
    expect(globalThis.localStorage?.getItem(DETAIL_SPLIT_STORAGE_KEY)).toBe(String(DETAIL_SPLIT_DEFAULT_PCT));
    view.unmount();
  });

  test('没有按下拖动时，指针移动不改变占比', async () => {
    const view = mount(createElement('div', { className: 'dsh-invest-instrument-scroll' },
      createElement(DetailSplitter, { ctx })));
    const scroll = view.container.firstElementChild as HTMLElement;
    pinWidth(scroll, 1200);
    const splitter = view.query('[data-testid="instrument-detail-splitter"]') as HTMLElement;
    await flush(() => {
      splitter.dispatchEvent(pointer('pointermove', { clientX: 100, clientY: 300 }, 'mouse'));
    });
    expect(splitter.getAttribute('aria-valuenow')).toBe(String(DETAIL_SPLIT_DEFAULT_PCT));
    view.unmount();
  });
});
