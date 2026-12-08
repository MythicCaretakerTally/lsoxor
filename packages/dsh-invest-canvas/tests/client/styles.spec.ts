// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 样式表:命名空间、容器查询、触控规则与幂等注入。
 */

import { describe, expect, it } from 'vitest';
import { CANVAS_CSS, ensureStyles } from '../../src/client/styles.ts';

describe('样式表', () => {
  it('每个顶层选择器都以 .dsh-invest-canvas- 开头', () => {
    const errors: string[] = [];
    for (const rawLine of CANVAS_CSS.split('\n')) {
      const line = rawLine.trim();
      if (line === '' || line.startsWith('/*') || line.startsWith('*') || line.startsWith('@')) continue;
      if (line.startsWith('--') || line.startsWith('}') || line.startsWith(')')) continue;
      if (!line.includes('{')) continue;
      const selectorText = line.slice(0, line.indexOf('{')).trim();
      if (selectorText === '') continue;
      for (const selector of selectorText.split(',')) {
        const one = selector.trim();
        if (one === '' || one.startsWith('@') || one.startsWith('from') || one.startsWith('to')) continue;
        if (!one.startsWith('.dsh-invest-canvas-')) errors.push(one);
      }
    }
    expect(errors).toEqual([]);
  });

  it('响应式只用容器查询,不用视口宽度', () => {
    expect(CANVAS_CSS).not.toMatch(/@media[^{]*\((?:min-|max-)?width\s*:/);
    expect(CANVAS_CSS).toContain('@container');
    expect(CANVAS_CSS).toContain('container-type: inline-size');
  });

  it('画布铺满,底部控制件按导航几何抬高', () => {
    const root = CANVAS_CSS.match(/\.dsh-invest-canvas-root \{([\s\S]*?)\}/)?.[1] ?? '';
    // 画布根不再有导航内边距;只留一个默认值给底部控制件。
    expect(root).toContain('--dsh-invest-canvas-nav-bottom: 0px');
    expect(root).not.toContain('padding');

    for (const cls of ['dsh-invest-canvas-zoom', 'dsh-invest-canvas-readonly-chip', 'dsh-invest-canvas-notice']) {
      const block = CANVAS_CSS.match(new RegExp(`\\.${cls} \\{([\\s\\S]*?)\\}`))?.[1] ?? '';
      expect(block, cls).toContain('var(--dsh-invest-canvas-nav-bottom');
    }
  });

  it('画布表面不吃浏览器手势;卡片最小尺寸交给模型', () => {
    expect(CANVAS_CSS).toMatch(/\.dsh-invest-canvas-board\s*\{[^}]*touch-action:\s*none/);
    expect(CANVAS_CSS).toMatch(/\.dsh-invest-canvas-card\s*\{[^}]*position:\s*absolute/);
  });

  it('触控与减少动效有明确规则', () => {
    expect(CANVAS_CSS).toContain('@media (pointer: coarse)');
    expect(CANVAS_CSS).toContain('@media (hover: hover)');
    expect(CANVAS_CSS).toContain('@media (prefers-reduced-motion: reduce)');
    // 触控下输入框 16px(iOS 聚焦不缩放)。
    expect(CANVAS_CSS).toMatch(/@media \(pointer: coarse\)[\s\S]*?font-size:\s*16px/);
  });

  it('样式只注入一次', () => {
    ensureStyles();
    const count = document.querySelectorAll('#dsh-invest-canvas-styles').length;
    expect(count).toBe(1);
    expect(ensureStyles()).toBe(false);
    expect(document.querySelectorAll('#dsh-invest-canvas-styles').length).toBe(1);
  });
});
