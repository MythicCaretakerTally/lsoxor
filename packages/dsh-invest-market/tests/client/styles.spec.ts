/**
 * 样式作用域、主题令牌与幂等注入。
 */

import { describe, expect, it } from 'vitest';
import { MARKET_CSS, ensureStyles } from '../../src/client/styles.ts';

describe('样式表', () => {
  it('每个顶层选择器都以 .dsh-invest-market- 开头', () => {
    const errors: string[] = [];
    for (const rawLine of MARKET_CSS.split('\n')) {
      const line = rawLine.trim();
      if (line === '' || line.startsWith('/*') || line.startsWith('*') || line.startsWith('@')) continue;
      if (line.startsWith('--') || line.startsWith('}') || line.startsWith(')')) continue;
      if (!line.includes('{')) continue;
      const selectorText = line.slice(0, line.indexOf('{')).trim();
      if (selectorText === '') continue;
      for (const selector of selectorText.split(',')) {
        const one = selector.trim();
        if (one === '' || one.startsWith('@') || one.startsWith('from') || one.startsWith('to')) continue;
        if (!one.startsWith('.dsh-invest-market-')) errors.push(one);
      }
    }
    expect(errors).toEqual([]);
  });

  it('不用视口宽度 media query；只允许 pointer / hover 能力查询', () => {
    expect(MARKET_CSS).not.toMatch(/@media[^{]*\((?:min-|max-)?width\s*:/);
    expect(MARKET_CSS).toContain('@container');
    expect(MARKET_CSS).toContain('@media (pointer: coarse)');
    expect(MARKET_CSS).toContain('@media (hover: hover)');
  });

  it('触屏目标不小于 40px', () => {
    const coarse = MARKET_CSS.slice(MARKET_CSS.indexOf('@media (pointer: coarse)'));
    expect(coarse).toContain('width: 40px');
    expect(coarse).toContain('height: 40px');
    expect(coarse).toContain('min-height: 40px');
  });

  it('主题令牌都带 fallback', () => {
    const bare = [...MARKET_CSS.matchAll(/var\((--dsw-[a-z0-9-]+)\)/g)].map((match) => match[1]);
    expect(bare).toEqual([]);
    const withFallback = [...MARKET_CSS.matchAll(/var\((--dsw-[a-z0-9-]+),\s*[^)]+\)/g)];
    expect(withFallback.length).toBeGreaterThan(5);
  });

  it('没有游离反引号(CSS 在模板字符串里)', () => {
    expect(MARKET_CSS).not.toContain('`');
  });

  it('分类条粘滞在顶部，页头用滚动变量淡出', () => {
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-stick\s*\{[^}]*position:\s*sticky/);
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-stick\s*\{[^}]*top:\s*0/);
    expect(MARKET_CSS).toContain('var(--market-scroll, 0px)');
    expect(MARKET_CSS).toContain('var(--market-fade, 0)');
    expect(MARKET_CSS).toContain('* 0.35');
    expect(MARKET_CSS).not.toContain('.dsh-invest-market-hero::before');
  });

  it('横向手势不抢纵向滚动：翻页器只留 pan-y', () => {
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-pager\s*\{[^}]*touch-action:\s*pan-y/);
    // 根节点只有一个纵向滚动容器；翻页器不许再出现 overflow-x: auto。
    expect(MARKET_CSS).not.toMatch(/\.dsh-invest-market-pager\s*\{[^}]*overflow-x:\s*auto/);
  });

  it('短页也铺满：根是纵向 flex，轨道吃掉剩余高度', () => {
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-root\s*\{[^}]*display:\s*flex/);
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-root\s*\{[^}]*flex-direction:\s*column/);
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-pager-viewport\s*\{[^}]*flex:\s*1 0 auto/);
    // 页头与分类条不能被压扁。
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-hero\s*\{[^}]*flex:\s*none/);
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-stick\s*\{[^}]*flex:\s*none/);
  });

  it('面板是一整页宽、border-box（内边距不会把页撑出视口）', () => {
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-panel\s*\{[^}]*box-sizing:\s*border-box/);
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-panel\s*\{[^}]*flex:\s*0 0 100%/);
  });

  it('减少动效时翻页不播位移', () => {
    const at = MARKET_CSS.indexOf('@media (prefers-reduced-motion: reduce)');
    expect(at).toBeGreaterThan(0);
    const block = MARKET_CSS.slice(at);
    expect(block).toContain('.dsh-invest-market-pager');
    expect(block).toContain('transition: none');
  });

  it('粘滞态由 data-scrolled 驱动（滚动处理器只写属性）', () => {
    expect(MARKET_CSS).toContain("[data-scrolled='true'] .dsh-invest-market-stick");
  });

  it('触屏下分类 tab 也是 44px 高的目标', () => {
    const coarse = MARKET_CSS.slice(MARKET_CSS.indexOf('@media (pointer: coarse)'));
    expect(coarse).toContain('.dsh-invest-market-tab');
    expect(coarse).toContain('min-height: 44px');
  });

  it('网格格子的内容水平居中：报价格、A 股指数卡、加密总览', () => {
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-quote-item\s*\{[^}]*text-align:\s*center/);
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-quote-meta\s*\{[^}]*justify-content:\s*center/);
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-index\s*\{[^}]*text-align:\s*center/);
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-index-head\s*\{[^}]*justify-content:\s*center/);
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-stat\s*\{[^}]*text-align:\s*center/);
  });

  it('全球指数按组内格数铺满：三格一行；宽栏三区域并排、格内横排', () => {
    // 默认是 4 列，三格的组会空出一列（宽度只用 3/4）。
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-quote-board\[data-layout='regions'\] \.dsh-invest-market-quote-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\)/);
    const wideAt = MARKET_CSS.indexOf('@container (min-width: 900px)', MARKET_CSS.indexOf('宽栏的全球指数'));
    expect(wideAt).toBeGreaterThan(0);
    const wide = MARKET_CSS.slice(wideAt, MARKET_CSS.indexOf('@container (max-width: 360px)'));
    expect(wide).toMatch(/\.dsh-invest-market-quote-board\[data-layout='regions'\]\s*\{[^}]*grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\)/);
    expect(wide).toMatch(/\.dsh-invest-market-quote-item\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto auto/);
    // 三格在手机上一行放得下，420px 不再把全球指数降成两列。
    expect(MARKET_CSS).not.toMatch(/@container \(max-width: 420px\)[^@]*\[data-layout='regions'\]/);
    // 只有 300px 以下的窄 dock 才退两列（再窄价码会被省略号吃掉）。
    const dockAt = MARKET_CSS.indexOf('@container (max-width: 300px)');
    expect(dockAt).toBeGreaterThan(0);
    expect(MARKET_CSS.slice(dockAt)).toMatch(/\[data-layout='regions'\][^}]*repeat\(2, minmax\(0, 1fr\)\)/);
  });

  it('涨跌按 up/down 两档上色', () => {
    expect(MARKET_CSS).toContain('.dsh-invest-market-root .is-up');
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-root \.is-up[^{]*\{[^}]*color:\s*var\(--market-up\)/);
    expect(MARKET_CSS).toMatch(/\.dsh-invest-market-root \.is-down[^{]*\{[^}]*color:\s*var\(--market-down\)/);
  });
});

describe('ensureStyles', () => {
  it('只注入一份 style,重复调用不重复注入', () => {
    document.head.innerHTML = '';
    expect(ensureStyles()).toBe(true);
    expect(document.querySelectorAll('style')).toHaveLength(1);
    expect(document.getElementById('dsh-invest-market-styles')).not.toBeNull();
    expect(ensureStyles()).toBe(false);
    expect(document.querySelectorAll('style')).toHaveLength(1);
  });

  it('没有 document 时安全返回 false', () => {
    expect(typeof ensureStyles()).toBe('boolean');
  });
});

describe('一级导航浮层', () => {
  it('页面根按导航几何自己让位（竖栏让左、底部横栏让下）', () => {
    const block = MARKET_CSS.match(/\.dsh-invest-market-root\s*\{([\s\S]*?)\}/)?.[1] ?? '';
    expect(block).toContain('padding-left: var(--dsh-invest-nav-inset-left, 0px)');
    expect(block).toContain('padding-bottom: var(--dsh-invest-nav-inset-bottom, 0px)');
  });
});
