/**
 * 样式作用域、主题令牌、粘滞/视差与幂等注入。
 */

import { describe, expect, it } from 'vitest';
import { ensureStyles, VIBEN_CSS } from '../../src/client/styles.ts';

describe('样式表', () => {
  it('每个顶层选择器都以 .dsh-invest-viben- 开头', () => {
    const errors: string[] = [];
    for (const rawLine of VIBEN_CSS.split('\n')) {
      const line = rawLine.trim();
      if (line === '' || line.startsWith('/*') || line.startsWith('*') || line.startsWith('@')) continue;
      if (line.startsWith('--') || line.startsWith('}') || line.startsWith(')')) continue;
      if (!line.includes('{')) continue;
      const selectorText = line.slice(0, line.indexOf('{')).trim();
      if (selectorText === '') continue;
      for (const selector of selectorText.split(',')) {
        const one = selector.trim();
        if (one === '' || one.startsWith('@') || one.startsWith('from') || one.startsWith('to')) continue;
        // keyframes 的 0% / 50% / 100%(不是类选择器)。
        if (/^\d+%$/.test(one)) continue;
        if (!one.startsWith('.dsh-invest-viben-')) errors.push(one);
      }
    }
    expect(errors).toEqual([]);
  });

  it('不用视口宽度 media query;只允许 pointer / hover 能力查询', () => {
    expect(VIBEN_CSS).not.toMatch(/@media[^{]*\((?:min-|max-)?width\s*:/);
    expect(VIBEN_CSS).toContain('@container');
    expect(VIBEN_CSS).toContain('@media (pointer: coarse)');
    expect(VIBEN_CSS).toContain('@media (hover: hover)');
  });


  it('触屏上限:按钮/链接/头像的触控目标 ≥40px', () => {
    const coarse = VIBEN_CSS.slice(VIBEN_CSS.indexOf('@media (pointer: coarse)'));
    expect(coarse).toContain('min-height: 40px');
    expect(coarse).toContain('width: 40px');
    expect(coarse).toContain('.dsh-invest-viben-button.is-block');
    expect(coarse).not.toContain('font-size: 16px');
  });

  it('主题令牌都带 fallback', () => {
    const bare = [...VIBEN_CSS.matchAll(/var\((--dsw-[a-z0-9-]+)\)/g)].map((match) => match[1]);
    expect(bare).toEqual([]);
    const withFallback = [...VIBEN_CSS.matchAll(/var\((--dsw-[a-z0-9-]+),\s*[^)]+\)/g)];
    expect(withFallback.length).toBeGreaterThan(5);
  });

  it('没有游离反引号(CSS 在模板字符串里)', () => {
    expect(VIBEN_CSS).not.toContain('`');
  });

  it('条目正文可折行,长串不撑破面板', () => {
    expect(VIBEN_CSS).toMatch(/\.dsh-invest-viben-body\s*\{[^}]*overflow-wrap:\s*anywhere/);
    expect(VIBEN_CSS).toMatch(/\.dsh-invest-viben-hot-title\s*\{[^}]*overflow-wrap:\s*anywhere/);
  });
});

describe('ensureStyles', () => {
  it('只注入一份 style,重复调用不重复注入', () => {
    document.head.innerHTML = '';
    expect(ensureStyles()).toBe(true);
    expect(document.querySelectorAll('style')).toHaveLength(1);
    expect(document.getElementById('dsh-invest-viben-styles')).not.toBeNull();
    expect(ensureStyles()).toBe(false);
    expect(document.querySelectorAll('style')).toHaveLength(1);
  });
});
