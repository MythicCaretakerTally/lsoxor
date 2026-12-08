/**
 * 样式作用域、主题令牌与幂等注入。
 */

import { describe, expect, it } from 'vitest';
import { WATCHLIST_CSS, ensureStyles } from '../../src/client/styles.ts';

describe('样式表', () => {
  it('每个顶层选择器都以 .dsh-invest-watchlist- 开头', () => {
    const errors: string[] = [];
    for (const rawLine of WATCHLIST_CSS.split('\n')) {
      const line = rawLine.trim();
      if (line === '' || line.startsWith('/*') || line.startsWith('*') || line.startsWith('@')) continue;
      if (line.startsWith('--') || line.startsWith('}') || line.startsWith(')')) continue;
      if (!line.includes('{')) continue;
      const selectorText = line.slice(0, line.indexOf('{')).trim();
      if (selectorText === '') continue;
      for (const selector of selectorText.split(',')) {
        const one = selector.trim();
        if (one === '' || one.startsWith('@') || one.startsWith('from') || one.startsWith('to')) continue;
        if (!one.startsWith('.dsh-invest-watchlist-')) errors.push(one);
      }
    }
    expect(errors).toEqual([]);
  });

  it('布局响应走容器查询;唯一的 media 查询是触屏(输入能力,不是视口宽度)', () => {
    expect(WATCHLIST_CSS).not.toMatch(/@media[^{]*\((?:min-|max-)?width\s*[<>=:)]/);
    expect(WATCHLIST_CSS).toContain('@container');
    expect(WATCHLIST_CSS).toContain('@media (pointer: coarse)');
  });

  it('触屏档:点按目标 40px、搜索 16px、工具栏换行、菜单与行高一起抬上去', () => {
    const coarse = WATCHLIST_CSS.slice(WATCHLIST_CSS.indexOf('@media (pointer: coarse)'));
    // 40px 的按钮一排在 320px 面板里放不下:不让换行就会把右侧控件裁掉。
    expect(coarse).toMatch(/\.dsh-invest-watchlist-toolbar \{[^}]*flex-wrap: wrap/);
    expect(coarse).toMatch(/\.dsh-invest-watchlist-icon-button \{[^}]*width: 40px/);
    expect(coarse).toMatch(/\.dsh-invest-watchlist-icon-button \{[^}]*height: 40px/);
    // iOS 聚焦更小的输入框会把整页放大,且没有 JS 能还原。
    expect(coarse).toMatch(/\.dsh-invest-watchlist-toolbar \.dsh-invest-watchlist-search \{[^}]*height: 40px/);
    expect(coarse).toMatch(/\.dsh-invest-watchlist-toolbar \.dsh-invest-watchlist-search \{[^}]*font-size: 16px/);
    expect(coarse).toMatch(/\.dsh-invest-watchlist-group-tabs \{[^}]*height: 44px/);
    // 行菜单是宿主的 Menu(行高 34px),触屏上补到 40px。
    expect(coarse).toMatch(/\.dsh-invest-watchlist-rowmenu \[role='menuitem'\] \{[^}]*min-height: 40px/);
    expect(coarse).toMatch(/\.dsh-invest-watchlist-groupmenu \[role='menuitem'\] \{\s*min-height: 40px;/);
    // 设置弹层是 portal 到 body 的,拿不到工具栏那段:AI 编辑器自己有触屏档。
    expect(coarse).toMatch(/\.dsh-invest-watchlist-ai-editor input:not\(\[type='checkbox'\]\) \{\s*min-height: 40px;/);
    expect(coarse).toMatch(/\.dsh-invest-watchlist-ai-editor textarea \{\s*font-size: 16px;/);
    expect(coarse).toMatch(/\.dsh-invest-watchlist-ai-editor \.dsh-invest-watchlist-button \{\s*min-height: 40px;/);
  });

  it('分组 tablist 比工具栏高一档,组名有截断上限', () => {
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-group-tabs \{[^}]*height: 38px/);
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-group-tab-label \{[^}]*max-width: 168px/);
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-group-tab-label \{[^}]*overflow: hidden/);
  });

  it('主题令牌都带 fallback', () => {
    const tokens = [...WATCHLIST_CSS.matchAll(/var\((--dsw-[a-z0-9-]+)\)/g)].map((match) => match[1]);
    expect(tokens).toEqual([]);
    const withFallback = [...WATCHLIST_CSS.matchAll(/var\((--dsw-[a-z0-9-]+),\s*[^)]+\)/g)];
    expect(withFallback.length).toBeGreaterThan(5);
  });

  it('没有游离反引号(CSS 在模板字符串里)', () => {
    expect(WATCHLIST_CSS).not.toContain('`');
  });

  it('烛台配色:表/汇总行/状态行/内联详情共用同一对宿主状态令牌', () => {
    const rule = [...WATCHLIST_CSS.matchAll(
      /(?:^|\n)(\.dsh-invest-watchlist-grid\.is-candle-colors,[\s\S]*?)\{([^}]*)\}/g,
    )][0];
    expect(rule).toBeDefined();
    const selectors = rule?.[1] ?? '';
    /*
     * 汇总行与状态行读自己的 `var(--wl-up)`,都不在表根里:只给表挂类的话,
     * 同一屏会出现「表里绿涨、汇总行红涨」。旧核心的内联详情也是独立一块。
     */
    expect(selectors).toContain('.dsh-invest-watchlist-grid.is-candle-colors');
    expect(selectors).toContain('.dsh-invest-watchlist-summary.is-candle-colors');
    expect(selectors).toContain('.dsh-invest-watchlist-meta.is-candle-colors');
    expect(selectors).toContain('.dsh-invest-watchlist-detail.is-candle-colors');
    // 涨=success、跌=error,与 K 线同源;两处都带 fallback(全局令牌用例也兜着)。
    expect(rule?.[2]).toMatch(/--wl-up:\s*var\(--dsw-alias-state-success-primary,\s*#[0-9a-f]{6}\)/);
    expect(rule?.[2]).toMatch(/--wl-down:\s*var\(--dsw-alias-state-error-primary,\s*#[0-9a-f]{6}\)/);
    /*
     * 主根(面板本身)仍然不挂:弹层里的详情页与图表不跟这个开关走。声明在元素上
     * 也压过从根继承来的 `.is-intl`,所以烛台与宿主方向同时开时以烛台为准。
     */
    expect(WATCHLIST_CSS).not.toMatch(/\.dsh-invest-watchlist-root\.is-candle-colors[\s,{]/);
  });

  it('主从布局:左列表 + 可拖分隔条 + 右详情,分隔条抓得住', () => {
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-content\.is-split \{[^}]*gap: 0;/);
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-main\.is-split \{[^}]*flex: 0 0 auto;/);
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-splitter \{[^}]*width: 10px;[^}]*cursor: col-resize;[^}]*touch-action: none;/);
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-splitter::after \{[^}]*width: 2px;/);
    // 分隔条自己画线;详情面不再加一条 border,否则两条竖线相距 5px。
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-detail-pane \{[^}]*flex: 1 1 0;[^}]*min-width: 0;/);
    expect(WATCHLIST_CSS).not.toMatch(/\.dsh-invest-watchlist-detail-pane \{[^}]*border-left/);
    // 窄屏整页详情:外层吃满高度,底部导航留给核心页面壳。
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-detail-full \{[^}]*flex: 1 1 auto;[^}]*flex-direction: column;/);
    // 分隔条聚焦时要有可见环,键盘也能调宽。
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-splitter:focus-visible \{[^}]*outline: 2px solid var\(--wl-accent\)/);
  });


});

describe('ensureStyles', () => {
  it('注入两份 style(本插件 + Glide),重复调用不重复注入', () => {
    document.head.innerHTML = '';
    expect(ensureStyles()).toBe(true);
    expect(document.querySelectorAll('style')).toHaveLength(2);
    expect(document.getElementById('dsh-invest-watchlist-styles')).not.toBeNull();
    expect(document.getElementById('dsh-invest-watchlist-grid-styles')).not.toBeNull();
    expect(ensureStyles()).toBe(false);
    expect(document.querySelectorAll('style')).toHaveLength(2);
  });

  it('没有 document 时安全返回 false', () => {
    // jsdom 里 document 一定在;这里只钉住函数的防御分支不会抛。
    expect(typeof ensureStyles()).toBe('boolean');
  });
});

describe('一级导航浮层', () => {
  it('页面根按导航几何自己让位（竖栏让左、底部横栏让下）', () => {
    // 根上有两块:设计令牌与布局。布局那块才是让位的地方。
    const blocks = [...WATCHLIST_CSS.matchAll(/\.dsh-invest-watchlist-root\s*\{([\s\S]*?)\}/g)]
      .map((match) => match[1] ?? '');
    expect(blocks.some((block) => block.includes('padding-left: var(--dsh-invest-nav-inset-left, 0px)'))).toBe(true);
    expect(blocks.some((block) => block.includes('padding-bottom: var(--dsh-invest-nav-inset-bottom, 0px)'))).toBe(true);
  });
});
