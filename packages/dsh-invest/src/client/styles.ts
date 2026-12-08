/**
 * 右侧栏界面的样式表 —— 以字符串常量形式随浏览器产物一起发布。
 *
 * 为什么是「字符串 + 运行期注入 <style>」而不是 `.css` 文件:浏览器半的产物是
 * 一个由 `__ModuleLoader__` 物化的 CJS factory,没有打包器提供的 CSS 入口。
 * 宿主自己的客户端插件也是这么做的(自建 <style> 标签)。
 *
 * ## 三条硬规矩
 *
 *  1. **每个顶层选择器都必须以一个 `.dsh-invest-*` 类开头**(扁平命名空间)。
 *     这是宿主界面里的一个面板:裸元素选择器(`body`、`p`)或与宿主撞名的类
 *     都会污染整个 DSH。构建期的类名覆盖检查与 `tests/client/styles.spec.ts`
 *     都盯着这条。
 *  2. 主题令牌必须是宿主**真的声明过**的名字(已逐个核对,见 DSH 的主题包与
 *     native-ui 资产),并且都带 fallback —— 令牌缺失时 `var()` 用 fallback 求值,
 *     整条声明不会按 invalid-at-computed-value-time 丢掉。
 *  3. **响应式一律走容器查询,不用视口 media query**(见下)。
 *
 * ## 为什么是容器查询
 *
 * 这个面板是右侧栏的一列,不是视口 —— 它的宽度跟着侧栏折叠与拖拽变化,而视口
 * 宽度在这个过程中**一动不动**。用 media query 的后果是:用户把侧栏拖到很窄时
 * 布局纹丝不动,英文文案被挤成一条竖线。容器查询问的才是真问题(「我现在有多宽」)。
 *
 * 尺寸containment 的副作用要知道:开了 `container-type` 的元素会成为其
 * `position: fixed` 后代的包含块。所以全屏覆盖层一律由宿主 `Modal`(自己 portal
 * 到 body)或抽屉自己的 portal 承载,不能留在容器里。
 * @module dsh-invest/client/styles
 */

/**
 * 样式表内容。
 *
 * ⚠️ 模板里**不能出现游离反引号**(注释里也不行):模板字符串会提前结束,
 * esbuild 随后把 CSS 当 TS 解析并报出指不到病根的语法错。
 */
const CSS = `
.dsh-invest-root {
  /* 查询容器:容器查询只能作用于**后代**,所以下面的规则都不写 .dsh-invest-root 自己。 */
  container: dsh-invest / inline-size;
  display: flex;
  flex-direction: column;
  gap: 14px;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  box-sizing: border-box;
  padding: 16px 14px 28px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-header {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.dsh-invest-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.dsh-invest-chip {
  flex: none;
  padding: 1px 7px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 999px;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-intro {
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-banner {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  padding: 9px 11px;
  border: 1px solid var(--dsw-alias-state-warn-secondary, var(--dsw-alias-border-l2, currentColor));
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
}

.dsh-invest-banner-dot {
  flex: none;
  width: 6px;
  height: 6px;
  margin-top: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-state-warn-primary, currentColor);
}

.dsh-invest-stages {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-stage {
  padding: 11px 12px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-stage-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.dsh-invest-stage-index {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 1px solid var(--dsw-alias-brand-primary, currentColor);
  color: var(--dsw-alias-brand-text, var(--dsw-alias-brand-primary, inherit));
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-stage-title {
  font-weight: 600;
}

.dsh-invest-stage-slug {
  margin-left: auto;
  font-size: 11px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-stage-question {
  margin: 7px 0 0;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-row {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  align-items: baseline;
  margin-top: 8px;
}

.dsh-invest-row-label {
  flex: none;
  font-size: 11px;
  color: var(--dsw-alias-label-caption, inherit);
}

.dsh-invest-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
}

.dsh-invest-tag {
  padding: 1px 7px;
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-layer-2, transparent));
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 11.5px;
}

.dsh-invest-pitfalls {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11.5px;
}

.dsh-invest-pitfalls li::before {
  content: '×';
  margin-right: 5px;
  color: var(--dsw-alias-state-warn-primary, currentColor);
}

.dsh-invest-footer {
  margin-top: 2px;
  padding-top: 10px;
  border-top: 1px solid var(--dsw-alias-border-l1, currentColor);
  color: var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary, inherit));
  font-size: 11.5px;
}

/* ---------- 页面级外壳:只读提示与占位 ---------- */

.dsh-invest-keepalive {
  /* 包一层只为了 hidden/inert:display:contents 让它不参与布局。 */
  display: contents;
}

.dsh-invest-keepalive[hidden] {
  display: none;
}

.dsh-invest-page-root {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100%;
  min-height: 0;
  /* 页面栈的绝对定位层以它为包含块（不用 fixed：容器查询会改包含块）。 */
  position: relative;
}

.dsh-invest-page-shell {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.dsh-invest-page-stack {
  container-type: inline-size;
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  min-height: 0;
  /* 跟手时 sheet 会整体右移：裁掉越界的部分，别让面板产生横向滚动。 */
  overflow: hidden;
  overflow: clip;
  /* 页面自己的横滑（返回手势/翻页器）不串到浏览器历史与底页滚动。 */
  overscroll-behavior-x: none;
}

/*
 * 跟手位移作用在这一层，而不是 section 上：section 的 transform 归 Motion 的
 * enter/exit；两层叠在一起，退场时页面才能带着手势位移继续滑出去。
 */
.dsh-invest-page-stack-sheet {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  background: var(--dsw-alias-bg-base, #fff);
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-page-stack[data-dragging='true'] .dsh-invest-page-stack-sheet {
  /* 左缘阴影把「下面还有一页」交代清楚：底页本身不动，只能靠层次提示。 */
  box-shadow: -10px 0 24px rgba(15, 23, 42, 0.18);
  user-select: none;
  will-change: transform;
}

.dsh-invest-page-header {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  background: var(--dsw-alias-bg-base, #fff);
  color: var(--dsw-alias-label-primary, inherit);
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.2));
}

.dsh-invest-page-back {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.dsh-invest-page-back:hover {
  background: rgba(127, 127, 127, 0.12);
}

.dsh-invest-page-title {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-page-actions {
  display: flex;
  gap: 6px;
}

@media (pointer: coarse) {
  .dsh-invest-page-back {
    width: 40px;
    height: 40px;
  }

  .dsh-invest-page-title {
    font-size: 16px;
  }
}

.dsh-invest-instrument-page {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.dsh-invest-instrument-page > * {
  flex: 1;
  min-height: 0;
}

/*
 * 应用内浏览器页:header 下面一条地址线 + 撑满剩余高度的 iframe。
 * 不滚动整页(body 的 overflow:auto 留给别的页面),所以这里自己吃掉高度。
 */
.dsh-invest-browser-page {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  background: var(--dsw-alias-bg-layer-1, #fff);
}

.dsh-invest-browser-page-address {
  flex: none;
  padding: 3px 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.2));
  color: var(--dsw-alias-label-tertiary, #8a8a8a);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-browser-page-frame {
  flex: 1;
  min-height: 0;
  width: 100%;
  border: 0;
  background: #fff;
}

/* header 右侧的两个动作（刷新 / 在浏览器打开） */
.dsh-invest-browser-page-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
}

/*
 * 替代面板：地址被策略拒绝，或站点声明不允许内嵌。占满 iframe 的位置，
 * 不画一帧空白。
 */
.dsh-invest-browser-page-notice {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 0;
  padding: 24px;
  color: var(--dsw-alias-label-secondary, #606060);
  text-align: center;
  background: var(--dsw-alias-bg-layer-1, #fff);
}

.dsh-invest-browser-page-notice-title {
  margin: 0;
  color: var(--dsw-alias-label-primary, #1f1f1f);
  font-size: 13px;
  font-weight: 500;
  line-height: 18px;
  overflow-wrap: anywhere;
}

.dsh-invest-browser-page-notice-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
}

.dsh-invest-page-stack-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: auto;
  /* 滚到两端时不把滚动传给底页/宿主。 */
  overscroll-behavior: contain;
}

/*
 * 页面 + 一级导航组。
 *
 * 导航条是**浮层**（position: absolute）：它压在 tab 页面内容之上，不再用一条
 * 硬边距把页面挤窄。页面照旧铺满整个面板，要不要给导航条让位由页面自己声明 ——
 * 读 InvestApp 写下的 --dsh-invest-nav-inset-*。宽档是左侧竖栏，窄档（InvestApp
 * 量宽度后写 data-layout）翻成底部横栏；同一份 DOM 两档共用，切宽度不 remount
 * 页面。
 */
.dsh-invest-app {
  /* 没有导航条 / 还没量到时页面不额外让位；InvestApp 会把这组值写在内联样式里。 */
  --dsh-invest-nav-width: 0px;
  --dsh-invest-nav-height: 0px;
  --dsh-invest-nav-inset-top: 0px;
  --dsh-invest-nav-inset-right: 0px;
  --dsh-invest-nav-inset-bottom: 0px;
  --dsh-invest-nav-inset-left: 0px;
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: row;
  min-width: 0;
  min-height: 0;
}

.dsh-invest-nav {
  --dsh-invest-nav-slide: 0px;
  position: absolute;
  /* 页面栈的整页层是 z-index 20：整页打开时导航条自然被盖住，并让出焦点。 */
  z-index: 10;
  top: 50%;
  left: 8px;
  transform: translateY(-50%) translateX(var(--dsh-invest-nav-slide));
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  gap: 4px;
  width: 60px;
  /* 条目多到撑满视口时在胶囊内部滚动，别把首项顶出可视区。 */
  max-height: calc(100% - 16px);
  /* 横向只留 3px：左右各 1px 描边已经吃掉两像素，60px 宽要保住 Watchlist 不被截。 */
  padding: 6px 3px;
  /*
   * 玻璃胶囊：页面内容从它下面/旁边经过时是一体的，而不是一条把页面切开的硬边。
   * 用模块底色（亮色下是浅灰、暗色是 neutral-800）染色，避免浅色主题里与图表糊在一起。
   */
  background: color-mix(in srgb, var(--dsw-alias-bg-module-platform, rgba(127, 127, 127, 0.06)) 84%, transparent);
  -webkit-backdrop-filter: blur(18px) saturate(140%);
  backdrop-filter: blur(18px) saturate(140%);
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.18));
  border-radius: 16px;
  /* 只有一层很浅的落影：它是浮层，但不该在页面上切出一道硬边。 */
  box-shadow: 0 10px 30px -14px rgba(15, 23, 42, 0.28), 0 2px 8px -4px rgba(15, 23, 42, 0.12);
  overflow-y: auto;
}

/*
 * 整页（页面栈）打开时导航条让位。
 *
 * z-index 已经让整页盖住它；这里再显式隐藏，免得整页入场的第一帧（opacity 0）
 * 从缝里露出导航按钮，也免得键盘 Tab 摸到看不见的项（inert 是 JS 那一半）。
 */
.dsh-invest-app[data-nav-covered='true'] .dsh-invest-nav {
  visibility: hidden;
}

/*
 * 宽档自动收起：鼠标离开后整条滑出左边，指针回到左缘再滑回来。
 *
 * 收起态不用 visibility（会让键盘 Tab 摸不到），改用位移 + 透明 + pointer-events，
 * 焦点进入导航时由 data-nav-revealed 把它拉回来。
 */
.dsh-invest-app[data-nav-autohide='true'] .dsh-invest-nav {
  will-change: transform;
  /*
   * 只有自动收起这一档需要滑动。底部横栏常驻，套上 transition 反而会在换档时
   * 从「隐藏的竖栏」补一段横移。easeOutExpo 开头快、尾巴收得稳；关闭同一条曲线。
   */
  transition:
    transform 240ms cubic-bezier(0.16, 1, 0.3, 1),
    opacity 180ms ease;
}

.dsh-invest-app[data-nav-autohide='true'][data-nav-revealed='false'] .dsh-invest-nav {
  --dsh-invest-nav-slide: calc(-100% - 20px);
  opacity: 0;
  pointer-events: none;
}

/*
 * 收起后的入口提示：左缘一条很短的竖线，位置正是热区。3px 宽，不抢画布/表格的视线。
 */
.dsh-invest-app[data-nav-autohide='true'][data-nav-revealed='false']:not([data-nav-covered='true'])::after {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  width: 3px;
  height: 56px;
  transform: translateY(-50%);
  border-radius: 0 3px 3px 0;
  background: linear-gradient(
    to right,
    transparent,
    var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.4))
  );
  opacity: 0.8;
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-app[data-nav-autohide='true'] .dsh-invest-nav {
    transition: none;
  }
}

.dsh-invest-nav-item {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 52px;
  /* 竖栏只有 60px 宽：横向内边距要省，否则英文最长标签 Watchlist 会被截。 */
  padding: 6px 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.1;
  cursor: pointer;
}

.dsh-invest-nav-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
}

.dsh-invest-nav-label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  letter-spacing: 0.01em;
}

@media (hover: hover) {
  .dsh-invest-nav-item:not([aria-current="page"]):hover {
    /* 只用字色提示可点，不引入第二套背景/边框。 */
    color: var(--dsw-alias-label-primary, inherit);
  }
}

.dsh-invest-nav-item:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  /* 当前页是实心蓝胶囊，焦点环需要退到卡片外面才看得见。 */
  outline-offset: 2px;
}

.dsh-invest-nav-item[aria-current="page"] {
  /* 选中只换 icon 的 fill 与 icon/label 的颜色，背景保持透明。 */
  color: var(--dsw-alias-state-business-primary, #4d6bfe);
}

.dsh-invest-app-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

/*
 * 一级导航:移动端与窄侧栏。
 *
 * 这里不能用容器查询:容器查询要求容器带 container-type,而那会成为所有
 * position: fixed 后代的包含块 —— 自选页里的添加/动态分组/表格设置三个弹层
 * 都是页面内联的 fixed 覆盖层,一旦被换掉包含块就会缩进面板里。
 * 所以改由 InvestApp 量自己的宽度,在同一个元素上写 data-layout;判据仍然跟着
 * 面板宽度走(不是视口),只是测量方式从 CSS 换成了一次 ResizeObserver。
 * 没有横向 media query。
 */
.dsh-invest-app[data-editor-open="true"] {
  /* 弹层是模态的：打开期间页面不滚，外层也不会因为 sheet 的溢出长出滚动条。 */
  overflow: hidden;
  overflow-anchor: none;
}

/*
 * 窄档：导航条翻到底部，做成贴着面板底边的平面横栏。
 *
 * 不做浮起的胶囊卡片：窄屏上页面内容本来就只有一条缝，圆角 + 描边 + 落影 + 毛玻璃
 * 会让导航变成屏幕上最亮的一块，把注意力从内容抢走。这里只留一条 1px 分隔线和一层
 * 页面底色 —— 它仍是盖在页面之上的浮层（不占布局），但视觉上属于面板边缘。
 * 页面最后一段照旧让出 --dsh-invest-nav-inset-bottom（现在等于整条栏的高度）。
 */
.dsh-invest-app[data-layout="bottom"] .dsh-invest-nav {
  top: auto;
  right: 0;
  bottom: 0;
  left: 0;
  transform: none;
  flex-direction: row;
  align-items: stretch;
  /* 竖栏的垂直居中是宽档的事；横排从左边排起，溢出时也从头滚。 */
  justify-content: flex-start;
  width: auto;
  min-height: 52px;
  max-height: none;
  /* 安全区一起吃掉：底色要铺到 home indicator 下面，不在栏下留一条窗底色。 */
  padding: 0 0 env(safe-area-inset-bottom);
  border: 0;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18));
  border-radius: 0;
  background: var(--dsw-alias-bg-base, #fff);
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
  box-shadow: none;
  overflow-x: auto;
  overflow-y: hidden;
}

.dsh-invest-app[data-layout="bottom"] .dsh-invest-nav-item {
  flex: 1 1 0;
  min-width: 56px;
  min-height: 48px;
  height: auto;
}

/*
 * 底部横栏是贴边的横向滚动容器，overflow 会把向外扩的焦点环切掉。这里把环画在内侧：
 * 第一项/最后一项、以及上下缘都不会被栏边裁掉，键盘用户仍能看见焦点。
 */
.dsh-invest-app[data-layout="bottom"] .dsh-invest-nav-item:focus-visible {
  outline-offset: -2px;
}

/* ---------- 导航按钮的悬停/再次点击浮层（图表快捷切换） ---------- */

/*
 * 落点由 InvestApp/InvestNav 量触发按钮后以内联 left/top/bottom/width/maxHeight
 * 给出；这里只负责材质、内部排版与滚动。竖栏浮层在按钮右侧，底部横栏在按钮上方
 * （样式靠 data-dock 区分方向，位置本身不写死）。
 */
.dsh-invest-nav-popover {
  position: absolute;
  z-index: 15;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow: hidden;
  padding: 8px;
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  box-shadow: var(--dsw-elevation-prominent, 0 12px 32px rgba(0, 0, 0, 0.3));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-nav-popover-head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 1px 2px 5px 4px;
}

.dsh-invest-nav-popover-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-nav-popover-count {
  flex: none;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.12));
  font-size: 9.5px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-nav-popover-close {
  flex: none;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: pointer;
}

.dsh-invest-nav-popover-close:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-nav-popover-close:focus-visible,
.dsh-invest-nav-popover-item:focus-visible,
.dsh-invest-nav-popover-retry:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: -1px;
}

/*
 * 列表自己滚：外层的 maxHeight 是「容器里还剩多少高」，超出就把这一块变成
 * 可上下滑的区域，标题与关闭按钮留在顶部不跟着走。
 */
.dsh-invest-nav-popover-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.dsh-invest-nav-popover-item {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 34px;
  padding: 5px 7px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-nav-popover-item:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}

.dsh-invest-nav-popover-item:disabled {
  cursor: default;
  opacity: 0.6;
}

.dsh-invest-nav-popover-item[data-active='true'] {
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 12%, transparent);
  color: var(--dsw-alias-state-business-primary, #4d6bfe);
}

.dsh-invest-nav-popover-avatar {
  flex: none;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  color: #fff;
  background: #8a8f98;
}

.dsh-invest-nav-popover-avatar[data-tone='0'] { background: #f7931a; }
.dsh-invest-nav-popover-avatar[data-tone='1'] { background: #627eea; }
.dsh-invest-nav-popover-avatar[data-tone='2'] { background: #14b8a6; }
.dsh-invest-nav-popover-avatar[data-tone='3'] { background: #8b5cf6; }
.dsh-invest-nav-popover-avatar[data-tone='4'] { background: #ef4444; }
.dsh-invest-nav-popover-avatar[data-tone='5'] { background: #0ea5e9; }

.dsh-invest-nav-popover-text {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 1px;
}

.dsh-invest-nav-popover-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 1.3;
}

.dsh-invest-nav-popover-meta {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 9.5px;
  line-height: 1.2;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-nav-popover-broken {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--dsw-alias-state-warn-primary, #f59e0b);
}

.dsh-invest-nav-popover-check {
  flex: none;
  color: var(--dsw-alias-state-business-primary, #4d6bfe);
}

.dsh-invest-nav-popover-state {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px 5px 6px;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-nav-popover-state[data-error='true'] {
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-nav-popover-detail {
  flex-basis: 100%;
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-nav-popover-retry {
  min-height: 26px;
  padding: 0 9px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-nav-popover-retry:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}

/* ---------- 自定义导航弹层（底部 bottom sheet / 左侧 left sheet） ---------- */

.dsh-invest-nav-editor-layer {
  position: absolute;
  inset: 0;
  z-index: 80;
  /* sheet 的滑入 transform 会伸到 app 外；裁在这里，别让祖先长出滚动条。 */
  overflow: hidden;
}

.dsh-invest-nav-editor-scrim {
  position: absolute;
  inset: 0;
  z-index: 0;
  background: rgba(17, 20, 26, 0.32);
  animation: dsh-invest-scrim-in 160ms ease-out both;
}

.dsh-invest-nav-editor-sheet {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 1;
  display: flex;
  flex-direction: column;
  width: min(380px, 88%);
  box-sizing: border-box;
  border-right: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-radius: 0 14px 14px 0;
  background: var(--dsw-alias-bg-layer-1, #fff);
  box-shadow: var(--dsw-shadow-l, 0 12px 32px rgba(0, 0, 0, 0.28));
  color: var(--dsw-alias-label-primary, inherit);
  /* both:第一帧就停在 from,避免「先画在终点再滑入」的一帧闪烁。 */
  animation: dsh-invest-sheet-left-in 200ms cubic-bezier(0.22, 0.8, 0.3, 1) both;
}

.dsh-invest-nav-editor-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  padding: 14px 16px 6px;
}

.dsh-invest-nav-editor-title {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  font-size: 15px;
  font-weight: 500;
  outline: none;
}

.dsh-invest-nav-editor-close {
  flex: none;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
}

.dsh-invest-nav-editor-hint {
  flex: none;
  margin: 0;
  padding: 0 16px 10px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11.5px;
  line-height: 1.5;
}

.dsh-invest-nav-editor-list {
  flex: 1 1 auto;
  min-height: 0;
  margin: 0;
  padding: 0 12px 10px;
  overflow-y: auto;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dsh-invest-nav-editor-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.dsh-invest-nav-editor-handle {
  flex: none;
  display: grid;
  place-items: center;
  width: 32px;
  height: 40px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: grab;
  touch-action: none;
}

.dsh-invest-nav-editor-handle:active {
  cursor: grabbing;
}

.dsh-invest-nav-editor-card {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1 1 auto;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  box-sizing: border-box;
}

.dsh-invest-nav-editor-row[data-visible="false"] .dsh-invest-nav-editor-card {
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.06));
}

.dsh-invest-nav-editor-row[data-visible="false"] .dsh-invest-nav-editor-icon,
.dsh-invest-nav-editor-row[data-visible="false"] .dsh-invest-nav-editor-name {
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-nav-editor-icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-nav-editor-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1 1 auto;
  min-width: 0;
}

.dsh-invest-nav-editor-name {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-nav-editor-description {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11.5px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.dsh-invest-nav-editor-toggle {
  flex: none;
  width: 18px;
  height: 18px;
  margin: 0;
  accent-color: var(--dsw-alias-brand-primary, #2962ff);
  cursor: pointer;
}

.dsh-invest-nav-editor-alert {
  flex: none;
  margin: 0;
  padding: 6px 16px 8px;
  color: var(--dsw-alias-state-error-primary, #d4380d);
  font-size: 11.5px;
  line-height: 1.45;
}

.dsh-invest-nav-editor-foot {
  display: flex;
  gap: 8px;
  flex: none;
  padding: 10px 16px max(10px, env(safe-area-inset-bottom));
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
}

.dsh-invest-nav-editor-action {
  flex: 1 1 0;
  min-height: 34px;
  padding: 0 12px;
  border-radius: 8px;
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.dsh-invest-nav-editor-cancel {
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-nav-editor-save {
  border: 1px solid transparent;
  background: var(--dsw-alias-button-primary-fill, #2962ff);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}

.dsh-invest-nav-editor-save:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

@media (hover: hover) {
  .dsh-invest-nav-editor-close:hover,
  .dsh-invest-nav-editor-handle:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
    color: var(--dsw-alias-label-primary, inherit);
  }
  .dsh-invest-nav-editor-cancel:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
  }
}

.dsh-invest-nav-editor-close:focus-visible,
.dsh-invest-nav-editor-handle:focus-visible,
.dsh-invest-nav-editor-toggle:focus-visible,
.dsh-invest-nav-editor-cancel:focus-visible,
.dsh-invest-nav-editor-save:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
}

/*
 * 窄档：从底部往上出现。父元素上的 data-layout 是同一套测量结果，
 * 这里只换几何与 keyframes —— 不按宽度分支渲染，也不 remount 列表。
 */
.dsh-invest-app[data-layout="bottom"] .dsh-invest-nav-editor-sheet {
  top: auto;
  right: 0;
  width: auto;
  max-height: min(78%, 560px);
  border-right: 0;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-radius: 14px 14px 0 0;
  animation-name: dsh-invest-sheet-up-in;
  animation-fill-mode: both;
}

@keyframes dsh-invest-sheet-left-in {
  from {
    transform: translateX(-100%);
  }
  to {
    transform: translateX(0);
  }
}

@keyframes dsh-invest-sheet-up-in {
  from {
    transform: translateY(100%);
  }
  to {
    transform: translateY(0);
  }
}

@keyframes dsh-invest-scrim-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

/* 自选右栏最窄时(约 250px):标签放上行、值放下行,值不再被挤成两三行。 */
@container dsh-invest-instrument (max-width: 300px) {
  .dsh-invest-detail-fact {
    grid-template-columns: minmax(0, 1fr);
    gap: 1px;
    padding: 6px 0;
  }

  .dsh-invest-detail-fact dt {
    font-size: 10.5px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-nav-editor-scrim,
  .dsh-invest-nav-editor-sheet {
    animation: none;
  }
}

@media (pointer: coarse) {
  .dsh-invest-nav-editor-close {
    width: 40px;
    height: 40px;
  }
  .dsh-invest-nav-editor-handle {
    width: 40px;
    height: 48px;
  }
  .dsh-invest-nav-editor-toggle {
    width: 22px;
    height: 22px;
  }
  .dsh-invest-nav-editor-cancel,
  .dsh-invest-nav-editor-save {
    min-height: 40px;
  }
}

/* 只读不是错误:用提示色而不是错误色,且放在页面外面(页面自己可能整块滚走)。 */
.dsh-invest-readonly {
  flex: none;
  margin: 10px 12px 0;
  padding: 7px 10px;
  border: 1px solid var(--dsw-alias-state-warn-secondary, var(--dsw-alias-border-l2, currentColor));
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-state-warn-label, var(--dsw-alias-label-secondary, inherit));
  font-size: 11.5px;
}

.dsh-invest-placeholder {
  margin: 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12.5px;
}

/* ---------- 错误边界 ---------- */

.dsh-invest-error-body {
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-error-detail {
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-state-error-secondary, var(--dsw-alias-border-l2, currentColor));
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-state-error-primary, inherit);
  font-size: 11.5px;
  white-space: pre-wrap;
  word-break: break-word;
}

.dsh-invest-error-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-self: flex-start;
}

.dsh-invest-retry {
  align-self: flex-start;
  padding: 5px 12px;
  border: 0;
  border-radius: 7px;
  background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, currentColor));
  color: var(--dsw-alias-label-primary-foreground, inherit);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-retry:hover {
  background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary, currentColor));
}

.dsh-invest-retry[data-variant='secondary'] {
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-retry[data-variant='secondary']:hover {
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-retry:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, currentColor);
  outline-offset: 2px;
}

/* ---------- Plugins 页里的偏好卡片 ---------- */

.dsh-invest-settings {
  display: flex;
  flex-direction: column;
}

.dsh-invest-settings-lede {
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
}

.dsh-invest-settings-note {
  margin: 0;
  padding: 7px 9px;
  border: 1px solid var(--dsw-alias-state-warn-secondary, var(--dsw-alias-border-l2, currentColor));
  border-radius: 7px;
  color: var(--dsw-alias-state-warn-label, var(--dsw-alias-label-secondary, inherit));
  font-size: 11.5px;
}

.dsh-invest-pref-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  column-gap: 12px;
  padding-bottom: 16px;
  border-bottom: .5px solid var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-pref-title {
  grid-column: 1;
  margin: 0;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 14px;
  font-weight: 500;
  line-height: 20px;
}

.dsh-invest-pref-lede {
  grid-column: 1;
  max-width: 66ch;
  margin: 2px 0 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12px;
  line-height: 18px;
}

.dsh-invest-pref-badge {
  grid-column: 2;
  grid-row: 1;
  align-self: center;
  border: .5px solid var(--dsw-alias-border-l3, currentColor);
  border-radius: var(--dsw-radius-xs, 4px);
  padding: 1px 6px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
}

.dsh-invest-pref-section {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 22px;
}

.dsh-invest-pref-section-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.dsh-invest-pref-section-title {
  margin: 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12px;
  font-weight: 500;
  line-height: 18px;
}

.dsh-invest-pref-section-action {
  margin-left: auto;
}

.dsh-invest-pref-section-lede {
  max-width: 66ch;
  margin: 0 0 4px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12px;
  line-height: 18px;
}

.dsh-invest-pref-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 14px 0;
  border-bottom: .5px solid var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-pref-section > .dsh-invest-pref-row:last-child {
  border-bottom: 0;
  padding-bottom: 4px;
}

.dsh-invest-pref-copy {
  display: flex;
  min-width: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 2px;
}

.dsh-invest-pref-copy strong {
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 14px;
  font-weight: 400;
  line-height: 22px;
}

.dsh-invest-pref-copy small {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}

.dsh-invest-pref-control {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.dsh-invest-pref-control-proxy {
  flex: 1 1 260px;
  min-width: 0;
  flex-wrap: wrap;
}

.dsh-invest-pref-input {
  flex: 1 1 180px;
  min-width: 0;
  height: 30px;
  padding: 0 9px;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
}

.dsh-invest-pref-input:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 1px;
}

.dsh-invest-pref-facts {
  display: flex;
  flex-direction: column;
  margin: 0;
}

.dsh-invest-pref-fact {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding: 7px 0;
  border-bottom: .5px solid var(--dsw-alias-border-l2, currentColor);
  font-size: 13px;
  line-height: 20px;
}

.dsh-invest-pref-fact:last-child {
  border-bottom: 0;
  padding-bottom: 2px;
}

.dsh-invest-pref-fact dt {
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-pref-fact dd {
  margin: 0;
  color: var(--dsw-alias-label-primary, inherit);
  text-align: right;
}

.dsh-invest-pref-note {
  margin: 4px 0 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
  line-height: 18px;
}

.dsh-invest-pref-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 8px;
}

.dsh-invest-pref-foot {
  margin: 18px 0 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12px;
  line-height: 18px;
}

.dsh-invest-settings-section {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 0 4px;
  border-top: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-settings-section:first-child {
  border-top: 0;
  padding-top: 0;
}

.dsh-invest-settings-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px 10px 10px;
  border: 1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2, currentColor));
  border-radius: 9px;
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1, transparent));
}

.dsh-invest-settings-group-label {
  padding: 6px 0 2px;
  color: var(--dsw-alias-label-caption, inherit);
  font-size: 11px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.dsh-invest-settings-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 2px 10px;
  padding: 7px 0;
}

.dsh-invest-settings-label {
  min-width: 0;
  font-size: 12.5px;
}

/* 统计值:等宽数字,免得「16 条 / 9 条」在行尾跳来跳去。 */
.dsh-invest-settings-value {
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* 下拉的触发按钮:文字在前、箭头在后;宽度跟着当前取值走,不抢标签那一列。 */
.dsh-invest-settings-menu {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

/* 说明文字占满整行,永远压在标签与控件下方 —— 它比两者都长,和它们抢同一行只会被挤断。 */
.dsh-invest-settings-hint {
  grid-column: 1 / -1;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11px;
}

/* ---------- 容器查询:折叠,而不是压碎 ---------- */

/*
 * 窄面板(右侧栏被拖窄,或英文文案把每一行撑长)。slug 是纯技术信息
 * (discover / research / …),与它上面的标题重复,所以它是第一个该让步的。
 */
@container dsh-invest (max-width: 340px) {
  .dsh-invest-stage-slug {
    display: none;
  }

  .dsh-invest-row {
    flex-direction: column;
    gap: 3px;
    align-items: stretch;
  }
}

/*
 * 更窄:偏好行改为单列 —— 两列网格在窄面板上会把标签压成一条竖线,
 * 而单列只是把控件换到下一行,信息一条没少。
 */
@container dsh-invest (max-width: 300px) {
  .dsh-invest-settings-row {
    grid-template-columns: minmax(0, 1fr);
  }

  .dsh-invest-banner {
    padding: 8px 9px;
  }
}

/* ── 窗口管理器 ─────────────────────────────────────────────────────────────
 * 位置与尺寸一律走 inline style:它们每帧都可能变,走样式表会与"每帧最多写一次
 * DOM"的目标打架。这里只放不随指针变化的东西。
 *
 * 层叠顺序刻意不用 z-index:数组序即层叠序,而渲染顺序就是数组序,
 * 所以 DOM 顺序已经把顺序表达完了。逐窗口分配 z-index 会在第 10 个窗口开始循环出错
 * (那正是既有实现踩过的坑)。
 *
 * 指针事件的取舍:层本身 pointer-events: none(它是宿主的 click-through 浮层,
 * 空白处不该吃事件),窗口自己 auto;拖动则一律用 window 级监听而不是在元素上
 * capture —— 在容器上 capture 会重定向派生的 click 并杀死窗口内部的按钮。
 */
.dsh-invest-window-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
/*
 * 通知宿主:shell.overlay 整层 pointer-events: none,只有关闭按钮接管指针。
 * 表面走宿主 Toast 的令牌;位置留在右下角,抬过底部操作行,也不压图表顶栏。
 * z-index 取宿主 Toast 的 1100,高于同一层的详情浮层(30)。
 * 宿主自己必须 static —— 那一层里的子元素按 absolute/inset:0 铺满,通知不该跟着铺。
 */
.dsh-invest-toast-host {
  position: static;
  pointer-events: none;
}

.dsh-invest-toast-region {
  position: fixed;
  right: 16px;
  bottom: 72px;
  z-index: 1100;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  max-width: min(420px, calc(100vw - 32px));
  pointer-events: none;
}

.dsh-invest-toast {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: max-content;
  max-width: 100%;
  padding: 12px 8px 12px 16px;
  border-radius: var(--dsw-radius-lg, 16px);
  background: var(--dsw-alias-toast-bg, rgb(53, 54, 56));
  color: var(--dsw-alias-toast-label, #fff);
  box-shadow: var(--dsw-shadow-lv3, 0 0 1px rgb(0 0 0 / 20%), 0 0 4px rgb(0 0 0 / 2%), 0 12px 32px rgb(0 0 0 / 8%));
  font-size: 14px;
  line-height: 22px;
  animation: dsh-invest-toast-in 160ms ease-out;
  pointer-events: none;
}

.dsh-invest-toast-icon {
  display: grid;
  flex: none;
  place-items: center;
  height: 22px;
  opacity: .86;
}

.dsh-invest-toast-success .dsh-invest-toast-icon {
  color: var(--dsw-alias-state-success-primary, #22c55e);
  opacity: 1;
}

.dsh-invest-toast-error .dsh-invest-toast-icon {
  color: var(--dsw-alias-state-error-primary, #ec1313);
  opacity: 1;
}

.dsh-invest-toast-body {
  min-width: 0;
}

.dsh-invest-toast-title {
  font-weight: 500;
  overflow-wrap: anywhere;
}

.dsh-invest-toast-description {
  margin-top: 2px;
  font-size: 13px;
  line-height: 20px;
  opacity: .72;
  overflow-wrap: anywhere;
}

.dsh-invest-toast-close {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  margin: -5px 0;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: none;
  color: inherit;
  opacity: .72;
  cursor: pointer;
  pointer-events: auto;
}

.dsh-invest-toast-close:hover,
.dsh-invest-toast-close:focus-visible {
  background: rgb(255 255 255 / 8%);
  opacity: 1;
}

@media (pointer: coarse) {
  .dsh-invest-toast-close {
    width: 40px;
    height: 40px;
    margin: -9px 0;
  }
}

@keyframes dsh-invest-toast-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-toast {
    animation: none;
  }
}

.dsh-invest-window {
  position: absolute;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  pointer-events: auto;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.16));
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1, #ffffff);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.18);
}
.dsh-invest-window-collapsed {
  /* 最小化的窗口收成一条标题栏(而不是消失 —— 没有任务栏时消失就再也拿不回来)。 */
  height: auto !important;
}
.dsh-invest-window-title {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, 0.08));
  background: var(--dsw-alias-bg-layer-2, #f6f6f7);
  cursor: grab;
  user-select: none;
}
.dsh-invest-window-title:active {
  cursor: grabbing;
}
.dsh-invest-window-title-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, #1a1a1a);
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-window-close {
  flex: none;
  /* 内容是宿主图标(svg)而不是 × 文本,所以要自己居中,否则按钮高度跟着字形走。 */
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, #8a8a8a);
  cursor: pointer;
  font-size: 12px;
  line-height: 1;
}
.dsh-invest-window-close:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, #1a1a1a);
}
.dsh-invest-window-close:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
}
.dsh-invest-window-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  color: var(--dsw-alias-label-secondary, #4a4a4a);
}
.dsh-invest-window-handle {
  position: absolute;
  width: 10px;
  height: 10px;
}
.dsh-invest-window-handle[data-handle="n"] {
  top: -5px;
  right: 10px;
  left: 10px;
  width: auto;
  cursor: ns-resize;
}
.dsh-invest-window-handle[data-handle="s"] {
  right: 10px;
  bottom: -5px;
  left: 10px;
  width: auto;
  cursor: ns-resize;
}
.dsh-invest-window-handle[data-handle="w"] {
  top: 10px;
  bottom: 10px;
  left: -5px;
  height: auto;
  cursor: ew-resize;
}
.dsh-invest-window-handle[data-handle="e"] {
  top: 10px;
  right: -5px;
  bottom: 10px;
  height: auto;
  cursor: ew-resize;
}
.dsh-invest-window-handle[data-handle="nw"] {
  top: -5px;
  left: -5px;
  cursor: nwse-resize;
}
.dsh-invest-window-handle[data-handle="ne"] {
  top: -5px;
  right: -5px;
  cursor: nesw-resize;
}
.dsh-invest-window-handle[data-handle="sw"] {
  bottom: -5px;
  left: -5px;
  cursor: nesw-resize;
}
.dsh-invest-window-handle[data-handle="se"] {
  right: -5px;
  bottom: -5px;
  cursor: nwse-resize;
}
/* ---------- 图表页 ---------- */

/*
 * 图表页自己也是一个查询容器(Vela 的工具栏会随宽度收窄),不复用 .dsh-invest-root
 * 那一个:图表页没有 .dsh-invest-root 这层包装,而 @container 不能作用于容器自己。
 */
.dsh-invest-chart-root {
  position: relative;
  container: dsh-invest-chart / inline-size;
  display: flex;
  flex-direction: column;
  flex: 1;
  height: 100%;
  min-height: 0;
  /* 画布之外没有别的常驻区,不留缝。 */
  gap: 0;
}

/*
 * 第一行:标签条 + 右侧设置。自选/策略搬到一级导航组(见 .dsh-invest-nav),
 * 不再挤在这条 header 里。
 * 状态/引导改成画布里的空状态卡片(见 .dsh-invest-chart-empty),不再占一行。
 *
 * 左右 12px 与画布容器对齐;顶部留 8px,避免贴着 tab 标题。
 */
/* 预测市场：侧栏、图内 legend 与左上角 symbol 槽。 */
.dsh-invest-prediction-root {
  display: flex;
  flex-direction: column;
  min-height: 100%;
  padding: 10px;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 12px;
  line-height: 1.4;
  -webkit-user-select: text;
  user-select: text;
}
.dsh-invest-prediction-root,
.dsh-invest-prediction-root * {
  -webkit-user-select: text !important;
  user-select: text !important;
}
.dsh-invest-prediction-body { display: flex; flex-direction: column; gap: 10px; }
.dsh-invest-prediction-picker {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 9px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-radius: 8px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.dsh-invest-prediction-picker:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12)); }
.dsh-invest-prediction-picker-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.dsh-invest-prediction-picker-venue {
  font-size: 9px;
  letter-spacing: .08em;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
}
.dsh-invest-prediction-picker-title {
  overflow: hidden;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  font-size: 11px;
  color: var(--dsw-alias-label-secondary, inherit);
}
.dsh-invest-prediction-picker-prob {
  font-family: ui-monospace, Menlo, monospace;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}
.dsh-invest-prediction-question { font-weight: 600; }
.dsh-invest-prediction-hero {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 0;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
}
.dsh-invest-prediction-hero-row { display: flex; align-items: flex-end; justify-content: space-between; gap: 10px; }
.dsh-invest-prediction-big {
  font-size: 34px;
  font-weight: 600;
  line-height: .95;
  letter-spacing: -.03em;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-prediction-hero-meta { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
.dsh-invest-prediction-delta { font-size: 11px; font-variant-numeric: tabular-nums; }
.dsh-invest-prediction-delta.is-up, .dsh-invest-prediction-change.is-up { color: var(--dsw-alias-state-success-primary, #16a34a); }
.dsh-invest-prediction-delta.is-down, .dsh-invest-prediction-change.is-down { color: var(--dsw-alias-state-error-primary, #dc2626); }
.dsh-invest-prediction-resolve { font-size: 10px; text-align: right; color: var(--dsw-alias-label-tertiary, #8a8f98); }
.dsh-invest-prediction-hero-foot {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-family: ui-monospace, Menlo, monospace;
  font-size: 9.5px;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
}
.dsh-invest-prediction-section {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 2px;
  font-size: 10.5px;
  color: var(--dsw-alias-label-secondary, #8a8f98);
}
.dsh-invest-prediction-list { display: flex; flex-direction: column; gap: 1px; }
.dsh-invest-prediction-row {
  display: grid;
  grid-template-columns: 7px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 7px;
  width: 100%;
  padding: 5px 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.dsh-invest-prediction-row:hover { background: color-mix(in srgb, currentColor 7%, transparent); }
.dsh-invest-prediction-row[aria-current="true"] { background: color-mix(in srgb, currentColor 10%, transparent); font-weight: 600; }
.dsh-invest-prediction-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: .45; }
.dsh-invest-prediction-row[aria-current="true"] .dsh-invest-prediction-dot { opacity: 1; }
.dsh-invest-prediction-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-prediction-price { font-family: ui-monospace, Menlo, monospace; font-variant-numeric: tabular-nums; }
.dsh-invest-prediction-change { min-width: 38px; text-align: right; font-family: ui-monospace, Menlo, monospace; font-size: 10px; color: var(--dsw-alias-label-tertiary, #8a8f98); }
.dsh-invest-prediction-toggle {
  display: flex;
  align-items: center;
  gap: 7px;
  padding-top: 8px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  font-size: 11px;
  color: var(--dsw-alias-label-secondary, #8a8f98);
  cursor: pointer;
}
.dsh-invest-prediction-footer { display: flex; justify-content: space-between; gap: 8px; font-size: 9.5px; color: var(--dsw-alias-label-tertiary, #8a8f98); }
.dsh-invest-prediction-status { font-family: ui-monospace, Menlo, monospace; }
.dsh-invest-prediction-status.is-live { color: var(--dsw-alias-state-success-primary, #16a34a); }
.dsh-invest-prediction-status.is-stale { color: var(--dsw-alias-state-warn-primary, #d97706); }
.dsh-invest-prediction-status.is-resolved { color: var(--dsw-alias-label-secondary, #8a8f98); }
.dsh-invest-prediction-status.is-empty { color: var(--dsw-alias-label-tertiary, #8a8f98); }
.dsh-invest-prediction-source { font-family: ui-monospace, Menlo, monospace; }
.dsh-invest-prediction-muted { color: var(--dsw-alias-label-tertiary, #8a8f98); }
.dsh-invest-prediction-retry { align-self: flex-start; padding: 3px 8px; border: 1px solid currentColor; border-radius: 4px; background: transparent; color: inherit; font: inherit; cursor: pointer; }

.dsh-invest-prediction-legend {
  position: absolute;
  top: 8px;
  left: 10px;
  z-index: 6;
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-width: min(300px, calc(100% - 80px));
  padding: 5px 7px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-radius: 5px;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1, #111) 86%, transparent);
  color: var(--dsw-alias-label-primary, #f5f5f5);
  font-size: 10.5px;
  line-height: 1.2;
}
.dsh-invest-prediction-legend-head { display: flex; align-items: center; gap: 6px; font-family: ui-monospace, Menlo, monospace; font-size: 9px; color: var(--dsw-alias-label-tertiary, #8a8f98); }
.dsh-invest-prediction-legend-toggle {
  margin-left: auto;
  padding: 1px 5px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-radius: 3px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 9px;
  cursor: pointer;
}
.dsh-invest-prediction-legend-toggle[aria-pressed="true"] { border-color: currentColor; }
.dsh-invest-prediction-legend-items { display: flex; flex-direction: column; align-items: stretch; gap: 1px; }
.dsh-invest-prediction-legend-item { display: flex; align-items: center; gap: 4px; width: 100%; color: var(--dsw-alias-label-secondary, #b8bcc4); white-space: nowrap; }
.dsh-invest-prediction-legend-item > span:not(.dsh-invest-prediction-legend-dot) { flex: 1 1 auto; }
.dsh-invest-prediction-legend-item b { color: inherit; font-variant-numeric: tabular-nums; font-weight: 600; }
.dsh-invest-prediction-legend-dot { width: 6px; height: 6px; flex: none; border-radius: 50%; background: var(--outcome-color, currentColor); opacity: .45; }
.dsh-invest-prediction-legend-item[aria-current="true"] { margin: -1px -4px; padding: 1px 4px; border-radius: 4px; background: color-mix(in srgb, var(--outcome-color, currentColor) 12%, transparent); color: var(--outcome-color, currentColor); font-weight: 700; }
.dsh-invest-prediction-legend-item[aria-current="true"] .dsh-invest-prediction-legend-dot { opacity: 1; }

.dsh-invest-prediction-symbol { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; min-width: 0; width: 100%; text-align: left; }
.dsh-invest-prediction-symbol-question { overflow: hidden; width: 100%; text-overflow: ellipsis; white-space: nowrap; font-size: 10.5px; font-weight: 500; color: var(--dsw-alias-label-secondary, inherit); }
.dsh-invest-prediction-symbol-outcome { display: flex; align-items: center; gap: 5px; min-width: 0; overflow: hidden; font-size: 12.5px; font-weight: 650; white-space: nowrap; color: var(--outcome-color, inherit); }
.dsh-invest-prediction-symbol-dot { width: 7px; height: 7px; flex: none; border-radius: 50%; background: var(--outcome-color, currentColor); }

.dsh-invest-chart-tabs-header {
  display: flex;
  align-items: center;
  flex: none;
  gap: 8px;
  padding: 4px 10px 0;
  /*
   * 标签条比画布错开一档:宿主没有「下沉表面」令牌,按文字色混出来(亮色偏灰、
   * 暗色偏亮)。选中标签用画布底色,才读得出它和下面是同一张面。
   */
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #1f2328) 6%, var(--dsw-alias-bg-base, #ffffff));
  /*
   * 分隔线用内阴影:它占住 header 的最后 1px、又画在子元素下面,选中标签的填充
   * 正好盖住它,线在标签处断开。border 在内容盒之外,滚动容器里的标签够不到。
   */
  box-shadow: inset 0 -1px 0 var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.2));
}

.dsh-invest-chart-tabs-header .dsh-invest-chart-tabs {
  flex: 1 1 auto;
}

.dsh-invest-chart-provider {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  letter-spacing: 0.02em;
  color: var(--dsw-alias-label-tertiary, inherit);
}

/*
 * 卡片本体用宿主 MenuSurface：底色/描边/圆角/阴影（以及 macOS 的背衬）都由它给，
 * 这里只管位置与内部留白。我们自己再画一层会随主题漂移，正是「用宿主 UI」要避免的。
 */
.dsh-invest-workspace-popover {
  position: absolute;
  top: 42px;
  left: 10px;
  z-index: 60;
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: min(320px, calc(100% - 20px));
  padding: 8px;
  /* 宿主 Menu 的卡片还带这两条，直接复用它的浮起方式（而不是自己画阴影）。 */
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  box-shadow: var(--dsw-elevation-prominent, 0 12px 32px rgba(0, 0, 0, 0.3));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-workspace-search {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 8px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-workspace-search-input {
  flex: 1;
  min-width: 0;
  height: 32px;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
  outline: none;
}

/* 斜杠键聚焦搜索 —— 提示得能按，才不是画上去的装饰。 */
.dsh-invest-workspace-kbd {
  flex: none;
  display: grid;
  place-items: center;
  min-width: 20px;
  height: 18px;
  padding: 0 4px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-radius: 4px;
  font-family: inherit;
  font-size: 10px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-workspace-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 34px;
  padding: 5px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-workspace-item > svg {
  flex: none;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-workspace-item:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}

.dsh-invest-workspace-item:disabled {
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: default;
}

.dsh-invest-workspace-count {
  margin-left: auto;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.12));
  font-size: 9.5px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-workspace-soon {
  margin-left: auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 140px;
  font-size: 9.5px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-workspace-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  max-height: 240px;
  padding: 0 0 4px;
  overflow-y: auto;
}

.dsh-invest-workspace-row {
  display: flex;
  align-items: center;
  gap: 2px;
}

.dsh-invest-workspace-apply {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 10.5px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-workspace-apply:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}

.dsh-invest-workspace-avatar {
  flex: none;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  color: #fff;
  background: #8a8f98;
}

.dsh-invest-workspace-avatar[data-tone='0'] { background: #f7931a; }
.dsh-invest-workspace-avatar[data-tone='1'] { background: #627eea; }
.dsh-invest-workspace-avatar[data-tone='2'] { background: #14b8a6; }
.dsh-invest-workspace-avatar[data-tone='3'] { background: #8b5cf6; }
.dsh-invest-workspace-avatar[data-tone='4'] { background: #ef4444; }
.dsh-invest-workspace-avatar[data-tone='5'] { background: #0ea5e9; }

.dsh-invest-workspace-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-workspace-date {
  flex: none;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 10.5px;
}

.dsh-invest-workspace-chevron {
  flex: none;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-workspace-delete {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: pointer;
}

.dsh-invest-workspace-delete:hover {
  color: var(--dsw-alias-state-error-primary, #d93025);
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}

.dsh-invest-workspace-empty {
  margin: 0;
  padding: 8px 4px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 10.5px;
}

.dsh-invest-chart-layout {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.dsh-invest-chart-layout:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-layout-popover {
  position: absolute;
  top: 36px;
  right: 10px;
  z-index: 60;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: min(246px, calc(100% - 20px));
  max-height: min(640px, calc(100% - 48px));
  padding: 10px;
  box-sizing: border-box;
  overflow-y: auto;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1, #1b1b1b);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.3);
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-layout-popover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dsh-invest-layout-popover-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
}

.dsh-invest-layout-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: pointer;
}

.dsh-invest-layout-close:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-layout-sections {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.dsh-invest-layout-row {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr);
  align-items: center;
  gap: 6px;
  min-height: 26px;
  padding: 1px 2px;
  border-radius: 5px;
}

.dsh-invest-layout-row:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.04));
}

.dsh-invest-layout-variants {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.dsh-invest-layout-preset {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 3px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  cursor: pointer;
}

.dsh-invest-layout-preset:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}

.dsh-invest-layout-preset[data-active="true"] {
  border-color: var(--dsw-alias-label-tertiary, currentColor);
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
}

.dsh-invest-layout-preview {
  display: grid;
  gap: 1px;
  width: 30px;
  height: 19px;
}

.dsh-invest-layout-cell {
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--dsw-alias-label-tertiary, currentColor);
  border-radius: 1px;
}

.dsh-invest-layout-count {
  width: 16px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 10px;
  text-align: right;
}

.dsh-invest-layout-custom {
  display: grid;
  grid-template-columns: repeat(4, 14px);
  gap: 2px;
  width: max-content;
  padding: 4px;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 5px;
}

.dsh-invest-layout-custom-cell {
  width: 14px;
  height: 11px;
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 1px;
  background: transparent;
  cursor: pointer;
}

.dsh-invest-layout-custom-cell:hover {
  border-color: var(--dsw-alias-label-secondary, currentColor);
}

.dsh-invest-layout-custom-cell[data-selected="true"] {
  border-color: var(--dsw-alias-label-primary, currentColor);
  background: var(--dsw-alias-label-secondary, currentColor);
}

.dsh-invest-layout-custom-actions {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 4px;
}

.dsh-invest-layout-custom-count {
  margin-right: auto;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9.5px;
}

.dsh-invest-layout-custom-button {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.dsh-invest-layout-custom-button:hover:not(:disabled) {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}

.dsh-invest-layout-custom-button:disabled {
  opacity: 0.45;
  cursor: default;
}

.dsh-invest-layout-custom-button[data-primary="true"] {
  border-color: transparent;
  background: #2962ff;
  color: #fff;
}

.dsh-invest-layout-sync {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-top: 8px;
  border-top: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-layout-subtitle {
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--dsw-alias-label-tertiary, inherit);
  text-transform: uppercase;
}

.dsh-invest-layout-sync-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px 14px;
}

.dsh-invest-layout-sync-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 10.5px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-layout-switch {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-width: 37px;
  height: 17px;
  padding: 0 5px;
  border: 0;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-tertiary, inherit);
  font: inherit;
  font-size: 8px;
  letter-spacing: 0.04em;
  cursor: pointer;
}

.dsh-invest-layout-switch::after {
  content: "";
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.55;
}

.dsh-invest-layout-switch[data-on="true"] {
  background: #2962ff;
  color: #fff;
}

.dsh-invest-chart-settings {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-chart-settings:hover {
  border-color: var(--dsw-alias-border-l2, currentColor);
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-chart-settings:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
}

/*
 * 空状态卡片:铺满画布但只有卡片本身吃事件 —— 这些状态下 Vela 的顶栏仍然要能点。
 * 从横条搬过来之后,它不再占布局高度,出现/消失不推动画布。
 */
.dsh-invest-chart-empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 16px;
  pointer-events: none;
}

.dsh-invest-chart-empty-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: min(320px, 100% - 32px);
  padding: 16px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28));
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1, #ffffff);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.18);
  pointer-events: auto;
  text-align: center;
}

.dsh-invest-chart-empty-title {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-chart-empty-card[data-state="unavailable"] .dsh-invest-chart-empty-title,
.dsh-invest-chart-empty-card[data-state="unresolved"] .dsh-invest-chart-empty-title {
  color: var(--dsw-alias-state-error-primary, inherit);
}

.dsh-invest-chart-empty-body {
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary, var(--dsw-alias-state-warn-primary, inherit));
  overflow-wrap: anywhere;
}

.dsh-invest-chart-empty-actions,
.dsh-invest-chart-empty-alternatives {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
}

.dsh-invest-chart-empty-hint {
  flex: 1 1 100%;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-chart-empty-action {
  flex: none;
  padding: 2px 10px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 12px;
  line-height: 1.5;
  cursor: pointer;
}

.dsh-invest-chart-empty-action:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-chart-empty-action:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
}

.dsh-invest-chart-empty-spinner {
  width: 16px;
  height: 16px;
  border: 2px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.3));
  border-top-color: var(--dsw-alias-label-secondary, inherit);
  border-radius: 50%;
  animation: dsh-invest-chart-empty-spin 720ms linear infinite;
}

@keyframes dsh-invest-chart-empty-spin {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-chart-empty-spinner { animation: none; }
}

/*
 * 画布容器必须能缩:flex:1 + min-height:0 是 Vela 的 ResizeObserver 拿到非零尺寸的
 * 前提。少了 min-height,内容会把容器撑开,而 Vela 画到视口之外(看起来像"没渲染")。
 *
 * 但**不在这里裁**(没有 overflow:hidden):Vela 的浮层(菜单/提示/对话框)都挂在工作区
 * 根节点上,而工作区根就在这个画布里 —— 画布一裁,它就成了那些浮层的裁剪祖先,
 * 顶部按钮的提示会被切掉、下拉会被夹在画布内(靠边的行直接没了)。图表自身的裁剪
 * 由 Vela 的单元格(overflow:hidden)负责,这一层不需要。
 */
.dsh-invest-ext-icon {
  display: block;
  flex: none;
  pointer-events: none;
}

.dsh-invest-ext-button svg,
.dsh-invest-ext-replaybar svg {
  flex: none;
}

.dsh-invest-ext-panel {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 100%;
  padding: 12px;
  font-size: 11px;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-ext-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}

.dsh-invest-ext-caption {
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-ext-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-ext-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-invest-ext-row {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  padding: 5px 7px;
  border-radius: 7px;
  font-size: 11px;
}

.dsh-invest-ext-row-button {
  width: 100%;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-ext-row-button:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}

.dsh-invest-ext-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-ext-muted {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-ext-badge {
  flex: none;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.dsh-invest-ext-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  font-size: 10.5px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-ext-field-label {
  font-weight: 500;
}

.dsh-invest-ext-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-invest-ext-input {
  box-sizing: border-box;
  width: 100%;
  min-height: 30px;
  padding: 5px 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11px;
}

.dsh-invest-ext-input:focus {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 1px;
}

.dsh-invest-ext-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 28px;
  padding: 0 9px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}

.dsh-invest-ext-button[hidden] {
  display: none;
}

.dsh-invest-ext-button:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}

.dsh-invest-ext-button:disabled {
  opacity: 0.45;
  cursor: default;
}

.dsh-invest-ext-button-primary {
  border-color: var(--dsw-alias-brand-primary, #2962ff);
  background: var(--dsw-alias-brand-primary, #2962ff);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}

.dsh-invest-ext-button-primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover, #1e4fd8);
}

.dsh-invest-ext-button-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.dsh-invest-ext-pine-toolbar {
  flex-wrap: nowrap;
}

.dsh-invest-ext-pine-toolbar .dsh-invest-ext-input {
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
}

.dsh-invest-ext-segmented {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
}

.dsh-invest-ext-segment {
  min-height: 26px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.dsh-invest-ext-segment[data-active="true"] {
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
}

.dsh-invest-ext-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-ext-list-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 34px;
  padding: 5px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-ext-list-row:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}

.dsh-invest-ext-list-row[data-active="true"] {
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.12));
}

.dsh-invest-ext-empty {
  padding: 18px 12px;
  border: 1px dashed var(--dsw-alias-border-l2, currentColor);
  border-radius: 9px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 10.5px;
  line-height: 1.5;
  text-align: center;
}

.dsh-invest-ext-swatch {
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 3px;
}

.dsh-invest-ext-overlay-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 1px 4px;
  padding: 6px 6px 5px;
  cursor: default;
}

/* 面板本身是窄容器：查询它自己的宽度，而不是 Vela 外面的图表宽度。 */
.dsh-invest-ext-overlay-root {
  container: dsh-invest-overlay / inline-size;
}

@container dsh-invest-overlay (max-width: 268px) {
  .dsh-invest-ext-overlay-spark {
    display: none;
  }

  .dsh-invest-ext-overlay-main {
    grid-template-columns: auto minmax(0, 1fr);
  }
}

.dsh-invest-ext-overlay-row[data-hover="true"] {
  box-shadow: inset 2px 0 0 var(--dsw-alias-brand-primary, #2962ff);
}

.dsh-invest-ext-overlay-row[data-visible="false"] {
  opacity: 0.55;
}

.dsh-invest-ext-overlay-toolbar {
  display: flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
}

.dsh-invest-ext-overlay-toolbar .dsh-invest-ext-button {
  flex: 1 1 auto;
}

.dsh-invest-ext-overlay-count {
  flex: none;
  margin-left: 2px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-ext-overlay-main {
  grid-column: 1;
  grid-row: 1;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-rows: auto auto;
  align-items: center;
  gap: 1px 8px;
  min-width: 0;
  padding: 2px 3px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-ext-overlay-main:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}

.dsh-invest-ext-overlay-main:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 1px;
}

.dsh-invest-ext-overlay-swatch {
  grid-column: 1;
  grid-row: 1 / span 2;
  width: 10px;
  height: 10px;
  align-self: center;
}

.dsh-invest-ext-overlay-ident {
  grid-column: 2;
  grid-row: 1;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-ext-overlay-title-row {
  display: flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
}

.dsh-invest-ext-overlay-title-row svg {
  flex: none;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-ext-overlay-stats {
  grid-column: 2;
  grid-row: 2;
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-ext-overlay-price {
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-ext-overlay-change {
  font-weight: 500;
}

.dsh-invest-ext-overlay-change[data-dir="up"] {
  color: var(--dsw-alias-state-success-primary, #16a34a);
}

.dsh-invest-ext-overlay-change[data-dir="down"] {
  color: var(--dsw-alias-state-error-primary, #dc2626);
}

.dsh-invest-ext-overlay-change[data-dir="flat"] {
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-ext-overlay-spark {
  grid-column: 3;
  grid-row: 1 / span 2;
  align-self: center;
  width: 56px;
  height: 22px;
}

.dsh-invest-ext-overlay-spark[hidden] {
  display: none;
}

.dsh-invest-ext-overlay-spark-svg {
  display: block;
}

.dsh-invest-ext-overlay-spark-line {
  fill: none;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.dsh-invest-ext-overlay-spark-base {
  fill: none;
  stroke: var(--dsw-alias-label-tertiary, currentColor);
  stroke-width: 1;
  stroke-dasharray: 2 2;
  opacity: 0.55;
}

.dsh-invest-ext-overlay-spark-zero {
  stroke: var(--dsw-alias-border-l2, currentColor);
  stroke-width: 0.6;
  opacity: 0.45;
}

.dsh-invest-ext-overlay-row > .dsh-invest-ext-row-actions {
  grid-column: 2;
  grid-row: 1;
  align-self: start;
  margin-left: 0;
}

.dsh-invest-ext-overlay-meta {
  grid-column: 1 / -1;
  grid-row: 2;
  margin: 0;
  padding: 0 3px;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9.5px;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-ext-overlay-meta[data-kind="warn"] {
  color: var(--dsw-alias-state-error-primary, #b42318);
}

.dsh-invest-ext-overlay-fields {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* 设置弹窗挂在图表宿主上，令牌来自 Vela 主题；表单本身复用面板控件。 */
.dsh-invest-overlay-dialog .vela-dialog-body {
  width: 380px;
  max-width: 100%;
}

.dsh-invest-overlay-dialog .vela-dialog-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-overlay-dialog .dsh-invest-ext-overlay-field {
  font-size: 12px;
}

.dsh-invest-overlay-dialog .dsh-invest-ext-overlay-name {
  min-height: 32px;
  font-size: 12px;
}

.dsh-invest-overlay-dialog .dsh-invest-ext-overlay-button {
  min-height: 28px;
  font-size: 11.5px;
}

.dsh-invest-ext-overlay-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.dsh-invest-ext-overlay-name {
  min-height: 26px;
  font-size: 10.5px;
}

.dsh-invest-ext-overlay-palette {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.dsh-invest-ext-overlay-chip {
  width: 16px;
  height: 16px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 50%;
  cursor: pointer;
}

.dsh-invest-ext-overlay-chip[data-active="true"] {
  border-color: var(--dsw-alias-label-primary, currentColor);
  box-shadow: 0 0 0 2px var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-ext-overlay-chip:hover {
  transform: scale(1.08);
}

.dsh-invest-ext-overlay-color {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
}

.dsh-invest-ext-overlay-range-field {
  display: flex;
  align-items: center;
  gap: 6px;
}

.dsh-invest-ext-overlay-range {
  flex: 1 1 auto;
  min-width: 0;
  accent-color: var(--dsw-alias-brand-primary, #2962ff);
}

.dsh-invest-ext-overlay-range-value {
  flex: none;
  min-width: 32px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.dsh-invest-ext-overlay-segmented .dsh-invest-ext-segment[data-active="true"] {
  color: var(--dsw-alias-brand-primary, #2962ff);
  box-shadow: inset 0 0 0 1px var(--dsw-alias-brand-primary, #2962ff);
}

.dsh-invest-ext-overlay-toggle {
  align-self: flex-start;
  min-height: 24px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.dsh-invest-ext-overlay-toggle[data-active="true"] {
  border-color: var(--dsw-alias-brand-primary, #2962ff);
  color: var(--dsw-alias-brand-primary, #2962ff);
}

.dsh-invest-ext-overlay-button {
  min-height: 24px;
  font-size: 10.5px;
}

.dsh-invest-ext-overlay-empty {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dsh-invest-ext-overlay-empty-title {
  color: var(--dsw-alias-label-secondary, inherit);
  font-weight: 500;
}

.dsh-invest-ext-row-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}

.dsh-invest-ext-icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  font: inherit;
  cursor: pointer;
}

.dsh-invest-ext-icon-button:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-ext-icon-button:disabled {
  opacity: 0.4;
  cursor: default;
}

.dsh-invest-ext-status {
  min-height: 14px;
  font-size: 10.5px;
  line-height: 1.4;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-ext-status[data-kind="error"] {
  color: var(--dsw-alias-state-error-primary, #d93025);
}

.dsh-invest-ext-status[data-kind="success"] {
  color: var(--dsw-alias-brand-primary, #2962ff);
}

.dsh-invest-ext-editor {
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-ext-editor .cm-editor {
  min-height: 240px;
  max-height: 52vh;
  font-size: 11px;
}

.dsh-invest-ext-editor .cm-scroller {
  overflow: auto;
}

.dsh-invest-ext-replay-picker {
  position: absolute;
  top: 8px;
  left: 50%;
  z-index: 20;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  max-width: calc(100% - 20px);
  padding: 7px 9px;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18);
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 10.5px;
  transform: translateX(-50%);
}

.dsh-invest-ext-replay-picker[hidden] {
  display: none;
}

.dsh-invest-ext-replay-pick-label {
  flex: 1 1 100%;
  min-width: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  line-height: 1.4;
}

.dsh-invest-ext-replay-pick-label[data-kind="error"] {
  color: var(--dsw-alias-state-error-primary, #d93025);
}

.dsh-invest-ext-replay-picker .dsh-invest-ext-jump {
  width: 148px;
  min-height: 26px;
  font-size: 10px;
}

.dsh-invest-ext-replay-picker .dsh-invest-ext-button {
  min-height: 26px;
}

.dsh-invest-ext-replaybar {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-top: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-bottom: 1px solid var(--dsw-alias-border-l1, currentColor);
  background: var(--dsw-alias-bg-layer-1, transparent);
  overflow-x: auto;
}

.dsh-invest-ext-replaybar[hidden] {
  display: none;
}

.dsh-invest-ext-replay-label {
  flex: none;
  padding: 0 4px;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: var(--dsw-alias-brand-primary, #2962ff);
}

.dsh-invest-ext-replaybar .dsh-invest-ext-input {
  width: auto;
  min-height: 26px;
  padding: 0 6px;
  font-size: 10.5px;
}

.dsh-invest-ext-replaybar .dsh-invest-ext-button {
  min-height: 26px;
  padding: 0 7px;
}

.dsh-invest-ext-replaybar .dsh-invest-ext-status {
  flex: none;
  min-height: 0;
  white-space: nowrap;
}

.dsh-invest-chart-compact .dsh-invest-chart-canvas {
  margin-top: 0;
}


/*
 * Vela 侧栏的下单面板。形态对照 docs/trading/place_order_panel:顶部账户胶囊、
 * 开仓/平仓分段、带下划线的订单类型、可用余额、大号价格/数量卡、菱形刻度滑杆、
 * 绿红双动作按钮和两列页脚统计。颜色仍从 Vela 主题取，深色下就是 Binance 的
 * 深灰面板；浅色下同一套层次不重画一份。
 */

/*
 * 主题链:DSH 主题 → Vela chart theme → panel。变量全部来自 Vela 的 --vela-*;
 * 只有 Vela 没给时才回落到 DSH 的 alias。买卖绿红是语义色，固定成 Binance 的
 * 两个值 —— 图表的 up/down 是蜡烛配色，拿来做按钮会偏青/偏粉。
 */
.dsh-invest-order-panel {
  --dsh-order-bg: var(--vela-bg, var(--dsw-alias-bg-base, #fff));
  --dsh-order-surface: var(--vela-surface-elev, var(--dsw-alias-bg-layer-1, #f5f5f5));
  --dsh-order-sunken: var(--vela-surface-sunken, var(--dsw-alias-bg-base, #fff));
  --dsh-order-text: var(--vela-fg, var(--dsw-alias-label-primary, #202020));
  --dsh-order-bright: var(--vela-fg-bright, var(--dsw-alias-label-primary, #202020));
  --dsh-order-muted: var(--vela-fg-muted, var(--dsw-alias-label-secondary, #606060));
  --dsh-order-border: var(--vela-border-strong, var(--dsw-alias-border-l2, #d5d5d5));
  --dsh-order-border-soft: var(--vela-border, var(--dsw-alias-border-l1, #e3e3e3));
  --dsh-order-hover: var(--vela-hover, var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06)));
  --dsh-order-accent: var(--vela-highlight, var(--dsw-alias-state-warn-label, #b8860b));
  --dsh-order-up: var(--dsh-invest-up, #f6465d);
  --dsh-order-down: var(--dsh-invest-down, #0ecb81);
  --dsh-order-radius: 8px;
  container-type: inline-size;
  border-left-color: var(--dsh-order-border-soft);
  background: var(--dsh-order-bg);
}

.dsh-invest-order-panel .vela-panel-header {
  border-bottom-color: var(--dsh-order-border-soft);
  background: var(--dsh-order-bg);
  color: var(--dsh-order-bright);
}

.dsh-invest-order-panel .vela-panel-close {
  color: var(--dsh-order-muted);
}

.dsh-invest-order-panel .vela-panel-close:hover {
  background: var(--dsh-order-hover);
  color: var(--dsh-order-text);
}

.dsh-invest-order-panel .vela-panel-body {
  padding: 0;
  background: var(--dsh-order-bg);
}

.dsh-invest-order {
  position: relative;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 100%;
  overflow: hidden;
  background: var(--dsh-order-bg);
  color: var(--dsh-order-text);
  font-size: 12px;
  line-height: 1.45;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-order-scroll {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  overflow-y: auto;
  padding: 9px 12px 0;
}

.dsh-invest-order-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-order-logo {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsh-order-text) 8%, transparent);
  color: var(--dsh-order-accent);
}

.dsh-invest-order-symbol-block {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0;
  min-width: 0;
}

.dsh-invest-order-symbol {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsh-order-bright);
  font-size: 14.5px;
  font-weight: 700;
  letter-spacing: 0.01em;
  line-height: 1.25;
}

.dsh-invest-order-venue {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsh-order-muted);
  font-size: 10px;
  line-height: 1.3;
}

.dsh-invest-order-gear,
.dsh-invest-order-refresh {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsh-order-muted);
  font: inherit;
  line-height: 1;
  cursor: pointer;
}

.dsh-invest-order-gear:hover,
.dsh-invest-order-refresh:hover {
  background: var(--dsh-order-hover);
  color: var(--dsh-order-text);
}

/* —— 顶部胶囊 —— */

.dsh-invest-order-chips {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-order-chips[hidden] {
  display: none;
}

.dsh-invest-order-chip {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: color-mix(in srgb, var(--dsh-order-text) 9%, transparent);
  color: var(--dsh-order-text);
  font: inherit;
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-order-chip[hidden],
.dsh-invest-order-account-chip[hidden] {
  display: none;
}

.dsh-invest-order-chip:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsh-order-text) 14%, transparent);
}

.dsh-invest-order-chip:disabled {
  opacity: 0.6;
  cursor: default;
}

.dsh-invest-order-chip-market {
  color: var(--dsh-order-muted);
  cursor: default;
}

.dsh-invest-order-chip-leverage {
  color: var(--dsh-order-accent);
  font-weight: 600;
}

.dsh-invest-order-chip-mode[data-active="true"] {
  color: var(--dsh-order-bright);
}

.dsh-invest-order-account-chip {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  max-width: 172px;
  height: 26px;
  padding: 0 6px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--dsh-order-text) 9%, transparent);
}

.dsh-invest-order-account {
  width: 100%;
  min-width: 0;
  height: 26px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsh-order-text);
  font: inherit;
  font-size: 11px;
  text-overflow: ellipsis;
  outline: none;
  cursor: pointer;
}

.dsh-invest-order-account:disabled {
  opacity: 0.8;
  cursor: default;
}

.dsh-invest-order-hint {
  margin: -4px 0 0;
  color: var(--dsh-order-accent);
  font-size: 10.5px;
  line-height: 1.45;
}

.dsh-invest-order-hint[hidden] {
  display: none;
}

/* —— 开仓/平仓（现货是买入/卖出） —— */

.dsh-invest-order-intents {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--dsh-order-border-soft);
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsh-order-text) 5%, transparent);
}

.dsh-invest-order-intent {
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsh-order-muted);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}

.dsh-invest-order-intent:hover {
  color: var(--dsh-order-text);
}

.dsh-invest-order-intent[data-active="true"] {
  background: color-mix(in srgb, var(--dsh-order-text) 13%, transparent);
  color: var(--dsh-order-bright);
}

/* —— 订单类型下划线页签 —— */

.dsh-invest-order-types {
  display: flex;
  align-items: flex-end;
  gap: 18px;
  padding: 0 1px;
  border-bottom: 1px solid var(--dsh-order-border-soft);
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
}
.dsh-invest-order-types::-webkit-scrollbar { display: none; }

.dsh-invest-order-type {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 3px;
  margin-bottom: -1px;
  padding: 0 0 8px;
  border: 0;
  background: transparent;
  color: var(--dsh-order-muted);
  font: inherit;
  font-size: 12.5px;
  line-height: 1.3;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-order-type:hover:not(:disabled) {
  color: var(--dsh-order-text);
}

.dsh-invest-order-type[data-active="true"] {
  color: var(--dsh-order-bright);
  font-weight: 600;
}

.dsh-invest-order-type[data-active="true"]::after {
  content: "";
  position: absolute;
  right: 2px;
  bottom: 0;
  left: 2px;
  height: 2px;
  border-radius: 1px;
  background: var(--dsh-order-accent);
}

.dsh-invest-order-type:disabled {
  opacity: 0.45;
  cursor: default;
}

.dsh-invest-order-type svg {
  margin-top: 1px;
}

.dsh-invest-order-type[data-open="true"] {
  color: var(--dsh-order-bright);
}

.dsh-invest-order-type-info {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin: 0 0 6px auto;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--dsh-order-muted);
  cursor: pointer;
}

.dsh-invest-order-type-info:hover,
.dsh-invest-order-type-info[data-open="true"] {
  background: var(--dsh-order-hover);
  color: var(--dsh-order-text);
}

.dsh-invest-order-type-info-note {
  margin: -4px 0 0;
  color: var(--dsh-order-muted);
  font-size: 10px;
  line-height: 1.5;
}

.dsh-invest-order-type-info-note[hidden] {
  display: none;
}

/* —— 可用余额 —— */

.dsh-invest-order-available {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  min-height: 20px;
}

.dsh-invest-order-available-label {
  flex: none;
  color: var(--dsh-order-muted);
  font-size: 11px;
}

.dsh-invest-order-available-value {
  overflow: hidden;
  color: var(--dsh-order-text);
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-order-available-unit {
  flex: none;
  color: var(--dsh-order-muted);
  font-size: 10.5px;
}

.dsh-invest-order-available-swap {
  display: inline-flex;
  flex: none;
  align-items: center;
  color: var(--dsh-order-accent);
}

.dsh-invest-order-max {
  flex: none;
  height: 22px;
  margin-left: auto;
  padding: 0 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsh-order-muted);
  font: inherit;
  font-size: 10.5px;
  line-height: 1;
  cursor: pointer;
}

.dsh-invest-order-max:hover {
  background: var(--dsh-order-hover);
  color: var(--dsh-order-text);
}

.dsh-invest-order-account-note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: -4px 0 0;
  color: var(--dsh-order-muted);
  font-size: 10px;
  line-height: 1.45;
}

.dsh-invest-order-account-note[hidden] {
  display: none;
}

.dsh-invest-order-account-note-text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.dsh-invest-order-account-retry {
  flex: none;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsh-order-accent);
  font: inherit;
  font-size: 10px;
  text-decoration: underline;
  cursor: pointer;
}

/* —— 价格 / 数量卡片 —— */

.dsh-invest-order-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.dsh-invest-order-field[hidden] {
  display: none;
}

.dsh-invest-order-field-label {
  color: var(--dsh-order-muted);
  font-size: 11px;
  line-height: 1.2;
}

.dsh-invest-order-price-row {
  display: flex;
  align-items: stretch;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-order-input-card {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 0 10px;
  border: 1px solid var(--dsh-order-border);
  border-radius: var(--dsh-order-radius);
  background: var(--dsh-order-sunken);
  transition: border-color 90ms ease;
}

.dsh-invest-order-input-card:focus-within {
  border-color: var(--dsh-order-accent);
}

.dsh-invest-order-price-card {
  height: 42px;
}

.dsh-invest-order-price-card[hidden] {
  display: none;
}

.dsh-invest-order-price-input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--dsh-order-bright);
  font: inherit;
  font-size: 17px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  text-align: right;
  outline: none;
}

.dsh-invest-order-price-input::placeholder {
  color: var(--dsh-order-muted);
  font-weight: 400;
}

.dsh-invest-order-card-unit {
  flex: none;
  color: var(--dsh-order-muted);
  font-size: 10.5px;
}

.dsh-invest-order-last {
  flex: none;
  min-width: 62px;
  padding: 0 10px;
  border: 1px solid var(--dsh-order-border);
  border-radius: var(--dsh-order-radius);
  background: transparent;
  color: var(--dsh-order-text);
  font: inherit;
  font-size: 11.5px;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-order-last:hover:not(:disabled) {
  border-color: var(--dsh-order-muted);
}

.dsh-invest-order-last:disabled {
  color: var(--dsh-order-muted);
  cursor: default;
  opacity: 0.6;
}

.dsh-invest-order-amount-card {
  height: 46px;
  background: var(--dsh-order-bg);
}

.dsh-invest-order-amount-row {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
  height: 100%;
}

.dsh-invest-order-amount-input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--dsh-order-bright);
  font: inherit;
  font-size: 20px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  text-align: right;
  outline: none;
}

.dsh-invest-order-amount-input::placeholder {
  color: var(--dsh-order-muted);
  font-weight: 400;
}

.dsh-invest-order-currency-pill {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 2px;
  height: 26px;
  padding: 0 2px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsh-order-text);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.dsh-invest-order-currency-pill:hover:not(:disabled) {
  color: var(--dsh-order-accent);
}

.dsh-invest-order-currency-pill:disabled {
  cursor: default;
  opacity: 0.6;
}

.dsh-invest-order-currency-text {
  white-space: nowrap;
}

.dsh-invest-order-amount-sub {
  color: var(--dsh-order-muted);
  font-size: 10px;
  line-height: 1.3;
}

/* —— 菱形刻度滑杆 —— */

.dsh-invest-order-slider {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 1px 0;
}

.dsh-invest-order-slider-track {
  position: relative;
  display: flex;
  flex: 1;
  align-items: center;
  min-width: 0;
  height: 20px;
}

.dsh-invest-order-range {
  width: 100%;
  height: 20px;
  margin: 0;
  padding: 0;
  background: transparent;
  -webkit-appearance: none;
  appearance: none;
  cursor: pointer;
}

.dsh-invest-order-range::-webkit-slider-runnable-track {
  height: 2px;
  border-radius: 1px;
  background: color-mix(in srgb, var(--dsh-order-text) 20%, transparent);
}

.dsh-invest-order-range::-webkit-slider-thumb {
  width: 11px;
  height: 11px;
  margin-top: -4.5px;
  border: 0;
  border-radius: 1px;
  background: var(--dsh-order-bright);
  -webkit-appearance: none;
  appearance: none;
  transform: rotate(45deg);
}

.dsh-invest-order-range::-moz-range-track {
  height: 2px;
  border-radius: 1px;
  background: color-mix(in srgb, var(--dsh-order-text) 20%, transparent);
}

.dsh-invest-order-range::-moz-range-thumb {
  width: 11px;
  height: 11px;
  border: 0;
  border-radius: 1px;
  background: var(--dsh-order-bright);
  transform: rotate(45deg);
}

.dsh-invest-order-range:disabled {
  cursor: default;
  opacity: 0.5;
}

.dsh-invest-order-percent {
  position: absolute;
  top: 50%;
  width: 7px;
  height: 7px;
  margin: -3.5px 0 0 -3.5px;
  padding: 0;
  border: 1px solid var(--dsh-order-muted);
  border-radius: 1px;
  background: var(--dsh-order-bg);
  transform: rotate(45deg);
  cursor: pointer;
}

.dsh-invest-order-percent:hover:not(:disabled) {
  border-color: var(--dsh-order-bright);
}

.dsh-invest-order-percent:disabled {
  cursor: default;
  opacity: 0.45;
}

.dsh-invest-order-slider-value {
  flex: none;
  min-width: 28px;
  color: var(--dsh-order-muted);
  font-size: 10.5px;
  text-align: right;
}

/* —— 止盈止损 / 生效时间 / 订单选项 —— */

.dsh-invest-order-check-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  height: 28px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsh-order-text);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-order-check-row:disabled {
  opacity: 0.5;
  cursor: default;
}

.dsh-invest-order-check-box {
  position: relative;
  flex: none;
  width: 15px;
  height: 15px;
  border: 1px solid var(--dsh-order-border);
  border-radius: 3px;
  background: transparent;
}

.dsh-invest-order-check-row[aria-checked="true"] .dsh-invest-order-check-box {
  border-color: var(--dsh-order-accent);
  background: var(--dsh-order-accent);
}

.dsh-invest-order-check-row[aria-checked="true"] .dsh-invest-order-check-box::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 4px;
  width: 4px;
  height: 7px;
  border: solid #111;
  border-width: 0 2px 2px 0;
  transform: rotate(45deg);
}

.dsh-invest-order-check-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-order-tpsl-panel {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px;
  border: 1px solid var(--dsh-order-border-soft);
  border-radius: var(--dsh-order-radius);
  background: var(--dsh-order-sunken);
}

.dsh-invest-order-tpsl-panel[hidden] {
  display: none;
}

.dsh-invest-order-tpsl-note {
  margin: 0;
  color: var(--dsh-order-muted);
  font-size: 10px;
  line-height: 1.5;
}

.dsh-invest-order-tpsl-field {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dsh-invest-order-tpsl-label {
  flex: none;
  color: var(--dsh-order-muted);
  font-size: 11px;
}

.dsh-invest-order-tpsl-input {
  width: 52%;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--dsh-order-border);
  border-radius: 6px;
  background: var(--dsh-order-bg);
  color: var(--dsh-order-text);
  font: inherit;
  font-size: 12px;
  text-align: right;
  outline: none;
}

.dsh-invest-order-tpsl-input:focus {
  border-color: var(--dsh-order-accent);
}

.dsh-invest-order-tpsl-action {
  height: 32px;
  border: 0;
  border-radius: 6px;
  background: var(--dsh-order-accent);
  color: #111;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.dsh-invest-order-tpsl-action:disabled {
  opacity: 0.45;
  cursor: default;
}

.dsh-invest-order-tif {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 18px;
  padding: 0 1px;
}

.dsh-invest-order-tif[hidden] {
  display: none;
}

.dsh-invest-order-tif-label {
  color: var(--dsh-order-muted);
  font-size: 10.5px;
}

.dsh-invest-order-tif-value {
  color: var(--dsh-order-text);
  font-size: 11px;
}

.dsh-invest-order-option-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-width: 0;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--dsh-order-border-soft);
  border-radius: var(--dsh-order-radius);
  background: var(--dsh-order-sunken);
  color: var(--dsh-order-text);
  font: inherit;
  font-size: 11.5px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-order-option-row[hidden] {
  display: none;
}

.dsh-invest-order-option-row[data-open="true"] {
  border-color: var(--dsh-order-border);
}

.dsh-invest-order-option-row:disabled {
  opacity: 0.6;
  cursor: default;
}

.dsh-invest-order-option-row[aria-disabled="true"] {
  cursor: default;
  color: var(--dsh-order-muted);
}

.dsh-invest-order-option-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-order-option-meta {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  color: var(--dsh-order-muted);
  font-size: 10.5px;
}

.dsh-invest-order-option-meta-text {
  white-space: nowrap;
}

.dsh-invest-order-options-panel {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--dsh-order-border-soft);
  border-radius: var(--dsh-order-radius);
  background: var(--dsh-order-sunken);
}

.dsh-invest-order-options-panel[hidden] {
  display: none;
}

.dsh-invest-order-option-check {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--dsh-order-text);
  font-size: 11.5px;
  cursor: pointer;
}

.dsh-invest-order-option-checkbox {
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--dsh-order-accent);
  cursor: pointer;
}

.dsh-invest-order-option-check-label {
  min-width: 0;
}

/* —— 高级订单类型菜单 —— */

.dsh-invest-order-advanced-menu {
  position: absolute;
  z-index: 30;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 190px;
  max-width: 260px;
  padding: 5px;
  border: 1px solid var(--dsh-order-border);
  border-radius: 10px;
  background: var(--dsh-order-surface);
  box-shadow: 0 14px 32px rgba(0, 0, 0, 0.32);
}

.dsh-invest-order-advanced-menu[hidden] {
  display: none;
}

.dsh-invest-order-advanced-item {
  display: flex;
  align-items: center;
  min-height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsh-order-text);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: default;
  opacity: 0.55;
}

.dsh-invest-order-advanced-item:hover {
  background: var(--dsh-order-hover);
}

.dsh-invest-order-advanced-note {
  margin: 4px 0 0;
  padding: 7px 8px 4px;
  border-top: 1px solid var(--dsh-order-border-soft);
  color: var(--dsh-order-muted);
  font-size: 10px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  white-space: normal;
}

/* —— 状态 / 审批 / 警告 —— */

.dsh-invest-order-status {
  min-height: 1.1em;
  margin: 0;
  color: var(--dsh-order-muted);
  font-size: 10.5px;
  line-height: 1.4;
}

.dsh-invest-order-status[data-kind="error"] {
  color: var(--dsh-order-down);
}

.dsh-invest-order-status[data-kind="success"] {
  color: var(--dsh-order-up);
}

.dsh-invest-order-warning {
  margin: 0;
  color: var(--dsh-order-down);
  font-size: 10.5px;
  line-height: 1.4;
}

.dsh-invest-order-warning[hidden] {
  display: none;
}

.dsh-invest-order-approval {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 9px;
  border: 1px solid var(--dsh-order-accent);
  border-radius: var(--dsh-order-radius);
  background: color-mix(in srgb, var(--dsh-order-accent) 8%, transparent);
}

.dsh-invest-order-approval[hidden] {
  display: none;
}

.dsh-invest-order-approval-title {
  color: var(--dsh-order-accent);
  font-size: 11px;
}

.dsh-invest-order-approval-summary {
  margin: 0;
  color: var(--dsh-order-text);
  font-size: 10.5px;
}

.dsh-invest-order-approval-countdown {
  margin: 0;
  color: var(--dsh-order-muted);
  font-size: 10.5px;
}

.dsh-invest-order-approval-actions {
  display: flex;
  gap: 6px;
}

.dsh-invest-order-approve {
  flex: 1;
  min-height: 28px;
  border: 0;
  border-radius: 5px;
  color: #111;
  background: var(--dsh-order-accent);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.dsh-invest-order-reject {
  flex: 1;
  min-height: 28px;
  border: 1px solid var(--dsh-order-border);
  border-radius: 5px;
  color: var(--dsh-order-text);
  background: transparent;
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.dsh-invest-order-approve:disabled,
.dsh-invest-order-reject:disabled {
  opacity: 0.45;
  cursor: default;
}

/* —— 底部动作、页脚统计、手续费 —— */

.dsh-invest-order-bottom {
  position: sticky;
  bottom: 0;
  z-index: 2;
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 7px;
  margin: 2px -12px 0;
  padding: 8px 12px 9px;
  border-top: 1px solid var(--dsh-order-border-soft);
  background: var(--dsh-order-bg);
}

/* 这个 display 会盖掉 UA 的 [hidden]，ticket 接管后旧动作区必须真的消失。 */
.dsh-invest-order-bottom[hidden] {
  display: none;
}

/* 内容装得下时动作区回到文档流，按钮紧跟表单（参考图就是这样）。 */
.dsh-invest-order.is-snug .dsh-invest-order-bottom {
  position: static;
}

.dsh-invest-order-footer {
  display: flex;
  flex: none;
  flex-direction: column;
}

.dsh-invest-order-footer[hidden] {
  display: none;
}

.dsh-invest-order-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.dsh-invest-order-actions[hidden] {
  display: none;
}

.dsh-invest-order-action {
  height: 40px;
  border: 0;
  border-radius: 6px;
  color: #fff;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.dsh-invest-order-action-long {
  background: var(--dsh-order-up);
}

.dsh-invest-order-action-short {
  background: var(--dsh-order-down);
}

.dsh-invest-order-action[data-active="true"] {
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.35);
}

.dsh-invest-order-action:disabled {
  background: color-mix(in srgb, var(--dsh-order-text) 10%, transparent);
  color: var(--dsh-order-muted);
  box-shadow: none;
  cursor: default;
}

.dsh-invest-order-connect-button {
  width: 100%;
  height: 40px;
  border: 0;
  border-radius: 6px;
  background: var(--dsh-order-text);
  color: var(--dsh-order-bg);
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.dsh-invest-order-connect-button[hidden] {
  display: none;
}

.dsh-invest-order-stats {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 3px 14px;
}

.dsh-invest-order-stat-col {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.dsh-invest-order-stat {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-order-stat-label {
  flex: none;
  color: var(--dsh-order-muted);
  font-size: 10px;
}

.dsh-invest-order-stat-value {
  min-width: 0;
  overflow: hidden;
  color: var(--dsh-order-text);
  font-size: 10.5px;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-order-fee {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--dsh-order-muted);
  font-size: 10px;
}

.dsh-invest-order-fee-icon {
  display: inline-flex;
  align-items: center;
  color: var(--dsh-order-muted);
}

.dsh-invest-order-fee-value {
  margin-left: auto;
  color: var(--dsh-order-text);
  font-size: 10.5px;
}

.dsh-invest-order-session-note {
  margin: 0;
  overflow: hidden;
  color: var(--dsh-order-muted);
  font-size: 9.5px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0.9;
}

/* —— 调整杠杆 —— */

.dsh-invest-order-leverage {
  position: absolute;
  inset: 0;
  z-index: 40;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(0, 0, 0, 0.52);
}

.dsh-invest-order-leverage[hidden] {
  display: none;
}

.dsh-invest-order-leverage-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-height: 100%;
  overflow-y: auto;
  padding: 14px 14px 16px;
  border-top: 1px solid var(--dsh-order-border);
  border-radius: 14px 14px 0 0;
  background: var(--dsh-order-bg);
  box-shadow: 0 -18px 40px rgba(0, 0, 0, 0.4);
}

.dsh-invest-order-leverage-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dsh-invest-order-leverage-title {
  color: var(--dsh-order-bright);
  font-size: 15px;
  font-weight: 700;
}

.dsh-invest-order-leverage-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsh-order-muted);
  cursor: pointer;
}

.dsh-invest-order-leverage-close:hover {
  background: var(--dsh-order-hover);
  color: var(--dsh-order-text);
}

.dsh-invest-order-leverage-section {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.dsh-invest-order-leverage-label {
  color: var(--dsh-order-muted);
  font-size: 11px;
}

.dsh-invest-order-leverage-stepper {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 42px;
  padding: 0 6px;
  border: 1px solid var(--dsh-order-border);
  border-radius: var(--dsh-order-radius);
  background: var(--dsh-order-sunken);
}

.dsh-invest-order-leverage-step {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsh-order-text);
  cursor: pointer;
}

.dsh-invest-order-leverage-step:hover:not(:disabled) {
  background: var(--dsh-order-hover);
}

.dsh-invest-order-leverage-step:disabled {
  opacity: 0.35;
  cursor: default;
}

.dsh-invest-order-leverage-value {
  color: var(--dsh-order-bright);
  font-size: 15px;
  font-weight: 600;
}

.dsh-invest-order-leverage-range {
  width: 100%;
  height: 20px;
  margin: -4px 0 0;
  padding: 0;
  background: transparent;
  -webkit-appearance: none;
  appearance: none;
  cursor: pointer;
}

.dsh-invest-order-leverage-range::-webkit-slider-runnable-track {
  height: 2px;
  border-radius: 1px;
  background: linear-gradient(
    to right,
    var(--dsh-order-accent) 0 var(--dsh-lev-fill, 0%),
    color-mix(in srgb, var(--dsh-order-text) 20%, transparent) var(--dsh-lev-fill, 0%) 100%
  );
}

.dsh-invest-order-leverage-range::-webkit-slider-thumb {
  width: 11px;
  height: 11px;
  margin-top: -4.5px;
  border: 0;
  border-radius: 1px;
  background: var(--dsh-order-accent);
  -webkit-appearance: none;
  appearance: none;
  transform: rotate(45deg);
}

.dsh-invest-order-leverage-range::-moz-range-track {
  height: 2px;
  border-radius: 1px;
  background: linear-gradient(
    to right,
    var(--dsh-order-accent) 0 var(--dsh-lev-fill, 0%),
    color-mix(in srgb, var(--dsh-order-text) 20%, transparent) var(--dsh-lev-fill, 0%) 100%
  );
}

.dsh-invest-order-leverage-range::-moz-range-thumb {
  width: 11px;
  height: 11px;
  border: 0;
  border-radius: 1px;
  background: var(--dsh-order-accent);
  transform: rotate(45deg);
}

.dsh-invest-order-leverage-ticks {
  display: flex;
  justify-content: space-between;
  margin-top: -6px;
  color: var(--dsh-order-muted);
  font-size: 9.5px;
}

.dsh-invest-order-leverage-notes {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin: 0;
  padding-left: 14px;
  color: var(--dsh-order-muted);
  font-size: 10px;
  line-height: 1.5;
}

.dsh-invest-order-leverage-note[data-risk="true"] {
  color: var(--dsh-order-accent);
}

.dsh-invest-order-leverage-margin {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dsh-invest-order-leverage-margin-group {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--dsh-order-border-soft);
  border-radius: 7px;
  background: color-mix(in srgb, var(--dsh-order-text) 5%, transparent);
}

.dsh-invest-order-leverage-margin-option {
  height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsh-order-muted);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-order-leverage-margin-option[data-active="true"] {
  background: color-mix(in srgb, var(--dsh-order-text) 13%, transparent);
  color: var(--dsh-order-bright);
}

.dsh-invest-order-leverage-margin-option:disabled {
  opacity: 0.6;
  cursor: default;
}

.dsh-invest-order-leverage-error {
  margin: 0;
  color: var(--dsh-order-down);
  font-size: 10.5px;
  line-height: 1.4;
}

.dsh-invest-order-leverage-error[hidden] {
  display: none;
}

.dsh-invest-order-leverage-confirm {
  height: 42px;
  border: 0;
  border-radius: var(--dsh-order-radius);
  background: var(--dsh-order-accent);
  color: #111;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.dsh-invest-order-leverage-confirm:disabled {
  opacity: 0.6;
  cursor: default;
}

/* —— 键盘焦点 —— */

.dsh-invest-order-gear:focus-visible,
.dsh-invest-order-refresh:focus-visible,
.dsh-invest-order-account:focus-visible,
.dsh-invest-order-chip:focus-visible,
.dsh-invest-order-intent:focus-visible,
.dsh-invest-order-type:focus-visible,
.dsh-invest-order-type-info:focus-visible,
.dsh-invest-order-last:focus-visible,
.dsh-invest-order-max:focus-visible,
.dsh-invest-order-percent:focus-visible,
.dsh-invest-order-range:focus-visible,
.dsh-invest-order-check-row:focus-visible,
.dsh-invest-order-option-row:focus-visible,
.dsh-invest-order-currency-pill:focus-visible,
.dsh-invest-order-account-retry:focus-visible,
.dsh-invest-order-submit:focus-visible,
.dsh-invest-order-action:focus-visible,
.dsh-invest-order-connect-button:focus-visible,
.dsh-invest-order-approve:focus-visible,
.dsh-invest-order-reject:focus-visible,
.dsh-invest-order-leverage-close:focus-visible,
.dsh-invest-order-leverage-step:focus-visible,
.dsh-invest-order-leverage-margin-option:focus-visible,
.dsh-invest-order-leverage-confirm:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsh-order-accent));
  outline-offset: 1px;
}

@container (min-width: 520px) {
  .dsh-invest-order {
    font-size: 14px;
    line-height: 1.5;
  }

  .dsh-invest-order-scroll {
    gap: 14px;
    padding: 14px 18px 0;
  }

  .dsh-invest-order-head {
    gap: 10px;
  }

  .dsh-invest-order-symbol {
    font-size: 18px;
  }

  .dsh-invest-order-venue {
    font-size: 12px;
  }

  .dsh-invest-order-logo {
    width: 38px;
    height: 38px;
    border-radius: 10px;
  }

  .dsh-invest-order-gear,
  .dsh-invest-order-refresh {
    width: 30px;
    height: 30px;
  }

  .dsh-invest-order-chip,
  .dsh-invest-order-account,
  .dsh-invest-order-account-chip {
    height: 34px;
    font-size: 13px;
  }

  .dsh-invest-order-chip {
    padding: 0 14px;
  }

  .dsh-invest-order-account-chip {
    max-width: 200px;
    padding: 0 8px;
  }

  .dsh-invest-order-intents {
    padding: 3px;
  }

  .dsh-invest-order-intent {
    height: 40px;
    font-size: 15px;
  }

  .dsh-invest-order-types {
    gap: 22px;
  }

  .dsh-invest-order-type {
    padding-bottom: 10px;
    font-size: 15px;
  }

  .dsh-invest-order-type-info {
    width: 26px;
    height: 26px;
    margin-bottom: 8px;
  }

  .dsh-invest-order-available {
    min-height: 24px;
    gap: 6px;
  }

  .dsh-invest-order-available-label,
  .dsh-invest-order-available-unit {
    font-size: 13px;
  }

  .dsh-invest-order-available-value {
    font-size: 14px;
  }

  .dsh-invest-order-max {
    height: 26px;
    font-size: 12px;
  }

  .dsh-invest-order-field {
    gap: 7px;
  }

  .dsh-invest-order-field-label {
    font-size: 13px;
  }

  .dsh-invest-order-input-card {
    padding: 0 14px;
  }

  .dsh-invest-order-price-card {
    height: 54px;
  }

  .dsh-invest-order-amount-card {
    height: 58px;
  }

  .dsh-invest-order-price-input {
    font-size: 22px;
  }

  .dsh-invest-order-amount-input {
    font-size: 26px;
  }

  .dsh-invest-order-card-unit {
    font-size: 12px;
  }

  .dsh-invest-order-last {
    min-width: 92px;
    font-size: 14px;
  }

  .dsh-invest-order-currency-pill {
    height: 30px;
    font-size: 14px;
  }

  .dsh-invest-order-amount-sub {
    font-size: 11.5px;
  }

  .dsh-invest-order-slider {
    padding: 3px 0;
  }

  .dsh-invest-order-slider-track,
  .dsh-invest-order-range {
    height: 24px;
  }

  .dsh-invest-order-range::-webkit-slider-thumb {
    width: 13px;
    height: 13px;
    margin-top: -5.5px;
  }

  .dsh-invest-order-range::-moz-range-thumb {
    width: 13px;
    height: 13px;
  }

  .dsh-invest-order-percent {
    width: 8px;
    height: 8px;
    margin: -4px 0 0 -4px;
  }

  .dsh-invest-order-slider-value {
    font-size: 12px;
  }

  .dsh-invest-order-check-row {
    height: 32px;
    gap: 10px;
    font-size: 14px;
  }

  .dsh-invest-order-check-box {
    width: 17px;
    height: 17px;
  }

  .dsh-invest-order-check-row[aria-checked="true"] .dsh-invest-order-check-box::after {
    top: 2px;
    left: 5px;
    width: 5px;
    height: 8px;
  }

  .dsh-invest-order-tif {
    min-height: 22px;
  }

  .dsh-invest-order-tif-label {
    font-size: 12.5px;
  }

  .dsh-invest-order-tif-value {
    font-size: 13px;
  }

  .dsh-invest-order-option-row {
    height: 38px;
    padding: 0 12px;
    font-size: 13px;
  }

  .dsh-invest-order-option-meta {
    font-size: 12px;
  }

  .dsh-invest-order-option-check {
    font-size: 13px;
  }

  .dsh-invest-order-status,
  .dsh-invest-order-warning {
    font-size: 12px;
  }

  .dsh-invest-order-bottom {
    gap: 10px;
    margin: 2px -18px 0;
    padding: 10px 18px 12px;
  }

  .dsh-invest-order-action {
    height: 52px;
    border-radius: 8px;
    font-size: 18px;
  }

  .dsh-invest-order-connect-button {
    height: 52px;
    font-size: 18px;
  }

  .dsh-invest-order-stat-label {
    font-size: 12.5px;
  }

  .dsh-invest-order-stat-value {
    font-size: 13px;
  }

  .dsh-invest-order-fee,
  .dsh-invest-order-fee-value {
    font-size: 12px;
  }

  .dsh-invest-order-session-note {
    font-size: 11px;
  }

  .dsh-invest-order-leverage-card {
    gap: 16px;
    padding: 22px 24px 24px;
  }

  .dsh-invest-order-leverage-title {
    font-size: 20px;
  }

  .dsh-invest-order-leverage-label {
    font-size: 14px;
  }

  .dsh-invest-order-leverage-stepper {
    height: 50px;
  }

  .dsh-invest-order-leverage-value {
    font-size: 18px;
  }

  .dsh-invest-order-leverage-ticks {
    font-size: 11px;
  }

  .dsh-invest-order-leverage-notes {
    gap: 7px;
    font-size: 12px;
  }

  .dsh-invest-order-leverage-margin-option {
    height: 28px;
    font-size: 12.5px;
  }

  .dsh-invest-order-leverage-confirm {
    height: 50px;
    font-size: 16px;
  }
}

@container (max-width: 350px) {
  .dsh-invest-order-scroll {
    gap: 8px;
    padding: 8px 8px 0;
  }

  .dsh-invest-order-bottom {
    gap: 6px;
    margin: 2px -8px 0;
    padding: 7px 8px 8px;
  }

  .dsh-invest-order-types {
    gap: 12px;
  }

  .dsh-invest-order-chip {
    padding: 0 8px;
  }

  .dsh-invest-order-action {
    font-size: 13px;
  }

  .dsh-invest-order-stat-label {
    font-size: 9.5px;
  }
}

/*
 * 「标的详情」的入口在顶栏左侧、指标按钮右边（见 extensions.ts 的
 * dsh-invest.detail）。面板组里 Vela 自动生成的那颗是同一个面板的第二个入口，
 * 藏掉；面板本身仍注册，窄档「面板」菜单里照旧列它。
 */
.dsh-invest-chart-canvas .vela-widget-topbar .vela-widget-panels .vela-widget-panel-dsh-invest-stock-detail {
  display: none;
}

/* topbar 动作没有 pressed 态（active 只对 sidebar 生效），按下态由 attachment 写。 */
.dsh-invest-chart-canvas .vela-widget-topbar [data-action-id='dsh-invest.detail'][data-active='1'] {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, inherit);
}

/*
 * 窄档顶栏:面板开关 → 截图/画线工具 → 回放/布局/提醒,依次收进「面板」菜单。
 * 阈值和 extensions.ts 的 MORE_MENU_EXTRAS_AT / MORE_MENU_PRIMARY_AT 一一对应;
 * 「面板」按钮只在开始接管时出现,宽档藏起来。
 */
@container dsh-invest-chart (max-width: 1000px) {
  .dsh-invest-chart-canvas .vela-widget-topbar .vela-widget-panels {
    display: none;
  }
}

@container dsh-invest-chart (max-width: 860px) {
  .dsh-invest-chart-canvas .vela-widget-topbar .vela-widget-screenshot,
  .dsh-invest-chart-canvas .vela-widget-topbar [data-action-id^='dsh-invest.chart-draw-tools-'] {
    display: none;
  }
}

@container dsh-invest-chart (max-width: 780px) {
  .dsh-invest-chart-canvas .vela-widget-topbar [data-action-id='dsh-invest.replay'],
  .dsh-invest-chart-canvas .vela-widget-topbar [data-action-id='dsh-invest.layout'],
  .dsh-invest-chart-canvas .vela-widget-topbar [data-action-id='dsh-invest.outbox'] {
    display: none;
  }
}

/* 「面板」按钮带文字后要省出十几像素:只压内边距,不改字号与图标。 */
@container dsh-invest-chart (max-width: 700px) {
  .dsh-invest-chart-canvas .vela-widget-topbar [data-action-id^='dsh-invest.chart-more-'] {
    padding: 4px 5px;
    gap: 5px;
  }

  .dsh-invest-chart-canvas .vela-widget-topbar .vela-widget-tf {
    padding: 0 6px;
  }
}

@container dsh-invest-chart (min-width: 1001px) {
  .dsh-invest-chart-canvas .vela-widget-topbar [data-action-id^='dsh-invest.chart-more-'] {
    display: none;
  }
}

.dsh-invest-chart-canvas {
  flex: 1;
  min-height: 0;
  min-width: 0;
  position: relative;
}
/*
 * 侧栏面板共用一条 header:标题 + 右侧操作一行,统一 32px 高。
 *
 * Vela 自己的 47px(10px 上下内边距 + 14px 字号)对一列并排的侧栏太占高;订单面板
 * 与详情面板此前各自写了一套 padding,几个面板几种高度。这里按「26px 操作按钮 +
 * 28px 详情 tab」定一个内容高 31px 的盒子,各面板只改颜色,不再改高度。
 */
.dsh-invest-chart-canvas .vela-panel-header {
  box-sizing: border-box;
  height: 32px;
  padding: 0 6px 0 10px;
  gap: 6px;
  font-size: 13px;
}

/*
 * Vela 的 workspace 根带 vela-ui 类(user-select:none),整块面板正文也继承了它 ——
 * 价格、数量、摘要、日志都划不中。面板正文是内容,要能选中复制;头部按钮与工具条
 * 仍是 chrome,不参与。只挑 dsh-invest 自己的面板(Vela 自带的对象树/数据窗口不动)。
 */
.dsh-invest-chart-canvas .vela-panel[class*='vela-panel-dsh-invest'] .vela-panel-body,
.dsh-invest-chart-canvas .vela-panel[class*='vela-panel-dsh-invest'] .vela-panel-body * {
  user-select: text;
  -webkit-user-select: text;
}

/*
 * 窄档抽屉的上沿抓手。与 Pine 面板的抓手同一形态:横跨面板顶边,只有指针经过
 * 或键盘聚焦时才画那条短横线;右栏模式由 JS 把它 hidden。
 */
.dsh-invest-panel-height-resizer {
  all: unset;
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 8px;
  z-index: 9;
  cursor: row-resize;
  touch-action: none;
}

.dsh-invest-panel-height-resizer[hidden] { display: none; }

.dsh-invest-panel-height-resizer::after {
  content: "";
  position: absolute;
  left: 50%;
  top: 2px;
  width: 34px;
  height: 2px;
  margin-left: -17px;
  border-radius: 2px;
  background: var(--dsw-alias-border-l3, #303947);
  opacity: .7;
}

.dsh-invest-panel-height-resizer:hover::after,
.dsh-invest-panel-height-resizer:focus-visible::after {
  background: var(--dsw-alias-state-business-primary, #5b9cff);
  opacity: 1;
}

.dsh-invest-panel-height-resizer:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary, #5b9cff);
  outline-offset: -3px;
  border-radius: 3px;
}

/*
 * 浮层的层级必须压过图表。
 *
 * 图表库的定位包装把内容元素的 z-index 复制到浮层容器上,写法是
 * --z-index:50 加 z-index:var(--z-index),而且**只复制一次**;此后任何一次
 * 机器通知都会重新投影定位样式,把内联的 z-index 清掉、只留下 --z-index。结果:
 *
 *   - tooltip:首次打开就被清掉,提示一直被 K 线图盖住(单元格背景 + 状态行
 *     z-index:10 都在它上面);
 *   - 菜单:点开的那一帧还在最上面,鼠标移进选项时高亮变化触发一次重投影,容器
 *     掉回 z-index:auto —— 于是它被图表盖住,看起来就是"下拉框一移进去就消失"。
 *
 * 这里把那个还活着的 --z-index 用 CSS 接回来;内联属性存在时优先级仍归内联,
 * 且两者取值相同。只命中装着 tooltip/菜单的容器 —— 对话框、抽屉、弹层的层级来自
 * 它们自己的样式表(类上的 z-index,不会被清),不动。
 *
 * 上游修好后这两条规则变成冗余(不会改变任何行为),删除前先确认图表库版本。
 */
.dsh-invest-chart-canvas .vela-ui-layer:has(> .vela-tooltip) {
  z-index: var(--z-index, var(--vela-z-tooltip, 60));
}

.dsh-invest-chart-canvas .vela-ui-layer:has(> .vela-menu) {
  z-index: var(--z-index, var(--vela-z-menu, 50));
}

/*
 * 偏好对话框。模态层(portal/遮罩/焦点)由宿主 Modal 提供(见
 * preferences-dialog.tsx):图表根开了 container-type,它会让根成为 fixed 后代的
 * 包含块,留在那里就只盖住侧栏。
 *
 * 尺寸不写视口 media query:面板宽度用 min() 直接跟着视口算,与「侧栏多宽」无关。
 */
/*
 * 宿主 0.3.0 起 ui-primitives 是立即动态插件，Modal 的 .dialog 样式晚于本插件注入；
 * 同一个元素上的单类选择器会被它的 width/gap/padding 覆盖。重复类名抬高权重。
 */
.dsh-invest-dialog.dsh-invest-dialog {
  container: dsh-invest-dialog / inline-size;
  display: flex;
  flex-direction: column;
  gap: 0;
  /*
   * 宿主 Modal 的卡片是半透明的玻璃面。设置对话框现在也会叠在创建向导上打开,
   * 半透明会把下面的向导透出来 —— 设置是新的前台,必须是不透明的。
   */
  background: var(--dsw-alias-bg-layer-1, #fff);
  width: min(720px, 100%);
  height: min(560px, 100%);
  max-height: 100%;
  min-height: 0;
  padding: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 13px;
  line-height: 1.55;
}

.dsh-invest-dialog-layout {
  display: flex;
  flex: 1;
  min-height: 0;
}

.dsh-invest-dialog-sidebar {
  display: flex;
  flex-direction: column;
  flex: none;
  width: 168px;
  min-height: 0;
  padding: 14px 10px;
  border-right: 1px solid var(--dsw-alias-border-l2, currentColor);
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-dialog-tabs {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  gap: 2px;
  overflow-y: auto;
}

.dsh-invest-dialog-tab {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  min-height: 34px;
  padding: 6px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 12.5px;
  line-height: 1.4;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-dialog-tab:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-dialog-tab[data-active="true"] {
  background: var(--dsw-alias-button-ghost-active-fill, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, inherit);
  font-weight: 600;
  box-shadow: inset 2px 0 0 var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-dialog-tab:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 1px;
}

.dsh-invest-dialog-tab-icon {
  flex: none;
  opacity: 0.78;
}

.dsh-invest-dialog-main {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  position: relative;
}

/*
 * 页面栏。桌面上它只装右上角那颗关闭按钮(标题与返回是手机版才显示的,这里藏起来),
 * 位置与原来绝对定位的关闭按钮一致,所以桌面版看起来没有变;窄容器里它变成整条
 * 返回 / 分区名 / 关闭 —— 见下面的容器查询。
 */
.dsh-invest-dialog-head {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 8px;
}

.dsh-invest-dialog-head-title,
.dsh-invest-dialog-back,
.dsh-invest-dialog-tab-chevron {
  display: none;
}

.dsh-invest-dialog-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: pointer;
}

.dsh-invest-dialog-close:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-dialog-close:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
}

.dsh-invest-dialog-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 22px 26px 24px;
}

.dsh-invest-dialog-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.dsh-invest-dialog-section-head {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-bottom: 2px;
  padding-right: 24px;
}

.dsh-invest-dialog-section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  line-height: 1.35;
}

.dsh-invest-dialog-section-desc {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-dialog-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-dialog-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  cursor: pointer;
}

.dsh-invest-dialog-toggle-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-dialog-toggle-title {
  font-size: 12.5px;
  font-weight: 600;
}

.dsh-invest-dialog-toggle-desc {
  font-size: 11px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-dialog-switch {
  appearance: none;
  -webkit-appearance: none;
  position: relative;
  flex: none;
  width: 34px;
  height: 20px;
  margin: 0;
  border: 0;
  border-radius: 999px;
  background: var(--dsw-alias-border-l2, #999);
  cursor: pointer;
}

.dsh-invest-dialog-switch::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.24);
}

.dsh-invest-dialog-switch:checked {
  background: var(--dsw-alias-button-primary-fill, #4d6bfe);
}

.dsh-invest-dialog-switch:checked::after {
  transform: translateX(14px);
}

.dsh-invest-dialog-switch:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 2px;
}

.dsh-invest-dialog-provider-switch {
  width: 30px;
  height: 18px;
}

.dsh-invest-dialog-provider-switch::after {
  width: 14px;
  height: 14px;
}

.dsh-invest-dialog-provider-switch:checked::after {
  transform: translateX(12px);
}

.dsh-invest-dialog-note-card {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border: 1px dashed var(--dsw-alias-border-l2, currentColor);
  border-radius: 9px;
}

.dsh-invest-dialog-note-title {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-dialog-plugin {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 11px 12px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-dialog-list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 2px;
  font-size: 12px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-dialog-count {
  min-width: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 10.5px;
  line-height: 18px;
  text-align: center;
}

.dsh-invest-dialog-provider {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-dialog-provider[data-active="true"] {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  box-shadow: 0 0 0 1px var(--dsw-alias-brand-primary, transparent);
}

.dsh-invest-dialog-provider-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.dsh-invest-dialog-provider-name {
  font-size: 12.5px;
  font-weight: 600;
}

.dsh-invest-dialog-provider-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}

.dsh-invest-dialog-provider-proxy {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr);
  gap: 10px;
  padding-top: 2px;
  border-top: 1px dashed var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-dialog-provider-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr);
  gap: 10px;
}

.dsh-invest-dialog-state {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 40px 28px;
}

.dsh-invest-dialog-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-dialog-input {
  min-width: 0;
  height: 30px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
  line-height: 1.4;
  padding: 0 8px;
}

.dsh-invest-dialog-input:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.dsh-invest-dialog-input:focus-visible {
  outline: none;
  border-color: var(--dsw-alias-brand-primary, currentColor);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, transparent);
}

.dsh-invest-dialog-check {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-dialog-hint {
  margin: 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-dialog-error {
  margin: 0;
  font-size: 11.5px;
  color: var(--dsw-alias-state-error-primary, inherit);
  overflow-wrap: anywhere;
}

.dsh-invest-dialog-provider-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  color: var(--dsw-alias-label-tertiary, inherit);
  white-space: nowrap;
}

.dsh-invest-dialog-kind {
  flex: none;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 999px;
  font-size: 9.5px;
  line-height: 16px;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-dialog-remove {
  flex: none;
  height: 24px;
  padding: 0 9px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: transparent;
  font: inherit;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}

.dsh-invest-dialog-remove { /* dup-ok: 基础盒模型来自上面同组，这里只补危险色 */
  color: var(--dsw-alias-state-error-primary, inherit);
}

.dsh-invest-dialog-remove:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}

.dsh-invest-dialog-remove:focus-visible,
.dsh-invest-dialog-button:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 1px;
}

.dsh-invest-dialog-add {
  display: flex;
  flex-direction: column;
  gap: 9px;
  margin-top: 2px;
  padding: 14px;
  border: 1px dashed var(--dsw-alias-border-l2, currentColor);
  border-radius: 10px;
}

.dsh-invest-dialog-subtitle {
  margin: 0;
  font-size: 12.5px;
  font-weight: 650;
}

.dsh-invest-dialog-actions {
  display: flex;
  gap: 8px;
}

.dsh-invest-dialog-meta {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 4px 0;
  font-size: 12px;
}

.dsh-invest-dialog-meta-row {
  display: grid;
  grid-template-columns: 92px minmax(0, 1fr);
  gap: 10px;
  padding: 5px 0;
  border-bottom: 1px solid var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-dialog-meta-row:last-child {
  border-bottom: 0;
}

.dsh-invest-dialog-meta-row dt {
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-dialog-meta-row dd {
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
}

.dsh-invest-dialog-hero {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 12px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-dialog-hero-mark {
  display: grid;
  place-items: center;
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--dsw-alias-button-primary-fill, #4d6bfe);
  color: var(--dsw-alias-label-primary-foreground, #fff);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
}

.dsh-invest-dialog-hero-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-dialog-hero-name {
  font-size: 14px;
  font-weight: 650;
}

.dsh-invest-dialog-hero-version {
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-dialog-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin: 0;
  padding: 8px 0 2px;
  font-size: 11.5px;
}

.dsh-invest-dialog-link {
  color: var(--dsw-alias-brand-primary, inherit);
  text-decoration: none;
}

.dsh-invest-dialog-link:hover {
  text-decoration: underline;
}

.dsh-invest-dialog-channel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 10px;
}

.dsh-invest-dialog-channel-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-dialog-channel-title {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-dialog-update {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 10px;
}

.dsh-invest-dialog-update-confirm {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-invest-dialog-footer {
  display: flex;
  justify-content: flex-end;
  flex: none;
  gap: 8px;
  padding: 10px 16px;
  border-top: 1px solid var(--dsw-alias-border-l2, currentColor);
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-dialog-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  padding: 0 14px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
  line-height: 1.25;
  cursor: pointer;
}

.dsh-invest-dialog-button > svg {
  flex: none;
  display: block;
}

.dsh-invest-dialog-button:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}

.dsh-invest-dialog-button:disabled {
  opacity: 0.55;
  cursor: default;
}

.dsh-invest-dialog-primary {
  border-color: var(--dsw-alias-button-primary-fill, currentColor);
  background: var(--dsw-alias-button-primary-fill, transparent);
  color: var(--dsw-alias-label-primary-foreground, inherit);
}

.dsh-invest-dialog-primary:hover {
  background: var(--dsw-alias-button-primary-hover, transparent);
}

@container dsh-invest-dialog (max-width: 620px) {
  .dsh-invest-dialog-sidebar {
    width: 148px;
    padding: 12px 8px;
  }

  .dsh-invest-dialog-body {
    padding: 18px;
  }

  .dsh-invest-dialog-provider-fields,
  .dsh-invest-dialog-provider-proxy {
    grid-template-columns: minmax(0, 1fr);
  }
}

/*
 * 触屏上的输入框字号必须 ≥16px:iOS Safari 聚焦更小的输入框时会把整页放大,
 * 而放大之后没有任何 JS 能还原。
 *
 * 这一条**故意**用 media query:它问的是「有没有精确指针」,与面板多宽无关 ——
 * 手机横屏时卡片仍有 720px 宽,容器查询覆盖不到,输入框照样会被放大。布局断点
 * 仍然一律走容器查询(见 tests/client/styles.spec.ts 的同名判据)。
 *
 * 位置在窄容器块**之前**:两块的权重相同,竖屏手机上要由后面那块把行高抬到 48px。
 */
@media (pointer: coarse) {
  .dsh-invest-dialog-input {
    height: 40px;
    font-size: 16px;
  }

  /* 触控目标 ≥40px:页签、按钮、开关、行内删除。 */
  .dsh-invest-dialog-tab {
    min-height: 40px;
  }

  .dsh-invest-dialog-button {
    height: 40px;
  }

  .dsh-invest-dialog-switch,
  .dsh-invest-dialog-provider-switch {
    width: 40px;
    height: 24px;
  }

  .dsh-invest-dialog-switch::after,
  .dsh-invest-dialog-provider-switch::after {
    width: 20px;
    height: 20px;
  }

  .dsh-invest-dialog-switch:checked::after,
  .dsh-invest-dialog-provider-switch:checked::after {
    transform: translateX(16px);
  }

  .dsh-invest-dialog-remove {
    height: 32px;
  }
}

/*
 * 手机:对话框改成两级页面 —— 先是分区列表,点进去才是那个分区的内容。
 *
 * 判据是**卡片自己的宽度**:342px 的卡片里塞 148px 的侧栏,正文只剩十来个字宽,
 * 说明文字会被折成竖条、输入框窄到看不见自己的值。列表与内容分两页画之后,
 * 正文拿回整张卡片的宽度。data-view 由 preferences-dialog.tsx 维护;桌面端这两个
 * 属性不产生任何效果(下面的规则都在容器查询里)。
 *
 * 容器查询不能作用于容器自己,所以卡片本身的宽高仍由上面那条基础规则决定。
 */
@container dsh-invest-dialog (max-width: 560px) {
  .dsh-invest-dialog-head {
    position: static;
    flex: none;
    min-height: 52px;
    padding: 4px 8px;
    border-bottom: 1px solid var(--dsw-alias-border-l2, currentColor);
    background: var(--dsw-alias-bg-layer-1, #fff);
  }

  .dsh-invest-dialog-back {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 40px;
    height: 40px;
    padding: 0;
    border: 0;
    border-radius: 10px;
    background: transparent;
    color: var(--dsw-alias-label-primary, inherit);
    cursor: pointer;
  }

  .dsh-invest-dialog-back:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  }

  .dsh-invest-dialog-back:focus-visible {
    outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
    outline-offset: 1px;
  }

  .dsh-invest-dialog-head-title {
    display: block;
    flex: 1;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    font-size: 16px;
    font-weight: 600;
    line-height: 1.3;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dsh-invest-dialog-close {
    width: 40px;
    height: 40px;
    border-radius: 10px;
  }

  .dsh-invest-dialog-layout {
    flex-direction: column;
  }

  /* 两级页面:列表页不画内容页,内容页不画列表。 */
  .dsh-invest-dialog-layout[data-view="index"] .dsh-invest-dialog-main,
  .dsh-invest-dialog-layout[data-view="panel"] .dsh-invest-dialog-sidebar {
    display: none;
  }

  .dsh-invest-dialog-sidebar {
    flex: 1;
    width: auto;
    padding: 10px 12px;
    border-right: 0;
    background: var(--dsw-alias-bg-layer-1, #fff);
  }

  .dsh-invest-dialog-tabs {
    flex: 1;
    gap: 2px;
  }

  .dsh-invest-dialog-tab {
    gap: 12px;
    min-height: 48px;
    padding: 10px 12px;
    border-radius: 10px;
    font-size: 14px;
  }

  /* 列表行不用桌面那条左侧色条:背景 + 粗体已经说明「当前分区」。 */
  .dsh-invest-dialog-tab[data-active="true"] {
    box-shadow: none;
  }

  .dsh-invest-dialog-tab-icon {
    width: 18px;
    height: 18px;
    opacity: 0.85;
  }

  .dsh-invest-dialog-tab-chevron {
    display: block;
    flex: none;
    margin-left: auto;
    opacity: 0.45;
  }

  .dsh-invest-dialog-body {
    padding: 16px 14px 22px;
  }

  /* 分区名已经在页面栏里,内容页只留那行说明,免得同一个标题被念两遍。 */
  .dsh-invest-dialog-section-head {
    padding-right: 0;
  }

  .dsh-invest-dialog-section-title {
    display: none;
  }

  .dsh-invest-dialog-state {
    padding: 28px 16px;
  }

  .dsh-invest-dialog-footer {
    gap: 10px;
    padding: 10px 14px max(10px, env(safe-area-inset-bottom));
  }

  .dsh-invest-dialog-footer .dsh-invest-dialog-button {
    flex: 1;
    height: 40px;
    font-size: 14px;
  }

  .dsh-invest-dialog-button {
    height: 40px;
    font-size: 14px;
  }

  .dsh-invest-dialog-remove {
    height: 32px;
  }

  .dsh-invest-dialog-input {
    height: 40px;
    padding: 0 10px;
    border-radius: 8px;
    font-size: 16px;
  }

  .dsh-invest-dialog-switch {
    width: 40px;
    height: 24px;
  }

  .dsh-invest-dialog-switch::after {
    width: 20px;
    height: 20px;
  }

  .dsh-invest-dialog-switch:checked::after {
    transform: translateX(16px);
  }

  .dsh-invest-dialog-provider-switch {
    width: 40px;
    height: 24px;
  }

  .dsh-invest-dialog-provider-switch::after {
    width: 20px;
    height: 20px;
  }

  .dsh-invest-dialog-provider-switch:checked::after {
    transform: translateX(16px);
  }

  .dsh-invest-dialog-meta-row {
    grid-template-columns: 84px minmax(0, 1fr);
  }

  /* 端点/模板这类长串不能再 nowrap:窄屏上会把整页撑出去。 */
  .dsh-invest-dialog-provider-code {
    white-space: normal;
    overflow-wrap: anywhere;
  }
}

@container dsh-invest-chart (max-width: 420px) {
  .dsh-invest-chart-tabs-header {
    gap: 2px;
    padding: 4px 6px 0;
  }
  .dsh-invest-chart-empty {
    padding: 8px;
  }

  /*
   * 布局弹层不再贴着 topbar 触发点(手机上没有 topbar):左右贴边、占满整宽,
   * 高度让给底栏。内联坐标在 chart-page 里被清掉,这里才生效。
   */
  .dsh-invest-layout-popover {
    left: 8px;
    right: 8px;
    top: 48px;
    width: auto;
    /* 底栏(53px)+ 间距:弹层不许盖住布局入口自己。 */
    max-height: calc(100% - 130px);
  }

  .dsh-invest-layout-subtitle {
    font-size: 10.5px;
  }

  .dsh-invest-layout-custom-count {
    font-size: 11px;
  }

  .dsh-invest-layout-sync-row {
    font-size: 12px;
  }

  .dsh-invest-layout-custom-button {
    height: 36px;
    padding: 0 12px;
    font-size: 12px;
  }
}

@container dsh-invest-chart (min-width: 640px) {
  .dsh-invest-ext-replay-picker {
    top: 48px;
  }
}





.dsh-invest-session-trigger-form {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.dsh-invest-session-trigger-form input,
.dsh-invest-session-trigger-form select {
  min-width: 0;
  flex: 1;
  height: 24px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 4px;
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 10px;
}

.dsh-invest-session-trigger-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.dsh-invest-session-page {
  display: grid;
  gap: 8px;
  min-width: 0;
  color: var(--dsw-alias-label-primary, inherit);
}

/* 卡片里的小图标按钮:方形、无底色,和文本路径同一行。 */
.dsh-invest-session-card .dsh-invest-session-icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  min-height: 22px;
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
}

.dsh-invest-session-card .dsh-invest-session-icon-button:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
}

/*
 * 文件名是一个动作,不是一行标签:用按钮拿焦点与键盘回车,样式上仍像文本。
 * 覆盖卡片按钮的通用内边距/边框,否则它会变成一个表单按钮。
 */
.dsh-invest-session-card .dsh-invest-session-file-link {
  display: inline;
  min-height: 0;
  padding: 0;
  border: 0;
  background: none;
  color: var(--dsw-alias-label-primary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9.5px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-session-card .dsh-invest-session-file-link:hover {
  background: none;
  color: var(--dsw-alias-brand-text, var(--dsw-alias-label-secondary, inherit));
  text-decoration: underline;
}

.dsh-invest-session-files-jump {
  margin-left: auto;
  min-width: 0;
  width: 120px;
  height: 22px;
  box-sizing: border-box;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 4px;
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 9.5px;
}

.dsh-invest-session-controls {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-self: center;
  gap: 6px;
  margin-left: auto;
}

.dsh-invest-session-controls button,
.dsh-invest-session-card button {
  min-height: 25px;
  padding: 0 9px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.dsh-invest-session-controls button:hover,
.dsh-invest-session-card button:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
}

.dsh-invest-session-controls button:disabled,
.dsh-invest-session-card button:disabled {
  opacity: 0.45;
  cursor: default;
}

/*
 * 停止/开始是这张卡里**唯一**的动作:它比普通按钮大一号,并且常驻主题色 ——
 * 红色不是「已经出事了」,它本身就是那个动作。
 */
.dsh-invest-session-controls .dsh-invest-session-stop,
.dsh-invest-session-controls .dsh-invest-session-start {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 30px;
  padding: 0 14px;
  border-radius: 6px;
  /* 成功色背景必须写在这里（0,2,0）：裸 .dsh-invest-session-start 会被
     .dsh-invest-session-controls button 的白色背景覆盖，白字白底看起来是个空盒子。 */
  background: var(--dsw-alias-state-success-primary, #067647);
  color: #fff;
  font-size: 11px;
  font-weight: 600;
}

.dsh-invest-session-controls .dsh-invest-session-stop {
  border-color: var(--dsw-alias-state-error-primary, #b42318);
  background: var(--dsw-alias-state-error-primary, #b42318);
}

.dsh-invest-session-start { /* dup-ok: 只补主题色,尺寸在上一组共享 */
  border-color: var(--dsw-alias-state-success-primary, #067647);
  background: var(--dsw-alias-state-success-primary, #067647);
}

.dsh-invest-session-controls .dsh-invest-session-stop:hover {
  background: var(--dsw-alias-state-error-primary, #b42318);
  filter: brightness(1.08);
}

.dsh-invest-session-controls .dsh-invest-session-start:hover {
  background: var(--dsw-alias-state-success-primary, #067647);
  filter: brightness(1.08);
}

.dsh-invest-session-controls button.is-danger {
  border-color: var(--dsw-alias-state-error-primary, #b42318);
  color: var(--dsw-alias-state-error-primary, #b42318);
}

/* 四张 KPI:标签(带图标)/ 数值 / 同源附加信息。 */
.dsh-invest-session-account-bar {
  display: flex;
  align-items: center;
  min-width: 0;
  padding: 3px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-session-account-trigger {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  min-width: 0;
  min-height: 28px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  text-align: left;
}

.dsh-invest-session-account-trigger:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
}

.dsh-invest-session-account-trigger:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, #2962ff);
  outline-offset: 1px;
}

.dsh-invest-session-account-trigger > svg:first-child {
  flex: none;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-session-account-trigger > svg:last-child {
  flex: none;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-session-account-trigger-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-session-account-menu {
  min-width: 292px;
  max-width: min(360px, calc(100vw - 24px));
  padding: 4px;
}

.dsh-invest-session-account-option {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
}

.dsh-invest-session-account-option-icon {
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-brand-text, var(--dsw-alias-label-secondary, inherit));
}

.dsh-invest-session-account-option-copy {
  display: grid;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-session-account-option-copy strong {
  overflow: hidden;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 11.5px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-session-account-option-copy small {
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-session-account-option-pnl {
  display: grid;
  gap: 1px;
  justify-items: end;
  min-width: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.dsh-invest-session-account-option-pnl strong {
  font-size: 11px;
  font-weight: 500;
}

.dsh-invest-session-account-option-pnl small {
  font-size: 10px;
}

.dsh-invest-session-account-option-pnl[data-tone='up'] {
  color: var(--dsh-invest-up, #f6465d);
}

.dsh-invest-session-account-option-pnl[data-tone='down'] {
  color: var(--dsh-invest-down, #0ecb81);
}

.dsh-invest-session-account-option[data-current='true'] .dsh-invest-session-account-option-copy strong {
  color: var(--dsw-alias-brand-text, var(--dsw-alias-label-primary, inherit));
}

.dsh-invest-session-kpis {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.dsh-invest-session-kpi {
  display: grid;
  grid-template-rows: auto auto auto;
  gap: 3px;
  min-width: 0;
  padding: 8px 9px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-session-kpi-head {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-session-kpi-icon {
  display: inline-flex;
  flex: none;
}

.dsh-invest-session-kpi-label {
  min-width: 0;
  overflow: hidden;
  font-size: 9px;
  letter-spacing: 0.02em;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}

.dsh-invest-session-kpi-dot {
  width: 5px;
  height: 5px;
  flex: none;
  margin-left: auto;
  border-radius: 50%;
  background: var(--dsw-alias-label-tertiary, currentColor);
}

.dsh-invest-session-kpi-dot[data-tone='up'] {
  background: var(--dsh-invest-up, #f6465d);
}

.dsh-invest-session-kpi-dot[data-tone='down'] {
  background: var(--dsh-invest-down, #0ecb81);
}

.dsh-invest-session-kpi-value {
  overflow: hidden;
  font-size: 17px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-session-kpi-sub {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-session-kpi-value[data-tone='up'],
.dsh-invest-session-table [data-tone='up'] {
  color: var(--dsh-invest-up, #f6465d);
}

.dsh-invest-session-kpi-value[data-tone='down'],
.dsh-invest-session-table [data-tone='down'] {
  color: var(--dsh-invest-down, #0ecb81);
}

/*
 * 颜色跟数字走,不只跟数值走:图标与第三行和数值同色,标签保持灰色 —— 一片
 * 全绿的标签会让「哪一行是数字」消失。
 */
.dsh-invest-session-kpi[data-tone='up'] .dsh-invest-session-kpi-icon {
  color: var(--dsh-invest-up, #f6465d);
}

.dsh-invest-session-kpi[data-tone='down'] .dsh-invest-session-kpi-icon {
  color: var(--dsh-invest-down, #0ecb81);
}

.dsh-invest-session-kpi-sub[data-tone='up'] {
  color: var(--dsh-invest-up, #f6465d);
}

.dsh-invest-session-kpi-sub[data-tone='down'] {
  color: var(--dsh-invest-down, #0ecb81);
}

/*
 * 账户市值卡：标题行 → 大数字 + 区间变化 → 曲线 → 四个事实。
 * 曲线高度固定：Vela 需要容器有确定高度，否则第一帧量到 0。
 */
.dsh-invest-session-equity {
  display: grid;
  gap: 0;
  padding: 0;
  overflow: hidden;
  border-radius: 14px;
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-session-equity-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 11px 14px 7px;
}

.dsh-invest-session-equity-heading {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.dsh-invest-session-equity-heading h3 {
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.01em;
}

/* 状态点：实时才会呼吸；其余状态只换颜色，别让待更新的卡片看起来还在动。 */
.dsh-invest-session-equity-status {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 5px;
  height: 18px;
  padding: 0 7px;
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 10%, transparent);
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9.5px;
  line-height: 1;
  white-space: nowrap;
}

.dsh-invest-session-equity-status i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.dsh-invest-session-equity-status[data-state='live'] {
  color: var(--dsw-alias-state-success-primary, #2da44e);
}

.dsh-invest-session-equity-status[data-state='live'] i {
  box-shadow: 0 0 0 3px color-mix(in srgb, currentColor 16%, transparent);
  animation: dsh-invest-equity-pulse 2.4s ease-in-out infinite;
}

.dsh-invest-session-equity-status[data-state='stale'] {
  color: var(--dsw-alias-state-warn-primary, #b7791f);
}

.dsh-invest-session-equity-status[data-state='failed'] {
  color: var(--dsw-alias-state-error-primary, #b42318);
}

@keyframes dsh-invest-equity-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.45; }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-session-equity-status[data-state='live'] i { animation: none; }
}

.dsh-invest-session-equity-backfill {
  flex: none;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9px;
  white-space: nowrap;
}

.dsh-invest-session-equity-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
  margin-left: auto;
  min-width: 0;
}

/* 账户筛选：宿主 Menu 的触发器，跟旁边的区间按钮是同一档高度。 */
.dsh-invest-session-equity-account {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 140px;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
  cursor: pointer;
}

.dsh-invest-session-equity-account span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-session-equity-account:hover {
  border-color: var(--dsw-alias-border-l3, currentColor);
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-session-equity-range {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  padding: 2px;
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.08));
}

.dsh-invest-session-equity-range button {
  height: 20px;
  padding: 0 7px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9.5px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-session-equity-range button:hover {
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-session-equity-range button[data-active='true'] {
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.dsh-invest-session-equity-fit {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: pointer;
}

.dsh-invest-session-equity-fit:hover {
  border-color: var(--dsw-alias-border-l2, currentColor);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-session-equity-hero {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 9px;
  padding: 0 14px 9px;
}

.dsh-invest-session-equity-latest {
  color: var(--dsw-alias-label-primary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 29px;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  letter-spacing: -0.02em;
  line-height: 1.1;
}

.dsh-invest-session-equity-delta {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 10%, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
}

.dsh-invest-session-equity-delta small {
  font-size: 10px;
  opacity: 0.75;
}

.dsh-invest-session-equity-delta[data-tone='up'] {
  color: var(--dsh-invest-up, #f6465d);
}

.dsh-invest-session-equity-delta[data-tone='down'] {
  color: var(--dsh-invest-down, #0ecb81);
}

.dsh-invest-session-equity-updated {
  margin-left: auto;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9.5px;
  white-space: nowrap;
}

.dsh-invest-session-equity-plot {
  padding: 0 4px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.12));
}

.dsh-invest-session-equity-canvas {
  width: 100%;
  height: 196px;
  min-width: 0;
  overflow: hidden;
}

.dsh-invest-session-equity-notice {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 20px 14px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 10.5px;
}

.dsh-invest-session-equity-notice button {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 9.5px;
  cursor: pointer;
}

/* 事实条：四个等宽格，格间用发丝线分隔；窄栏折成两行。 */
.dsh-invest-session-equity-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 3px 12px;
  padding: 7px 14px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9.5px;
}

.dsh-invest-session-equity-legend span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.dsh-invest-session-equity-legend i {
  flex: none;
  width: 10px;
  height: 2px;
  border-radius: 1px;
}

.dsh-invest-session-equity-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.12));
}

.dsh-invest-session-equity-stat {
  display: grid;
  gap: 2px;
  min-width: 0;
  padding: 8px 14px 9px;
}

.dsh-invest-session-equity-stat + .dsh-invest-session-equity-stat {
  border-left: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.12));
}

.dsh-invest-session-equity-stat span {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-session-equity-stat b {
  overflow: hidden;
  color: var(--dsw-alias-label-primary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@container (max-width: 520px) {
  .dsh-invest-session-equity-head { padding: 10px 12px 6px; }
  .dsh-invest-session-equity-hero { padding: 0 12px 8px; }
  .dsh-invest-session-equity-latest { font-size: 25px; }
  .dsh-invest-session-equity-updated { flex: 1 1 100%; margin-left: 0; }
  .dsh-invest-session-equity-tools { gap: 5px; }
  .dsh-invest-session-equity-canvas { height: 164px; }
  .dsh-invest-session-equity-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .dsh-invest-session-equity-stat { padding: 7px 12px 8px; }
  .dsh-invest-session-equity-stat:nth-child(odd) { border-left: 0; }
  .dsh-invest-session-equity-stat:nth-child(n + 3) {
    border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.12));
  }
}

.dsh-invest-session-columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(240px, 0.85fr);
  gap: 8px;
  align-items: start;
}

.dsh-invest-session-main,
.dsh-invest-session-side {
  display: grid;
  gap: 7px;
  min-width: 0;
}

.dsh-invest-session-card {
  display: grid;
  gap: 6px;
  min-width: 0;
  margin: 0;
  padding: 9px 10px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 13px;
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-session-card h3 {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
}

.dsh-invest-session-card-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-session-card-count {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9.5px;
}

/* 卡头右侧的动作组:计数留在标题旁,动作贴右,与列表页工具条同一套读法。 */
.dsh-invest-session-card-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}

.dsh-invest-session-card-actions button.is-danger {
  border-color: var(--dsw-alias-state-error-primary, #b42318);
  color: var(--dsw-alias-state-error-primary, #b42318);
}

.dsh-invest-session-card label {
  display: grid;
  gap: 2px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9px;
}

.dsh-invest-session-card input,
.dsh-invest-session-card select {
  min-width: 0;
  height: 24px;
  box-sizing: border-box;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 4px;
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 10px;
}

.dsh-invest-session-order-row {
  display: flex;
  gap: 5px;
  min-width: 0;
}

.dsh-invest-session-order-row label {
  flex: 1;
  min-width: 0;
}

.dsh-invest-session-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 10px;
}

.dsh-invest-session-table th {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9px;
  font-weight: 500;
  text-align: left;
}

.dsh-invest-session-table th,
.dsh-invest-session-table td {
  padding: 4px 5px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, currentColor);
}

/*
 * 持仓表七列都 nowrap,所以卡片里必须有一层可横向滚动的容器。
 * 没有它,窄侧栏下表格要么撑破卡片,要么把 Notional 挤到看不见 ——
 * 而这一列的数值是用户在平仓前要核对的。
 */
.dsh-invest-session-table-wrap {
  min-width: 0;
  overflow-x: auto;
}

/* 持仓七列:Side 是方向标签,空头用错误色(表示「反向敞口」)。 */
.dsh-invest-position-table td {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-position-side {
  display: inline-flex;
  align-items: center;
  padding: 1px 5px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 4px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 9px;
}

.dsh-invest-position-side[data-side='long'] {
  border-color: var(--dsw-alias-state-success-secondary, currentColor);
  color: var(--dsw-alias-state-success-primary, #067647);
}

.dsh-invest-position-side[data-side='short'] {
  border-color: var(--dsw-alias-state-error-secondary, currentColor);
  color: var(--dsw-alias-state-error-primary, #b42318);
}

.dsh-invest-session-list {
  display: grid;
  gap: 3px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-session-list li {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 10px;
}

.dsh-invest-session-tabs {
  display: flex;
  gap: 3px;
}

.dsh-invest-session-feed-panel {
  min-width: 0;
}

.dsh-invest-session-tabs button {
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-session-tabs button[aria-selected='true'] {
  background: var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-session-tab-count {
  margin-left: 4px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9px;
}

/* 四个页签的面板:同一位置换内容,卡片本身不重画。 */
.dsh-invest-session-panel {
  display: grid;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-session-list-time {
  flex: none;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9.5px;
}

.dsh-invest-session-list-main {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

/* 记录流:页签与 LIVE 同排,LIVE 贴右。 */
.dsh-invest-session-feed-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-session-feed-live {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  color: var(--dsw-alias-state-success-primary, #067647);
  font-size: 8.5px;
  letter-spacing: 0.04em;
}

.dsh-invest-session-feed-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.dsh-invest-decision-feed {
  display: grid;
  gap: 5px;
  max-height: 360px;
  overflow-y: auto;
  overscroll-behavior: contain;
  margin: 0;
  padding: 0;
  list-style: none;
}

/*
 * 决策帖:头像 + 正文两栏。正文里「理由」在上、操作卡在下、动作在最后 ——
 * 这是信息流的阅读顺序(输入 38),不是表格行。
 */
.dsh-invest-decision-post {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  gap: 6px;
  min-width: 0;
  padding: 7px 0;
  border-bottom: 1px solid var(--dsw-alias-border-l2, currentColor);
  font-size: 10px;
}

.dsh-invest-decision-post:last-child {
  border-bottom: 0;
}

.dsh-invest-decision-avatar {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 50%;
  color: var(--dsw-alias-label-secondary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 8px;
  font-weight: 650;
}

.dsh-invest-decision-avatar[data-author='agent'] {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  color: var(--dsw-alias-brand-primary, inherit);
}

.dsh-invest-decision-avatar[data-author='you'] {
  border-color: var(--dsw-alias-state-warn-secondary, currentColor);
  color: var(--dsw-alias-state-warn-primary, inherit);
}

.dsh-invest-decision-body {
  display: grid;
  gap: 4px;
  min-width: 0;
}

.dsh-invest-decision-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-decision-head strong {
  font-size: 10px;
  font-weight: 600;
}

.dsh-invest-decision-time {
  margin-left: auto;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9.5px;
}

.dsh-invest-decision-text {
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.dsh-invest-decision-ticket {
  display: grid;
  gap: 5px;
  min-width: 0;
  padding: 6px 7px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-decision-ticket-head {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  font-size: 9.5px;
}

.dsh-invest-decision-side {
  padding: 0 5px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 4px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 8.5px;
  font-weight: 600;
}

.dsh-invest-decision-side[data-side='buy'] {
  border-color: var(--dsw-alias-state-success-secondary, currentColor);
  color: var(--dsw-alias-state-success-primary, #067647);
}

.dsh-invest-decision-side[data-side='sell'] {
  border-color: var(--dsw-alias-state-error-secondary, currentColor);
  color: var(--dsw-alias-state-error-primary, #b42318);
}

.dsh-invest-decision-symbol {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9px;
}

.dsh-invest-decision-status {
  margin-left: auto;
  padding: 0 5px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 4px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 8.5px;
  white-space: nowrap;
}

/* 开仓/平仓是比 side 更强的一层语义:side 说买卖,它说这笔在账本里的作用。 */
.dsh-invest-decision-role {
  flex: none;
  padding: 0 5px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 4px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 8.5px;
  white-space: nowrap;
}

.dsh-invest-decision-role[data-role='open'] {
  border-color: var(--dsw-alias-state-success-secondary, currentColor);
  color: var(--dsw-alias-state-success-primary, #067647);
}

.dsh-invest-decision-role[data-role='close'] {
  border-color: var(--dsw-alias-state-error-secondary, currentColor);
  color: var(--dsw-alias-state-error-primary, #b42318);
}

/* 成交比例条:委托与成交的差要能一眼看出来,而不是只有一个百分比数字。 */
.dsh-invest-decision-fill {
  position: relative;
  height: 4px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.18));
}

.dsh-invest-decision-fill-bar {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: var(--dsw-alias-state-success-primary, #067647);
  transition: width 120ms linear;
}

.dsh-invest-decision-fill[data-state='partial'] .dsh-invest-decision-fill-bar {
  background: var(--dsw-alias-state-warn-primary, #b54708);
}

.dsh-invest-decision-fill[data-state='none'] .dsh-invest-decision-fill-bar {
  background: var(--dsw-alias-label-tertiary, currentColor);
}

/* agent 的退出计划:和理由分开一行,但仍然是正文的一部分。 */
.dsh-invest-decision-plan {
  display: grid;
  gap: 1px;
  padding: 4px 7px;
  border-left: 2px solid var(--dsw-alias-border-l2, currentColor);
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
  line-height: 1.5;
}

.dsh-invest-decision-plan-label {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 8.5px;
  text-transform: uppercase;
}

.dsh-invest-decision-plan p {
  margin: 0;
  overflow-wrap: anywhere;
}

.dsh-invest-decision-missing {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-style: italic;
}

.dsh-invest-decision-rows {
  display: grid;
  gap: 2px;
  margin: 0;
}

.dsh-invest-decision-rows > div {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}

.dsh-invest-decision-rows dt {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9px;
}

.dsh-invest-decision-rows dd {
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9px;
}

.dsh-invest-decision-rows dd[data-tone='up'] {
  color: var(--dsh-invest-up, #f6465d);
}

.dsh-invest-decision-rows dd[data-tone='down'] {
  color: var(--dsh-invest-down, #0ecb81);
}

.dsh-invest-decision-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  min-width: 0;
}

.dsh-invest-decision-action {
  min-height: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  font: inherit;
  font-size: 9px;
}

.dsh-invest-decision-action:hover {
  color: var(--dsw-alias-label-secondary, inherit);
  background: transparent;
}

.dsh-invest-decision-notify {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9px;
}

/* 日志页签:时间 / 主文 / kind,三列一行。 */
.dsh-invest-trade-log-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: start;
  gap: 6px;
  min-width: 0;
  padding: 5px 0;
  border-bottom: 1px solid var(--dsw-alias-border-l2, currentColor);
  font-size: 10px;
}

.dsh-invest-trade-log-row:last-child {
  border-bottom: 0;
}

.dsh-invest-trade-log-time,
.dsh-invest-trade-log-kind {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 8.5px;
  white-space: nowrap;
}

.dsh-invest-trade-log-main {
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--dsw-alias-label-secondary, inherit);
}

/* 记录流右上角:刷新(仅活动页签)与 LIVE 共处一端。 */
.dsh-invest-session-feed-tail {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}

.dsh-invest-session-feed-refresh {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: pointer;
}

.dsh-invest-session-feed-refresh:hover {
  background: var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
}

/* 活动页签:时间 / 类型(#seq) / 明细,三列一行。 */
.dsh-invest-session-activity-row {
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr);
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  padding: 5px 0;
  border-bottom: 1px solid var(--dsw-alias-border-l2, currentColor);
  font-size: 10px;
}

.dsh-invest-session-activity-row:last-child {
  border-bottom: 0;
}

.dsh-invest-session-activity-time {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 8.5px;
  white-space: nowrap;
}

.dsh-invest-session-activity-type {
  color: var(--dsw-alias-label-secondary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 8.5px;
  white-space: nowrap;
}

.dsh-invest-session-activity-main {
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-session-files-error {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

/*
 * Executor Session 页的两栏只在**真正宽**的面板里出现。
 *
 * 默认右侧栏约 650px 宽:按「330 左栏 + 250 右栏」切两栏时,持仓表、四个明细
 * 页签和决策卡会一起被挤坏(表格要横向滚动、页签文字竖排、身份条标签换行)。
 * 单列时右栏落到左栏下方,阅读顺序仍是「先看账户事实,再看决策与日志」。
 * 断点用容器查询而不是视口宽度:侧栏拖拽时视口不动,容器动。
 */
@container dsh-invest-trade (max-width: 1080px) {
  .dsh-invest-session-columns {
    grid-template-columns: minmax(0, 1fr);
  }

  /*
   * 单列时不再让决策/日志面板自己滚:否则滚到面板末尾,滚轮事件会被
   * overscroll-behavior 吞掉,用户以为整页到底了,其实下面的 Executor Session files 还没看到。
   * 宽面板的两栏里保留内部滚动,右栏才不会跟着左栏无限变高。
   */
  .dsh-invest-decision-feed {
    max-height: none;
    overflow-y: visible;
    overscroll-behavior: auto;
  }
}

/* 四格在窄面板先保持一行,再降到 2 列;不是把数字挤没。 */
@container dsh-invest-trade (max-width: 700px) {
  .dsh-invest-session-kpis {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  /* 四个明细页签在窄栏里换行,而不是让最后一个「成交」被裁掉。 */
  .dsh-invest-session-tabs {
    flex-wrap: wrap;
  }
}

/*
 * 再窄一档:卡片头(标题 + 路径 + Go to file)、控件组、面包屑都要允许换行。
 * 这些地方的内容宽度由文案决定,英文比中文更长 —— 不换行就会顶出卡片。
 */
@container dsh-invest-trade (max-width: 540px) {
  .dsh-invest-session-card-head {
    flex-wrap: wrap;
    align-items: center;
  }

  /* 窄侧栏放不下「大图标 + 三行事实 + 两个按钮」:按钮整行落到下面,仍贴右。 */
  .dsh-invest-session-controls button {
    flex: 1 1 auto;
  }

  .dsh-invest-workspace-segment-button {
    max-width: 150px;
  }
}

@container dsh-invest-trade (max-width: 460px) {
  .dsh-invest-session-kpis {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .dsh-invest-session-feed-head,
  .dsh-invest-decision-ticket-head {
    flex-wrap: wrap;
  }

  /*
   * 持仓七列在 360px 下放不下。Avg/Mark 是核对用的细节,不是持仓结论:
   * 先丢它们,留下 Symbol/Side/Qty/uPnL/Notional,避免表格看起来被裁掉。
   */
  .dsh-invest-position-table [data-col='avg'],
  .dsh-invest-position-table [data-col='mark'] {
    display: none;
  }

  /* 日志行:时间与正文一行,kind 落到第二行;三列在 360px 下正文只剩几个字。 */
  .dsh-invest-trade-log-row {
    grid-template-columns: auto minmax(0, 1fr);
  }

  .dsh-invest-trade-log-kind {
    grid-column: 2;
    justify-self: start;
  }
}




/*
 * strategy.md 编辑器。材质仍归宿主 Modal;这里把卡片换成一张「策略纸」:
 * 行号槽贴着正文,正文占满可用高度,文件身份与保存状态各占一头。
 */
.dsh-invest-editor-card.dsh-invest-editor-card {
  container: dsh-invest-editor / inline-size;
  width: min(760px, 100%);
  height: min(680px, 100%);
  max-height: 100%;
  padding: 0;
  gap: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-layer-1, #fff);
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-editor-shell {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  font-size: 13px;
  line-height: 1.55;
}

.dsh-invest-editor-head {
  display: flex;
  flex: none;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 20px 12px;
}

.dsh-invest-editor-identity {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.dsh-invest-editor-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: 0.01em;
}

/* 路径是编辑器的一等信息:同一个策略可能有多份文档,改错文件的代价很高。 */
.dsh-invest-editor-path {
  max-width: 100%;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  line-height: 1.4;
}

.dsh-invest-editor-close {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: pointer;
}

.dsh-invest-editor-close:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-editor-close:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 1px;
}

.dsh-invest-editor-close:disabled {
  opacity: 0.45;
  cursor: default;
}

.dsh-invest-editor-body {
  display: flex;
  flex: 1;
  min-height: 0;
  padding: 0 20px 12px;
}

.dsh-invest-editor-surface {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-editor-surface:focus-within {
  border-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-editor-state {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 0;
  padding: 24px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
  text-align: center;
}

.dsh-invest-editor-state-loading {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0;
}

.dsh-invest-editor-state-mark {
  color: var(--dsw-alias-state-error-primary, currentColor);
}

.dsh-invest-editor-state-title {
  margin: 0;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 13px;
  font-weight: 600;
}

.dsh-invest-editor-state-message {
  max-width: 46ch;
  margin: 0;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.dsh-invest-editor-error {
  display: flex;
  flex: none;
  align-items: flex-start;
  gap: 6px;
  margin: 0 20px 10px;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-state-error-secondary, var(--dsw-alias-border-l2, currentColor));
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 11.5px;
  line-height: 1.45;
}

.dsh-invest-editor-error > svg {
  flex: none;
  margin-top: 1px;
  color: var(--dsw-alias-state-error-primary, currentColor);
}

.dsh-invest-editor-error-title {
  flex: none;
  font-weight: 500;
}

.dsh-invest-editor-error-message {
  min-width: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  overflow-wrap: anywhere;
}

.dsh-invest-editor-foot {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 20px 14px;
  border-top: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-editor-status {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 10.5px;
}

.dsh-invest-editor-stats {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-editor-lines {
  white-space: nowrap;
}

.dsh-invest-editor-divider {
  width: 1px;
  height: 10px;
  background: var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-editor-save-state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 11px;
  white-space: nowrap;
}

.dsh-invest-editor-save-state[data-dirty='true'] {
  color: var(--dsw-alias-state-warn-label, inherit);
}

.dsh-invest-editor-confirm {
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
}

.dsh-invest-editor-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.dsh-invest-editor-discard {
  border-color: var(--dsw-alias-state-error-secondary, currentColor);
  color: var(--dsw-alias-state-error-primary, currentColor);
}

@container dsh-invest-editor (max-width: 520px) {
  .dsh-invest-editor-head {
    padding: 14px 14px 10px;
  }

  .dsh-invest-editor-title {
    font-size: 14px;
  }

  .dsh-invest-editor-body {
    padding: 0 14px 10px;
  }


  .dsh-invest-editor-error {
    margin: 0 14px 8px;
  }

  .dsh-invest-editor-foot {
    flex-wrap: wrap;
    padding: 10px 14px 12px;
  }

  .dsh-invest-editor-size,
  .dsh-invest-editor-divider {
    display: none;
  }

  .dsh-invest-editor-confirm {
    width: 100%;
  }

  .dsh-invest-editor-actions {
    width: 100%;
    justify-content: flex-end;
  }
}

/* ── 新建执行会话(运行启动器) ──────────────────────────────
   读的顺序就是决策的顺序:执行方式 → 目标/区间 → 本次运行 → 主按钮。
   宿主 Modal 管标题、关闭按钮、Escape 与焦点归还;这里只管卡片宽度、正文节奏,
   以及正文末尾那张「本次运行」—— 它汇总这一条会话真正会用的东西。 */

.dsh-invest-session-dialog.dsh-invest-session-dialog {
  /* 容器查询按卡片宽度(手机上为 min(460px, 100% - 48px)),不按视口。 */
  container: dsh-invest-session / inline-size;
  width: min(460px, 100%);
  max-height: 100%;
  overflow: auto;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 13px;
  line-height: 1.55;
}

.dsh-invest-session-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.dsh-invest-session-subject {
  margin: 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12.5px;
  overflow-wrap: anywhere;
}

.dsh-invest-session-modes {
  width: 100%;
}

.dsh-invest-session-panel,
.dsh-invest-session-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.dsh-invest-session-group-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.dsh-invest-session-group-head h3 {
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12.5px;
  font-weight: 500;
}

.dsh-invest-session-group-hint {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11.5px;
}

/* 目标行:整行可点。选中靠边框 + 右侧圆点,不靠底色深浅。 */
.dsh-invest-session-options {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dsh-invest-session-option {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  min-height: 38px;
  padding: 7px 10px;
  box-sizing: border-box;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18));
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-session-option:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.08));
}

.dsh-invest-session-option:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 1px;
}

.dsh-invest-session-option:disabled {
  cursor: default;
  opacity: 0.55;
}

.dsh-invest-session-option[data-active='true'] {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #111) 6%, transparent);
}

.dsh-invest-session-account[data-active='true']::after {
  content: '';
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-session-option-copy {
  display: flex;
  align-items: baseline;
  flex: 1;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-session-option-copy strong {
  overflow: hidden;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-session-option-copy small {
  flex: none;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11.5px;
}

.dsh-invest-session-paper-option input {
  flex: none;
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-session-paper-option input:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 2px;
}

/* 执行器清单可能有 200+ 行:列表自己滚,不把整张卡片撑成一页。 */
.dsh-invest-session-paper-list {
  max-height: 220px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: 2px;
  scrollbar-width: thin;
}

.dsh-invest-session-paper-list::-webkit-scrollbar {
  width: 8px;
}

.dsh-invest-session-paper-list::-webkit-scrollbar-thumb {
  border-radius: 4px;
  background: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
}

.dsh-invest-session-more {
  align-self: flex-start;
}

.dsh-invest-session-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 12px;
}

.dsh-invest-session-field {
  display: grid;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-session-field > span {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12px;
}

.dsh-invest-session-input {
  width: 100%;
  box-sizing: border-box;
}

.dsh-invest-session-select {
  box-sizing: border-box;
  width: 100%;
  height: 32px;
  padding: 0 8px;
  border: 0.5px solid var(--dsw-alias-border-l4, rgba(127, 127, 127, 0.3));
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 14px;
}

.dsh-invest-session-select:focus-visible {
  border-color: var(--dsw-alias-state-business-primary, #4d6bfe);
  outline: none;
}

.dsh-invest-session-select:disabled {
  cursor: default;
  opacity: 0.5;
}

.dsh-invest-session-loading {
  margin: 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12px;
}

/* 本次运行:标签列宽度由最长标签决定,数字列用等宽数字。 */
.dsh-invest-session-receipt {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 14px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18));
}

.dsh-invest-session-receipt-head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.dsh-invest-session-receipt-head h3 {
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12.5px;
  font-weight: 500;
}

.dsh-invest-session-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
}

.dsh-invest-session-status[data-state='pending'] {
  color: var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary, inherit));
}

.dsh-invest-session-refresh {
  display: grid;
  place-items: center;
  flex: none;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: pointer;
}

.dsh-invest-session-refresh:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.08));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-session-refresh:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
}

.dsh-invest-session-refresh:disabled {
  cursor: default;
  opacity: 0.5;
}

.dsh-invest-session-rows {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 7px 16px;
  margin: 0;
}

/* 行本身不参与布局:dt/dd 直接成为上面那张网格的两列,标签列才对齐。 */
.dsh-invest-session-row {
  display: contents;
}

.dsh-invest-session-row dt {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12.5px;
}

.dsh-invest-session-row dd {
  min-width: 0;
  margin: 0;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.dsh-invest-session-row[data-ok='false'] dt,
.dsh-invest-session-row[data-ok='false'] dd {
  color: var(--dsw-alias-state-error-primary, #b42318);
}

.dsh-invest-session-caveat {
  margin: -6px 0 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11.5px;
  line-height: 1.5;
}

.dsh-invest-session-result {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
}

.dsh-invest-session-result > div {
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18));
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-session-result dt {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11.5px;
}

.dsh-invest-session-result dd {
  margin: 2px 0 0;
  font-size: 14px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-session-result [data-tone='up'] {
  color: var(--dsh-invest-up, #f6465d);
}

.dsh-invest-session-result [data-tone='down'] {
  color: var(--dsh-invest-down, #0ecb81);
}

/* 实盘确认是危险动作的闸门:左侧告警色 accent + 淡底,不整框描边。 */
.dsh-invest-session-gate {
  padding: 9px 12px;
  border-left: 2px solid var(--dsw-alias-state-warn-primary, #b54708);
  border-radius: 6px;
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #b54708) 8%, transparent);
}

.dsh-invest-session-empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  padding: 16px;
  border: 1px dashed var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.24));
  border-radius: 10px;
}

.dsh-invest-session-empty p {
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 13px;
}

.dsh-invest-session-open-simulator {
  align-self: flex-start;
}

/* footer:禁用原因在左,取消/创建并启动在右。卡片内容高过视口时吸底,
   主按钮与实盘闸门都不会被滚出屏幕(它是卡片滚动容器里的最后一块)。 */
.dsh-invest-session-footer {
  position: sticky;
  bottom: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  margin-top: 4px;
  padding: 12px 0 6px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18));
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-session-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.dsh-invest-session-reason {
  flex: 1;
  min-width: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
  line-height: 1.4;
}

/*
 * 主按钮跟本插件其它主动作同一套填充(宿主 Button 的 primary 在这版里走信号绿,而绿色
 * 在交易语境里读作「跌」,不能拿它当「开始运行」)。几何仍是 Button 的 sm 规格。
 * 同时让它不在「创建并启动 / 启动中…」之间变窄。
 */
.dsh-invest-session-start {
  min-width: 92px;
  background: var(--dsw-alias-button-primary-fill, #111);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}

.dsh-invest-session-start:hover:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover, #333);
}

/* 标的:白名单的 chips + 搜索入口。 */
.dsh-invest-session-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.dsh-invest-session-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 5px 3px 9px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.24));
  border-radius: 999px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-session-chip button {
  display: grid;
  place-items: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.dsh-invest-session-chip button:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.08));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-session-pick {
  margin-left: auto;
  align-self: center;
}

/* 白名单按 venue / ticker / market 三项录入；已选项沿用标的 chips。 */
.dsh-invest-allowlist {
  display: grid;
  gap: 5px;
}

.dsh-invest-allowlist .dsh-invest-session-chips {
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-allowlist-empty {
  margin: 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 10px;
}

.dsh-invest-allowlist-add {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.dsh-invest-allowlist-add input {
  flex: 1 1 72px;
  min-width: 0;
  height: 25px;
  box-sizing: border-box;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 4px;
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 10px;
}

.dsh-invest-allowlist-add button {
  height: 25px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.dsh-invest-allowlist-add button:disabled {
  opacity: 0.5;
  cursor: default;
}

/* 风控也是单选行:选中同样靠边框 + 右侧圆点。 */
.dsh-invest-session-rule[data-active='true']::after {
  content: '';
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-session-more-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

/* 回测的标的行:一个只读值 + 一个「选择标的」。 */
.dsh-invest-session-symbol-field {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 10px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18));
  border-radius: 8px;
}

.dsh-invest-session-field-copy {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-session-field-copy span {
  flex: none;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12px;
}

.dsh-invest-session-field-copy strong {
  overflow: hidden;
  font-size: 13px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ── 标的搜索弹窗(执行会话弹窗的嵌套层) ───────────────────── */

.dsh-invest-symbol-dialog {
  width: min(520px, 100%);
  max-height: 100%;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 13px;
}

.dsh-invest-symbol-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.dsh-invest-symbol-search {
  display: flex;
  gap: 8px;
}

.dsh-invest-symbol-input {
  width: 100%;
  box-sizing: border-box;
}

.dsh-invest-symbol-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border: 1px solid var(--dsw-alias-state-error-primary, #b42318);
  border-radius: 8px;
  color: var(--dsw-alias-state-error-primary, #b42318);
  font-size: 12px;
}

.dsh-invest-symbol-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: min(46vh, 380px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: 2px;
  scrollbar-width: thin;
}

.dsh-invest-symbol-list::-webkit-scrollbar {
  width: 8px;
}

.dsh-invest-symbol-list::-webkit-scrollbar-thumb {
  border-radius: 4px;
  background: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
}

.dsh-invest-symbol-option {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  padding: 4px 8px;
  border-radius: 6px;
  cursor: pointer;
}

.dsh-invest-symbol-option:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.08));
}

.dsh-invest-symbol-option[data-active='true'] {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #111) 8%, transparent);
}

.dsh-invest-symbol-option input {
  flex: none;
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-symbol-option input:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 2px;
}

.dsh-invest-symbol-copy {
  display: flex;
  align-items: baseline;
  flex: 1;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-symbol-copy strong {
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-symbol-copy small {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-symbol-venue {
  flex: none;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11px;
}

.dsh-invest-symbol-empty {
  margin: 0;
  padding: 18px 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12px;
  text-align: center;
}

.dsh-invest-symbol-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.dsh-invest-symbol-count {
  flex: 1;
  min-width: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
}

.dsh-invest-symbol-total {
  margin-left: 6px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11px;
}

.dsh-invest-symbol-apply {
  min-width: 64px;
}

@container dsh-invest-session (max-width: 380px) {
  .dsh-invest-session-fields {
    grid-template-columns: minmax(0, 1fr);
  }

  .dsh-invest-session-actions {
    flex-wrap: wrap;
  }

  .dsh-invest-session-reason {
    flex-basis: 100%;
  }
}

.dsh-invest-manage-page.dsh-invest-trade-root {
  /* 复合选择器压过后面 .dsh-invest-trade-root 的 container 声明,否则查询名会被换掉。 */
  container: dsh-invest-manage / inline-size;
  display: grid;
  gap: 10px;
  align-content: start;
  min-width: 0;
}

.dsh-invest-manage-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 2px 2px 0;
}

.dsh-invest-manage-heading {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-manage-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}

.dsh-invest-manage-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: .01em;
  line-height: 1.3;
}

.dsh-invest-manage-summary {
  margin: 0;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 11px;
  line-height: 1.4;
}

.dsh-invest-manage-head-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.dsh-invest-manage-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  align-items: start;
}

.dsh-invest-manage-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 13px;
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-manage-card-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  padding: 7px 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-manage-card-head h3 {
  margin: 0;
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: .01em;
}

.dsh-invest-manage-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2, color-mix(in srgb, currentColor 8%, transparent));
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-manage-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-manage-list.is-scroll {
  max-height: 280px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.dsh-invest-manage-item {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
  padding: 9px 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-manage-list > .dsh-invest-manage-item:last-child {
  border-bottom: 0;
}

.dsh-invest-manage-item-main {
  display: grid;
  gap: 2px;
  flex: 1 1 150px;
  min-width: 0;
}

.dsh-invest-manage-item-name {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.4;
}

.dsh-invest-manage-item-name-text {
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-manage-item-meta {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-manage-item-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}

.dsh-invest-manage-empty {
  margin: 0;
  padding: 22px 12px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 11px;
  text-align: center;
}

.dsh-invest-manage-create {
  display: grid;
  gap: 9px;
  padding: 10px 12px 12px;
  border-top: 1px solid var(--dsw-alias-border-l2, currentColor);
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2, currentColor) 45%, transparent);
}

.dsh-invest-manage-create-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.dsh-invest-manage-create-title {
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 11px;
  font-weight: 600;
}

.dsh-invest-manage-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  align-items: start;
}

.dsh-invest-manage-field {
  display: grid;
  gap: 4px;
  min-width: 0;
}

.dsh-invest-manage-field.is-wide {
  grid-column: 1 / -1;
}

.dsh-invest-manage-field-label {
  display: flex;
  align-items: baseline;
  gap: 5px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 9.5px;
  letter-spacing: .03em;
  line-height: 1.4;
  text-transform: uppercase;
}

.dsh-invest-manage-hint-inline {
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 9px;
  letter-spacing: 0;
  text-transform: none;
}

.dsh-invest-manage-form input:not([type='checkbox']) {
  width: 100%;
  min-width: 0;
  height: 30px;
  box-sizing: border-box;
  padding: 0 9px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11.5px;
}

.dsh-invest-manage-form input:not([type='checkbox']):focus-visible {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, currentColor));
  outline-offset: 1px;
}

.dsh-invest-manage-form input:not([type='checkbox']):disabled {
  opacity: .6;
  cursor: default;
}

.dsh-invest-manage-select {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  min-width: 0;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 11.5px;
  cursor: pointer;
}

.dsh-invest-manage-select:hover,
.dsh-invest-manage-select:focus-within {
  border-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-manage-select:focus-within { /* dup-ok: 分组规则只给边框,这里补只在聚焦时出现的焦点环 */
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, currentColor));
  outline-offset: 1px;
}

.dsh-invest-manage-select[data-empty='true'] .dsh-invest-manage-select-value {
  color: var(--dsw-alias-label-tertiary, currentColor);
}

.dsh-invest-manage-select-value {
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-manage-select > svg {
  flex: none;
  color: var(--dsw-alias-label-tertiary, currentColor);
  pointer-events: none;
}

.dsh-invest-manage-select select {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
  opacity: 0;
  appearance: none;
  -webkit-appearance: none;
  cursor: pointer;
}

.dsh-invest-manage-select select:disabled {
  cursor: default;
}

.dsh-invest-manage-segments {
  width: 100%;
}

.dsh-invest-manage-paper-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1px;
  max-height: 190px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 4px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 8px;
  background: var(--dsw-alias-bg-base, transparent);
}

.dsh-invest-manage-paper-option {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 6px;
  border-radius: 5px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-manage-paper-option:hover {
  background: var(--dsw-alias-bg-layer-2, color-mix(in srgb, currentColor 7%, transparent));
}

.dsh-invest-manage-paper-option[data-active='true'] {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, currentColor) 10%, transparent);
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-manage-paper-option input {
  flex: none;
  margin: 0;
  accent-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-manage-paper-copy {
  display: grid;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-manage-paper-copy strong {
  overflow: hidden;
  font-size: 11px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-manage-paper-copy small {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 9.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-manage-hint {
  margin: 0;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10.5px;
  line-height: 1.5;
}

.dsh-invest-manage-form-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  grid-column: 1 / -1;
  padding-top: 1px;
}

@container dsh-invest-manage (max-width: 520px) {
  .dsh-invest-manage-form {
    grid-template-columns: minmax(0, 1fr);
  }

  /* 手机不做嵌套滚动:会话列表跟着页面一起滚。 */
  .dsh-invest-manage-list.is-scroll {
    max-height: none;
    overflow-y: visible;
    overscroll-behavior: auto;
  }

  .dsh-invest-manage-head-actions {
    width: 100%;
  }

  .dsh-invest-manage-head-actions > * {
    flex: 1 1 auto;
  }
}

/* ── 状态胶囊(列表 / 详情 / Executor Session 页共用) ───────────────────────────────────
   tone 由 data-tone 决定,结构与颜色分开:组件只说「这是什么状态」,
   颜色跟着宿主主题走。 */
.dsh-invest-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 7px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
  line-height: 1.4;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.dsh-invest-status-dot {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: currentColor;
}

.dsh-invest-status[data-tone='ok'] {
  border-color: var(--dsw-alias-state-success-secondary, currentColor);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #067647) 10%, transparent);
  color: var(--dsw-alias-state-success-primary, #067647);
}

.dsh-invest-status[data-tone='warn'] {
  border-color: var(--dsw-alias-state-warn-secondary, currentColor);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #b54708) 10%, transparent);
  color: var(--dsw-alias-state-warn-primary, #b54708);
}

.dsh-invest-status[data-tone='error'] {
  border-color: var(--dsw-alias-state-error-secondary, currentColor);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #b42318) 10%, transparent);
  color: var(--dsw-alias-state-error-primary, #b42318);
}

.dsh-invest-status[data-tone='idle'] {
  border-color: var(--dsw-alias-border-l2, currentColor);
  color: var(--dsw-alias-state-idle-primary, var(--dsw-alias-label-tertiary, inherit));
}

/*
 * 交易页自带内边距:它下面全是卡片,靠 .dsh-invest-root 那圈 padding 会让卡片贴边。
 * 纵向 flex 让「标题条 / 列表 / 详情」各自按内容高度排,而不是被撑成等高。
 */
.dsh-invest-workspace-page {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 12px 20px;
  min-width: 0;
}

.dsh-invest-workspace-legacy {
  display: grid;
  gap: 7px;
  box-sizing: border-box;
  /* 管理页同样是策略一级页面的一个分支：浮层导航条的让位不能漏在这里。 */
  padding-left: var(--dsh-invest-nav-inset-left, 0px);
  padding-bottom: var(--dsh-invest-nav-inset-bottom, 0px);
}

.dsh-invest-workspace-header {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 4px 2px;
}

.dsh-invest-workspace-breadcrumb {
  display: flex;
  align-items: center;
  gap: 5px;
  /*
   * 面包屑至少留 220px:低于这个宽度时动作组换到下一行,而不是把面包屑压成
   * 三行、再让段按钮压到动作组上。100% 的上限保证极窄面板里不会自己撑破。
   * 面包屑自己**不换行**:段按钮靠 min-width:0 收缩来适配剩余空间,否则
   * 默认 647px 面板也会因为根链接+分隔符+段多出几像素而变成两行。
   */
  min-width: min(220px, 100%);
  flex: 1;
}

.dsh-invest-workspace-root {
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 12px;
  padding: 3px 2px;
  cursor: pointer;
}

.dsh-invest-workspace-root:hover {
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-workspace-slash {
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 11px;
}

/* 分隔符与它后面的 segment 是一个不可拆的换行单元(窄栏里不留孤立的 / )。 */
.dsh-invest-workspace-crumb {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: 100%;
}

.dsh-invest-workspace-root:focus-visible,
.dsh-invest-workspace-segment-button:focus-visible,
.dsh-invest-workspace-inbox:focus-visible,
.dsh-invest-workspace-action:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, currentColor));
  outline-offset: 1px;
}

.dsh-invest-workspace-segment {
  position: relative;
  min-width: 0;
  flex: 0 1 auto;
}

/*
 * 段里包着宿主 Menu 的一层 span(宽度由内容决定)。不把这层压回段宽,BUTTON
 * 的 max-width 百分比就会按 span 的 178px 算而不是按段的 90px 算 —— 长策略名
 * 仍然会压住后面的动作组。
 */
.dsh-invest-workspace-segment > * {
  min-width: 0;
  max-width: 100%;
}

.dsh-invest-workspace-segment-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  /*
   * 段按钮必须能缩到**父段**的宽度里:只写 max-width:220px 时,flex 收缩的是
   * 父段而不是按钮,按钮会带着长策略名溢出到后面的 inbox 上(两者叠在一起)。
   */
  max-width: min(220px, 100%);
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-workspace-segment-button:hover {
  border-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-workspace-segment-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-workspace-menu {
  position: absolute;
  z-index: 4;
  top: calc(100% + 5px);
  left: 0;
  width: 240px;
  padding: 4px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1, white);
  box-shadow: 0 10px 28px rgb(0 0 0 / 18%);
}

.dsh-invest-workspace-menu-right {
  left: auto;
  right: 0;
}

.dsh-invest-workspace-menu-card {
  /* portal 之后卡片按视口定位:宽度固定,窄视口再收一档,不让它顶出屏幕。 */
  width: min(320px, calc(100vw - 24px));
  max-width: 320px;
  /*
   * 策略/Executor Session 一多,菜单不能顶满整屏:420px 之后在卡片内部滚动。
   * 宿主 Menu 的 .scrollable 已经给 viewport 开了 overflow-y,这里只收窄上限;
   * 搜索框由下面的 sticky 规则贴在滚动区顶部。
   */
  max-height: min(420px, calc(100vh - 24px));
  padding: 5px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1, #fff);
  box-shadow: var(--dsw-elevation-prominent, 0 12px 32px rgb(0 0 0 / 18%));
}

/*
 * 长列表顶部的搜索框:只有超过 20 个选项时才渲染(见 trading-header 的
 * MENU_SEARCH_THRESHOLD)。sticky 让它留在顶部,列表在它下面滚动。
 */
.dsh-invest-workspace-menu-search {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
  margin-bottom: 4px;
  padding: 5px 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-1, #fff);
  color: var(--dsw-alias-label-tertiary, currentColor);
  cursor: text;
}

.dsh-invest-workspace-menu-search:focus-within {
  border-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-workspace-menu-search-input {
  flex: 1;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  outline: none;
}

.dsh-invest-workspace-menu-search-input::placeholder {
  color: var(--dsw-alias-label-tertiary, currentColor);
}

/* 搜索没有命中:一行说明,不是一个空卡片。 */
.dsh-invest-workspace-menu-empty {
  padding: 10px 8px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 11px;
  text-align: center;
}

.dsh-invest-workspace-menu-label {
  margin: 3px 6px 4px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10px;
  letter-spacing: .04em;
  text-transform: uppercase;
}

/*
 * 选项本体只负责排版:悬停/聚焦底色由宿主 Menu 的 item 画。以前这里也画一层
 * 底色,叠在宿主底色上会变成两种灰。短列表的选中勾由宿主画;长列表走组件行
 * (宿主不认 selectedId),这时才由我们自己补一个 .option-check。
 */
.dsh-invest-workspace-option {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  color: var(--dsw-alias-label-primary, inherit);
  text-align: left;
  font: inherit;
}

.dsh-invest-workspace-option-copy {
  display: grid;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-workspace-option strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.35;
}

.dsh-invest-workspace-option small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10px;
  line-height: 1.35;
}

/* 当前项:文字用品牌色 + 右侧的对勾,两处都指向同一条 Executor Session/策略。 */
.dsh-invest-workspace-option[data-current='true'] strong {
  color: var(--dsw-alias-brand-primary, inherit);
}

/* 长列表的组件行没有宿主的 selectedId 勾,自己补一个。 */
.dsh-invest-workspace-option-check {
  flex: none;
  margin-left: auto;
  color: var(--dsw-alias-label-primary, inherit);
}

/* 策略项的前缀首字母:与策略详情的 identity mark 同一套观感,但只占菜单高度。 */
.dsh-invest-workspace-option-mark {
  display: inline-grid;
  place-items: center;
  width: 14px;
  height: 14px;
  flex: none;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-3, rgb(127 127 127 / 12%));
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 8.5px;
  font-weight: 650;
  line-height: 1;
}

/* Executor Session 项的状态点:颜色只是辅助,状态文字已经在第二行。 */
.dsh-invest-workspace-option-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: var(--dsw-alias-label-tertiary, currentColor);
}

.dsh-invest-workspace-option-dot[data-status='running'] {
  background: var(--dsw-alias-state-success-primary, #067647);
}

.dsh-invest-workspace-option-dot[data-status='paused'] {
  background: var(--dsw-alias-state-warn-primary, #f0a020);
}

.dsh-invest-workspace-option-dot[data-status='interrupted'] {
  background: var(--dsw-alias-state-error-primary, #b42318);
}

.dsh-invest-workspace-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-left: auto;
}

.dsh-invest-workspace-action {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 29px;
  padding: 0 9px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-workspace-action:hover {
  border-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-workspace-action.is-primary {
  background: var(--dsw-alias-button-primary-fill, currentColor);
  border-color: var(--dsw-alias-button-primary-fill, currentColor);
  color: var(--dsw-alias-label-primary-foreground, white);
}

.dsh-invest-workspace-muted {
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10px;
}


/*
 * 列表头与表格是**一张卡**:两圈各自完整的边框上下相贴时会被读成双层框。
 * 所以 gap 归零、去掉中间那条线,只留外圈;圆角分别交给首尾两半。
 */
.dsh-invest-strategy-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
  min-width: 0;
}

.dsh-invest-strategy-list-head {
  /*
   * 标题与工具条**同一行**:标题占内容宽,工具条独占剩余空间并靠右。
   * 用 grid 而不是 flex-wrap,是因为后者在工具条换行时会把整块推到下一行,
   * 并让 margin-left:auto 把左边缘推开——看起来像标题与工具条各自缩进。
   */
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 7px 12px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-bottom: 0;
  border-radius: 13px 13px 0 0;
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-strategy-list .dsh-invest-strategy-table-wrap {
  border-radius: 0 0 13px 13px;
}

.dsh-invest-strategy-list-title {
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: .01em;
  white-space: nowrap;
}

.dsh-invest-strategy-list-count {
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10px;
}

.dsh-invest-strategy-list-tools {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 3px;
  flex-wrap: wrap;
  min-width: 0;
}

.dsh-invest-strategy-search {
  display: flex;
  align-items: center;
  gap: 5px;
  flex: 1 1 120px;
  min-width: 84px;
  max-width: 220px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  color: var(--dsw-alias-label-tertiary, currentColor);
}

.dsh-invest-strategy-search:focus-within {
  border-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-strategy-search input {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11px;
}

/* 原生 select 只负责行为;可见的图标、当前值与箭头由外层 label 画(Lucide)。 */
.dsh-invest-strategy-select {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  height: 28px;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 10px;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-strategy-select:hover,
.dsh-invest-strategy-select:focus-within {
  border-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-strategy-select:focus-within { /* dup-ok: 分组规则只给边框,这里补只在聚焦时出现的焦点环 */
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, currentColor));
  outline-offset: 1px;
}

.dsh-invest-strategy-select > svg {
  flex: none;
  pointer-events: none;
}

.dsh-invest-strategy-select-value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 透明覆盖整块 label:点图标/文字/箭头都会打开原生下拉,且不画系统箭头。 */
.dsh-invest-strategy-select select {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
  opacity: 0;
  appearance: none;
  -webkit-appearance: none;
  cursor: pointer;
}

.dsh-invest-strategy-tool,
.dsh-invest-strategy-primary,
.dsh-invest-strategy-session {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 10px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-strategy-tool:hover,
.dsh-invest-strategy-session:hover {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-strategy-tool.is-icon {
  width: 28px;
  padding: 0;
}

.dsh-invest-strategy-tool[aria-disabled='true'] {
  opacity: .5;
  cursor: default;
}

.dsh-invest-strategy-tool[aria-pressed='true'] {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, currentColor) 12%, transparent);
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-strategy-columns,
.dsh-invest-strategy-more {
  position: relative;
  display: inline-flex;
}

/* 宿主 Menu 只给卡片材质与定位；宽度仍按这里的设计值收窄。 */
.dsh-invest-strategy-more-menu {
  min-width: 148px;
}

.dsh-invest-strategy-columns-panel {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 4;
  display: grid;
  gap: 5px;
  min-width: 128px;
  padding: 7px 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-1, #fff);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
}

.dsh-invest-strategy-columns-panel label {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 2px;
  border-radius: 4px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-strategy-columns-panel label:hover {
  background: var(--dsw-alias-bg-layer-2, color-mix(in srgb, currentColor 8%, transparent));
}

.dsh-invest-strategy-columns-panel input {
  accent-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-strategy-primary {
  background: var(--dsw-alias-button-primary-fill, currentColor);
  border-color: var(--dsw-alias-button-primary-fill, currentColor);
  color: var(--dsw-alias-label-primary-foreground, white);
}

.dsh-invest-strategy-tool:focus-visible,
.dsh-invest-strategy-session:focus-visible,
.dsh-invest-strategy-expand:focus-visible,
.dsh-invest-strategy-link:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, currentColor));
  outline-offset: 1px;
}

.dsh-invest-strategy-table-wrap {
  overflow-x: auto;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-strategy-table {
  width: 100%;
  min-width: 640px;
  border-collapse: collapse;
  font-size: 11px;
}

.dsh-invest-strategy-table th,
.dsh-invest-strategy-table td {
  padding: 8px 9px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, currentColor);
  text-align: left;
  vertical-align: middle;
  white-space: nowrap;
}

.dsh-invest-strategy-table th {
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 9px;
  letter-spacing: .04em;
  text-transform: uppercase;
}

/*
 * 列表比详情的 Runs/文件表更疏一档:它是「一屏看清有哪些策略」的主视图,
 * 名字下面还有一行路径。只改列表这一份,避免把 11 列的详情表一起撑宽。
 */
.dsh-invest-strategy-list .dsh-invest-strategy-table th,
.dsh-invest-strategy-list .dsh-invest-strategy-table td {
  padding: 9px 12px;
}

.dsh-invest-strategy-list .dsh-invest-strategy-table th {
  font-size: 9.5px;
  font-weight: 500;
}

.dsh-invest-strategy-table tr:last-child td {
  border-bottom: 0;
}

.dsh-invest-strategy-row td {
  transition: background-color 120ms ease;
}

.dsh-invest-strategy-row.is-session td {
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1, transparent) 88%, currentColor);
}

.dsh-invest-strategy-row:hover td {
  background: var(--dsw-alias-bg-layer-2, color-mix(in srgb, currentColor 7%, transparent));
}

.dsh-invest-strategy-name {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.dsh-invest-strategy-name.is-child {
  padding-left: 20px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-strategy-name > span {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-strategy-name-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-strategy-name small {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-family: var(--dsh-invest-mono, monospace);
  font-size: 9.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-strategy-expand {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, currentColor);
  cursor: pointer;
}

.dsh-invest-strategy-expand:hover {
  background: var(--dsw-alias-bg-layer-2, color-mix(in srgb, currentColor 8%, transparent));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-strategy-expand svg[data-open='true'] {
  transform: rotate(90deg);
}

.dsh-invest-strategy-link {
  overflow: hidden;
  max-width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-weight: 550;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-strategy-link:hover {
  color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-strategy-chips {
  display: inline-flex;
  gap: 3px;
  flex-wrap: wrap;
}

.dsh-invest-strategy-chips span {
  padding: 1px 5px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 4px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 9px;
}

.dsh-invest-strategy-chips[data-kind='sources'] span {
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #3b82f6) 28%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #3b82f6) 10%, transparent);
  color: var(--dsw-alias-state-business-primary, #3b82f6);
  text-transform: uppercase;
}

.dsh-invest-strategy-risk-tags {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.dsh-invest-strategy-risk-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 4px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 9.5px;
  line-height: 1.5;
  white-space: nowrap;
}

.dsh-invest-strategy-risk-tag[data-risk='autonomous'] {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #b42318) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #b42318) 10%, transparent);
  color: var(--dsw-alias-state-error-primary, #b42318);
}

.dsh-invest-strategy-count {
  color: var(--dsw-alias-label-secondary, inherit);
  font-family: var(--dsh-invest-mono, monospace);
  font-size: 10.5px;
}

.dsh-invest-strategy-tool.is-labeled {
  flex: none;
}

.dsh-invest-strategy-label {
  display: inline;
}

.dsh-invest-strategy-table .dsh-invest-strategy-session {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 66px;
}

.dsh-invest-strategy-empty {
  margin: 0;
  padding: 22px 12px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 11px;
  text-align: center;
}


.dsh-invest-strategy-detail {
  display: grid;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-strategy-card {
  min-width: 0;
  padding: 9px 10px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 13px;
  background: var(--dsw-alias-bg-layer-1, transparent);
}

/*
 * 文件表与 strategy.md 预览是「一张卡里的一条内容」,不是卡里再套一张圆角小卡:
 * 卡片自己不再留内边距,头部条与内容都贴到卡片边缘,由外层圆角裁切。
 */
.dsh-invest-strategy-flush-card {
  padding: 0;
  overflow: hidden;
}

.dsh-invest-strategy-files-card .dsh-invest-strategy-repo-bar {
  margin: 0;
  padding: 8px 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-strategy-files-card .dsh-invest-strategy-table-wrap {
  border: 0;
  border-radius: 0;
  background: transparent;
}

.dsh-invest-strategy-md-state {
  padding: 10px 12px;
}

.dsh-invest-strategy-md-state .dsh-invest-strategy-pending,
.dsh-invest-strategy-md-state .dsh-invest-strategy-unavailable {
  padding: 0;
}

.dsh-invest-card-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 42px;
  margin: 0 0 7px;
  padding: 0 2px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-strategy-card-head {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-bottom: 7px;
}

/* strategy.md 的头是文件条,不是 42px 的卡片标题行:贴边、不另留底距。 */
.dsh-invest-strategy-md-card .dsh-invest-card-head {
  margin: 0;
  padding: 8px 10px;
  min-height: 0;
}

/*
 * 文件卡头是页签栏:[strategy.md] [signal.pine]。与 Executor Session 页签同一套视觉 ——
 * 选中态用底色,不用下划线,窄面板里也不会多出一条会换行的线。
 */
.dsh-invest-strategy-doc-tabs {
  display: flex;
  flex: 0 1 auto;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-strategy-doc-tabs button {
  padding: 2px 7px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-family: var(--dsh-invest-mono, monospace);
  font-size: 10px;
  line-height: 1.5;
}

.dsh-invest-strategy-doc-tabs button[aria-selected='true'] {
  background: var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-strategy-doc-panel {
  min-width: 0;
}

.dsh-invest-strategy-signal-body {
  display: grid;
  gap: 0;
  min-width: 0;
}

.dsh-invest-strategy-signal-meta {
  margin: 0;
  padding: 8px 12px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-family: var(--dsh-invest-mono, monospace);
  font-size: 9px;
}

/*
 * Runs 卡片沿用策略列表卡的几何:卡片头与表格拼成同一张卡,表格不再内嵌一层
 * 带边框/圆角的小卡。Runs 头部用的是同一套 .dsh-invest-strategy-list-head,
 * 所以标题与工具条的对齐、<=600px 的上下排都跟列表页一致。
 */
.dsh-invest-strategy-sessions-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
  min-width: 0;
}

.dsh-invest-strategy-sessions-card .dsh-invest-strategy-table-wrap {
  border-radius: 0 0 13px 13px;
}

.dsh-invest-strategy-card-title {
  font-size: 12px;
  font-weight: 600;
}

.dsh-invest-strategy-card-count {
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-family: var(--dsh-invest-mono, monospace);
  font-size: 10px;
}

.dsh-invest-strategy-card-session {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  height: 27px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-button-primary-fill, currentColor);
  border-radius: 6px;
  background: var(--dsw-alias-button-primary-fill, currentColor);
  color: var(--dsw-alias-label-primary-foreground, white);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.dsh-invest-strategy-github {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 260px;
  gap: 8px;
  align-items: start;
}

.dsh-invest-strategy-files,
.dsh-invest-strategy-about {
  display: grid;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-strategy-repo-bar {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-bottom: 5px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
}

.dsh-invest-strategy-repo-bar .dsh-invest-strategy-tag {
  margin-left: auto;
}

.dsh-invest-strategy-tag {
  padding: 1px 4px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 4px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 8px;
}

/*
 * 文件区与 Runs 表是两张表:文件表的列是 Name/Description/Last change,行高更小。
 * 不复用 .dsh-invest-strategy-table —— 那份的列降级档位讲的是 Executor Session 的字段。
 */
.dsh-invest-strategy-file-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 10px;
}

.dsh-invest-strategy-file-table th,
.dsh-invest-strategy-file-table td {
  padding: 6px 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, currentColor);
  text-align: left;
  white-space: nowrap;
}

.dsh-invest-strategy-file-table th {
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 9px;
  letter-spacing: .04em;
  text-transform: uppercase;
}

.dsh-invest-strategy-file-table tr:last-child td {
  border-bottom: 0;
}

.dsh-invest-strategy-file-table td[data-col='description'] {
  color: var(--dsw-alias-label-tertiary, currentColor);
  white-space: normal;
}

.dsh-invest-strategy-file-name {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--dsw-alias-label-secondary, inherit);
}

/* About 身份块:标识 + 名称 + 状态/风险 + 路径。 */
.dsh-invest-strategy-identity {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 7px;
}

.dsh-invest-strategy-mark {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: none;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 9px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #3b82f6) 12%, transparent);
  color: var(--dsw-alias-brand-primary, inherit);
  font-family: var(--dsh-invest-mono, monospace);
  font-size: 12px;
  font-weight: 600;
}

.dsh-invest-strategy-identity-main {
  display: grid;
  gap: 3px;
  min-width: 0;
}

.dsh-invest-strategy-identity-title {
  font-size: 14px;
  font-weight: 600;
}

.dsh-invest-strategy-identity-sub {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 9px;
}

.dsh-invest-strategy-updated {
  margin-left: auto;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-family: var(--dsh-invest-mono, monospace);
  font-size: 9px;
}

.dsh-invest-strategy-about-text {
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
  line-height: 1.6;
}

.dsh-invest-strategy-about-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
}

.dsh-invest-strategy-subhead {
  margin: 9px 0 2px;
  padding-top: 7px;
  border-top: 1px solid var(--dsw-alias-border-l2, currentColor);
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 8px;
  letter-spacing: .05em;
  text-transform: uppercase;
}

.dsh-invest-strategy-limit-line {
  display: block;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 8.5px;
  line-height: 1.5;
}

.dsh-invest-strategy-md-path {
  /*
   * 路径在窄面板里是一等证据,但不该把卡片头撑成两行:显示完整路径、放不下就
   * 省略(悬停仍能看全,title 属性带着原文)。
   */
  flex: 0 1 auto;
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-family: var(--dsh-invest-mono, monospace);
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-strategy-markdown {
  max-height: 280px;
  overflow: auto;
  margin: 0;
  padding: 10px 12px;
  border: 0;
  border-radius: 0;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  line-height: 1.55;
  white-space: pre-wrap;
}

.dsh-invest-strategy-pending {
  margin: 0;
  padding: 8px 0 2px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10px;
}

.dsh-invest-strategy-error {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  justify-content: space-between;
}

.dsh-invest-strategy-error .dsh-invest-strategy-unavailable {
  flex: 1 1 auto;
}

.dsh-invest-strategy-retry {
  flex: none;
  padding: 2px 7px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 9px;
  cursor: pointer;
}

.dsh-invest-strategy-retry:hover {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  color: var(--dsw-alias-label-primary, inherit);
}

/* 盈亏单元:金额 + 百分比,颜色只由 data-tone 决定。 */
.dsh-invest-strategy-pnl {
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
  font-family: var(--dsh-invest-mono, monospace);
}

.dsh-invest-strategy-pnl[data-tone='up'] {
  color: var(--dsh-invest-up, #f6465d);
}

.dsh-invest-strategy-pnl[data-tone='down'] {
  color: var(--dsh-invest-down, #0ecb81);
}

.dsh-invest-strategy-pnl[data-tone='flat'] {
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-strategy-pnl-pct {
  color: var(--dsw-alias-label-tertiary, currentColor);
}

/* 整行可点:指针与 hover 都只在整行打开 Executor Session 的行上出现。 */
.dsh-invest-strategy-row.is-clickable {
  cursor: pointer;
}

.dsh-invest-strategy-row.is-clickable:hover td {
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-strategy-unavailable {
  margin: 0;
  padding: 8px 0 2px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10px;
  line-height: 1.5;
}

.dsh-invest-strategy-about-body {
  display: grid;
  gap: 5px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
}

.dsh-invest-strategy-about-body dl {
  display: grid;
  gap: 5px;
  margin: 4px 0 0;
}

.dsh-invest-strategy-about-body dl > div {
  /*
   * 标签一列、值一列都左对齐:space-between 会让值贴着右边缘,长值(Risk mode 的
   * 硬性上限)折行后与标签互相顶住,读不成一行。
   */
  display: grid;
  grid-template-columns: 78px minmax(0, 1fr);
  gap: 8px;
  align-items: start;
}

.dsh-invest-strategy-about-body dt {
  padding-top: 1px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 9px;
}

.dsh-invest-strategy-about-body dd {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
  text-align: left;
  font-size: 9px;
}

/* Risk mode 的值与它下面的 Hard limits 是一格:上限不能另起一列/一张卡。 */
.dsh-invest-strategy-risk-cell {
  display: grid;
  gap: 3px;
  min-width: 0;
}

/*
 * 右栏 260px + 左栏文件区在窄面板里会被压成两条读不了的窄缝。参考稿在 980px
 * 就退回单栏;交易页默认右侧栏只有 ~650px,所以这条断点是常态而不是例外。
 * 单栏时 About 落到文件区下方,信息顺序(readme → About)不变。
 */
@container dsh-invest-trade (max-width: 980px) {
  .dsh-invest-strategy-github {
    grid-template-columns: minmax(0, 1fr);
  }
}

/*
 * 交易页根是具名容器:列表的列优先级按**面板**宽度分档,视口宽度在这个过程中不动。
 * ⚠️ 容器类型会把这个元素变成 fixed 后代的包含块 —— 所以全屏弹层(回测/编辑器)
 * 由宿主 Modal portal 到 document.body,否则遮罩只能盖住侧栏那一栏。
 * 间距与内边距由 .dsh-invest-workspace-page 一处说了算,这里只管包含块本身。
 */
.dsh-invest-trade-root {
  container: dsh-invest-trade / inline-size;
  min-width: 0;
}

/*
 * 交易页是「固定页面」,直接挂在宿主的 tab body 下,而 tab body 自己 overflow:hidden。
 * 不在这里开纵向滚动,内容一旦超过视口就既不能滚也看不到底 —— 列表、详情、Executor Session 页
 * 都靠这一层。legacy 管理页用的是 .dsh-invest-root.dsh-invest-trade-root,由外层
 * .dsh-invest-root 滚,不套 workspace-page 类,不会被这条命中。
 */
.dsh-invest-trade-root.dsh-invest-workspace-page {
  flex: 1 1 auto;
  min-height: 0;
  /*
   * flex 父级里 flex:1 + min-height:0 已经够用;height:100% 是给「宿主把
   * tab body 改成 block」时兜底 —— 没有它,auto 高度会跟着内容长,overflow
   * 就永远没有可滚的区间。border-box 保证 padding 不再额外撑出 24px。
   */
  height: 100%;
  box-sizing: border-box;
  /*
   * 一级导航是浮层：交易页自己让开它（再叠上本页原来的 12px/20px 呼吸）。
   * 竖栏让左，底部横栏让下；另一档的变量是 0px。
   */
  padding-left: calc(12px + var(--dsh-invest-nav-inset-left, 0px));
  padding-bottom: calc(20px + var(--dsh-invest-nav-inset-bottom, 0px));
  overflow-y: auto;
  overscroll-behavior: contain;
}

/*
 * 窄面板按「先丢最近的、再丢配置的」降级;名字与动作列不在任何一档里 ——
 * 藏掉它们等于把策略变成只能看不能开。
 *
 * 详情页的 Runs 表有 11 列,是同一张 .dsh-invest-strategy-table 的另一个实例:
 * 它的优先级单独写(先丢「之后才看」的时间列,再丢结果列),因为列集合不同,
 * 列表那两档的 last/sources 在这里根本不存在。
 */
@container dsh-invest-trade (max-width: 720px) {
  .dsh-invest-strategy-list .dsh-invest-strategy-table [data-col='last'],
  .dsh-invest-strategy-list .dsh-invest-strategy-table [data-col='sources'] {
    display: none;
  }

  /*
   * 右侧栏 tab 的默认宽度就在 670 左右：再留着「账户 / 风险」两列，策略名会被
   * 压到只剩七八个字，列表就认不出哪条是哪条。这两列在策略详情里仍读得到，
   * 列表先保名字、Executor Session 数与动作。
   */
  .dsh-invest-strategy-list .dsh-invest-strategy-table [data-col='accounts'],
  .dsh-invest-strategy-list .dsh-invest-strategy-table [data-col='risk'] {
    display: none;
  }

  /*
   * 工具条先丢文字、留图标:窄面板里空间要留给搜索与两个「当前值」下拉。
   * aria-label 始终在按钮上,所以图标态仍有可读的名字。
   */
  .dsh-invest-strategy-list-tools .dsh-invest-strategy-label {
    display: none;
  }

  .dsh-invest-strategy-list-tools .dsh-invest-strategy-tool.is-labeled {
    width: 28px;
    padding: 0;
  }

  /*
   * 详情 Runs:启动时间/时长/会话先走。启动时间已由身份条回答、时长与会话是
   * 追查用的,不是「这条 Executor Session 怎么样」的结论;PnL 与订单/成交数留到下一档。
   */
  .dsh-invest-strategy-detail .dsh-invest-strategy-table [data-col='started'],
  .dsh-invest-strategy-detail .dsh-invest-strategy-table [data-col='duration'],
  .dsh-invest-strategy-detail .dsh-invest-strategy-table [data-col='session'] {
    display: none;
  }

  /* 文件表的空动作列先走:它没有内容,却一直在占宽度。 */
  .dsh-invest-strategy-file-table [data-col='actions'] {
    display: none;
  }
}

/*
 * 600px 以下放不下「标题 + 一排工具」:改成标题一行、工具条一行。
 * 工具条自己还可以再换行,但标题不会再被垂直居中到两行工具条中间。
 */
@container dsh-invest-trade (max-width: 600px) {
  .dsh-invest-strategy-list-head {
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
  }

  .dsh-invest-strategy-list-tools {
    justify-content: flex-start;
  }

  /* 动作组在窄栏里落到下一行(header 自己有 flex-wrap),面包屑仍保持一行。 */
  .dsh-invest-workspace-header {
    gap: 6px;
  }

  /*
   * 只有窄栏才允许面包屑自己换行:这时动作组已经落到第二行,面包屑有整行宽,
   * 换行只发生在极窄面板(内容真的放不下)时。默认 647px 里换行会把
   * 「Strategies /」与段按钮拆成两行,Header 就不再是单行了。
   */
  .dsh-invest-workspace-breadcrumb {
    flex-wrap: wrap;
  }
}

@container dsh-invest-trade (max-width: 560px) {
  /* 再窄一档才丢结果列;Executor Session/状态/类型/账户/风险这五列是导航,任何宽度都在。 */
  .dsh-invest-strategy-detail .dsh-invest-strategy-table [data-col='pnl'],
  .dsh-invest-strategy-detail .dsh-invest-strategy-table [data-col='orders'],
  .dsh-invest-strategy-detail .dsh-invest-strategy-table [data-col='trades'] {
    display: none;
  }
}

/*
 * 手机宽度(侧栏被拖到最窄、或宿主嵌在小窗里):详情表只保留 Executor Session / 状态 / 账户。
 * 类型与风险仍能在 About 与 Executor Session 页读到,留在表里只会让整张表横向滚动。
 */
@container dsh-invest-trade (max-width: 480px) {
  .dsh-invest-strategy-detail .dsh-invest-strategy-table [data-col='type'],
  .dsh-invest-strategy-detail .dsh-invest-strategy-table [data-col='risk'] {
    display: none;
  }

  /* 有内边距的卡片才收紧;flush 卡片的内容本来就贴边,不能再加一层。 */
  .dsh-invest-strategy-card:not(.dsh-invest-strategy-flush-card) {
    padding: 8px;
  }

  /* 两行式配置行:标签在上、值在下,不再挤在 78px 的标签列里。 */
  .dsh-invest-strategy-about-body dl > div {
    grid-template-columns: minmax(0, 1fr);
    gap: 2px;
  }
}

/*
 * 列表的 640px 是「宽面板下别把列挤扁」的下限;详情卡片比列表窄,沿用同一尺寸会让
 * wrap 一开屏就横向滚动,把 PnL 顶到裁切边上。详情表的列宽由内容(nowrap)决定,
 * 窄档丢列后自然收得下。
 */
.dsh-invest-strategy-detail .dsh-invest-strategy-table {
  min-width: 0;
}

/* 动作列贴右:表格横向滚动时,Executor Session 按钮不能被滚出可视区(要有背景才盖得住滚过去的内容)。 */
.dsh-invest-strategy-table [data-col='actions'] {
  position: sticky;
  right: 0;
  z-index: 1;
  text-align: right;
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-trade-link {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 9px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-trade-link:hover {
  color: var(--dsw-alias-label-primary, inherit);
  border-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-trade-section {
  padding: 10px 11px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-trade-section h3 {
  margin: 0 0 7px;
  font-size: 13px;
  font-weight: 600;
}

.dsh-invest-trade-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0 0 8px;
  padding: 0;
  list-style: none;
  font-size: 12px;
}

.dsh-invest-trade-session {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}

.dsh-invest-trade-actions,
.dsh-invest-trade-attach {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

.dsh-invest-trade-account {
  display: grid;
  gap: 6px;
  padding: 7px 0;
  border-bottom: 1px solid var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-trade-account-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.dsh-invest-trade-field {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1 1 132px;
  font-size: 11px;
}

.dsh-invest-provider-card {
  display: grid;
  gap: 10px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 12px;
  padding: 12px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-provider-head {
  display: flex;
  align-items: center;
  gap: 9px;
}

.dsh-invest-provider-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.12));
}

.dsh-invest-provider-title {
  flex: 1;
  font-weight: 600;
}

.dsh-invest-provider-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-provider-status.is-connected {
  color: var(--dsw-alias-state-success-primary, #2e7d32);
}

.dsh-invest-provider-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: currentColor;
}

.dsh-invest-provider-body {
  display: grid;
  gap: 8px;
  border-top: 1px solid var(--dsw-alias-border-l2, currentColor);
  padding-top: 10px;
}

.dsh-invest-provider-body > button {
  flex: none;
  justify-self: start;
  white-space: nowrap;
}

.dsh-invest-provider-desc {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-trade-actions button.is-danger {
  border-color: var(--dsw-alias-state-error-primary, currentColor);
  color: var(--dsw-alias-state-error-primary, inherit);
}

.dsh-invest-provider-body button,
.dsh-invest-connect-modal button[type="submit"] {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 13px;
  border: 0;
  border-radius: 8px;
  background: var(--dsw-alias-brand-primary, #2962ff);
  color: var(--dsw-alias-label-primary-foreground, #fff);
  cursor: pointer;
}

.dsh-invest-provider-empty {
  margin: 0;
  padding: 4px 10px 8px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9.5px;
}

.dsh-invest-provider-accounts {
  list-style: none;
  margin: 0;
  padding: 10px 0 0;
  border-top: 1px solid var(--dsw-alias-border-l2, currentColor);
  display: grid;
  gap: 8px;
}

.dsh-invest-account-row {
  display: grid;
  gap: 7px;
  padding: 10px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.06));
  font-size: 12px;
}

.dsh-invest-account-identity {
  display: grid;
  gap: 3px;
  min-width: 0;
}

.dsh-invest-account-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-account-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}

.dsh-invest-account-sub {
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 10px;
  line-height: 1.4;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-account-state {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  font-size: 10px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-account-state.is-connected {
  color: var(--dsw-alias-state-success-primary, inherit);
}

/* 测试连接的结果跟在账户行里：整页横幅会让人以为整张列表坏了。 */
.dsh-invest-account-test-note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-account-test-note > svg {
  flex: none;
  display: block;
  margin-top: 2px;
}

.dsh-invest-account-test-note.is-ok {
  color: var(--dsw-alias-state-success-primary, inherit);
}

.dsh-invest-account-test-note.is-warn {
  color: var(--dsw-alias-state-warn-primary, inherit);
}

.dsh-invest-account-test-note.is-error {
  color: var(--dsw-alias-state-error-primary, inherit);
}

.dsh-invest-account-state.is-unauthorized,
.dsh-invest-account-state.is-unreachable {
  color: var(--dsw-alias-state-error-primary, inherit);
}

.dsh-invest-account-limits {
  margin: 0 0 4px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9px;
  line-height: 1.5;
}

.dsh-invest-account-row-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 6px 10px;
}

.dsh-invest-account-row-head > .dsh-invest-trade-actions {
  flex: 0 0 auto;
  flex-wrap: wrap;
  justify-content: flex-end;
  justify-self: end;
}

.dsh-invest-account-dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: 70;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(3px);
}

.dsh-invest-account-dialog {
  display: flex;
  flex-direction: column;
  width: min(520px, 100%);
  max-height: calc(100vh - 40px);
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 16px;
  background: var(--dsw-alias-bg-layer-1, #1b1b1f);
  box-shadow: 0 24px 80px rgba(0, 0, 0, 0.42);
}

.dsh-invest-account-dialog-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 18px 20px 12px;
}

.dsh-invest-account-dialog-head h3 {
  margin: 0 0 2px;
  font-size: 16px;
}

.dsh-invest-account-dialog-head > span {
  min-width: 0;
}

.dsh-invest-account-dialog-body {
  min-height: 0;
  overflow-y: auto;
  padding: 0 20px 16px;
}

.dsh-invest-account-form {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  align-items: start;
}

.dsh-invest-account-form .dsh-invest-trade-field {
  flex: none;
  gap: 4px;
}

.dsh-invest-account-form input,
.dsh-invest-account-form select {
  box-sizing: border-box;
  flex: none;
  width: 100%;
  height: 34px;
  padding: 6px 9px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
}

.dsh-invest-account-form .dsh-invest-connect-fields,
.dsh-invest-account-form .dsh-invest-connect-ip {
  grid-column: 1 / -1;
}

.dsh-invest-account-dialog-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 20px 16px;
  border-top: 1px solid var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-account-dialog-foot button {
  padding: 7px 14px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-brand-primary, currentColor);
  background: transparent;
  color: var(--dsw-alias-brand-text, inherit);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}

.dsh-invest-account-dialog-foot button[type="submit"] {
  background: var(--dsw-alias-brand-primary, #2962ff);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}

.dsh-invest-account-cancel {
  border-color: var(--dsw-alias-border-l2, currentColor) !important;
  color: var(--dsw-alias-label-secondary, inherit) !important;
}

.dsh-invest-provider-more {
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-connect-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(3px);
  padding: 20px;
}

.dsh-invest-trade-account-create {
  padding-top: 0;
  border-top: 0;
}

.dsh-invest-connect-modal {
  width: min(490px, 100%);
  container-type: inline-size;
  max-height: calc(100vh - 40px);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 0;
  padding: 0;
  border-radius: 16px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  background: var(--dsw-alias-bg-layer-1, #1b1b1f);
  box-shadow: 0 24px 80px rgba(0, 0, 0, 0.42);
}

.dsh-invest-connect-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 20px 20px 0;
}

.dsh-invest-connect-title {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.dsh-invest-connect-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 38px;
  height: 38px;
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.12));
}

.dsh-invest-connect-head h3 {
  margin: 0;
  font-size: 17px;
  line-height: 1.25;
}

.dsh-invest-connect-body {
  display: grid;
  gap: 12px;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 20px 14px;
}

.dsh-invest-connect-subtitle {
  display: block;
  margin-top: 2px;
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-connect-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: pointer;
}

.dsh-invest-connect-close:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-connect-note {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin: 0;
  padding: 9px 10px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  font-size: 11px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-connect-error {
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-state-error-primary, currentColor);
  color: var(--dsw-alias-state-error-primary, inherit);
  font-size: 11px;
}

.dsh-invest-connect-note svg,
.dsh-invest-connect-warning svg {
  flex: none;
  margin-top: 1px;
}

.dsh-invest-connect-section {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-connect-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-connect-link {
  color: var(--dsw-alias-brand-text, var(--dsw-alias-brand-primary, inherit));
  font-size: 10.5px;
  text-decoration: none;
}

.dsh-invest-connect-link:hover {
  text-decoration: underline;
}

.dsh-invest-connect-meta {
  display: grid;
  grid-template-columns: 1.35fr 0.65fr;
  gap: 10px;
}

.dsh-invest-connect-id {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: -4px 0 0;
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-connect-required {
  margin-left: 2px;
  color: var(--dsw-alias-state-error-primary, currentColor);
}

.dsh-invest-connect-id-check {
  color: var(--dsw-alias-state-success-primary, currentColor);
}

.dsh-invest-connect-id code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
}

.dsh-invest-connect-scope {
  margin: -6px 0 0;
  font-size: 10px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

@container (max-width: 420px) {
  .dsh-invest-connect-meta {
    grid-template-columns: 1fr;
  }
}

.dsh-invest-connect-fields {
  display: grid;
  gap: 10px;
}

.dsh-invest-connect-field-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.dsh-invest-connect-configured {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  border: 1px solid var(--dsw-alias-state-success-secondary, currentColor);
  border-radius: 999px;
  color: var(--dsw-alias-state-success-primary, #067647);
  font-size: 10px;
  font-weight: 560;
  line-height: 1.5;
}

.dsh-invest-connect-field[data-configured="true"] > .dsh-invest-connect-input-wrap > input {
  border-color: var(--dsw-alias-state-success-secondary, currentColor);
  box-shadow: inset 3px 0 0 var(--dsw-alias-state-success-primary, #067647);
}

.dsh-invest-connect-field[data-configured="true"] > .dsh-invest-connect-input-wrap > input:focus {
  border-color: var(--dsw-alias-state-success-primary, #067647);
}

.dsh-invest-connect-field {
  display: grid;
  gap: 5px;
  font-size: 11px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-connect-input-wrap {
  position: relative;
  display: block;
  box-sizing: border-box;
  width: 100%;
}

.dsh-invest-connect-reveal {
  position: absolute;
  top: 50%;
  right: 6px;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: pointer;
}

.dsh-invest-connect-reveal:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-connect-input-wrap input {
  padding-right: 38px;
}

.dsh-invest-connect-field input,
.dsh-invest-connect-field select {
  box-sizing: border-box;
  width: 100%;
  height: 38px;
  padding: 8px 11px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
}

.dsh-invest-connect-field input::placeholder {
  color: var(--dsw-alias-label-tertiary, inherit);
  opacity: 0.7;
}

.dsh-invest-connect-field input:focus,
.dsh-invest-connect-field select:focus {
  outline: none;
  border-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-connect-hint {
  margin: 0;
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-connect-warning-icon {
  color: var(--dsw-alias-state-warn-primary, currentColor);
}

.dsh-invest-connect-ip {
  display: grid;
  gap: 6px;
  padding: 9px 10px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-connect-ip-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.dsh-invest-connect-ip-refresh {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: pointer;
}

.dsh-invest-connect-ip-refresh:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-connect-ip-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dsh-invest-connect-ip-family {
  flex: none;
  min-width: 30px;
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-connect-ip-row code {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 5px 7px;
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
}

.dsh-invest-connect-copy {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  padding: 5px 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.dsh-invest-connect-copy:hover {
  color: var(--dsw-alias-label-primary, inherit);
  border-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-connect-ip-note,
.dsh-invest-connect-ip-hint {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-connect-ip-link {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-brand-text, inherit);
  font: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.dsh-invest-connect-warning {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin: 0;
  padding: 9px 10px;
  border-radius: 9px;
  border: 1px solid var(--dsw-alias-state-warn-primary, currentColor);
  background: var(--dsw-alias-bg-layer-2, transparent);
  font-size: 11px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-connect-live {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  padding: 8px 10px;
  border-radius: 9px;
  border: 1px solid var(--dsw-alias-state-error-secondary, currentColor);
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-state-error-primary, inherit);
  font-size: 11px;
}

.dsh-invest-connect-footer {
  display: grid;
  gap: 5px;
  flex: none;
  padding: 12px 20px 16px;
  border-top: 1px solid var(--dsw-alias-border-l2, currentColor);
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-connect-submit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 40px;
  padding: 0 14px;
  border: 0;
  border-radius: 10px;
  background: var(--dsw-alias-brand-primary, #2962ff);
  color: var(--dsw-alias-label-primary-foreground, #fff);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}

.dsh-invest-connect-submit:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.dsh-invest-connect-later {
  justify-self: center;
  width: 100%;
  padding: 5px;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}

.dsh-invest-trade-form {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
  align-items: center;
}

.dsh-invest-trade-form input,
.dsh-invest-trade-form select {
  min-width: 0;
  flex: 1 1 92px;
  padding: 4px 7px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
}

.dsh-invest-trade-form button,
.dsh-invest-trade-actions button,
.dsh-invest-trade-attach button {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 4px 9px;
  border: 1px solid var(--dsw-alias-brand-primary, currentColor);
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-brand-text, var(--dsw-alias-brand-primary, inherit));
  font: inherit;
  font-size: 12px;
  line-height: 1.25;
  cursor: pointer;
}

/* 图标是 flex item 而不是 baseline 上的 inline SVG:混排时不会再高半行。 */
.dsh-invest-trade-form button > svg,
.dsh-invest-trade-actions button > svg,
.dsh-invest-trade-attach button > svg {
  flex: none;
  display: block;
}

.dsh-invest-trade-form button:disabled,
.dsh-invest-trade-actions button:disabled,
.dsh-invest-trade-attach button:disabled {
  opacity: 0.45;
  cursor: default;
}

.dsh-invest-trade-error {
  margin: 0;
  padding: 7px 9px;
  border: 1px solid var(--dsw-alias-state-error-secondary, var(--dsw-alias-border-l2, currentColor));
  border-radius: 7px;
  color: var(--dsw-alias-state-error-primary, inherit);
  font-size: 12px;
}

.dsh-invest-workspace-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.dsh-invest-workspace-error p {
  margin: 0;
}

.dsh-invest-workspace-error button {
  min-height: 24px;
  padding: 0 9px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.dsh-invest-trade-unknown {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-state-warn-primary, currentColor);
  border-radius: 8px;
  font-size: 11px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-trade-unknown-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.dsh-invest-trade-unknown button.is-danger {
  border-color: var(--dsw-alias-state-error-primary, currentColor);
  color: var(--dsw-alias-state-error-primary, inherit);
}

.dsh-invest-trade-unknown button {
  flex: none;
  padding: 4px 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.dsh-invest-trade-notice {
  margin: 0;
  color: var(--dsw-alias-state-success-primary, var(--dsw-alias-label-secondary, inherit));
  font-size: 12px;
}

.dsh-invest-trade-muted {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12px;
}

.dsh-invest-trade-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin: 0 0 8px;
}

.dsh-invest-trade-metrics div {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 5px 7px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
}

.dsh-invest-trade-metrics dt {
  font-size: 11px;
  color: var(--dsw-alias-label-caption, inherit);
}

.dsh-invest-trade-metrics dd {
  margin: 0;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-trade-remove {
  flex: none;
  padding: 3px 8px;
  border: 1px solid var(--dsw-alias-state-error-secondary, var(--dsw-alias-border-l2, currentColor));
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-state-error-primary, inherit);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-trade-test {
  flex: none;
  padding: 3px 8px;
  border: 1px solid var(--dsw-alias-brand-primary, currentColor);
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-brand-text, var(--dsw-alias-brand-primary, inherit));
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-trade-limits {
  flex: 1 1 100%;
  padding-top: 4px;
}

.dsh-invest-trade-limits summary {
  cursor: pointer;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11px;
}

.dsh-invest-trade-pending {
  margin-top: 8px;
  padding: 7px 9px;
  border: 1px solid var(--dsw-alias-state-warn-secondary, var(--dsw-alias-border-l2, currentColor));
  border-radius: 7px;
  font-size: 12px;
}

.dsh-invest-trade-pending p {
  margin: 0 0 6px;
}

.dsh-invest-strategy-active {
  flex: none;
  max-width: 130px;
  padding: 3px 6px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11px;
}

/*
 * 手动下单抽屉。它 portal 到 body(见 manual-order-drawer.tsx),所以尺寸用视口单位:
 * 抽屉不是交易页容器的后代,拿不到那套 @container 分档。
 */
.dsh-invest-order-drawer-overlay {
  position: fixed;
  inset: 0;
  z-index: 85;
  display: flex;
  justify-content: end;
  background: color-mix(in srgb, var(--dsw-alias-bg-base, #000) 46%, transparent);
}

.dsh-invest-order-drawer {
  display: grid;
  align-content: start;
  gap: 10px;
  width: min(390px, 100%);
  height: 100%;
  box-sizing: border-box;
  padding: 16px 16px 24px;
  overflow-y: auto;
  border-left: 1px solid var(--dsw-alias-border-l2, currentColor);
  background: var(--dsw-alias-bg-layer-1, #fff);
  color: var(--dsw-alias-label-primary, inherit);
  box-shadow: -24px 0 80px rgba(0, 0, 0, 0.45);
}

.dsh-invest-order-drawer-head {
  display: flex;
  align-items: start;
  gap: 10px;
}

.dsh-invest-order-drawer-head h2 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.dsh-invest-order-drawer-head p {
  margin: 3px 0 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9.5px;
}

.dsh-invest-order-drawer-head button {
  margin-left: auto;
  padding: 2px;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
}

.dsh-invest-order-drawer-body {
  display: grid;
  gap: 8px;
}

.dsh-invest-order-drawer-body > label,
.dsh-invest-order-drawer-fields label {
  display: grid;
  gap: 3px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9.5px;
}

.dsh-invest-order-drawer-body input,
.dsh-invest-order-drawer-body select {
  min-width: 0;
  height: 28px;
  box-sizing: border-box;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 4px;
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11px;
}

.dsh-invest-order-drawer-fields {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.dsh-invest-order-drawer-check {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
}

.dsh-invest-order-drawer-check input {
  height: auto;
}

/* Buy / Sell 是分段按钮:文案与颜色都随方向变,不只靠颜色区分。 */
.dsh-invest-order-drawer-side {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
}

.dsh-invest-order-drawer-side button {
  min-height: 27px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.dsh-invest-order-drawer-side button[data-side='buy'][aria-pressed='true'] {
  border-color: var(--dsw-alias-state-success-primary, #067647);
  color: var(--dsw-alias-state-success-primary, #067647);
}

.dsh-invest-order-drawer-side button[data-side='sell'][aria-pressed='true'] {
  border-color: var(--dsw-alias-state-error-primary, #b42318);
  color: var(--dsw-alias-state-error-primary, #b42318);
}

.dsh-invest-order-drawer-hint {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9px;
}

.dsh-invest-order-drawer-scales {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
}

.dsh-invest-order-drawer-scales button {
  min-height: 23px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 9px;
  cursor: pointer;
}

.dsh-invest-order-drawer-scales button:disabled {
  opacity: 0.45;
  cursor: default;
}

.dsh-invest-order-drawer-note {
  display: flex;
  align-items: start;
  gap: 6px;
  margin: 0;
  padding: 8px 9px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 9.5px;
  line-height: 1.5;
}

.dsh-invest-order-drawer-actions button[data-side='buy'] {
  border: 0;
  background: var(--dsw-alias-state-success-primary, #067647);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}

.dsh-invest-order-drawer-actions button[data-side='sell'] {
  border: 0;
  background: var(--dsw-alias-state-error-primary, #b42318);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}

/* 首次手动下单的风险模态:独立于抽屉,盖住整页。 */
.dsh-invest-manual-risk {
  display: grid;
  gap: 10px;
  width: min(430px, 100%);
  max-height: 100%;
  box-sizing: border-box;
  padding: 16px;
  overflow-y: auto;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-manual-risk h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 620;
}

.dsh-invest-manual-risk-lead {
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10.5px;
  line-height: 1.55;
}

.dsh-invest-manual-risk-list {
  display: grid;
  gap: 5px;
  margin: 0;
  padding-left: 18px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
  line-height: 1.55;
}

.dsh-invest-manual-risk-check {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 10.5px;
  font-weight: 560;
}

.dsh-invest-manual-risk-actions {
  display: flex;
  justify-content: end;
  gap: 6px;
}

.dsh-invest-manual-risk-actions button {
  min-height: 28px;
  padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-manual-risk-actions button:last-child {
  border: 0;
  background: var(--dsw-alias-button-primary-fill, #111);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}

.dsh-invest-manual-risk-actions button:disabled {
  opacity: 0.45;
  cursor: default;
}

.dsh-invest-order-drawer-summary {
  display: grid;
  gap: 4px;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
}

.dsh-invest-order-drawer-summary div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 10px;
}

.dsh-invest-order-drawer-summary strong {
  color: var(--dsw-alias-label-primary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-weight: 600;
}

.dsh-invest-order-risk {
  display: grid;
  gap: 6px;
  padding: 9px 10px;
  border: 1px solid var(--dsw-alias-state-warn-secondary, var(--dsw-alias-border-l2, currentColor));
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-order-risk h3 {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
}

.dsh-invest-order-risk-list {
  display: grid;
  gap: 4px;
  margin: 0;
  padding-left: 16px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
  line-height: 1.55;
}

.dsh-invest-order-risk-check {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 10px;
  font-weight: 560;
}

.dsh-invest-order-drawer-actions {
  display: flex;
  justify-content: end;
  gap: 6px;
  margin-top: 4px;
}

.dsh-invest-order-drawer-actions button {
  min-height: 28px;
  padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-order-drawer-actions button:last-child {
  border: 0;
  background: var(--dsw-alias-button-primary-fill, #111);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}

.dsh-invest-order-drawer-actions button:disabled {
  opacity: 0.45;
  cursor: default;
}

/*
 * 创建策略向导。和回测/编辑器弹窗一样由宿主 Modal portal 到 body,所以尺寸直接
 * 按视口算,不参与交易页根的容器查询分档。
 */
/*
 * 卡片是 flex 列:标题、步骤条、动作条固定,只有正文滚动。
 * 早先是整卡 overflow:auto,于是选到「市场与账户」这种长步骤时,底部唯一的出口
 * (下一步)会被推出视口 —— 用户得先滚动才找得到它。
 */
.dsh-invest-wizard-card.dsh-invest-wizard-card {
  display: flex;
  flex-direction: column;
  /* 卡片宽度决定内部两列/单列,所以容器查询建在它身上。 */
  container: dsh-invest-wizard / inline-size;
  gap: 10px;
  width: min(780px, 100%);
  max-height: calc(100vh - 44px);
  max-height: calc(100dvh - 44px);
  overflow: hidden;
  padding: 0;
  color: var(--dsw-alias-label-primary, inherit);
}

/* 卡片本体是宿主 Modal 的 .dialog;这层只承载 data-step 与测试钩子,不参与布局。 */
.dsh-invest-wizard-content {
  display: contents;
}

.dsh-invest-wizard-head {
  display: flex;
  align-items: start;
  flex: none;
  gap: 10px;
  padding: 18px 22px 12px;
}

.dsh-invest-wizard-head h2 {
  margin: 0;
  font-size: 13px;
}

.dsh-invest-wizard-head p {
  margin: 3px 0 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9.5px;
}

.dsh-invest-wizard-head button {
  margin-left: auto;
  padding: 2px;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
}

/*
 * 步骤条:等宽的一段一段,编号圆点之间用一条细线连起来。早先是会换行的胶囊,
 * 五步在一行里看不出「走到哪一段」;现在线本身也承担进度(走过的段变绿)。
 */
.dsh-invest-wizard-steps {
  display: flex;
  align-items: center;
  flex: none;
  margin: 0;
  padding: 2px 22px 14px;
  overflow-x: auto;
  list-style: none;
}

.dsh-invest-wizard-step {
  display: flex;
  align-items: center;
  flex: 1 0 auto;
  gap: 6px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9.5px;
  white-space: nowrap;
}

.dsh-invest-wizard-step::after {
  content: '';
  flex: 1;
  min-width: 14px;
  height: 1px;
  margin: 0 7px;
  background: var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-wizard-step:last-child::after {
  display: none;
}

.dsh-invest-wizard-step span {
  display: grid;
  place-items: center;
  flex: none;
  width: 20px;
  height: 20px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 50%;
  background: var(--dsw-alias-bg-layer-1, transparent);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9px;
}

.dsh-invest-wizard-step[data-active='true'] {
  color: var(--dsw-alias-label-primary, inherit);
  font-weight: 600;
}

.dsh-invest-wizard-step[data-active='true'] span {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #2563eb) 12%, transparent);
  color: var(--dsw-alias-brand-primary, inherit);
}

.dsh-invest-wizard-step[data-done='true'] {
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-wizard-step[data-done='true'] span {
  border-color: var(--dsw-alias-state-success-secondary, currentColor);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #10b981) 12%, transparent);
  color: var(--dsw-alias-state-success-primary, inherit);
}

.dsh-invest-wizard-step[data-done='true']::after {
  background: var(--dsw-alias-state-success-secondary, currentColor);
}

.dsh-invest-wizard-body {
  display: grid;
  flex: 1 1 auto;
  gap: 8px;
  min-height: min(310px, 35vh);
  padding: 0 22px 16px;
  overflow-y: auto;
  overscroll-behavior: contain;
  align-content: start;
}

.dsh-invest-wizard-body h3 {
  margin: 2px 0 0;
  font-size: 13px;
}

.dsh-invest-wizard-body h4 {
  margin: 4px 0 0;
  font-size: 10.5px;
}

/* 第 3 步的小节标题 + 「去设置添加」:两者同一行,按钮不另占一行。 */
.dsh-invest-wizard-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 4px;
}

.dsh-invest-wizard-section-head h3 {
  margin: 0;
}

.dsh-invest-wizard-add {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 4px;
  min-height: 22px;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-brand-primary, inherit);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.dsh-invest-wizard-add:hover {
  color: var(--dsw-alias-label-primary, inherit);
  text-decoration: underline;
}

.dsh-invest-wizard-lead {
  margin: 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 10px;
  line-height: 1.55;
}

/* 选择总结比 hint 更重要:它回答「这个策略观察什么」,用次级墨色而不是灰。 */
.dsh-invest-wizard-source-summary {
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-wizard-choice-row,
.dsh-invest-wizard-templates,
.dsh-invest-wizard-checks {
  display: grid;
  gap: 6px;
}

/* 二选一(来源 / 风控模式)并排;模板与勾选项按可用宽度分栏,窄面板自动落成单列。 */
.dsh-invest-wizard-choice-row {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.dsh-invest-wizard-checks { /* dup-ok: 分组规则给 display/gap,这里补列模板 */
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
}

/* 同一类输入(两个金额)并排;窄卡片落成单列。 */
.dsh-invest-wizard-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

@container dsh-invest-wizard (max-width: 520px) {
  .dsh-invest-wizard-grid,
  .dsh-invest-wizard-choice-row {
    grid-template-columns: minmax(0, 1fr);
  }
}

.dsh-invest-wizard-choice,
.dsh-invest-wizard-template {
  display: grid;
  gap: 2px;
  padding: 8px 10px;
  text-align: start;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  cursor: pointer;
}

.dsh-invest-wizard-choice-head {
  display: flex;
  align-items: center;
  gap: 6px;
}

.dsh-invest-wizard-choice-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-wizard-choice[aria-pressed='true'] .dsh-invest-wizard-choice-icon {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #2563eb) 12%, transparent);
  color: var(--dsw-alias-brand-primary, inherit);
}

.dsh-invest-wizard-choice:hover,
.dsh-invest-wizard-template:hover {
  border-color: var(--dsw-alias-border-l1, currentColor);
}

/* 选中的卡片要和未选中的一眼分开:描边用品牌色,底色给一层淡染。 */
.dsh-invest-wizard-choice[aria-pressed='true'],
.dsh-invest-wizard-template[aria-pressed='true'] {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #2563eb) 7%, transparent);
}

.dsh-invest-wizard-choice strong,
.dsh-invest-wizard-template strong {
  font-size: 11px;
  font-weight: 500;
}

.dsh-invest-wizard-choice small,
.dsh-invest-wizard-template small {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9.5px;
  line-height: 1.5;
}

.dsh-invest-wizard-field {
  display: grid;
  gap: 4px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 10px;
}

.dsh-invest-wizard-field input,
.dsh-invest-wizard-field textarea {
  min-width: 0;
  box-sizing: border-box;
  padding: 6px 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11px;
}

.dsh-invest-wizard-field > textarea {
  resize: vertical;
  line-height: 1.55;
}

.dsh-invest-wizard-path {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  padding: 6px 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.dsh-invest-wizard-path > svg {
  flex: none;
  margin-top: 1px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-wizard-path > span {
  min-width: 0;
}

/* 路径的状态是文字 + 颜色双重语义:只靠红色会让色觉障碍用户看不出「已被占用」。 */
.dsh-invest-wizard-path[data-state='invalid'],
.dsh-invest-wizard-path[data-state='taken'] {
  border-color: var(--dsw-alias-state-error-secondary, currentColor);
  color: var(--dsw-alias-state-error-primary, inherit);
}

.dsh-invest-wizard-path[data-state='invalid'] > svg,
.dsh-invest-wizard-path[data-state='taken'] > svg {
  color: var(--dsw-alias-state-error-primary, inherit);
}

.dsh-invest-wizard-field-error {
  margin: 0;
  color: var(--dsw-alias-state-error-primary, #b42318);
  font-size: 9.5px;
  line-height: 1.5;
}

.dsh-invest-wizard-ok {
  margin: 0;
  color: var(--dsw-alias-state-success-primary, inherit);
  font-size: 9.5px;
  line-height: 1.5;
}

.dsh-invest-wizard-empty {
  margin: 0;
  padding: 7px 9px;
  border: 1px dashed var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 10px;
  line-height: 1.55;
}

/* 模板下拉:面板展开在触发按钮下面,不浮层(向导正文的 overflow 会裁掉浮层)。 */
.dsh-invest-wizard-template-picker {
  display: grid;
  gap: 5px;
}

.dsh-invest-wizard-template-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  padding: 7px 9px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.dsh-invest-wizard-template-trigger:hover {
  border-color: var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-wizard-template-trigger-copy {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-wizard-template-trigger strong {
  overflow: hidden;
  font-size: 11px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-wizard-template-trigger small {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-wizard-template-panel {
  display: grid;
  gap: 4px;
  padding: 6px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-wizard-template-list {
  display: grid;
  gap: 1px;
  max-height: 220px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.dsh-invest-wizard-template-option {
  display: grid;
  gap: 2px;
  padding: 7px 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.dsh-invest-wizard-template-option:hover {
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-wizard-template-option[aria-selected='true'] {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #2563eb) 7%, transparent);
  box-shadow: inset 2px 0 0 var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-wizard-template-option strong {
  font-size: 10.5px;
  font-weight: 500;
}

.dsh-invest-wizard-template-option small {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9px;
}

.dsh-invest-wizard-template-more {
  padding: 5px 8px;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-brand-primary, inherit);
  font: inherit;
  font-size: 9.5px;
  text-align: start;
  cursor: pointer;
}

.dsh-invest-wizard-template-more:hover {
  text-decoration: underline;
}

/* 数据源多选:搜索框、分组/过滤的分割按钮在同一行,窄卡片自动换行。 */
.dsh-invest-wizard-source-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.dsh-invest-wizard-search {
  display: flex;
  flex: 1 1 170px;
  align-items: center;
  gap: 5px;
  min-width: 140px;
  padding: 0 7px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-wizard-search input {
  flex: 1;
  min-width: 0;
  padding: 5px 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 10px;
  outline: none;
}

.dsh-invest-wizard-search-inset {
  border-color: transparent;
  background: var(--dsw-alias-bg-base, transparent);
}

.dsh-invest-wizard-search-inset:focus-within {
  border-color: var(--dsw-alias-brand-primary, currentColor);
}

/* 分割按钮:左边是当前值,右边箭头开菜单;两段共享一个外框。 */
.dsh-invest-wizard-split {
  display: inline-flex;
  align-items: stretch;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  overflow: hidden;
}

.dsh-invest-wizard-split.is-group {
  border-color: var(--dsw-alias-border-l1, currentColor);
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-wizard-split.is-group .dsh-invest-wizard-split-main {
  color: var(--dsw-alias-label-primary, inherit);
  font-weight: 500;
}

.dsh-invest-wizard-split-main,
.dsh-invest-wizard-split-arrow {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 9.5px;
  cursor: pointer;
}

.dsh-invest-wizard-split-main {
  padding: 0 7px;
  min-height: 26px;
}

.dsh-invest-wizard-split-arrow { /* dup-ok: 基础按钮样式来自上面同组，这里只补箭头段的分隔线 */
  justify-content: center;
  width: 21px;
  border-left: 1px solid var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-wizard-split-main:hover,
.dsh-invest-wizard-split-arrow:hover {
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-wizard-split-count {
  display: inline-grid;
  place-items: center;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #2563eb) 14%, transparent);
  color: var(--dsw-alias-brand-primary, inherit);
  font-size: 8.5px;
}

.dsh-invest-wizard-source-clear {
  min-height: 26px;
  padding: 0 7px;
  border: 1px dashed var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  font: inherit;
  font-size: 9.5px;
  cursor: pointer;
}

.dsh-invest-wizard-source-clear:hover {
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-wizard-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.dsh-invest-wizard-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 7px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 9.5px;
  cursor: pointer;
}

.dsh-invest-wizard-chip:hover {
  border-color: var(--dsw-alias-state-error-secondary, currentColor);
  color: var(--dsw-alias-state-error-primary, inherit);
}

.dsh-invest-wizard-chip.is-clear {
  border-style: dashed;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-wizard-source-groups {
  display: grid;
  gap: 7px;
}

.dsh-invest-wizard-source-group {
  display: grid;
  gap: 3px;
}

.dsh-invest-wizard-source-group-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 2px;
}

.dsh-invest-wizard-source-group-title {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.dsh-invest-wizard-source-group-title:hover .dsh-invest-wizard-source-group-name {
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-wizard-source-group-name {
  overflow: hidden;
  font-size: 10px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-wizard-source-group-count {
  padding: 0 5px;
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 8.5px;
}

.dsh-invest-wizard-source-group-toggle {
  margin-left: auto;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-brand-primary, inherit);
  font: inherit;
  font-size: 9px;
  cursor: pointer;
}

.dsh-invest-wizard-source-list {
  display: grid;
  gap: 0;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  overflow: hidden;
}

.dsh-invest-wizard-source-row {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 9px;
  background: transparent;
  cursor: pointer;
}

.dsh-invest-wizard-source-row + .dsh-invest-wizard-source-row {
  border-top: 1px solid var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-wizard-source-row:hover,
.dsh-invest-wizard-source-row:focus-within {
  background: var(--dsw-alias-bg-layer-1, transparent);
}

.dsh-invest-wizard-source-row input:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, currentColor);
  outline-offset: 1px;
}

/* 原生 checkbox 在深色主题里是一块白方块;用宿主令牌画一个两主题一致的勾选框。 */
.dsh-invest-wizard-source-row input[type='checkbox'] {
  display: grid;
  flex: none;
  place-content: center;
  width: 13px;
  height: 13px;
  margin: 0;
  appearance: none;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 3px;
  background: var(--dsw-alias-bg-base, transparent);
  cursor: pointer;
}

.dsh-invest-wizard-source-row input[type='checkbox']::before {
  content: '';
  width: 7px;
  height: 7px;
  transform: scale(0);
  background: var(--dsw-alias-label-primary-foreground, #fff);
  clip-path: polygon(14% 44%, 0 65%, 50% 100%, 100% 16%, 80% 0%, 43% 62%);
}

.dsh-invest-wizard-source-row input[type='checkbox']:checked {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  background: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-wizard-source-row input[type='checkbox']:checked::before {
  transform: scale(1);
}

.dsh-invest-wizard-source-copy {
  display: grid;
  flex: 1;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-wizard-source-copy strong {
  overflow: hidden;
  font-size: 10px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-wizard-source-copy small {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9px;
  line-height: 1.4;
}

/* 模式徽标:实盘用错误色,测试网用警告色,公开行情保持中性。 */
.dsh-invest-wizard-source-badge {
  flex: none;
  padding: 1px 5px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 999px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 8.5px;
  white-space: nowrap;
}

.dsh-invest-wizard-source-badge[data-mode='live'] {
  border-color: var(--dsw-alias-state-error-secondary, currentColor);
  color: var(--dsw-alias-state-error-primary, inherit);
}

.dsh-invest-wizard-source-badge[data-mode='testnet'] {
  border-color: var(--dsw-alias-state-warn-secondary, currentColor);
  color: var(--dsw-alias-state-warn-primary, inherit);
}

.dsh-invest-wizard-template-trigger:focus-visible,
.dsh-invest-wizard-template-option:focus-visible,
.dsh-invest-wizard-template-more:focus-visible,
.dsh-invest-wizard-split-main:focus-visible,
.dsh-invest-wizard-split-arrow:focus-visible,
.dsh-invest-wizard-source-clear:focus-visible,
.dsh-invest-wizard-source-group-toggle:focus-visible,
.dsh-invest-wizard-source-group-title:focus-visible,
.dsh-invest-wizard-chip:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, currentColor);
  outline-offset: -2px;
}

.dsh-invest-wizard-check {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
}

.dsh-invest-wizard-check input {
  width: auto;
  height: auto;
}

.dsh-invest-wizard-summary {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
  margin: 0;
}

.dsh-invest-wizard-summary div {
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
}

/* 摘要项是奇数个时,最后一项独占一行 —— 否则右半边会空出一块看得出是缺的格子。 */
.dsh-invest-wizard-summary div:last-child:nth-child(odd) {
  grid-column: 1 / -1;
}

.dsh-invest-wizard-summary dt {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 9px;
}

.dsh-invest-wizard-summary dd {
  margin: 0;
  font-size: 10.5px;
  overflow-wrap: anywhere;
}

.dsh-invest-wizard-actions {
  display: flex;
  align-items: center;
  justify-content: end;
  flex: none;
  flex-wrap: wrap;
  gap: 6px;
  padding: 13px 22px 18px;
  border-top: 1px solid var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-wizard-reason {
  margin-right: auto;
  align-self: center;
  color: var(--dsw-alias-state-warn-primary, inherit);
  font-size: 9.5px;
  line-height: 1.45;
}

.dsh-invest-wizard-actions button {
  min-height: 30px;
  padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-wizard-actions button:last-child {
  border: 0;
  background: var(--dsw-alias-button-primary-fill, #111);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}

.dsh-invest-wizard-actions button:disabled {
  opacity: 0.45;
  cursor: default;
}

/* 风控模式是单选:aria-checked 才是它的状态。 */
.dsh-invest-wizard-choice[aria-checked='true'] {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #2563eb) 8%, transparent);
}

/* Autonomous 是危险选项:红色描边 + 一行独立警告,不靠颜色单独承担语义。 */
.dsh-invest-wizard-choice.is-danger {
  border-color: var(--dsw-alias-state-error-secondary, currentColor);
}

.dsh-invest-wizard-choice.is-danger[aria-checked='true'] {
  border-color: var(--dsw-alias-state-error-primary, #b42318);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #b42318) 8%, transparent);
}

.dsh-invest-wizard-danger {
  margin: 0;
  padding: 7px 9px;
  border: 1px solid var(--dsw-alias-state-error-secondary, currentColor);
  border-radius: 7px;
  color: var(--dsw-alias-state-error-primary, #b42318);
  font-size: 9.5px;
  line-height: 1.55;
}

/* 有内容时关闭向导前的「放弃创建?」确认。 */
.dsh-invest-wizard-discard {
  display: flex;
  align-items: center;
  flex: none;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0 22px 10px;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-state-warn-secondary, currentColor);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}

/*
 * 失败说明放在滚动区之外:它在正文的最末尾,放在滚动区里时用户看到的仍是最上面
 * 那一屏,错误已经滚到看不见的地方。
 */
.dsh-invest-wizard-error {
  flex: none;
  margin: 0 22px 10px;
}

.dsh-invest-wizard-discard p {
  flex: 1;
  min-width: 0;
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
  line-height: 1.5;
}

.dsh-invest-wizard-discard div {
  display: flex;
  gap: 6px;
}

.dsh-invest-wizard-discard button {
  min-height: 26px;
  padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.dsh-invest-wizard-discard div button:last-child {
  border-color: var(--dsw-alias-state-error-primary, #b42318);
  color: var(--dsw-alias-state-error-primary, #b42318);
}

/* 创建策略前的免责提示:独立于向导的流程门。 */
.dsh-invest-disclaimer.dsh-invest-disclaimer {
  display: grid;
  gap: 10px;
  width: min(460px, 100%);
  max-height: 100%;
  box-sizing: border-box;
  padding: 16px;
  overflow-y: auto;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-disclaimer h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 620;
}

.dsh-invest-disclaimer-intro {
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10.5px;
  line-height: 1.55;
}

.dsh-invest-disclaimer-list {
  display: grid;
  gap: 5px;
  margin: 0;
  padding-left: 18px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
  line-height: 1.55;
}

.dsh-invest-disclaimer-check {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 10.5px;
  font-weight: 560;
}

.dsh-invest-disclaimer-actions {
  display: flex;
  justify-content: end;
  gap: 6px;
}

.dsh-invest-disclaimer-actions button {
  min-height: 28px;
  padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-disclaimer-actions button:last-child {
  border: 0;
  background: var(--dsw-alias-button-primary-fill, #111);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}

.dsh-invest-disclaimer-actions button:disabled {
  opacity: 0.45;
  cursor: default;
}

/* ── 图表标签条（视觉目标：docs/openchart/charts.png） ───────────────── */
.dsh-invest-chart-tip {
  position: fixed;
  z-index: 1100;
  transform: translateX(-50%);
  max-width: min(320px, 80vw);
  padding: 5px 9px;
  border-radius: 7px;
  /*
   * 宿主没有声明 tooltip 专用的底色令牌。用「正文色当底、底色当字」反色：
   * 亮色主题是深底白字，暗色主题是浅底深字，两边都保证对比度。
   */
  background: var(--dsw-alias-label-primary, #1f2328);
  color: var(--dsw-alias-bg-base, #ffffff);
  font-size: 12px;
  font-weight: 500;
  line-height: 17px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
  box-shadow: var(--dsw-elevation-prominent, 0 8px 24px rgba(0, 0, 0, 0.28));
}
.dsh-invest-chart-tabs {
  container-type: inline-size;
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

/*
 * tab 列表按内容宽度排：新建按钮因此紧跟最后一张 tab。
 * 只有排不下时才收缩（flex-shrink），横向滚动；此时新建按钮自然被推到右侧按钮左边。
 */
.dsh-invest-chart-tabs-scroll {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: 0 1 auto;
  max-width: 100%;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
  scroll-behavior: smooth;
}

.dsh-invest-chart-tabs-scroll.is-many {
  /* 多张时占满剩余宽度，新建按钮被钉在右侧动作按钮左边；重排不下就横向滚动。 */
  flex: 1 1 auto;
}

.dsh-invest-chart-tabs-scroll::-webkit-scrollbar {
  display: none;
}

.dsh-invest-chart-tabs-menu,
.dsh-invest-chart-tabs-new {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 1px;
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #8a8f98);
  cursor: pointer;
}

.dsh-invest-chart-tabs-menu {
  width: auto;
  height: 28px;
  padding: 0 6px;
  gap: 3px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-radius: 8px;
}

.dsh-invest-chart-tabs-caret {
  display: flex;
  align-items: center;
  color: var(--dsw-alias-label-tertiary, #6b7280);
}

.dsh-invest-chart-tabs-menu:hover,
.dsh-invest-chart-tabs-new:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-chart-tabs-menu:focus-visible,
.dsh-invest-chart-tabs-new:focus-visible,
.dsh-invest-chart-tab:focus-visible,
.dsh-invest-chart-tab-close:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, #4c8dff);
  outline-offset: 1px;
}

.dsh-invest-chart-tab {
  /* 不缩：tab 一多就都变成省略号，比横向滚动更难用。 */
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: 260px;
  height: 32px;
  padding: 0 6px;
  /* 选中标签才有描边;这里留透明边框,选中/未选中切换时尺寸不跳。 */
  border: 1px solid transparent;
  border-bottom-color: transparent;
  border-radius: 7px 7px 0 0;
  color: var(--dsw-alias-label-secondary, #8a8f98);
  cursor: pointer;
  user-select: none;
}

.dsh-invest-chart-tab:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
}

.dsh-invest-chart-tab[data-active='true'] {
  background: var(--dsw-alias-bg-base, #ffffff);
  color: var(--dsw-alias-label-primary, inherit);
  font-weight: 600;
  border-color: var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.34));
  /* 底边留空:卡片和下面的画布连成一张面,分隔线由 header 的内阴影负责断开。 */
  border-bottom-color: transparent;
}

.dsh-invest-chart-tab-avatar {
  flex: none;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  color: #fff;
  background: #8a8f98;
}

.dsh-invest-chart-tab-avatar[data-tone='0'] { background: #f7931a; }
.dsh-invest-chart-tab-avatar[data-tone='1'] { background: #627eea; }
.dsh-invest-chart-tab-avatar[data-tone='2'] { background: #14b8a6; }
.dsh-invest-chart-tab-avatar[data-tone='3'] { background: #8b5cf6; }
.dsh-invest-chart-tab-avatar[data-tone='4'] { background: #ef4444; }
.dsh-invest-chart-tab-avatar[data-tone='5'] { background: #0ea5e9; }

.dsh-invest-chart-tab-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
}

.dsh-invest-chart-tab-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-state-warn-primary, #f0a020);
}

.dsh-invest-chart-tab-close {
  flex: none;
  display: grid;
  place-items: center;
  /* 宿主按钮重置带 1px 6px 内边距：16px 的框里内容区只剩 4px，12px 的 × 会溢出并贴右，
     悬停底色就和图标不同心了。 */
  padding: 0;
  width: 16px;
  height: 16px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  opacity: 0.55;
  cursor: pointer;
}

.dsh-invest-chart-tab-close:hover {
  opacity: 1;
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.18));
}

.dsh-invest-chart-tabs-rename-input {
  box-sizing: border-box;
  width: 100%;
  height: 36px;
  padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 13px;
  outline: none;
}

.dsh-invest-chart-tabs-rename-input:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, #4c8dff);
  outline-offset: 1px;
}

/*
 * 触屏:图表页的点击目标一律抬到 40px。宽度断点管的是「排不排得下」,这一条
 * 问的是「手指点不点得中」—— 平板上两者可能只命中一个。
 */
@media (pointer: coarse) {
  .dsh-invest-chart-settings {
    min-width: 40px;
    height: 40px;
  }

  /* 一级导航按钮:底部横排时已经是 48px 高,这里只保证手指点得中。 */
  .dsh-invest-nav-item {
    min-height: 56px;
  }

  .dsh-invest-chart-tabs-new,
  .dsh-invest-chart-tabs-menu {
    min-width: 40px;
    height: 40px;
  }

  .dsh-invest-chart-tab {
    height: 44px;
  }

  .dsh-invest-chart-tab-close {
    width: 40px;
    height: 40px;
  }

  .dsh-invest-chart-tab-close svg {
    width: 16px;
    height: 16px;
  }

  .dsh-invest-chart-empty-action {
    min-height: 40px;
    padding: 8px 12px;
  }

  .dsh-invest-layout-close {
    width: 40px;
    height: 40px;
  }

  .dsh-invest-layout-preset {
    min-width: 40px;
    min-height: 40px;
  }

  .dsh-invest-layout-custom {
    grid-template-columns: repeat(4, 40px);
    gap: 4px;
  }

  .dsh-invest-layout-custom-cell {
    width: 40px;
    height: 40px;
  }

  .dsh-invest-layout-popover {
    max-height: calc(100% - 180px);
  }

  .dsh-invest-layout-custom-button {
    height: 40px;
  }

  .dsh-invest-layout-switch {
    min-width: 44px;
    height: 24px;
  }

  .dsh-invest-layout-sync-row {
    min-height: 40px;
  }

  /* 标签菜单也是图表页的一部分:34px 的行在触屏上太窄,搜索框聚焦会触发 iOS 放大。 */
  .dsh-invest-workspace-item {
    min-height: 44px;
  }

  .dsh-invest-workspace-search {
    height: 44px;
  }

  .dsh-invest-workspace-search-input {
    height: 40px;
    font-size: 16px;
  }

  .dsh-invest-workspace-apply {
    min-height: 40px;
  }
}

.dsh-invest-chart-tabs-page {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  box-sizing: border-box;
  /*
   * 一级导航是浮层：图表页自己让开它。竖栏让左，底部横栏让下；另一档的变量是 0px。
   * 画布本身仍然填满页面，只是可操作区域不再落在导航条底下。
   */
  padding-left: var(--dsh-invest-nav-inset-left, 0px);
  padding-bottom: var(--dsh-invest-nav-inset-bottom, 0px);
}

.dsh-invest-chart-tabs-loading,
.dsh-invest-chart-tabs-error,
.dsh-invest-chart-tabs-empty {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, #8a8f98);
}

.dsh-invest-chart-tabs-notice {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  font-size: 12px;
  color: var(--dsw-alias-state-warn-primary, #f0a020);
}

.dsh-invest-chart-tabs-retry,
.dsh-invest-chart-tabs-empty-new {
  border: 0;
  border-radius: 6px;
  padding: 4px 10px;
  font-size: 12px;
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
  cursor: pointer;
}

/* 标签页宿主自己也要能收缩（Vela 的画布按容器尺寸排版）。 */
.dsh-invest-chart-tabs-page > .dsh-invest-chart-root {
  flex: 1 1 auto;
  min-height: 0;
}



.dsh-invest-workspace-label {
  padding: 8px 8px 4px;
  font-size: 11px;
  letter-spacing: 0.04em;
  color: var(--dsw-alias-label-tertiary, #6b7280);
}

.dsh-invest-charts-import {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 8px;
  padding: 12px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.08));
  font-size: 12px;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-charts-import-drop {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px;
  border: 1px dashed var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.34));
  border-radius: 8px;
  cursor: pointer;
  color: var(--dsw-alias-label-secondary, #8a8f98);
}

.dsh-invest-charts-import-input {
  max-width: 100%;
}

.dsh-invest-charts-import-summary {
  display: grid;
  gap: 4px;
  margin: 0;
}

.dsh-invest-charts-import-summary dt {
  color: var(--dsw-alias-label-tertiary, #6b7280);
  font-size: 11px;
}

.dsh-invest-charts-import-summary dd {
  margin: 0;
}

.dsh-invest-charts-import-runs {
  margin: 0;
  color: var(--dsw-alias-state-warn-primary, #f0a020);
}

.dsh-invest-charts-import-error {
  color: var(--dsw-alias-state-error-primary, #e5484d);
}

.dsh-invest-charts-import-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.dsh-invest-charts-import-cancel,
.dsh-invest-charts-import-confirm {
  border: 0;
  border-radius: 6px;
  padding: 5px 12px;
  font-size: 12px;
  cursor: pointer;
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-charts-import-actions .dsh-invest-charts-import-confirm { /* dup-ok: 共享按钮基样式之后的主按钮覆写 */
  background: var(--dsw-alias-button-primary-fill, #4c8dff);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}

.dsh-invest-layouts.dsh-invest-layouts {
  container: dsh-invest-layouts / inline-size;
  display: flex;
  flex-direction: column;
  gap: 0;
  width: min(860px, 100%);
  min-height: min(520px, 100%);
  max-height: min(720px, 100%);
  padding: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-layer-1, #fff);
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 13px;
  line-height: 1.5;
}

.dsh-invest-layouts-head {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 52px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
}

.dsh-invest-layouts-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
}

.dsh-invest-layouts-tab {
  border: 0;
  border-radius: 8px;
  padding: 6px 12px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}

.dsh-invest-layouts-tab[data-active="true"] {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-layouts-tab:focus-visible,
.dsh-invest-layouts-new:focus-visible,
.dsh-invest-layouts-sort:focus-visible,
.dsh-invest-all-charts-close:focus-visible,
.dsh-invest-layouts-row-main:focus-visible,
.dsh-invest-layouts-star:focus-visible,
.dsh-invest-layouts-more:focus-visible,
.dsh-invest-layouts-icon-button:focus-visible,
.dsh-invest-layouts-text-button:focus-visible,
.dsh-invest-layouts-back:focus-visible,
.dsh-invest-layouts-open:focus-visible,
.dsh-invest-all-charts-delete:focus-visible,
.dsh-invest-all-charts-confirmed:focus-visible,
.dsh-invest-all-charts-cancel:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 1px;
}

.dsh-invest-layouts-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.dsh-invest-layouts-new {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 11px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.34));
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

.dsh-invest-layouts-new:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
}

.dsh-invest-layouts-sort {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

.dsh-invest-layouts-sort:hover,
.dsh-invest-layouts-sort[aria-expanded="true"] {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
}

.dsh-invest-layouts-sort-value {
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-all-charts-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex: none;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
}

.dsh-invest-all-charts-close:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-layouts-note {
  margin: 0;
  padding: 12px 18px 2px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
}

.dsh-invest-layouts-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1;
  min-height: 0;
  padding: 6px 8px 12px;
  overflow-y: auto;
  scrollbar-gutter: stable;
}

.dsh-invest-all-charts-row {
  display: flex;
  align-items: center;
  gap: 1px;
  min-height: 44px;
  padding-right: 4px;
  border-radius: 8px;
}

.dsh-invest-all-charts-row[data-active="true"] {
  background: var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.12));
}

.dsh-invest-layouts-row-main {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
  padding: 10px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-layouts-row-name {
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 13.5px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-layouts-row-date {
  margin-left: 2px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11.5px;
  white-space: nowrap;
}

.dsh-invest-layouts-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}

.dsh-invest-layouts-badge[data-tone="active"] {
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-layouts-badge[data-tone="warn"] {
  color: var(--dsw-alias-state-warn-primary, #f0a020);
}

.dsh-invest-layouts-star,
.dsh-invest-layouts-more {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: pointer;
  /*
   * 不做 hover-only 显示：窄屏/触屏没有 hover，藏起来就等于没有这两个入口。
   * 用低对比度收住视觉重量，指针经过或键盘聚焦时再完全显示。
   */
  opacity: 0.55;
}

.dsh-invest-all-charts-row:hover {
  background: var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.12));
}

.dsh-invest-layouts-star[aria-pressed="true"],
.dsh-invest-all-charts-row:hover .dsh-invest-layouts-star,
.dsh-invest-all-charts-row:hover .dsh-invest-layouts-more,
.dsh-invest-all-charts-row:focus-within .dsh-invest-layouts-star,
.dsh-invest-all-charts-row:focus-within .dsh-invest-layouts-more {
  opacity: 1;
}

.dsh-invest-layouts-star[aria-pressed="true"] {
  color: var(--dsw-alias-state-warn-primary, #f0a020);
}

.dsh-invest-layouts-star:hover,
.dsh-invest-layouts-more:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-layouts-rename {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  padding: 4px 8px;
}

.dsh-invest-all-charts-rename-input {
  flex: 1;
  min-width: 80px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.34));
  border-radius: 6px;
  padding: 5px 8px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12.5px;
}

.dsh-invest-layouts-text-button {
  flex: none;
  border: 0;
  border-radius: 6px;
  padding: 4px 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-layouts-text-button:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-layouts-empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 180px;
  padding: 24px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12.5px;
}

.dsh-invest-layouts-error {
  margin: 6px 16px 0;
  padding: 7px 10px;
  border: 1px solid var(--dsw-alias-state-error-primary, #e5484d);
  border-radius: 6px;
  color: var(--dsw-alias-state-error-primary, #e5484d);
  font-size: 12px;
}

.dsh-invest-all-charts-confirm {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  padding: 10px 16px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  background: var(--dsw-alias-bg-layer-2, transparent);
  font-size: 12px;
}

.dsh-invest-all-charts-confirm span {
  flex: 1;
  min-width: 0;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-all-charts-confirmed {
  flex: none;
  border: 0;
  border-radius: 6px;
  padding: 5px 10px;
  background: var(--dsw-alias-state-error-primary, #e5484d);
  color: var(--dsw-alias-label-primary-foreground, #fff);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-all-charts-cancel {
  flex: none;
  border: 0;
  border-radius: 6px;
  padding: 5px 10px;
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-layouts-detail-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  padding: 10px 14px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
}

.dsh-invest-layouts-back {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 0;
  border-radius: 6px;
  padding: 5px 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.dsh-invest-layouts-back:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-layouts-detail-head .dsh-invest-all-charts-close {
  margin-left: auto;
}

.dsh-invest-layouts-detail {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  padding: 16px 20px 20px;
  overflow-y: auto;
  scrollbar-gutter: stable;
}

.dsh-invest-layouts-preview {
  display: grid;
  gap: 1px;
  min-height: 148px;
  padding: 1px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-radius: 8px;
  background: var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  overflow: hidden;
}

.dsh-invest-layouts-pane {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-height: 70px;
  background: var(--dsw-alias-bg-layer-1, #fff);
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-layouts-pane-index {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
}

.dsh-invest-layouts-pane-symbol {
  font-size: 13px;
  font-weight: 500;
}

.dsh-invest-layouts-pane-timeframe {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11px;
}

.dsh-invest-layouts-detail-title {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}

.dsh-invest-layouts-detail-title h2 {
  margin: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 20px;
  font-weight: 500;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-layouts-detail-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}

.dsh-invest-layouts-icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
}

.dsh-invest-layouts-icon-button:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-layouts-detail-actions .dsh-invest-layouts-icon-button[aria-pressed="true"] {
  color: var(--dsw-alias-state-warn-primary, #f0a020);
}

.dsh-invest-layouts-detail-meta {
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12.5px;
}

.dsh-invest-layouts-hint {
  margin: 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12px;
}

.dsh-invest-layouts-columns {
  display: grid;
  grid-template-columns: minmax(0, 200px) minmax(0, 1fr);
  gap: 24px;
  margin-top: 2px;
  padding-top: 14px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
}

.dsh-invest-layouts-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-layouts-section h3 {
  margin: 0 0 2px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11.5px;
  font-weight: 500;
  letter-spacing: 0.02em;
}

.dsh-invest-layouts-pane-picker {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.dsh-invest-layouts-pane-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 12px;
}

.dsh-invest-layouts-indicators {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-layouts-indicator {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 7px 10px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  font-size: 12.5px;
}

.dsh-invest-layouts-indicator-index {
  flex: none;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
}

.dsh-invest-layouts-indicator-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-layouts-indicator-meta {
  margin-left: auto;
  flex: none;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
}

.dsh-invest-layouts-detail-error {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--dsw-alias-state-error-primary, #e5484d);
  font-size: 12px;
}

.dsh-invest-layouts-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  padding: 12px 16px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
}

.dsh-invest-all-charts-delete {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 0;
  border-radius: 7px;
  padding: 6px 10px;
  background: transparent;
  color: var(--dsw-alias-state-error-primary, #e5484d);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.dsh-invest-all-charts-delete:hover {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #e5484d) 14%, transparent);
}

.dsh-invest-layouts-open {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  border: 0;
  border-radius: 7px;
  padding: 7px 14px;
  background: var(--dsw-alias-button-primary-fill, #4c8dff);
  color: var(--dsw-alias-label-primary-foreground, #fff);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

.dsh-invest-layouts-open:hover {
  background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-button-primary-fill, #4c8dff));
}

@container dsh-invest-layouts (max-width: 620px) {
  .dsh-invest-layouts-columns {
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }

  .dsh-invest-layouts-detail {
    padding: 14px 14px 16px;
  }
}

@container dsh-invest-layouts (max-width: 460px) {
  .dsh-invest-layouts-tools {
    gap: 4px;
  }

  .dsh-invest-layouts-new {
    padding: 6px 8px;
  }

  .dsh-invest-layouts-row-date {
    display: none;
  }

  .dsh-invest-layouts-detail-title h2 {
    font-size: 17px;
  }

  .dsh-invest-layouts-detail-actions {
    margin-left: 0;
  }
}
.dsh-invest-risk-rule-missing {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--dsw-alias-bg-mask-1, rgba(0, 0, 0, 0.24));
}

.dsh-invest-risk-rule-missing-card {
  width: min(420px, calc(100vw - 32px));
  padding: 18px;
  border-radius: var(--dsw-radius-lg, 12px);
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.2));
  background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-base, #fff));
  box-shadow: 0 12px 32px color-mix(in srgb, var(--dsw-alias-label-primary, #1f1f1f) 18%, transparent);
}

.dsh-invest-risk-rule-missing-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 14px;
}

/* ── 代理测试与覆盖清单 ─────────────────────────────────────────── */

.dsh-invest-proxy-test-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 8px;
}

.dsh-invest-proxy-test-status {
  flex: 1;
  min-width: 0;
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary, inherit);
  word-break: break-word;
}

.dsh-invest-proxy-test-status[data-kind="ok"] {
  color: var(--dsw-alias-state-success-primary, #2e7d32);
}

.dsh-invest-proxy-test-status[data-kind="failed"] {
  color: var(--dsw-alias-state-error-primary, #c62828);
}

.dsh-invest-proxy-overrides {
  list-style: none;
  margin: 6px 0 0;
  padding: 0;
  display: grid;
  gap: 5px;
  font-size: 11px;
}

.dsh-invest-proxy-overrides li {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}

/* ── 交易所 Key 连接 ───────────────────────────────────────────── */

.dsh-invest-account-managed {
  display: inline-flex;
  align-items: center;
  align-self: start;
  gap: 4px;
  justify-self: start;
  padding: 1px 6px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 999px;
  font-size: 9px;
  line-height: 1.3;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-account-managed > svg,
.dsh-invest-exchange-card-actions button > svg,
.dsh-invest-exchange-probe-ok > svg,
.dsh-invest-exchange-derived-lock > svg {
  flex: none;
  display: block;
}

.dsh-invest-exchange-security > svg {
  flex: none;
  display: block;
  margin-top: 2px;
}

.dsh-invest-provider-managed-note {
  flex: 1 1 20ch;
  margin: 0;
  font-size: 10px;
  line-height: 1.4;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-exchange {
  display: grid;
  gap: 12px;
}

.dsh-invest-exchange-form {
  display: grid;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-exchange-form-head {
  display: flex;
  align-items: flex-start;
  gap: 9px;
}

.dsh-invest-exchange-form-head h4 {
  margin: 0;
  font-size: 12.5px;
}

.dsh-invest-exchange-form-head p {
  margin: 2px 0 0;
}

.dsh-invest-exchange-form-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex: none;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.12));
}

.dsh-invest-exchange-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 12px;
}

.dsh-invest-exchange-multiline {
  min-height: 132px;
  resize: vertical;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.45;
}

.dsh-invest-exchange-security {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  font-size: 10px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-exchange-probe {
  display: grid;
  gap: 7px;
  padding-top: 9px;
  border-top: 1px solid var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-exchange-probe-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 10.5px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-exchange-probe-failed {
  color: var(--dsw-alias-state-error-primary, #c62828);
}

.dsh-invest-exchange-probe-ok {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  line-height: 1.3;
  color: var(--dsw-alias-state-success-primary, #2e7d32);
}

.dsh-invest-exchange-probe-message {
  margin: 0;
  font-size: 10px;
  line-height: 1.45;
  color: var(--dsw-alias-state-error-primary, #c62828);
  word-break: break-word;
}

.dsh-invest-exchange-capabilities {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 4px;
}

.dsh-invest-exchange-capability {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr) auto;
  align-items: center;
  gap: 2px 6px;
  padding: 5px 8px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.08));
  font-size: 11px;
}

.dsh-invest-exchange-capability[data-available="true"] .dsh-invest-exchange-capability-icon {
  color: var(--dsw-alias-state-success-primary, #2e7d32);
}

.dsh-invest-exchange-capability[data-available="false"] .dsh-invest-exchange-capability-icon {
  color: var(--dsw-alias-state-error-primary, #c62828);
}

.dsh-invest-exchange-capability[data-unknown="true"] .dsh-invest-exchange-capability-icon {
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-exchange-capability-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-exchange-capability-state {
  font-size: 9.5px;
  color: var(--dsw-alias-label-tertiary, inherit);
  white-space: nowrap;
}

.dsh-invest-exchange-capability-message {
  grid-column: 2 / -1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 9.5px;
  color: var(--dsw-alias-state-error-primary, #c62828);
}

.dsh-invest-exchange-spin {
  animation: dsh-invest-spin 0.9s linear infinite;
}

.dsh-invest-exchange-list-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  font-weight: 600;
}

.dsh-invest-exchange-card {
  display: grid;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-exchange-card-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 8px 12px;
}

.dsh-invest-exchange-card-main {
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-exchange-card-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  flex: none;
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.12));
}

.dsh-invest-exchange-card-title {
  display: grid;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-exchange-card-name {
  min-width: 0;
  overflow-wrap: anywhere;
  font-weight: 600;
}

.dsh-invest-exchange-card-aside {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-exchange-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10px;
  line-height: 1.3;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-exchange-status.is-connected {
  color: var(--dsw-alias-state-success-primary, #2e7d32);
}

.dsh-invest-exchange-card-actions {
  display: inline-flex;
  gap: 6px;
  flex-wrap: wrap;
}

.dsh-invest-exchange-card-actions button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  line-height: 1.3;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: transparent;
  color: inherit;
  font-size: 10px;
  cursor: pointer;
}

.dsh-invest-exchange-card-actions button:hover {
  background: var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.1));
}

.dsh-invest-exchange-card-actions button.is-danger {
  border-color: var(--dsw-alias-state-error-primary, currentColor);
  color: var(--dsw-alias-state-error-primary, inherit);
}

.dsh-invest-exchange-card-actions button:disabled {
  opacity: 0.55;
  cursor: default;
}

.dsh-invest-exchange-derived-group {
  display: grid;
  gap: 5px;
  padding-top: 9px;
  border-top: 1px solid var(--dsw-alias-border-l2, currentColor);
}

.dsh-invest-exchange-derived-group-title {
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-exchange-derived {
  display: grid;
  gap: 2px;
  padding: 7px 9px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.08));
}

.dsh-invest-exchange-derived-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dsh-invest-exchange-derived-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  font-weight: 500;
}

.dsh-invest-exchange-derived-lock {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
  font-size: 9px;
  line-height: 1.3;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-exchange-derived-id {
  font-size: 9.5px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-exchange-derived-detail {
  font-size: 9.5px;
  color: var(--dsw-alias-label-secondary, inherit);
  word-break: break-all;
}

.dsh-invest-exchange-footnote {
  margin: 0;
  font-size: 10px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, inherit);
}

@keyframes dsh-invest-spin {
  to {
    transform: rotate(360deg);
  }
}

@container dsh-invest-dialog (max-width: 560px) {
  .dsh-invest-exchange-fields {
    grid-template-columns: minmax(0, 1fr);
  }

  .dsh-invest-exchange-card-actions {
    width: 100%;
  }

  /* 窄对话框里按钮换到下一行,避免把账户元信息挤成一条竖线。 */
  .dsh-invest-account-row-head {
    grid-template-columns: minmax(0, 1fr);
  }

  .dsh-invest-account-row-head > .dsh-invest-trade-actions {
    justify-self: start;
    justify-content: flex-start;
  }
}


/* ---------- 后台会话要面板:批准框 ---------- */

.dsh-invest-approval-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.45);
}

.dsh-invest-approval-dialog {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: min(420px, 100%);
  padding: 16px 18px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 14px;
  background: var(--dsw-alias-bg-layer-1, #ffffff);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35);
}

.dsh-invest-approval-title {
  margin: 0;
  font-size: 15px;
}

.dsh-invest-approval-body {
  margin: 0;
  font-size: 13px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-approval-note {
  margin: 0;
  font-size: 12.5px;
  color: var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary, inherit));
}

.dsh-invest-approval-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.dsh-invest-approval-dismiss {
  cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 8px;
  padding: 6px 12px;
  font: inherit;
  font-size: 13px;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-approval-approve {
  cursor: pointer;
  border: 1px solid transparent;
  border-radius: 8px;
  padding: 6px 12px;
  font: inherit;
  font-size: 13px;
  background: var(--dsw-alias-brand-primary, #3a6ff8);
  color: var(--dsw-alias-label-primary-foreground, #ffffff);
}

  /* 下载页是自己的具名容器：窄屏布局跟着面板宽度走，不看视口。 */


.dsh-invest-downloads-back {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 9px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-downloads-back:hover {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-interactive-bg-hover, transparent);
}

.dsh-invest-downloads-back:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #3a6ff8));
  outline-offset: 1px;
}


/* 只读黄条是写操作的禁用条件,颜色用 warn 令牌而不是写死的黄色。 */

.dsh-invest-downloads-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-downloads-tab {
  margin-bottom: -1px;
  padding: 6px 10px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-downloads-tab:hover {
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-downloads-tab[data-active='true'] {
  color: var(--dsw-alias-label-primary, inherit);
  border-bottom-color: var(--dsw-alias-brand-primary, #3a6ff8);
}

.dsh-invest-downloads-tab:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #3a6ff8));
  outline-offset: -2px;
}


.dsh-invest-downloads-placeholder {
  margin: 0;
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

/* ---------- 任务列表(按标的卡片) ---------- */



.dsh-invest-downloads-search {
  display: inline-flex;
  min-width: 0;
  width: 180px;
}

.dsh-invest-downloads-search input {
  width: 140px;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
  outline: none;
}


.dsh-invest-downloads-chip {
  padding: 3px 8px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-downloads-chip[aria-pressed='true'] {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  color: var(--dsw-alias-brand-text, inherit);
}

.dsh-invest-downloads-chip[data-state='failed'],
.dsh-invest-downloads-chip:focus-visible,
.dsh-invest-downloads-more:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #3a6ff8));
  outline-offset: 1px;
}







.dsh-invest-downloads-venue-more {
  margin: 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-downloads-venue-members {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 4px;
  border-top: 1px solid var(--dsw-alias-border-l1, currentColor);
}











/* 两段之间靠这个纵向间距分开；段内标题跟卡片同宽，不抢卡片本身的层级。 */
.dsh-invest-downloads-task-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-downloads-task-heading {
  margin: 0;
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.02em;
  color: var(--dsw-alias-label-secondary, inherit);
}
















/* 终止原因(settlement detail 或最近一次 attempt 的原文）：长错误要能折行。 */






/* 第二段确认:同一颗按钮从「删除」变成危险实心,眼睛能看出这一下真的会删。 */

/*
 * 宿主 outline 变体的 hover/active 是 0-3-0 且会换掉背景:只写上面那条,鼠标停在
 * 上膛的按钮上会变成「浅色底 + 白字」。这里用 0-4-0 把同样的危险实心钉住。
 */


.dsh-invest-downloads-more {
  align-self: center;
  padding: 4px 12px;
  border: 1px dashed var(--dsw-alias-border-l2, currentColor);
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-downloads-empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 14px;
  border: 1px dashed var(--dsw-alias-border-l2, currentColor);
  border-radius: 12px;
  background: var(--dsw-alias-settings-card-fill, transparent);
}

.dsh-invest-downloads-empty-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, inherit);
}


.dsh-invest-downloads-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-state-error-primary, currentColor);
  border-radius: 9px;
  font-size: 11.5px;
  color: var(--dsw-alias-state-error-primary, inherit);
}

.dsh-invest-downloads-error p {
  margin: 0;
}



/* 页头的「新建下载」贴右;窄栏里随标题一起换行(见文件末尾的容器查询)。 */

/* ---------- 下载弹窗(新建 / 标的) ---------- */

/*
 * 两个弹窗都用宿主的 Modal（不是自己的遮罩）：宿主管层叠、焦点与 Esc，
 * 套在下载弹窗里的标的选择器才能稳定压在它上面。这里只写卡片尺寸与内部布局。
 */
.dsh-invest-downloads-dialog.dsh-invest-downloads-dialog {
  /*
   * 弹窗是**自己的具名容器**:它 portal 到 body,交易页的 dsh-invest-trade 容器查询
   * 到不了它;而详情里「单列 / 两列」要跟着弹窗宽度走。名字必须写出来 ——
   * @container dsh-invest-downloads-dialog 不会匹配一个匿名容器。
   */
  container: dsh-invest-downloads-dialog / inline-size;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: min(520px, calc(100vw - 32px));
  max-height: min(86vh, 640px);
  padding: 12px 14px;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 13px;
  background: var(--dsw-alias-bg-layer-1, #1b1b1f);
  color: var(--dsw-alias-label-primary, inherit);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
}

.dsh-invest-downloads-dialog-inner {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}

.dsh-invest-downloads-dialog.is-wide {
  width: min(700px, calc(100vw - 32px));
}

.dsh-invest-downloads-dialog-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-downloads-dialog-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
}

.dsh-invest-downloads-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 9px;
  min-height: 0;
  overflow-y: auto;
}

.dsh-invest-downloads-dialog-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.dsh-invest-downloads-dialog-label {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-downloads-dialog-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.dsh-invest-downloads-dialog-hint {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-downloads-dialog-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 6px 9px;
  border: 1px solid var(--dsw-alias-state-error-primary, currentColor);
  border-radius: 8px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--dsw-alias-state-error-primary, inherit);
}

.dsh-invest-downloads-dialog-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  padding-top: 2px;
}

/* 选中:边框与文字都换品牌色,不靠只改背景(深色下看不见)。 */
.dsh-invest-downloads-dialog [aria-pressed='true'] {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  color: var(--dsw-alias-brand-text, inherit);
}

.dsh-invest-downloads-select {
  height: 26px;
  padding: 0 7px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11.5px;
}

.dsh-invest-downloads-tfs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
}

.dsh-invest-downloads-tf {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-downloads-tf input {
  margin: 0;
  accent-color: var(--dsw-alias-brand-primary, #3a6ff8);
}

.dsh-invest-downloads-number {
  width: 68px;
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11px;
}

/* 原生日期输入：保留 Input 的焦点环，只收窄到与同排下拉/按钮一致的高度。 */
.dsh-invest-downloads-date {
  flex: none;
  width: 148px;
  height: 26px;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: transparent;
}

.dsh-invest-downloads-date input {
  width: 100%;
  font-size: 11px;
  line-height: 24px;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-downloads-date input::-webkit-calendar-picker-indicator {
  cursor: pointer;
  opacity: 0.72;
}

/* 触屏：原生日期输入自己也进 16px/40px 档，避免 iOS 聚焦缩放。 */
@media (pointer: coarse) {
  .dsh-invest-downloads-date {
    width: 100%;
    height: 40px;
  }

  .dsh-invest-downloads-date input {
    font-size: 16px;
    line-height: 38px;
  }
}


/* ---------- 下载弹窗:参数清单 ---------- */

/*
 * 不是卡片堆:左标签、右控件、行间一根发丝线，像一张参数清单。
 * 底部「本次下载」摘要是唯一强调元素 —— 点开始前一眼复核将要发生什么。
 */
.dsh-invest-downloads-dialog--sheet.dsh-invest-downloads-dialog--sheet {
  width: min(560px, calc(100vw - 32px));
  max-height: min(88vh, 700px);
  padding: 0;
  gap: 0;
  overflow: hidden;
  border-radius: 14px;
}

.dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-dialog-inner {
  display: flex;
  flex-direction: column;
  gap: 0;
  min-height: 0;
  max-height: inherit;
}

.dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-dialog-head {
  justify-content: space-between;
  padding: 13px 16px 11px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-dialog-title {
  font-size: 15px;
  font-weight: 500;
}

.dsh-invest-downloads-dialog-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: pointer;
}

.dsh-invest-downloads-dialog-close:hover {
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-downloads-dialog-close:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, currentColor);
  outline-offset: 1px;
}

.dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-dialog-body {
  flex: 1;
  padding: 2px 16px 6px;
  gap: 0;
  min-height: 0;
  overflow-y: auto;
}

.dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-dialog-field {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  align-items: start;
  gap: 14px;
  padding: 9px 0;
  border-top: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-dialog-field:first-child {
  padding-top: 8px;
  border-top: 0;
}

.dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-dialog-label {
  padding-top: 5px;
  font-weight: 400;
  line-height: 1.4;
}

.dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-dialog-control {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-dialog-row {
  gap: 4px;
}

.dsh-invest-downloads-dialog--sheet [aria-pressed='false'] {
  border: 0.5px solid var(--dsw-alias-border-l2, currentColor);
  color: var(--dsw-alias-label-secondary, inherit);
  background: transparent;
  box-shadow: none;
}

.dsh-invest-downloads-dialog--sheet [aria-pressed='true'] {
  border: 0.5px solid var(--dsw-alias-brand-primary, currentColor);
  color: var(--dsw-alias-brand-text, inherit);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, currentColor) 10%, transparent);
  box-shadow: none;
}

.dsh-invest-downloads-select-wrap {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
}

.dsh-invest-downloads-select-wrap > svg {
  position: absolute;
  right: 9px;
  color: var(--dsw-alias-label-tertiary, inherit);
  pointer-events: none;
}

.dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-select {
  width: 100%;
  height: 30px;
  padding: 0 28px 0 10px;
  border-radius: 8px;
  font-size: 12px;
  appearance: none;
}

.dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-select:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, currentColor);
  outline-offset: 1px;
}

.dsh-invest-downloads-tf-line {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-downloads-tf-actions {
  display: flex;
  flex: none;
  gap: 4px;
  margin-left: auto;
}

.dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-tfs {
  gap: 5px;
}

.dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-number {
  height: 26px;
  font-size: 12px;
}

/* Pill 的未选中态在上面和正文同一层底色，单看像一个词；给周期 chip 一圈边界。 */
.dsh-invest-downloads-dialog--sheet [data-tf] {
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-downloads-dialog--sheet [data-tf][aria-pressed='true'] {
  color: var(--dsw-alias-brand-text, inherit);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, currentColor) 10%, transparent);
}

.dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-dialog-error {
  margin: 8px 0;
}

.dsh-invest-downloads-dialog-footer {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 16px 13px;
  border-top: 1px solid var(--dsw-alias-border-l1, currentColor);
  background: var(--dsw-alias-bg-layer-2, transparent);
}

.dsh-invest-downloads-dialog-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-downloads-dialog-summary-label {
  flex: none;
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-downloads-dialog-summary-value {
  min-width: 0;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-dialog-foot {
  padding: 0;
}

/* 窄容器:标签回到上方，值占满整行。 */
@container dsh-invest-downloads-dialog (max-width: 440px) {
  .dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-dialog-field {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }

  .dsh-invest-downloads-dialog--sheet .dsh-invest-downloads-dialog-label {
    padding-top: 0;
  }
}

/* ---------- 月历 ---------- */


.dsh-invest-downloads-calendar-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dsh-invest-downloads-month {
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-downloads-icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
}

.dsh-invest-downloads-icon-button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

.dsh-invest-downloads-icon-button:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #3a6ff8));
  outline-offset: 1px;
}

.dsh-invest-downloads-weekdays,
.dsh-invest-downloads-days {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 2px;
}

.dsh-invest-downloads-weekday {
  text-align: center;
  font-size: 10px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-downloads-day {
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.dsh-invest-downloads-day:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, transparent);
}

.dsh-invest-downloads-day[data-selected='true'] {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  color: var(--dsw-alias-brand-text, inherit);
}

.dsh-invest-downloads-day:disabled {
  cursor: not-allowed;
  color: var(--dsw-alias-label-tertiary, inherit);
  opacity: 0.45;
}

.dsh-invest-downloads-day:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #3a6ff8));
  outline-offset: 1px;
}

/* 月历首行前面的空位:只是占位,不画按钮外观。 */
.dsh-invest-downloads-day.is-blank {
  cursor: default;
}

/* ---------- 标的选择器 ---------- */

.dsh-invest-downloads-symbol-body {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  min-height: 0;
}

.dsh-invest-downloads-symbol-main {
  display: flex;
  flex: 2 1 280px;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
  min-height: 0;
}

.dsh-invest-downloads-symbol-side {
  display: flex;
  flex: 1 1 150px;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
  padding-left: 10px;
  border-left: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-downloads-symbol-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  max-height: min(46vh, 320px);
  overflow-y: auto;
  list-style: none;
}

.dsh-invest-downloads-symbol-row {
  width: 100%;
  padding: 4px 7px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 11.5px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-downloads-symbol-row:hover {
  background: var(--dsw-alias-interactive-bg-hover, transparent);
}

.dsh-invest-downloads-symbol-row[aria-pressed='true'] {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  color: var(--dsw-alias-brand-text, inherit);
}

.dsh-invest-downloads-symbol-row:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #3a6ff8));
  outline-offset: -1px;
}

.dsh-invest-downloads-symbol-selected {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  min-height: 40px;
  max-height: min(46vh, 320px);
  overflow-y: auto;
}

.dsh-invest-downloads-symbol-chip {
  padding: 2px 7px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.dsh-invest-downloads-symbol-chip:hover {
  color: var(--dsw-alias-state-error-primary, inherit);
  border-color: var(--dsw-alias-state-error-primary, currentColor);
}

.dsh-invest-downloads-symbol-chip:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #3a6ff8));
  outline-offset: 1px;
}


/* ---------- 覆盖面板 ---------- */

























/* 覆盖条:段宽按时长,零长段靠 min-width 保住一个可见的标记。 */






/* ---------- 市场健康 ---------- */


















/* ---------- 存储 ---------- */






















/* ---------- 任务详情 ---------- */










/* 作用域说明:一行、次要色,不抢写按钮的注意力。 */

/* 删除是破坏性动作:颜色与普通写入口分开,不是靠位置提示。 */



/* 窄栏里标题与返回允许换行;四个 tab 收窄内边距,不靠横向滚动。 */
@container dsh-invest-trade (max-width: 560px) {

  .dsh-invest-downloads-tabs {
    gap: 2px;
  }

  .dsh-invest-downloads-tab {
    padding: 6px 7px;
  }

  /* 页头的「新建下载」换行后不要再顶到右边,否则会独占一行并悬在中间。 */

  /* 窄栏里六项合计三列会挤成难对齐的碎块,降到两列。 */
}

/* 详情的「单列 / 两列」跟着**弹窗**宽度走(弹窗是独立查询容器,见上面的 dialog 规则)。 */

/*
 * Vela 侧栏里的详情面板:header 里只有 tab 条(标题被清空)。高度与其它面板同一条
 * 共用规则(见本文件 .dsh-invest-chart-canvas .vela-panel-header),这里只改配色;
 * tab 自己压进 28px,不把 header 撑高。触屏仍保 40px 点按目标,见 pointer: coarse。
 */
.dsh-invest-stock-detail-panel .vela-panel-header {
  gap: 4px;
  border-bottom-color: var(--vela-border, var(--dsw-alias-border-l1, #e3e3e3));
  background: var(--vela-bg, var(--dsw-alias-bg-base, #fff));
}

/* tab 条从 body 吸顶版挪进 header:header 已有下边框,这里不再画第二条。 */
.dsh-invest-stock-detail-panel .vela-panel-header-slot .dsh-invest-instrument-tabs {
  position: static;
  z-index: auto;
  gap: 14px;
  padding: 0;
  border-bottom: 0;
  background: transparent;
}

.dsh-invest-stock-detail-panel .vela-panel-header-slot .dsh-invest-instrument-tab {
  min-height: 28px;
  padding: 4px 0;
  font-size: 12.5px;
}

/*
 * 窄档把每一个侧栏面板(订单/Pine/详情,含 Vela 自带的对象树与数据窗口)
 * 从右栏改成贴着图表下沿的抽屉:300–380px 的右栏在窄容器里会把 K 线压成一条
 * (660px 容器只剩 300px 画布),抽屉只盖下半屏,上面仍看得见图。判据跟图表页
 * 自己的查询容器走,侧栏拖宽拖窄时同一份 DOM 来回切。最大化仍按 Vela 的
 * [data-maximized](铺满整块画布),不参与这条。
 *
 * 抽屉是页面内容,导航条是应用浮层(见 .dsh-invest-nav 的 z-index):层级必须
 * 低于导航 —— 竖栏自动收起时页面故意不让左边距,导航浮在画布上,抽屉一旦压过
 * 它,中等宽度下整条竖栏会被切掉。
 */
@container dsh-invest-chart (max-width: 860px) {
  .dsh-invest-chart-canvas .vela-panel:not([data-maximized]) {
    position: absolute;
    inset: auto 0 0 0;
    width: auto;
    max-width: none;
    height: clamp(190px, 50%, 520px);
    max-height: 100%;
    z-index: 9;
    overflow: hidden;
    border-inline-start: 0;
    border-top: 1px solid var(--vela-border, var(--dsw-alias-border-l1, #e3e3e3));
    box-shadow: 0 -12px 28px rgba(0, 0, 0, 0.12);
  }

  /*
   * 面板 body 常被写成 min-height:100%(ext 面板那一族),那会让它比抽屉多出
   * 一个 header 的高度、把内容顶到面板下边框之外;抽屉里高度由 flex 分配,
   * 内容自己滚动。
   */
  .dsh-invest-chart-canvas .vela-panel .vela-panel-body {
    min-height: 0;
  }

  /*
   * Vela 给多图格子的活动格画一圈 z-index:10 的描边。抽屉(9)要待在导航(10)下面,
   * 这圈描边就会浮到抽屉上;窄档抽屉是全宽的,描边本来就只画在抽屉外面。
   */
  .dsh-invest-chart-canvas .vela-ws-grid[data-multi='1'] .vela-cell[data-active='1']::after {
    z-index: 8;
  }

  /* 抽屉的宽度是容器给的,横向拖拽没有意义。 */
  .dsh-invest-chart-canvas .vela-panel .vela-panel-resizer {
    display: none;
  }

  /*
   * 抽屉只有约 300px 高:逐笔列自己的 320px 滚动区会变成「抽屉里再套一层滚动」,
   * 最后几笔要滚两次才看得到。抽屉里让整个 body 只留一个滚动条。
   */
  .dsh-invest-chart-canvas .vela-panel:not([data-maximized]) .dsh-invest-ui-tape-list {
    max-height: none;
    overflow: visible;
  }
}

@media (pointer: coarse) {
  /* 触屏 header 跟着点按目标长高,但所有面板仍是同一条高度。 */
  .dsh-invest-chart-canvas .vela-panel-header {
    height: 42px;
  }

  .dsh-invest-stock-detail-panel .vela-panel-header-slot .dsh-invest-instrument-tab {
    min-height: 40px;
    padding: 9px 0;
  }
}

.dsh-invest-stock-detail-panel .vela-panel-body {
  padding: 0;
  overflow: hidden;
  background: var(--vela-bg, var(--dsw-alias-bg-base, #fff));
}

.dsh-invest-detail-tabs {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 2px;
  min-width: 0;
  height: 28px;
}

.dsh-invest-detail-tab {
  all: unset;
  box-sizing: border-box;
  flex: 0 1 auto;
  min-width: 0;
  padding: 3px 8px;
  border-radius: 5px;
  color: var(--vela-fg-muted, var(--dsw-alias-label-secondary, #606060));
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-detail-tab:hover {
  background: var(--vela-hover, var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06)));
  color: var(--vela-fg, var(--dsw-alias-label-primary, #202020));
}

.dsh-invest-detail-tab[aria-selected='true'] {
  background: var(--vela-surface-elev, var(--dsw-alias-bg-layer-2, #f5f5f5));
  color: var(--vela-fg-bright, var(--dsw-alias-label-primary, #202020));
  font-weight: 600;
}

.dsh-invest-detail-tab:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary, #4d6bfe));
  outline-offset: 1px;
}

.dsh-invest-stock-detail {
  --dsh-detail-up: var(--dsh-invest-up, #f6465d);
  --dsh-detail-down: var(--dsh-invest-down, #0ecb81);
  container-type: inline-size;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  color: var(--vela-fg, var(--dsw-alias-label-primary, #202020));
  background: var(--vela-bg, var(--dsw-alias-bg-base, #fff));
  font-size: 12px;
  line-height: 1.45;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-detail-meta {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--vela-border, var(--dsw-alias-border-l1, #e3e3e3));
  color: var(--vela-fg-muted, var(--dsw-alias-label-secondary, #606060));
  font-size: 11.5px;
}

.dsh-invest-detail-identity {
  display: flex;
  flex: 1 1 auto;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
}

.dsh-invest-detail-name {
  color: var(--vela-fg-bright, var(--dsw-alias-label-primary, #202020));
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-detail-code {
  flex: none;
  color: var(--vela-fg-muted, var(--dsw-alias-label-tertiary, #808080));
}

.dsh-invest-detail-info {
  all: unset;
  flex: none;
  box-sizing: border-box;
  width: 16px;
  height: 16px;
  border: 1px solid var(--vela-border, var(--dsw-alias-border-l1, #d0d0d0));
  border-radius: 50%;
  color: var(--vela-fg-muted, var(--dsw-alias-label-secondary, #606060));
  font-size: 10px;
  line-height: 14px;
  text-align: center;
  cursor: help;
}

.dsh-invest-detail-info:hover,
.dsh-invest-detail-info:focus-visible {
  border-color: var(--vela-fg-muted, var(--dsw-alias-label-secondary, #606060));
  color: var(--vela-fg, var(--dsw-alias-label-primary, #202020));
}

.dsh-invest-detail-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.dsh-invest-detail-state {
  padding: 18px 12px;
  color: var(--vela-fg-muted, var(--dsw-alias-label-secondary, #606060));
  font-size: 12px;
}

.dsh-invest-detail-error {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  color: var(--dsw-alias-state-error-primary, #d93026);
}

.dsh-invest-detail-retry {
  all: unset;
  box-sizing: border-box;
  padding: 4px 10px;
  border: 1px solid var(--dsw-alias-border-l2, #d5d5d5);
  border-radius: 6px;
  color: var(--dsw-alias-label-primary, #202020);
  cursor: pointer;
}

.dsh-invest-detail-retry:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}

@container (max-width: 300px) {
  .dsh-invest-detail-meta {
    flex-wrap: wrap;
  }

  .dsh-invest-detail-identity {
    flex-basis: 100%;
  }

}


/* 资讯按流水列表排,不做卡片:行与行之间只有一条分隔线。 */
.dsh-invest-detail-news {
  display: flex;
  flex-direction: column;
  gap: 10px;
  /* 左右不留内边距:外层 instrument-body 已给 12px,再叠一层就是 24px。 */
  padding: 2px 0 14px;
}

.dsh-invest-detail-news-list {
  display: flex;
  flex-direction: column;
}

.dsh-invest-detail-news-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 0;
  border-top: 1px solid var(--vela-border, var(--dsw-alias-border-l1, #e3e3e3));
  color: inherit;
  text-decoration: none;
}

.dsh-invest-detail-news-item:first-child {
  padding-top: 4px;
  border-top: 0;
}

.dsh-invest-detail-news-item[href]:hover .dsh-invest-detail-news-title {
  color: var(--vela-accent, var(--dsw-alias-brand-primary, #4d6bfe));
  text-decoration: underline;
  text-underline-offset: 2px;
}

.dsh-invest-detail-news-item[href]:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary, #4d6bfe));
  outline-offset: -2px;
}

.dsh-invest-detail-news-top {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-detail-news-source {
  min-width: 0;
  overflow: hidden;
  color: var(--vela-fg-muted, var(--dsw-alias-label-secondary, #606060));
  font-size: 10.5px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.dsh-invest-detail-news-time {
  flex: none;
  margin-left: auto;
  color: var(--vela-fg-muted, var(--dsw-alias-label-tertiary, #808080));
  font-size: 10.5px;
}

.dsh-invest-detail-news-title {
  color: var(--vela-fg, var(--dsw-alias-label-primary, #202020));
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.dsh-invest-detail-news-summary {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  color: var(--vela-fg-muted, var(--dsw-alias-label-secondary, #606060));
  font-size: 11.5px;
  line-height: 1.5;
}

.dsh-invest-detail-more {
  all: unset;
  align-self: center;
  box-sizing: border-box;
  padding: 4px 12px;
  border: 1px solid var(--dsw-alias-border-l2, #d5d5d5);
  border-radius: 6px;
  color: var(--vela-fg, var(--dsw-alias-label-primary, #202020));
  font-size: 11.5px;
  cursor: pointer;
}

.dsh-invest-detail-more:hover {
  background: var(--vela-hover, var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.05)));
}

/* 简况:一页尽调资料。抬头 → 数字带 → 段目录;15 段默认只展开前 3 段。 */
.dsh-invest-detail-profile {
  display: flex;
  flex-direction: column;
  gap: 0;
  padding: 4px 0 16px;
}

.dsh-invest-detail-profile-head {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 2px 2px 4px;
}

.dsh-invest-detail-profile-meta {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
}

.dsh-invest-detail-subtitle {
  overflow: hidden;
  color: var(--dsw-alias-label-secondary, #606060);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.01em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-detail-profile-updated {
  flex: none;
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/*
 * 数字带:上下各一条发丝线,中间是 4 个裸数字。不是四张卡片 ——
 * 卡片边框会把「营收 / 净利 / ROE / 毛利率」切成一堆同等重量的小块,
 * 而这里应该是「这一页最重要的一组事实」。
 */
.dsh-invest-detail-profile-figures {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 2px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
}

.dsh-invest-detail-profile-figures-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}

.dsh-invest-detail-profile-figures-caption {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-detail-profile-figures-period {
  flex: none;
  color: var(--dsw-alias-label-secondary, #606060);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-detail-profile-kpis {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 16px;
}

.dsh-invest-detail-profile-kpi {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-detail-profile-kpi:nth-child(2n) {
  padding-left: 14px;
  border-left: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
}

.dsh-invest-detail-profile-kpi-label {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-detail-profile-kpi-value {
  overflow: hidden;
  color: var(--dsw-alias-label-primary, #202020);
  font-size: 20px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.01em;
  line-height: 1.15;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-detail-profile-tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 30px;
  padding: 2px 2px 0;
}

.dsh-invest-detail-profile-count {
  flex: none;
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-detail-expand {
  all: unset;
  box-sizing: border-box;
  flex: none;
  padding: 4px 6px;
  border-radius: 6px;
  color: var(--dsw-alias-label-secondary, #606060);
  font-size: 11.5px;
  line-height: 1.3;
  cursor: pointer;
}

.dsh-invest-detail-expand:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  color: var(--dsw-alias-label-primary, #202020);
}

.dsh-invest-detail-expand:focus-visible,
.dsh-invest-detail-section-toggle:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary, #4d6bfe));
  outline-offset: 1px;
}

/* 折叠行:标题 + 右端一行摘要。摘要在展开前回答「这一段的第一个事实是什么」。 */
.dsh-invest-detail-section {
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
}

.dsh-invest-detail-section-toggle {
  all: unset;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 40px;
  padding: 8px 2px;
  cursor: pointer;
}

.dsh-invest-detail-section-caret {
  flex: none;
  width: 6px;
  height: 6px;
  margin: 0 2px 0 1px;
  border-right: 1.5px solid var(--dsw-alias-label-tertiary, #808080);
  border-bottom: 1.5px solid var(--dsw-alias-label-tertiary, #808080);
  transform: rotate(-45deg);
  transition: transform 120ms ease, border-color 120ms ease;
}

.dsh-invest-detail-section-toggle:hover .dsh-invest-detail-section-caret {
  border-color: var(--dsw-alias-label-primary, #202020);
}

.dsh-invest-detail-section[data-open='1'] .dsh-invest-detail-section-caret {
  transform: rotate(45deg);
}

.dsh-invest-detail-section-title {
  flex: 0 0 auto;
  max-width: 72%;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, #202020);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-detail-section-digest {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 11px;
  line-height: 1.3;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-detail-section-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0 2px 12px 19px;
  animation: dsh-invest-detail-profile-reveal 140ms ease-out;
}

/* 表格与图表要吃掉整行宽度:12 列的财务表在 320px 里本来就只能横滚。 */
.dsh-invest-detail-section-body.is-table {
  padding-left: 2px;
}

@keyframes dsh-invest-detail-profile-reveal {
  from { opacity: 0; transform: translateY(-2px); }
  to { opacity: 1; transform: none; }
}

.dsh-invest-detail-facts {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
  margin: 0;
  padding: 0 0 2px;
}

.dsh-invest-detail-fact {
  display: grid;
  grid-template-columns: minmax(58px, 27%) minmax(0, 1fr);
  gap: 10px;
  align-items: baseline;
  padding: 5px 0;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
}

.dsh-invest-detail-fact:last-child {
  border-bottom: 0;
}

.dsh-invest-detail-fact dt {
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 11.5px;
  line-height: 1.5;
}

.dsh-invest-detail-fact dd {
  min-width: 0;
  margin: 0;
  color: var(--dsw-alias-label-primary, #202020);
  font-size: 12.5px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.dsh-invest-detail-table-wrap {
  overflow-x: auto;
  margin: 0 0 4px;
  padding: 0 0 4px;
  scrollbar-width: thin;
}

/*
 * 宽表在窄栏里只露出前几列:右缘做一道渐隐,提示「还能横向滚」。
 * 只在窄容器里加 —— 宽栏里表格本来就放得下,渐隐会把最后一列吃掉。
 */
@container dsh-invest-instrument (max-width: 460px) {
  .dsh-invest-detail-table-wrap.is-wide {
    -webkit-mask-image: linear-gradient(to right, #000000 calc(100% - 18px), transparent);
    mask-image: linear-gradient(to right, #000000 calc(100% - 18px), transparent);
  }
}

.dsh-invest-detail-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11.5px;
  line-height: 1.45;
  white-space: nowrap;
}

.dsh-invest-detail-table th,
.dsh-invest-detail-table td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  text-align: left;
  vertical-align: baseline;
}

/* 首列钉住:财务表 12 列,横向滚动时「报告期」必须还在。 */
.dsh-invest-detail-table th:first-child,
.dsh-invest-detail-table td:first-child {
  position: sticky;
  left: 0;
  z-index: 1;
  padding-left: 2px;
  background: var(--dsw-alias-bg-base, #ffffff);
}

.dsh-invest-detail-table th {
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 10.5px;
  font-weight: 500;
}

.dsh-invest-detail-table tbody td:first-child {
  color: var(--dsw-alias-label-primary, #202020);
  font-weight: 500;
}

.dsh-invest-detail-table tbody tr:hover td {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.08));
}

.dsh-invest-detail-table tbody tr:last-child td {
  border-bottom: 0;
}

.dsh-invest-detail-table .is-numeric {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-detail-text {
  margin: 0;
  max-width: 68ch;
  padding: 2px 0 4px;
  color: var(--dsw-alias-label-secondary, #606060);
  font-size: 12.5px;
  line-height: 1.75;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

/* 报告期并排柱:营收 / 净利共用一个零线,亏损期画到零线下方。 */
.dsh-invest-detail-profile-chart {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 6px 2px 10px;
}

.dsh-invest-detail-profile-legend {
  display: flex;
  gap: 14px;
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 10.5px;
}

.dsh-invest-detail-profile-legend span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.dsh-invest-detail-profile-legend span::before {
  content: '';
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 2px;
  background: var(--dsw-alias-state-business-primary, #4d6bfe);
}

.dsh-invest-detail-profile-legend .is-profit::before {
  background: var(--dsw-alias-state-success-primary, #0ecb81);
}

.dsh-invest-detail-profile-plot {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 6px;
  align-items: end;
}

.dsh-invest-detail-profile-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.dsh-invest-detail-profile-columns {
  position: relative;
  height: 96px;
}

.dsh-invest-detail-profile-zero {
  position: absolute;
  right: 0;
  left: 0;
  height: 1px;
  background: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
}

.dsh-invest-detail-profile-bar {
  position: absolute;
  width: 38%;
  max-width: 34px;
  border-radius: 2px 2px 0 0;
}

.dsh-invest-detail-profile-bar.is-revenue {
  left: 4%;
  background: var(--dsw-alias-state-business-primary, #4d6bfe);
  opacity: 0.88;
}

.dsh-invest-detail-profile-bar.is-profit {
  right: 4%;
  background: var(--dsw-alias-state-success-primary, #0ecb81);
  opacity: 0.88;
}

.dsh-invest-detail-profile-bar.is-negative {
  border-radius: 0 0 2px 2px;
  opacity: 0.5;
}

.dsh-invest-detail-profile-bar-label {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 9px;
  letter-spacing: -0.01em;
  font-variant-numeric: tabular-nums;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 主营构成:标签与占比一行,占比条整行 —— 长中文名不会被挤成一条竖线。 */
.dsh-invest-detail-profile-composition-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: baseline;
  column-gap: 10px;
  row-gap: 4px;
}

.dsh-invest-detail-profile-composition-label {
  overflow: hidden;
  color: var(--dsw-alias-label-secondary, #606060);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-detail-profile-composition-value {
  color: var(--dsw-alias-label-primary, #202020);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-detail-profile-composition-track {
  grid-column: 1 / -1;
  height: 5px;
  overflow: hidden;
  border-radius: 3px;
  background: var(--dsw-alias-bg-layer-2, rgba(128, 128, 128, 0.12));
}

.dsh-invest-detail-profile-composition-fill {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: var(--dsw-alias-state-business-primary, #4d6bfe);
  opacity: 0.85;
}

@container dsh-invest-instrument (min-width: 560px) {
  .dsh-invest-detail-profile-kpis {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0;
  }

  .dsh-invest-detail-profile-kpi {
    padding: 2px 0 2px 16px;
    border-left: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  }

  .dsh-invest-detail-profile-kpi:nth-child(2n) {
    padding-left: 16px;
  }

  .dsh-invest-detail-profile-kpi:first-child {
    padding-left: 0;
    border-left: 0;
  }

  .dsh-invest-detail-profile-kpi-value {
    font-size: 22px;
  }

  .dsh-invest-detail-profile-columns {
    height: 132px;
  }

  .dsh-invest-detail-profile-bar {
    width: 32%;
    max-width: 56px;
  }

  .dsh-invest-detail-profile-bar.is-revenue {
    left: 9%;
  }

  .dsh-invest-detail-profile-bar.is-profit {
    right: 9%;
  }

  .dsh-invest-detail-facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 24px;
  }

  .dsh-invest-detail-fact {
    grid-template-columns: minmax(76px, 32%) minmax(0, 1fr);
  }
}

/* 自选右栏最窄时(约 250px):标签放上行、值放下行,值不再被挤成两三行。 */
@container dsh-invest-instrument (max-width: 300px) {
  .dsh-invest-detail-fact {
    grid-template-columns: minmax(0, 1fr);
    gap: 1px;
    padding: 6px 0;
  }

  .dsh-invest-detail-fact dt {
    font-size: 10.5px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-detail-section-body {
    animation: none;
  }

  .dsh-invest-detail-section-caret {
    transition: none;
  }
}

.dsh-invest-detail-warning {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  padding: 6px 8px;
  border: 1px solid var(--dsw-alias-state-warn-secondary, #e5c07b);
  border-radius: 6px;
  color: var(--dsw-alias-state-warn-label, #8a6d1b);
  font-size: 11px;
}

.dsh-invest-detail-depth {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 10px 14px;
}

.dsh-invest-detail-book {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}

.dsh-invest-detail-book-side {
  min-width: 0;
}

.dsh-invest-detail-tape {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding-top: 8px;
  border-top: 1px solid var(--vela-border, var(--dsw-alias-border-l1, #e3e3e3));
}

.dsh-invest-detail-tape .dsh-invest-ui-tape-list {
  max-height: 240px;
  overflow-y: auto;
  scrollbar-width: thin;
}

.dsh-invest-detail-tape-state {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 10px 0;
  color: var(--vela-fg-muted, var(--dsw-alias-label-tertiary, #808080));
  font-size: 11.5px;
}

.dsh-invest-detail-tape-note {
  margin: 8px 2px 0;
  color: var(--vela-fg-muted, var(--dsw-alias-label-tertiary, #808080));
  font-size: 11px;
}

@container dsh-invest-instrument (min-width: 560px) {
  .dsh-invest-detail-book {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 18px;
  }

  .dsh-invest-detail-tape {
    padding-top: 0;
    border-top: 0;
  }

  .dsh-invest-detail-tape .dsh-invest-ui-tape-list {
    max-height: 320px;
  }
}

.dsh-invest-detail-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px 10px;
}

.dsh-invest-detail-stat {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-detail-stat-label {
  color: var(--vela-fg-muted, var(--dsw-alias-label-tertiary, #808080));
  font-size: 10.5px;
}

.dsh-invest-detail-stat-value {
  color: var(--vela-fg, var(--dsw-alias-label-primary, #202020));
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-detail-depth-time {
  color: var(--vela-fg-muted, var(--dsw-alias-label-tertiary, #808080));
  font-size: 10.5px;
  font-weight: 400;
}

.dsh-invest-detail-stale {
  padding: 5px 8px;
  border: 1px solid var(--dsw-alias-state-warn-secondary, #e5c07b);
  border-radius: 6px;
  color: var(--dsw-alias-state-warn-label, #8a6d1b);
  font-size: 11px;
}

.dsh-invest-detail-depth-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}

.dsh-invest-detail-badge {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--vela-hover, var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06)));
  color: var(--vela-fg-muted, var(--dsw-alias-label-tertiary, #808080));
  font-size: 10.5px;
}

@container (max-width: 300px) {
  .dsh-invest-detail-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .dsh-invest-detail-fact dt {
    flex-basis: 70px;
  }
}

/* 下载任务页：按市场任务卡重设计后的版式。 */






























/* 已完成市场：和进行中卡同一视觉语言，但更紧凑。 */















/* 本地模拟盘安装页 */
.dsh-invest-provider-config-list { display: flex; flex-direction: column; gap: 12px; }
.dsh-invest-provider-config-card { display: flex; flex-direction: column; border: 1px solid var(--dsw-alias-border-l1,currentColor); border-radius: 10px; background: var(--dsw-alias-bg-layer-1,#fff); overflow: hidden; }
.dsh-invest-provider-config-head { display: flex; align-items: center; gap: 8px; }
.dsh-invest-provider-config-title { margin: 0; font-size: 13px; font-weight: 650; }
.dsh-invest-provider-config-plugin { margin-left: auto; padding: 1px 6px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05)); color: var(--dsw-alias-label-secondary,inherit); font-size: 10px; }
.dsh-invest-provider-config-desc { margin: 0; color: var(--dsw-alias-label-secondary,inherit); font-size: 11.5px; line-height: 1.6; }
.dsh-invest-provider-config-note { margin: 0; color: var(--dsw-alias-label-secondary,inherit); font-size: 11px; }
.dsh-invest-provider-config-foot { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--dsw-alias-label-secondary,inherit); font-size: 10.5px; }
.dsh-invest-provider-config { display: flex; flex-direction: column; gap: 12px; }
/* 插件页总览:标题 + 说明 + 大按钮,下面是分组行;无卡片、无逐源列表。 */
.dsh-invest-board { display: flex; flex-direction: column; }
.dsh-invest-board-head { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; column-gap: 12px; padding-bottom: 16px; border-bottom: .5px solid var(--dsw-alias-border-l2, currentColor); }
.dsh-invest-board-head-text { display: flex; min-width: 0; flex-direction: column; gap: 2px; }
.dsh-invest-board-title { margin: 0; color: var(--dsw-alias-label-primary, inherit); font-size: 14px; font-weight: 500; line-height: 20px; }
.dsh-invest-board-lede { max-width: 66ch; margin: 2px 0 0; color: var(--dsw-alias-label-tertiary, inherit); font-size: 12px; line-height: 18px; }
.dsh-invest-board-head-actions { grid-column: 2; grid-row: 1; display: flex; align-items: center; justify-content: flex-end; gap: 10px; }
.dsh-invest-board-badge { border: .5px solid var(--dsw-alias-border-l3, currentColor); border-radius: var(--dsw-radius-xs, 4px); padding: 1px 6px; color: var(--dsw-alias-label-secondary, inherit); font-size: 11px; line-height: 16px; white-space: nowrap; }
.dsh-invest-board-search { display: flex; align-items: center; gap: 8px; margin-top: 14px; border: .5px solid var(--dsw-alias-border-l3, currentColor); border-radius: var(--dsw-radius-md, 8px); padding: 0 10px; color: var(--dsw-alias-label-tertiary, inherit); background: var(--dsw-alias-bg-base, transparent); }
.dsh-invest-board-search input { min-width: 0; height: 32px; flex: 1; border: 0; outline: none; color: var(--dsw-alias-label-primary, inherit); background: transparent; font: inherit; font-size: 13px; }
.dsh-invest-board-search:focus-within { box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); }
.dsh-invest-board-section { display: flex; flex-direction: column; padding-top: 14px; }
.dsh-invest-board-section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding-bottom: 4px; }
.dsh-invest-board-section-title { margin: 0; color: var(--dsw-alias-label-tertiary, inherit); font-size: 12px; font-weight: 500; line-height: 18px; }
.dsh-invest-board-section-meta { color: var(--dsw-alias-label-tertiary, inherit); font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; }
.dsh-invest-board-row { display: flex; align-items: center; justify-content: space-between; gap: 8px 16px; padding: 14px 0; border-bottom: .5px solid var(--dsw-alias-border-l2, currentColor); }
.dsh-invest-board-row:last-child { border-bottom: 0; padding-bottom: 4px; }
.dsh-invest-board-row-text { display: flex; min-width: 0; flex: 1 1 auto; flex-direction: column; gap: 2px; }
.dsh-invest-board-row-title { color: var(--dsw-alias-label-primary, inherit); font-size: 14px; font-weight: 400; line-height: 22px; }
.dsh-invest-board-row-desc { color: var(--dsw-alias-label-tertiary, inherit); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
.dsh-invest-board-row-side { display: flex; flex: none; align-items: center; justify-content: flex-end; gap: 10px; }
.dsh-invest-board-row-meta { color: var(--dsw-alias-label-tertiary, inherit); font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
.dsh-invest-board-row-action { flex: none; }
.dsh-invest-board-group { display: flex; flex-direction: column; padding-top: 14px; }
.dsh-invest-board-group-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding-bottom: 2px; }
.dsh-invest-board-group-title { margin: 0; color: var(--dsw-alias-label-tertiary, inherit); font-size: 12px; font-weight: 500; line-height: 18px; }
.dsh-invest-board-group-meta { color: var(--dsw-alias-label-tertiary, inherit); font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; }
.dsh-invest-board-source { display: flex; align-items: center; justify-content: space-between; gap: 8px 16px; padding: 14px 0; border-bottom: .5px solid var(--dsw-alias-border-l2, currentColor); }
.dsh-invest-board-group > .dsh-invest-board-source:last-child { border-bottom: 0; padding-bottom: 4px; }
.dsh-invest-board-source-text { display: flex; min-width: 0; flex: 1 1 auto; flex-direction: column; gap: 2px; }
.dsh-invest-board-source-link { appearance: none; display: inline-flex; width: fit-content; max-width: 100%; align-items: center; border: 0; border-radius: var(--dsw-radius-sm, 8px); padding: 0; color: var(--dsw-alias-label-primary, inherit); background: transparent; font: inherit; font-size: 14px; font-weight: 400; line-height: 22px; text-align: left; cursor: pointer; }
.dsh-invest-board-source-link:hover { text-decoration: underline; text-underline-offset: 3px; }
.dsh-invest-board-source-chips { display: flex; flex-wrap: wrap; gap: 4px; padding-top: 4px; }
.dsh-invest-board-source-chip { border: .5px solid var(--dsw-alias-border-l3, currentColor); border-radius: 999px; padding: 0 8px; color: var(--dsw-alias-label-tertiary, inherit); font-size: 11px; line-height: 18px; white-space: nowrap; }
.dsh-invest-board-source-desc { color: var(--dsw-alias-label-tertiary, inherit); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
.dsh-invest-board-source-control { display: flex; flex: none; align-items: center; gap: 8px; }
.dsh-invest-board-source-state { display: inline-flex; align-items: center; gap: 5px; color: var(--dsw-alias-label-secondary, inherit); font-size: 12px; line-height: 18px; white-space: nowrap; }
.dsh-invest-board-source-state[data-tone='error'] { color: var(--dsw-alias-state-error-primary, inherit); }
.dsh-invest-board-source-state[data-tone='warning'] { color: var(--dsw-alias-state-warn-primary, inherit); }
.dsh-invest-board-source-gear { flex: none; }
@container dsh-invest (max-width: 560px) {
  .dsh-invest-board-source { flex-direction: column; align-items: stretch; }
  .dsh-invest-board-source-control { justify-content: space-between; }
}
/* 板式上的 provider 弹窗：宽度/高度在 className，滚动在 contentClassName，正文自带 padding。 */
.dsh-invest-provider-dialog { display: flex; width: min(640px, calc(100vw - 24px)); max-height: min(780px, calc(100vh - 24px)); flex-direction: column; overflow: hidden; padding-bottom: 0; }
.dsh-invest-provider-dialog-body { display: flex; flex: 1 1 auto; min-height: 0; flex-direction: column; overflow: hidden; padding-bottom: 0; }
.dsh-invest-provider-dialog-surface { display: flex; min-height: 0; flex-direction: column; gap: 12px; overflow-y: auto; overscroll-behavior: contain; padding: 2px 0 24px; }
.dsh-invest-board-foot { margin: 14px 0 0; color: var(--dsw-alias-label-tertiary, inherit); font-size: 12px; line-height: 18px; }
@container dsh-invest (max-width: 480px) {
  .dsh-invest-board-row { flex-direction: column; align-items: stretch; }
  .dsh-invest-board-row-side { justify-content: space-between; }
}
/* 场景选择:说明、按场景折叠、候选单行。 */
.dsh-invest-scene-desc { margin: 2px 0 0; max-width: 72ch; color: var(--dsw-alias-label-tertiary, inherit); font-size: 12px; line-height: 18px; }
.dsh-invest-scene { display: flex; flex-direction: column; border-bottom: .5px solid var(--dsw-alias-border-l2, currentColor); }
.dsh-invest-scene:last-child { border-bottom: 0; }
.dsh-invest-scene-head { display: flex; align-items: center; justify-content: space-between; gap: 8px 12px; padding: 8px 0; }
.dsh-invest-scene-toggle { appearance: none; display: flex; min-width: 0; flex: 1 1 auto; align-items: center; gap: 6px; border: 0; border-radius: var(--dsw-radius-sm, 8px); padding: 0; color: var(--dsw-alias-label-primary, inherit); background: transparent; font: inherit; text-align: left; cursor: pointer; }
.dsh-invest-scene-toggle:hover .dsh-invest-scene-title { text-decoration: underline; text-underline-offset: 3px; }
.dsh-invest-scene-title { flex: none; font-size: 13px; font-weight: 500; line-height: 20px; }
.dsh-invest-scene-meta { min-width: 0; overflow: hidden; color: var(--dsw-alias-label-tertiary, inherit); font-size: 12px; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-scene-side { display: flex; flex: none; align-items: center; gap: 8px; }
.dsh-invest-scene-count { color: var(--dsw-alias-label-tertiary, inherit); font-size: 11.5px; line-height: 18px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.dsh-invest-scene-alert { width: 7px; height: 7px; flex: none; border-radius: 999px; background: var(--dsw-alias-state-warn-primary, currentColor); }
.dsh-invest-scene-pin { border: .5px solid var(--dsw-alias-brand-primary, var(--dsw-alias-border-l3, currentColor)); border-radius: 999px; padding: 0 7px; color: var(--dsw-alias-brand-primary, inherit); font-size: 11px; line-height: 18px; white-space: nowrap; }
.dsh-invest-scene-body { display: flex; flex-direction: column; padding: 0 0 6px 20px; }
.dsh-invest-scene-note { margin: 2px 0 4px; color: var(--dsw-alias-label-tertiary, inherit); font-size: 11.5px; line-height: 17px; }
.dsh-invest-scene-note-warn { color: var(--dsw-alias-state-warn-primary, inherit); }
.dsh-invest-scene-candidate { display: flex; align-items: center; justify-content: space-between; gap: 8px 12px; padding: 5px 0; }
.dsh-invest-scene-candidate-text { display: flex; min-width: 0; flex: 1 1 auto; align-items: baseline; gap: 8px; }
.dsh-invest-scene-candidate-source { flex: none; color: var(--dsw-alias-label-primary, inherit); font-size: 12.5px; line-height: 18px; }
.dsh-invest-scene-candidate-meta { min-width: 0; overflow: hidden; color: var(--dsw-alias-label-tertiary, inherit); font-size: 11.5px; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-scene-candidate-side { display: flex; flex: none; align-items: center; gap: 10px; }
.dsh-invest-scene-weight { color: var(--dsw-alias-label-tertiary, inherit); font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; }
.dsh-invest-scene-weight[data-max='true'] { color: var(--dsw-alias-label-primary, inherit); font-weight: 600; }
.dsh-invest-scene-candidate[data-pinned='true'] .dsh-invest-scene-candidate-source { color: var(--dsw-alias-brand-primary, inherit); }
@container dsh-invest (max-width: 520px) {
  .dsh-invest-scene-head { flex-wrap: wrap; }
  .dsh-invest-scene-meta { white-space: normal; }
  .dsh-invest-scene-candidate { flex-wrap: wrap; }
  .dsh-invest-scene-candidate-side { width: 100%; justify-content: space-between; }
  .dsh-invest-scene-body { padding-left: 0; }
}
/* 行页的平铺段:段间发丝线,不套卡片。 */
.dsh-invest-provider-coverage { display: flex; gap: 6px; flex-wrap: wrap; color: var(--dsw-alias-label-secondary, inherit); font-size: 11.5px; line-height: 1.6; }
.dsh-invest-provider-coverage-label { color: var(--dsw-alias-label-tertiary, inherit); }
.dsh-invest-provider-chips { display: flex; flex-wrap: wrap; gap: 2px 8px; color: var(--dsw-alias-label-tertiary, inherit); font-size: 10.5px; }
.dsh-invest-source-chip + .dsh-invest-source-chip::before { content: '·'; margin-right: 5px; }
.dsh-invest-provider-docs { align-self: flex-start; color: var(--dsw-alias-brand-primary, var(--dsw-alias-label-primary, inherit)); font-size: 11.5px; text-decoration: none; }
.dsh-invest-provider-docs:hover { text-decoration: underline; }
.dsh-invest-provider-section-title { margin: 0; color: var(--dsw-alias-label-primary, inherit); font-size: 12.5px; font-weight: 500; }
.dsh-invest-provider-section { display: flex; flex-direction: column; gap: 8px; padding: 10px 0 2px; border-top: 1px solid var(--dsw-alias-border-l1, currentColor); }
.dsh-invest-provider-note { margin: 0; color: var(--dsw-alias-label-secondary, inherit); font-size: 11.5px; }
/*
 * 插件详情页的徽章与「注册内容」分区。
 * 徽章贴在宿主标题旁：圆点/文字式，不用彩色块；分区按 §4.3「无卡片」只给发丝线。
 */
.dsh-invest-plugin-badges { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-left: 8px; }
.dsh-invest-plugin-badge { padding: 1px 7px; border-radius: 999px; background: var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.1)); color: var(--dsw-alias-label-secondary, inherit); font-size: 10.5px; line-height: 1.6; white-space: nowrap; }
.dsh-invest-plugin-badge[data-tone="warn"] { color: var(--dsw-alias-state-warn-primary, inherit); }
.dsh-invest-plugin-badge[data-tone="muted"] { color: var(--dsw-alias-label-tertiary, inherit); }
.dsh-invest-plugin-section { display: flex; flex-direction: column; gap: 7px; padding: 11px 0 2px; border-top: 1px solid var(--dsw-alias-border-l1, currentColor); }
.dsh-invest-plugin-section-title { margin: 0; color: var(--dsw-alias-label-primary, inherit); font-size: 12.5px; font-weight: 500; }
.dsh-invest-plugin-section-row { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.dsh-invest-plugin-section-label { flex: none; color: var(--dsw-alias-label-tertiary, inherit); font-size: 11px; }
.dsh-invest-plugin-ids { display: flex; flex-wrap: wrap; gap: 4px 6px; min-width: 0; }
.dsh-invest-plugin-id { padding: 0 5px; border-radius: 4px; background: var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.08)); color: var(--dsw-alias-label-secondary, inherit); font-size: 10.5px; line-height: 1.7; }
.dsh-invest-plugin-section-note { margin: 0; color: var(--dsw-alias-label-tertiary, inherit); font-size: 11px; line-height: 1.6; }
.dsh-invest-plugin-section-error { color: var(--dsw-alias-state-error-primary, inherit); }
/*
 * 「设置 → 数据源」管理板（doc 24 §5）：摘要 → 搜索/筛选 → 分组 → 行。
 * 无卡片：分组靠标题 + 发丝线；行是「标题 + chips + 一句说明 | 状态 | 在用 | 齿轮」。
 * 响应式走容器查询（面板宽度随侧栏变，视口不动）。
 */
.dsh-invest-board { /* dup-ok: provider board 的容器与旧 board 共用类名，布局由各自面板作用域决定 */ container: dsh-invest-board / inline-size; display: flex; flex-direction: column; gap: 10px; }
.dsh-invest-board-summary { margin: 0; color: var(--dsw-alias-label-secondary, inherit); font-size: 11.5px; }
.dsh-invest-board-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dsh-invest-board-search { /* dup-ok: provider board 的搜索框是 input 元素，旧 board 是容器 */ flex: 1; min-width: 160px; padding: 6px 9px; border: 1px solid var(--dsw-alias-border-l2, currentColor); border-radius: 8px; background: transparent; color: inherit; font-size: 12px; }
.dsh-invest-board-filters { display: inline-flex; gap: 2px; }
.dsh-invest-board-filter { padding: 4px 9px; border: 0; border-radius: 7px; background: transparent; color: var(--dsw-alias-label-tertiary, inherit); font-size: 11.5px; cursor: pointer; }
.dsh-invest-board-filter[aria-pressed="true"] { background: var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.1)); color: var(--dsw-alias-label-primary, inherit); }
.dsh-invest-board-note { margin: 0; color: var(--dsw-alias-label-tertiary, inherit); font-size: 11.5px; line-height: 1.6; }
.dsh-invest-board-error { color: var(--dsw-alias-state-error-primary, inherit); }
.dsh-invest-board-skeleton { display: flex; flex-direction: column; gap: 6px; }
.dsh-invest-board-skeleton-label { color: var(--dsw-alias-label-tertiary, inherit); font-size: 12px; }
.dsh-invest-board-skeleton-row { height: 26px; border-radius: 6px; background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.14)); }
.dsh-invest-board-components { padding-top: 8px; border-top: 1px solid var(--dsw-alias-border-l1, currentColor); }
.dsh-invest-board-group { /* dup-ok: provider board 的分组无内边距，旧 board 有 */ display: flex; flex-direction: column; }
.dsh-invest-board-group-head { /* dup-ok: provider board 的组头是按钮，旧 board 是 div */ display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 0 5px; border: 0; border-top: 1px solid var(--dsw-alias-border-l1, currentColor); background: transparent; color: var(--dsw-alias-label-tertiary, inherit); text-align: left; cursor: pointer; }
.dsh-invest-board-group-title { /* dup-ok: provider board 的组标题继承壳，旧 board 独立字号 */ font-size: 12px; font-weight: 500; }
.dsh-invest-board-group-meta { /* dup-ok: provider board 的组 meta 靠右，旧 board 用 space-between */ margin-left: auto; color: var(--dsw-alias-label-tertiary, inherit); font-size: 10.5px; }
.dsh-invest-board-chevron { color: var(--dsw-alias-label-tertiary, inherit); font-size: 10px; }
.dsh-invest-board-row { /* dup-ok: provider board 的 row 是行容器，旧 board 是按钮行 */ border-top: 1px solid var(--dsw-alias-border-l1, currentColor); }
.dsh-invest-board-row:first-of-type { border-top: 0; }
.dsh-invest-board-row-line { display: flex; align-items: flex-start; gap: 4px; }
.dsh-invest-board-row-main { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; grid-template-areas: "title state usage" "meta state usage"; align-items: center; gap: 2px 10px; flex: 1; min-width: 0; padding: 8px 4px; border: 0; background: transparent; color: inherit; text-align: left; cursor: pointer; }
.dsh-invest-board-row-main:hover { background: var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.06)); }
.dsh-invest-board-row-title { /* dup-ok: provider board 的标题是行内文本，旧 board 是列表标题 */ grid-area: title; font-size: 13px; font-weight: 560; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-board-row-chips { grid-area: meta; display: flex; flex-wrap: wrap; gap: 2px 6px; color: var(--dsw-alias-label-tertiary, inherit); font-size: 10.5px; }
.dsh-invest-board-row-desc { /* dup-ok: provider board 的描述默认折叠，旧 board 常显 */ display: none; grid-area: desc; margin: 0; color: var(--dsw-alias-label-tertiary, inherit); font-size: 11.5px; }
.dsh-invest-board-row-status { grid-area: state; display: inline-flex; align-items: center; gap: 5px; color: var(--dsw-alias-label-secondary, inherit); font-size: 11px; white-space: nowrap; }
.dsh-invest-board-row-status[data-tone="error"] { color: var(--dsw-alias-state-error-primary, inherit); }
.dsh-invest-board-row-status[data-tone="warning"] { color: var(--dsw-alias-state-warn-primary, inherit); }
.dsh-invest-board-row-usage { grid-area: usage; color: var(--dsw-alias-label-tertiary, inherit); font-size: 10.5px; white-space: nowrap; }
.dsh-invest-board-row-gear { flex: none; width: 28px; height: 28px; margin-top: 5px; border: 0; border-radius: 7px; background: transparent; color: var(--dsw-alias-label-tertiary, inherit); font-size: 13px; cursor: pointer; }
.dsh-invest-board-row-gear:hover { background: var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.1)); color: var(--dsw-alias-label-primary, inherit); }
.dsh-invest-board-row-body { display: flex; flex-direction: column; gap: 4px; padding: 2px 4px 10px 16px; }
.dsh-invest-board-row-coverage { margin: 0; color: var(--dsw-alias-label-secondary, inherit); font-size: 11.5px; line-height: 1.6; }
.dsh-invest-board-row-label { margin-right: 6px; color: var(--dsw-alias-label-tertiary, inherit); }
.dsh-invest-board-row-counts { margin: 0; color: var(--dsw-alias-label-tertiary, inherit); font-size: 11px; }
.dsh-invest-board-row-error { margin: 0; color: var(--dsw-alias-state-error-primary, inherit); font-size: 11px; }
.dsh-invest-board-row-note { margin: 0; color: var(--dsw-alias-label-tertiary, inherit); font-size: 11px; }
.dsh-invest-board-row-docs { align-self: flex-start; color: var(--dsw-alias-brand-primary, var(--dsw-alias-label-primary, inherit)); font-size: 11.5px; text-decoration: none; }
.dsh-invest-board-row-docs:hover { text-decoration: underline; }
.dsh-invest-board-dialog.dsh-invest-board-dialog { width: min(640px, calc(100vw - 48px)); }
.dsh-invest-board-dialog-body { display: flex; flex-direction: column; gap: 10px; }
.dsh-invest-board-dialog-fields { display: flex; flex-direction: column; gap: 12px; }
@container dsh-invest-board (min-width: 560px) {
  /* 宽容器才显示一句说明，并把它排成第二行的整行。 */
  .dsh-invest-board-row-main { grid-template-areas: "title state usage" "desc desc desc"; }
  .dsh-invest-board-row-desc { display: block; }
}
@container dsh-invest-board (max-width: 420px) {
  .dsh-invest-board-row-chips { display: none; }
  .dsh-invest-board-row-usage { display: none; }
}

.dsh-invest-provider-config-form { display: flex; flex-direction: column; gap: 10px; padding: 12px; border: 1px solid var(--dsw-alias-border-l1,currentColor); border-radius: 10px; background: var(--dsw-alias-bg-layer-1,#fff); }
.dsh-invest-provider-config-form-head { display: flex; align-items: flex-start; gap: 9px; }
.dsh-invest-provider-config-form-head > span:nth-child(2) { flex: 1; min-width: 0; }
.dsh-invest-provider-config-form-head h4 { margin: 0; font-size: 13px; }
.dsh-invest-provider-config-form-icon { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 7px; background: var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05)); }
.dsh-invest-provider-config-head-actions { display: flex; flex: none; align-items: center; gap: 6px; margin-left: auto; }
.dsh-invest-provider-config-refresh { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border: 1px solid var(--dsw-alias-border-l1,currentColor); border-radius: 8px; background: transparent; color: inherit; cursor: pointer; }
.dsh-invest-provider-config-plugin-link { display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 9px; border: 1px solid var(--dsw-alias-border-l2,currentColor); border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary,inherit); font: inherit; font-size: 11.5px; white-space: nowrap; cursor: pointer; }
.dsh-invest-provider-config-plugin-link:hover { background: var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1)); color: var(--dsw-alias-label-primary,inherit); }
.dsh-invest-provider-config-plugin-link:focus-visible,
.dsh-invest-provider-config-refresh:focus-visible { outline: var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,#4d6bfe); outline-offset: 1px; }
.dsh-invest-provider-config-picker-field { gap: 6px; }
.dsh-invest-provider-picker { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 46px; padding: 7px 10px; border: 1px solid var(--dsw-alias-border-l2,currentColor); border-radius: 9px; background: var(--dsw-alias-bg-layer-2,transparent); color: inherit; font: inherit; text-align: left; cursor: pointer; }
.dsh-invest-provider-picker:hover { border-color: var(--dsw-alias-border-l3,currentColor); }
.dsh-invest-provider-picker:focus-visible { outline: var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,#4d6bfe); outline-offset: 1px; }
.dsh-invest-provider-picker:disabled { opacity: .55; cursor: default; }
.dsh-invest-provider-picker-main { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; }
.dsh-invest-provider-picker-name { overflow: hidden; font-size: 13px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-provider-picker-sub { display: flex; align-items: center; gap: 6px; min-width: 0; }
.dsh-invest-provider-picker-id { overflow: hidden; color: var(--dsw-alias-label-tertiary,inherit); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-provider-picker-plugin { flex: none; overflow: hidden; max-width: 190px; padding: 0 6px; border: 1px solid var(--dsw-alias-border-l2,currentColor); border-radius: 999px; color: var(--dsw-alias-label-tertiary,inherit); font-size: 9.5px; line-height: 16px; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-provider-picker-dot { flex: none; width: 7px; height: 7px; border: 1px solid var(--dsw-alias-border-l3,currentColor); border-radius: 50%; background: transparent; }
.dsh-invest-provider-picker-dot[data-configured="true"] { border-color: var(--dsw-alias-state-success-primary,currentColor); background: var(--dsw-alias-state-success-primary,currentColor); }
.dsh-invest-provider-picker-chevron { flex: none; color: var(--dsw-alias-label-tertiary,inherit); transition: transform .15s ease; }
.dsh-invest-provider-picker-chevron[data-open="true"] { transform: rotate(180deg); }
.dsh-invest-provider-picker-pop { position: fixed; z-index: 1200; box-sizing: border-box; display: flex; flex-direction: column; padding: 4px; border-radius: 12px; background: var(--dsw-alias-bg-layer-1,#fff); box-shadow: var(--dsw-elevation-prominent,0 12px 32px rgba(0,0,0,.18)); }
.dsh-invest-provider-picker-search { display: flex; flex: none; align-items: center; gap: 7px; padding: 7px 9px; border-bottom: 1px solid var(--dsw-alias-border-l2,currentColor); color: var(--dsw-alias-label-tertiary,inherit); }
.dsh-invest-provider-picker-search input { flex: 1; min-width: 0; padding: 0; border: 0; outline: 0; background: transparent; color: var(--dsw-alias-label-primary,inherit); font: inherit; font-size: 12.5px; }
.dsh-invest-provider-picker-list { flex: 1; min-height: 0; overflow-y: auto; padding: 4px; }
.dsh-invest-provider-picker-group { display: flex; flex-direction: column; gap: 1px; }
.dsh-invest-provider-picker-group + .dsh-invest-provider-picker-group { margin-top: 4px; padding-top: 4px; border-top: 1px solid var(--dsw-alias-border-l2,currentColor); }
.dsh-invest-provider-picker-group-label { display: flex; align-items: center; gap: 6px; padding: 5px 8px 3px; color: var(--dsw-alias-label-tertiary,inherit); font-size: 10.5px; }
.dsh-invest-provider-picker-group-count { font-variant-numeric: tabular-nums; opacity: .7; }
.dsh-invest-provider-picker-option { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 38px; padding: 6px 8px; border: 0; border-radius: 8px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.dsh-invest-provider-picker-option[data-active="true"],
.dsh-invest-provider-picker-option:hover { background: var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1)); }
.dsh-invest-provider-picker-option[aria-selected="true"] { box-shadow: inset 2px 0 0 var(--dsw-alias-brand-primary,currentColor); }
.dsh-invest-provider-picker-option-main { display: flex; flex: 1; flex-direction: column; gap: 1px; min-width: 0; }
.dsh-invest-provider-picker-option-name { overflow: hidden; font-size: 12.5px; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-provider-picker-option-id { overflow: hidden; color: var(--dsw-alias-label-tertiary,inherit); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-provider-picker-check { flex: none; color: var(--dsw-alias-state-success-primary,currentColor); }
.dsh-invest-provider-picker-empty { margin: 0; padding: 14px 10px; color: var(--dsw-alias-label-tertiary,inherit); font-size: 12px; }
.dsh-invest-exchange-suggest { display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 1px solid var(--dsw-alias-border-l2,currentColor); border-left: 2px solid var(--dsw-alias-brand-primary,currentColor); border-radius: 9px; background: var(--dsw-alias-bg-layer-2,transparent); }
.dsh-invest-exchange-suggest-text { margin: 0; font-size: 12.5px; }
.dsh-invest-provider-config-cards { display: flex; flex-direction: column; gap: 8px; }
.dsh-invest-provider-config-card-head { display: flex; align-items: center; gap: 8px; width: 100%; padding: 9px 10px; border: 0; border-radius: 9px; background: transparent; color: inherit; text-align: left; cursor: pointer; }
.dsh-invest-provider-config-card-head:hover { background: var(--dsw-alias-bg-layer-2,rgba(127,127,127,.08)); }
.dsh-invest-provider-config-summary { margin-left: auto; color: var(--dsw-alias-label-secondary,inherit); font-size: 10.5px; }
.dsh-invest-provider-config-card-body { display: flex; flex-direction: column; gap: 9px; padding: 0 10px 10px; }
.dsh-invest-provider-config-pager { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.dsh-invest-provider-config-pager span { color: var(--dsw-alias-label-secondary,inherit); font-size: 11px; }
.dsh-invest-provider-config-list-head { display: flex; align-items: center; gap: 7px; margin-top: 2px; font-size: 12px; font-weight: 600; }
.dsh-invest-provider-config-connections-title { margin: 10px 0 0; font-size: 13px; }
.dsh-invest-provider-config-connections-desc { margin: 0 0 4px; color: var(--dsw-alias-label-secondary,inherit); font-size: 11px; line-height: 1.6; }
/*
 * 标的详情页（窄屏整页 / 宽屏右栏）。
 *
 * 它是自包含的一页:header 在滚动容器外、tab 条在滚动容器内吸顶。两种落点只差
 * 一个 variant 类,不按宽度分支渲染 —— 同一份 DOM 在窄栏里收紧,不 remount。
 */
.dsh-invest-instrument-detail {
  --dsh-detail-up: var(--dsh-invest-up, #f6465d);
  --dsh-detail-down: var(--dsh-invest-down, #0ecb81);
  container: dsh-invest-instrument / inline-size;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, #202020);
  background: var(--dsw-alias-bg-base, #fff);
  font-size: 13px;
  line-height: 1.45;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-instrument-header {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
  box-sizing: border-box;
  min-height: 48px;
  padding: 4px 6px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  background: var(--dsw-alias-bg-base, #fff);
}

.dsh-invest-instrument-icon-button,
.dsh-invest-instrument-arrow {
  all: unset;
  box-sizing: border-box;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 10px;
  color: var(--dsw-alias-label-secondary, #606060);
  cursor: pointer;
}

.dsh-invest-instrument-icon-button:hover,
.dsh-invest-instrument-arrow:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  color: var(--dsw-alias-label-primary, #202020);
}

.dsh-invest-instrument-icon-button:focus-visible,
.dsh-invest-instrument-arrow:focus-visible,
.dsh-invest-instrument-tab:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary, #4d6bfe));
  outline-offset: 1px;
}

.dsh-invest-instrument-arrow:disabled {
  opacity: 0.35;
  cursor: default;
}

.dsh-invest-instrument-switcher {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  /* 左/右翻页与标题作为**一组**居中:< > 紧贴标题两侧,而不是贴到返回/搜索按钮。 */
  justify-content: center;
  gap: 2px;
  min-width: 0;
  /* 纵向手势给页面滚动;横向手势由 pointer 处理切标的。 */
  touch-action: pan-y;
  user-select: none;
}

.dsh-invest-instrument-identity {
  display: flex;
  flex: 0 1 auto;
  max-width: 62%;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  min-width: 0;
  text-align: center;
}

.dsh-invest-instrument-name {
  max-width: 100%;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, #202020);
  font-size: 15px;
  font-weight: 600;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-instrument-meta {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  max-width: 100%;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 11px;
  white-space: nowrap;
}

.dsh-invest-instrument-header-price {
  display: none;
  flex: none;
  align-items: baseline;
}

.dsh-invest-instrument-header-quote {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-instrument-header-quote strong {
  font-size: 13px;
  font-weight: 650;
  line-height: 16px;
}

.dsh-invest-instrument-header-quote span {
  font-size: 11px;
  line-height: 16px;
}

.dsh-invest-instrument-header-quote.is-up {
  color: var(--dsh-detail-up);
}

.dsh-invest-instrument-header-quote.is-down {
  color: var(--dsh-detail-down);
}

.dsh-invest-instrument-code {
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-instrument-venue,
.dsh-invest-instrument-position {
  flex: none;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.08));
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 10px;
  line-height: 16px;
}


/*
 * 详情页中间的 Vela K 线。阶段区高度固定、画布绝对铺满:Vela 自己用容器尺寸做
 * 首帧布局,父级高度变来变去会让它每次 ResizeObserver 都重排一遍。
 */
.dsh-invest-instrument-chart-block {
  padding: 0 0 6px;
}

/* 新详情布局：chart 的叠加层需要一个相对定位的 stage；叠加层默认不吃指针。 */
.dsh-invest-instrument-chart-stage-wrap {
  position: relative;
}

.dsh-invest-instrument-chart-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.dsh-invest-instrument-detail.is-dock {
  height: 100%;
}

.dsh-invest-instrument-dock-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 0 12px;
}

.dsh-invest-instrument-detail.is-dock .dsh-invest-instrument-tabs {
  padding: 0 8px;
  gap: 12px;
}

.dsh-invest-instrument-overlay {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  pointer-events: auto;
  background: var(--dsw-alias-bg-base, #fff);
}

.dsh-invest-instrument-overlay[hidden] {
  display: none;
}

.dsh-invest-instrument-overlay > * {
  flex: 1 1 auto;
  min-height: 0;
}

.dsh-invest-instrument-dialog {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.dsh-invest-instrument-dialog > * {
  flex: 1 1 auto;
  min-height: 0;
}

.dsh-invest-instrument-overlay .dsh-invest-instrument-detail {
  width: min(1100px, 100%);
  margin: 0 auto;
}

.dsh-invest-instrument-contract {
  padding: 0 5px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  border-radius: 4px;
  color: var(--dsw-alias-label-secondary, #606060);
  font-size: 10px;
  line-height: 1.6;
  white-space: nowrap;
}

/* 周期条:与 Binance 的行情页一样是「一行文字 + 选中下划线」,不是一排胶囊。 */
.dsh-invest-instrument-chart-head {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 4px 8px 0 12px;
}

.dsh-invest-instrument-periods {
  display: flex;
  flex: 1 1 auto;
  justify-content: flex-start;
  gap: 16px;
  min-width: 0;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
}

.dsh-invest-instrument-periods::-webkit-scrollbar {
  display: none;
}

.dsh-invest-instrument-period {
  all: unset;
  box-sizing: border-box;
  flex: none;
  padding: 7px 0;
  border-bottom: 2px solid transparent;
  color: var(--dsw-alias-label-secondary, #606060);
  font-size: 13px;
  line-height: 1.2;
  cursor: pointer;
  white-space: nowrap;
}

.dsh-invest-instrument-period:hover {
  color: var(--dsw-alias-label-primary, #202020);
}

.dsh-invest-instrument-period[aria-pressed='true'] {
  border-bottom-color: var(--dsw-alias-brand-primary, #4d6bfe);
  color: var(--dsw-alias-label-primary, #202020);
  font-weight: 600;
}

.dsh-invest-instrument-period:focus-visible,
.dsh-invest-instrument-chart-retry:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary, #4d6bfe));
  outline-offset: 1px;
}

.dsh-invest-instrument-chart-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}

.dsh-invest-instrument-chart-action {
  all: unset;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 7px;
  color: var(--dsw-alias-label-secondary, #606060);
  cursor: pointer;
}

.dsh-invest-instrument-chart-action:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  color: var(--dsw-alias-label-primary, #202020);
}

.dsh-invest-instrument-chart-action:disabled {
  opacity: 0.35;
  cursor: default;
}

.dsh-invest-instrument-chart-action:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary, #4d6bfe));
  outline-offset: 1px;
}

/*
 * 指标菜单:锚在周期条右侧的两个按钮下面。它盖在 K 线上,但仍在详情页的
 * 滚动容器里 —— 菜单不超过 260px,画布本身就有 280-360px,足够放下。
 */
.dsh-invest-instrument-indicator-menu {
  position: absolute;
  top: calc(100% + 2px);
  right: 8px;
  z-index: 5;
  box-sizing: border-box;
  width: min(220px, calc(100% - 16px));
  max-height: 260px;
  overflow: auto;
  padding: 4px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, #fff);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16);
  scrollbar-width: thin;
}

.dsh-invest-instrument-indicator-item {
  all: unset;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 7px 8px;
  border-radius: 6px;
  color: var(--dsw-alias-label-primary, #202020);
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-instrument-indicator-item:hover,
.dsh-invest-instrument-indicator-item:focus-visible {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
}

.dsh-invest-instrument-indicator-state {
  flex: none;
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 10px;
}

/*
 * Vela 设置对话框的 fixed 宿主。它必须在详情页的 container-type 之外(否则 fixed
 * 会被包含块困住),所以挂在 body 上;pointer-events 只交给对话框自己,外面的
 * 页面仍可点(这是非模态设置面板的语义)。
 */
.dsh-invest-instrument-dialog-host {
  position: fixed;
  inset: 0;
  z-index: 9999;
  pointer-events: none;
}

.dsh-invest-instrument-dialog-host > * {
  pointer-events: auto;
}

/*
 * Vela 的 mobile 设置面板把底衬做成透明的(--vela-bg 不落在 .vela-dialog 上),
 * 在详情页里会直接透出 K 线。补一层宿主底色;桌面档本来就有底色,这条不改变观感。
 */
.dsh-invest-instrument-dialog-host .vela-dialog {
  background: var(--dsw-alias-bg-base, #fff);
}

.dsh-invest-instrument-indicator-empty {
  padding: 10px 8px;
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 11px;
  line-height: 1.4;
}

/* 全宽、无卡片边框:图直接铺满详情页的宽度,与参考图的 K 线区一致。 */
.dsh-invest-instrument-chart-stage {
  position: relative;
  /* 固定高度,不占满整页:宽/高变化时夹在可用区间里。 */
  height: clamp(300px, 38vh, 380px);
  height: clamp(300px, 38dvh, 380px);
  overflow: hidden;
  /*
   * 透明:底色由 Vela 根统一铺(整块 canvas 与右轴、底部同色)。这里再写一个宿主
   * 底色,在深色主题里会从画布边缘露出一条白边。
   */
  background: transparent;
}

.dsh-invest-instrument-detail.is-full .dsh-invest-instrument-chart-stage {
  height: clamp(340px, 44vh, 460px);
  height: clamp(340px, 44dvh, 460px);
}

/* 整页详情:主图 + RSI 副图都要有空间，比 dock 里的固定高度再高一些。 */
.dsh-invest-instrument-detail.is-page .dsh-invest-instrument-chart-stage {
  height: clamp(380px, 46vh, 480px);
  height: clamp(380px, 46dvh, 480px);
}


/*
 * Vela 设置对话框的宿主:挂到 body,脱离固定高度 stage 的 overflow 和页面
 * header/tab 条的层叠。pointer-events 只开在弹窗根上,空层不挡页面。
 */
.dsh-invest-instrument-chart-dialog-host {
  /* 对话框从图表 root 搬到 body:Vela 的 --vela-* 主题变量不会跟过来。先给一套
   * 宿主 token fallback,建图后再从 .vela-workspace 复制真实的明/暗主题变量。 */
  --vela-bg: var(--dsw-alias-bg-base, #fff);
  --vela-surface: var(--dsw-alias-bg-layer-1, #fff);
  --vela-surface-elev: var(--dsw-alias-bg-layer-1, #fff);
  --vela-surface-overlay: var(--dsw-alias-bg-layer-1, #fff);
  --vela-surface-sunken: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.08));
  --vela-fg: var(--dsw-alias-label-primary, #202020);
  --vela-fg-muted: var(--dsw-alias-label-secondary, #606060);
  --vela-fg-faint: var(--dsw-alias-label-tertiary, #8a8f98);
  --vela-fg-bright: var(--dsw-alias-label-primary, #202020);
  --vela-border: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.24));
  --vela-border-strong: var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.36));
  --vela-border-soft: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.2));
  --vela-border-faint: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.14));
  --vela-hover: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.12));
  --vela-active: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.18));
  --vela-backdrop: rgba(0, 0, 0, 0.42);
  --vela-shadow-dialog: 0 18px 50px rgba(0, 0, 0, 0.28);
  position: fixed;
  inset: 0;
  z-index: 2000;
  pointer-events: none;
}

.dsh-invest-instrument-chart-dialog-host:not(:has(.vela-dialog:not([hidden]))) * {
  pointer-events: none !important;
}

.dsh-invest-instrument-chart-dialog-host:has(.vela-dialog:not([hidden])) {
  pointer-events: auto;
}


.dsh-invest-instrument-chart-host {
  position: absolute;
  inset: 0;
}

.dsh-invest-instrument-chart-host.is-intraday-hidden {
  visibility: hidden;
  pointer-events: none;
}

.dsh-invest-instrument-chart-state {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 16px;
  color: var(--dsw-alias-label-tertiary, #808080);
  background: var(--dsw-alias-bg-base, #fff);
  font-size: 12px;
  line-height: 1.5;
  text-align: center;
}

.dsh-invest-instrument-chart-state.is-error {
  color: var(--dsw-alias-state-error-primary, #d64545);
}

.dsh-invest-instrument-chart-switch-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 4px 12px 0;
  padding: 6px 8px;
  border: 1px solid var(--dsw-alias-state-error-primary, #d64545);
  border-radius: 6px;
  color: var(--dsw-alias-state-error-primary, #d64545);
  font-size: 11px;
  line-height: 1.4;
}

.dsh-invest-instrument-chart-retry {
  all: unset;
  box-sizing: border-box;
  padding: 4px 10px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  border-radius: 6px;
  color: var(--dsw-alias-label-secondary, #606060);
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-instrument-chart-retry:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  color: var(--dsw-alias-label-primary, #202020);
}

.dsh-invest-instrument-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}

.dsh-invest-instrument-scroll::-webkit-scrollbar {
  width: 8px;
}

.dsh-invest-instrument-scroll::-webkit-scrollbar-thumb {
  border-radius: 4px;
  background: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
}

.dsh-invest-instrument-quote {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px 8px;
}

.dsh-invest-instrument-price {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.dsh-invest-instrument-price strong {
  color: var(--dsw-alias-label-primary, #202020);
  font-size: 28px;
  font-weight: 600;
  line-height: 1.1;
}

.dsh-invest-instrument-price span {
  font-size: 14px;
  font-weight: 500;
}

.dsh-invest-instrument-price.is-up,
.dsh-invest-instrument-price.is-up span {
  color: var(--dsh-detail-up);
}

.dsh-invest-instrument-price.is-down,
.dsh-invest-instrument-price.is-down span {
  color: var(--dsh-detail-down);
}

.dsh-invest-instrument-facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(84px, 1fr));
  gap: 4px 12px;
  margin: 0;
}

.dsh-invest-instrument-fact {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-instrument-fact dt {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-instrument-fact dd {
  margin: 0;
  color: var(--dsw-alias-label-primary, #202020);
  font-size: 12px;
  white-space: nowrap;
}

/*
 * tab 条吸在 header 下沿:它在滚动容器里,header 在容器外,top: 0 就是 header
 * 的下沿。背板必须不透明,否则下面的正文会从 tab 缝里透出来。
 */
.dsh-invest-instrument-tabs {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: stretch;
  justify-content: flex-start;
  gap: 18px;
  padding: 0 12px;
  overflow-x: auto;
  scrollbar-width: none;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  background: var(--dsw-alias-bg-base, #fff);
}

.dsh-invest-instrument-tabs::-webkit-scrollbar {
  display: none;
}

.dsh-invest-instrument-tab {
  all: unset;
  box-sizing: border-box;
  flex: none;
  min-width: 0;
  min-height: 40px;
  padding: 7px 0;
  border-bottom: 2px solid transparent;
  color: var(--dsw-alias-label-secondary, #606060);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
}

.dsh-invest-instrument-tab:hover {
  color: var(--dsw-alias-label-primary, #202020);
}

.dsh-invest-instrument-tab[aria-selected='true'] {
  border-bottom-color: var(--dsw-alias-brand-primary, #4d6bfe);
  color: var(--dsw-alias-label-primary, #202020);
  font-weight: 600;
}


.dsh-invest-instrument-body {
  padding: 10px 12px 20px;
  touch-action: pan-y;
}

/*
 * 宽屏两栏之间的分隔条。窄档整体不显示；宽档由下面的 @container 打开，
 * 把手垂直居中在整条分隔线上。
 */
.dsh-invest-instrument-splitter {
  display: none;
}

.dsh-invest-instrument-splitter-grip {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 38px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  border-radius: 7px;
  background: var(--dsw-alias-bg-base, #fff);
  color: var(--dsw-alias-label-tertiary, #808080);
}

.dsh-invest-instrument-splitter:hover .dsh-invest-instrument-splitter-grip {
  border-color: var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.36));
  color: var(--dsw-alias-label-primary, #202020);
}

.dsh-invest-instrument-splitter.is-dragging .dsh-invest-instrument-splitter-grip {
  border-color: var(--dsw-alias-brand-primary, #4d6bfe);
  color: var(--dsw-alias-brand-primary, #4d6bfe);
}

.dsh-invest-instrument-splitter:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary, #4d6bfe));
  outline-offset: -2px;
}

/*
 * 一块 tab 正文。点击 / 键盘 / 横滑都走同一条方向动画:靠右边的 tab 从右边滑入,
 * 靠左边的反向。方向由核心按 tab 次序算好写在 data-enter 上,模板不用管。
 */
.dsh-invest-instrument-tabpanel {
  min-width: 0;
}

.dsh-invest-instrument-tabpanel[data-enter='forward'] {
  animation: dsh-invest-detail-tabpanel-forward 180ms ease-out;
}

.dsh-invest-instrument-tabpanel[data-enter='backward'] {
  animation: dsh-invest-detail-tabpanel-backward 180ms ease-out;
}

@keyframes dsh-invest-detail-tabpanel-forward {
  from { opacity: 0.6; transform: translateX(14px); }
  to { opacity: 1; transform: translateX(0); }
}

@keyframes dsh-invest-detail-tabpanel-backward {
  from { opacity: 0.6; transform: translateX(-14px); }
  to { opacity: 1; transform: translateX(0); }
}

/* 用户关了动效就不位移:tab 仍立刻切换。 */
@media (prefers-reduced-motion: reduce) {
  .dsh-invest-instrument-tabpanel[data-enter='forward'],
  .dsh-invest-instrument-tabpanel[data-enter='backward'] {
    animation: none;
  }
}

/*
 * 详情页只有 262–390px 宽,而该 venue 支持的周期可能 9 档。周期 chip 比 Vela
 * 默认更紧,先让 9 档在一行里;style/indicators/undo 及右侧截图在第二行换行。
 * 不裁切顶栏:Vela 的周期 dropdown/indicator picker 是顶栏的子浮层,overflow
 * hidden 会把它们一起裁掉。
 */
.dsh-invest-instrument-chart-block .vela-widget-topbar {
  flex-wrap: wrap;
  overflow: visible;
}

.dsh-invest-instrument-chart-block .vela-widget-tf-group,
.dsh-invest-instrument-chart-block .vela-widget-tf-chips {
  flex-wrap: nowrap;
}

/* 262px 的分栏里也要把 9 档支持的周期都摆出来:周期 chip 比 Vela 默认更紧。 */
.dsh-invest-instrument-chart-block .vela-widget-tf {
  padding: 0 4px;
  font-size: 11px;
  gap: 2px;
}

.dsh-invest-instrument-chart-block .vela-widget-tf-caret {
  width: 16px;
}

.dsh-invest-instrument-body .dsh-invest-detail-state {
  padding: 18px 4px;
}

.dsh-invest-instrument-hint {
  padding: 6px 0;
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 11px;
}

/*
 * 窄栏(手机整页,或分栏被拖得很窄):价格与统计各占一行,名字允许更小。
 * 只改这个页面内部的关系,不动外层宽度。
 */
@container dsh-invest-instrument (min-width: 560px) {
  .dsh-invest-instrument-chart-stage {
    height: clamp(320px, 40vh, 420px);
    height: clamp(320px, 40dvh, 420px);
  }
}

/*
 * 右栏很窄时,左右箭头让位给名字与搜索:自选列表已经在左边,切换标的可以点
 * 列表,不必再占掉 80px。手机整页(full)不受这条影响,那里箭头是主要入口。
 */
@container dsh-invest-instrument (max-width: 380px) {
  .dsh-invest-instrument-detail.is-split .dsh-invest-instrument-arrow {
    display: none;
  }
}

@container dsh-invest-instrument (max-width: 460px) {
  .dsh-invest-instrument-period {
    font-size: 14px;
  }

  .dsh-invest-instrument-tab {
    min-height: 44px;
    padding: 10px 0;
    font-size: 14px;
  }

  .dsh-invest-instrument-quote {
    padding: 8px 10px 6px;
  }

  .dsh-invest-instrument-price strong {
    font-size: 24px;
  }

  .dsh-invest-instrument-facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .dsh-invest-instrument-body {
    padding: 8px 10px 16px;
  }
}

/*
 * 宽屏（>=900px）且详情自带图表：左边图表占满剩余高度，右边是 tab 条与正文，
 * 中间一条可拖的分隔条。只换排布，不重挂视图 —— Vela 不因宽度跨过阈值而重建。
 *
 * 阈值与 detail-split.ts 的 DETAIL_SPLIT_WIDE_MIN_PX 同值；改一处要改另一处。
 */
@container dsh-invest-instrument (min-width: 900px) {
  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-header {
    min-height: 46px;
    gap: 6px;
    padding: 4px 8px 4px 6px;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-icon-button,
  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-arrow {
    width: 34px;
    height: 34px;
    border-radius: 8px;
  }

  /* 单标的详情里两颗禁用箭头只是占位，宽档把它们收掉。 */
  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-arrow:disabled {
    display: none;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-switcher {
    flex: 0 1 auto;
    justify-content: flex-start;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-identity {
    flex-direction: row;
    align-items: baseline;
    gap: 8px;
    max-width: 420px;
    text-align: left;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-name {
    font-size: 15px;
    line-height: 1.2;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-meta {
    justify-content: flex-start;
    gap: 5px;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-header-price {
    display: inline-flex;
    align-items: baseline;
    margin-right: auto;
    padding-left: 10px;
    border-left: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-header-price .dsh-invest-instrument-header-quote strong {
    font-size: 18px;
    line-height: 22px;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-header-price .dsh-invest-instrument-header-quote span {
    font-size: 12px;
    line-height: 22px;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-scroll {
    display: grid;
    grid-template-columns: minmax(0, var(--dsh-detail-chart-share, 60%)) 12px minmax(0, 1fr);
    grid-template-rows: auto auto minmax(0, 1fr);
    min-height: 0;
    overflow: hidden;
  }

  /* 报价只剩一行数据条：价格进 header，这里只留 facts，横排。 */
  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-quote {
    grid-column: 1 / -1;
    grid-row: 1;
    gap: 0;
    padding: 4px 12px 5px;
    border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  }

  /* 报价还没到、也没有插件 facts 时，别留一条空数据条。 */
  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-quote:not(:has(.dsh-invest-instrument-facts > *)) {
    display: none;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-quote .dsh-invest-instrument-price {
    display: none;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-facts {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 18px;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-fact {
    flex: 0 1 auto;
    gap: 5px;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-fact dt {
    font-size: 10.5px;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-fact dd {
    font-size: 12px;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-scroll > .dsh-invest-instrument-chart-block {
    display: flex;
    flex-direction: column;
    grid-column: 1;
    grid-row: 2 / span 2;
    min-height: 0;
    padding: 0;
    overflow: hidden;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-chart-stage-wrap {
    flex: 1 1 auto;
    min-height: 0;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-chart-stage-wrap > .dsh-invest-instrument-chart-block {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    padding: 0;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-chart-stage-wrap .dsh-invest-instrument-chart-stage {
    flex: 1 1 auto;
    height: auto;
    min-height: 0;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-splitter {
    display: flex;
    position: relative;
    grid-column: 2;
    grid-row: 2 / span 2;
    align-items: center;
    justify-content: center;
    cursor: col-resize;
    touch-action: none;
    user-select: none;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-splitter::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    width: 1px;
    transform: translateX(-50%);
    background: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-splitter:hover::before {
    background: var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.36));
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-splitter.is-dragging::before {
    width: 2px;
    background: var(--dsw-alias-brand-primary, #4d6bfe);
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-scroll > .dsh-invest-instrument-tabs {
    position: static;
    z-index: auto;
    grid-column: 3;
    grid-row: 2;
    padding: 0 12px;
    border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-scroll > .dsh-invest-instrument-body {
    grid-column: 3;
    grid-row: 3;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    padding: 10px 12px 20px;
    scrollbar-width: thin;
  }
}

/* 宽档在触屏上仍要 40px 点按目标；分隔条也加宽到 20px 的抓取面。 */
@media (pointer: coarse) {
  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-icon-button,
  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-arrow {
    width: 40px;
    height: 40px;
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-scroll {
    grid-template-columns: minmax(0, var(--dsh-detail-chart-share, 60%)) 20px minmax(0, 1fr);
  }

  .dsh-invest-instrument-detail[data-chart='true'] .dsh-invest-instrument-splitter-grip {
    width: 18px;
    height: 44px;
  }
}

/*
 * 整页落点(手机)要吃掉底部安全区;右栏不需要 —— 它下面不是窗口底。
 */
.dsh-invest-instrument-detail.is-full .dsh-invest-instrument-body {
  padding-bottom: calc(20px + env(safe-area-inset-bottom, 0px));
}

/* ── 首跑引导弹窗 ─────────────────────────────────────────────────────── */
.dsh-invest-onboarding {
  /* 容器查询的宽度基准是卡片（342@390），不是卡片内容（294）；页面档用页根做容器。 */
  container: dsh-invest-onboarding / inline-size;
  width: min(760px, 94vw);
  max-height: min(88vh, 760px);
  overflow: hidden;
}

.dsh-invest-onboarding-form {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.dsh-invest-onboarding-page {
  container: dsh-invest-onboarding / inline-size;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.dsh-invest-onboarding-page-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.dsh-invest-onboarding-content {
  display: flex;
  flex-direction: column;
  min-height: 0;
  max-height: min(88vh, 760px);
  overflow: hidden;
}

/*
 * 宿主 Modal 的 .content 里，.body 默认按内容高度排；不给它 flex:1/min-height:0，
 * 正文就永远滚不起来，底部翻页条会被卡片的 overflow:hidden 裁掉（390 下实测）。
 */
.dsh-invest-onboarding-content > :last-child {
  flex: 1 1 auto;
  min-height: 0;
}

.dsh-invest-onboarding-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dsh-invest-onboarding-layout {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: minmax(0, 1fr);
  /* 只有一行：让正文拿到确定高度，横屏矮视口下底栏才不会被裁。 */
  grid-template-rows: minmax(0, 1fr);
  min-height: 0;
  overflow: hidden;
}

.dsh-invest-onboarding-main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 16px;
  min-height: 0;
  padding: 22px 24px 16px;
  overflow: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}

/* 三步在宽档同屏；窄档只显示 data-page 对应的那一页（见文件末尾的容器查询）。 */
.dsh-invest-onboarding-step {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

/* 窄档分页的翻页条；宽档 display:contents，让开始按钮回到原来的操作行。 */
.dsh-invest-onboarding-nav {
  display: contents;
}

.dsh-invest-onboarding-progress {
  display: none;
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-onboarding-back,
.dsh-invest-onboarding-next {
  display: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 64px;
  height: 34px;
  padding: 0 16px;
  border-radius: 8px;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.24));
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-onboarding-next { /* dup-ok: 与 back 共享次要按钮基样式，这里补主按钮填充 */
  border: 1px solid var(--dsw-alias-button-primary-fill, #4d6bfe);
  background: var(--dsw-alias-button-primary-fill, #4d6bfe);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}

.dsh-invest-onboarding-promise {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-onboarding-templates {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.dsh-invest-onboarding-template-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}

.dsh-invest-onboarding-template {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px 16px;
  border-radius: 12px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.24));
  background: var(--dsw-alias-settings-card-fill, transparent);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-onboarding-template:hover {
  border-color: var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.4));
  background: var(--dsw-alias-interactive-bg-hover, transparent);
}

.dsh-invest-onboarding-template:disabled {
  opacity: 0.6;
  cursor: default;
}

.dsh-invest-onboarding-template-title {
  font-size: 14px;
  font-weight: 600;
}

.dsh-invest-onboarding-template-blurb {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-onboarding-template-meta {
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-onboarding-template-done {
  position: absolute;
  top: 12px;
  right: 14px;
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-onboarding-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-invest-onboarding-label {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-onboarding-market-grid,
.dsh-invest-onboarding-goal-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.dsh-invest-onboarding-market,
.dsh-invest-onboarding-goal {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.24));
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  text-align: left;
  cursor: pointer;
  transition: border-color 120ms ease, background-color 120ms ease, box-shadow 120ms ease, transform 120ms ease;
}

.dsh-invest-onboarding-market:hover,
.dsh-invest-onboarding-goal:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.08));
}

.dsh-invest-onboarding-market:active,
.dsh-invest-onboarding-goal:active {
  transform: scale(0.98);
}

.dsh-invest-onboarding-market[aria-pressed='true'],
.dsh-invest-onboarding-goal[aria-checked='true'] {
  border-color: var(--dsw-alias-brand-primary, #4d6bfe);
  box-shadow:
    0 0 0 1px var(--dsw-alias-brand-primary, #4d6bfe),
    0 6px 18px color-mix(in srgb, var(--dsw-alias-brand-primary, #4d6bfe) 18%, transparent);
}

.dsh-invest-onboarding-body {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.dsh-invest-onboarding-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.dsh-invest-onboarding-name {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.dsh-invest-onboarding-hint {
  font-size: 11px;
  line-height: 1.4;
  color: var(--dsw-alias-label-tertiary, inherit);
  overflow-wrap: anywhere;
}

.dsh-invest-onboarding-check {
  flex: none;
  color: var(--dsw-alias-brand-primary, #4d6bfe);
}

.dsh-invest-onboarding-summary {
  display: none;
  flex-direction: column;
  gap: 8px;
}

.dsh-invest-onboarding-summary-row {
  display: flex;
  gap: 8px;
  min-width: 0;
  font-size: 12px;
  line-height: 1.5;
}

.dsh-invest-onboarding-summary-key {
  flex: none;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-onboarding-summary-value {
  min-width: 0;
  color: var(--dsw-alias-label-primary, inherit);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.dsh-invest-onboarding-workspace {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-onboarding-workspace-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.dsh-invest-onboarding-workspace-copy strong {
  font-size: 12px;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-onboarding-workspace-copy small {
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary, inherit);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-onboarding-link {
  flex: none;
  white-space: nowrap;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-brand-text, var(--dsw-alias-brand-primary, #4d6bfe));
  font-size: 12px;
  cursor: pointer;
  padding: 4px 6px;
  border-radius: 6px;
}

.dsh-invest-onboarding-link:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.08));
}

.dsh-invest-onboarding-error {
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-state-error-primary, #d33);
  color: var(--dsw-alias-state-error-primary, #d33);
  font-size: 12px;
  line-height: 1.5;
}

.dsh-invest-onboarding-footer {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding: 10px 24px max(16px, env(safe-area-inset-bottom, 0px));
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18));
  background: var(--dsw-alias-bg-base, var(--dsw-alias-bg-layer-1, #fff));
}

.dsh-invest-onboarding-note {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  font-size: 11px;
  line-height: 1.4;
  white-space: nowrap;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-onboarding-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  width: 100%;
}

.dsh-invest-onboarding-need {
  margin-right: auto;
  font-size: 11px;
  line-height: 1.4;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-onboarding-need-block {
  margin: 2px 0 0;
}

.dsh-invest-onboarding-later {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  white-space: nowrap;
  gap: 6px;
  min-width: 64px;
  height: 34px;
  padding: 0 16px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.24));
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-onboarding-start {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  white-space: nowrap;
  gap: 6px;
  min-width: 112px;
  height: 34px;
  padding: 0 18px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
  border: 1px solid var(--dsw-alias-button-primary-fill, #4d6bfe);
  background: var(--dsw-alias-button-primary-fill, #4d6bfe);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}

.dsh-invest-onboarding-later:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.08));
}

.dsh-invest-onboarding-back:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.08));
}

.dsh-invest-onboarding-start:hover,
.dsh-invest-onboarding-next:hover {
  background: var(--dsw-alias-button-primary-hover, #3f59d9);
}

.dsh-invest-onboarding-later:disabled,
.dsh-invest-onboarding-back:disabled,
.dsh-invest-onboarding-next:disabled,
.dsh-invest-onboarding-start:disabled {
  opacity: 0.55;
  cursor: default;
}

/* 自选右栏最窄时(约 250px):标签放上行、值放下行,值不再被挤成两三行。 */
@container dsh-invest-instrument (max-width: 300px) {
  .dsh-invest-detail-fact {
    grid-template-columns: minmax(0, 1fr);
    gap: 1px;
    padding: 6px 0;
  }

  .dsh-invest-detail-fact dt {
    font-size: 10.5px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-onboarding-market,
  .dsh-invest-onboarding-goal {
    transition: none;
  }
}

@container dsh-invest-onboarding (max-width: 560px) {
  .dsh-invest-onboarding-main {
    padding: 16px;
  }

  .dsh-invest-onboarding-summary {
    display: flex;
  }

  /* 本地存储提示留给最后一步；翻页条只留当前页真正能用的动作。 */
  .dsh-invest-onboarding-note {
    display: none;
  }

  .dsh-invest-onboarding-layout[data-page='2'] .dsh-invest-onboarding-note {
    display: flex;
  }

  .dsh-invest-onboarding-market-grid,
  .dsh-invest-onboarding-goal-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .dsh-invest-onboarding-workspace {
    flex-wrap: wrap;
  }

  .dsh-invest-onboarding-workspace-copy {
    flex: 1 1 calc(100% - 26px);
  }

  .dsh-invest-onboarding-workspace > .dsh-invest-onboarding-link {
    margin-left: auto;
  }

  .dsh-invest-onboarding-footer {
    padding: 10px 16px 14px;
  }

  .dsh-invest-onboarding-actions {
    justify-content: stretch;
  }

  .dsh-invest-onboarding-need {
    flex: 1 1 100%;
    margin-right: 0;
  }

  .dsh-invest-onboarding-link {
    flex: 1 1 100%;
    text-align: center;
  }

  .dsh-invest-onboarding-later {
    flex: 0 0 auto;
  }

  /*
   * 窄档分页：只画当前页，正文区（.main）上下滚动，翻页条固定在底部。
   * 宽档三步同屏，靠的正是这里不隐藏 .step、且 .nav 是 display:contents。
   */
  .dsh-invest-onboarding-step {
    display: none;
  }

  .dsh-invest-onboarding-layout[data-page='0'] .dsh-invest-onboarding-step[data-step='0'],
  .dsh-invest-onboarding-layout[data-page='1'] .dsh-invest-onboarding-step[data-step='1'],
  .dsh-invest-onboarding-layout[data-page='2'] .dsh-invest-onboarding-step[data-step='2'] {
    display: flex;
  }

  .dsh-invest-onboarding-nav {
    display: flex;
    flex: 1 1 100%;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .dsh-invest-onboarding-progress {
    display: block;
    flex: 1 1 100%;
  }

  .dsh-invest-onboarding-back,
  .dsh-invest-onboarding-next {
    display: inline-flex;
    flex: 1 1 0;
    height: 40px;
  }

  /* 只藏翻页条里的开始；兜底页的「完成」也用这个类，不能一起藏掉。 */
  .dsh-invest-onboarding-nav > .dsh-invest-onboarding-start {
    display: none;
  }

  .dsh-invest-onboarding-layout[data-page='2'] .dsh-invest-onboarding-nav > .dsh-invest-onboarding-start {
    display: inline-flex;
    flex: 1 1 0;
    height: 40px;
  }

  .dsh-invest-onboarding-footer {
    padding: 10px 16px max(14px, env(safe-area-inset-bottom, 0px));
  }
}

/* 320 档：装饰性的产品说明让位给问题本身，否则正文只剩一条缝。 */
@container dsh-invest-onboarding (max-width: 340px) {
  .dsh-invest-onboarding-promise {
    display: none;
  }

}

/* 触控目标归能力查询，不归宽度断点；16px 是 iOS 聚焦不放大整页的下限。 */
@media (pointer: coarse) {
  .dsh-invest-onboarding-back,
  .dsh-invest-onboarding-next,
  .dsh-invest-onboarding-later,
  .dsh-invest-onboarding-start {
    min-height: 40px;
  }

  .dsh-invest-onboarding-link {
    display: inline-flex;
    align-items: center;
    min-height: 40px;
  }

  .dsh-invest-onboarding-fallback-text {
    font-size: 16px;
  }
}

.dsh-invest-onboarding-restart {
  margin-top: 8px;
  padding: 4px 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-brand-text, var(--dsw-alias-brand-primary, #4d6bfe));
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-onboarding-restart:hover {
  text-decoration: underline;
}

.dsh-invest-onboarding-fallback {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--dsw-alias-state-warn-primary, #c90);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  font-size: 12px;
}

.dsh-invest-onboarding-fallback-text {
  width: 100%;
  resize: vertical;
  padding: 8px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.24));
  border-radius: 8px;
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  line-height: 1.5;
}

.dsh-invest-onboarding-fallback-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}

.dsh-invest-onboarding-resume {
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 60;
  width: min(340px, calc(100vw - 36px));
  padding: 14px 16px;
  border: 1px solid var(--dsw-alias-brand-primary, #4d6bfe);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-2, #fff);
  color: var(--dsw-alias-label-primary, inherit);
  box-shadow: 0 12px 32px color-mix(in srgb, var(--dsw-alias-brand-primary, #4d6bfe) 18%, transparent);
}

.dsh-invest-onboarding-resume-title {
  display: block;
  font-size: 13px;
  font-weight: 600;
}

.dsh-invest-onboarding-resume-body {
  margin: 4px 0 10px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-invest-onboarding-resume-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.dsh-invest-onboarding-resume-dismiss {
  height: 30px;
  padding: 0 12px;
  border-radius: 8px;
  font-size: 12px;
  cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.24));
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-onboarding-resume-continue {
  height: 30px;
  padding: 0 12px;
  border-radius: 8px;
  font-size: 12px;
  cursor: pointer;
  border-color: var(--dsw-alias-button-primary-fill, #4d6bfe);
  background: var(--dsw-alias-button-primary-fill, #4d6bfe);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}

.dsh-invest-onboarding-resume-dismiss:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.08));
}

.dsh-invest-profile-row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
}

.dsh-invest-profile-row > span:first-child {
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-profile-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}

.dsh-invest-strategy-empty-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 24px 12px;
}

.dsh-invest-strategy-empty-action {
  padding: 6px 12px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.24));
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-strategy-empty-action:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.08));
}

.dsh-invest-profile-editor {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.dsh-invest-profile-chip {
  padding: 4px 10px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.24));
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-profile-chip[aria-pressed='true'] {
  border-color: var(--dsw-alias-brand-primary, #4d6bfe);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4d6bfe) 12%, transparent);
  color: var(--dsw-alias-label-primary, inherit);
}


  /* ── 本地模拟执行器管理 / 数据台账 ───────────────────────── */
  .dsh-invest-simulator-page,
  .dsh-invest-data-page{display:flex;flex-direction:column;gap:8px;min-width:0}
  .dsh-invest-simulator-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
  .dsh-invest-simulator-head h2{margin:0;font-size:21px;font-weight:680;letter-spacing:-.03em;line-height:1.2}
  .dsh-invest-simulator-readonly{margin:0;padding:6px 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;color:var(--dsw-alias-label-secondary);font-size:10px}
  .dsh-invest-simulator-more{display:block;width:100%;margin:10px 0 18px;padding:8px 0;border:0;background:none;color:var(--dsw-alias-label-secondary);font-size:11px;cursor:pointer}
  .dsh-invest-simulator-more:disabled{cursor:default;opacity:.7}
  .dsh-invest-simulator-summary{padding:11px 13px;border:1px solid var(--dsw-alias-border-l1);border-radius:11px;background:var(--dsw-alias-bg-layer-1)}
  .dsh-invest-simulator-summary-main{display:flex;align-items:baseline;gap:7px}
  .dsh-invest-simulator-summary-main strong{font-size:24px;font-weight:600;line-height:1;font-variant-numeric:tabular-nums}
  .dsh-invest-simulator-summary-main strong small{font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary)}
  .dsh-invest-simulator-summary-main span{color:var(--dsw-alias-label-secondary);font-size:10.5px}
  .dsh-invest-simulator-bar{height:6px;margin-top:8px;border-radius:99px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}
  .dsh-invest-simulator-bar i{display:block;height:100%;border-radius:inherit;background:var(--dsw-alias-state-business-primary)}
  .dsh-invest-simulator-stats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;margin-top:9px}
  .dsh-invest-simulator-stats div{min-width:0;padding:6px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px}
  .dsh-invest-simulator-stats span{display:block;color:var(--dsw-alias-label-secondary);font-size:9px}
  .dsh-invest-simulator-stats b{display:block;margin-top:1px;font-size:13px;font-weight:600;font-variant-numeric:tabular-nums}
  .dsh-invest-simulator-toolbar{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
  .dsh-invest-simulator-search{display:flex;align-items:center;gap:5px;flex:1 1 160px;max-width:280px;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;color:var(--dsw-alias-label-tertiary)}
  .dsh-invest-simulator-search:focus-within{border-color:var(--dsw-alias-brand-primary)}
  .dsh-invest-simulator-search input{width:100%;min-width:0;border:0;outline:0;background:transparent;color:var(--dsw-alias-label-primary);font-size:11px}
  .dsh-invest-simulator-filter{height:28px;padding:0 6px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:10px}
  .dsh-invest-simulator-table-wrap{overflow-x:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:9px;background:var(--dsw-alias-bg-layer-1)}
  .dsh-invest-simulator-table{width:100%;min-width:560px;border-collapse:collapse;font-size:11px}
  .dsh-invest-simulator-table th,.dsh-invest-simulator-table td{padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l2);text-align:left;vertical-align:middle;white-space:nowrap}
  .dsh-invest-simulator-table th{color:var(--dsw-alias-label-tertiary);font-size:9px;font-weight:500}
  .dsh-invest-simulator-table tr:last-child td{border-bottom:0}
  .dsh-invest-simulator-group td{padding:0;background:var(--dsw-alias-bg-layer-2)}
  .dsh-invest-simulator-group-toggle{display:flex;align-items:center;gap:6px;width:100%;padding:7px 10px;border:0;background:transparent;color:var(--dsw-alias-label-primary);font-size:11.5px;text-align:left;cursor:pointer}
  .dsh-invest-simulator-group-toggle:hover{background:var(--dsw-alias-interactive-bg-hover)}
  .dsh-invest-simulator-group-toggle b{font-weight:600}
  .dsh-invest-simulator-group-toggle small{display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;color:var(--dsw-alias-label-tertiary);font-size:9px;font-weight:400;text-overflow:ellipsis;white-space:nowrap}
  .dsh-invest-simulator-group-rows{flex:none;margin-left:auto;color:var(--dsw-alias-label-tertiary);font-size:9px}
  .dsh-invest-simulator-row td:first-child{padding-left:22px}
  .dsh-invest-simulator-row:hover td{background:var(--dsw-alias-bg-layer-2)}
  .dsh-invest-simulator-product{display:flex;flex-direction:column;gap:1px;min-width:0}
  .dsh-invest-simulator-product b{font-size:11.5px;font-weight:600}
  .dsh-invest-simulator-product small{overflow:hidden;max-width:170px;color:var(--dsw-alias-label-secondary);font-family:var(--dsh-invest-mono);font-size:9px;text-overflow:ellipsis}
  .dsh-invest-simulator-symbols{color:var(--dsw-alias-label-secondary);font-family:var(--dsh-invest-mono);font-size:10px}
  .dsh-invest-simulator-coverage{display:flex;align-items:center;gap:6px}
  .dsh-invest-simulator-coverage>span{width:44px;height:5px;border-radius:99px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}
  .dsh-invest-simulator-coverage>span>i{display:block;height:100%;border-radius:inherit;background:var(--dsw-alias-state-business-primary)}
  .dsh-invest-simulator-coverage>b{color:var(--dsw-alias-label-secondary);font-family:var(--dsh-invest-mono);font-size:9px;font-weight:500}
  .dsh-invest-simulator-nomatch{padding:24px 10px;color:var(--dsw-alias-label-tertiary);font-size:11px;text-align:center}
  .dsh-invest-data-head{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap}
  .dsh-invest-data-title{flex:1;min-width:0}
  .dsh-invest-data-title h2{margin:0;font-size:21px;font-weight:680;letter-spacing:-.03em;line-height:1.2}
  .dsh-invest-data-meta{display:flex;flex-wrap:wrap;gap:0 10px;margin:3px 0 0;color:var(--dsw-alias-label-tertiary);font-size:9.5px}
  .dsh-invest-data-meta code{color:var(--dsw-alias-label-secondary);font-family:var(--dsh-invest-mono)}
  .dsh-invest-data-progress{min-width:0;padding:9px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}
  .dsh-invest-data-progress-head{display:flex;align-items:center;gap:8px;min-width:0}
  .dsh-invest-data-progress-head h3{margin:0;font-size:12px;font-weight:650;line-height:1.3}
  .dsh-invest-data-progress-head button{margin-left:auto}
  .dsh-invest-data-progress-pct{flex:none;color:var(--dsw-alias-label-secondary);font-family:var(--dsh-invest-mono);font-size:11px;font-variant-numeric:tabular-nums}
  .dsh-invest-data-progress-request{display:flex;gap:6px;min-width:0;margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:9.5px;line-height:1.5}
  .dsh-invest-data-progress-label{flex:none;color:var(--dsw-alias-label-tertiary)}
  .dsh-invest-data-progress-request>span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .dsh-invest-data-progress-bar{height:5px;margin-top:7px;border-radius:99px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}
  .dsh-invest-data-progress-bar i{display:block;height:100%;border-radius:inherit;background:var(--dsw-alias-state-business-primary);transition:width .2s ease}
  .dsh-invest-data-progress-bar.is-indeterminate i{width:35%;animation:dsh-invest-progress-slide 1.1s ease-in-out infinite}
  @keyframes dsh-invest-progress-slide{0%{margin-left:-35%}100%{margin-left:100%}}
  .dsh-invest-data-progress-facts{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-family:var(--dsh-invest-mono);font-size:9px}
  .dsh-invest-data-progress-note{margin:4px 0 0;color:var(--dsw-alias-label-tertiary);font-size:9px}
  .dsh-invest-data-progress-error{margin:5px 0 0;color:var(--dsw-alias-state-error-primary);font-size:9.5px;line-height:1.5}
  .dsh-invest-data-progress[data-state="blocked"] .dsh-invest-data-progress-bar i,
  .dsh-invest-data-progress[data-state="failed"] .dsh-invest-data-progress-bar i{background:var(--dsw-alias-state-warn-primary)}
  .dsh-invest-data-progress[data-state="done"] .dsh-invest-data-progress-bar i,
  .dsh-invest-data-progress[data-state="live"] .dsh-invest-data-progress-bar i{background:var(--dsw-alias-state-success-primary)}
  .dsh-invest-data-path{display:flex;align-items:center;gap:6px;min-width:0;padding:6px 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
  .dsh-invest-data-path-label{flex:none;color:var(--dsw-alias-label-secondary);font-size:9.5px}
  .dsh-invest-data-path code{flex:1;min-width:0;overflow:hidden;color:var(--dsw-alias-label-secondary);font-family:var(--dsh-invest-mono);font-size:9.5px;text-overflow:ellipsis;white-space:nowrap}
  .dsh-invest-data-path button{flex:none}
  .dsh-invest-data-path-error{flex:none;color:var(--dsw-alias-state-error-primary);font-size:9px}
  .dsh-invest-data-verdict{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:12px;padding:11px 13px;border:1px solid var(--dsw-alias-border-l1);border-radius:11px;background:var(--dsw-alias-bg-layer-1)}
  .dsh-invest-data-ring{--pct:0;position:relative;display:grid;place-items:center;flex:none;width:64px;height:64px;border-radius:50%;background:conic-gradient(var(--dsw-alias-state-business-primary) calc(var(--pct)*1%),var(--dsw-alias-bg-layer-2) 0)}
  .dsh-invest-data-ring::before{content:"";position:absolute;inset:6px;border-radius:50%;background:var(--dsw-alias-bg-layer-1)}
  .dsh-invest-data-ring strong{position:relative;font-size:14px;font-weight:600;line-height:1.1;font-variant-numeric:tabular-nums}
  .dsh-invest-data-ring span{position:relative;margin-top:1px;color:var(--dsw-alias-label-tertiary);font-size:8.5px;line-height:1}
  .dsh-invest-data-verdict-copy h3{margin:0;font-size:15px;font-weight:650;line-height:1.35}
  .dsh-invest-data-verdict-copy p{margin:2px 0 0;color:var(--dsw-alias-label-secondary);font-size:10px}
  .dsh-invest-data-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
  .dsh-invest-data-stats div{min-width:0;padding:7px 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
  .dsh-invest-data-stats span{display:block;color:var(--dsw-alias-label-secondary);font-size:9.5px}
  .dsh-invest-data-stats b{display:block;margin-top:1px;font-size:15px;font-weight:600;font-variant-numeric:tabular-nums}
  .dsh-invest-data-plan{padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}
  .dsh-invest-data-plan h3{margin:0 0 6px;font-size:11.5px;font-weight:650}
  .dsh-invest-data-plan dl{display:grid;gap:3px;margin:0}
  .dsh-invest-data-plan dl>div{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:9.5px;line-height:1.5}
  .dsh-invest-data-plan dt{color:var(--dsw-alias-label-secondary);white-space:nowrap}
  .dsh-invest-data-plan dd{margin:0;overflow:hidden;font-family:var(--dsh-invest-mono);font-size:9.5px;text-align:right;text-overflow:ellipsis;white-space:nowrap}
  @container dsh-invest (max-width: 600px){
    .dsh-invest-simulator-stats{grid-template-columns:repeat(2,minmax(0,1fr))}
    .dsh-invest-simulator-table{min-width:0}
    .dsh-invest-data-verdict{grid-template-columns:auto minmax(0,1fr)}
    .dsh-invest-data-verdict>button{grid-column:1/-1;justify-self:start}
    .dsh-invest-data-stats{grid-template-columns:repeat(2,minmax(0,1fr))}
    .dsh-invest-data-progress-request{flex-direction:column;gap:1px}
    .dsh-invest-data-progress-request>span:last-child{white-space:normal}
    .dsh-invest-data-path{flex-wrap:wrap}
    .dsh-invest-data-path code{flex-basis:100%;order:1}
  }
  @container dsh-invest (max-width: 420px){
    .dsh-invest-simulator-summary-main strong{font-size:21px}
    .dsh-invest-data-ring{width:56px;height:56px}
  }
  .dsh-invest-data-stats{grid-template-columns:repeat(5,minmax(0,1fr))}
  .dsh-invest-data-stats div[data-tone="warn"] b{color:var(--dsw-alias-state-warn-primary)}
  .dsh-invest-data-stats div[data-tone="ok"] b{color:var(--dsw-alias-state-success-primary)}
  .dsh-invest-data-grid{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(200px,1fr);gap:8px;align-items:start}
  .dsh-invest-data-panel{min-width:0;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}
  .dsh-invest-data-panel-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:6px}
  .dsh-invest-data-panel-head h3{margin:0;font-size:11.5px;font-weight:650}
  .dsh-invest-data-panel-head span{overflow:hidden;color:var(--dsw-alias-label-secondary);font-family:var(--dsh-invest-mono);font-size:9px;text-overflow:ellipsis;white-space:nowrap}
  .dsh-invest-data-partial{margin:0 0 6px;color:var(--dsw-alias-state-warn-primary);font-size:9px;line-height:1.5}
  .dsh-invest-data-empty{margin:0;padding:16px 0;color:var(--dsw-alias-label-tertiary);font-size:10px}
  .dsh-invest-data-matrix-wrap{overflow-x:auto}
  .dsh-invest-data-matrix{display:grid;grid-template-columns:72px repeat(var(--cols),minmax(34px,1fr)) 48px;min-width:calc(72px + var(--cols)*34px + 48px);border:1px solid var(--dsw-alias-border-l1);border-radius:7px;overflow:hidden}
  .dsh-invest-data-matrix-type{display:flex;align-items:center;padding:5px 7px;color:var(--dsw-alias-label-secondary);font-size:9.5px;white-space:nowrap}
  .dsh-invest-data-matrix-type.is-foot{color:var(--dsw-alias-label-primary);font-weight:500}
  .dsh-invest-data-matrix-cell{display:flex;align-items:center;justify-content:center;padding:5px 3px;border-left:1px solid var(--dsw-alias-border-l1);font-family:var(--dsh-invest-mono);font-size:9px;font-variant-numeric:tabular-nums}
  .dsh-invest-data-matrix-cell.is-head{color:var(--dsw-alias-label-tertiary);font-size:8.5px}
  .dsh-invest-data-matrix-cell.is-total{background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 55%,transparent);font-weight:500}
  .dsh-invest-data-matrix-cell.is-foot{background:var(--dsw-alias-bg-layer-2)}
  .dsh-invest-data-matrix-cell.is-ok{color:var(--dsw-alias-state-success-primary)}
  .dsh-invest-data-matrix-cell.is-warn{color:var(--dsw-alias-state-warn-primary)}
  .dsh-invest-data-matrix-cell.is-na{color:var(--dsw-alias-label-tertiary);opacity:.5}
  .dsh-invest-data-plan{display:grid;gap:3px;margin:0}
  .dsh-invest-data-plan>div{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:9.5px;line-height:1.5}
  .dsh-invest-data-plan dt{color:var(--dsw-alias-label-secondary);white-space:nowrap}
  .dsh-invest-data-plan dd{margin:0;overflow:hidden;font-family:var(--dsh-invest-mono);font-size:9.5px;text-align:right;text-overflow:ellipsis;white-space:nowrap}
  .dsh-invest-data-gap-wrap{overflow-x:auto}
  .dsh-invest-data-gap{width:100%;border-collapse:collapse;font-size:10px}
  .dsh-invest-data-gap th,.dsh-invest-data-gap td{padding:5px 7px;border-bottom:1px solid var(--dsw-alias-border-l1);text-align:left;white-space:nowrap}
  .dsh-invest-data-gap th{color:var(--dsw-alias-label-tertiary);font-size:9px;font-weight:500}
  .dsh-invest-data-gap tr:last-child td{border-bottom:0}
  .dsh-invest-data-gap tr.is-total td{background:var(--dsw-alias-bg-layer-2);font-weight:500}
  .dsh-invest-data-gap-bar{display:inline-flex;align-items:center;gap:6px;width:70px}
  .dsh-invest-data-gap-bar>i{display:block;height:5px;border-radius:99px;background:var(--dsw-alias-state-success-primary)}
  .dsh-invest-data-gap-bar>b{color:var(--dsw-alias-label-secondary);font-family:var(--dsh-invest-mono);font-size:9px;font-weight:500}
  @container dsh-invest (max-width: 600px){
    .dsh-invest-data-grid{grid-template-columns:minmax(0,1fr)}
  }
/* ── 标的搜索(核心自有弹窗;行为与 Vela 的 SymbolPicker 对等) ───────── */

.dsh-invest-symbol-search-layer {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(3px);
}

.dsh-invest-symbol-search-card {
  display: flex;
  flex-direction: column;
  width: min(560px, calc(100% - 40px));
  max-height: calc(100dvh - 40px);
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 16px;
  background: var(--dsw-alias-bg-layer-1, #1b1b1f);
  box-shadow: 0 24px 80px rgba(0, 0, 0, 0.42);
}

.dsh-invest-symbol-search-head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 14px 16px 0;
}

.dsh-invest-symbol-search-title {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-symbol-search-close {
  flex: none;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

.dsh-invest-symbol-search-close:hover {
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.16));
}

.dsh-invest-symbol-search-searchrow {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  margin: 12px 16px 0;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 10px;
}

.dsh-invest-symbol-search-searchrow:focus-within {
  border-color: var(--dsw-alias-state-business-primary, #4d6bfe);
}

.dsh-invest-symbol-search-input {
  flex: 1 1 auto;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 14px;
  outline: none;
  text-transform: uppercase;
}

.dsh-invest-symbol-search-input::placeholder {
  color: var(--dsw-alias-label-tertiary, inherit);
  text-transform: none;
}

.dsh-invest-symbol-search-add,
.dsh-invest-symbol-search-in-watchlist {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  font: inherit;
  font-size: 13px;
  line-height: 1;
}

.dsh-invest-symbol-search-add {
  cursor: pointer;
}

.dsh-invest-symbol-search-add:hover {
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-symbol-search-row > .dsh-invest-symbol-search-in-watchlist {
  color: var(--dsw-alias-state-success-primary, inherit);
}

.dsh-invest-symbol-search-count {
  flex: none;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-symbol-search-count[hidden] {
  display: none;
}

.dsh-invest-symbol-search-hit {
  border-radius: 3px;
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 24%, transparent);
  color: inherit;
}

.dsh-invest-symbol-search-tabs {
  display: flex;
  flex: none;
  gap: 6px;
  margin: 12px 16px 0;
  padding-bottom: 8px;
  overflow-x: auto;
  border-bottom: 1px solid var(--dsw-alias-border-l1, currentColor);
  scrollbar-width: none;
}

.dsh-invest-symbol-search-tabs::-webkit-scrollbar {
  display: none;
}

.dsh-invest-symbol-search-tab {
  flex: none;
  min-height: 30px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-symbol-search-tab[aria-selected="true"] {
  background: var(--dsw-alias-state-business-primary, #4d6bfe);
  color: var(--dsw-alias-label-on-color, #fff);
}

.dsh-invest-symbol-search-notice {
  flex: none;
  margin: 8px 16px 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11px;
  line-height: 1.4;
}

.dsh-invest-symbol-search-notice[hidden] {
  display: none;
}

.dsh-invest-symbol-search-list {
  flex: 1 1 auto;
  min-height: 0;
  padding: 8px;
  overflow: auto;
  overscroll-behavior: contain;
}

.dsh-invest-symbol-search-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.dsh-invest-symbol-search-row {
  display: flex;
  flex: none;
  align-items: center;
  gap: 10px;
  box-sizing: border-box;
  height: 44px;
  min-height: 44px;
  padding: 4px 10px;
  border-radius: 8px;
  cursor: pointer;
}

.dsh-invest-symbol-search-spacer {
  pointer-events: none;
}

.dsh-invest-symbol-search-row:hover,
.dsh-invest-symbol-search-row[data-highlighted="1"] {
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.16));
}

.dsh-invest-symbol-search-row[data-current="1"] {
  box-shadow: inset 2px 0 0 var(--dsw-alias-state-business-primary, #4d6bfe);
}

.dsh-invest-symbol-search-main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-symbol-search-ticker {
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 13px;
  font-weight: 600;
  text-transform: uppercase;
}

.dsh-invest-symbol-search-desc {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 预测市场:主行是事件标题(普通句式,不能按 ticker 强制大写),价格靠右。 */
.dsh-invest-symbol-search-row[data-prediction="1"] .dsh-invest-symbol-search-ticker {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-transform: none;
}

.dsh-invest-symbol-search-prob {
  flex: none;
  min-width: 42px;
  margin-left: auto;
  color: var(--dsw-alias-label-primary, inherit);
  font-family: var(--dsh-invest-mono, monospace);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  text-align: right;
}

.dsh-invest-symbol-search-badge {
  flex: none;
  padding: 2px 8px;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 6px;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

/* 场馆品牌色由场馆决定,不跟主题走(与 Vela 的 picker 同一取舍)。 */
.dsh-invest-symbol-search-badge[data-p="binance"] {
  color: #f0b90b;
}

.dsh-invest-symbol-search-badge[data-p="hyperliquid"] {
  color: #50d2c1;
}

.dsh-invest-symbol-search-avatar {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  overflow: hidden;
  border-radius: 50%;
  color: var(--dsw-alias-label-on-color, #fff);
  font-size: 11px;
  font-weight: 700;
}

.dsh-invest-symbol-search-avatar img {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 50%;
  object-fit: cover;
}

.dsh-invest-symbol-search-expander {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
}

.dsh-invest-symbol-search-expander:hover {
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.16));
}

.dsh-invest-symbol-search-row[data-member="1"] {
  padding-inline-start: 34px;
}

.dsh-invest-symbol-search-empty {
  padding: 18px 12px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 12px;
  text-align: center;
}

.dsh-invest-symbol-search-retry {
  display: block;
  min-height: 30px;
  margin: 0 auto 12px;
  padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-symbol-search-retry:hover {
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.16));
}

/* 窄档:由宿主量测的面板宽度决定(遮罩挂在 body 上,容器查询量不到侧栏宽度)。 */
.dsh-invest-symbol-search-layer[data-mode="compact"] .dsh-invest-symbol-search-card {
  width: 100%;
  height: 100%;
  max-height: none;
  border-radius: 0;
}

.dsh-invest-symbol-search-layer[data-mode="compact"] .dsh-invest-symbol-search-list {
  padding-bottom: calc(8px + env(safe-area-inset-bottom, 0px));
}

/* 触屏:输入框 16px(iOS 聚焦不放大整页),可点目标 40px。
   必须排在基础规则**之后** —— 媒体查询不加优先级,同选择器靠顺序决胜。 */

/*
 * 执行会话页根节点。版式（flex 列、100% 高）由 session-ui 的样式表负责，那一半
 * 拿不到这里的规则；核心只保证自己叠上去的失败兜底有一个可收缩的容器。
 */
.dsh-invest-executor-session-page {
  min-height: 0;
}
/*
 * 执行会话整页的失败兜底（读不到会话、渲染抛错）：弹窗给出原因与重试，
 * 页内留一个同义入口 —— 关掉弹窗之后不能落到一块没有出路的空白上。
 * 会话不存在时页内与弹窗都换成「返回」：这一页盖着工作台，退不出去就连导航都点不到。
 */
.dsh-invest-executor-session-error {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  min-height: 0;
  padding: 24px;
  background: var(--dsw-alias-bg-base, #0f1319);
  color: var(--dsw-alias-label-primary, #e9eef7);
}
.dsh-invest-executor-session-error-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  max-width: 360px;
  text-align: center;
}
.dsh-invest-executor-session-error-title { margin: 0; font-size: 13px; font-weight: 500; }
.dsh-invest-executor-session-error-message {
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}
.dsh-invest-executor-session-error-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}
.dsh-invest-executor-session-error-dialog.dsh-invest-executor-session-error-dialog { width: min(440px, calc(100vw - 48px)); }
.dsh-invest-executor-session-error-dialog-body { display: flex; flex-direction: column; gap: 10px; }
.dsh-invest-executor-session-error-dialog-message {
  margin: 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}
.dsh-invest-executor-session-loading {
  container-type: inline-size;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  background: var(--dsw-alias-bg-base, #0f1319);
  color: var(--dsw-alias-label-primary, #e9eef7);
  font-size: 13px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
.dsh-invest-executor-session-loading-header {
  flex: 0 0 auto;
  min-height: 76px;
  padding: 10px 16px 0;
  border-bottom: 1px solid var(--dsw-alias-border-l2, #242c37);
  background: var(--dsw-alias-bg-base, #0f1319);
}
.dsh-invest-executor-session-loading-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
}
.dsh-invest-executor-session-loading-back {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #9aa7b8);
  cursor: pointer;
}
.dsh-invest-executor-session-loading-back:hover {
  background: var(--dsw-alias-bg-layer-2, #191f29);
  color: var(--dsw-alias-label-primary, #e9eef7);
}
.dsh-invest-executor-session-loading-back:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary, #5b9cff);
  outline-offset: 1px;
}
.dsh-invest-executor-session-loading-back svg { width: 15px; height: 15px; }
.dsh-invest-executor-session-loading-title,
.dsh-invest-executor-session-loading-pill,
.dsh-invest-executor-session-loading-tab,
.dsh-invest-executor-session-loading-bubble,
.dsh-invest-executor-session-loading-dock-chip,
.dsh-invest-executor-session-loading-dock-tail {
  display: block;
  border-radius: 4px;
  background: linear-gradient(
    100deg,
    color-mix(in srgb, var(--dsw-alias-label-tertiary, #687587) 14%, transparent) 20%,
    color-mix(in srgb, var(--dsw-alias-label-tertiary, #687587) 26%, transparent) 40%,
    color-mix(in srgb, var(--dsw-alias-label-tertiary, #687587) 14%, transparent) 60%
  );
  background-size: 220% 100%;
  animation: dsh-invest-session-loading-sweep 1.6s ease-in-out infinite;
}
.dsh-invest-executor-session-loading-title { width: clamp(96px, 28%, 176px); height: 14px; }
.dsh-invest-executor-session-loading-pill { width: 64px; height: 20px; border-radius: 999px; }
.dsh-invest-executor-session-loading-pill.is-short { width: 48px; }
.dsh-invest-executor-session-loading-tabs {
  display: flex;
  align-items: flex-start;
  gap: 32px;
  min-height: 25px;
  margin-top: 10px;
}
.dsh-invest-executor-session-loading-tab { width: 44px; height: 12px; }
.dsh-invest-executor-session-loading-tab.is-wide { width: 60px; }
.dsh-invest-executor-session-loading-tab.is-narrow { width: 52px; }
.dsh-invest-executor-session-loading-tab.is-active { position: relative; }
.dsh-invest-executor-session-loading-tab.is-active::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: -10px;
  height: 2px;
  border-radius: 2px;
  background: var(--dsw-alias-state-success-primary, #0ecb81);
}
.dsh-invest-executor-session-loading-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 18px;
  min-height: 0;
  padding: 18px 16px;
  overflow: hidden;
}
.dsh-invest-executor-session-loading-status {
  display: inline-flex;
  align-items: center;
  align-self: center;
  gap: 7px;
  color: var(--dsw-alias-label-secondary, #9aa7b8);
  font-size: 12.5px;
  line-height: 18px;
}
.dsh-invest-executor-session-loading-dot {
  width: 6px;
  height: 6px;
  flex: 0 0 auto;
  border-radius: 999px;
  background: var(--dsw-alias-state-success-primary, #0ecb81);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-success-primary, #0ecb81) 16%, transparent);
}
.dsh-invest-executor-session-loading-flow {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  max-width: 720px;
  min-height: 0;
  align-self: center;
}
.dsh-invest-executor-session-loading-bubble { width: 62%; height: 54px; border: 1px solid var(--dsw-alias-border-l2, #242c37); border-radius: 10px; }
.dsh-invest-executor-session-loading-bubble.is-start { align-self: flex-start; }
.dsh-invest-executor-session-loading-bubble.is-end { align-self: flex-end; width: 48%; height: 42px; border-left: 2px solid color-mix(in srgb, var(--dsw-alias-state-success-primary, #0ecb81) 45%, transparent); }
.dsh-invest-executor-session-loading-bubble.is-tall { height: 64px; }
.dsh-invest-executor-session-loading-bubble.is-wide { width: 74%; }
.dsh-invest-executor-session-loading-dock {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 10px;
  height: 46px;
  margin: 0 12px 12px;
  padding: 0 14px;
  border: 1px solid var(--dsw-alias-border-l2, #242c37);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1, #141922);
}
.dsh-invest-executor-session-loading-dock-chip { width: 46px; height: 10px; }
.dsh-invest-executor-session-loading-dock-chip.is-active { background: color-mix(in srgb, var(--dsw-alias-label-primary, #e9eef7) 18%, transparent); }
.dsh-invest-executor-session-loading-dock-chip.is-short { width: 32px; }
.dsh-invest-executor-session-loading-dock > .dsh-invest-executor-session-loading-dock-tail { width: 64px; height: 10px; margin-left: auto; }
@keyframes dsh-invest-session-loading-sweep {
  from { background-position: 180% 0; }
  to { background-position: -80% 0; }
}
@container (max-width: 480px) {
  .dsh-invest-executor-session-loading-header { padding: 10px 12px 0; }
  .dsh-invest-executor-session-loading-pill { display: none; }
  .dsh-invest-executor-session-loading-tabs { gap: 24px; }
  .dsh-invest-executor-session-loading-body { padding: 14px 12px; }
  .dsh-invest-executor-session-loading-bubble { width: 76%; }
  .dsh-invest-executor-session-loading-bubble.is-end { width: 64%; }
  .dsh-invest-executor-session-loading-bubble.is-wide { width: 86%; }
  .dsh-invest-executor-session-loading-dock { margin: 0 8px 8px; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-invest-executor-session-loading-title,
  .dsh-invest-executor-session-loading-pill,
  .dsh-invest-executor-session-loading-tab,
  .dsh-invest-executor-session-loading-bubble,
  .dsh-invest-executor-session-loading-dock-chip,
  .dsh-invest-executor-session-loading-dock-tail {
    animation: none;
    background: color-mix(in srgb, var(--dsw-alias-label-tertiary, #687587) 16%, transparent);
  }
}
.dsh-invest-order-executor-ticket { padding: 0 12px 12px; }
/* ticket 底部账户条挂在滚动区外，像 Executor Session dock 的账户行一样常驻。 */
.dsh-invest-order-accounts-footer {
  flex: none;
  border-top: 1px solid var(--dsh-order-border-soft);
  background: var(--dsh-order-bg);
}
.dsh-invest-order-accounts-footer[hidden] {
  display: none;
}
.dsh-invest-chart-executor-accounts { min-width: 0; }
.dsh-invest-chart-executor-ticket { min-width: 0; }
.dsh-invest-chart-executor-ticket-status { margin: 0; padding: 12px; color: var(--dsw-alias-label-secondary, #9aa8ba); font-size: 12px; }
.dsh-invest-chart-executor-ticket-error { margin: 0 0 8px; padding: 8px 10px; border-radius: 6px; background: color-mix(in srgb, var(--dsh-order-down, #f6465d) 12%, transparent); color: var(--dsh-order-down, #f6465d); font-size: 12px; }

.dsh-invest-executor-session-list { margin: 0 0 12px; border: 1px solid var(--dsw-alias-border-l2, #232c38); border-radius: 10px; background: var(--dsw-alias-bg-layer-2, #131922); }
.dsh-invest-executor-session-list-head { display: flex; align-items: baseline; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--dsw-alias-border-l2, #232c38); }
.dsh-invest-executor-session-list-head b { font-size: 13px; }
.dsh-invest-executor-session-list-count { color: var(--dsw-alias-label-primary, #e8eef7); font-variant-numeric: tabular-nums; }
.dsh-invest-executor-session-list-head small { color: var(--dsw-alias-label-secondary, #9aa8ba); font-size: 11px; }
.dsh-invest-executor-session-list-refresh { margin-left: auto; border: 1px solid var(--dsw-alias-border-l2, #232c38); background: transparent; color: var(--dsw-alias-label-secondary, #9aa8ba); border-radius: 6px; padding: 3px 8px; font-size: 11px; cursor: pointer; }
.dsh-invest-executor-session-list-empty { margin: 0; padding: 12px; color: var(--dsw-alias-label-secondary, #9aa8ba); font-size: 12px; }
.dsh-invest-executor-session-list-error { margin: 0; padding: 12px; color: var(--dsh-order-down, #f6465d); font-size: 12px; }
.dsh-invest-executor-session-list-rows { list-style: none; margin: 0; padding: 4px 0; }
.dsh-invest-executor-session-list-row { display: flex; align-items: center; gap: 8px; padding: 6px 12px; }
.dsh-invest-executor-session-row-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; border: 0; background: transparent; color: inherit; text-align: left; cursor: pointer; padding: 0; }
.dsh-invest-executor-session-row-title { font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-executor-session-row-meta { display: flex; gap: 8px; color: var(--dsw-alias-label-secondary, #9aa8ba); font-size: 11px; }
.dsh-invest-executor-session-row-status[data-status="running"] { color: var(--dsh-order-up, #17c98b); }
.dsh-invest-executor-session-row-status[data-status="failed"], .dsh-invest-executor-session-row-status[data-status="interrupted"] { color: var(--dsh-order-down, #f6465d); }
.dsh-invest-executor-session-row-open { border: 1px solid var(--dsw-alias-border-l2, #232c38); background: transparent; color: var(--dsw-alias-label-primary, #e8eef7); border-radius: 6px; padding: 3px 8px; font-size: 11px; cursor: pointer; }
.dsh-invest-executor-session-row-main:hover .dsh-invest-executor-session-row-title { text-decoration: underline; }

/* 下单 dock 左侧的只读 K 线；Vela 自己画 canvas，这里只管卡片与状态层。 */
.dsh-invest-order-chart {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l2, #242c37);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1, #141922);
}
.dsh-invest-order-chart-head {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 4px 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, #242c37);
}
.dsh-invest-order-chart-symbol {
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, #e9eef7);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-order-chart-venue {
  flex: 0 0 auto;
  color: var(--dsw-alias-label-tertiary, #687587);
  font-size: 9px;
}
.dsh-invest-order-chart-timeframes {
  display: flex;
  flex: 0 0 auto;
  gap: 2px;
  margin-left: auto;
}
.dsh-invest-order-chart-timeframes button {
  height: 20px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, #687587);
  font: inherit;
  font-size: 9.5px;
  cursor: pointer;
}
.dsh-invest-order-chart-timeframes button:hover { color: var(--dsw-alias-label-primary, #e9eef7); }
.dsh-invest-order-chart-timeframes button[aria-pressed='true'] {
  border-color: var(--dsw-alias-border-l2, #242c37);
  background: var(--dsw-alias-bg-layer-2, #191f29);
  color: var(--dsw-alias-label-primary, #e9eef7);
}
.dsh-invest-order-chart-legend {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  gap: 2px 8px;
  padding: 0 8px 4px;
  color: var(--dsw-alias-label-tertiary, #687587);
  font-size: 9px;
  line-height: 1.5;
}
.dsh-invest-order-chart-legend > span {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-order-chart-legend i {
  width: 6px;
  height: 6px;
  flex: 0 0 auto;
  border-radius: 999px;
  background: var(--dsw-alias-label-tertiary, #687587);
}
.dsh-invest-order-chart-legend i[data-tone='buy'],
.dsh-invest-order-chart-legend i[data-tone='breakeven'] { background: var(--dsw-alias-state-success-primary, #0ecb81); }
.dsh-invest-order-chart-legend i[data-tone='sell'] { background: var(--dsw-alias-state-error-primary, #f6465d); }
.dsh-invest-order-chart-body {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
}
.dsh-invest-order-chart-canvas { position: absolute; inset: 0; }
.dsh-invest-order-chart-status {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 12px;
  color: var(--dsw-alias-label-secondary, #9aa7b8);
  font-size: 10.5px;
  line-height: 1.5;
  text-align: center;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1, #141922) 88%, transparent);
}
.dsh-invest-order-chart-status button {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l2, #242c37);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-2, #191f29);
  color: var(--dsw-alias-label-secondary, #9aa7b8);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}
.dsh-invest-order-chart-status button:hover { color: var(--dsw-alias-label-primary, #e9eef7); }
/* ── 通用 symbol search 面板(从自选包搬入核心) ───────────────── */
.dsh-invest-watchlist-adddialog { /* dup-ok: 令牌块与下面的布局块分开 */
  --wl-up: #f6465d;
  --wl-down: #0ecb81;
  --wl-flat: var(--dsw-alias-label-tertiary, #8a8f98);
  --wl-border: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --wl-bg: var(--dsw-alias-bg-base, transparent);
  /*
   * 两种底色,用途不同:
   *  · --wl-bg-soft 是宿主的一个**层**(浅色主题里几乎不透光)—— 浮层/输入框用它,
   *    浮层必须挡住下面的数字;
   *  · --wl-bg-hover 是**半透明染色** —— 行 hover、选中项用它,浅色与深色
   *    主题里都看得见那一点点灰。
   */
  --wl-bg-soft: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.06));
  --wl-bg-hover: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  --wl-text: var(--dsw-alias-label-primary, #e6e8eb);
  --wl-text-soft: var(--dsw-alias-label-secondary, #a8adb5);
  --wl-text-mute: var(--dsw-alias-label-tertiary, #8a8f98);
  /*
   * 吸附列必须和面板同色且不透光,否则横向滚动时数字会从它底下透出来。
   * 取的就是面板底色 --wl-bg(宿主声明过),不引一个宿主没声明的令牌 —— 那样
   * 只会落到写死的深色 fallback,在浅色主题里画出一条黑边。
   */
  --wl-surface: var(--wl-bg);
  --wl-surface-soft: color-mix(in srgb, var(--wl-text) 7%, var(--wl-surface));
  --wl-accent: #4d8dff;
  --wl-accent-strong: #3b6fe0;
  --wl-live: var(--dsw-alias-state-success-primary, #0ecb81);
  --wl-warn: var(--dsw-alias-state-warn-primary, #d99a2b);
}

.dsh-invest-watchlist-asset-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  flex: none;
  border-radius: 999px;
  background: #2b2f3a;
  color: #fff;
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif);
  font-size: 13px;
  font-weight: 700;
  line-height: 1;
}

.dsh-invest-watchlist-asset-icon.is-logo {
  display: inline-block;
  padding: 0;
  background-color: var(--wl-bg-soft);
  background-position: center;
  background-repeat: no-repeat;
  background-size: cover;
}

.dsh-invest-watchlist-asset-icon.asset-btc { background: #f7931a; }
.dsh-invest-watchlist-asset-icon.asset-eth { background: #627eea; }
.dsh-invest-watchlist-asset-icon.asset-sol { background: linear-gradient(135deg, #9945ff, #14f195); color: #0b0b0f; }
.dsh-invest-watchlist-asset-icon.asset-bnb { background: #f3ba2f; color: #1a1a1a; }
.dsh-invest-watchlist-asset-icon.asset-xrp { background: #23292f; }

.dsh-invest-watchlist-asset-icon.is-mark {
  background: #2b2f3a;
  color: #fff;
  letter-spacing: -0.02em;
}

.dsh-invest-asset-mark.mark-a-share { background: #b23a48; }
.dsh-invest-asset-mark.mark-hk { background: #7f3fbf; }
.dsh-invest-asset-mark.mark-us { background: #2c5f9e; }
.dsh-invest-asset-mark.mark-hk-us { background: #6a4f9e; }
.dsh-invest-asset-mark.mark-jp { background: #9b3b3b; }
.dsh-invest-asset-mark.mark-kr { background: #2f6f6a; }
.dsh-invest-asset-mark.mark-tw { background: #466b8a; }
.dsh-invest-asset-mark.mark-in { background: #a5642a; }
.dsh-invest-asset-mark.mark-sg { background: #2f6f6a; }
.dsh-invest-asset-mark.mark-etf { background: #0f8f7a; }
.dsh-invest-asset-mark.mark-crypto { background: #d9822b; }
.dsh-invest-asset-mark.mark-future { background: #8a5a2b; }
.dsh-invest-asset-mark.mark-fx { background: #2f8f4e; }
.dsh-invest-asset-mark.mark-index { background: #5b6b7a; }
.dsh-invest-asset-mark.mark-bond { background: #6b5b95; }
.dsh-invest-asset-mark.mark-prediction { background: #6a4c93; }
.dsh-invest-asset-mark.mark-commodity { background: #8a6a3b; }
.dsh-invest-asset-mark.mark-equity { background: #3b4a5a; }
.dsh-invest-asset-mark.mark-other { background: #4a4f57; }

/* 添加标的:参考 screenshots/add.png */
.dsh-invest-watchlist-add-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1300;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.62);
}

.dsh-invest-watchlist-adddialog {
  display: flex;
  flex-direction: column;
  width: min(1180px, calc(100vw - 48px));
  height: min(760px, calc(100vh - 48px));
  overflow: hidden;
  color: var(--wl-text);
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-border);
  border-radius: 14px;
  box-shadow: 0 30px 90px rgba(0, 0, 0, 0.6);
}

/* 页面栈里的面板:去掉弹窗几何,铺满宿主;返回与搜索框画在同一行。 */
.dsh-invest-watchlist-adddialog.is-panel {
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

/* 窄容器(页面栈整页):左右两栏改成上下两段;tab 单行横滑。 */
@container (max-width: 560px) {
  .dsh-invest-watchlist-adddialog.is-panel .dsh-invest-watchlist-add-search {
    gap: 8px;
    padding: 0 12px;
  }

  .dsh-invest-watchlist-adddialog.is-panel .dsh-invest-watchlist-add-chip,
  .dsh-invest-watchlist-adddialog.is-panel .dsh-invest-watchlist-add-results {
    display: none;
  }

  .dsh-invest-watchlist-adddialog.is-panel .dsh-invest-watchlist-add-tabs {
    gap: 8px;
    padding: 0 12px;
  }

  .dsh-invest-watchlist-adddialog.is-panel .dsh-invest-watchlist-add-body {
    flex-direction: column;
  }

  .dsh-invest-watchlist-adddialog.is-panel .dsh-invest-watchlist-add-list {
    flex: 1 1 55%;
    padding: 12px;
    border-right: 0;
    border-bottom: 1px solid var(--wl-border);
  }

  .dsh-invest-watchlist-adddialog.is-panel .dsh-invest-watchlist-add-detail {
    flex: 1 1 45%;
    padding: 12px;
  }

  .dsh-invest-watchlist-adddialog.is-panel .dsh-invest-watchlist-add-rows {
    --wl-add-row-h: 48px;
  }

  .dsh-invest-watchlist-adddialog.is-panel .dsh-invest-watchlist-add-venue {
    min-height: 48px;
  }

  /* 窄屏先让位给标的名:行内加入自选是快捷动作,整页里名字被挤掉更糟。 */
  .dsh-invest-watchlist-adddialog.is-panel .dsh-invest-watchlist-add-save {
    display: none;
  }
}

/* 再窄一档:迷你走势只是辅助,让位给名称与价格。 */
@container (max-width: 480px) {
  .dsh-invest-watchlist-adddialog.is-panel .dsh-invest-watchlist-add-spark {
    display: none;
  }
}

.dsh-invest-watchlist-add-back {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--wl-text-soft);
  cursor: pointer;
}

.dsh-invest-watchlist-add-back:hover {
  color: var(--wl-text);
  background: var(--wl-bg-hover);
}

.dsh-invest-watchlist-add-search {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: none;
  height: 68px;
  padding: 0 20px;
  border-bottom: 1px solid var(--wl-border);
}

.dsh-invest-watchlist-add-search-icon {
  display: inline-flex;
  flex: none;
  color: var(--wl-text-mute);
  line-height: 1;
}

.dsh-invest-watchlist-add-chip {
  padding: 5px 10px;
  color: var(--wl-text);
  background: var(--wl-bg-hover);
  border-radius: 6px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  font-weight: 600;
}

.dsh-invest-watchlist-add-search input {
  flex: 1 1 auto;
  min-width: 0;
  height: 36px;
  color: var(--wl-text);
  background: transparent;
  border: 0;
  outline: none;
  font: inherit;
  font-size: 22px;
  font-weight: 500;
}

.dsh-invest-watchlist-add-search input::placeholder {
  color: var(--wl-text-mute);
}

.dsh-invest-watchlist-add-results {
  flex: none;
  color: var(--wl-text-mute);
  font-size: 13px;
}

.dsh-invest-watchlist-add-indexing {
  display: inline-block;
  margin-left: 6px;
  color: var(--wl-text-mute);
  font-size: 11px;
}

.dsh-invest-watchlist-add-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--wl-text-soft);
  font: inherit;
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}

.dsh-invest-watchlist-add-close:hover {
  color: var(--wl-text);
  background: var(--wl-bg-hover);
}

.dsh-invest-watchlist-add-manual {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  padding: 0 16px 10px;
  border-bottom: 1px solid var(--wl-border);
}

.dsh-invest-watchlist-add-manual input {
  flex: 1 1 auto;
  min-width: 0;
  height: 32px;
  padding: 0 10px;
  color: var(--wl-text);
  background: var(--wl-bg-hover);
  border: 1px solid var(--wl-border);
  border-radius: 7px;
  outline: none;
  font: inherit;
  font-size: 13px;
}

.dsh-invest-watchlist-add-manual input::placeholder {
  color: var(--wl-text-mute);
}

.dsh-invest-watchlist-add-manual-action {
  flex: none;
  height: 32px;
  padding: 0 12px;
  color: var(--wl-text);
  background: var(--wl-bg-hover);
  border: 1px solid var(--wl-border);
  border-radius: 7px;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.dsh-invest-watchlist-add-manual-action:hover {
  background: var(--wl-bg);
}

.dsh-invest-watchlist-add-manual-error {
  flex: none;
  margin: 0;
  padding: 0 16px 10px;
  color: var(--dsw-alias-state-error-primary, #f6465d);
  font-size: 12px;
}

.dsh-invest-watchlist-add-tabs {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
  height: 38px;
  padding: 0 14px;
  border-bottom: 1px solid var(--wl-border);
}

.dsh-invest-watchlist-add-tab-scroll {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}

.dsh-invest-watchlist-add-tab-scroll::-webkit-scrollbar {
  display: none;
}

.dsh-invest-watchlist-add-star,
.dsh-invest-watchlist-add-tab {
  box-sizing: border-box;
  flex: none;
  padding: 4px 11px;
  color: var(--wl-text-soft);
  background: transparent;
  border: 0;
  border-radius: 7px;
  font: inherit;
  font-size: 12.5px;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-watchlist-add-star.is-active,
.dsh-invest-watchlist-add-tab.is-active {
  color: var(--wl-text);
  background: var(--wl-bg-hover);
  font-weight: 600;
}

.dsh-invest-watchlist-add-market {
  height: 30px;
  flex: none;
  max-width: min(160px, 42%);
  padding: 0 10px;
  color: var(--wl-text-soft);
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-border);
  border-radius: 7px;
  font: inherit;
  font-size: 12px;
}

.dsh-invest-watchlist-adddialog.is-panel .dsh-invest-watchlist-add-search {
  height: 56px;
  gap: 8px;
  padding: 0 12px;
}

.dsh-invest-watchlist-adddialog.is-panel .dsh-invest-watchlist-add-search input {
  height: 40px;
  font-size: 16px;
  font-weight: 400;
}

.dsh-invest-watchlist-add-body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
}

.dsh-invest-watchlist-add-list {
  flex: 1 1 56%;
  min-width: 0;
  padding: 14px 18px 18px;
  overflow: auto;
  border-right: 1px solid var(--wl-border);
}

.dsh-invest-watchlist-add-section {
  padding: 8px 2px;
  color: var(--wl-text-mute);
  font-size: 11px;
}

/*
 * 虚拟滚动的内容块:上下留白撑出整份已加载数据的高度,里面只放视口附近的行。
 * 行高必须固定 —— 留白高度按它算,行高变了窗口就会错位。
 */
.dsh-invest-watchlist-add-rows {
  --wl-add-row-h: 58px;
}

.dsh-invest-watchlist-add-row {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 10px;
  height: var(--wl-add-row-h, 58px);
  padding: 6px 8px;
  border-radius: 6px;
  cursor: default;
}

.dsh-invest-watchlist-add-row:hover,
.dsh-invest-watchlist-add-row.is-focused {
  background: var(--wl-bg-hover);
}

/*
 * 多选按钮统一成 15px 的自绘方框。原生 checkbox 在 macOS/Windows 上尺寸和
 * 基线差异很大,放在列设置这种三列网格里会把标签和宽度输入挤歪。
 */
.dsh-invest-watchlist-check input[type='checkbox'],
.dsh-invest-watchlist-settings-column input[type='checkbox'],
.dsh-invest-watchlist-add-row input[type='checkbox'],
.dsh-invest-watchlist-add-venue input[type='checkbox'] {
  appearance: none;
  -webkit-appearance: none;
  display: inline-grid;
  place-content: center;
  flex: none;
  width: 15px;
  height: 15px;
  margin: 0;
  padding: 0;
  background: var(--wl-bg);
  border: 1.5px solid var(--wl-text-mute);
  border-radius: 4px;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease;
}

.dsh-invest-watchlist-check input[type='checkbox']:checked,
.dsh-invest-watchlist-settings-column input[type='checkbox']:checked,
.dsh-invest-watchlist-add-row input[type='checkbox']:checked,
.dsh-invest-watchlist-add-venue input[type='checkbox']:checked {
  background: var(--wl-accent);
  border-color: var(--wl-accent);
}

.dsh-invest-watchlist-check input[type='checkbox']:checked::after,
.dsh-invest-watchlist-settings-column input[type='checkbox']:checked::after,
.dsh-invest-watchlist-add-row input[type='checkbox']:checked::after,
.dsh-invest-watchlist-add-venue input[type='checkbox']:checked::after {
  content: '';
  width: 7px;
  height: 4px;
  border-left: 2px solid #fff;
  border-bottom: 2px solid #fff;
  transform: rotate(-45deg) translateY(-1px);
}

.dsh-invest-watchlist-check input[type='checkbox']:focus-visible,
.dsh-invest-watchlist-settings-column input[type='checkbox']:focus-visible,
.dsh-invest-watchlist-add-row input[type='checkbox']:focus-visible,
.dsh-invest-watchlist-add-venue input[type='checkbox']:focus-visible {
  outline: 2px solid var(--wl-accent);
  outline-offset: 1px;
}

.dsh-invest-watchlist-add-icon {
  flex: none;
}

.dsh-invest-watchlist-add-name {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}

.dsh-invest-watchlist-add-name strong {
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-watchlist-add-name small {
  overflow: hidden;
  margin-top: 2px;
  color: var(--wl-text-mute);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-watchlist-add-spark {
  flex: none;
  width: 96px;
  height: 26px;
  background-repeat: no-repeat;
  background-size: contain;
  background-position: center;
}

.dsh-invest-watchlist-add-price {
  display: flex;
  flex: none;
  width: 104px;
  flex-direction: column;
  align-items: flex-end;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-watchlist-add-price strong {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  font-weight: 500;
}

.dsh-invest-watchlist-add-price small {
  margin-top: 2px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
}

.dsh-invest-watchlist-add-price .is-up { color: var(--wl-up); }
.dsh-invest-watchlist-add-price .is-down { color: var(--wl-down); }
.dsh-invest-watchlist-add-price .is-flat { color: var(--wl-text-mute); }


.dsh-invest-watchlist-add-save {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: stretch;
  height: 24px;
  border: 1px solid var(--wl-line);
  border-radius: 6px;
  overflow: visible;
}

.dsh-invest-watchlist-add-save-star,
.dsh-invest-watchlist-add-save-more {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--wl-text-mute);
  cursor: pointer;
}

.dsh-invest-watchlist-add-save-star {
  width: 24px;
}

.dsh-invest-watchlist-add-save-more { /* dup-ok: 共享盒模型之后只补宽度与分隔线 */
  width: 18px;
  border-left: 1px solid var(--wl-line);
}

.dsh-invest-watchlist-add-save-star:hover,
.dsh-invest-watchlist-add-save-more:hover {
  background: var(--wl-bg-hover);
  color: var(--wl-text);
}

.dsh-invest-watchlist-add-save-star.is-saved,
.dsh-invest-watchlist-add-save-star:disabled {
  color: var(--wl-up);
  cursor: default;
}

/* 宿主 Menu 的卡片；宽度按原下拉的设计值。 */
.dsh-invest-watchlist-add-save-menu {
  min-width: 120px;
}

.dsh-invest-watchlist-add-chevron {
  flex: none;
  color: var(--wl-text-mute);
  font-size: 20px;
}

.dsh-invest-watchlist-add-end {
  margin: 10px 8px;
  color: var(--wl-text-mute);
  font-size: 12px;
  text-align: center;
}

.dsh-invest-watchlist-add-more {
  margin: 10px 8px;
  padding: 5px 0;
  color: var(--wl-text-soft);
  background: transparent;
  border: 0;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-watchlist-add-empty {
  padding: 24px 8px;
  color: var(--wl-text-mute);
  font-size: 13px;
}

.dsh-invest-watchlist-add-detail {
  flex: 1 1 44%;
  min-width: 0;
  padding: 20px 22px;
  overflow: auto;
  background: color-mix(in srgb, var(--wl-text) 3%, var(--wl-bg-soft));
}

.dsh-invest-watchlist-add-detail-head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.dsh-invest-watchlist-add-detail-head > span:last-child {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.dsh-invest-watchlist-add-detail-head strong {
  font-size: 22px;
  font-weight: 650;
}

.dsh-invest-watchlist-add-detail-head small {
  color: var(--wl-text-mute);
  font-size: 12px;
}

.dsh-invest-watchlist-add-detail-meta {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 2px 10px;
  color: var(--wl-text-mute);
  font-size: 11px;
}

.dsh-invest-watchlist-add-venues {
  display: flex;
  flex-direction: column;
}

.dsh-invest-watchlist-add-venue {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 58px;
  padding: 6px 4px;
  border-top: 1px solid var(--wl-border);
  cursor: pointer;
}

.dsh-invest-watchlist-add-venue.is-pick:hover {
  background: var(--wl-bg-hover);
}

.dsh-invest-watchlist-add-venue.is-pick:focus-visible {
  outline: 2px solid var(--wl-accent);
  outline-offset: -2px;
}

.dsh-invest-watchlist-add-venue-mark {
  flex: none;
  color: var(--wl-text-mute);
  font-size: 18px;
}

.dsh-invest-watchlist-add-venue-name {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}

.dsh-invest-watchlist-add-venue-name strong {
  font-size: 13px;
  font-weight: 550;
}

.dsh-invest-watchlist-add-venue-name small {
  margin-top: 2px;
  color: var(--wl-text-mute);
  font-size: 10px;
}

.dsh-invest-watchlist-add-venue-name em {
  padding: 1px 4px;
  color: var(--wl-text-soft);
  background: var(--wl-bg-hover);
  border-radius: 3px;
  font-style: normal;
}

.dsh-invest-watchlist-add-footer {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: none;
  min-height: 58px;
  padding: 0 18px;
  border-top: 1px solid var(--wl-border);
}

.dsh-invest-watchlist-add-hints {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--wl-text-mute);
  font-size: 11px;
}

.dsh-invest-watchlist-add-hints kbd {
  padding: 2px 5px;
  color: var(--wl-text-soft);
  background: var(--wl-bg-hover);
  border: 1px solid var(--wl-border);
  border-radius: 4px;
  font: inherit;
  font-size: 10px;
}

.dsh-invest-watchlist-add-summary {
  margin-left: auto;
  color: var(--wl-text-mute);
  font-size: 12px;
}

.dsh-invest-watchlist-add-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--wl-text-mute);
  font-size: 11px;
}

.dsh-invest-watchlist-add-group select {
  height: 28px;
  color: var(--wl-text);
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-border);
  border-radius: 5px;
  font: inherit;
  font-size: 11px;
}

.dsh-invest-watchlist-add-reset,
.dsh-invest-watchlist-add-cancel,
.dsh-invest-watchlist-add-submit {
  height: 32px;
  padding: 0 14px;
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-watchlist-add-reset,
.dsh-invest-watchlist-add-cancel {
  color: var(--wl-text-soft);
  background: transparent;
  border: 1px solid var(--wl-border);
}

.dsh-invest-watchlist-add-submit { /* dup-ok: 颜色覆盖上面的公共几何 */
  color: #fff;
  background: var(--wl-accent);
  border: 1px solid var(--wl-accent);
}

.dsh-invest-watchlist-add-submit:disabled {
  color: var(--wl-text-mute);
  background: var(--wl-bg-hover);
  border-color: var(--wl-border);
  cursor: not-allowed;
}


/* 聊天页 header 的执行会话入口：与宿主的 icon utility 同尺寸（28×28、sm 圆角）。
   它不在投资面板里，所以样式也落在全局样式表上；标题走 Tooltip，不占 header 宽度。 */
.dsh-invest-session-binding {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: pointer;
}

@media (hover: hover) {
  .dsh-invest-session-binding:hover {
    color: var(--dsw-alias-label-secondary, inherit);
    background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
  }
}

.dsh-invest-session-binding:active {
  background: var(--dsw-alias-interactive-bg-active, rgba(127, 127, 127, 0.2));
}

.dsh-invest-session-binding:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #3a6ff8));
  outline-offset: 1px;
}

.dsh-invest-session-binding svg {
  flex: none;
}

/* ── outbox 消息中心 ─────────────────────────────────────────────────── */
.dsh-invest-outbox-page {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.dsh-invest-outbox-page-body {
  display: flex;
  flex: 1;
  min-height: 0;
  padding: 14px 16px 20px;
  overflow: hidden;
}

.dsh-invest-outbox-page-body .dsh-invest-outbox {
  flex: 1;
  width: 100%;
  max-width: 760px;
  min-height: 0;
  margin: 0 auto;
}

.dsh-invest-outbox-page .dsh-invest-outbox-scroll {
  flex: 1;
  max-height: none;
}

.dsh-invest-outbox {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 10px;
}

.dsh-invest-outbox-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
}

.dsh-invest-outbox-filters {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
}

.dsh-invest-outbox-filter {
  position: relative;
  padding: 2px 0 5px;
  border: 0;
  background: none;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}

.dsh-invest-outbox-filter[data-active='1'] {
  color: var(--dsw-alias-label-primary, currentColor);
}

.dsh-invest-outbox-filter[data-active='1']::after {
  content: '';
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  height: 2px;
  border-radius: 1px;
  background: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-outbox-filter-count {
  margin-left: 4px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-variant-numeric: tabular-nums;
}

.dsh-invest-outbox-readall {
  flex: none;
  margin-left: auto;
  padding: 2px 0;
  border: 0;
  background: none;
  color: var(--dsw-alias-brand-text, var(--dsw-alias-brand-primary, currentColor));
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-outbox-readall:hover:not(:disabled) {
  text-decoration: underline;
}

.dsh-invest-outbox-readall:disabled {
  color: var(--dsw-alias-label-tertiary, currentColor);
  cursor: default;
}

.dsh-invest-outbox-notice {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border: 1px solid var(--dsw-alias-state-warn-secondary, var(--dsw-alias-border-l2, currentColor));
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #c08a2e) 8%, transparent);
  color: var(--dsw-alias-label-secondary, currentColor);
  font-size: 12px;
}

.dsh-invest-outbox-notice > span {
  flex: 1;
  min-width: 0;
}

.dsh-invest-outbox-retry {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--dsw-alias-brand-text, currentColor);
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-outbox-scroll {
  max-height: min(58vh, 520px);
  margin: 0 -4px;
  padding: 0 4px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}

.dsh-invest-outbox-group {
  position: relative;
}

.dsh-invest-outbox-group-title {
  position: sticky;
  top: 0;
  z-index: 2;
  margin: 0;
  padding: 8px 0 6px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.02em;
}

.dsh-invest-outbox-group:first-child .dsh-invest-outbox-group-title {
  padding-top: 2px;
}

.dsh-invest-outbox-group-body {
  position: relative;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-outbox-group-body::before {
  content: '';
  position: absolute;
  top: 6px;
  bottom: 10px;
  left: 15px;
  width: 1px;
  background: var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-outbox-item {
  position: relative;
}

.dsh-invest-outbox-row {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
  box-sizing: border-box;
  padding: 9px 26px 10px 42px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-outbox-row[data-unread='1'] {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #2563eb) 5%, transparent);
}

.dsh-invest-outbox-row[data-unread='1']::before {
  content: '';
  position: absolute;
  top: 9px;
  bottom: 10px;
  left: 0;
  width: 2px;
  border-radius: 1px;
  background: var(--dsw-alias-brand-primary, currentColor);
}

@media (hover: hover) {
  .dsh-invest-outbox-row:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.1));
  }
}

.dsh-invest-outbox-row:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, currentColor);
  outline-offset: -2px;
}

.dsh-invest-outbox-glyph {
  position: absolute;
  top: 11px;
  left: 2px;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  box-sizing: border-box;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 50%;
  background: var(--dsw-alias-bg-layer-2, #1e1e1e);
  color: var(--dsw-alias-label-secondary, currentColor);
}

.dsh-invest-outbox-row[data-unread='1'] .dsh-invest-outbox-glyph {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary, #2563eb) 45%, var(--dsw-alias-border-l2, currentColor));
  color: var(--dsw-alias-brand-text, var(--dsw-alias-brand-primary, currentColor));
}

.dsh-invest-outbox-row[data-kind='event-alert'] .dsh-invest-outbox-glyph {
  color: var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary, currentColor));
}

.dsh-invest-outbox-row[data-kind='chart-alert'] .dsh-invest-outbox-glyph {
  color: var(--dsw-alias-state-success-primary, currentColor);
}

.dsh-invest-outbox-row[data-severity='error'] .dsh-invest-outbox-glyph {
  color: var(--dsw-alias-state-error-primary, currentColor);
}

.dsh-invest-outbox-content {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  gap: 2px;
}

.dsh-invest-outbox-headline {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-outbox-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-secondary, currentColor);
  font-size: 13px;
  font-weight: 500;
  line-height: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-outbox-row[data-unread='1'] .dsh-invest-outbox-title {
  color: var(--dsw-alias-label-primary, currentColor);
}

.dsh-invest-outbox-body {
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 12px;
  line-height: 17px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-outbox-time {
  flex: none;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 11px;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-outbox-chevron {
  position: absolute;
  top: 50%;
  right: 8px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 16px;
  line-height: 1;
  opacity: 0;
  transform: translateY(-50%);
}

@media (hover: hover) {
  .dsh-invest-outbox-row:hover .dsh-invest-outbox-chevron,
  .dsh-invest-outbox-row:focus-visible .dsh-invest-outbox-chevron {
    opacity: 0.8;
  }
}

.dsh-invest-outbox-skeleton {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 2px 0;
}

.dsh-invest-outbox-skeleton-row {
  display: flex;
  gap: 12px;
  padding: 10px 0;
}

.dsh-invest-outbox-skeleton-glyph {
  flex: none;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--dsw-alias-bg-skeleton, rgba(128, 128, 128, 0.16));
}

.dsh-invest-outbox-skeleton-lines {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 6px;
  padding-top: 3px;
}

.dsh-invest-outbox-skeleton-line {
  width: 68%;
  height: 9px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-skeleton, rgba(128, 128, 128, 0.16));
}

.dsh-invest-outbox-skeleton-line.is-short {
  width: 42%;
  height: 8px;
  opacity: 0.7;
}

.dsh-invest-outbox-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 34px 16px 30px;
  text-align: center;
}

.dsh-invest-outbox-empty-glyph {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 50%;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-tertiary, currentColor);
}

.dsh-invest-outbox-empty-title {
  margin: 12px 0 0;
  color: var(--dsw-alias-label-primary, currentColor);
  font-size: 13px;
  font-weight: 500;
}

.dsh-invest-outbox-empty-hint {
  max-width: 300px;
  margin: 4px 0 0;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 12px;
  line-height: 18px;
}

.dsh-invest-outbox-sync {
  margin: 0;
  padding: 2px 0 0;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 11px;
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-outbox-row {
    transition: none;
  }
}

/* ── 图表对话框宿主（指标选择器等包共用） ───────────────────────── */
.dsh-invest-chart-dialog-host {
  position: fixed;
  inset: 0;
  z-index: 1300;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.62);
}

.dsh-invest-chart-dialog-host.is-panel {
  position: relative;
  inset: auto;
  z-index: auto;
  height: 100%;
  min-height: 0;
  padding: 0;
  background: transparent;
}

.dsh-invest-chart-dialog-host.is-panel .dsh-invest-indicator-dialog,
.dsh-invest-indicator-dialog.is-panel {
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}

@media (pointer: coarse) {
  .dsh-invest-symbol-search-input {
    min-height: 40px;
    font-size: 16px;
  }
  .dsh-invest-symbol-search-close {
    width: 40px;
    height: 40px;
  }
  .dsh-invest-symbol-search-tab {
    min-height: 40px;
  }
  .dsh-invest-symbol-search-expander {
    width: 40px;
    height: 40px;
  }
  .dsh-invest-symbol-search-retry {
    min-height: 40px;
  }
  .dsh-invest-symbol-search-add,
  .dsh-invest-symbol-search-in-watchlist {
    width: 40px;
    height: 40px;
  }
  .dsh-invest-watchlist-add-close,
  .dsh-invest-watchlist-add-back {
    width: 40px;
    height: 40px;
  }

  .dsh-invest-watchlist-add-tabs {
    height: 40px;
  }

  .dsh-invest-watchlist-add-star,
  .dsh-invest-watchlist-add-tab {
    min-height: 40px;
  }

  .dsh-invest-watchlist-add-market {
    height: 40px;
  }
}





@media (hover: hover) {

}












@media (hover: hover) {

}






















.dsh-invest-quote-chart {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dsh-invest-quote-chart-canvas {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  pointer-events: none;
}

.dsh-invest-quote-hover-svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.dsh-invest-quote-hover-grid {
  stroke: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  stroke-width: 1;
}

.dsh-invest-quote-hover-axis {
  stroke: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  stroke-width: 1;
}

.dsh-invest-quote-hover-reference {
  stroke: var(--dsw-alias-label-tertiary, #8a8f98);
  stroke-width: 1;
  stroke-dasharray: 3 3;
}

.dsh-invest-quote-hover-axis-text {
  fill: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 8.5px;
  font-variant-numeric: tabular-nums;
  /* 刻度移到绘图区内，价格线会从字底下穿过；用卡片底色描一圈保证可读。 */
  paint-order: stroke;
  stroke: var(--dsw-alias-bg-layer-2, #fff);
  stroke-width: 2px;
  stroke-linejoin: round;
}

.dsh-invest-quote-hover-date-text {
  fill: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 8px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-quote-hover-legend-text {
  fill: var(--dsw-alias-label-secondary, #6b7280);
  font-size: 7.5px;
}

.dsh-invest-quote-hover-pill-text {
  fill: #fff;
  font-size: 8.5px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-quote-chart-state {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 8px;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 11px;
  line-height: 16px;
  text-align: center;
  pointer-events: none;
}

.dsh-invest-quote-chart-spinner {
  flex: none;
  width: 12px;
  height: 12px;
  border: 1.5px solid currentColor;
  border-top-color: transparent;
  border-radius: 50%;
  animation: dsh-invest-spin 0.8s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-quote-chart-spinner {
    animation: none;
  }
}






`;

/** 本样式表的 <style> 元素 id(避免重复注入)。 */
const STYLE_ID = 'dsh-invest-styles';

/**
 * 幂等注入样式表。
 *
 * 三种宿主环境都要能跑:
 *  · 浏览器面板 —— `document` 存在,正常注入;
 *  · 提前调用/重复调用 —— 按 id 去重,不重复插;
 *  · 非 DOM 环境(宿主侧误加载、测试) —— 静默跳过,不抛错。
 *
 * 注入失败**不**让插件抛错:界面没有样式仍然是可读的文本(见 invest-page.tsx 的
 * 结构 + 少量行内样式兜底),而抛错会让整个 tab 打不开。
 */
export function ensureStyles(): void {
  if (typeof document === 'undefined') {
    return;
  }
  if (document.getElementById(STYLE_ID) !== null) {
    return;
  }
  try {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
  } catch (error) {
    console.warn(`[dsh-invest] 样式注入失败(界面仍可读):${String(error)}`);
  }
}

/** 供测试/探针读取样式表原文(不注入 DOM)。 */
export const STYLE_TEXT = CSS;
