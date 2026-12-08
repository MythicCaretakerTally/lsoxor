// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 样式作用域、主题令牌、粘滞/视差与幂等注入。
 */

import { describe, expect, it } from 'vitest';
import { ensureStyles, HOME_CSS } from '../../src/client/styles.ts';

describe('样式表', () => {
  it('每个顶层选择器都以 .dsh-invest-home- 开头', () => {
    const errors: string[] = [];
    for (const rawLine of HOME_CSS.split('\n')) {
      const line = rawLine.trim();
      if (line === '' || line.startsWith('/*') || line.startsWith('*') || line.startsWith('@')) continue;
      if (line.startsWith('--') || line.startsWith('}') || line.startsWith(')')) continue;
      if (!line.includes('{')) continue;
      const selectorText = line.slice(0, line.indexOf('{')).trim();
      if (selectorText === '') continue;
      for (const selector of selectorText.split(',')) {
        const one = selector.trim();
        if (one === '' || one.startsWith('@') || one.startsWith('from') || one.startsWith('to')) continue;
        if (!one.startsWith('.dsh-invest-home-')) errors.push(one);
      }
    }
    expect(errors).toEqual([]);
  });

  it('不用视口宽度 media query;只允许 pointer / hover 能力查询', () => {
    expect(HOME_CSS).not.toMatch(/@media[^{]*\((?:min-|max-)?width\s*:/);
    expect(HOME_CSS).toContain('@container');
    expect(HOME_CSS).toContain('@media (pointer: coarse)');
    expect(HOME_CSS).toContain('@media (hover: hover)');
  });

  it('tablist 粘滞在顶部,头部用滚动变量淡出', () => {
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-stick\s*\{[^}]*position:\s*sticky/);
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-stick\s*\{[^}]*top:\s*0/);
    expect(HOME_CSS).toContain('var(--home-scroll, 0px)');
    expect(HOME_CSS).toContain('var(--home-fade, 0)');
    expect(HOME_CSS).toContain('* 0.35');
    expect(HOME_CSS).not.toContain('.dsh-invest-home-hero::before');
  });

  it('窄容器里 tab 也铺满整行;内容装不下时让 stick 横滑', () => {
    const block = HOME_CSS.match(/\.dsh-invest-home-tab\s*\{([\s\S]*?)\}/)?.[1] ?? '';
    expect(block).toContain('flex: 1 0 auto');
    expect(block).toContain('min-width: 52px');
    expect(block).toContain('box-sizing: border-box');
    // 有 max-width 时,tab 少的一侧会留白,last tab 够不到右边。
    expect(block).not.toContain('max-width');
    // 内容装不下时整行横滑;shrink 为 0,长标签保持自然宽度、不被压出省略号。
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-stick\s*\{[^}]*overflow-x:\s*auto/);
  });

  it('横向手势不抢纵向滚动:翻页器只留 pan-y', () => {
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-pager\s*\{[^}]*touch-action:\s*pan-y/);
    // 根节点只有一个纵向滚动容器;翻页器不许再出现 overflow-x: auto。
    expect(HOME_CSS).not.toMatch(/\.dsh-invest-home-pager\s*\{[^}]*overflow-x:\s*auto/);
  });

  it('短页也铺满:根节点是纵向 flex,翻页器吃掉剩余高度', () => {
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-root\s*\{[^}]*display:\s*flex/);
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-root\s*\{[^}]*flex-direction:\s*column/);
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-pager-viewport\s*\{[^}]*flex:\s*1 0 auto/);
    // 头与 tab 条不能被压扁。
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-hero\s*\{[^}]*flex:\s*none/);
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-stick\s*\{[^}]*flex:\s*none/);
  });

  it('减少动效时没有位移过渡;视口也声明 pan-y', () => {
    const at = HOME_CSS.indexOf('@media (prefers-reduced-motion: reduce)');
    const reduced = HOME_CSS.slice(at);
    expect(reduced).toContain('.dsh-invest-home-pager');
    expect(reduced).toContain('.dsh-invest-home-pager-viewport');
    expect(reduced).toContain('transition: none');
    // 同特异性下靠「在后面」赢:挪到过渡规则之前就等于没关。
    expect(at).toBeGreaterThan(HOME_CSS.lastIndexOf('transition: transform'));
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-pager-viewport\s*\{[^}]*touch-action:\s*pan-y/);
  });

  it('跨多页跳转直接落位', () => {
    expect(HOME_CSS).toContain(".dsh-invest-home-pager[data-instant='true']");
  });

  it('触屏上限:输入 16px、触控目标 40px', () => {
    const coarse = HOME_CSS.slice(HOME_CSS.indexOf('@media (pointer: coarse)'));
    expect(coarse).toContain('font-size: 16px');
    expect(coarse).toContain('min-height: 40px');
    expect(coarse).toContain('width: 40px');
  });

  it('账号弹窗自己判宽:390 视口下主操作铺满 294px 正文', () => {
    // 弹窗 portal 到 body,不在 .dsh-invest-home-root 的容器里:不自己声明容器,
    // 窄档规则永远命不中。
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-account-body\s*\{[^}]*container-type:\s*inline-size/);
    expect(HOME_CSS).toMatch(
      /@container \(max-width: 320px\) \{\s*\.dsh-invest-home-account-action\s*\{[^}]*align-self:\s*stretch[^}]*width:\s*100%/,
    );
  });

  it('主题令牌都带 fallback', () => {
    const bare = [...HOME_CSS.matchAll(/var\((--dsw-[a-z0-9-]+)\)/g)].map((match) => match[1]);
    expect(bare).toEqual([]);
    const withFallback = [...HOME_CSS.matchAll(/var\((--dsw-[a-z0-9-]+),\s*[^)]+\)/g)];
    expect(withFallback.length).toBeGreaterThan(5);
  });

  it('没有游离反引号(CSS 在模板字符串里)', () => {
    expect(HOME_CSS).not.toContain('`');
  });

  it('滑动时是一条可预览相邻页的 track,tab 选中态有下划线', () => {
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-pager-viewport\s*\{[^}]*overflow:\s*hidden/);
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-pager\s*\{[^}]*display:\s*flex/);
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-panel\s*\{[^}]*flex:\s*0 0 100%/);
    // 位移由 pager.tsx 写在元素上:自定义属性会继承,拖动时波及整棵四页子树。
    expect(HOME_CSS).not.toContain('--home-pager-drag');
    expect(HOME_CSS).not.toContain('--home-pager-index');
    expect(HOME_CSS).not.toContain('.dsh-invest-home-panel[hidden]');
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-tab\[aria-selected='true'\]::after/);
  });

  it('整条快讯都可点:链接的伪元素铺满卡片,焦点与悬停落在整条上', () => {
    expect(HOME_CSS).toMatch(
      /\.dsh-invest-home-feed-item\.is-link \.dsh-invest-home-feed-item-title a::after\s*\{[^}]*position:\s*absolute[^}]*inset:\s*0/,
    );
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-feed-item\.is-link:focus-within\s*\{[^}]*outline:/);
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-feed-item\.is-link:hover\s*\{[^}]*background:\s*var\(--home-hover\)/);
  });

  it('宽容器里信息流按列排,列数随容器变多', () => {
    // 一列 flex 在 2000px 的页面上是一条横跨整页的标题;900px 起改网格。
    const at = (minWidth: number): string => {
      const marker = `@container (min-width: ${minWidth}px)`;
      const start = HOME_CSS.indexOf(marker);
      expect(start, `缺少 ${marker}`).toBeGreaterThanOrEqual(0);
      const next = HOME_CSS.indexOf('@container', start + marker.length);
      return HOME_CSS.slice(start, next < 0 ? undefined : next);
    };
    for (const [minWidth, columns] of [[900, 2], [1500, 3], [2200, 4]] as const) {
      expect(at(minWidth)).toMatch(new RegExp(
        `\\.dsh-invest-home-feed-list\\s*\\{[^}]*grid-template-columns:\\s*repeat\\(${columns}, minmax\\(0, 1fr\\)\\)`,
      ));
    }
    // 窄容器保持既有的单列(display: flex 不被任何容器查询覆盖)。
    const narrow = HOME_CSS.slice(0, HOME_CSS.indexOf('@container (min-width: 900px)'));
    expect(narrow).toMatch(/\.dsh-invest-home-feed-list\s*\{[^}]*display:\s*flex/);
  });

  it('宽容器里网格末尾的动作与空态收窄居中,不横跨整页', () => {
    // 960 有两个块(网格与尾巴),取最后那个 —— 尾巴那一块在文件里靠后。
    const start = HOME_CSS.lastIndexOf('@container (min-width: 960px)');
    const next = HOME_CSS.indexOf('@container', start + 10);
    const block = HOME_CSS.slice(start, next < 0 ? undefined : next);
    expect(block).toMatch(
      /\.dsh-invest-home-discover-customize,\s*\.dsh-invest-home-discover-empty\s*\{[^}]*max-width:\s*560px/,
    );
  });
});

describe('ensureStyles', () => {
  it('只注入一份 style,重复调用不重复注入', () => {
    document.head.innerHTML = '';
    expect(ensureStyles()).toBe(true);
    expect(document.querySelectorAll('style')).toHaveLength(1);
    expect(document.getElementById('dsh-invest-home-styles')).not.toBeNull();
    expect(ensureStyles()).toBe(false);
    expect(document.querySelectorAll('style')).toHaveLength(1);
  });
});

describe('一级导航浮层', () => {
  it('页面根按导航几何自己让位（竖栏让左、底部横栏让下）', () => {
    const block = HOME_CSS.match(/\.dsh-invest-home-root\s*\{([\s\S]*?)\}/)?.[1] ?? '';
    expect(block).toContain('padding-left: var(--dsh-invest-nav-inset-left, 0px)');
    expect(block).toContain('padding-bottom: var(--dsh-invest-nav-inset-bottom, 0px)');
  });
});
