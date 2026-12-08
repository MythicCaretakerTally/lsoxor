// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 样式表的注入路径(三种宿主环境)。
 * @module tests/client/styles
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { STYLE_TEXT, ensureStyles } from '../../src/client/styles.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('STYLE_TEXT', () => {
  test('每个顶层选择器都落在 dsh-invest- 类命名空间里(不污染宿主界面)', () => {
    /*
     * 判据是**扁平命名空间**而不是字面上的嵌套:效果等价(不会有裸元素选择器,
     * 也不会与宿主或别的插件撞名),而且能用一条正则可判。
     * 嵌套(缩进)的规则由外层的命名空间约束,不需要各自再判一次。
     */
    const topLevel = STYLE_TEXT
      .split('\n')
      .filter((line) => line.includes('{') && !/^\s/.test(line))
      .map((line) => line.slice(0, line.indexOf('{')).trim())
      .filter((selector) => selector !== '' && !selector.startsWith('@') && !selector.startsWith('/*'));
    expect(topLevel.length).toBeGreaterThan(0);
    for (const selector of topLevel) {
      // 逗号分隔的选择器组里每一项都要合规。
      for (const one of selector.split(',')) {
        expect(one.trim(), one).toMatch(/^\.dsh-invest-[a-z0-9-]+/);
      }
    }
    // 反向夹具:证明这条判据真的会拒绝违规写法,而不是恒真。
    expect('body').not.toMatch(/^\.dsh-invest-[a-z0-9-]+/);
    expect('.lc-rogue').not.toMatch(/^\.dsh-invest-[a-z0-9-]+/);
  });

  test('布局响应走容器查询,视口宽度 media query 一律不用', () => {
    // 面板宽度跟随侧栏折叠/拖拽,而视口宽度在这个过程中不动 —— media query 会漏掉它。
    expect(STYLE_TEXT).toContain('@container dsh-invest');
    /*
     * 唯一的例外是**输入能力**查询(触屏 16px 输入框):它问的是有没有精确指针,
     * 与面板多宽无关 —— 手机横屏时对话框仍有 720px 宽,容器查询覆盖不到。
     * 宽度查询没有例外。
     */
    expect(STYLE_TEXT).not.toMatch(/@media[^{]*\((?:min-|max-)?width\s*[<>=:)]/);
    expect(STYLE_TEXT).toContain('@media (pointer: coarse)');
  });

  test('Executor Session 头部的开始按钮有自己的成功色背景(不会被 controls button 的白色背景吞掉)', () => {
    /*
     * `.dsh-invest-session-controls button` 的背景规则（0,1,1）比裸
     * `.dsh-invest-session-start`（0,1,0）更具体；只在裸类上写背景，开始按钮会得到
     * 白底 + 白字，看起来是一个空盒子。背景必须写在 0,2,0 的 controls 选择器里。
     */
    expect(STYLE_TEXT).toMatch(
      /\.dsh-invest-session-controls \.dsh-invest-session-stop,\s*\n\.dsh-invest-session-controls \.dsh-invest-session-start \{[^}]*background: var\(--dsw-alias-state-success-primary/,
    );
  });

  test('标的搜索:窄档由宿主量测的 data-mode 决定(遮罩挂在 body,量的是面板而不是视口)', () => {
    expect(STYLE_TEXT).toContain(
      '.dsh-invest-symbol-search-layer[data-mode="compact"] .dsh-invest-symbol-search-card',
    );
    // 列表页的宽度不是视口宽度:这里不能有视口宽度的 media query,也不该假装是容器。
    expect(STYLE_TEXT).not.toContain('@container dsh-invest-symbol-search');
  });

  test('标的搜索输入框在触屏上不低于 16px', () => {
    expect(STYLE_TEXT).toMatch(
      /@media \(pointer: coarse\) \{[\s\S]*?\.dsh-invest-symbol-search-input \{[\s\S]*?font-size: 16px/,
    );
  });

  test('标的搜索:粗指针覆盖排在基础规则之后(同优先级,靠顺序赢)', () => {
    // 基础规则在前(第一条就是),粗指针覆盖在样式表末尾。
    const base = STYLE_TEXT.indexOf('.dsh-invest-symbol-search-input {');
    const coarse = STYLE_TEXT.lastIndexOf('@media (pointer: coarse)');
    expect(base).toBeGreaterThan(-1);
    expect(coarse).toBeGreaterThan(base);
    const tail = STYLE_TEXT.slice(coarse);
    expect(tail).toMatch(/\.dsh-invest-symbol-search-input \{[^}]*font-size: 16px/);
    expect(tail).toMatch(/\.dsh-invest-symbol-search-close \{[^}]*width: 40px/);
    expect(tail).toMatch(/\.dsh-invest-symbol-search-tab \{[^}]*min-height: 40px/);
  });

  test('标的搜索:列表不把滚动传给页面,窄档留安全区,读屏文本有专用类', () => {
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-symbol-search-list \{[^}]*overscroll-behavior: contain/);
    expect(STYLE_TEXT).toMatch(
      /\.dsh-invest-symbol-search-layer\[data-mode="compact"\] \.dsh-invest-symbol-search-list \{[^}]*env\(safe-area-inset-bottom/,
    );
    expect(STYLE_TEXT).toContain('.dsh-invest-symbol-search-sr {');
  });

  test('标的搜索:铺满档用百分比,不用视口单位', () => {
    const at = STYLE_TEXT.indexOf('.dsh-invest-symbol-search-layer[data-mode="compact"]');
    expect(at).toBeGreaterThan(-1);
    const narrow = STYLE_TEXT.slice(at, STYLE_TEXT.indexOf('\n}', at));
    expect(narrow).toMatch(/width: 100%/);
    expect(narrow).not.toMatch(/100dvw/);
  });

  test('触屏输入框有 16px 下限(iOS 聚焦时不会放大整页)', () => {
    // 小于 16px 的输入框一聚焦,iOS Safari 就会把整页放大,而且没法用 JS 还原。
    expect(STYLE_TEXT).toMatch(
      /@media \(pointer: coarse\) \{[\s\S]*?\.dsh-invest-dialog-input \{[\s\S]*?font-size: 16px/,
    );
  });

  test('图表页手机档:40px 触控目标、布局弹层贴边', () => {
    // 手机档的布局弹层不贴 topbar(那里没有触发点),左右贴边。
    expect(STYLE_TEXT).toMatch(
      /@container dsh-invest-chart \(max-width: 420px\) \{[\s\S]*?\.dsh-invest-layout-popover \{[\s\S]*?left: 8px;/,
    );
    // 触控尺寸归能力查询,不归宽度断点;最后一块 coarse 必须覆盖图表自己的控件。
    /*
     * 后面的模块还会追加自己的 coarse 块，对话框那块也提到过 chart-tab-close；
     * 这里取图表控件自己那一块（由带 40px 尺寸的 close 规则定位）。
     */
    const touch = STYLE_TEXT.split('@media (pointer: coarse)').slice(1)
      .find((block) => /\.dsh-invest-chart-tab-close \{\s*width: 40px;\s*height: 40px;/.test(block)) ?? '';
    expect(touch).not.toBe('');
    expect(touch).toMatch(/\.dsh-invest-chart-tab-close \{\s*width: 40px;\s*height: 40px;/);
    expect(touch).toMatch(/\.dsh-invest-chart-tabs-new,[\s\S]*?min-width: 40px;/);
    expect(touch).toMatch(/\.dsh-invest-layout-custom-cell \{\s*width: 40px;\s*height: 40px;/);
    expect(touch).toMatch(/\.dsh-invest-layout-custom \{\s*grid-template-columns: repeat\(4, 40px\);/);
  });

  test('导航按钮无卡片背景，选中只换字色；底部横栏是贴边平面栏，不是卡片', () => {
    // 亮色主题的 bg-layer-* 是纯白；竖栏用模块底色托出（半透明玻璃），但按钮本身不画背景。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-nav \{[\s\S]*?background: color-mix\(in srgb, var\(--dsw-alias-bg-module-platform/);
    // 必须有模糊回退：没有 backdrop-filter 的内核上单靠 88% 上色仍要压住下面的内容。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-nav \{[\s\S]*?-webkit-backdrop-filter: blur\(/);
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-nav \{[\s\S]*?backdrop-filter: blur\(/);
    const itemBlock = STYLE_TEXT.match(/\.dsh-invest-nav-item \{([\s\S]*?)\}/)?.[1] ?? '';
    expect(itemBlock).toContain('background: transparent');
    expect(itemBlock).toContain('border: 0');
    const activeBlock = STYLE_TEXT.match(/\.dsh-invest-nav-item\[aria-current="page"\] \{([\s\S]*?)\}/)?.[1] ?? '';
    expect(activeBlock).toContain('color: var(--dsw-alias-state-business-primary');
    expect(activeBlock).not.toContain('background');
    // 不能用 CSS 去覆盖第三方图标的 fill；选中态的实心由 icon(size, 'fill') 自己给。
    expect(STYLE_TEXT).not.toContain('.dsh-invest-nav-item[aria-current="page"] .dsh-invest-nav-icon svg');
    /*
     * 窄档的底部横栏贴边、平面：没有圆角/描边/落影/毛玻璃，只有一条分隔线与页面底色。
     * 浮起的胶囊卡片会在窄屏上成为视觉焦点（内容只有一条缝，它却占一大块）。
     */
    const bottomBlock = STYLE_TEXT.match(/\.dsh-invest-app\[data-layout="bottom"\] \.dsh-invest-nav \{([\s\S]*?)\}/)?.[1] ?? '';
    expect(bottomBlock).toContain('right: 0');
    expect(bottomBlock).toContain('left: 0');
    expect(bottomBlock).toContain('bottom: 0');
    expect(bottomBlock).toContain('transform: none');
    expect(bottomBlock).toContain('border-radius: 0');
    expect(bottomBlock).toContain('box-shadow: none');
    expect(bottomBlock).toContain('backdrop-filter: none');
    expect(bottomBlock).toContain('border-top: 1px solid');
    expect(bottomBlock).toContain('background: var(--dsw-alias-bg-base');
    /*
     * 横栏是贴边的滚动容器：向外的焦点环会被栏边裁掉，所以底部档把环画在内侧。
     * 这是可用性（看得见焦点），不是装饰。
     */
    expect(STYLE_TEXT).toMatch(
      /\.dsh-invest-app\[data-layout="bottom"\] \.dsh-invest-nav-item:focus-visible \{\s*outline-offset: -2px;/,
    );
  });

  test('一级导航:宽档左侧竖排、窄档底部横排,触控目标够大', () => {
    // 宽档:导航在左、竖排、整组垂直居中。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-nav \{[\s\S]*?flex-direction: column;/);
    const navBlock = STYLE_TEXT.match(/\.dsh-invest-nav \{([\s\S]*?)\}/)?.[1] ?? '';
    // 浮层胶囊：离左缘 8px、垂直居中、整条高度跟着条目走。
    expect(navBlock).toContain('top: 50%');
    expect(navBlock).toContain('left: 8px');
    expect(navBlock).toContain('transform: translateY(-50%)');
    expect(navBlock).toContain('border-radius: 16px');
    // 竖栏 60px 已经是最窄一档：英文最长标签 Watchlist 仍要放得下。
    expect(navBlock).toContain('width: 60px');
    // 条目多到撑满视口时在胶囊内部滚动，首项不能被推到滚动区外。
    expect(navBlock).toContain('max-height: calc(100% - 16px)');
    expect(navBlock).toContain('overflow-y: auto');
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-nav-item \{[\s\S]*?flex-direction: column;/);
    /*
     * 窄档由 `data-layout` 驱动（InvestApp 量自己的宽度），不是容器查询:
     * container-type 会成为 fixed 弹层的包含块。判据仍是面板宽度,视口不变。
     */
    expect(STYLE_TEXT).toMatch(
      /\.dsh-invest-app\[data-layout="bottom"\] \.dsh-invest-nav \{[\s\S]*?flex-direction: row;/,
    );
    // 窄档横排从左边排起，不继承竖栏的垂直居中。
    expect(STYLE_TEXT).toMatch(
      /\.dsh-invest-app\[data-layout="bottom"\] \.dsh-invest-nav \{[\s\S]*?justify-content: flex-start;/,
    );
    // 底部横排时每个按钮均分宽度（水平居中靠 align-items:center + flex:1）。
    expect(STYLE_TEXT).toMatch(
      /\.dsh-invest-app\[data-layout="bottom"\] \.dsh-invest-nav-item \{[\s\S]*?flex: 1 1 0;/,
    );
    // 触屏:56px,不靠悬停揭示。
    expect(STYLE_TEXT).toMatch(/@media \(pointer: coarse\) \{[\s\S]*?\.dsh-invest-nav-item \{\s*min-height: 56px;/);
    // 文字标签永远可见(图标下文字) —— 窄档不藏它。
    expect(STYLE_TEXT).not.toMatch(/\.dsh-invest-nav-label \{[^}]*display:\s*none/);
  });

  test('一级导航是浮层：不占页面布局，页面按继承的 --dsh-invest-nav-inset-* 自己让位', () => {
    const navBlock = STYLE_TEXT.match(/\.dsh-invest-nav \{([\s\S]*?)\}/)?.[1] ?? '';
    // 浮层：绝对定位，页面内容铺满整个面板。
    expect(navBlock).toContain('position: absolute');
    expect(navBlock).toContain('z-index: 10');
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-page-stack \{[\s\S]*?z-index: 20/);

    // 没有导航条时页面读到 0，不需要第二套默认值。
    const appBlock = STYLE_TEXT.match(/\.dsh-invest-app \{([\s\S]*?)\}/)?.[1] ?? '';
    for (const side of ['top', 'right', 'bottom', 'left']) {
      expect(appBlock).toContain(`--dsh-invest-nav-inset-${side}: 0px`);
    }
    expect(appBlock).toContain('--dsh-invest-nav-width: 0px');
    expect(appBlock).toContain('--dsh-invest-nav-height: 0px');

    // 核心自己的两个一级页面消费同一组变量：竖栏让左、底部横栏让下。
    for (const selector of ['.dsh-invest-chart-tabs-page', '.dsh-invest-trade-root.dsh-invest-workspace-page']) {
      const block = STYLE_TEXT.match(new RegExp(`${selector} \\{([\\s\\S]*?)\\}`))?.[1] ?? '';
      expect(block, selector).toContain('padding-left:');
      expect(block, selector).toContain('var(--dsh-invest-nav-inset-left, 0px)');
      expect(block, selector).toContain('padding-bottom:');
      expect(block, selector).toContain('var(--dsh-invest-nav-inset-bottom, 0px)');
    }

    // 整页（页面栈）打开时导航条让位：不画第二份、也不会被 Tab 摸到。
    expect(STYLE_TEXT).toMatch(/\[data-nav-covered='true'\] \.dsh-invest-nav \{[\s\S]*?visibility: hidden/);

    /*
     * 图表窄档抽屉也是页面内容：层级必须低于导航，否则竖栏自动收起后、导航被
     * 指针揭示出来的那一刻，中等宽度下的抽屉会把整条竖栏切掉。
     */
    const drawerBlock = STYLE_TEXT.match(
      /\.dsh-invest-chart-canvas \.vela-panel:not\(\[data-maximized\]\) \{([\s\S]*?)\}/,
    )?.[1] ?? '';
    const navZ = Number(/z-index: (\d+)/.exec(navBlock)?.[1] ?? '');
    const drawerZ = Number(/z-index: (\d+)/.exec(drawerBlock)?.[1] ?? '');
    expect(navZ).toBeGreaterThan(0);
    expect(drawerZ).toBeLessThan(navZ);
  });

  test('宽档竖栏自动收起：滑出左缘、左缘留一条提示、焦点仍能把它拉回', () => {
    const navBlock = STYLE_TEXT.match(/\.dsh-invest-nav \{([\s\S]*?)\}/)?.[1] ?? '';
    expect(navBlock).toContain('--dsh-invest-nav-slide: 0px');
    expect(navBlock).toContain('translateX(var(--dsh-invest-nav-slide))');
    const autoHide = STYLE_TEXT.match(
      /\.dsh-invest-app\[data-nav-autohide='true'\] \.dsh-invest-nav \{([\s\S]*?)\}/,
    )?.[1] ?? '';
    expect(autoHide).toMatch(/transition:\s*transform 240ms cubic-bezier/);

    const hidden = STYLE_TEXT.match(
      /\.dsh-invest-app\[data-nav-autohide='true'\]\[data-nav-revealed='false'\] \.dsh-invest-nav \{([\s\S]*?)\}/,
    )?.[1] ?? '';
    expect(hidden).toContain('--dsh-invest-nav-slide: calc(-100% - 20px)');
    expect(hidden).toContain('opacity: 0');
    expect(hidden).toContain('pointer-events: none');
    // 收起不用 visibility：键盘 Tab 还要能进导航，focusin 再把它拉回来。
    expect(hidden).not.toContain('visibility');

    // 收起后左缘留一条 3px 的提示线，位置就是热区。
    const lip = STYLE_TEXT.match(
      /\[data-nav-autohide='true'\]\[data-nav-revealed='false'\]:not\(\[data-nav-covered='true'\]\)::after \{([\s\S]*?)\}/,
    )?.[1] ?? '';
    expect(lip).toContain('width: 3px');
    expect(lip).toContain('height: 56px');
    expect(lip).toContain('pointer-events: none');

    expect(STYLE_TEXT).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\[data-nav-autohide='true'\] \.dsh-invest-nav \{\s*transition: none/,
    );
  });

  test('自定义导航弹层:宽档从左往右、窄档从下往上，reduced-motion 关闭动画', () => {
    expect(STYLE_TEXT).toMatch(
      /\.dsh-invest-nav-editor-sheet \{[\s\S]*?animation: dsh-invest-sheet-left-in[^;]*both/,
    );
    // 滑入时把溢出裁在弹层自己的层里；否则 sheet 伸到 app 外会让祖先冒滚动条（整页横移）。
    expect(STYLE_TEXT).toMatch(
      /\.dsh-invest-nav-editor-layer \{[\s\S]*?overflow: hidden/,
    );
    // 弹层打开期间 app 不滚、也不产生滚动锚定。
    expect(STYLE_TEXT).toMatch(
      /\.dsh-invest-app\[data-editor-open="true"\] \{[\s\S]*?overflow: hidden/,
    );
    expect(STYLE_TEXT).toMatch(
      /\.dsh-invest-app\[data-layout="bottom"\] \.dsh-invest-nav-editor-sheet \{[\s\S]*?animation-name: dsh-invest-sheet-up-in/,
    );
    expect(STYLE_TEXT).toContain('@keyframes dsh-invest-sheet-up-in');
    expect(STYLE_TEXT).toContain('@keyframes dsh-invest-sheet-left-in');
    expect(STYLE_TEXT).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?animation: none/,
    );
    // 窄档是底部 sheet:贴底、圆角在上方；宽档是左侧 sheet:贴左、圆角在右侧。
    expect(STYLE_TEXT).toMatch(
      /\.dsh-invest-app\[data-layout="bottom"\] \.dsh-invest-nav-editor-sheet \{[\s\S]*?border-radius: 14px 14px 0 0/,
    );
    expect(STYLE_TEXT).toMatch(
      /\.dsh-invest-nav-editor-sheet \{[\s\S]*?border-radius: 0 14px 14px 0/,
    );
  });

  test('窄对话框切成两级页面:列表与内容同一时间只画一个', () => {
    // 342px 的卡片里留 148px 侧栏,正文会被折成竖条;窄容器里改成列表 → 内容。
    expect(STYLE_TEXT).toContain('@container dsh-invest-dialog (max-width: 560px)');
    expect(STYLE_TEXT).toMatch(
      /\.dsh-invest-dialog-layout\[data-view="index"\] \.dsh-invest-dialog-main,\s*\n\s*\.dsh-invest-dialog-layout\[data-view="panel"\] \.dsh-invest-dialog-sidebar \{\s*display: none/,
    );
    // 反向夹具:桌面版必须两页同屏 —— 这两条不能出现在容器查询之外。
    expect(STYLE_TEXT).not.toMatch(
      /^\.dsh-invest-dialog-layout\[data-view=/m,
    );
  });

  test('标的详情页:header 在滚动容器外,tab 条吸在它下沿', () => {
    // 把 header 也放进滚动容器,它会和 tab 条一起被顶走,就没有「吸在 header 下边」了。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-instrument-header \{[^}]*flex: none;/);
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-instrument-scroll \{[^}]*overflow: auto;/);
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-instrument-tabs \{[^}]*position: sticky;[^}]*top: 0;/);
    // 背板必须不透明:否则正文会从 tab 缝里透出来。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-instrument-tabs \{[^}]*background: var\(--dsw-alias-bg-base/);
    // 页面自己是命名的查询容器,窄栏档用同一个名字。
    expect(STYLE_TEXT).toContain('container: dsh-invest-instrument / inline-size');
    expect(STYLE_TEXT).toContain('@container dsh-invest-instrument (max-width: 460px)');
    // 触控目标 40px,不靠悬停揭示搜索/返回/切标的。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-instrument-icon-button,\s*\.dsh-invest-instrument-arrow \{[^}]*width: 40px;[^}]*height: 40px;/);
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-instrument-tab \{[^}]*min-height: 40px;/);
  });

  test('根元素是查询容器', () => {
    expect(STYLE_TEXT).toContain('container: dsh-invest / inline-size');
  });

  test('下载详情弹窗是具名查询容器，@container 用同一个名字', () => {
    // 只写 container-type 的匿名容器永远匹配不到 @container <name>:详情会一直是单列,
    // 而且没有任何报错。名字必须在两处对得上。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-downloads-dialog\s*\{[^}]*container:\s*dsh-invest-downloads-dialog\s*\/\s*inline-size/);
    expect(STYLE_TEXT).toMatch(/@container\s+dsh-invest-downloads-dialog\s*\(/);
  });

  test('空状态卡片的说明在窄屏也会换行显示,不被藏掉', () => {
    // 加载/不可用/解析不了的说明都在这张卡片里;藏掉它等于把失败说成正常。
    expect(STYLE_TEXT).not.toMatch(/\.dsh-invest-chart-empty-body\s*\{[^}]*display:\s*none/);
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-chart-empty-body\s*\{[^}]*overflow-wrap:\s*anywhere/);
    // 卡片宽度跟着容器收,不会在窄侧栏里溢出。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-chart-empty-card\s*\{[^}]*width:\s*min\(320px/);
  });

  test('画布不裁 Vela 的浮层(菜单/提示挂在工作区根上,裁了就出不来)', () => {
    // Vela 的 .vela-ui-layer 挂在工作区根节点上,而工作区根就在画布里:画布一旦
    // overflow:hidden,顶部按钮的 tooltip 会被从下方切掉、靠边的下拉会被夹在画布内。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-chart-canvas\s*\{[^}]*position:\s*relative/);
    expect(STYLE_TEXT).not.toMatch(/\.dsh-invest-chart-canvas\s*\{[^}]*overflow:\s*hidden/);
  });

  test('浮层(tooltip/菜单)的层级由 CSS 接回 `--z-index`(Vela 会在重投影时清掉内联值)', () => {
    // 上游只把 z-index 复制到浮层容器上一次;机器再通知一次(打开 tooltip、菜单里
    // 高亮变化)就会把内联 z-index 清掉、只留 --z-index,于是提示被图表盖住、
    // 菜单在鼠标移进选项时掉到图表下面。CSS 必须从同一个变量把层级接回来。
    expect(STYLE_TEXT).toMatch(
      /\.dsh-invest-chart-canvas \.vela-ui-layer:has\(> \.vela-tooltip\)\s*\{[^}]*z-index:\s*var\(--z-index, var\(--vela-z-tooltip, 60\)\)/,
    );
    expect(STYLE_TEXT).toMatch(
      /\.dsh-invest-chart-canvas \.vela-ui-layer:has\(> \.vela-menu\)\s*\{[^}]*z-index:\s*var\(--z-index, var\(--vela-z-menu, 50\)\)/,
    );
  });

  test('模板里没有游离反引号(会让模板提前结束)', () => {
    expect(STYLE_TEXT).not.toContain('`');
  });
});

describe('交易页容器与列优先级', () => {
  /**
   * 取一个容器查询块的正文。
   * 用 `\n}` 找块尾:内层规则的 `}` 都是缩进的,只有顶层块尾顶格。
   * @param header - 块头原文,例如 `@container dsh-invest-trade (max-width: 720px)`。
   * @returns 块正文(不含块尾)。
   */
  function containerBlock(header: string): string {
    const start = STYLE_TEXT.indexOf(header);
    expect(start, header).toBeGreaterThanOrEqual(0);
    const end = STYLE_TEXT.indexOf('\n}', start);
    return STYLE_TEXT.slice(start, end === -1 ? STYLE_TEXT.length : end);
  }

  test('交易页根是具名查询容器,页面根不是', () => {
    // 列优先级按**面板**宽度分档:视口不动,只有容器查询能跟上侧栏折叠/拖拽。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-trade-root\s*\{[^}]*container:\s*dsh-invest-trade \/ inline-size/);
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-trade-root\s*\{[^}]*min-width:\s*0/);
    // 给页面根开容器,会让"fixed 弹层的包含块"套到每一页上;只有交易页需要它。
    expect(STYLE_TEXT.match(/\.dsh-invest-page-root\s*\{([^}]*)\}/)?.[1] ?? '').not.toContain('container');
  });

  test('列按容器宽度依次降级,且每档都留下能操作的那几列', () => {
    const wide = containerBlock('@container dsh-invest-trade (max-width: 720px)');
    expect(wide).toContain("[data-col='last']");
    expect(wide).toContain("[data-col='sources']");
    expect(wide).toContain("[data-col='accounts']");
    expect(wide).toContain("[data-col='risk']");
    expect(wide).toContain('display: none');
    const narrow = containerBlock('@container dsh-invest-trade (max-width: 560px)');
    // 560 档只剩详情表的结果列要丢；列表的账户/风险已在 720 档让位给名字。
    expect(narrow).not.toContain(".dsh-invest-strategy-list .dsh-invest-strategy-table [data-col='accounts']");
    // 反向夹具:策略表的姓名列与动作列不在任何降级规则里(藏掉就没法打开/运行策略)。
    // 文件表的空动作列是例外:它没有内容,窄栏先走(见下面的文件表断言)。
    for (const block of [wide, narrow]) {
      expect(block).not.toContain("[data-col='name']");
      expect(block).not.toContain(".dsh-invest-strategy-table [data-col='actions']");
    }
  });

  test('详情页 Runs 表按自己的列优先级降级,五列导航始终保留', () => {
    const wide = containerBlock('@container dsh-invest-trade (max-width: 720px)');
    const narrow = containerBlock('@container dsh-invest-trade (max-width: 560px)');
    // 第一档先丢时间列(启动时间已由身份条回答,时长/会话是追查用的)。
    for (const col of ['started', 'duration', 'session']) {
      expect(wide, col).toContain(`.dsh-invest-strategy-detail .dsh-invest-strategy-table [data-col='${col}']`);
    }
    expect(wide).not.toContain(".dsh-invest-strategy-detail .dsh-invest-strategy-table [data-col='pnl']");
    // 第二档才丢结果列。
    for (const col of ['pnl', 'orders', 'trades']) {
      expect(narrow, col).toContain(`.dsh-invest-strategy-detail .dsh-invest-strategy-table [data-col='${col}']`);
    }
    // 反向夹具:Executor Session/状态/类型/账户/风险是导航列,任何一档都不藏。
    for (const col of ['name', 'status', 'type', 'accounts', 'risk']) {
      expect(wide + narrow, col).not.toContain(`.dsh-invest-strategy-detail .dsh-invest-strategy-table [data-col='${col}']`);
    }
    // 列表的 720 档只作用于列表自己,不再顺手藏掉详情表的账户/风险。
    expect(wide).toContain(".dsh-invest-strategy-list .dsh-invest-strategy-table [data-col='accounts']");
    expect(wide).toContain(".dsh-invest-strategy-list .dsh-invest-strategy-table [data-col='risk']");
    // 详情表不沿用列表的 640px 下限:否则 wrap 一开屏就横向滚动,把 PnL 推到裁切边缘。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-strategy-table\s*\{[^}]*min-width:\s*640px/);
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-strategy-detail \.dsh-invest-strategy-table\s*\{[^}]*min-width:\s*0/);
  });

  test('动作列贴右常驻(唯一会改变数据的按钮不该被横向滚动带走)', () => {
    expect(STYLE_TEXT).toMatch(/\[data-col='actions'\]\s*\{[^}]*position:\s*sticky;[^}]*right:\s*0/);
  });

  test('交易页是纵向 flex,列表头与表格拼成一张卡', () => {
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-workspace-page\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*padding:\s*12px 12px 20px/);
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-strategy-list\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
    // 两圈各自完整的边框上下贴着,会被读成双层框:列表里只留外圈那一张卡。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-strategy-list-head\s*\{[^}]*border-bottom:\s*0/);
    expect(STYLE_TEXT).toContain('.dsh-invest-strategy-list .dsh-invest-strategy-table-wrap');
  });

  test('持仓表七列 nowrap,所以卡片里留了一层可横向滚动的容器', () => {
    // 七列都 nowrap 时没有这层容器,表格要么撑破卡片、要么把 Notional 裁掉。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-session-table-wrap\s*\{[^}]*min-width:\s*0;[^}]*overflow-x:\s*auto/);
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-position-table td\s*\{[^}]*white-space:\s*nowrap/);
  });

  test('Executor Session 页在默认窄侧栏下单列,再窄时页签/日志行继续降级', () => {
    // 650px 左右的两栏会把持仓表与决策卡一起挤坏:1080 以下先并成一列。
    const stack = containerBlock('@container dsh-invest-trade (max-width: 1080px)');
    expect(stack).toContain('.dsh-invest-session-columns');
    expect(stack).toContain('grid-template-columns: minmax(0, 1fr)');
    // 单列时面板不再自己滚,否则滚轮会被内层吞掉、整页看起来滚不动。
    expect(stack).toContain('.dsh-invest-decision-feed');
    expect(stack).toContain('max-height: none');
    // 交易页是 tab 正文根:自己开纵向滚动,而宿主的 tab body 是 overflow:hidden。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-trade-root\.dsh-invest-workspace-page\s*\{[^}]*overflow-y:\s*auto/);
    const narrow = containerBlock('@container dsh-invest-trade (max-width: 460px)');
    // 日志行改成「时间 + 正文 / kind」两行,而不是把正文压成几个字。
    expect(narrow).toContain('.dsh-invest-trade-log-row');
    expect(narrow).toContain('.dsh-invest-trade-log-kind');
    // 持仓七列放不下时先丢 Avg/Mark,不留一条被裁掉的 Notional。
    expect(narrow).toContain(".dsh-invest-position-table [data-col='avg']");
    expect(narrow).toContain(".dsh-invest-position-table [data-col='mark']");
    // 面包屑在窄栏里换行,长策略名不会顶出 Header。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-workspace-breadcrumb\s*\{[^}]*flex-wrap:\s*wrap/);
  });
});

describe('交易页视觉与可访问性样式', () => {
  test('卡片统一 13px 圆角,列表头与表格仍是同一张卡', () => {
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-strategy-card\s*\{[^}]*border-radius:\s*13px/);
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-session-card\s*\{[^}]*border-radius:\s*13px/);
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-strategy-list-head\s*\{[^}]*border-radius:\s*13px 13px 0 0/);
    // 列表头不画底边:分隔线由表格自己的上边框提供,贴在一起才不会双线。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-strategy-list-head\s*\{[^}]*border-bottom:\s*0/);
  });

  test('card-head 高 42px 且带底部分隔线', () => {
    const head = /\.dsh-invest-card-head\s*\{([^}]*)\}/.exec(STYLE_TEXT)?.[1] ?? '';
    expect(head).toContain('min-height: 42px');
    expect(head).toContain('border-bottom: 1px solid');
  });

  test('Header 不再套一圈边框盒,只保留间距', () => {
    const header = /\.dsh-invest-workspace-header\s*\{([^}]*)\}/.exec(STYLE_TEXT)?.[1] ?? '';
    expect(header).toContain('padding');
    expect(header).not.toMatch(/(^|;)\s*border\s*:/);
    expect(header).not.toContain('border-radius');
    expect(header).not.toContain('background');
  });

  test('Header 按钮有 focus-visible 环', () => {
    for (const selector of ['.dsh-invest-workspace-root', '.dsh-invest-workspace-segment-button', '.dsh-invest-workspace-action']) {
      expect(STYLE_TEXT).toContain(`${selector}:focus-visible`);
    }
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-workspace-action:focus-visible\s*\{[^}]*outline:/);
    // 环的宽度/颜色走宿主 token,不写死 2px 与品牌色。
    expect(STYLE_TEXT).toContain('var(--dsw-focus-ring-width, 2px)');
    expect(STYLE_TEXT).toContain('var(--dsw-focus-ring-color,');
    expect(STYLE_TEXT).toContain('--dsw-alias-state-business-primary');
  });

  test('菜单卡片最宽 320px,不把侧栏撑破', () => {
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-workspace-menu-card\s*\{[^}]*max-width:\s*320px/);
  });

  test('长菜单有高度上限、内部滚动,搜索框贴在滚动区顶部', () => {
    // 策略/Executor Session 再多也不能把 popover 拉满整屏;溢出交给宿主的 viewport 滚动。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-workspace-menu-card\s*\{[^}]*max-height:\s*min\(420px, calc\(100vh - 24px\)\)/);
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-workspace-menu-search\s*\{[^}]*position:\s*sticky/);
  });

  test('决策流自己滚动,不让 21 行把侧栏撑成无限长', () => {
    const feed = /\.dsh-invest-decision-feed\s*\{([^}]*)\}/.exec(STYLE_TEXT)?.[1] ?? '';
    expect(feed).toMatch(/max-height:\s*\d+px/);
    expect(feed).toContain('overflow-y: auto');
  });

  test('flat 盈亏用中性色,不是涨/跌色', () => {
    const flat = /\.dsh-invest-strategy-pnl\[data-tone='flat'\]\s*\{([^}]*)\}/.exec(STYLE_TEXT)?.[1] ?? '';
    expect(flat).toContain('label-secondary');
    expect(flat).not.toContain('dsh-invest-up');
    expect(flat).not.toContain('dsh-invest-down');
    // 反向夹具:up/down 确实各自用涨/跌语义色(由「红涨绿跌」偏好决定具体色值),
    // 否则上面那条「不是」可能恒真。
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-strategy-pnl\[data-tone='up'\]\s*\{[^}]*var\(--dsh-invest-up/);
    expect(STYLE_TEXT).toMatch(/\.dsh-invest-strategy-pnl\[data-tone='down'\]\s*\{[^}]*var\(--dsh-invest-down/);
  });
});

describe('ensureStyles', () => {
  test('浏览器环境注入一个 style 标签', () => {
    ensureStyles();
    const tag = document.getElementById('dsh-invest-styles');
    expect(tag).not.toBeNull();
    expect(tag?.textContent).toBe(STYLE_TEXT);
  });

  test('重复调用是幂等的(按 id 去重)', () => {
    ensureStyles();
    ensureStyles();
    expect(document.querySelectorAll('#dsh-invest-styles')).toHaveLength(1);
  });

  test('非 DOM 环境静默跳过,不抛错(宿主侧误加载也不该炸)', () => {
    vi.stubGlobal('document', undefined);
    expect(() => ensureStyles()).not.toThrow();
  });

  test('注入失败不抛错(界面没有样式仍然是可读的文本)', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => { /* 静音 */ });
    vi.stubGlobal('document', {
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '' }),
      head: {
        appendChild() {
          throw new Error('head is frozen');
        },
      },
    });
    expect(() => ensureStyles()).not.toThrow();
  });
});

test('ticket 接管后旧动作区真的隐藏（display 不能盖掉 [hidden]）', () => {
  expect(STYLE_TEXT).toMatch(/\.dsh-invest-order-bottom\[hidden\] \{\s*display: none;/);
});
