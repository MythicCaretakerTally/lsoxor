// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 本插件的样式表(作用域化 + 容器查询)。
 *
 * 三条规矩与核心一致:
 *  1. 每个顶层选择器都以 `.dsh-invest-watchlist-*` 开头 —— 这是宿主界面里的一个
 *     面板,裸元素选择器或与宿主撞名的类会污染整个 DSH;
 *  2. 主题令牌只用宿主声明过的名字,并且都带 fallback(读不到时仍有可读颜色);
 *  3. 响应式走容器查询,不用视口 media:侧栏宽度跟随折叠/拖拽,而视口不动。
 *
 * Glide Data Grid 的样式表由构建打进产物,这里只覆盖主题色与布局。
 *
 * @module dsh-invest-watchlist/client/styles
 */

/*
 * Glide 的样式表在构建时由 `scripts/build-config.mjs` 以字符串注入(define)。
 * 运行时零 CDN;测试环境没有 define,退回空串(只影响样式,不影响行为)。
 */
declare const __GRID_CSS__: string;

const gridCss = typeof __GRID_CSS__ === 'string' ? __GRID_CSS__ : '';

const CSS = `
/*
 * 设计令牌挂在面板根、portal 到 body 的行菜单,以及两个宿主 Modal 卡片上。
 * 菜单与弹窗是 fixed 定位、必须脱离 container-type 包含块,所以它们不在根里,拿不到
 * 根上的自定义属性 —— 不挂一份的话菜单背景/边框/文字全会失效。
 */
.dsh-invest-watchlist-root,
.dsh-invest-watchlist-chunk,
.dsh-invest-watchlist-dynamic,
.dsh-invest-watchlist-dynamic-page,
.dsh-invest-watchlist-group-dialog {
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
  /* 名称格第二行的标签色:同色系的浅底 + 描边 + 文字。交易所只做弱提示。 */
  --wl-tag-venue: var(--wl-text-soft);
  --wl-tag-kind: var(--wl-text-soft);
  --wl-tag-main: #3b63d9;
  --wl-tag-chinext: #a8620a;
  --wl-tag-star: #6d4bc7;
  --wl-tag-bse: #0e7f72;
  --wl-tag-t0: #0b7a53;
  --wl-tag-t1: var(--wl-text-soft);
}

.dsh-invest-watchlist-chunk {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  min-height: 160px;
  height: 100%;
  box-sizing: border-box;
  color: var(--wl-text-soft);
  font-size: 13px;
}

.dsh-invest-watchlist-chunk-retry {
  padding: 4px 12px;
  border: 1px solid var(--wl-border);
  border-radius: 6px;
  background: var(--wl-bg-soft);
  color: var(--wl-text);
  font: inherit;
  cursor: pointer;
}

.dsh-invest-watchlist-chunk-retry:hover {
  background: var(--wl-bg-hover);
}

.dsh-invest-watchlist-root {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  position: relative;
  box-sizing: border-box;
  /* 一级导航是浮层：自选页自己让开它（竖栏让左、底部横栏让下，另一档是 0）。 */
  padding-left: var(--dsh-invest-nav-inset-left, 0px);
  padding-bottom: var(--dsh-invest-nav-inset-bottom, 0px);
  color: var(--wl-text);
  background: var(--wl-bg);
  container-type: inline-size;
  font-size: 13px;
}

/* Vela 面板里的内容区同样要能收缩,详情才能自己滚动而不是把表格顶出去。 */
.dsh-invest-watchlist-root.is-vela-panel .dsh-invest-watchlist-content {
  min-height: 0;
}

.dsh-invest-watchlist-root.is-intl {
  --wl-up: #0ecb81;
  --wl-down: #f6465d;
}

/*
 * 烛台配色:涨跌色改成与宿主 K 线同一对状态令牌(绿涨红跌),不再用这张表自己
 * 的默认色。它是 GridPresentation.candleColors 落在
 * **读涨跌色的每一块**上的类(见 grid.ts 的 presentationClass),复用已有开关,不新增偏好。
 *
 * 为什么不是只挂表根:表下面的汇总行与上方的状态行各读自己的 var(--wl-up),
 * 都不在表根里。只给表挂类的话,开关打开后「表里绿涨、汇总行红涨」—— 同一屏两套
 * 涨跌色。内联详情(旧核心的兜底)是另外一处,同样要挂。
 *
 * 声明在元素上也压过从根继承来的 .is-intl(继承值不是声明),所以烛台与
 * 宿主方向同时开时以烛台为准。
 */
.dsh-invest-watchlist-grid.is-candle-colors,
.dsh-invest-watchlist-detail.is-candle-colors,
.dsh-invest-watchlist-meta.is-candle-colors,
.dsh-invest-watchlist-summary.is-candle-colors {
  --wl-up: var(--dsw-alias-state-success-primary, #0ecb81);
  --wl-down: var(--dsw-alias-state-error-primary, #f6465d);
}

.dsh-invest-watchlist-root.is-compact {
  font-size: 12px;
}

.dsh-invest-watchlist-toolbar {
  display: flex;
  /* 显式写 0:这行必须占满宽度、从左边开始 —— 旧的那条规则用 margin-left:auto
     把它挤成了右对齐的 fit-content。 */
  margin-left: 0;
  flex-wrap: nowrap;
  align-items: center;
  gap: 4px;
  flex: none;
  height: 32px;
  padding: 0 8px;
  border-bottom: 1px solid var(--wl-border);
  /* 窄屏不换行:放不下的右侧按钮由下面的容器查询逐个收起。 */
  overflow: hidden;
}

/*
 * 搜索框优先:宽度先给它,右侧的图标按钮在放不下时让位。
 */
.dsh-invest-watchlist-toolbar [data-hotbar-key="search"] {
  min-width: 96px;
  flex: 1 1 120px;
}

/* 从右往左收:列 → 行模式 → 过滤。分组入口占第一行,这里不动。 */
@container (max-width: 620px) {
  .dsh-invest-watchlist-toolbar .is-columns-anchor {
    display: none;
  }
}

@container (max-width: 540px) {
  .dsh-invest-watchlist-toolbar .is-rowmode-anchor {
    display: none;
  }
}

@container (max-width: 460px) {
  .dsh-invest-watchlist-toolbar .is-filter-anchor {
    display: none;
  }
}

/* 弹层的定位锚:菜单/弹层跟着自己的图标走,不用算面板坐标。 */
.dsh-invest-watchlist-toolbar-anchor {
  position: relative;
  display: flex;
  flex: none;
}

.dsh-invest-watchlist-icon-button {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--wl-text-soft);
  background: transparent;
  border: 1px solid transparent;
  border-radius: 6px;
  font: inherit;
  cursor: pointer;
}

.dsh-invest-watchlist-icon-button:hover {
  color: var(--wl-text);
  background: var(--wl-bg-hover);
}

.dsh-invest-watchlist-icon-button:disabled {
  opacity: 0.55;
  cursor: default;
}

.dsh-invest-watchlist-icon-button.is-open {
  color: var(--wl-text);
  background: var(--wl-bg-hover);
  border-color: var(--wl-border);
}

.dsh-invest-watchlist-icon {
  width: 16px;
  height: 16px;
  display: block;
  flex: none;
}

.dsh-invest-watchlist-icon.is-spinning {
  animation: dsh-invest-watchlist-spin 0.9s linear infinite;
}

@keyframes dsh-invest-watchlist-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.dsh-invest-watchlist-toolbar .dsh-invest-watchlist-search {
  flex: 1 1 auto;
  min-width: 84px;
  height: 24px;
  padding: 2px 8px;
}

/*
 * 窄到连 placeholder 都放不下时(< 400px),placeholder 让位给这枚放大镜:
 * 输入框仍在、仍可聚焦,只是不再用一句话解释它是什么。
 */
.dsh-invest-watchlist-search-icon {
  display: none;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  color: var(--wl-text-mute);
}

/*
 * 分组下拉只在分组栏隐藏时出现(见文件末尾的容器查询)。默认隐藏:宽面板里
 * 分组栏已经回答了同一个问题。
 */
.dsh-invest-watchlist-group-select {
  display: none;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 104px;
  height: 24px;
  padding: 0 4px;
  color: var(--wl-text-soft);
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-border);
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
}

.dsh-invest-watchlist-title {
  font-weight: 600;
  white-space: nowrap;
}

.dsh-invest-watchlist-toolbar-anchor.is-group-anchor {
  order: -1;
}

.dsh-invest-watchlist-group-button {
  display: inline-flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
  height: 26px;
  max-width: 168px;
  padding: 0 8px;
  color: var(--wl-text);
  background: var(--wl-bg-soft);
  border: 1px solid transparent;
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.dsh-invest-watchlist-group-button:hover,
.dsh-invest-watchlist-group-button.is-open {
  border-color: var(--wl-border);
}

.dsh-invest-watchlist-group-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-watchlist-group-count {
  flex: none;
  color: var(--wl-text-mute);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-weight: 500;
}

.dsh-invest-watchlist-group-chevron {
  flex: none;
  color: var(--wl-text-mute);
  font-size: 11px;
}
.dsh-invest-watchlist-icon-button.is-filtered {
  color: var(--wl-accent);
}

.dsh-invest-watchlist-group-new {
  height: 28px;
  margin: 2px 4px;
  padding: 0 8px;
  color: var(--wl-text);
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-accent);
  border-radius: 5px;
  font: inherit;
  font-size: 12px;
}

.dsh-invest-watchlist-search {
  min-width: 96px;
  flex: 1 1 120px;
  padding: 5px 8px;
  color: var(--wl-text);
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-border);
  border-radius: 6px;
  font: inherit;
}

.dsh-invest-watchlist-search::placeholder {
  color: var(--wl-text-mute);
}

.dsh-invest-watchlist-button {
  padding: 4px 9px;
  color: var(--wl-text-soft);
  background: transparent;
  border: 1px solid var(--wl-border);
  border-radius: 6px;
  font: inherit;
  cursor: pointer;
}

.dsh-invest-watchlist-button:hover {
  color: var(--wl-text);
  border-color: var(--wl-accent);
}

.dsh-invest-watchlist-button:disabled {
  opacity: 0.5;
  cursor: default;
}

.dsh-invest-watchlist-button.is-primary {
  color: #fff;
  background: var(--wl-accent-strong);
  border-color: var(--wl-accent-strong);
  font-weight: 500;
}

.dsh-invest-watchlist-button.is-primary:hover {
  color: #fff;
  background: var(--wl-accent);
  border-color: var(--wl-accent);
}

/*
 * 破坏性动作:用宿主的 error 令牌,不用 --wl-up —— 后者在 .is-intl(绿涨红跌)下
 * 是绿色,一个「移除」按钮在那种配色里会长得像「确认上涨」。
 */
.dsh-invest-watchlist-button.is-danger {
  color: var(--dsw-alias-state-error-primary, #f6465d);
  border-color: var(--dsw-alias-state-error-primary, #f6465d);
}

.dsh-invest-watchlist-button.is-danger:hover {
  color: #fff;
  background: var(--dsw-alias-state-error-primary, #f6465d);
  border-color: var(--dsw-alias-state-error-primary, #f6465d);
}

.dsh-invest-watchlist-status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  color: var(--wl-text-mute);
  border-bottom: 1px solid var(--wl-border);
  font-size: 11px;
}

/*
 * 一行状态。用 block + inline 子节点而不是 flex:flex 容器上 text-overflow
 * 不生效,窄面板里会硬裁掉半个字符。单行 + 省略号是这里的全部要求。
 */
.dsh-invest-watchlist-meta {
  display: block;
  flex: none;
  height: 22px;
  padding: 0 10px;
  overflow: hidden;
  color: var(--wl-text-mute);
  border-bottom: 1px solid var(--wl-border);
  font-size: 11px;
  line-height: 22px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.dsh-invest-watchlist-meta-avg.is-up {
  color: var(--wl-up);
}

.dsh-invest-watchlist-meta-avg.is-down {
  color: var(--wl-down);
}

.dsh-invest-watchlist-meta-time {
  font-variant-numeric: tabular-nums;
}

/* 「行情比设置慢」只说事实，不用告警色：这是上游的真实节奏。 */
.dsh-invest-watchlist-meta-slow {
  color: var(--wl-text-soft, inherit);
  font-variant-numeric: tabular-nums;
}

.dsh-invest-watchlist-banner {
  margin: 6px 10px 0;
  padding: 6px 8px;
  color: var(--wl-text-soft);
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-border);
  border-radius: 6px;
}

.dsh-invest-watchlist-banner.is-warning {
  border-color: #d99a2b;
}

.dsh-invest-watchlist-error {
  padding: 16px 12px;
  color: var(--wl-text-soft);
}

.dsh-invest-watchlist-error-title {
  color: var(--wl-up);
  font-weight: 600;
  margin-bottom: 6px;
}

.dsh-invest-watchlist-content {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  width: 100%;
  min-height: 0;
}

.dsh-invest-watchlist-sidebar {
  width: 136px;
  flex: none;
  padding: 8px 6px;
  border-right: 1px solid var(--wl-border);
  overflow: auto;
}

.dsh-invest-watchlist-group {
  display: block;
  width: 100%;
  padding: 5px 7px;
  margin-bottom: 2px;
  color: var(--wl-text-soft);
  background: transparent;
  border: 0;
  border-radius: 6px;
  text-align: left;
  font: inherit;
  cursor: pointer;
}

.dsh-invest-watchlist-group.is-active {
  color: var(--wl-text);
  background: var(--wl-bg-hover);
}

.dsh-invest-watchlist-group.is-child {
  padding-left: 18px;
}

.dsh-invest-watchlist-group-meta {
  display: block;
  color: var(--wl-text-mute);
  font-size: 10px;
}

/*
 * 导航悬停浮层里的分组涨幅。浮层由核心导航条渲染，不在自选面板根里，拿不到根上
 * 的 --wl-up/--wl-down；这里直接用宿主状态令牌，方向由 data-dir 定，绿涨红跌时
 * is-intl 把两色对调。
 */
.dsh-invest-watchlist-nav-pct {
  flex: none;
  min-width: 52px;
  text-align: right;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
}

.dsh-invest-watchlist-nav-pct[data-dir='up'] {
  color: var(--dsw-alias-state-error-primary, #f6465d);
}

.dsh-invest-watchlist-nav-pct[data-dir='down'] {
  color: var(--dsw-alias-state-success-primary, #0ecb81);
}

.dsh-invest-watchlist-nav-pct.is-intl[data-dir='up'] {
  color: var(--dsw-alias-state-success-primary, #0ecb81);
}

.dsh-invest-watchlist-nav-pct.is-intl[data-dir='down'] {
  color: var(--dsw-alias-state-error-primary, #f6465d);
}

.dsh-invest-watchlist-main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.dsh-invest-watchlist-table {
  flex: 1 1 auto;
  min-width: 0;
  width: 100%;
  min-height: 120px;
  /* 列放不下时横向滚动,而不是裁掉数字。 */
  overflow: auto;
  /*
   * 横向滚动条是可达性的一部分:列多时它必须看得见、抓得住,但 15px 的默认高度
   * 会吃掉一行。9px 是「能抓住」与「不抢空间」的折中,颜色取自面板边框。
   */
  scrollbar-width: thin;
  scrollbar-color: var(--wl-border) transparent;
}

.dsh-invest-watchlist-table::-webkit-scrollbar {
  width: 9px;
  height: 9px;
}

.dsh-invest-watchlist-table::-webkit-scrollbar-thumb {
  background: var(--wl-border);
  border-radius: 5px;
}

.dsh-invest-watchlist-table::-webkit-scrollbar-track {
  background: transparent;
}

.dsh-invest-watchlist-grid {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 120px;
}

.dsh-invest-watchlist-grid-sticky-section {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  padding: 0 8px;
  background: var(--wl-surface-soft);
  color: var(--wl-text-mute);
  font-size: 11px;
  font-weight: 600;
  border-bottom: 1px solid var(--wl-border);
  pointer-events: none;
}

.dsh-invest-watchlist-section-head {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 100%;
  color: var(--wl-text-mute);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  white-space: nowrap;
}

.dsh-invest-watchlist-section-count {
  color: var(--wl-text-mute);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0;
}

.dsh-invest-watchlist-name {
  display: flex;
  align-items: center;
  gap: 5px;
  font-family: var(--dsw-alias-font-family-base, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.15;
  color: var(--wl-text);
}

/*
 * 每行的状态点:状态列被宽度裁掉时,过期/延迟行仍要与实时行区分开。颜色只表达
 * 状态,不表达涨跌;title/aria-label 由 Grid 的 name formatter 写成状态词。
 */
.dsh-invest-watchlist-row-status {
  flex: none;
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--wl-text-mute, #8a8f98);
}

.dsh-invest-watchlist-row-status.is-live {
  background: #0ecb81;
}

.dsh-invest-watchlist-row-status.is-delayed {
  background: #d99a2b;
}

.dsh-invest-watchlist-row-status.is-stale {
  background: #f6465d;
}

.dsh-invest-watchlist-row-status.is-simulated {
  background: #a78bfa;
}

.dsh-invest-watchlist-code {
  margin-top: 1px;
  color: var(--wl-text-mute);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  letter-spacing: 0.2px;
  line-height: 1.15;
}

.dsh-invest-watchlist-symbol {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-watchlist-symbol-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.dsh-invest-watchlist-symbol .dsh-invest-watchlist-name {
  display: block;
  font-family: var(--dsw-alias-font-family-base, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.15;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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
  font-family: var(--dsw-alias-font-family-base, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif);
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

.dsh-invest-watchlist-empty {
  padding: 24px 12px;
  color: var(--wl-text-mute);
  text-align: center;
}

.dsh-invest-watchlist-empty-action {
  display: inline-block;
  margin-top: 10px;
  padding: 6px 12px;
  border: 1px solid var(--wl-border);
  border-radius: 8px;
  background: transparent;
  color: var(--wl-text);
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-watchlist-empty-action:hover {
  background: var(--wl-hover);
}


.dsh-invest-watchlist-detail {
  flex: none;
  max-height: 46%;
  min-height: 96px;
  overflow: auto;
  border-top: 1px solid var(--wl-border);
  padding: 6px 10px 10px;
}

.dsh-invest-watchlist-detail-empty {
  color: var(--wl-text-mute);
  padding: 10px 0;
}

.dsh-invest-watchlist-detail-tabs {
  display: flex;
  gap: 4px;
  margin-bottom: 6px;
}

.dsh-invest-watchlist-detail-tab {
  padding: 3px 8px;
  color: var(--wl-text-mute);
  background: transparent;
  border: 0;
  border-bottom: 2px solid transparent;
  font: inherit;
  cursor: pointer;
}

.dsh-invest-watchlist-detail-tab.is-active {
  color: var(--wl-text);
  border-bottom-color: var(--wl-accent);
}

.dsh-invest-watchlist-detail-title {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 4px;
}

.dsh-invest-watchlist-detail-name {
  font-weight: 600;
}

/*
 * 详情 · 概览。旧的五档盘口是**编出来的**数据,已经连同它的 book-* 规则一起删掉:
 * 一段没有标价的深度图比空白更危险 —— 它看起来像交易所的盘口。
 */
.dsh-invest-watchlist-detail-identity {
  color: var(--wl-text-mute);
  font-size: 11px;
}

.dsh-invest-watchlist-detail-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dsh-invest-watchlist-detail-venue {
  display: inline-block;
  padding: 1px 6px;
  color: var(--wl-text-mute);
  border: 1px solid var(--wl-border);
  border-radius: 4px;
  font-size: 10px;
  letter-spacing: 0.04em;
}

.dsh-invest-watchlist-detail-quote {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.dsh-invest-watchlist-detail-price {
  font-size: 20px;
  font-weight: 600;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-watchlist-detail-change {
  font-variant-numeric: tabular-nums;
}

.dsh-invest-watchlist-detail-price.is-up,
.dsh-invest-watchlist-detail-change.is-up {
  color: var(--wl-up);
}

.dsh-invest-watchlist-detail-price.is-down,
.dsh-invest-watchlist-detail-change.is-down {
  color: var(--wl-down);
}

.dsh-invest-watchlist-detail-rows {
  margin-top: 4px;
}

.dsh-invest-watchlist-detail-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  line-height: 1.7;
}

/* 行标签与 .hint 同字号/同色,但不带那 4px 上边距(行距已经给过了)。 */
.dsh-invest-watchlist-detail-label {
  color: var(--wl-text-mute);
  font-size: 11px;
}

.dsh-invest-watchlist-detail-value {
  font-variant-numeric: tabular-nums;
}

.dsh-invest-watchlist-spark {
  width: 100%;
  height: 72px;
  display: block;
}

.dsh-invest-watchlist-hint {
  color: var(--wl-text-mute);
  font-size: 11px;
  margin-top: 4px;
}

/*
 * 列弹层。portal 到 body(见 surface 的定位 effect),所以是 fixed,位置由 JS 给;
 * 留在工具栏里会被工具栏的 overflow: hidden 裁掉 —— 那条规则是窄屏收起图标的
 * 手段,不能为弹层去掉。卡片 portal 出去后继承不到面板根的 --wl-* 令牌,自己挂一份。
 */
.dsh-invest-watchlist-columns {
  --wl-up: #f6465d;
  --wl-down: #0ecb81;
  --wl-flat: var(--dsw-alias-label-tertiary, #8a8f98);
  --wl-border: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --wl-bg: var(--dsw-alias-bg-base, transparent);
  --wl-bg-soft: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.06));
  --wl-bg-hover: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  --wl-text: var(--dsw-alias-label-primary, #e6e8eb);
  --wl-text-soft: var(--dsw-alias-label-secondary, #a8adb5);
  --wl-text-mute: var(--dsw-alias-label-tertiary, #8a8f98);
  --wl-accent: #4d8dff;
  position: fixed;
  z-index: 1100;
  /*
   * 一行一列:勾选框 + 名称 + 宽度 + 上/下。220px 是这五件东西加得下的宽度 ——
   * 再宽会在 360px 的面板里溢出,再窄名称就被裁成省略号,而名称是这一行的主键。
   */
  width: 220px;
  max-height: 340px;
  overflow: auto;
  padding: 6px;
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-border);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
}

/* 一行一列:勾选框 · 名称 · 宽度 · 上移 · 下移(排序已移到表头,不再占一行)。 */
.dsh-invest-watchlist-check {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr) 48px 24px 24px;
  align-items: center;
  gap: 6px;
  padding: 3px 4px;
  color: var(--wl-text-soft);
  font-size: 12px;
}

.dsh-invest-watchlist-check-label {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.dsh-invest-watchlist-columns .dsh-invest-watchlist-icon-button {
  width: 20px;
  height: 20px;
  font-size: 10px;
}

.dsh-invest-watchlist-columns .dsh-invest-watchlist-icon {
  width: 14px;
  height: 14px;
}

.dsh-invest-watchlist-width {
  width: 100%;
  min-width: 0;
  height: 22px;
  padding: 0 3px;
  color: var(--wl-text-soft);
  background: var(--wl-bg-hover);
  border: 1px solid var(--wl-border);
  border-radius: 4px;
  font: inherit;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

/*
 * 移除确认:覆盖在面板内的一块半透明幕布 + 一个小弹层。根是 position: relative,
 * 所以 absolute 就够 —— 不用 fixed(容器查询的根会变成 fixed 的包含块)。
 */
.dsh-invest-watchlist-confirm {
  position: absolute;
  inset: 0;
  z-index: 70;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  background: rgba(0, 0, 0, 0.32);
}

.dsh-invest-watchlist-confirm-box {
  width: min(280px, 100%);
  padding: 12px;
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-border);
  border-radius: 8px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.36);
}

.dsh-invest-watchlist-confirm-title {
  margin-bottom: 10px;
  color: var(--wl-text);
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.dsh-invest-watchlist-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.dsh-invest-watchlist-toast {
  position: absolute;
  right: 12px;
  bottom: 52px;
  z-index: 55;
  max-width: 70%;
  padding: 6px 10px;
  color: var(--wl-text);
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-border);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
  font-size: 12px;
}

.dsh-invest-watchlist-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  color: var(--wl-text-mute);
  border-top: 1px solid var(--wl-border);
  font-size: 11px;
}

.dsh-invest-watchlist-footer a {
  color: inherit;
}

/*
 * 分组栏与分组下拉是**同一个**判断的两面:一个容器查询同时决定谁出现。分成两处
 * (或用表格视口宽度去推)会让两者同时出现或同时消失。
 */
@container (max-width: 559px) {
  .dsh-invest-watchlist-sidebar {
    display: none;
  }

  .dsh-invest-watchlist-group-select {
    display: block;
  }

  .dsh-invest-watchlist-detail {
    max-height: 58%;
  }

  /* 窄屏把整行让给「上次更新/失败原因 + 刷新」，分组身份已经由页签说明。 */
  .dsh-invest-watchlist-meta.is-dynamic .dsh-invest-watchlist-dynamic-inline-title,
  .dsh-invest-watchlist-meta.is-dynamic .dsh-invest-watchlist-meta-stats {
    display: none;
  }
}

/*
 * 更窄(< 400px):工具栏已经放不下「搜索代码 / 名称」这句话。占位文字让位给
 * 放大镜,下拉收窄 —— 搜索仍然是第一个可聚焦的控件,只是不再用一行字占地方。
 */
@container (max-width: 399px) {
  .dsh-invest-watchlist-root .dsh-invest-watchlist-search-icon {
    display: inline-flex;
  }

  .dsh-invest-watchlist-root .dsh-invest-watchlist-toolbar .dsh-invest-watchlist-search {
    flex: 1 1 40px;
  }

  .dsh-invest-watchlist-root .dsh-invest-watchlist-toolbar .dsh-invest-watchlist-search::placeholder {
    color: transparent;
  }

  .dsh-invest-watchlist-group-select {
    max-width: 72px;
  }
}

/* 只给读屏看的文本(刷新状态):不占位、不可见,但仍然是 live region 的内容。 */
.dsh-invest-watchlist-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/*
 * 键盘可见的焦点环:宿主没有全局焦点样式,不给的话 Tab 走一遍看不出在哪。
 * 网格本身(而不是单元格)是这里的焦点面:单元格的焦点框见上面的覆盖 —— 鼠标点过
 * 的数字不该一直挂着蓝框。
 */
.dsh-invest-watchlist-button:focus-visible,
.dsh-invest-watchlist-icon-button:focus-visible,
.dsh-invest-watchlist-group:focus-visible,
.dsh-invest-watchlist-detail-tab:focus-visible,
.dsh-invest-watchlist-search:focus-visible,
.dsh-invest-watchlist-group-select:focus-visible,
.dsh-invest-watchlist-width:focus-visible,
.dsh-invest-watchlist-check input:focus-visible,
.dsh-invest-watchlist-grid:focus-visible {
  outline: 2px solid var(--wl-accent);
  outline-offset: -1px;
}

/*
 * 表格设置弹层:模态层(portal / 遮罩 / Esc / 焦点归还)由宿主 Modal 提供,
 * 这颗类落在它的卡片上,只把卡片改成双栏尺寸。
 * 卡片 portal 到 body,拿不到面板根的自定义属性,所以令牌自己挂一份。
 */
.dsh-invest-watchlist-settings {
  --wl-up: #f6465d;
  --wl-down: #0ecb81;
  --wl-flat: var(--dsw-alias-label-tertiary, #8a8f98);
  --wl-border: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --wl-bg: var(--dsw-alias-bg-base, transparent);
  --wl-bg-soft: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.06));
  --wl-bg-hover: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  --wl-text: var(--dsw-alias-label-primary, #e6e8eb);
  --wl-text-soft: var(--dsw-alias-label-secondary, #a8adb5);
  --wl-text-mute: var(--dsw-alias-label-tertiary, #8a8f98);
  --wl-surface: var(--wl-bg);
  --wl-accent: #4d8dff;
  --wl-accent-strong: #3b6fe0;
  --wl-live: var(--dsw-alias-state-success-primary, #0ecb81);
  --wl-warn: var(--dsw-alias-state-warn-primary, #d99a2b);
  /* 窄屏改版看的是卡片自己有多宽(Modal 的宽度跟着视口走,但只认这一层)。 */
  container: dsh-invest-watchlist-settings / inline-size;
  display: flex;
  flex-direction: row;
  gap: 0;
  width: min(1040px, 100%);
  height: min(700px, 100%);
  max-height: 100%;
  min-height: 0;
  padding: 0;
  overflow: hidden;
  color: var(--wl-text);
}

/*
 * 宿主的 .dialog 也是单类选择器,而 UI primitives 的样式可能晚于本插件的
 * 样式注入(桌面端升级后出现过)。同权重时后注入的 380px 会盖掉这里的宽度,
 * 表格设置就缩成宿主默认小弹窗。重复一次类名抬高权重,和大分组/运行详情
 * 两个卡片保持一致。
 */
.dsh-invest-watchlist-settings.dsh-invest-watchlist-settings {
  width: min(1040px, 100%);
  height: min(700px, 100%);
  max-height: 100%;
  padding: 0;
}

/* 宿主卡片的唯一子节点:把左栏与右侧正文排成一行。 */
.dsh-invest-watchlist-settings-frame {
  display: flex;
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  min-height: 0;
}

.dsh-invest-watchlist-settings-nav {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 4px;
  width: 210px;
  padding: 20px 12px;
  background: color-mix(in srgb, var(--wl-text) 4%, var(--wl-bg-soft));
  border-right: 1px solid var(--wl-border);
}

.dsh-invest-watchlist-settings-brand {
  margin: 0 8px 16px;
  font-size: 17px;
  font-weight: 700;
}

/* 分区按钮组:宽屏竖排,窄屏由容器查询改成一行可横滚的页签。 */
.dsh-invest-watchlist-settings-tabs {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
}

.dsh-invest-watchlist-settings-tab {
  padding: 9px 12px;
  color: var(--wl-text-soft);
  background: transparent;
  border: 0;
  border-radius: 7px;
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-watchlist-settings-tab:hover {
  color: var(--wl-text);
  background: var(--wl-bg-hover);
}

.dsh-invest-watchlist-settings-tab.is-active {
  color: var(--wl-text);
  background: var(--wl-bg-hover);
  font-weight: 600;
}

.dsh-invest-watchlist-settings-body {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  padding: 22px 26px 26px;
  overflow: auto;
}

.dsh-invest-watchlist-settings-close {
  position: absolute;
  top: 14px;
  right: 16px;
  width: 26px;
  height: 26px;
  color: var(--wl-text-soft);
  background: transparent;
  border: 0;
  border-radius: 6px;
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}

.dsh-invest-watchlist-settings-close:hover {
  color: var(--wl-text);
  background: var(--wl-bg-hover);
}

.dsh-invest-watchlist-settings-heading.has-action {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.dsh-invest-watchlist-settings-heading.has-action .dsh-invest-watchlist-settings-reset {
  flex: none;
  margin-top: 0;
  white-space: nowrap;
}

/* 标题右侧的动作组:两个导入入口并排,间距由这里给。 */
.dsh-invest-watchlist-settings-actions {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
  margin-left: auto;
}

.dsh-invest-watchlist-settings-heading h3 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
}

.dsh-invest-watchlist-settings-heading span {
  display: block;
  margin-top: 3px;
  color: var(--wl-text-mute);
  font-size: 12px;
}

.dsh-invest-watchlist-settings-preview {
  margin: 16px 0 22px;
  overflow: hidden;
  background: var(--wl-bg);
  border: 1px solid var(--wl-border);
  border-radius: 8px;
}

.dsh-invest-watchlist-settings-preview-row {
  display: flex;
  gap: 10px;
  padding: 7px 12px;
  border-bottom: 1px solid var(--wl-border);
  font-size: 11px;
}

.dsh-invest-watchlist-settings-preview-row:last-child {
  border-bottom: 0;
}

.dsh-invest-watchlist-settings-preview-row.is-head {
  color: var(--wl-text-mute);
  background: var(--wl-bg-soft);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.dsh-invest-watchlist-settings-preview-row span {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  text-align: right;
}

.dsh-invest-watchlist-settings-preview-row span.is-left,
.dsh-invest-watchlist-settings-preview-row span:first-child {
  text-align: left;
}

.dsh-invest-watchlist-settings-columns {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 26px;
}

.dsh-invest-watchlist-settings-columns h4,
.dsh-invest-watchlist-settings-section h4 {
  margin: 0 0 8px;
  color: var(--wl-text-mute);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

/*
 * 双栏只在卡片真放得下两列(每列 ≥ 300px)时出现:900px 卡片的正文约 640px,
 * 两列各 300px 已经是下限;再窄就换成单列,控件不会挤成一行图标。
 */
@container dsh-invest-watchlist-settings (max-width: 820px) {
  .dsh-invest-watchlist-settings-columns {
    grid-template-columns: 1fr;
    gap: 18px;
  }
}

/*
 * 卡片窄到放不下 210px 左栏(手机):标题留在最上面,分区改成一行可横滚的
 * 页签,正文吃满剩余高度。查的是卡片宽度,不是视口 —— Modal 的宽度跟着视口走。
 * 放在 .dsh-invest-watchlist-settings-columns 之后:同优先级时靠源码顺序改掉那里的两栏。
 */
@container dsh-invest-watchlist-settings (max-width: 640px) {
  .dsh-invest-watchlist-settings-frame {
    flex-direction: column;
  }

  .dsh-invest-watchlist-settings-nav {
    width: auto;
    gap: 8px;
    padding: 12px 14px 8px;
    border-right: 0;
    border-bottom: 1px solid var(--wl-border);
  }

  .dsh-invest-watchlist-settings-brand {
    margin: 0;
  }

  .dsh-invest-watchlist-settings-tabs {
    flex: none;
    flex-direction: row;
    gap: 4px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .dsh-invest-watchlist-settings-tabs::-webkit-scrollbar {
    display: none;
  }

  .dsh-invest-watchlist-settings-tab {
    flex: none;
    white-space: nowrap;
  }

  .dsh-invest-watchlist-settings-body {
    padding: 16px 14px 18px;
  }

  /* 关闭按钮压在正文右上角:标题行让开它,否则「重置列」会被盖住一半。 */
  .dsh-invest-watchlist-settings-heading {
    padding-right: 30px;
  }

  .dsh-invest-watchlist-settings-columns {
    grid-template-columns: 1fr;
    gap: 18px;
  }
}

.dsh-invest-watchlist-settings-column {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  padding: 3px 8px;
  border-bottom: 1px solid var(--wl-border);
}

.dsh-invest-watchlist-settings-grip {
  color: var(--wl-text-mute);
  cursor: grab;
}

.dsh-invest-watchlist-settings-lock {
  width: 13px;
  font-size: 10px;
  text-align: center;
  opacity: 0.65;
}

.dsh-invest-watchlist-settings-column-name {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-watchlist-settings-column-tag {
  flex: none;
  padding: 2px 6px;
  color: var(--wl-text-mute);
  background: var(--wl-bg-soft);
  border-radius: 4px;
  font-size: 10px;
  line-height: 1.4;
  white-space: nowrap;
}

.dsh-invest-watchlist-settings-column-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 1px;
}

@container dsh-invest-watchlist-settings (max-width: 520px) {
  .dsh-invest-watchlist-settings-column-tag {
    display: none;
  }
}

.dsh-invest-watchlist-settings-column-group h5 {
  margin: 12px 0 4px;
  color: var(--wl-text-mute);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.07em;
  text-transform: uppercase;
}

.dsh-invest-watchlist-settings-column.is-add {
  cursor: pointer;
}

.dsh-invest-watchlist-settings-column-check {
  flex: none;
  color: var(--wl-accent);
  font-size: 13px;
}

.dsh-invest-watchlist-settings-hint {
  margin: 8px 0 0;
  color: var(--wl-text-mute);
  font-size: 11px;
}

.dsh-invest-watchlist-settings-hint.is-error {
  color: var(--dsw-alias-state-error-primary, #f6465d);
}

.dsh-invest-watchlist-settings-toggle small {
  display: block;
  margin-top: 2px;
  color: var(--wl-text-mute);
  font-size: 11px;
}

.dsh-invest-watchlist-settings-toggle.is-locked {
  color: var(--wl-text-mute);
}

.dsh-invest-watchlist-settings-toggle.is-locked > svg {
  flex: none;
}

/*
 * 不可用的开关(今天的数据源给不出这一列):整行变次要色,勾选框保留在原位 ——
 * 移除会让「暂时不可用」和「没有这个设置」看起来一样。
 */
.dsh-invest-watchlist-settings-toggle.is-disabled {
  color: var(--wl-text-mute);
}

.dsh-invest-watchlist-settings-toggle input:disabled {
  cursor: not-allowed;
}

/* 开关后面的一行注解(为什么不可用 / 需要先开哪一项)。 */
.dsh-invest-watchlist-settings-note {
  margin: 4px 0 0;
  padding-bottom: 8px;
  color: var(--wl-text-mute);
  font-size: 11px;
}

/*
 * 导入结果:在设置弹层里、遮罩之上。成功与失败共用这一条 —— 结果由文字说明,
 * 不靠颜色(单色 / 色弱环境里颜色不携带信息)。
 */
.dsh-invest-watchlist-settings-import-result {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 8px;
}

.dsh-invest-watchlist-settings-import-result > .dsh-invest-watchlist-settings-import-notice {
  flex: 1 1 auto;
  margin: 0;
}

.dsh-invest-watchlist-settings-import-result > .dsh-invest-watchlist-settings-reset {
  flex: 0 0 auto;
  margin-top: 0;
}

.dsh-invest-watchlist-settings-import-notice {
  margin: 8px 0 0;
  padding: 6px 8px;
  color: var(--wl-text);
  background: var(--wl-surface-soft);
  border: 1px solid var(--wl-border);
  border-radius: 6px;
  font-size: 11px;
}

.dsh-invest-watchlist-settings-reset {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-top: 10px;
  padding: 6px 10px;
  color: var(--wl-text-soft);
  background: transparent;
  border: 1px solid var(--wl-border);
  border-radius: 6px;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-watchlist-settings-search {
  width: 100%;
  height: 30px;
  margin-bottom: 8px;
  padding: 0 9px;
  color: var(--wl-text);
  background: var(--wl-bg);
  border: 1px solid var(--wl-border);
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
}

.dsh-invest-watchlist-settings-empty {
  color: var(--wl-text-mute);
  font-size: 12px;
}

.dsh-invest-watchlist-settings-section {
  margin-top: 8px;
  padding: 12px 14px;
  border: 1px solid var(--wl-border);
  border-radius: 8px;
}

.dsh-invest-watchlist-settings-field {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 0;
  border-bottom: 1px solid var(--wl-border);
  font-size: 13px;
}

.dsh-invest-watchlist-settings-field:last-child {
  border-bottom: 0;
}

.dsh-invest-watchlist-settings-segment {
  display: inline-flex;
  padding: 2px;
  background: var(--wl-bg);
  border: 1px solid var(--wl-border);
  border-radius: 7px;
}

.dsh-invest-watchlist-settings-segment button {
  padding: 5px 12px;
  color: var(--wl-text-soft);
  background: transparent;
  border: 0;
  border-radius: 5px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-watchlist-settings-segment button.is-active {
  color: var(--wl-text);
  background: var(--wl-bg-hover);
  font-weight: 600;
}

.dsh-invest-watchlist-settings-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 0;
  border-bottom: 1px solid var(--wl-border);
  font-size: 13px;
}

.dsh-invest-watchlist-settings-toggle:last-child {
  border-bottom: 0;
}

/*
 * 工具栏预览:一行控件缩略。用与真实工具栏同一份键序画,只换字号与省略号 ——
 * 它回答「这行现在长什么样」,不改任何东西。
 */
.dsh-invest-watchlist-settings-hotbar-preview {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px;
  background: var(--wl-bg);
  border: 1px solid var(--wl-border);
  border-radius: 7px;
}

.dsh-invest-watchlist-settings-hotbar-chip {
  max-width: 140px;
  padding: 4px 8px;
  overflow: hidden;
  color: var(--wl-text-soft);
  background: var(--wl-bg-hover);
  border-radius: 5px;
  font-size: 11px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* 隐藏的控件仍在顺序里:预览只是把它压暗,不假装它不存在。 */
.dsh-invest-watchlist-settings-hotbar-chip.is-off {
  color: var(--wl-text-mute);
  background: transparent;
  border: 1px dashed var(--wl-border);
  text-decoration: line-through;
}

.dsh-invest-watchlist-settings-hotbar-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  padding: 3px 8px;
  border-bottom: 1px solid var(--wl-border);
}

.dsh-invest-watchlist-settings-hotbar-row.is-dragging {
  opacity: 0.55;
}

.dsh-invest-watchlist-settings-hotbar-label {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  cursor: pointer;
}

.dsh-invest-watchlist-settings-hotbar-row:focus-visible {
  outline: 1px solid var(--wl-accent);
  outline-offset: -1px;
}

.dsh-invest-watchlist-settings-watchlists {
  border: 1px solid var(--wl-border);
  border-radius: 8px;
}

.dsh-invest-watchlist-settings-watchlist {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--wl-border);
  font-size: 13px;
}

.dsh-invest-watchlist-settings-watchlist:last-child {
  border-bottom: 0;
}

.dsh-invest-watchlist-settings-watchlist.is-draggable {
  cursor: grab;
}

.dsh-invest-watchlist-settings-watchlist.is-dragging {
  opacity: 0.55;
}

.dsh-invest-watchlist-settings-watchlist:focus-visible {
  outline: 1px solid var(--wl-accent);
  outline-offset: -1px;
}

.dsh-invest-watchlist-settings-count {
  flex: none;
  color: var(--wl-text-mute);
  font-variant-numeric: tabular-nums;
}

.dsh-invest-watchlist-settings-select {
  height: 30px;
  padding: 0 8px;
  color: var(--wl-text);
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-border);
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
}

.dsh-invest-watchlist-settings-new-group {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}

.dsh-invest-watchlist-settings-new-group .dsh-invest-watchlist-settings-search {
  margin: 0;
}

/* 本地呈现开关 */
.dsh-invest-watchlist-root.is-monochrome-icons .dsh-invest-watchlist-asset-icon {
  filter: grayscale(1);
  opacity: 0.8;
}

.dsh-invest-watchlist-root.is-hide-icons .dsh-invest-watchlist-asset-icon {
  display: none;
}

.dsh-invest-watchlist-root.hotbar-no-group .is-group-anchor,
.dsh-invest-watchlist-root.hotbar-no-group .dsh-invest-watchlist-group-tabs,
.dsh-invest-watchlist-root.hotbar-no-search .is-search,
.dsh-invest-watchlist-root.hotbar-no-filter .is-filter-anchor,
.dsh-invest-watchlist-root.hotbar-no-rowmode .is-rowmode-anchor,
.dsh-invest-watchlist-root.hotbar-no-columns .is-columns-anchor,
.dsh-invest-watchlist-root.hotbar-no-more .is-more-anchor {
  display: none !important;
}

/*
 * 汇总行:表格下方、详情上方的一行合计。固定高度而不是弹性:它不该和表格抢
 * 滚动空间,也不该在行数变化时让下方的详情抖动。
 */
.dsh-invest-watchlist-summary-inline.is-candle-colors {
  --wl-up: var(--dsw-alias-state-success-primary, #0ecb81);
  --wl-down: var(--dsw-alias-state-error-primary, #f6465d);
}

.dsh-invest-watchlist-summary-inline {
  display: inline-flex;
  align-items: baseline;
  gap: 12px;
  vertical-align: baseline;
}

.dsh-invest-watchlist-summary-inline .dsh-invest-watchlist-summary-count {
  margin-right: 0;
}

.dsh-invest-watchlist-summary {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
  height: 28px;
  padding: 0 10px;
  color: var(--wl-text-soft);
  border-bottom: 1px solid var(--wl-border);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

/* 只数靠左,数值靠右:同一个数字在折行时不会被拆成两段。 */
.dsh-invest-watchlist-summary-count {
  margin-right: auto;
  color: var(--wl-text-mute);
  white-space: nowrap;
}

.dsh-invest-watchlist-summary-pct.is-up {
  color: var(--wl-up);
}

.dsh-invest-watchlist-summary-pct.is-down {
  color: var(--wl-down);
}

.dsh-invest-watchlist-summary-amount {
  color: var(--wl-text);
}


/* 批量加入自选 */
.dsh-invest-watchlist-batch {
  display: flex;
  flex-direction: column;
  width: min(560px, calc(100vw - 48px));
  height: auto;
  max-height: min(560px, calc(100vh - 48px));
  padding: 20px 22px;
}

.dsh-invest-watchlist-batch-head {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-right: 28px;
}

.dsh-invest-watchlist-batch-head h3 {
  margin: 0;
  font-size: 17px;
  font-weight: 650;
}

.dsh-invest-watchlist-batch-hint {
  margin: 6px 0 12px;
  color: var(--wl-text-mute);
  font-size: 12px;
}

.dsh-invest-watchlist-batch-input {
  width: 100%;
  min-height: 116px;
  padding: 10px 12px;
  color: var(--wl-text);
  background: var(--wl-bg);
  border: 1px solid var(--wl-border);
  border-radius: 8px;
  font: inherit;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.6;
  resize: vertical;
}

.dsh-invest-watchlist-batch-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: 10px;
  color: var(--wl-text-soft);
  font-size: 12px;
}

.dsh-invest-watchlist-batch-meta label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.dsh-invest-watchlist-batch-meta select {
  height: 26px;
  padding: 0 6px;
  color: var(--wl-text);
  background: var(--wl-bg);
  border: 1px solid var(--wl-border);
  border-radius: 5px;
  font: inherit;
  font-size: 12px;
}

.dsh-invest-watchlist-batch-preview {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 110px;
  margin-top: 10px;
  overflow: auto;
}

.dsh-invest-watchlist-batch-chip {
  padding: 3px 7px;
  color: var(--wl-text-soft);
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-border);
  border-radius: 999px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
}

.dsh-invest-watchlist-batch-chip.is-duplicate {
  opacity: 0.45;
  text-decoration: line-through;
}

.dsh-invest-watchlist-batch-empty {
  color: var(--wl-text-mute);
  font-size: 12px;
}

.dsh-invest-watchlist-batch-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}


/* 动态分组:宿主 Modal 卡片。正文交给 content 区滚动,页脚固定。 */
.dsh-invest-watchlist-dynamic.dsh-invest-watchlist-dynamic {
  width: min(680px, 100%);
  max-height: min(820px, 100%);
  gap: 14px;
  padding-bottom: 16px;
  overflow: hidden;
  color: var(--wl-text);
}

.dsh-invest-watchlist-dynamic-content {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
}

.dsh-invest-watchlist-dynamic-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
  container-type: inline-size;
}

/* 窄屏：同一份表单画在核心页面栈的整页里。 */
.dsh-invest-watchlist-dynamic-page {
  display: flex;
  flex-direction: column;
  min-height: 100%;
  color: var(--wl-text);
}

.dsh-invest-watchlist-dynamic-page-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  padding: 16px 16px max(20px, env(safe-area-inset-bottom));
}

.dsh-invest-watchlist-dynamic-page-actions {
  position: sticky;
  bottom: 0;
  display: flex;
  margin: auto -16px 0;
  padding: 10px 16px max(4px, env(safe-area-inset-bottom));
  background: var(--wl-bg);
  border-top: 1px solid var(--wl-border);
}

.dsh-invest-watchlist-dynamic-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.dsh-invest-watchlist-dynamic-label {
  color: var(--wl-text-soft);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
}

.dsh-invest-watchlist-dynamic-field input[type='text'],
.dsh-invest-watchlist-dynamic-field input:not([type]),
.dsh-invest-watchlist-dynamic-field textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 10px;
  color: var(--wl-text);
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-border);
  border-radius: 8px;
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  resize: vertical;
}

.dsh-invest-watchlist-dynamic-field textarea {
  min-height: 96px;
  resize: none;
}

.dsh-invest-watchlist-dynamic-field input:focus-visible,
.dsh-invest-watchlist-dynamic-field textarea:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--wl-accent) 55%, transparent);
  outline-offset: -1px;
  border-color: var(--wl-accent);
}

.dsh-invest-watchlist-dynamic-field input:disabled,
.dsh-invest-watchlist-dynamic-field textarea:disabled {
  opacity: 0.6;
  cursor: default;
}

/* 名称与问句同一列,名称是可选的一行,不再单独占一块。 */
.dsh-invest-watchlist-dynamic-name {
  flex-direction: row;
  align-items: center;
  gap: 12px;
}

.dsh-invest-watchlist-dynamic-name .dsh-invest-watchlist-dynamic-label {
  flex: none;
}

.dsh-invest-watchlist-dynamic-name input:not([type]) {
  flex: 1 1 auto;
  width: auto;
  padding: 6px 9px;
}

.dsh-invest-watchlist-dynamic-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.dsh-invest-watchlist-dynamic-chips-label {
  color: var(--wl-text-mute);
  font-size: 10.5px;
}

.dsh-invest-watchlist-dynamic-chips button {
  padding: 3px 8px;
  color: var(--wl-text-soft);
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-border);
  border-radius: 999px;
  font: inherit;
  font-size: 11px;
  line-height: 1.4;
  cursor: pointer;
  transition: color 120ms ease, border-color 120ms ease, background-color 120ms ease;
}

.dsh-invest-watchlist-dynamic-chips button:hover {
  color: var(--wl-text);
  border-color: color-mix(in srgb, var(--wl-accent) 45%, var(--wl-border));
  background: var(--wl-bg-hover);
}

.dsh-invest-watchlist-dynamic-chips button:disabled {
  opacity: 0.5;
  cursor: default;
}

/*
 * 窄档(页面栈整页与窄 Modal):问句压到四行,示例横滑一行。
 */
@container (max-width: 520px) {
  .dsh-invest-watchlist-dynamic-field textarea {
    height: 96px;
    min-height: 96px;
    resize: none;
  }

  .dsh-invest-watchlist-dynamic-chips {
    flex-wrap: nowrap;
    overflow-x: auto;
    padding-bottom: 2px;
    scrollbar-width: none;
  }

  .dsh-invest-watchlist-dynamic-chips::-webkit-scrollbar {
    display: none;
  }

  .dsh-invest-watchlist-dynamic-chips button {
    flex: none;
    white-space: nowrap;
  }

  .dsh-invest-watchlist-dynamic-chips-label {
    display: none;
  }

  .dsh-invest-watchlist-dynamic-field,
  .dsh-invest-watchlist-dynamic-run {
    scroll-margin-bottom: 96px;
  }
}

/* 运行方式：模型一行,标签和控件对齐在同一条竖线上。 */
.dsh-invest-watchlist-dynamic-run {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-border);
  border-radius: 10px;
}

.dsh-invest-watchlist-dynamic-run-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-watchlist-dynamic-run-label {
  flex: none;
  width: 76px;
  color: var(--wl-text-soft);
  font-size: 12px;
  white-space: nowrap;
}

.dsh-invest-watchlist-dynamic-select-anchor {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
}

.dsh-invest-watchlist-dynamic-select {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 8px;
  min-width: 0;
  height: 32px;
  padding: 0 9px;
  color: var(--wl-text);
  background: var(--wl-bg);
  border: 1px solid var(--wl-border);
  border-radius: 8px;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: border-color 120ms ease;
}

.dsh-invest-watchlist-dynamic-select:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--wl-accent) 45%, var(--wl-border));
}

.dsh-invest-watchlist-dynamic-select:disabled {
  color: var(--wl-text-mute);
  opacity: 0.65;
  cursor: default;
}

.dsh-invest-watchlist-dynamic-select:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--wl-accent) 55%, transparent);
  outline-offset: 1px;
}

.dsh-invest-watchlist-dynamic-select-value {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-watchlist-dynamic-select svg {
  flex: none;
  color: var(--wl-text-mute);
}

/* 页脚:左边是状态/错误,右边是动作;状态始终可见,不用滚到底才看得到。 */
.dsh-invest-watchlist-dynamic-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  width: 100%;
}

.dsh-invest-watchlist-dynamic-actions-copy {
  flex: 1 1 220px;
  min-width: 0;
}

.dsh-invest-watchlist-dynamic-actions-buttons {
  display: flex;
  gap: 8px;
  margin-left: auto;
}

.dsh-invest-watchlist-dynamic-actions-buttons .dsh-invest-watchlist-button {
  min-height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  font-size: 12.5px;
}

.dsh-invest-watchlist-dynamic-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--dsw-alias-state-error-primary, #f6465d);
  font-size: 11.5px;
  line-height: 1.45;
}

.dsh-invest-watchlist-dynamic-progress {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  color: var(--wl-text-soft);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1.45;
}

.dsh-invest-watchlist-dynamic-spinner {
  flex: none;
  width: 12px;
  height: 12px;
  border: 1.5px solid color-mix(in srgb, var(--wl-accent) 25%, transparent);
  border-top-color: var(--wl-accent);
  border-radius: 50%;
  animation: dsh-invest-watchlist-spin 800ms linear infinite;
}

.dsh-invest-watchlist-dynamic-progress[data-phase='done'] {
  color: var(--wl-live);
}

@keyframes dsh-invest-watchlist-spin {
  to { transform: rotate(360deg); }
}

.dsh-invest-watchlist-dynamic-retry {
  padding: 0;
  color: var(--wl-accent);
  background: none;
  border: 0;
  font: inherit;
  font-size: inherit;
  text-decoration: underline;
  cursor: pointer;
}

/*
 * 动态分组状态并进状态行:统计在最左、刷新按钮在最右;窄屏先牺牲统计与时间,
 * 按钮不参与收缩。
 */
.dsh-invest-watchlist-meta.is-dynamic {
  display: flex;
  align-items: center;
  gap: 10px;
}

.dsh-invest-watchlist-meta-stats {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-watchlist-meta.is-dynamic .dsh-invest-watchlist-meta-stats {
  flex: 0 0 auto;
}

.dsh-invest-watchlist-dynamic-inline {
  display: inline-flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-watchlist-dynamic-inline-title {
  flex: none;
  color: var(--wl-text);
  font-weight: 650;
}

.dsh-invest-watchlist-dynamic-inline-time {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-watchlist-dynamic-inline-error {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--wl-down);
}

.dsh-invest-watchlist-dynamic-inline-refresh {
  flex: none;
  margin-left: auto;
  height: 18px;
  padding: 0 6px;
  color: var(--wl-accent);
  background: transparent;
  border: 1px solid var(--wl-border);
  border-radius: 4px;
  font: inherit;
  font-size: 10.5px;
  line-height: 16px;
  cursor: pointer;
}

.dsh-invest-watchlist-dynamic-inline-refresh:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--wl-accent) 45%, var(--wl-border));
}

.dsh-invest-watchlist-dynamic-inline-refresh:disabled {
  opacity: 0.6;
  cursor: default;
}

/*
 * 宽屏主从布局:左边自选、右边标的详情,中间一条可拖的分隔条。
 *
 * 分隔条自己 10px 宽、里面画 2px 的线 —— 抓得住但看起来仍是一条线。它不在
 * 面板根上做 container-type:拖拽要读内容区的 rect,而根已经是查询容器。
 */
.dsh-invest-watchlist-content.is-split {
  gap: 0;
}

.dsh-invest-watchlist-main.is-split {
  flex: 0 0 auto;
  min-width: 0;
}

.dsh-invest-watchlist-splitter {
  all: unset;
  box-sizing: border-box;
  position: relative;
  flex: none;
  width: 10px;
  align-self: stretch;
  cursor: col-resize;
  touch-action: none;
}

.dsh-invest-watchlist-splitter::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 4px;
  width: 2px;
  border-radius: 1px;
  background: var(--wl-border);
  transition: background 120ms ease;
}

.dsh-invest-watchlist-splitter:hover::after,
.dsh-invest-watchlist-splitter:focus-visible::after,
.dsh-invest-watchlist-splitter.is-dragging::after {
  background: var(--wl-accent);
}

.dsh-invest-watchlist-splitter:focus-visible {
  outline: 2px solid var(--wl-accent);
  outline-offset: -2px;
}

.dsh-invest-watchlist-detail-pane {
  position: relative;
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dsh-invest-watchlist-detail-pane > * {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}

/* 窄屏详情占满自选面：同一棵主树，只把表格/工具栏藏起来，详情 pane 吃满。 */
.dsh-invest-watchlist-root.is-detail-full .dsh-invest-watchlist-head,
.dsh-invest-watchlist-root.is-detail-full .dsh-invest-watchlist-meta,
.dsh-invest-watchlist-root.is-detail-full .dsh-invest-watchlist-banner,
.dsh-invest-watchlist-root.is-detail-full .dsh-invest-watchlist-dynamic-inline,
.dsh-invest-watchlist-root.is-detail-full .dsh-invest-watchlist-sr,
.dsh-invest-watchlist-root.is-detail-full .dsh-invest-watchlist-main,
.dsh-invest-watchlist-root.is-detail-full .dsh-invest-watchlist-splitter {
  display: none;
}

.dsh-invest-watchlist-root.is-detail-full .dsh-invest-watchlist-detail-pane {
  width: 100%;
  flex: 1 1 auto;
}

.dsh-invest-watchlist-detail-empty {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  padding: 24px;
  color: var(--wl-text-mute);
  font-size: 12px;
  text-align: center;
}

/*
 * 窄屏:点一行后详情占满整个自选面。外层仍是一个 flex 列,详情页自己吃满高度,
 * 底部导航由核心的页面壳留在外面 —— 这里不画第二条导航。
 */
.dsh-invest-watchlist-detail-full {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}

.dsh-invest-watchlist-detail-full > * {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}

/*
 * 分享菜单在分组管理浮层里,而宿主的 portal 菜单默认 z-index 1100 —— 会被
 * 9000 的这一层压住,看得见却点不到。只抬这一张卡。
 */
.dsh-invest-watchlist-sharemenu {
  z-index: 9200;
}

/* 分组管理浮层:portal 到 body,所以令牌要挂在自己身上。 */
.dsh-invest-watchlist-manager-backdrop {
  --wl-up: #f6465d;
  --wl-down: #0ecb81;
  --wl-flat: var(--dsw-alias-label-tertiary, #8a8f98);
  --wl-border: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --wl-bg: var(--dsw-alias-bg-base, #fff);
  --wl-bg-soft: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.06));
  --wl-bg-hover: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  --wl-text: var(--dsw-alias-label-primary, #202020);
  --wl-text-soft: var(--dsw-alias-label-secondary, #606060);
  --wl-text-mute: var(--dsw-alias-label-tertiary, #8a8f98);
  --wl-accent: #4d8dff;
  position: fixed;
  inset: 0;
  z-index: 9000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.42);
  color: var(--wl-text);
  font-size: 13px;
}

.dsh-invest-watchlist-manager {
  display: flex;
  flex-direction: column;
  width: min(760px, 100%);
  max-height: min(82vh, 760px);
  overflow: hidden;
  border: 1px solid var(--wl-border);
  border-radius: 12px;
  background: var(--wl-bg);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.28);
}

.dsh-invest-watchlist-manager-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--wl-border);
}

.dsh-invest-watchlist-manager-head h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
}

.dsh-invest-watchlist-manager-head p {
  margin: 3px 0 0;
  color: var(--wl-text-mute);
  font-size: 11px;
}

.dsh-invest-watchlist-manager-head-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.dsh-invest-watchlist-manager-tools {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--wl-border);
}

.dsh-invest-watchlist-manager-sort {
  all: unset;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 9px;
  border-radius: 6px;
  color: var(--wl-text-soft);
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-watchlist-manager-sort:hover,
.dsh-invest-watchlist-manager-sort.is-active {
  background: var(--wl-bg-hover);
  color: var(--wl-text);
}

.dsh-invest-watchlist-manager-sort.is-active {
  font-weight: 600;
}

.dsh-invest-watchlist-manager-list {
  min-height: 80px;
  overflow: auto;
  padding: 6px 0;
}

.dsh-invest-watchlist-manager-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--wl-border);
}

.dsh-invest-watchlist-manager-row:last-child {
  border-bottom: 0;
}

.dsh-invest-watchlist-manager-main {
  min-width: 0;
  flex: 1 1 auto;
}

.dsh-invest-watchlist-manager-title {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.dsh-invest-watchlist-manager-title strong {
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-watchlist-manager-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.dsh-invest-watchlist-manager-tag {
  flex: none;
  padding: 1px 5px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--wl-accent) 18%, transparent);
  color: var(--wl-accent);
  font-size: 10px;
  line-height: 15px;
}

.dsh-invest-watchlist-manager-change {
  flex: none;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-watchlist-manager-change.is-up {
  color: var(--wl-up);
}

.dsh-invest-watchlist-manager-change.is-down {
  color: var(--wl-down);
}

.dsh-invest-watchlist-manager-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  margin-top: 3px;
  color: var(--wl-text-mute);
  font-size: 10.5px;
}

.dsh-invest-watchlist-manager-meta .is-mute {
  opacity: 0.8;
}

.dsh-invest-watchlist-manager-desc {
  max-width: 100%;
  overflow: hidden;
  color: var(--wl-text-soft);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-watchlist-manager-colors {
  display: flex;
  gap: 4px;
  margin-top: 6px;
}

.dsh-invest-watchlist-manager-color {
  all: unset;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  color: #fff;
  cursor: pointer;
}

.dsh-invest-watchlist-manager-color.is-active {
  box-shadow: 0 0 0 2px var(--wl-bg), 0 0 0 3px var(--wl-text-mute);
}

.dsh-invest-watchlist-manager-edit {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
}

.dsh-invest-watchlist-manager-edit input {
  min-width: 0;
  flex: 1 1 auto;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--wl-border);
  border-radius: 6px;
  background: var(--wl-bg-soft);
  color: var(--wl-text);
  font-size: 11px;
}

.dsh-invest-watchlist-manager-edit > span {
  flex: none;
  color: var(--wl-text-mute);
  font-size: 10px;
}

.dsh-invest-watchlist-manager-primary {
  all: unset;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0 10px;
  border-radius: 6px;
  background: var(--wl-accent);
  color: #fff;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-watchlist-manager-actions {
  position: relative;
  display: flex;
  flex: none;
  align-items: flex-start;
  gap: 2px;
}

.dsh-invest-watchlist-manager-actions .dsh-invest-watchlist-icon-button {
  width: 26px;
  height: 26px;
}

.dsh-invest-watchlist-manager-actions .dsh-invest-watchlist-icon-button:disabled {
  opacity: 0.3;
  cursor: default;
}

.dsh-invest-watchlist-manager-actions .is-danger:hover {
  color: var(--wl-up);
}

.dsh-invest-watchlist-manager-confirm {
  position: absolute;
  right: 0;
  top: 30px;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 6px;
  width: 240px;
  padding: 8px;
  border: 1px solid var(--wl-border);
  border-radius: 8px;
  background: var(--wl-bg);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
  font-size: 10.5px;
}

.dsh-invest-watchlist-manager-confirm span {
  flex: 1 1 auto;
}

.dsh-invest-watchlist-manager-confirm button {
  all: unset;
  cursor: pointer;
  color: var(--wl-up);
  font-weight: 600;
}

.dsh-invest-watchlist-manager-confirm button:last-child {
  color: var(--wl-text-mute);
  font-weight: 400;
}

.dsh-invest-watchlist-manager-share {
  position: relative;
}
.dsh-invest-watchlist-manager-backdrop.is-image {
  z-index: 9100;
  background: rgba(0, 0, 0, 0.62);
}

.dsh-invest-watchlist-share-image {
  display: flex;
  flex-direction: column;
  width: min(780px, 100%);
  max-height: 88vh;
  overflow: hidden;
  border: 1px solid var(--wl-border);
  border-radius: 12px;
  background: var(--wl-bg);
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.4);
}

.dsh-invest-watchlist-share-image-body {
  flex: 1 1 auto;
  overflow: auto;
  padding: 18px;
  background: var(--wl-bg-soft);
}

.dsh-invest-watchlist-share-image-body canvas {
  display: block;
  width: 100%;
  height: auto;
  margin: 0 auto;
  border-radius: 8px;
  box-shadow: 0 8px 30px rgba(0, 0, 0, 0.2);
}

.dsh-invest-watchlist-share-image-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 16px;
  border-top: 1px solid var(--wl-border);
  color: var(--wl-text-mute);
  font-size: 10.5px;
}


/* 顶部两行:分组 tablist + 原来的搜索/筛选/加号工具栏。 */
.dsh-invest-watchlist-head {
  display: flex;
  flex-direction: column;
  flex: none;
  min-width: 0;
}

.dsh-invest-watchlist-group-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  height: 38px;
  padding: 0 8px;
  border-bottom: 1px solid var(--wl-border);
}

.dsh-invest-watchlist-group-tabs-scroll {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  height: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}

.dsh-invest-watchlist-group-tabs-scroll::-webkit-scrollbar {
  display: none;
}

.dsh-invest-watchlist-group-tab {
  all: unset;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  flex: none;
  height: 100%;
  padding: 0 6px;
  border-bottom: 2px solid transparent;
  color: var(--wl-text-mute);
  font-size: 12px;
  line-height: 16px;
  cursor: pointer;
  white-space: nowrap;
}

.dsh-invest-watchlist-group-tab:hover {
  color: var(--wl-text);
}

.dsh-invest-watchlist-group-tab.is-active {
  border-bottom-color: var(--wl-accent);
  color: var(--wl-text);
  /* 499/500 是上限:再粗会让字宽变宽,切 tab 时整行跟着抖。 */
  font-weight: 500;
}

/* 组名先截断再滚动:名字再长也只是一屏里的一段,整行横向滚动留给 tab 本身的数量。 */
.dsh-invest-watchlist-group-tab-label {
  display: block;
  min-width: 0;
  max-width: 168px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-watchlist-group-tab.is-dynamic {
  color: var(--wl-accent);
}

/* 右键菜单打开时指向的页签：与选中态的下划线区分，只说明菜单作用于谁。 */
.dsh-invest-watchlist-group-tab[data-tab-menu-target='true'] {
  color: var(--wl-text);
  background: var(--wl-bg-hover);
}

.dsh-invest-watchlist-group-tabs-end {
  display: flex;
  align-items: center;
  gap: 1px;
  flex: none;
  margin-left: auto;
  padding-left: 4px;
  background: var(--wl-bg);
}

.dsh-invest-watchlist-group-tabs-end .dsh-invest-watchlist-icon-button {
  width: 24px;
  height: 24px;
}

/* 颜色子菜单的色点：当前色在点里画勾。 */
.dsh-invest-watchlist-colordot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  color: #fff;
}

.dsh-invest-watchlist-groupmenu {
  min-width: 180px;
}

.dsh-invest-watchlist-group-add {
  all: unset;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  gap: 1px;
  height: 24px;
  padding: 0 4px;
  border-radius: 6px;
  color: var(--wl-text-soft);
  cursor: pointer;
}

.dsh-invest-watchlist-group-add:hover {
  background: var(--wl-bg-hover);
  color: var(--wl-text);
}

.dsh-invest-watchlist-group-tabs-end {
  position: relative;
}
/* 新建 / 重命名分组:宿主 Modal 卡片。 */
.dsh-invest-watchlist-group-dialog {
  width: min(420px, 100%);
  color: var(--wl-text);
}

/* 同 settings:宿主 .dialog 可能晚注入,抬高权重保住 420。 */
.dsh-invest-watchlist-group-dialog.dsh-invest-watchlist-group-dialog {
  width: min(420px, 100%);
}

.dsh-invest-watchlist-group-dialog-text {
  margin: 0;
  color: var(--wl-text-soft);
  font-size: 13px;
  line-height: 1.6;
}

.dsh-invest-watchlist-group-dialog-error {
  margin: 6px 0 0;
  color: var(--dsw-alias-state-error-primary, #f6465d);
  font-size: 12px;
}

.dsh-invest-watchlist-group-dialog-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--wl-text-soft);
  font-size: 12px;
}

.dsh-invest-watchlist-group-dialog-field input {
  width: 100%;
  padding: 7px 9px;
  color: var(--wl-text);
  background: var(--wl-bg);
  border: 1px solid var(--wl-border);
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
  line-height: 1.5;
}

/*
 * 触屏档。
 *
 * 这是本插件唯一的一条 media 查询:它问的是输入能力,不是面板宽度 —— 宽度一直由
 * 上面那些容器查询回答。竖屏手机通常同时命中两者,所以这一块放在样式表末尾,
 * 同优先级时靠源码顺序胜出。
 *
 * 只补「换成手指之后必然变」的三件事:点按目标 40px、输入框 16px(iOS 聚焦时不
 * 放大整页,且没有 JS 能还原)、工具栏允许换行 —— 一排 40px 的按钮在 320px 面板里
 * 放不下,nowrap 会把右边的控件裁掉。
 */
@media (pointer: coarse) {
  .dsh-invest-watchlist-toolbar {
    height: auto;
    min-height: 44px;
    flex-wrap: wrap;
    gap: 6px;
    padding: 4px 8px;
  }

  .dsh-invest-watchlist-icon-button {
    width: 40px;
    height: 40px;
    border-radius: 8px;
  }

  .dsh-invest-watchlist-icon {
    width: 18px;
    height: 18px;
  }

  /* 行菜单是宿主的 Menu:行高 34px,触屏上补到 40px。 */
  .dsh-invest-watchlist-rowmenu [role='menuitem'] {
    min-height: 40px;
  }

  .dsh-invest-watchlist-groupmenu [role='menuitem'] {
    min-height: 40px;
  }

  .dsh-invest-watchlist-toolbar .dsh-invest-watchlist-search {
    height: 40px;
    padding: 0 10px;
    border-radius: 8px;
    font-size: 16px;
  }

  .dsh-invest-watchlist-search-icon {
    width: 18px;
    height: 18px;
  }

  .dsh-invest-watchlist-group-select {
    height: 40px;
    max-width: 120px;
    font-size: 16px;
  }

  .dsh-invest-watchlist-group-tabs {
    height: 44px;
  }

  .dsh-invest-watchlist-group-tab {
    padding: 0 8px;
    font-size: 12px;
  }

  .dsh-invest-watchlist-group-tabs-end .dsh-invest-watchlist-icon-button,
  .dsh-invest-watchlist-group-add {
    width: 40px;
    height: 40px;
  }

  .dsh-invest-watchlist-group-add {
    justify-content: center;
    padding: 0;
  }
  .dsh-invest-watchlist-columns {
    width: 248px;
  }

  .dsh-invest-watchlist-columns .dsh-invest-watchlist-icon-button {
    width: 36px;
    height: 36px;
  }

  .dsh-invest-watchlist-columns .dsh-invest-watchlist-icon {
    width: 16px;
    height: 16px;
  }

  .dsh-invest-watchlist-check {
    grid-template-columns: 20px minmax(0, 1fr) 56px 36px 36px;
    padding: 4px;
  }

  .dsh-invest-watchlist-check input {
    width: 20px;
    height: 20px;
  }

  .dsh-invest-watchlist-width {
    height: 36px;
    font-size: 16px;
  }

  .dsh-invest-watchlist-button,
  .dsh-invest-watchlist-empty-action {
    min-height: 40px;
    padding: 0 12px;
  }

  /* 分栏只在 ≥640 的面板里出现;10px 的抓握区对触屏太窄,线本身仍是一条。 */
  .dsh-invest-watchlist-splitter {
    width: 16px;
  }

  .dsh-invest-watchlist-splitter::after {
    left: 7px;
  }

  /* 设置弹层的页签、关闭与勾选行同样按手指抬高。 */
  .dsh-invest-watchlist-settings-tab {
    min-height: 40px;
  }

  .dsh-invest-watchlist-settings-close {
    width: 40px;
    height: 40px;
    top: 8px;
    right: 8px;
  }

  .dsh-invest-watchlist-settings-column {
    min-height: 40px;
  }

  /* 窄屏动态分组整页:输入不触发 iOS 聚焦放大,底部两个动作等宽。 */
  .dsh-invest-watchlist-dynamic-page-actions .dsh-invest-watchlist-dynamic-actions-buttons {
    flex: 1 1 100%;
  }

  .dsh-invest-watchlist-dynamic-page-actions .dsh-invest-watchlist-button {
    flex: 1 1 0;
  }

  .dsh-invest-watchlist-dynamic-page input:not([type='checkbox']),
  .dsh-invest-watchlist-dynamic-page textarea {
    min-height: 40px;
    font-size: 16px;
  }

  .dsh-invest-watchlist-dynamic-select {
    min-height: 40px;
  }
}


/* AI 列:设置行第二行、分类 tag 与编辑器。 */
.dsh-invest-watchlist-settings-frame.is-editing {
  display: flex;
}

.dsh-invest-watchlist-settings-column-stack {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  gap: 1px;
}

.dsh-invest-watchlist-settings-column-stack .dsh-invest-watchlist-settings-column-name {
  flex: none;
}

.dsh-invest-watchlist-settings-column-sub {
  min-width: 0;
  color: var(--wl-text-mute, #8a8f98);
  font-size: 10.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-watchlist-settings-column-tag.is-ai {
  color: var(--wl-accent, #4d6bfe);
  background: color-mix(in srgb, var(--wl-accent, #4d6bfe) 12%, transparent);
}

.dsh-invest-watchlist-settings-ai-count {
  align-self: center;
  color: var(--wl-text-mute, #8a8f98);
  font-size: 11px;
}

.dsh-invest-watchlist-settings-back {
  align-self: flex-start;
  padding: 4px 0;
  color: var(--wl-text-soft, #9aa0a6);
  background: transparent;
  border: 0;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.dsh-invest-watchlist-settings-back:hover {
  color: var(--wl-text, #e8e8e8);
}

/*
 * 编辑器自己起一套字号:卡片从宿主继承 16px,而表单刻度是 12/13 —— 不写这一行,
 * 动作按钮会按 16px 画,比旁边的输入框和标签都大。
 */
.dsh-invest-watchlist-ai-editor {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-bottom: 8px;
  font-size: 13px;
}

.dsh-invest-watchlist-ai-editor-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dsh-invest-watchlist-ai-editor-head h3 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
}

.dsh-invest-watchlist-ai-field {
  display: grid;
  grid-template-columns: 120px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
}

.dsh-invest-watchlist-ai-field.is-wide {
  align-items: start;
}

.dsh-invest-watchlist-ai-field > span {
  color: var(--wl-text-soft, #9aa0a6);
  font-size: 12px;
  line-height: 1.5;
}

/*
 * box-sizing 必须写:宽度 100% 已经在网格列里,再叠一层 padding 与边框就是 20px
 * 的横向溢出 —— 宽屏跑到卡片的右内边距上、窄屏直接顶出卡片被裁掉。
 */
.dsh-invest-watchlist-ai-field input:not([type='checkbox']),
.dsh-invest-watchlist-ai-field textarea {
  box-sizing: border-box;
  width: 100%;
  padding: 7px 10px;
  color: var(--wl-text, #e8e8e8);
  background: var(--wl-surface, #171717);
  border: 1px solid var(--wl-border, #2a2a2a);
  border-radius: 8px;
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
}

.dsh-invest-watchlist-ai-field textarea {
  min-height: 76px;
  line-height: 1.6;
  resize: vertical;
}

.dsh-invest-watchlist-ai-field input:focus-visible,
.dsh-invest-watchlist-ai-field textarea:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--wl-accent, #4d6bfe) 55%, transparent);
  outline-offset: -1px;
  border-color: var(--wl-accent, #4d6bfe);
}

.dsh-invest-watchlist-ai-field.is-toggle input[type='checkbox'] {
  justify-self: start;
  width: 16px;
  height: 16px;
  accent-color: var(--wl-accent, #4d6bfe);
}

.dsh-invest-watchlist-ai-segment {
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
  padding: 2px;
  background: var(--wl-bg-soft, rgba(128, 128, 128, 0.08));
  border-radius: 8px;
}

/* flex-basis 为 0 才是等分:按文字长度分时,短的「整组」会分到更宽的一半。 */
.dsh-invest-watchlist-ai-segment button {
  flex: 1 1 0;
  min-width: 0;
  min-height: 30px;
  padding: 4px 10px;
  color: var(--wl-text-soft, #9aa0a6);
  background: transparent;
  border: 0;
  border-radius: 6px;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.dsh-invest-watchlist-ai-segment button.is-active {
  color: var(--wl-text, #e8e8e8);
  background: var(--wl-surface, #171717);
  box-shadow: 0 0 0 1px var(--wl-border, #2a2a2a);
  font-weight: 500;
}

.dsh-invest-watchlist-ai-metric {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--wl-border, #2a2a2a);
  border-radius: 10px;
}

.dsh-invest-watchlist-ai-metric-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.dsh-invest-watchlist-ai-metric-head h5 {
  margin: 0;
  color: var(--wl-text-soft, #9aa0a6);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.dsh-invest-watchlist-ai-add {
  align-self: flex-start;
  padding: 7px 12px;
  color: var(--wl-accent, #4d6bfe);
  background: transparent;
  border: 1px dashed var(--wl-border, #2a2a2a);
  border-radius: 8px;
  font: inherit;
  cursor: pointer;
}

.dsh-invest-watchlist-ai-add:disabled {
  opacity: 0.45;
  cursor: default;
}

.dsh-invest-watchlist-ai-editor-status {
  margin: 0;
  color: var(--wl-text-mute, #8a8f98);
  font-size: 12px;
}

/* 模型下拉与输入框同一档高度与字号,一行里不会一高一矮。 */
.dsh-invest-watchlist-ai-field .dsh-invest-watchlist-dynamic-select {
  height: 34px;
  font-size: 13px;
}

.dsh-invest-watchlist-ai-editor .dsh-invest-watchlist-button {
  padding: 6px 12px;
}

.dsh-invest-watchlist-ai-confirm {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  background: var(--wl-bg-hover, rgba(128, 128, 128, 0.1));
  border-radius: 8px;
  font-size: 12px;
}

.dsh-invest-watchlist-ai-confirm > div {
  display: flex;
  gap: 6px;
}

.dsh-invest-watchlist-ai-editor-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 6px;
}

.dsh-invest-watchlist-ai-editor-actions > div {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.dsh-invest-watchlist-ai-delete-confirm {
  color: var(--wl-text-soft, #9aa0a6);
  font-size: 12px;
}

.dsh-invest-watchlist-ai-limit {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--wl-text-mute, #8a8f98);
  font-size: 12px;
}

.dsh-invest-watchlist-ai-refresh-all.dsh-invest-watchlist-ai-refresh-all {
  width: min(520px, 100%);
}

.dsh-invest-watchlist-ai-refresh-hint {
  margin: 0 0 10px;
  color: var(--wl-text-soft, #9aa0a6);
  font-size: 12px;
}

.dsh-invest-watchlist-ai-refresh-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-watchlist-ai-refresh-list li {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 8px;
  background: var(--wl-bg-soft, rgba(128, 128, 128, 0.08));
  border-radius: 6px;
  font-size: 12px;
}

.dsh-invest-watchlist-ai-refresh-count {
  color: var(--wl-text-mute, #8a8f98);
}

.dsh-invest-watchlist-columnmenu {
  min-width: 200px;
}

/* 运行详情:弹层与设置里的二级页共用同一块面板。 */
.dsh-invest-watchlist-airun-modal {
  width: min(720px, 100%);
  height: min(720px, 100%);
  max-height: 100%;
  padding: 0;
  overflow: hidden;
}

/* 同 settings:宿主 .dialog 可能晚注入,抬高权重保住 720。 */
.dsh-invest-watchlist-airun-modal.dsh-invest-watchlist-airun-modal {
  width: min(720px, 100%);
  height: min(720px, 100%);
  max-height: 100%;
  padding: 0;
}

.dsh-invest-watchlist-airun {
  --wl-text: var(--dsw-alias-label-primary, #e6e8eb);
  --wl-text-soft: var(--dsw-alias-label-secondary, #a8adb5);
  --wl-text-mute: var(--dsw-alias-label-tertiary, #8a8f98);
  --wl-border: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --wl-bg-soft: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.06));
  --wl-bg-hover: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  --wl-accent: #4d8dff;
  display: flex;
  flex-direction: column;
  gap: 16px;
  height: 100%;
  min-height: 0;
  padding: 18px 20px;
  overflow: auto;
  color: var(--wl-text);
}

.dsh-invest-watchlist-settings-body .dsh-invest-watchlist-airun {
  height: auto;
  padding: 0;
  overflow: visible;
}

.dsh-invest-watchlist-settings-body .dsh-invest-watchlist-airun-head {
  padding-right: 34px;
}

.dsh-invest-watchlist-airun-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.dsh-invest-watchlist-airun-title {
  flex: 1 1 auto;
  min-width: 0;
}

.dsh-invest-watchlist-airun-title h3 {
  margin: 0;
  font-size: 17px;
  font-weight: 650;
}

.dsh-invest-watchlist-airun-title p {
  margin: 3px 0 0;
  color: var(--wl-text-mute);
  font-size: 12px;
}

.dsh-invest-watchlist-airun-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
}

.dsh-invest-watchlist-airun-summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  padding: 12px;
  background: var(--wl-bg-soft);
  border: 1px solid var(--wl-border);
  border-radius: 8px;
}

.dsh-invest-watchlist-airun-summary > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-watchlist-airun-summary > div.is-wide {
  grid-column: span 3;
}

.dsh-invest-watchlist-airun-summary span {
  color: var(--wl-text-mute);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.dsh-invest-watchlist-airun-summary strong {
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.dsh-invest-watchlist-airun-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.dsh-invest-watchlist-airun-status i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--wl-text-mute);
}

.dsh-invest-watchlist-airun-status.is-ok i { background: var(--dsw-alias-state-success-primary, #0ecb81); }
.dsh-invest-watchlist-airun-status.is-partial i { background: var(--dsw-alias-state-warn-primary, #d99a2b); }
.dsh-invest-watchlist-airun-status.is-error i { background: var(--dsw-alias-state-error-primary, #f6465d); }
.dsh-invest-watchlist-airun-status.is-refreshing i { background: var(--wl-accent); }
.dsh-invest-watchlist-airun-status.is-ok { color: var(--dsw-alias-state-success-primary, #0ecb81); }
.dsh-invest-watchlist-airun-status.is-partial { color: var(--dsw-alias-state-warn-primary, #d99a2b); }
.dsh-invest-watchlist-airun-status.is-error { color: var(--dsw-alias-state-error-primary, #f6465d); }
.dsh-invest-watchlist-airun-status.is-refreshing { color: var(--wl-accent); }

.dsh-invest-watchlist-airun-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dsh-invest-watchlist-airun-section h4 {
  margin: 0;
  color: var(--wl-text-mute);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.dsh-invest-watchlist-airun-metric {
  padding: 8px 10px;
  border: 1px solid var(--wl-border);
  border-radius: 7px;
}

.dsh-invest-watchlist-airun-metric-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12.5px;
}

.dsh-invest-watchlist-airun-metric-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-top: 5px;
  color: var(--wl-text-soft);
  font-size: 11px;
}

.dsh-invest-watchlist-airun-metric p {
  margin: 5px 0 0;
  font-size: 11px;
}

.dsh-invest-watchlist-airun-failures {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dsh-invest-watchlist-airun-failure {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 5px 7px;
  background: var(--wl-bg-soft);
  border-radius: 5px;
  font-size: 11.5px;
}

.dsh-invest-watchlist-airun-failure > span:first-child {
  flex: none;
  max-width: 40%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.dsh-invest-watchlist-airun-failure > span:nth-child(2) {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.dsh-invest-watchlist-airun-history {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dsh-invest-watchlist-airun-run {
  display: grid;
  grid-template-columns: 78px minmax(70px, 1fr) 64px 56px 48px 52px;
  gap: 6px;
  align-items: center;
  padding: 5px 6px;
  border-bottom: 1px solid var(--wl-border);
  color: var(--wl-text-soft);
  font-size: 11px;
}

.dsh-invest-watchlist-airun-run:last-child {
  border-bottom: 0;
}

.dsh-invest-watchlist-airun-run .is-time {
  color: var(--wl-text-mute);
  white-space: nowrap;
}

.dsh-invest-watchlist-airun-run .is-wide {
  grid-column: 1 / -1;
}

.dsh-invest-watchlist-airun .is-bad { color: var(--dsw-alias-state-error-primary, #f6465d); }
.dsh-invest-watchlist-airun .is-warn { color: var(--dsw-alias-state-warn-primary, #d99a2b); }

@container dsh-invest-watchlist-settings (max-width: 640px) {
  .dsh-invest-watchlist-airun-summary {
    grid-template-columns: 1fr 1fr;
  }

  .dsh-invest-watchlist-airun-summary > div.is-wide {
    grid-column: span 2;
  }

  .dsh-invest-watchlist-airun-run {
    grid-template-columns: 1fr 1fr;
  }
}

@container dsh-invest-watchlist-settings (max-width: 640px) {
  .dsh-invest-watchlist-ai-field {
    grid-template-columns: 1fr;
    gap: 4px;
  }

  .dsh-invest-watchlist-ai-editor-actions {
    flex-direction: column;
    align-items: stretch;
  }

  .dsh-invest-watchlist-ai-editor-actions > div {
    justify-content: flex-end;
  }
}

/*
 * 设置弹层不经过面板根,拿不到上面那段的触屏档:AI 编辑器的输入框要在这里
 * 单独抬到 16px,否则 iOS 聚焦时放大整页。点按目标同样按手指抬高。
 */
@media (pointer: coarse) {
  .dsh-invest-watchlist-ai-editor input:not([type='checkbox']) {
    min-height: 40px;
  }

  .dsh-invest-watchlist-ai-editor input:not([type='checkbox']),
  .dsh-invest-watchlist-ai-editor textarea {
    font-size: 16px;
  }

  .dsh-invest-watchlist-ai-editor .dsh-invest-watchlist-dynamic-select {
    height: 40px;
    font-size: 16px;
  }

  .dsh-invest-watchlist-ai-segment button {
    min-height: 36px;
  }

  .dsh-invest-watchlist-ai-editor .dsh-invest-watchlist-button {
    min-height: 40px;
  }
}

/* 会话面板的「自选」区：紧凑自选行情与入口。 */
.dsh-invest-watchlist-panel {
  --watch-panel-up: var(--dsw-alias-state-error-primary, #f6465d);
  --watch-panel-down: var(--dsw-alias-state-success-primary, #0ecb81);
  --watch-panel-flat: var(--dsw-alias-label-tertiary, #8a8f98);
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 1px;
}

.dsh-invest-watchlist-panel.is-intl {
  --watch-panel-up: var(--dsw-alias-state-success-primary, #0ecb81);
  --watch-panel-down: var(--dsw-alias-state-error-primary, #f6465d);
}

.dsh-invest-watchlist-panel-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.dsh-invest-watchlist-panel-dot {
  display: block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--watch-panel-flat);
}

.dsh-invest-watchlist-panel-dot[data-dir='up'] {
  background: var(--watch-panel-up);
}

.dsh-invest-watchlist-panel-dot[data-dir='down'] {
  background: var(--watch-panel-down);
}

.dsh-invest-watchlist-panel-rows {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 1px;
}

.dsh-invest-watchlist-panel-footer {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 8px;
}

.dsh-invest-watchlist-panel .dsh-invest-watchlist-panel-footer .dsh-invest-watchlist-panel-footer-toggle {
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 11px;
  line-height: 16px;
}

.dsh-invest-watchlist-panel .dsh-invest-watchlist-panel-footer .dsh-invest-watchlist-panel-footer-toggle [data-row-part='body'],
.dsh-invest-watchlist-panel .dsh-invest-watchlist-panel-footer .dsh-invest-watchlist-panel-footer-toggle [data-row-part='icon'],
.dsh-invest-watchlist-panel .dsh-invest-watchlist-panel-footer .dsh-invest-watchlist-panel-footer-toggle [data-row-part='content'],
.dsh-invest-watchlist-panel .dsh-invest-watchlist-panel-footer .dsh-invest-watchlist-panel-footer-toggle svg {
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 11px;
  line-height: 16px;
}

.dsh-invest-watchlist-panel .dsh-invest-watchlist-panel-footer .dsh-invest-watchlist-panel-footer-toggle:hover,
.dsh-invest-watchlist-panel .dsh-invest-watchlist-panel-footer .dsh-invest-watchlist-panel-footer-toggle:hover [data-row-part='icon'],
.dsh-invest-watchlist-panel .dsh-invest-watchlist-panel-footer .dsh-invest-watchlist-panel-footer-toggle:hover [data-row-part='content'],
.dsh-invest-watchlist-panel .dsh-invest-watchlist-panel-footer .dsh-invest-watchlist-panel-footer-toggle:hover svg {
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-watchlist-panel .dsh-invest-watchlist-panel-footer .dsh-invest-watchlist-panel-footer-toggle:hover {
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-watchlist-panel .dsh-invest-watchlist-panel-footer .dsh-invest-watchlist-panel-footer-toggle:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 1px;
}

.dsh-invest-watchlist-panel-footer > [data-testid='watchlist-panel-open'] {
  margin-left: auto;
}

.dsh-invest-watchlist-panel-open {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 2px;
  padding: 0 2px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font: inherit;
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-watchlist-panel-open:hover {
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-watchlist-panel-open:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 1px;
}

.dsh-invest-watchlist-section-counted > div > :has(> [data-slot] > .dsh-invest-watchlist-panel-count) {
  flex: 0 0 auto;
  justify-content: flex-start;
  order: 0;
  overflow: visible;
}

.dsh-invest-watchlist-section-counted > div > span:has(+ div [data-slot] .dsh-invest-watchlist-panel-count) {
  order: 1;
}

.dsh-invest-watchlist-panel-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-width: 16px;
  height: 16px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.1));
  color: var(--dsw-alias-label-secondary, #6b7280);
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 16px;
}

.dsh-invest-watchlist-panel-spark {
  flex: none;
  width: 96px;
  height: 24px;
  border-radius: 4px;
  background-repeat: no-repeat;
  background-position: center;
  background-size: 100% 100%;
}

.dsh-invest-watchlist-panel [data-session-panel-row] > .dsh-invest-watchlist-panel-quote {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 0;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-watchlist-panel-pct {
  color: var(--watch-panel-flat);
  font-size: 13px;
  font-weight: 600;
  line-height: 16px;
}

.dsh-invest-watchlist-panel-price {
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 10px;
  font-weight: 500;
  line-height: 14px;
}

.dsh-invest-watchlist-panel-pct[data-dir='up'] {
  color: var(--watch-panel-up);
}

.dsh-invest-watchlist-panel-pct[data-dir='down'] {
  color: var(--watch-panel-down);
}

.dsh-invest-watchlist-panel-notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 28px;
  padding: 0 6px 0 30px;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 12px;
  line-height: 17px;
}

.dsh-invest-watchlist-panel-retry {
  flex: none;
  padding: 2px 8px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.22));
  border-radius: var(--dsw-radius-sm, 8px);
  color: var(--dsw-alias-label-secondary, #a8adb5);
  background: transparent;
  font: inherit;
  font-size: 12px;
  line-height: 16px;
  cursor: pointer;
}

@media (hover: hover) {
  .dsh-invest-watchlist-panel-retry:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  }
}

.dsh-invest-watchlist-panel-retry:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 1px;
}

.dsh-invest-watchlist-panel-skeleton-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 0 6px;
}

.dsh-invest-watchlist-panel-skeleton-icon {
  flex: none;
  width: 6px;
  height: 6px;
  margin: 0 5px;
  border-radius: 50%;
  background: var(--dsw-alias-bg-layer-2, rgba(128, 128, 128, 0.14));
}

.dsh-invest-watchlist-panel-skeleton-line {
  flex: 1 1 auto;
  max-width: 120px;
  height: 9px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2, rgba(128, 128, 128, 0.14));
}

.dsh-invest-watchlist-panel-skeleton-spark {
  flex: none;
  width: 56px;
  height: 14px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2, rgba(128, 128, 128, 0.14));
}

.dsh-invest-watchlist-panel-skeleton-quote {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  width: 48px;
  gap: 3px;
}

.dsh-invest-watchlist-panel-skeleton-quote span {
  width: 100%;
  height: 9px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2, rgba(128, 128, 128, 0.14));
}

.dsh-invest-watchlist-panel-skeleton-quote span:last-child {
  width: 62%;
  height: 6px;
  opacity: 0.7;
}
`;

/** 注入过的标记(id 保证只注入一次)。 */
const STYLE_ID = 'dsh-invest-watchlist-styles';
const GRID_STYLE_ID = 'dsh-invest-watchlist-grid-styles';

/**
 * 注入样式(幂等)。
 * @returns 是否新注入。
 */
export function ensureStyles(): boolean {
  if (typeof document === 'undefined') return false;
  let injected = false;
  if (document.getElementById(GRID_STYLE_ID) === null) {
    const style = document.createElement('style');
    style.id = GRID_STYLE_ID;
    style.textContent = gridCss;
    document.head.appendChild(style);
    injected = true;
  }
  if (document.getElementById(STYLE_ID) === null) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
    injected = true;
  }
  return injected;
}

export { CSS as WATCHLIST_CSS };
