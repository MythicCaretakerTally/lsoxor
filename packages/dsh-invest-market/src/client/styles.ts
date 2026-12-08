// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 行情页样式表（作用域化 + 容器查询）。
 *
 * 三条规矩与核心一致：
 *  1. 每个顶层选择器都以 `.dsh-invest-market-*` 开头；
 *  2. 主题令牌只用宿主声明过的名字，并且都带 fallback；
 *  3. 响应式走容器查询，不用视口宽度 media query。
 *
 * ## 为什么页面级的规则都收在 `.dsh-invest-market-root` 里
 *
 * 面板宽度从 320 到 1200 都可能（侧栏折叠、拖拽、左栏全局面板），所以这里
 * 用**容器查询**分档，而不是给每个模块写两套版式。卡片材质只取自宿主
 * 的 card-fill / card-fill-hover 两级，涨跌色只从页根的两个变量派生 ——
 * 换主题时整页一起换，不需要逐个模块改。
 *
 * @module dsh-invest-market/client/styles
 */

export const MARKET_CSS = `
/*
 * 变量声明单独一块，并挂在**所有**可能出现的顶层面上：
 * 页面根之外，详情 tab 的内容是核心渲染的（不在 root 里），共用状态件
 * （empty / notice / quote）也得拿到同一套变量，否则颜色声明会整条失效。
 */
.dsh-invest-market-root,
.dsh-invest-market-detail-tab,
.dsh-invest-market-empty,
.dsh-invest-market-notice,
.dsh-invest-market-quote,
.dsh-invest-market-settings,
.dsh-invest-market-settings-backdrop,
.dsh-invest-market-etf-detail {
  --market-up: var(--dsh-invest-up, var(--dsw-alias-state-error-primary, #f6465d));
  --market-down: var(--dsh-invest-down, var(--dsw-alias-state-success-primary, #0ecb81));
  --market-text: var(--dsw-alias-label-primary, #1f1f1f);
  --market-text-soft: var(--dsw-alias-label-secondary, #606060);
  --market-muted: var(--dsw-alias-label-tertiary, #8a8f98);
  --market-border: var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18));
  --market-divider: var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.26));
  --market-bg: var(--dsw-alias-bg-base, transparent);
  --market-card: var(--dsw-alias-card-fill, rgba(127, 127, 127, 0.06));
  --market-card-hover: var(--dsw-alias-card-fill-hover, rgba(127, 127, 127, 0.1));
  --market-hover: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.1));
  --market-skeleton: var(--dsw-alias-bg-skeleton, rgba(127, 127, 127, 0.08));
  --market-accent: var(--dsw-alias-link, #4d8dff);
  --market-warn: var(--dsw-alias-state-warn-primary, #d99a2b);
  --market-up-bg: color-mix(in srgb, var(--market-up) 12%, transparent);
  --market-down-bg: color-mix(in srgb, var(--market-down) 12%, transparent);
  --market-accent-bg: color-mix(in srgb, var(--market-accent) 12%, transparent);
  --market-warn-bg: color-mix(in srgb, var(--market-warn) 14%, transparent);
  /*
   * 行情板的「纸面」取宿主的 settings-card 材质（带描边的一层），而不是再把
   * card-fill 的灰盒子叠一层。没有这组 token 的宿主上退回原来的灰底 + 细线。
   */
  --market-sheet: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1, transparent));
  --market-sheet-stroke: var(--dsw-alias-settings-card-stroke, var(--market-border));
}

.dsh-invest-market-root {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  box-sizing: border-box;
  padding: 0;
  /* 一级导航是浮层：行情页自己让开它（竖栏让左、底部横栏让下，另一档是 0）。 */
  padding-left: var(--dsh-invest-nav-inset-left, 0px);
  padding-bottom: var(--dsh-invest-nav-inset-bottom, 0px);
  color: var(--market-text);
  background: var(--market-bg);
  container-type: inline-size;
  font-size: 13px;
  line-height: 1.45;
}

.dsh-invest-market-chunk {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  min-height: 160px;
  height: 100%;
  color: var(--market-text-soft);
  font-size: 13px;
}

.dsh-invest-market-chunk-retry {
  padding: 4px 12px;
  border: 1px solid var(--market-border);
  border-radius: 6px;
  background: var(--market-card);
  color: var(--market-text);
  font: inherit;
  cursor: pointer;
}

.dsh-invest-market-chunk-retry:hover {
  background: var(--market-card-hover);
}

.dsh-invest-market-root .is-up {
  color: var(--market-up);
}

.dsh-invest-market-root .is-down {
  color: var(--market-down);
}

.dsh-invest-market-root .is-flat {
  color: var(--market-text-soft);
}

.dsh-invest-market-root .is-unavailable {
  opacity: 0.55;
}

/* ── 页头（hero）：滚动淡出 ─────────────────────────────────────────────── */

.dsh-invest-market-hero {
  box-sizing: border-box;
  flex: none;
  position: relative;
  overflow: hidden;
  padding: 12px 16px 4px;
  min-height: 58px;
}

.dsh-invest-market-hero-inner {
  position: relative;
  /*
   * 三段等比的左右留白把搜索按钮钉在页头正中：两侧各占 1fr，中间 2fr
   * 再被下面那条 max-width 收住。窄到放不下时（见文末容器查询）改成上下两行。
   */
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  transform: translate3d(0, calc(var(--market-scroll, 0px) * 0.35), 0);
  opacity: calc(1 - var(--market-fade, 0));
  will-change: transform, opacity;
}

/*
 * 顶部搜索：外观是输入框、语义是按钮。与首页头部同一份版式。
 * 宽屏开 symbol search 弹窗，窄屏压页面栈的一整页。
 */
.dsh-invest-market-search-trigger {
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  justify-self: center;
  width: 100%;
  max-width: 360px;
  min-width: 0;
  min-height: 34px;
  padding: 0 10px;
  border: 1px solid var(--market-divider);
  border-radius: 9px;
  background: color-mix(in srgb, var(--market-text) 5%, transparent);
  color: var(--market-muted);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-market-search-glyph {
  flex: none;
}

.dsh-invest-market-search-trigger-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-market-search-trigger:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--market-accent) 70%, transparent);
  outline-offset: 1px;
}

/* ── 粘滞分类条 ───────────────────────────────────────────────────────── */

.dsh-invest-market-stick {
  flex: none;
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: stretch;
  gap: 2px;
  padding: 0 6px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  background: color-mix(in srgb, var(--market-bg) 96%, transparent);
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  border-bottom: 1px solid transparent;
  transition: border-color 160ms ease, box-shadow 160ms ease;
}

.dsh-invest-market-stick::-webkit-scrollbar {
  display: none;
}

.dsh-invest-market-root[data-scrolled='true'] .dsh-invest-market-stick {
  border-bottom-color: var(--market-border);
  box-shadow: 0 10px 18px -14px rgba(0, 0, 0, 0.35);
}

.dsh-invest-market-tab {
  position: relative;
  flex: none;
  min-height: 38px;
  padding: 0 10px;
  border: 0;
  background: transparent;
  color: var(--market-text-soft);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-market-tab::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: 0;
  width: 0;
  height: 2px;
  border-radius: 2px;
  background: var(--market-accent);
  transform: translateX(-50%);
  transition: width 160ms ease;
}

.dsh-invest-market-tab[aria-selected='true'] {
  color: var(--market-text);
}

.dsh-invest-market-tab[aria-selected='true']::after {
  width: 22px;
}

.dsh-invest-market-tab:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--market-accent) 70%, transparent);
  outline-offset: -2px;
  border-radius: 8px;
}

/* 宽面板才把十项均分：660px 时十个中文标签挤不下，宁可横滑。 */
@container (min-width: 900px) {
  .dsh-invest-market-tab {
    flex: 1 1 0;
    min-width: 0;
    text-align: center;
  }
}

/* ── 翻页轨道与面板 ───────────────────────────────────────────────────── */

.dsh-invest-market-pager-viewport {
  flex: 1 0 auto;
  position: relative;
  touch-action: pan-y;
  overflow: hidden;
  overflow: clip;
  transition: height 180ms ease;
}

.dsh-invest-market-pager {
  display: flex;
  align-items: flex-start;
  touch-action: pan-y;
  transition: transform 220ms cubic-bezier(0.22, 0.61, 0.36, 1);
  will-change: transform;
}

.dsh-invest-market-pager[data-dragging='true'] {
  transition: none;
  cursor: grabbing;
}

.dsh-invest-market-pager[data-instant='true'] {
  transition: none;
}

.dsh-invest-market-panel {
  box-sizing: border-box;
  flex: 0 0 100%;
  min-width: 0;
  padding: 10px 16px 18px;
}

.dsh-invest-market-heading {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  overflow: hidden;
}

.dsh-invest-market-title {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
  letter-spacing: 0.01em;
  white-space: nowrap;
}

.dsh-invest-market-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--market-text-soft);
  font-size: 11px;
  white-space: nowrap;
}

.dsh-invest-market-status-dot {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: var(--market-muted);
}

.dsh-invest-market-status.is-trading {
  color: var(--market-accent);
}

.dsh-invest-market-status.is-trading .dsh-invest-market-status-dot {
  background: var(--market-accent);
  box-shadow: 0 0 0 3px var(--market-accent-bg);
}

.dsh-invest-market-status.is-auction,
.dsh-invest-market-status.is-break,
.dsh-invest-market-status.is-preopen {
  color: var(--market-warn);
}

.dsh-invest-market-status.is-auction .dsh-invest-market-status-dot,
.dsh-invest-market-status.is-break .dsh-invest-market-status-dot,
.dsh-invest-market-status.is-preopen .dsh-invest-market-status-dot {
  background: var(--market-warn);
}

.dsh-invest-market-stale {
  color: var(--market-warn);
  font-size: 10px;
  white-space: nowrap;
}

.dsh-invest-market-icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  color: var(--market-text-soft);
  background: transparent;
  cursor: pointer;
}

/* ── 分类页底部：自定义布局 ─────────────────────────────────────────── */

.dsh-invest-market-layout-footer {
  display: flex;
  justify-content: center;
  /* 页面根是按 order 排模块的 flex column；入口必须排在所有模块之后。 */
  order: 9999;
  padding: 14px 0 2px;
}

.dsh-invest-market-layout-customize {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 14px;
  border: 1px solid var(--market-border);
  border-radius: 8px;
  background: transparent;
  color: var(--market-text-soft);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-market-layout-customize:focus-visible {
  outline: 2px solid var(--market-accent);
  outline-offset: 1px;
}

@media (hover: hover) {
  .dsh-invest-market-layout-customize:hover {
    border-color: color-mix(in srgb, var(--market-accent) 55%, var(--market-border));
    background: var(--market-hover);
    color: var(--market-text);
  }

  .dsh-invest-market-search-trigger:hover {
    border-color: color-mix(in srgb, var(--market-accent) 45%, var(--market-divider));
    color: var(--market-text-soft);
  }
}

.dsh-invest-market-phase-note {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--market-muted);
  font-size: 11px;
  line-height: 1.5;
}

/* ── A 股的二级分段（大盘 / 板块 / 个股） ─────────────────────────────── */

.dsh-invest-market-segments {
  display: flex;
  align-items: center;
  gap: 2px;
  align-self: flex-start;
  padding: 2px;
  border-radius: 9px;
  background: var(--market-card);
}

.dsh-invest-market-segment {
  padding: 4px 14px;
  border: 0;
  border-radius: 7px;
  color: var(--market-text-soft);
  background: transparent;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-market-segment[aria-pressed='true'] {
  color: var(--market-accent);
  background: var(--market-accent-bg);
}

.dsh-invest-market-segment:focus-visible {
  outline: 2px solid var(--market-accent);
  outline-offset: 1px;
}

/* ── 全部分类索引 ─────────────────────────────────────────────────────── */

.dsh-invest-market-categories {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-market-category-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 8px;
  border: 0;
  border-radius: 8px;
  color: inherit;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-market-category-row[aria-current='page'] {
  background: var(--market-card);
}

.dsh-invest-market-category-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  color: var(--market-text-soft);
  background: var(--market-card);
}

.dsh-invest-market-category-main {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1 1 auto;
}

.dsh-invest-market-category-title {
  font-size: 13px;
  font-weight: 500;
}

.dsh-invest-market-category-summary {
  color: var(--market-muted);
  font-size: 11px;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-market-category-badge {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  color: var(--market-muted);
  background: var(--market-skeleton);
  font-size: 9.5px;
  line-height: 1.6;
  white-space: nowrap;
}

.dsh-invest-market-category-badge.is-full {
  color: var(--market-accent);
  background: var(--market-accent-bg);
}

.dsh-invest-market-category-badge.is-partial {
  color: var(--market-warn);
  background: var(--market-warn-bg);
}

.dsh-invest-market-placeholder {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  padding: 18px 16px;
  border-radius: 10px;
  background: var(--market-card);
}

.dsh-invest-market-placeholder-title {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
}

.dsh-invest-market-placeholder-body {
  margin: 0;
  color: var(--market-text-soft);
  font-size: 12px;
  line-height: 1.55;
}

/* ── 分类页容器 ───────────────────────────────────────────────────────── */

.dsh-invest-market-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

/* 模块槽：设置里的顺序靠 flex order，隐藏时整个槽不挂载。 */
.dsh-invest-market-module {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

/* ── 行情设置对话框 ───────────────────────────────────────────────────── */

.dsh-invest-market-settings-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgb(0 0 0 / 28%);
}

.dsh-invest-market-settings {
  display: flex;
  flex-direction: column;
  width: min(420px, 100%);
  max-height: min(80vh, 640px);
  overflow: hidden;
  border-radius: 12px;
  border: 1px solid var(--market-divider);
  background: var(--dsw-alias-bg-base, #fff);
  box-shadow: 0 18px 48px rgb(0 0 0 / 22%);
  outline: none;
}

.dsh-invest-market-settings-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 14px 8px;
}

.dsh-invest-market-settings-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.dsh-invest-market-settings-hint {
  margin: 0;
  padding: 0 14px 8px;
  color: var(--market-muted);
  font-size: 10.5px;
  line-height: 1.5;
}

.dsh-invest-market-settings-body {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 0 14px 8px;
}

.dsh-invest-market-settings-group {
  padding: 8px 0;
  border-top: 1px solid var(--market-line);
}

.dsh-invest-market-settings-group-title {
  margin: 0 0 6px;
  color: var(--market-muted);
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.dsh-invest-market-settings-subtitle {
  margin: 6px 0 4px;
  color: var(--market-text-soft);
  font-size: 11px;
  font-weight: 500;
}

.dsh-invest-market-settings-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-market-settings-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 2px;
}

.dsh-invest-market-settings-order {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dsh-invest-market-settings-move {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 14px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: var(--market-card);
  color: var(--market-muted);
  cursor: pointer;
}

.dsh-invest-market-settings-move:disabled {
  opacity: 0.35;
  cursor: default;
}

.dsh-invest-market-settings-move:hover:not(:disabled) {
  color: var(--market-text);
}

.dsh-invest-market-settings-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-market-settings-name.is-off {
  color: var(--market-muted);
  text-decoration: line-through;
}

.dsh-invest-market-settings-toggle {
  flex: 0 0 auto;
  padding: 3px 8px;
  border: 1px solid var(--market-line);
  border-radius: 999px;
  background: var(--market-card);
  color: var(--market-muted);
  font-size: 10px;
  cursor: pointer;
}

.dsh-invest-market-settings-toggle[aria-pressed='true'] {
  border-color: var(--market-accent);
  color: var(--market-accent);
}

.dsh-invest-market-settings-foot {
  display: flex;
  justify-content: flex-end;
  padding: 8px 14px 12px;
  border-top: 1px solid var(--market-line);
}

.dsh-invest-market-settings-reset {
  padding: 4px 10px;
  border: 1px solid var(--market-line);
  border-radius: 6px;
  background: var(--market-card);
  color: var(--market-muted);
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-market-settings-reset:hover {
  color: var(--market-text);
}

/* ── 分区骨架 ─────────────────────────────────────────────────────────── */

.dsh-invest-market-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-market-section-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-market-section-title {
  flex: none;
  margin: 0;
  color: var(--market-text-soft);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.02em;
}

.dsh-invest-market-section-rule {
  flex: 1 1 auto;
  min-width: 8px;
  height: 1px;
  background: var(--market-border);
}

.dsh-invest-market-chips {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  flex-wrap: wrap;
  min-width: 0;
}

.dsh-invest-market-chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border: 0;
  border-radius: 999px;
  color: var(--market-muted);
  background: var(--market-card);
  font-family: inherit;
  font-size: 9.5px;
  line-height: 1.6;
  white-space: nowrap;
}

.dsh-invest-market-chip.is-cached {
  color: var(--market-accent);
  background: var(--market-accent-bg);
}

.dsh-invest-market-chip.is-stale {
  color: var(--market-warn);
  background: var(--market-warn-bg);
}

.dsh-invest-market-chip.is-error {
  color: var(--market-up);
  background: var(--market-up-bg);
}

.dsh-invest-market-chip.is-action {
  cursor: pointer;
  color: var(--market-text-soft);
}

.dsh-invest-market-chip.is-action:focus-visible {
  outline: 2px solid var(--market-accent);
  outline-offset: 1px;
}

.dsh-invest-market-item-state {
  color: var(--market-muted);
  font-size: 9.5px;
  line-height: 1.4;
  white-space: nowrap;
}

/* ── 模块卡 ───────────────────────────────────────────────────────────── */

.dsh-invest-market-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--market-card);
}

.dsh-invest-market-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-market-card-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--market-text-soft);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

.dsh-invest-market-card-dot {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 2px;
  background: var(--market-muted);
}

.dsh-invest-market-card-dot.is-up {
  background: var(--market-up);
}

.dsh-invest-market-card-dot.is-down {
  background: var(--market-down);
}

/* ── 全球市场：按区域分组的报价板 ─────────────────────────────────────── */

.dsh-invest-market-global {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 2px 0;
}

.dsh-invest-market-global-region,
.dsh-invest-market-quote-region {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-market-global-region-title,
.dsh-invest-market-quote-region-title {
  margin: 0;
  color: var(--market-muted);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.02em;
}

.dsh-invest-market-global-grid,
.dsh-invest-market-quote-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
}

/* 报价格三行逐行居中：网格里并排比较时，各格的视觉重心才落在同一条竖线上。 */
.dsh-invest-market-global-item,
.dsh-invest-market-quote-item {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  padding: 2px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: center;
}

.dsh-invest-market-global-item.is-clickable,
.dsh-invest-market-quote-item.is-clickable {
  cursor: pointer;
}

.dsh-invest-market-global-name,
.dsh-invest-market-quote-name {
  color: var(--market-muted);
  font-size: 10px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-market-global-price,
.dsh-invest-market-quote-price {
  font-size: 13px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-market-global-meta,
.dsh-invest-market-quote-meta {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 0;
}

.dsh-invest-market-global-pct,
.dsh-invest-market-quote-pct {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  border-radius: 5px;
  font-size: 10px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-market-quote-change {
  color: var(--market-muted);
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-market-quote-change.is-up {
  color: var(--market-up);
}

.dsh-invest-market-quote-change.is-down {
  color: var(--market-down);
}

.dsh-invest-market-global-pct.is-up,
.dsh-invest-market-quote-pct.is-up {
  background: var(--market-up-bg);
}

.dsh-invest-market-global-pct.is-down,
.dsh-invest-market-quote-pct.is-down {
  background: var(--market-down-bg);
}

/*
 * 全球指数（data-layout="regions"）：每组都是「一格三样」，所以格数只有三。
 * 默认的 4 列会让每组空出一列、九个指数只占 3/4 宽 —— 这里按组内格数铺满，
 * 组与组之间仍上下叠；宽屏的并排规则在文末的容器查询里。
 */
.dsh-invest-market-quote-board[data-layout='regions'] {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}

.dsh-invest-market-quote-board[data-layout='regions'] .dsh-invest-market-quote-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

/* ── A 股指数：带分时面积图的卡片 ─────────────────────────────────────── */

.dsh-invest-market-indices {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.dsh-invest-market-index {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 9px 10px 6px;
  border: 0;
  border-radius: 10px;
  background: var(--market-card);
  color: inherit;
  font: inherit;
  text-align: center;
}

.dsh-invest-market-index.is-clickable {
  cursor: pointer;
}

/* 名字与涨跌药丸合成一个居中的整体；名字仍是可截断的那一个。 */
.dsh-invest-market-index-head {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 0;
}

.dsh-invest-market-index-name {
  flex: 0 1 auto;
  max-width: 100%;
  min-width: 0;
  color: var(--market-text-soft);
  font-size: 10.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-market-index-meta {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 0;
  color: var(--market-muted);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-index-change {
  white-space: nowrap;
}

.dsh-invest-market-index-amount {
  min-width: 0;
  color: var(--market-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-market-index-amount::before {
  content: '·';
  margin-right: 5px;
  color: var(--market-border);
}

.dsh-invest-market-index-price {
  font-size: 20px;
  font-weight: 500;
  line-height: 1.15;
  letter-spacing: -0.01em;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-market-index-pct {
  display: inline-flex;
  align-items: center;
  padding: 1px 5px;
  border-radius: 5px;
  font-size: 10px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-market-index-pct.is-up {
  background: var(--market-up-bg);
}

.dsh-invest-market-index-pct.is-down {
  background: var(--market-down-bg);
}

.dsh-invest-market-index-spark {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 38px;
  min-width: 0;
}

.dsh-invest-market-index-spark .dsh-invest-market-chart {
  height: 38px;
}

.dsh-invest-market-index-spark .dsh-invest-market-chart-empty {
  height: 38px;
}

.dsh-invest-market-index-spark-empty {
  color: var(--market-muted);
  font-size: 9.5px;
  line-height: 1.4;
}

.dsh-invest-market-index-spark-pending {
  display: block;
  width: 100%;
  height: 10px;
  border-radius: 3px;
  background: var(--market-skeleton);
}

/* ── 市场脉搏 ─────────────────────────────────────────────────────────── */

.dsh-invest-market-pulse {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.dsh-invest-market-breadth {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.dsh-invest-market-breadth-figures {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-market-breadth-figure {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  min-width: 0;
}

.dsh-invest-market-breadth-figure strong {
  font-size: 18px;
  font-weight: 500;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-breadth-figure span {
  font-size: 10px;
  color: var(--market-text-soft);
}

.dsh-invest-market-breadth-track {
  display: flex;
  height: 8px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--market-skeleton);
}

.dsh-invest-market-breadth-seg {
  height: 100%;
}

.dsh-invest-market-breadth-seg.is-up {
  background: var(--market-up);
}

.dsh-invest-market-breadth-seg.is-down {
  background: var(--market-down);
}

.dsh-invest-market-breadth-seg.is-flat {
  background: var(--market-muted);
  opacity: 0.5;
}

.dsh-invest-market-breadth-foot {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  color: var(--market-muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-turnover {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.dsh-invest-market-turnover-main {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.dsh-invest-market-turnover-amount {
  font-size: 20px;
  font-weight: 500;
  line-height: 1.15;
  letter-spacing: -0.01em;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-turnover-change {
  display: inline-flex;
  align-items: center;
  padding: 1px 5px;
  border-radius: 5px;
  font-size: 10px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-turnover-change.is-up {
  background: var(--market-up-bg);
}

.dsh-invest-market-turnover-change.is-down {
  background: var(--market-down-bg);
}

.dsh-invest-market-turnover-meta {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  color: var(--market-muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-turnover-meta strong {
  color: var(--market-text-soft);
  font-weight: 500;
}

.dsh-invest-market-turnover-series {
  display: flex;
  align-items: flex-end;
  gap: 5px;
  height: 56px;
  padding-top: 2px;
}

.dsh-invest-market-turnover-bar-wrap {
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  justify-items: center;
  gap: 3px;
  flex: 1;
  height: 100%;
  min-width: 0;
}

.dsh-invest-market-turnover-bar {
  align-self: end;
  width: 100%;
  max-width: 22px;
  border-radius: 3px 3px 0 0;
  background: var(--market-skeleton);
}

.dsh-invest-market-turnover-bar.is-latest {
  background: var(--market-accent);
  opacity: 0.75;
}

.dsh-invest-market-turnover-bar-label {
  color: var(--market-muted);
  font-size: 9px;
  white-space: nowrap;
}

/* ── 榜单与热点：同一种行，两种读法 ───────────────────────────────────── */

.dsh-invest-market-movers {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.dsh-invest-market-hotspots {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.dsh-invest-market-rows {
  display: flex;
  flex-direction: column;
  gap: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-market-row {
  position: relative;
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: 5px 2px;
  border-top: 1px solid var(--market-border);
  border-radius: 5px;
}

.dsh-invest-market-row:first-child {
  border-top-color: transparent;
}

.dsh-invest-market-row.is-clickable {
  cursor: pointer;
}

.dsh-invest-market-heat-bar {
  position: absolute;
  top: 3px;
  bottom: 3px;
  left: 0;
  border-radius: 5px;
  background: var(--market-up);
  opacity: 0.09;
  pointer-events: none;
}

.dsh-invest-market-heat-bar.is-down {
  background: var(--market-down);
}

.dsh-invest-market-heat-bar.is-flat {
  background: var(--market-muted);
}

.dsh-invest-market-rank {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 4px;
  color: var(--market-text-soft);
  background: var(--market-skeleton);
  font-size: 10px;
  font-weight: 500;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-rank.is-up {
  color: var(--market-up);
  background: var(--market-up-bg);
}

.dsh-invest-market-rank.is-down {
  color: var(--market-down);
  background: var(--market-down-bg);
}

.dsh-invest-market-identity {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.dsh-invest-market-name {
  font-size: 12px;
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-market-code {
  color: var(--market-muted);
  font-size: 9.5px;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-value {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-market-primary {
  display: inline-flex;
  align-items: center;
  padding: 1px 5px;
  border-radius: 5px;
  font-size: 11.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-market-primary.is-up {
  background: var(--market-up-bg);
}

.dsh-invest-market-primary.is-down {
  background: var(--market-down-bg);
}

.dsh-invest-market-primary.is-flat {
  background: var(--market-skeleton);
}

.dsh-invest-market-secondary {
  color: var(--market-muted);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-market-secondary.is-up {
  color: var(--market-up);
}

.dsh-invest-market-secondary.is-down {
  color: var(--market-down);
}

/* ── 多张榜单并排（ETF / 可转债 / 加密货币） ─────────────────────────── */

.dsh-invest-market-lists {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

/* 四张榜两两并排；三张仍然三列。 */
.dsh-invest-market-lists.is-four {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

/* 两张榜（港股/美股涨跌）并排。 */
.dsh-invest-market-lists.is-two {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

/* ── ETF 行情板 ───────────────────────────────────────────────────────── */

.dsh-invest-market-etf-board {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--market-sheet-stroke);
  border-radius: 12px;
  background: var(--market-sheet);
}

/* 读数带：合计成交额 / 涨跌分布 / 领涨领跌。 */
.dsh-invest-market-etf-summary {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border-bottom: 1px solid var(--market-border);
}

.dsh-invest-market-etf-summary-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 12px 14px;
}

.dsh-invest-market-etf-summary-cell.is-movers {
  grid-column: 1 / -1;
  gap: 4px;
  border-top: 1px solid var(--market-border);
}

.dsh-invest-market-etf-summary-cell:not(.is-movers) + .dsh-invest-market-etf-summary-cell:not(.is-movers) {
  border-left: 1px solid var(--market-border);
}

.dsh-invest-market-etf-summary-label {
  color: var(--market-muted);
  font-size: 10px;
  line-height: 1.4;
}

.dsh-invest-market-etf-summary-value {
  color: var(--market-text);
  font-size: 24px;
  font-weight: 500;
  line-height: 1.15;
  letter-spacing: -0.01em;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-etf-summary-caption {
  color: var(--market-muted);
  font-size: 10px;
}

.dsh-invest-market-etf-summary-counts {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 13px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-etf-summary-counts .is-up {
  color: var(--market-up);
}

.dsh-invest-market-etf-summary-counts .is-down {
  color: var(--market-down);
}

.dsh-invest-market-etf-summary-counts .is-flat {
  color: var(--market-muted);
  font-weight: 400;
}

.dsh-invest-market-etf-breadth {
  display: flex;
  gap: 2px;
  width: 100%;
  height: 3px;
  margin-top: 5px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--market-skeleton);
}

.dsh-invest-market-etf-breadth > span {
  flex-basis: 0;
  height: 100%;
}

.dsh-invest-market-etf-breadth .is-up {
  background: var(--market-up);
}

.dsh-invest-market-etf-breadth .is-down {
  background: var(--market-down);
}

.dsh-invest-market-etf-breadth .is-flat {
  background: var(--market-muted);
  opacity: 0.4;
}

.dsh-invest-market-etf-mover {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr) auto;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  font-size: 11.5px;
}

.dsh-invest-market-etf-mover + .dsh-invest-market-etf-mover {
  border-top: 1px solid var(--market-border);
  padding-top: 3px;
}

.dsh-invest-market-etf-mover-tag {
  color: var(--market-muted);
  font-size: 10px;
}

.dsh-invest-market-etf-mover-name {
  min-width: 0;
  overflow: hidden;
  color: var(--market-text-soft);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-market-etf-mover strong {
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-etf-mover.is-up strong {
  color: var(--market-up);
}

.dsh-invest-market-etf-mover.is-down strong {
  color: var(--market-down);
}

/* 榜单切换：窄栏一次只看一张榜；宽栏切换器会隐藏，三张榜并排。 */
.dsh-invest-market-etf-switch {
  margin: 10px 14px 2px;
  align-self: flex-start;
  background: var(--market-hover);
}

.dsh-invest-market-etf-lanes {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.dsh-invest-market-etf-lane {
  --etf-tone: var(--market-text-soft);
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.dsh-invest-market-etf-lane[data-lane='gainers'] {
  --etf-tone: var(--market-up);
}

.dsh-invest-market-etf-lane[data-lane='losers'] {
  --etf-tone: var(--market-down);
}

.dsh-invest-market-etf-lane[data-active='false'] {
  display: none;
}

.dsh-invest-market-etf-lane-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 10px 12px 2px;
}

.dsh-invest-market-etf-lane-mark {
  flex: none;
  width: 3px;
  height: 12px;
  border-radius: 2px;
  background: var(--etf-tone);
}

.dsh-invest-market-etf-lane-title {
  margin: 0;
  color: var(--market-text);
  font-size: 12px;
  font-weight: 500;
}

.dsh-invest-market-etf-lane-tools {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  min-width: 0;
}

/* 表头与行共用同一套列宽：数字列才真的对齐，而不是各自右浮动。 */
.dsh-invest-market-etf-columns,
.dsh-invest-market-etf-row {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr) 58px 64px;
  align-items: center;
  gap: 8px;
}

.dsh-invest-market-etf-columns {
  padding: 0 12px 4px;
  color: var(--market-muted);
  font-size: 9.5px;
  letter-spacing: 0.02em;
}

.dsh-invest-market-etf-columns > span:nth-child(3),
.dsh-invest-market-etf-columns > span:nth-child(4) {
  text-align: right;
}

.dsh-invest-market-etf-rows {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0 6px 6px;
  list-style: none;
}

.dsh-invest-market-etf-row {
  position: relative;
  padding: 5px 6px;
  border-radius: 6px;
}

.dsh-invest-market-etf-row + .dsh-invest-market-etf-row {
  border-top: 1px solid var(--market-border);
  border-radius: 0;
}

.dsh-invest-market-etf-row[data-rank='1'] {
  box-shadow: inset 2px 0 0 var(--etf-tone);
}

.dsh-invest-market-etf-row.is-clickable {
  cursor: pointer;
}

.dsh-invest-market-etf-rank {
  color: var(--market-muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.dsh-invest-market-etf-row[data-rank='1'] .dsh-invest-market-etf-rank {
  color: var(--market-text);
  font-weight: 500;
}

.dsh-invest-market-etf-fund {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-market-etf-name {
  min-width: 0;
  overflow: hidden;
  color: var(--market-text);
  font-size: 12.5px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-market-etf-meta {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  color: var(--market-muted);
  font-size: 10px;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-etf-price {
  color: var(--market-text-soft);
}

.dsh-invest-market-etf-change {
  font-size: 12.5px;
  font-weight: 500;
  text-align: right;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-etf-change.is-up {
  color: var(--market-up);
}

.dsh-invest-market-etf-change.is-down {
  color: var(--market-down);
}

.dsh-invest-market-etf-change.is-flat {
  color: var(--market-text-soft);
}

.dsh-invest-market-etf-amount {
  color: var(--market-muted);
  font-size: 10.5px;
  text-align: right;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

/* ── 指数估值 ─────────────────────────────────────────────────────────── */

.dsh-invest-market-valuations {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.dsh-invest-market-valuation {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin: 0;
}

.dsh-invest-market-valuation-row {
  display: grid;
  grid-template-columns: 56px minmax(0, 1fr);
  align-items: center;
  gap: 2px 8px;
  min-width: 0;
}

.dsh-invest-market-valuation-row dt {
  color: var(--market-muted);
  font-size: 10.5px;
}

.dsh-invest-market-valuation-row dd {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-valuation-row .dsh-invest-market-percentile {
  grid-column: 2;
}

.dsh-invest-market-valuation-pct {
  color: var(--market-muted);
  font-size: 10px;
}

.dsh-invest-market-percentile {
  display: block;
  height: 3px;
  border-radius: 2px;
  background: var(--market-skeleton);
  overflow: hidden;
}

.dsh-invest-market-percentile-fill {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: var(--market-muted);
}

.dsh-invest-market-percentile-fill.is-cheap {
  background: var(--market-accent);
}

.dsh-invest-market-percentile-fill.is-rich {
  background: var(--market-warn);
}

.dsh-invest-market-valuation-asof {
  color: var(--market-muted);
  font-size: 10px;
}

.dsh-invest-market-valuation-empty {
  margin: 0;
  color: var(--market-muted);
  font-size: 11px;
}

/* ── ETF 概况：一张基金事实表 ─────────────────────────────────────────── */

.dsh-invest-market-etf-profiles {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--market-sheet-stroke);
  border-radius: 12px;
  background: var(--market-sheet);
}

/* 行自己不再是一张灰盒：底色、圆角、内边距全部让给外层的表。 */
.dsh-invest-market-etf-profiles .dsh-invest-market-profile {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: flex-start;
  gap: 4px 16px;
  padding: 12px 14px;
  border-radius: 0;
  background: transparent;
}

.dsh-invest-market-etf-profiles .dsh-invest-market-profile + .dsh-invest-market-profile {
  border-top: 1px solid var(--market-border);
}

.dsh-invest-market-etf-profile-fund {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.dsh-invest-market-etf-profile-name {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-market-etf-profile-name .dsh-invest-market-profile-name {
  min-width: 0;
  overflow: hidden;
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-market-etf-profile-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 10px;
  color: var(--market-muted);
  font-size: 10.5px;
  line-height: 1.5;
}

/* 类型与成立日是两个事实，不是一句话；中间用一条细线隔开。 */
.dsh-invest-market-etf-profile-meta > span + span {
  padding-left: 10px;
  border-left: 1px solid var(--market-border);
}

.dsh-invest-market-etf-profile-nav {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-etf-profile-nav-label {
  color: var(--market-muted);
  font-size: 9.5px;
}

.dsh-invest-market-etf-profile-nav-value {
  color: var(--market-text);
  font-size: 15px;
  font-weight: 500;
  line-height: 1.2;
}

.dsh-invest-market-etf-profile-nav-date {
  color: var(--market-muted);
  font-size: 9.5px;
}

/* ── 加密市场总览 ─────────────────────────────────────────────────────── */

.dsh-invest-market-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 12px;
}

.dsh-invest-market-stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--market-card);
  text-align: center;
}

.dsh-invest-market-stat-label {
  color: var(--market-muted);
  font-size: 10px;
}

.dsh-invest-market-stat-value {
  font-size: 14px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-stat-value.is-up {
  color: var(--market-up);
}

.dsh-invest-market-stat-value.is-down {
  color: var(--market-down);
}

/* ── 涨停池 ───────────────────────────────────────────────────────────── */

.dsh-invest-market-limit-up {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dsh-invest-market-limit-up-count {
  margin: 0;
  color: var(--market-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-limit-up-row {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: 5px 2px;
  border-top: 1px solid var(--market-border);
  border-radius: 5px;
}

.dsh-invest-market-rows.is-limit-up > .dsh-invest-market-limit-up-row:first-child {
  border-top-color: transparent;
}

.dsh-invest-market-limit-up-row.is-clickable {
  cursor: pointer;
}

.dsh-invest-market-limit-up-row > .dsh-invest-market-primary {
  justify-self: end;
}

.dsh-invest-market-limit-up-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-market-limit-up-streak {
  flex: none;
  padding: 0 5px;
  border-radius: 4px;
  color: var(--market-up);
  background: var(--market-up-bg);
  font-size: 9.5px;
  font-weight: 500;
  white-space: nowrap;
}

.dsh-invest-market-limit-up-row.is-clickable:focus-visible {
  outline: 2px solid var(--market-accent);
  outline-offset: -1px;
}

/* ── 资讯 ─────────────────────────────────────────────────────────────── */

.dsh-invest-market-news-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  align-items: start;
}

.dsh-invest-market-news {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-market-news-item {
  display: grid;
  grid-template-columns: 38px minmax(0, 1fr);
  column-gap: 8px;
  row-gap: 3px;
  padding: 6px 0;
  border-top: 1px solid var(--market-border);
}

.dsh-invest-market-news-item:first-child {
  border-top-color: transparent;
  padding-top: 0;
}

.dsh-invest-market-news-time {
  color: var(--market-muted);
  font-size: 10px;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-news-title {
  color: var(--market-text);
  font-size: 12px;
  line-height: 1.45;
  text-decoration: none;
  overflow-wrap: anywhere;
}

.dsh-invest-market-news-item.is-lead .dsh-invest-market-news-title {
  font-size: 13px;
  font-weight: 500;
}

.dsh-invest-market-news-title:hover {
  text-decoration: underline;
}

.dsh-invest-market-news-summary {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--market-text-soft);
  font-size: 11px;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.dsh-invest-market-news.is-wire {
  gap: 0;
}

.dsh-invest-market-news.is-wire .dsh-invest-market-news-item {
  position: relative;
  padding-left: 14px;
  border-top: 0;
}

.dsh-invest-market-news.is-wire .dsh-invest-market-news-item::before {
  content: '';
  position: absolute;
  top: 13px;
  left: 1px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--market-muted);
}

.dsh-invest-market-news.is-wire .dsh-invest-market-news-item::after {
  content: '';
  position: absolute;
  top: 20px;
  bottom: 2px;
  left: 3px;
  width: 1px;
  background: var(--market-divider);
}

.dsh-invest-market-news.is-wire .dsh-invest-market-news-item:last-child::after {
  display: none;
}

/* ── 状态：失败 / 空 / 加载 ───────────────────────────────────────────── */

.dsh-invest-market-notice {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 7px;
  color: var(--market-text-soft);
  background: var(--market-warn-bg);
  font-size: 11px;
}

.dsh-invest-market-notice-text {
  flex: none;
  color: var(--market-text);
}

.dsh-invest-market-notice-detail {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--market-muted);
}

.dsh-invest-market-text-button {
  flex: none;
  margin-left: auto;
  padding: 2px 8px;
  border: 1px solid var(--market-border);
  border-radius: 6px;
  color: var(--market-text);
  background: transparent;
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-market-empty {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  color: var(--market-muted);
  font-size: 11px;
}

.dsh-invest-market-empty-title {
  color: var(--market-text-soft);
  font-size: 11px;
  font-weight: 500;
}

.dsh-invest-market-empty-detail {
  font-size: 10px;
}

.dsh-invest-market-empty-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 14px 16px;
  border-radius: 10px;
  background: var(--market-card);
}

.dsh-invest-market-empty-card p {
  margin: 0;
  color: var(--market-text-soft);
  font-size: 12px;
  line-height: 1.5;
}

.dsh-invest-market-empty-card strong {
  font-size: 13px;
  font-weight: 500;
}

.dsh-invest-market-empty-card-action {
  padding: 4px 10px;
  border: 1px solid var(--market-border);
  border-radius: 8px;
  background: transparent;
  color: var(--market-text);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-market-guide-entry {
  display: flex;
  justify-content: flex-start;
}

.dsh-invest-market-hint {
  margin: 0;
  color: var(--market-muted);
  font-size: 10px;
  line-height: 1.45;
}

.dsh-invest-market-loading {
  min-height: 40px;
}

.dsh-invest-market-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}

@keyframes dsh-invest-market-shimmer {
  from { opacity: 0.45; }
  to { opacity: 1; }
}

.dsh-invest-market-skeleton-rows {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.dsh-invest-market-skeleton-row {
  display: block;
  height: 11px;
  border-radius: 4px;
  background: var(--market-skeleton);
  animation: dsh-invest-market-shimmer 1.1s ease-in-out infinite alternate;
}

/* ── 分时缩略图 ───────────────────────────────────────────────────────── */

.dsh-invest-market-chart {
  display: block;
  width: 100%;
  height: 56px;
}

.dsh-invest-market-chart-area {
  fill: var(--market-accent);
  opacity: 0.14;
  stroke: none;
}

.dsh-invest-market-chart.is-up .dsh-invest-market-chart-area {
  fill: var(--market-up);
}

.dsh-invest-market-chart.is-down .dsh-invest-market-chart-area {
  fill: var(--market-down);
}

.dsh-invest-market-chart-baseline {
  stroke: var(--market-border);
  stroke-width: 1;
  stroke-dasharray: 3 3;
}

.dsh-invest-market-chart-average {
  stroke: var(--market-muted);
  stroke-width: 1;
  stroke-dasharray: 2 2;
  opacity: 0.7;
}

.dsh-invest-market-chart-price {
  stroke: var(--market-accent);
  stroke-width: 1.5;
  stroke-linejoin: round;
  stroke-linecap: round;
}

.dsh-invest-market-chart.is-up .dsh-invest-market-chart-price {
  stroke: var(--market-up);
}

.dsh-invest-market-chart.is-down .dsh-invest-market-chart-price {
  stroke: var(--market-down);
}

.dsh-invest-market-chart-empty {
  display: grid;
  place-items: center;
  width: 100%;
  height: 56px;
  border-radius: 6px;
  color: var(--market-muted);
  background: var(--market-skeleton);
  font-size: 10px;
}

/* ── quote-only 详情：报价卡与日内区间 ───────────────────────────────── */

.dsh-invest-market-quote {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.dsh-invest-market-facts.is-quote {
  grid-template-columns: repeat(auto-fit, minmax(104px, 1fr));
  gap: 8px;
}

.dsh-invest-market-facts.is-quote > div {
  padding: 9px 11px;
  border-radius: 8px;
  background: var(--market-card);
}

.dsh-invest-market-facts.is-quote dt {
  font-size: 10px;
}

.dsh-invest-market-facts.is-quote dd {
  margin-top: 4px;
  font-size: 15px;
  font-weight: 500;
}

.dsh-invest-market-range {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dsh-invest-market-range-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  color: var(--market-muted);
  font-size: 11px;
}

.dsh-invest-market-range-track {
  position: relative;
  height: 6px;
  border-radius: 999px;
  background: var(--market-skeleton);
}

.dsh-invest-market-range-marker {
  position: absolute;
  top: -3px;
  width: 2px;
  height: 12px;
  border-radius: 1px;
  background: var(--market-text);
}

.dsh-invest-market-range-labels {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  color: var(--market-muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

/* ── 详情 tab（与页面共用状态件） ─────────────────────────────────────── */

.dsh-invest-market-facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: 8px;
  margin: 0;
}

.dsh-invest-market-facts > div {
  padding: 8px;
  border-radius: 6px;
  background: var(--dsh-color-fill-secondary, rgb(127 127 127 / 8%));
}

.dsh-invest-market-facts dt {
  opacity: 0.62;
  font-size: 0.86em;
}

.dsh-invest-market-facts dd {
  margin: 3px 0 0;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.dsh-invest-market-ownership {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.dsh-invest-market-ownership-section {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dsh-invest-market-ownership-title {
  margin: 0;
  font-size: 0.95em;
  opacity: 0.76;
}

.dsh-invest-market-research-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 7px 4px;
  border-bottom: 1px solid var(--dsh-color-border-subtle, rgb(127 127 127 / 16%));
}

.dsh-invest-market-research-title {
  color: inherit;
  font-weight: 550;
  text-decoration: none;
}

.dsh-invest-market-research-title:hover {
  text-decoration: underline;
}

.dsh-invest-market-research-meta {
  opacity: 0.66;
  font-size: 0.92em;
}

.dsh-invest-market-data-table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-data-table th,
.dsh-invest-market-data-table td {
  padding: 5px 6px;
  border-bottom: 1px solid var(--dsh-color-border-subtle, rgb(127 127 127 / 16%));
  text-align: right;
  white-space: nowrap;
}

.dsh-invest-market-data-table th:first-child,
.dsh-invest-market-data-table td:first-child {
  text-align: left;
}

.dsh-invest-market-fund-flow-summary {
  display: flex;
  gap: 10px;
  align-items: baseline;
  padding: 6px 4px;
}

.dsh-invest-market-data-table .is-up {
  color: var(--dsh-color-danger, #d33);
}

.dsh-invest-market-data-table .is-down {
  color: var(--dsh-color-success, #080);
}

.dsh-invest-market-detail-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-market-board-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  gap: 8px;
  align-items: center;
  width: 100%;
  padding: 7px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-market-board-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-market-board-code {
  opacity: 0.6;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-change {
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-change.is-up {
  color: var(--dsh-color-danger, #d33);
}

.dsh-invest-market-change.is-down {
  color: var(--dsh-color-success, #080);
}

.dsh-invest-market-detail-tab {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-market-detail-page {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.dsh-invest-market-detail-page > * {
  flex: 1 1 auto;
  min-height: 0;
}

/* ── ETF 详情报价带（market:etf 模板） ──────────────────────────────── */

.dsh-invest-market-etf-hero {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px 10px;
  border-bottom: 1px solid var(--market-border);
}

.dsh-invest-market-etf-hero-top {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}

.dsh-invest-market-etf-hero .dsh-invest-instrument-price {
  gap: 8px;
}

.dsh-invest-market-etf-hero-change {
  align-self: center;
  color: var(--market-muted);
  font-size: 12px;
  font-style: normal;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-etf-hero-tags {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 12px;
  width: 100%;
}

.dsh-invest-market-etf-tag {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  padding: 2px 6px;
  border-radius: 5px;
  color: var(--market-text-soft);
  background: var(--market-card);
  font-size: 10px;
  white-space: nowrap;
}

.dsh-invest-market-etf-hero-nav {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-etf-hero-nav-label {
  color: var(--market-muted);
  font-size: 10px;
}

.dsh-invest-market-etf-hero-nav-value {
  color: var(--market-text);
  font-size: 13px;
  font-weight: 500;
}

.dsh-invest-market-etf-hero-nav-premium {
  font-size: 11px;
  font-style: normal;
  font-weight: 500;
}

.dsh-invest-market-etf-hero-nav-premium.is-up {
  color: var(--market-up);
}

.dsh-invest-market-etf-hero-nav-premium.is-down {
  color: var(--market-down);
}

/* 今日区间：一条线 + 一个现价点；低高写在两端，不另占一行 facts。 */
.dsh-invest-market-etf-range {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.dsh-invest-market-etf-range-label {
  color: var(--market-muted);
  font-size: 9.5px;
}

.dsh-invest-market-etf-range-track {
  position: relative;
  display: block;
  height: 4px;
  border-radius: 2px;
  background: var(--market-skeleton);
}

.dsh-invest-market-etf-range-fill {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  border-radius: 2px;
  background: var(--market-text-soft);
  opacity: 0.28;
}

.dsh-invest-market-etf-range-dot {
  position: absolute;
  top: 50%;
  width: 8px;
  height: 8px;
  margin-left: -4px;
  border-radius: 50%;
  background: var(--market-text);
  box-shadow: 0 0 0 2px var(--market-sheet, transparent);
  transform: translateY(-50%);
}

.dsh-invest-market-etf-range.is-up .dsh-invest-market-etf-range-dot {
  background: var(--market-up);
}

.dsh-invest-market-etf-range.is-down .dsh-invest-market-etf-range-dot {
  background: var(--market-down);
}

.dsh-invest-market-etf-range-ends {
  display: flex;
  justify-content: space-between;
  color: var(--market-muted);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-etf-hero-facts {
  grid-template-columns: repeat(auto-fit, minmax(112px, 1fr));
  gap: 4px 16px;
  margin-top: 2px;
}

/* 核心 facts 是「标签左、值右」；ETF 的四个数更短，紧凑成「标签值」一对更好读。 */
.dsh-invest-market-etf-hero-facts .dsh-invest-instrument-fact {
  justify-content: flex-start;
  gap: 8px;
}

.dsh-invest-market-constituents {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

/* 名单自己的搜索：只在行数过阈值时出现（见 constituent-list.tsx）。 */
.dsh-invest-market-constituent-search {
  display: flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  height: 28px;
  margin: 2px 0 3px;
  padding: 0 8px;
  border: 1px solid var(--market-border);
  border-radius: 6px;
  background: var(--market-card);
}

.dsh-invest-market-constituent-search:focus-within {
  border-color: color-mix(in srgb, var(--market-accent) 60%, transparent);
}

.dsh-invest-market-constituent-search-icon {
  flex: none;
  color: var(--market-muted);
}

.dsh-invest-market-constituent-search-input {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0;
  border: 0;
  outline: 0;
  color: var(--market-text);
  background: transparent;
  font: inherit;
  font-size: 12px;
}

.dsh-invest-market-constituent-search-input::placeholder {
  color: var(--market-muted);
}

.dsh-invest-market-constituent-row.is-static {
  cursor: default;
}

.dsh-invest-market-constituent-more {
  align-self: center;
  /* 共用 text-button 的 margin-left:auto 会把它推到右边；这里两个方向都 auto 才是居中。 */
  margin-inline: auto;
  margin-top: 8px;
}

.dsh-invest-market-constituent-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  color: var(--market-muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-constituent-index {
  letter-spacing: 0.04em;
}

/*
 * 表头与行共用同一套网格：名次、身份（两行）、权重、箭头。数字列右对齐，
 * 名称列吃掉剩余宽度 —— 窄栏里先裁名称，不许把权重挤出可视区。
 */
.dsh-invest-market-constituent-columns {
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr) auto 14px;
  align-items: center;
  gap: 6px;
  padding: 0 2px 2px;
  color: var(--market-muted);
  font-size: 9.5px;
  letter-spacing: 0.04em;
}

.dsh-invest-market-constituent-column-name {
  grid-column: 2;
}

.dsh-invest-market-constituent-column-weight {
  grid-column: 3;
  min-width: 64px;
  text-align: right;
}

.dsh-invest-market-constituent-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-market-constituent-row {
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr) auto 14px;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 40px;
  padding: 4px 2px;
  border: 0;
  border-top: 1px solid var(--market-border);
  color: inherit;
  background: transparent;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-market-constituent-list li:first-child .dsh-invest-market-constituent-row {
  border-top: 0;
}

.dsh-invest-market-constituent-columns.is-quoted.is-weighted,
.dsh-invest-market-constituent-row.is-quoted.is-weighted {
  grid-template-columns: 22px minmax(0, 1fr) auto auto 14px;
}

.dsh-invest-market-constituent-row:focus-visible {
  outline: 2px solid var(--market-accent);
  outline-offset: -1px;
}

.dsh-invest-market-constituent-rank {
  padding-right: 2px;
  color: var(--market-muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.dsh-invest-market-constituent-identity {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-market-constituent-name {
  min-width: 0;
  overflow: hidden;
  color: var(--market-text);
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-market-constituent-meta {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  color: var(--market-muted);
  font-size: 10px;
  line-height: 1.2;
}

.dsh-invest-market-constituent-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.2px;
}

.dsh-invest-market-constituent-dot {
  opacity: 0.65;
}

.dsh-invest-market-constituent-market {
  letter-spacing: 0.04em;
}

.dsh-invest-market-constituent-weight-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  min-width: 64px;
}

.dsh-invest-market-constituent-weight {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.dsh-invest-market-constituent-weight-track {
  width: 64px;
  height: 2px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--market-border);
}

.dsh-invest-market-constituent-weight-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--market-accent);
  opacity: 0.7;
}

.dsh-invest-market-constituent-quote {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  min-width: 62px;
}

.dsh-invest-market-constituent-price {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.dsh-invest-market-constituent-pct {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.dsh-invest-market-constituent-price.is-up,
.dsh-invest-market-constituent-pct.is-up {
  color: var(--market-up);
}

.dsh-invest-market-constituent-price.is-down,
.dsh-invest-market-constituent-pct.is-down {
  color: var(--market-down);
}

.dsh-invest-market-constituent-price.is-flat,
.dsh-invest-market-constituent-pct.is-flat {
  color: var(--market-text-soft);
}

.dsh-invest-market-constituent-price.is-empty,
.dsh-invest-market-constituent-pct.is-empty {
  color: var(--market-muted);
}

.dsh-invest-market-constituent-chevron {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--market-muted);
  opacity: 0.5;
}

.dsh-invest-market-constituent-nomatch {
  margin: 8px 0;
  color: var(--market-muted);
  font-size: 11px;
}

/* ── 涨跌停情绪 ───────────────────────────────────────────────────────── */

.dsh-invest-market-sentiment {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.dsh-invest-market-sentiment-figures {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.dsh-invest-market-sentiment-figure {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-market-sentiment-figure strong {
  font-size: 19px;
  font-weight: 500;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-market-sentiment-figure span {
  color: var(--market-muted);
  font-size: 10px;
  white-space: nowrap;
}

.dsh-invest-market-sentiment-figure.is-warn strong {
  color: var(--market-warn);
}

.dsh-invest-market-sentiment-track {
  display: flex;
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--market-skeleton);
}

.dsh-invest-market-sentiment-seg {
  height: 100%;
}

.dsh-invest-market-sentiment-seg.is-up {
  background: var(--market-up);
}

.dsh-invest-market-sentiment-seg.is-warn {
  background: var(--market-warn);
}

.dsh-invest-market-sentiment-seg.is-down {
  background: var(--market-down);
}

.dsh-invest-market-sentiment-ladder {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  min-width: 0;
}

.dsh-invest-market-sentiment-ladder-label {
  flex: none;
  padding-bottom: 15px;
  color: var(--market-muted);
  font-size: 10px;
  white-space: nowrap;
}

.dsh-invest-market-sentiment-rungs {
  display: flex;
  flex: 1 1 auto;
  align-items: flex-end;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-market-sentiment-rung {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-market-sentiment-rung-count {
  color: var(--market-text-soft);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-market-sentiment-rung-bar-track {
  display: flex;
  align-items: flex-end;
  width: 100%;
  height: 26px;
}

.dsh-invest-market-sentiment-rung-bar {
  width: 100%;
  max-width: 22px;
  border-radius: 3px 3px 0 0;
  background: color-mix(in srgb, var(--market-up) 55%, transparent);
}

.dsh-invest-market-sentiment-rung-label {
  color: var(--market-muted);
  font-size: 9px;
  white-space: nowrap;
}

.dsh-invest-market-sentiment-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  color: var(--market-muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

/* ── 板块热力 ─────────────────────────────────────────────────────────── */

.dsh-invest-market-heat {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
  gap: 4px;
}

.dsh-invest-market-heat-cell {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  padding: 7px 8px;
  border: 0;
  border-radius: 8px;
  background: var(--market-card);
  color: inherit;
  font: inherit;
  text-align: left;
}

.dsh-invest-market-heat-cell.is-clickable {
  cursor: pointer;
}

.dsh-invest-market-heat-cell.is-up-1 {
  background: color-mix(in srgb, var(--market-up) 8%, var(--market-card));
}

.dsh-invest-market-heat-cell.is-up-2 {
  background: color-mix(in srgb, var(--market-up) 15%, var(--market-card));
}

.dsh-invest-market-heat-cell.is-up-3 {
  background: color-mix(in srgb, var(--market-up) 24%, var(--market-card));
}

.dsh-invest-market-heat-cell.is-up-4 {
  background: color-mix(in srgb, var(--market-up) 36%, var(--market-card));
}

.dsh-invest-market-heat-cell.is-down-1 {
  background: color-mix(in srgb, var(--market-down) 8%, var(--market-card));
}

.dsh-invest-market-heat-cell.is-down-2 {
  background: color-mix(in srgb, var(--market-down) 15%, var(--market-card));
}

.dsh-invest-market-heat-cell.is-down-3 {
  background: color-mix(in srgb, var(--market-down) 24%, var(--market-card));
}

.dsh-invest-market-heat-cell.is-down-4 {
  background: color-mix(in srgb, var(--market-down) 36%, var(--market-card));
}

.dsh-invest-market-heat-name {
  color: var(--market-text-soft);
  font-size: 10px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-market-heat-pct {
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-heat-flow {
  color: var(--market-muted);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ── 涨跌分布 / 大小盘 / 昨日涨停表现 / 跨资产条 ─────────────────────── */

.dsh-invest-market-distribution {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.dsh-invest-market-distribution-figures {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.dsh-invest-market-distribution-figure {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
}

.dsh-invest-market-distribution-figure strong {
  font-size: 16px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-distribution-figure span,
.dsh-invest-market-distribution-total {
  color: var(--market-muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-distribution-bars {
  display: flex;
  align-items: flex-end;
  gap: 2px;
}

.dsh-invest-market-distribution-column {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-market-distribution-count {
  color: var(--market-muted);
  font-size: 8.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-market-distribution-track {
  display: flex;
  align-items: flex-end;
  width: 100%;
  height: 56px;
}

.dsh-invest-market-distribution-bar {
  width: 100%;
  border-radius: 2px 2px 0 0;
}

.dsh-invest-market-distribution-bar.is-up {
  background: var(--market-up);
  opacity: 0.75;
}

.dsh-invest-market-distribution-bar.is-down {
  background: var(--market-down);
  opacity: 0.75;
}

.dsh-invest-market-distribution-bar.is-flat {
  background: var(--market-muted);
  opacity: 0.5;
}

.dsh-invest-market-distribution-axis {
  display: flex;
  justify-content: space-between;
  color: var(--market-muted);
  font-size: 9px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-size {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.dsh-invest-market-size-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.dsh-invest-market-size-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  min-width: 0;
  padding: 6px 4px;
  border: 0;
  border-radius: 8px;
  background: var(--market-card);
  color: inherit;
  font: inherit;
  text-align: center;
}

.dsh-invest-market-size-cell.is-clickable {
  cursor: pointer;
}

.dsh-invest-market-size-name {
  color: var(--market-muted);
  font-size: 10px;
  white-space: nowrap;
}

.dsh-invest-market-size-pct {
  font-size: 14px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-market-size-price {
  color: var(--market-muted);
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-market-size-spread {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-limit-review {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-invest-market-limit-review-figures {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.dsh-invest-market-limit-review-figure {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-market-limit-review-figure strong {
  font-size: 19px;
  font-weight: 500;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-market-limit-review-figure span {
  color: var(--market-muted);
  font-size: 10px;
  white-space: nowrap;
}

.dsh-invest-market-limit-review-figure.is-neutral strong {
  color: var(--market-text);
}

.dsh-invest-market-limit-review-track {
  display: flex;
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--market-skeleton);
}

.dsh-invest-market-limit-review-seg {
  height: 100%;
}

.dsh-invest-market-limit-review-seg.is-up {
  background: var(--market-up);
}

.dsh-invest-market-limit-review-seg.is-down {
  background: var(--market-down);
}

.dsh-invest-market-limit-review-seg.is-flat {
  background: var(--market-muted);
  opacity: 0.5;
}

.dsh-invest-market-limit-review-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  color: var(--market-muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-market-cross-asset {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 6px;
}

.dsh-invest-market-cross-asset-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  min-width: 0;
  padding: 7px 8px;
  border: 0;
  border-radius: 8px;
  background: var(--market-card);
  color: inherit;
  font: inherit;
  text-align: left;
}

.dsh-invest-market-cross-asset-cell.is-error {
  cursor: pointer;
}

.dsh-invest-market-cross-asset-name {
  max-width: 100%;
  overflow: hidden;
  color: var(--market-muted);
  font-size: 9.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-market-cross-asset-price {
  font-size: 14px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-market-cross-asset-meta {
  display: flex;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
  color: var(--market-muted);
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* ── 交互态 ───────────────────────────────────────────────────────────── */

.dsh-invest-market-icon-button:focus-visible,
.dsh-invest-market-text-button:focus-visible,
.dsh-invest-market-news-title:focus-visible,
.dsh-invest-market-empty-card-action:focus-visible {
  outline: 2px solid var(--market-accent);
  outline-offset: 1px;
}

.dsh-invest-market-root .dsh-invest-market-index.is-clickable:focus-visible,
.dsh-invest-market-root .dsh-invest-market-global-item.is-clickable:focus-visible,
.dsh-invest-market-root .dsh-invest-market-quote-item.is-clickable:focus-visible,
.dsh-invest-market-root .dsh-invest-market-row.is-clickable:focus-visible,
.dsh-invest-market-root .dsh-invest-market-etf-row.is-clickable:focus-visible,
.dsh-invest-market-root .dsh-invest-market-heat-cell.is-clickable:focus-visible,
.dsh-invest-market-root .dsh-invest-market-cross-asset-cell.is-error:focus-visible {
  outline: 2px solid var(--market-accent);
  outline-offset: -1px;
}

@media (hover: hover) {
  .dsh-invest-market-icon-button:hover {
    color: var(--market-text);
    background: var(--market-hover);
  }

  .dsh-invest-market-chip.is-action:hover {
    background: var(--market-hover);
  }

  .dsh-invest-market-text-button:hover {
    background: var(--market-hover);
  }

  .dsh-invest-market-empty-card-action:hover {
    background: var(--market-hover);
  }

  .dsh-invest-market-index.is-clickable:hover {
    background: var(--market-card-hover);
  }

  .dsh-invest-market-global-item.is-clickable:hover,
  .dsh-invest-market-quote-item.is-clickable:hover {
    background: var(--market-hover);
  }

  .dsh-invest-market-row.is-clickable:hover {
    background: var(--market-hover);
  }

  .dsh-invest-market-etf-row.is-clickable:hover {
    background: var(--market-hover);
  }

  .dsh-invest-market-cross-asset-cell.is-error:hover {
    background: var(--market-hover);
  }

  .dsh-invest-market-board-row:hover {
    background: var(--market-hover);
  }

  .dsh-invest-market-constituent-row:hover {
    background: var(--market-hover);
  }

  .dsh-invest-market-constituent-row.is-static:hover {
    background: transparent;
  }

  .dsh-invest-market-constituent-row:hover .dsh-invest-market-constituent-chevron {
    color: var(--market-accent);
    opacity: 1;
  }


  .dsh-invest-market-category-row:hover {
    background: var(--market-hover);
  }

  .dsh-invest-market-limit-up-row.is-clickable:hover {
    background: var(--market-hover);
  }

  .dsh-invest-market-segment:hover {
    background: var(--market-hover);
  }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-market-skeleton-row {
    animation: none;
  }

  .dsh-invest-market-pager,
  .dsh-invest-market-pager-viewport {
    transition: none;
  }
}

/* ── 宽度分档（容器查询） ─────────────────────────────────────────────── */

@container (max-width: 1000px) {
  .dsh-invest-market-movers,
  .dsh-invest-market-lists {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/* 只剩一格时不要留半张空表。 */
.dsh-invest-market-etf-summary[data-cells='1'] {
  grid-template-columns: minmax(0, 1fr);
}

.dsh-invest-market-etf-summary[data-cells='1'] .dsh-invest-market-etf-summary-cell.is-movers {
  grid-column: auto;
  border-top: 0;
}

/* 行情板：读数带在 820px 以上三格，榜单在 940px 以上并排。 */
@container (min-width: 820px) {
  .dsh-invest-market-etf-summary[data-cells='3'] {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .dsh-invest-market-etf-summary-cell.is-movers {
    grid-column: auto;
    border-top: 0;
  }

  .dsh-invest-market-etf-summary-cell + .dsh-invest-market-etf-summary-cell {
    border-left: 1px solid var(--market-border);
  }
}

@container (min-width: 940px) {
  .dsh-invest-market-etf-switch {
    display: none;
  }

  .dsh-invest-market-etf-lanes {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  }

  .dsh-invest-market-etf-lane,
  .dsh-invest-market-etf-lane[data-active='false'] {
    display: flex;
  }

  .dsh-invest-market-etf-lane + .dsh-invest-market-etf-lane {
    border-left: 1px solid var(--market-border);
  }
}

@container (max-width: 680px) {
  .dsh-invest-market-valuations {
    grid-template-columns: minmax(0, 1fr);
  }

  .dsh-invest-market-lists,
  .dsh-invest-market-lists.is-four,
  .dsh-invest-market-lists.is-two {
    grid-template-columns: minmax(0, 1fr);
  }

  .dsh-invest-market-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .dsh-invest-market-global-grid,
  .dsh-invest-market-quote-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .dsh-invest-market-cross-asset {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@container (max-width: 620px) {
  .dsh-invest-market-indices {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .dsh-invest-market-news-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@container (max-width: 560px) {
  .dsh-invest-market-pulse,
  .dsh-invest-market-movers {
    grid-template-columns: minmax(0, 1fr);
  }
}

@container (max-width: 430px) {
  .dsh-invest-market-hotspots {
    grid-template-columns: minmax(0, 1fr);
  }

  .dsh-invest-market-sentiment-figures {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .dsh-invest-market-heat {
    grid-template-columns: repeat(auto-fill, minmax(88px, 1fr));
  }

  .dsh-invest-market-distribution-count {
    display: none;
  }
}

@container (max-width: 420px) {
  .dsh-invest-market-global-grid,
  .dsh-invest-market-quote-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/*
 * 三格正好是「一格三样」的组数，手机上一行放得下；只有窄到 300px 以下的
 * dock 才退两列（再窄价码要折成省略号）。
 */
@container (max-width: 300px) {
  .dsh-invest-market-quote-board[data-layout='regions'] .dsh-invest-market-quote-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/*
 * 宽栏的全球指数：三块区域并成三栏，栏内三格改成横排一行。
 * 居中三行的格子在 900px 以上的栏里会摊成三片留白；横排让名字靠左、
 * 价格与涨跌靠右，9 个指数收成一块表，宽出来的地方由三栏一起吃掉。
 */
@container (min-width: 900px) {
  .dsh-invest-market-quote-board[data-layout='regions'] {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px 20px;
  }

  .dsh-invest-market-quote-board[data-layout='regions'] .dsh-invest-market-quote-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }

  .dsh-invest-market-quote-board[data-layout='regions'] .dsh-invest-market-quote-item {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: baseline;
    column-gap: 10px;
    padding: 4px 2px;
    text-align: left;
  }

  .dsh-invest-market-quote-board[data-layout='regions'] .dsh-invest-market-quote-item + .dsh-invest-market-quote-item {
    border-top: 1px solid var(--market-border);
  }

  .dsh-invest-market-quote-board[data-layout='regions'] .dsh-invest-market-quote-name {
    text-align: left;
  }

  .dsh-invest-market-quote-board[data-layout='regions'] .dsh-invest-market-quote-meta {
    justify-content: flex-end;
  }
}

/* 页头三栏放不下时改成上下两行：标题一行，搜索整行。 */
@container (max-width: 430px) {
  .dsh-invest-market-hero-inner {
    grid-template-columns: minmax(0, 1fr);
    row-gap: 8px;
  }

  .dsh-invest-market-hero-spacer {
    display: none;
  }

  .dsh-invest-market-search-trigger {
    max-width: none;
  }
}

@container (max-width: 360px) {

  .dsh-invest-market-indices {
    grid-template-columns: minmax(0, 1fr);
  }
}

/*
 * 262–320px 的 dock / 分栏：权重列先让位，保住名称与当前页行情。
 * 只挂在详情页的命名容器上，避免和行情页自己的宽度分档互相影响。
 */
@container dsh-invest-instrument (max-width: 320px) {
  .dsh-invest-market-constituent-columns,
  .dsh-invest-market-constituent-row,
  .dsh-invest-market-constituent-columns.is-quoted.is-weighted,
  .dsh-invest-market-constituent-row.is-quoted.is-weighted {
    grid-template-columns: 22px minmax(0, 1fr) auto 14px;
  }

  .dsh-invest-market-constituent-weight-cell,
  .dsh-invest-market-constituent-column-weight {
    display: none;
  }
}

@media (pointer: coarse) {
  .dsh-invest-market-search-trigger {
    min-height: 40px;
  }

  .dsh-invest-market-layout-customize {
    min-height: 40px;
  }

  .dsh-invest-market-icon-button {
    width: 40px;
    height: 40px;
  }

  .dsh-invest-market-tab {
    min-height: 44px;
    padding-inline: 14px;
  }

  .dsh-invest-market-text-button {
    min-height: 40px;
    padding: 8px 12px;
    font-size: 12px;
  }

  .dsh-invest-market-row {
    padding-block: 8px;
  }

  .dsh-invest-market-etf-row {
    min-height: 40px;
    padding-block: 8px;
  }

  .dsh-invest-market-etf-lane-tools .dsh-invest-market-chip.is-action {
    min-height: 40px;
    padding-inline: 10px;
  }

  .dsh-invest-market-limit-up-row {
    padding-block: 8px;
  }

  .dsh-invest-market-segment {
    min-height: 40px;
    padding-inline: 16px;
  }

  .dsh-invest-market-category-row {
    min-height: 44px;
  }

  .dsh-invest-market-constituent-row {
    min-height: 44px;
  }

  /* 宽栏的全球指数把格压成一行，触屏上要补回可点的行高。 */
  .dsh-invest-market-quote-board[data-layout='regions'] .dsh-invest-market-quote-item {
    min-height: 40px;
    align-items: center;
  }

  .dsh-invest-market-constituent-search {
    height: 36px;
  }


  /*
   * iOS Safari 在输入框字号小于 16px 时会自动放大整页；缩回去要用户手动捏合，
   * 而这一下会连带把详情页的滚动位置弄丢。
   */
  .dsh-invest-market-constituent-search-input {
    font-size: 16px;
  }
}
`;

/** 样式元素 id（幂等注入的判据）。 */
const STYLE_ID = 'dsh-invest-market-styles';

/**
 * 注入样式（只注入一份）。
 * @param doc - 文档；缺省用全局 `document`。
 * @returns 本次是否真的插入了。
 */
export function ensureStyles(
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
): boolean {
  if (doc === undefined) return false;
  if (doc.getElementById(STYLE_ID) !== null) return false;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = MARKET_CSS;
  doc.head.appendChild(style);
  return true;
}
