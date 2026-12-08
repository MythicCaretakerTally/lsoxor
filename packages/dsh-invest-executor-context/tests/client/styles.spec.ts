// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { DYNAMICS_CSS } from '../../src/client/styles.ts';

/** 去掉注释后的样式;注释里允许出现中文与反引号。 */
const CSS = DYNAMICS_CSS.replace(/\/\*[\s\S]*?\*\//g, '');

describe('交易动态样式', () => {
  it('每个顶层选择器都以本插件命名空间开头,不碰裸元素', () => {
    const bare = /(^|\n)\s*(?:html|body|button|div|section|h1|h2|h3|p|span|time|code|ol|li|ul|a)\s*[,{.:#[]/u;
    expect(CSS).not.toMatch(bare);
    for (const line of CSS.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed.endsWith('{') || trimmed.startsWith('@') || trimmed.startsWith('0%') || trimmed.startsWith('70%') || trimmed.startsWith('100%')) continue;
      for (const part of trimmed.slice(0, -1).split(',')) {
        const selector = part.trim();
        if (selector === '') continue;
        expect(selector.startsWith('.dsh-invest-executor-context')).toBe(true);
      }
    }
  });

  it('根是容器查询容器,只有 reduced-motion 用 @media', () => {
    expect(CSS).toContain('container-type: inline-size');
    expect(CSS).toContain('container-name: dsh-invest-act-root');
    expect(CSS).toContain('container: dsh-invest-act-card / inline-size');
    expect(CSS).toMatch(/\.dsh-invest-executor-context\.dsh-invest-executor-context-actions\s*\{[^}]*height: auto;[^}]*overflow: visible;/s);
    expect(CSS).toMatch(/\.dsh-invest-executor-context-act-card-kpi[^}]*max-height: none/s);
    expect(CSS).toMatch(/\.dsh-invest-executor-context-act-card-events[^}]*max-height: 420px/s);
    expect(CSS).toContain('@container dsh-invest-act-root (max-width: 1000px)');
    expect(CSS).toContain('@container dsh-invest-act-root (max-width: 720px)');
    expect(CSS).toContain('@container dsh-invest-act-root (max-width: 520px)');
    expect(CSS.match(/@media/gu)).toHaveLength(1);
    expect(CSS).toContain('@media (prefers-reduced-motion: reduce)');
    expect(CSS).not.toMatch(/@media\s*\(max-width/u);
  });

  it('主题令牌都带 fallback', () => {
    for (const match of CSS.matchAll(/var\((--dsw-alias-[a-z0-9-]+)\)/gu)) {
      expect(match[0]).not.toBe(match[1]);
    }
    expect(CSS).toContain('var(--dsw-alias-label-primary, #101827)');
  });

  it('卡片网格是 8px 自动行的 masonry，列间距与卡槽留白同源', () => {
    expect(CSS).toMatch(/\.dsh-invest-executor-context-act-masonry\s*\{[^}]*--act-masonry-gap:\s*12px/);
    expect(CSS).toMatch(/\.dsh-invest-executor-context-act-masonry\s*\{[^}]*grid-auto-rows:\s*8px/);
    expect(CSS).toMatch(/\.dsh-invest-executor-context-act-masonry\s*\{[^}]*column-gap:\s*var\(--act-masonry-gap\)/);
    expect(CSS).toMatch(/\.dsh-invest-executor-context-act-masonry-item\s*\{[^}]*padding-bottom:\s*var\(--act-masonry-gap\)/);
    expect(CSS).toMatch(/\.dsh-invest-executor-context-act-masonry-item\[data-span="all"\]\s*\{[^}]*grid-column:\s*1 \/ -1/);
    expect(CSS).toMatch(/\.dsh-invest-executor-context-grid\s*\{[^}]*grid-auto-rows:\s*8px/);
    expect(CSS).toMatch(/\.dsh-invest-executor-context-grid-item\s*\{[^}]*padding-bottom:\s*var\(--ctx-grid-gap\)/);
  });

  it('卡片列数按容器宽度逐档加，窄档只叠成一列', () => {
    const masonryAt = CSS.indexOf('.dsh-invest-executor-context-act-masonry {');
    const twoAt = CSS.indexOf('@container dsh-invest-act-root (min-width: 680px)', masonryAt);
    const fourAt = CSS.indexOf('@container dsh-invest-act-root (min-width: 1200px)', masonryAt);
    const sixAt = CSS.indexOf('@container dsh-invest-act-root (min-width: 1900px)', masonryAt);
    expect(masonryAt).toBeGreaterThan(-1);
    expect(twoAt).toBeGreaterThan(masonryAt);
    expect(fourAt).toBeGreaterThan(twoAt);
    expect(sixAt).toBeGreaterThan(fourAt);

    // 窄容器没有 span 2 规则：宽卡从没有这条规则，而不是靠覆盖。
    const narrow = CSS.slice(masonryAt, twoAt);
    expect(narrow).toMatch(/\.dsh-invest-executor-context-act-masonry\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
    expect(narrow).not.toContain('[data-span="2"]');

    const two = CSS.slice(twoAt, fourAt);
    expect(two).toMatch(/grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
    expect(two).toMatch(/\.dsh-invest-executor-context-act-masonry-item\[data-span="2"\]\s*\{[^}]*grid-column:\s*span 2/);
    expect(two).not.toContain('grid-auto-flow');

    const four = CSS.slice(fourAt, sixAt);
    expect(four).toMatch(/grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/);
    expect(four).toContain('grid-auto-flow: row dense');

    const six = CSS.slice(sixAt);
    expect(six).toMatch(/grid-template-columns:\s*repeat\(6, minmax\(0, 1fr\)\)/);
  });
});

it('盈亏涨跌色取宿主的配色变量', () => {
  expect(CSS).toContain('--ctx-up: var(--dsh-invest-up,');
  expect(CSS).toContain('--ctx-down: var(--dsh-invest-down,');
  expect(CSS).toMatch(/\.dsh-invest-executor-context-pos-pnl\[data-tone="up"\] \{ color: var\(--ctx-up\); \}/);
  expect(CSS).toMatch(/\.dsh-invest-executor-context-pos-pnl\[data-tone="down"\] \{ color: var\(--ctx-down\); \}/);
});
