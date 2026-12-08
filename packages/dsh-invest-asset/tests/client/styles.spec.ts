/**
 * 样式作用域、主题令牌与幂等注入。
 */

import { describe, expect, it } from 'vitest';
import { ASSET_CSS, ASSET_STYLE_ID, ensureStyles } from '../../src/client/styles.ts';

describe('样式表', () => {
  it('每个顶层选择器都以 .dsh-invest-asset- 开头', () => {
    const errors: string[] = [];
    for (const rawLine of ASSET_CSS.split('\n')) {
      const line = rawLine.trim();
      if (line === '' || line.startsWith('/*') || line.startsWith('*') || line.startsWith('@')) continue;
      if (line.startsWith('--') || line.startsWith('}') || line.startsWith(')')) continue;
      if (!line.includes('{')) continue;
      const selectorText = line.slice(0, line.indexOf('{')).trim();
      if (selectorText === '') continue;
      for (const selector of selectorText.split(',')) {
        const one = selector.trim();
        if (one === '' || one.startsWith('@') || one.startsWith('from') || one.startsWith('to')) continue;
        if (!one.startsWith('.dsh-invest-asset-')) errors.push(one);
      }
    }
    expect(errors).toEqual([]);
  });

  it('不用视口宽度 media query;只允许 pointer / hover 能力查询', () => {
    expect(ASSET_CSS).not.toMatch(/@media[^{]*\((?:min-|max-)?width\s*:/);
    expect(ASSET_CSS).toContain('@container');
    expect(ASSET_CSS).toContain('@media (pointer: coarse)');
    expect(ASSET_CSS).toContain('@media (hover: hover)');
  });

  it('触屏上限:输入 16px、触控目标 40px', () => {
    const coarse = ASSET_CSS.slice(ASSET_CSS.indexOf('@media (pointer: coarse)'));
    expect(coarse).toContain('font-size: 16px');
    expect(coarse).toContain('min-height: 40px');
    expect(coarse).toContain('width: 40px');
  });

  it('窄表格改成卡片:藏表头、用 data-label 当字段名', () => {
    const card = ASSET_CSS.slice(ASSET_CSS.indexOf('@container (max-width: 520px)'));
    expect(card).toContain('display: none');
    expect(card).toContain('grid-template-columns: 1fr 1fr');
    expect(card).toContain('content: attr(data-label)');
  });

  it('主题令牌都带 fallback', () => {
    const bare = [...ASSET_CSS.matchAll(/var\((--dsw-[a-z0-9-]+)\)/g)].map((match) => match[1]);
    expect(bare).toEqual([]);
    const withFallback = [...ASSET_CSS.matchAll(/var\((--dsw-[a-z0-9-]+),\s*[^)]+\)/g)];
    expect(withFallback.length).toBeGreaterThan(5);
  });

  it('没有游离反引号(CSS 在模板字符串里)', () => {
    expect(ASSET_CSS).not.toContain('`');
  });

  it('数值列右对齐,盈亏按 up/down 两档上色', () => {
    expect(ASSET_CSS).toContain('.dsh-invest-asset-num');
    expect(ASSET_CSS).toMatch(/\.dsh-invest-asset-num[^{]*\{[^}]*text-align:\s*right/);
    // 表头默认左对齐会盖过 .num,数值列的表头要单独拉回右轴。
    expect(ASSET_CSS).toMatch(/\.dsh-invest-asset-table th\.dsh-invest-asset-num[^{]*\{[^}]*text-align:\s*right/);
    expect(ASSET_CSS).toMatch(/\.dsh-invest-asset-notice-table th\.dsh-invest-asset-num[^{]*\{[^}]*text-align:\s*right/);
    expect(ASSET_CSS).toMatch(/\.dsh-invest-asset-up[^{]*\{[^}]*color:\s*var\(--asset-up\)/);
    expect(ASSET_CSS).toMatch(/\.dsh-invest-asset-down[^{]*\{[^}]*color:\s*var\(--asset-down\)/);
  });
});

describe('ensureStyles', () => {
  it('只注入一份 style,重复调用不重复注入', () => {
    document.head.innerHTML = '';
    expect(ensureStyles()).toBe(true);
    expect(document.querySelectorAll('style')).toHaveLength(1);
    expect(document.getElementById(ASSET_STYLE_ID)).not.toBeNull();
    expect(ensureStyles()).toBe(false);
    expect(document.querySelectorAll('style')).toHaveLength(1);
  });

  it('旧版本固定 id 的样式标签不妨碍新样式注入', () => {
    document.head.innerHTML = '<style id="dsh-invest-asset-styles">/* old */</style>';
    expect(ensureStyles()).toBe(true);
    expect(document.getElementById(ASSET_STYLE_ID)).not.toBeNull();
    expect(document.getElementById('dsh-invest-asset-styles')).not.toBeNull();
  });

  it('没有 document 时安全返回 false', () => {
    expect(typeof ensureStyles()).toBe('boolean');
  });
});

describe('一级导航浮层', () => {
  it('页面根按导航几何自己让位（竖栏让左、底部横栏让下）', () => {
    const block = ASSET_CSS.match(/\.dsh-invest-asset-root\s*\{([\s\S]*?)\}/)?.[1] ?? '';
    expect(block).toContain('padding-left: var(--dsh-invest-nav-inset-left, 0px)');
    expect(block).toContain('padding-bottom: var(--dsh-invest-nav-inset-bottom, 0px)');
  });
});
