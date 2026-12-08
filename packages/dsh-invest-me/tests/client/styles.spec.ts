// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 样式作用域、容器查询、粗指针字号与幂等注入。
 */

import { describe, expect, it } from 'vitest';
import { ensureStyles, ME_CSS } from '../../src/client/styles.ts';
import { ME_STYLE_ID } from '../../src/client/constants.ts';

describe('样式表', () => {
  it('每个顶层选择器都以 .dsh-invest-me- 开头', () => {
    const errors: string[] = [];
    for (const rawLine of ME_CSS.split('\n')) {
      const line = rawLine.trim();
      if (line === '' || line.startsWith('/*') || line.startsWith('*') || line.startsWith('@')) continue;
      if (line.startsWith('--') || line.startsWith('}') || line.startsWith(')')) continue;
      if (!line.includes('{')) continue;
      const selectorText = line.slice(0, line.indexOf('{')).trim();
      if (selectorText === '') continue;
      for (const selector of selectorText.split(',')) {
        const one = selector.trim();
        if (one === '' || one.startsWith('@') || one.startsWith('from') || one.startsWith('to')) continue;
        if (!one.startsWith('.dsh-invest-me-')) errors.push(one);
      }
    }
    expect(errors).toEqual([]);
  });

  it('不用视口宽度 media;响应式走容器查询与输入能力查询', () => {
    expect(ME_CSS).not.toMatch(/@media[^{]*\((?:min-|max-)?width\s*:/);
    expect(ME_CSS).toContain('@container');
    expect(ME_CSS).toContain('@media (pointer: coarse)');
    expect(ME_CSS).toContain('@media (hover: hover)');
  });

  it('触屏:16px 字号与 40px 触控目标', () => {
    const coarse = ME_CSS.slice(ME_CSS.indexOf('@media (pointer: coarse)'));
    expect(coarse).toContain('font-size: 16px');
    expect(coarse).toContain('min-height: 40px');
  });

  it('列表有最大宽度并居中;二级页内容占满宽度', () => {
    expect(ME_CSS).toMatch(/\.dsh-invest-me-inner\s*\{[^}]*max-width:\s*640px/);
    expect(ME_CSS).toMatch(/\.dsh-invest-me-inner\s*\{[^}]*margin:\s*0 auto/);
    expect(ME_CSS).toMatch(/\.dsh-invest-me-inner\s*\{[^}]*width:\s*100%/);
    expect(ME_CSS).toMatch(/\.dsh-invest-me-page-content\s*\{[^}]*width:\s*100%/);
    expect(ME_CSS).not.toMatch(/\.dsh-invest-me-page-content\s*\{[^}]*max-width/);
    expect(ME_CSS).not.toMatch(/\.dsh-invest-me-body\s*\{[^}]*max-width/);
  });

  it('列表是单列,行是整行按钮', () => {
    expect(ME_CSS).toMatch(/\.dsh-invest-me-list\s*\{[^}]*flex-direction:\s*column/);
    expect(ME_CSS).toMatch(/\.dsh-invest-me-row\s*\{[^}]*width:\s*100%/);
    expect(ME_CSS).toMatch(/\.dsh-invest-me-row\s*\{[^}]*text-align:\s*left/);
    expect(ME_CSS).toMatch(/\.dsh-invest-me-row\s*\{[^}]*min-height:\s*64px/);
    expect(ME_CSS).toMatch(/\.dsh-invest-me-row\s*\{[^}]*grid-template-areas:\s*"icon title status chevron"/);
  });

  it('窄容器把状态换到标题下方,不横向挤压', () => {
    expect(ME_CSS).toContain('"icon title chevron"');
    expect(ME_CSS).toContain('"icon status chevron"');
  });

  it('主题令牌都带 fallback', () => {
    const bare = [...ME_CSS.matchAll(/var\((--dsw-[a-z0-9-]+)\)/g)].map((match) => match[1]);
    expect(bare).toEqual([]);
    const withFallback = [...ME_CSS.matchAll(/var\((--dsw-[a-z0-9-]+),\s*[^)]+\)/g)];
    expect(withFallback.length).toBeGreaterThan(5);
  });

  it('没有游离反引号(CSS 在模板字符串里)', () => {
    expect(ME_CSS).not.toContain('`');
  });

  it('样式注入是幂等的', () => {
    document.querySelectorAll('style').forEach((style) => style.remove());
    expect(ensureStyles()).toBe(true);
    expect(ensureStyles()).toBe(false);
    expect(document.querySelectorAll(`#${ME_STYLE_ID}`)).toHaveLength(1);
  });
});
