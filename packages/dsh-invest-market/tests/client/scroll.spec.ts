/**
 * 滚动变量：视差与粘滞只写 DOM，不做范围之外的副作用。
 *
 * @module dsh-invest-market/tests/client/scroll
 */

import { describe, expect, it } from 'vitest';
import { applyScroll, scrollTopOf } from '../../src/client/scroll.ts';

/** 一个普通元素。 */
function node(): HTMLElement {
  return document.createElement('div');
}

describe('applyScroll', () => {
  it('写入滚动距离与淡出进度', () => {
    const el = node();
    applyScroll(el, 32);
    expect(el.style.getPropertyValue('--market-scroll')).toBe('32px');
    expect(Number(el.style.getPropertyValue('--market-fade'))).toBeCloseTo(0.5, 3);
    expect(el.dataset['scrolled']).toBe('true');
  });

  it('超过淡出距离后夹在 1', () => {
    const el = node();
    applyScroll(el, 640);
    expect(Number(el.style.getPropertyValue('--market-fade'))).toBe(1);
  });

  it('回到顶部时清掉粘滞态', () => {
    const el = node();
    applyScroll(el, 40);
    applyScroll(el, 0);
    expect(el.dataset['scrolled']).toBe('false');
    expect(Number(el.style.getPropertyValue('--market-fade'))).toBe(0);
  });

  it('负值 / NaN / Infinity 都归零，不把 CSS 写成非法值', () => {
    const el = node();
    for (const value of [-10, Number.NaN, Number.POSITIVE_INFINITY]) {
      applyScroll(el, value);
      expect(el.style.getPropertyValue('--market-scroll')).toBe('0px');
      expect(el.dataset['scrolled']).toBe('false');
    }
  });

  it('scrollTopOf 在拿不到布局时安全返回 0', () => {
    const el = node();
    expect(scrollTopOf(el)).toBe(0);
  });
});
