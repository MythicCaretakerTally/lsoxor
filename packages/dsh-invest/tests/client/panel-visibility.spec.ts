// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 面板可见性:隐藏就停表。
 *
 * @module tests/client/panel-visibility
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { observePanelVisibility, shouldPollNow } from '../../src/client/panel-visibility.ts';

/** 一个可手动驱动的 IntersectionObserver。 */
function stubIntersectionObserver() {
  const callbacks: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
      callbacks.push(callback);
    }
    observe() { /* 测试里手动驱动 */ }
    disconnect() { /* 同上 */ }
  });
  return (visible: boolean) => {
    for (const callback of callbacks) callback([{ isIntersecting: visible }]);
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('observePanelVisibility', () => {
  it('元素离开视口时变 false,回来时变 true;订阅立刻给一次初值', () => {
    const element = document.createElement('div');
    document.body.append(element);
    const fire = stubIntersectionObserver();
    const visibility = observePanelVisibility(() => element);
    const seen: boolean[] = [];
    visibility.subscribe((value) => seen.push(value));
    expect(seen).toEqual([true]);

    fire(false);
    expect(visibility.isVisible()).toBe(false);
    fire(true);
    expect(visibility.isVisible()).toBe(true);
    expect(seen).toEqual([true, false, true]);
    visibility.dispose();
    element.remove();
  });

  it('没有 IntersectionObserver 时按可见处理(失败开放)', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const visibility = observePanelVisibility(() => null);
    expect(visibility.isVisible()).toBe(true);
    visibility.dispose();
  });

  it('dispose 之后不再回调,重复 dispose 不抛', () => {
    const element = document.createElement('div');
    const fire = stubIntersectionObserver();
    const visibility = observePanelVisibility(() => element);
    const seen: boolean[] = [];
    visibility.subscribe((value) => seen.push(value));
    visibility.dispose();
    fire(false);
    expect(seen).toEqual([true]);
    expect(() => { visibility.dispose(); }).not.toThrow();
  });
});

describe('shouldPollNow', () => {
  it('页面在后台就不该发这一拍(定时器不拆,恢复后自然续上)', () => {
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    expect(shouldPollNow()).toBe(false);
    spy.mockReturnValue('visible');
    expect(shouldPollNow()).toBe(true);
    spy.mockRestore();
  });
});
