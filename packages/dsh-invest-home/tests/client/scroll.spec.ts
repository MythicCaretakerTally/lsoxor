/**
 * 滚动侧:视差只写页头自己的两个自定义属性,粘滞态只写容器的一个数据属性。
 */

import { describe, expect, it } from 'vitest';
import { applyHeaderScroll, applySticky, FADE_DISTANCE, scrollTopOf } from '../../src/client/scroll.ts';

/** 一个普通元素。 */
function node(): HTMLElement {
  return document.createElement('div');
}

describe('applyHeaderScroll', () => {
  it('写入滚动距离与淡出进度', () => {
    const hero = node();
    applyHeaderScroll(hero, 32);
    expect(hero.style.getPropertyValue('--home-scroll')).toBe('32px');
    expect(Number(hero.style.getPropertyValue('--home-fade'))).toBeCloseTo(0.5, 3);
  });

  it('淡出之后钳住,不再随滚动继续变', () => {
    const hero = node();
    applyHeaderScroll(hero, FADE_DISTANCE);
    const atFade = hero.style.getPropertyValue('--home-scroll');
    applyHeaderScroll(hero, 4_000);
    expect(Number(hero.style.getPropertyValue('--home-fade'))).toBe(1);
    expect(hero.style.getPropertyValue('--home-scroll')).toBe(atFade);
  });

  it('回到顶部时归零', () => {
    const hero = node();
    applyHeaderScroll(hero, 40);
    applyHeaderScroll(hero, 0);
    expect(hero.style.getPropertyValue('--home-scroll')).toBe('0px');
    expect(Number(hero.style.getPropertyValue('--home-fade'))).toBe(0);
  });

  it('负值 / NaN / Infinity 都归零,不把 CSS 写成非法值', () => {
    const hero = node();
    for (const value of [-10, Number.NaN, Number.POSITIVE_INFINITY]) {
      applyHeaderScroll(hero, value);
      expect(hero.style.getPropertyValue('--home-scroll')).toBe('0px');
      expect(Number(hero.style.getPropertyValue('--home-fade'))).toBe(0);
    }
  });
});

describe('applySticky', () => {
  it('越过阈值才算压线,回到顶部清掉', () => {
    const root = node();
    applySticky(root, 1);
    expect(root.dataset['scrolled']).toBe('false');
    applySticky(root, 40);
    expect(root.dataset['scrolled']).toBe('true');
    applySticky(root, 0);
    expect(root.dataset['scrolled']).toBe('false');
  });
});

describe('scrollTopOf', () => {
  it('拿不到布局时安全返回 0', () => {
    expect(scrollTopOf(node())).toBe(0);
  });
});
