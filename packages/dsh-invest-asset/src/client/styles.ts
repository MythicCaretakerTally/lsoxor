// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 本插件的样式表(作用域化 + 容器查询)。
 *
 * 三条规矩与核心一致:
 *  1. 每个顶层选择器都以 `.dsh-invest-asset-*` 开头 —— 这是宿主界面里的一个页面,
 *     裸元素选择器或与宿主撞名的类会污染整个 DSH;
 *  2. 主题令牌只用宿主声明过的名字,并且都带 fallback(读不到时仍有可读颜色);
 *  3. 响应式走容器查询,不用视口 media:侧栏宽度跟随折叠/拖拽,而视口不动。
 *
 * 这一版不再用描边卡片分隔信息:分区靠发丝线与留白,数字靠字号与墨色分级。
 *
 * @module dsh-invest-asset/client/styles
 */

export const ASSET_CSS = `
.dsh-invest-asset-root {
  /*
   * 涨=红、跌=绿,与自选/K 线的中文口径一致;多/空不是涨跌,用品牌色与警示色。
   * 颜色只作为**语义**给类用,数据本身不带方向假设。
   */
  --asset-up: var(--dsh-invest-up, var(--dsw-alias-state-error-primary, #f6465d));
  --asset-down: var(--dsh-invest-down, var(--dsw-alias-state-success-primary, #0ecb81));
  /* 错误提示用宿主的状态色,不复用「涨」那条语义。 */
  --asset-error: var(--dsw-alias-state-error-primary, #f6465d);
  --asset-muted: var(--dsw-alias-label-tertiary, #8a8f98);
  --asset-border: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --asset-bg: var(--dsw-alias-bg-base, transparent);
  --asset-hover: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  /* 展开的组合落在这层浅底上;比 hover 更轻,两者不会互相盖住。 */
  --asset-sheet: color-mix(in srgb, var(--asset-text) 4%, transparent);
  --asset-text: var(--dsw-alias-label-primary, #e6e8eb);
  --asset-text-soft: var(--dsw-alias-label-secondary, #a8adb5);
  --asset-accent: #4d8dff;
  --asset-warn: var(--dsw-alias-state-warn-primary, #d99a2b);
  --asset-long: var(--asset-accent);
  --asset-short: var(--asset-warn);
  --asset-rule: color-mix(in srgb, var(--asset-border) 55%, transparent);
  /* 页面只有一条内容轴:页头、页签、hero、账目都从这里起。 */
  --asset-inset: 14px;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: auto;
  color: var(--asset-text);
  background: var(--asset-bg);
  container-type: inline-size;
  font-size: 13px;
  line-height: 1.45;
  box-sizing: border-box;
  /* 一级导航是浮层：资产页自己让开它（竖栏让左、底部横栏让下，另一档是 0）。 */
  padding-left: var(--dsh-invest-nav-inset-left, 0px);
  padding-bottom: var(--dsh-invest-nav-inset-bottom, 0px);
}

.dsh-invest-asset-header {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px var(--asset-inset) 8px;
  background: var(--asset-bg);
}

.dsh-invest-asset-title {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
  letter-spacing: 0.01em;
}

.dsh-invest-asset-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.dsh-invest-asset-updated {
  color: var(--asset-muted);
  font-size: 11px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-asset-connect-button,
.dsh-invest-asset-live-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 9px;
  border: 1px solid var(--asset-rule);
  border-radius: 7px;
  color: var(--asset-text-soft);
  background: transparent;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-asset-live-button.is-running {
  color: var(--asset-accent);
  border-color: var(--asset-accent);
}

.dsh-invest-asset-live-button:disabled {
  cursor: default;
  opacity: 0.55;
}

/*
 * 弹窗正文:服务端原文可能很长(含 host:pid),必须可折行。
 * 弹窗 portal 到 body,不在资产页根节点里,本页的 --asset-* 够不到这里,
 * 所以直接用宿主令牌。
 */
.dsh-invest-asset-live-error-text {
  margin: 0;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

/* 「强制接管会做什么」是次要说明：排在情况说明之后，颜色压一档。 */
.dsh-invest-asset-live-hint {
  margin: 8px 0 0;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

@media (hover: hover) {
  .dsh-invest-asset-connect-button:hover,
  .dsh-invest-asset-live-button:hover:not(:disabled) {
    color: var(--asset-text);
    background: var(--asset-hover);
  }
}

.dsh-invest-asset-icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--asset-rule);
  border-radius: 7px;
  color: var(--asset-text-soft);
  background: transparent;
  cursor: pointer;
}

@media (hover: hover) {
  .dsh-invest-asset-icon-button:hover:not(:disabled) {
    color: var(--asset-text);
    background: var(--asset-hover);
  }

  .dsh-invest-asset-book-item:not(.is-open):hover {
    background: var(--asset-hover);
  }

  .dsh-invest-asset-book-item:not(.is-open):hover .dsh-invest-asset-book-chevron {
    color: var(--asset-text-soft);
  }

  .dsh-invest-asset-table tbody tr:hover {
    background: var(--asset-hover);
  }
}

.dsh-invest-asset-icon-button:disabled {
  cursor: default;
  opacity: 0.55;
}

.dsh-invest-asset-icon-button:focus-visible,
.dsh-invest-asset-connect-button:focus-visible,
.dsh-invest-asset-live-button:focus-visible,
.dsh-invest-asset-tab:focus-visible,
.dsh-invest-asset-book-row:focus-visible,
.dsh-invest-asset-notice-close:focus-visible,
.dsh-invest-asset-notice-action:focus-visible,
.dsh-invest-asset-empty-action:focus-visible,
.dsh-invest-asset-symbol-button:focus-visible {
  outline: 2px solid var(--asset-accent);
  outline-offset: 2px;
}

.dsh-invest-asset-icon-button.is-refreshing .dsh-invest-asset-refresh-icon {
  animation: dsh-invest-asset-spin 0.9s linear infinite;
}

@keyframes dsh-invest-asset-spin {
  to { transform: rotate(360deg); }
}

.dsh-invest-asset-tabs {
  display: flex;
  align-items: stretch;
  gap: 2px;
  padding: 0 var(--asset-inset);
  border-bottom: 1px solid var(--asset-rule);
}

.dsh-invest-asset-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: -1px;
  padding: 7px 8px;
  border: 0;
  border-bottom: 2px solid transparent;
  color: var(--asset-text-soft);
  background: transparent;
  cursor: pointer;
  font-size: 12px;
}

.dsh-invest-asset-tab[aria-selected='true'] {
  border-bottom-color: var(--asset-accent);
  color: var(--asset-text);
}

.dsh-invest-asset-tab-count {
  color: var(--asset-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-asset-note {
  padding: 6px var(--asset-inset) 0;
  color: var(--asset-muted);
  font-size: 11px;
}

.dsh-invest-asset-status {
  padding: 8px var(--asset-inset) 0;
  color: var(--asset-muted);
  font-size: 12px;
}

/*
 * 页边批注:读取失败、逐条 failures 与对账残差共用这一套。左侧一条语义色轨,
 * 浅色底铺到页面边,细节排在标题下 —— 与展开的组合同一种「贴着页面」的层次,
 * 不再各画一张带边框的卡片。
 */
.dsh-invest-asset-notice {
  --notice-color: var(--asset-warn);
  margin: 10px 0 0;
  padding: 9px var(--asset-inset) 10px calc(var(--asset-inset) - 2px);
  border-left: 2px solid var(--notice-color);
  background: color-mix(in srgb, var(--notice-color) 7%, transparent);
  color: var(--asset-text-soft);
  font-size: 12px;
  animation: dsh-invest-asset-reveal 0.16s ease-out;
}

.dsh-invest-asset-notice.is-error {
  --notice-color: var(--asset-error);
}

.dsh-invest-asset-notice.is-warn {
  --notice-color: var(--asset-warn);
}

.dsh-invest-asset-notice.is-info {
  --notice-color: var(--asset-muted);
}

.dsh-invest-asset-notice-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-asset-notice-icon {
  display: inline-flex;
  flex: none;
  color: var(--notice-color);
}

.dsh-invest-asset-notice-title {
  min-width: 0;
  overflow: hidden;
  color: var(--asset-text);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 计数是状态,不进标题文案 —— 也免得英文单复数跟着行数变。 */
.dsh-invest-asset-notice-count {
  flex: none;
  min-width: 15px;
  height: 15px;
  padding: 0 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--notice-color) 16%, transparent);
  color: var(--notice-color);
  font-size: 10px;
  line-height: 15px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-asset-notice-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.dsh-invest-asset-notice-expiry {
  color: var(--asset-muted);
  font-size: 11px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-asset-notice-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--asset-muted);
  cursor: pointer;
}

.dsh-invest-asset-notice-action {
  flex: none;
  height: 24px;
  padding: 0 9px;
  border: 1px solid color-mix(in srgb, var(--notice-color) 32%, var(--asset-rule));
  border-radius: 6px;
  background: transparent;
  color: var(--asset-text);
  cursor: pointer;
  font: inherit;
  font-size: 12px;
}

@media (hover: hover) {
  .dsh-invest-asset-notice-close:hover {
    background: var(--asset-hover);
    color: var(--asset-text);
  }

  .dsh-invest-asset-notice-action:hover {
    background: color-mix(in srgb, var(--notice-color) 10%, transparent);
  }
}

.dsh-invest-asset-notice-text {
  margin: 4px 0 0;
  overflow-wrap: anywhere;
}

.dsh-invest-asset-notice-sub {
  margin: 3px 0 0;
  color: var(--asset-muted);
  font-size: 11px;
  overflow-wrap: anywhere;
}

.dsh-invest-asset-notice-code {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 5px;
  border: 1px solid color-mix(in srgb, var(--notice-color) 30%, var(--asset-rule));
  border-radius: 4px;
  color: var(--notice-color);
  font-family: var(--dsw-alias-font-mono, ui-monospace, SFMono-Regular, monospace);
  font-size: 10px;
  line-height: 1.4;
  vertical-align: 1px;
  white-space: nowrap;
}

.dsh-invest-asset-notice-list {
  margin: 5px 0 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-asset-notice-item {
  display: flex;
  gap: 8px;
  min-width: 0;
  padding: 1px 0;
  overflow-wrap: anywhere;
}

.dsh-invest-asset-notice-id {
  flex: none;
  max-width: 45%;
  color: var(--asset-muted);
  overflow-wrap: anywhere;
  font-family: var(--dsw-alias-font-mono, ui-monospace, SFMono-Regular, monospace);
  font-size: 11px;
}

.dsh-invest-asset-notice-reason {
  min-width: 0;
}

.dsh-invest-asset-notice-table {
  width: 100%;
  margin-top: 6px;
  border-top: 1px solid color-mix(in srgb, var(--notice-color) 24%, transparent);
  border-collapse: collapse;
  color: var(--asset-text);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-asset-notice-table th {
  padding: 7px 6px 3px;
  color: var(--asset-muted);
  font-size: 11px;
  font-weight: 400;
  text-align: left;
  white-space: nowrap;
}

.dsh-invest-asset-notice-table td {
  padding: 4px 6px;
  white-space: nowrap;
}

.dsh-invest-asset-notice-table th:first-child,
.dsh-invest-asset-notice-table td:first-child {
  padding-left: 0;
}

.dsh-invest-asset-notice-table th:last-child,
.dsh-invest-asset-notice-table td:last-child {
  padding-right: 0;
}

.dsh-invest-asset-notice-symbol {
  font-family: var(--dsw-alias-font-mono, ui-monospace, SFMono-Regular, monospace);
  font-size: 11px;
}

/* 差额是我们与场所的差;它没有涨跌方向,不上红绿。 */
.dsh-invest-asset-notice-diff {
  font-weight: 500;
}

.dsh-invest-asset-hero {
  padding: 14px var(--asset-inset) 0;
}

.dsh-invest-asset-hero-main {
  min-width: 0;
}

.dsh-invest-asset-hero-label {
  color: var(--asset-muted);
  font-size: 11px;
}

.dsh-invest-asset-hero-value {
  margin-top: 2px;
  font-size: 26px;
  font-weight: 500;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-asset-hero-sub {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 14px;
  margin-top: 4px;
  color: var(--asset-text-soft);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-asset-hero-sub-item {
  white-space: nowrap;
}

.dsh-invest-asset-band {
  margin-top: 14px;
}

.dsh-invest-asset-band-track {
  display: flex;
  gap: 2px;
  height: 8px;
  border-radius: 3px;
  /* 12% 墨色的轨道在明暗两套主题里都看得见;bg-layer-1 在白底上几乎透明。 */
  background: color-mix(in srgb, var(--asset-text) 12%, transparent);
  overflow: hidden;
}

.dsh-invest-asset-band-seg {
  flex-basis: 0;
  min-width: 2px;
  border-radius: 2px;
}

.dsh-invest-asset-band-seg.is-long {
  background: var(--asset-long);
}

.dsh-invest-asset-band-seg.is-short {
  background: var(--asset-short);
}

.dsh-invest-asset-band-legend {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 6px;
  color: var(--asset-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-asset-band-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}

.dsh-invest-asset-band-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 2px;
}

.dsh-invest-asset-band-dot.is-long {
  background: var(--asset-long);
}

.dsh-invest-asset-band-dot.is-short {
  background: var(--asset-short);
}

.dsh-invest-asset-band-empty {
  color: var(--asset-muted);
}

.dsh-invest-asset-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px 14px;
  margin: 14px 0 0;
  padding: 12px 0;
  border-top: 1px solid var(--asset-rule);
  border-bottom: 1px solid var(--asset-rule);
}

.dsh-invest-asset-stats.is-inline {
  margin-top: 0;
  padding: 10px 0;
  border-top: 0;
  /* 组合体里是 2–4 格:窄档两列排,不留下落单的一格。 */
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.dsh-invest-asset-stat {
  min-width: 0;
}

.dsh-invest-asset-stat-label {
  color: var(--asset-muted);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-asset-stat-value {
  margin: 2px 0 0;
  font-size: 13px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-asset-stat-sub {
  display: block;
  margin-top: 1px;
  color: var(--asset-muted);
  font-size: 11px;
  font-weight: 400;
}

.dsh-invest-asset-book {
  /*
   * 列头、行与展开体共用一套列宽;右侧留一条放 chevron 的空档,数字都收在
   * 同一条右轴上 —— 行头的未实现与持仓表的未实现因此对齐。
   */
  --asset-book-cols: minmax(0, 1fr) 104px 92px;
  --asset-book-gutter: 18px;
  padding: 0 var(--asset-inset) 20px;
}

.dsh-invest-asset-book-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 14px 0 8px;
}

.dsh-invest-asset-book-label {
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-asset-book-meta {
  flex: none;
  color: var(--asset-muted);
  font-size: 11px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-asset-book-colhead {
  display: grid;
  grid-template-columns: var(--asset-book-cols);
  align-items: baseline;
  column-gap: 8px;
  padding: 12px var(--asset-book-gutter) 6px 0;
  border-bottom: 1px solid var(--asset-rule);
  color: var(--asset-muted);
  font-size: 11px;
}

.dsh-invest-asset-book-colhead-fig {
  text-align: right;
}

.dsh-invest-asset-book-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

/*
 * 组合体连同它的展开体是一张铺到页面边的纸:负内缩吃掉账目的左右留白,
 * 展开时抬成一层浅底,而不是再套一张卡片。
 */
.dsh-invest-asset-book-item {
  margin-inline: calc(-1 * var(--asset-inset));
  padding-inline: var(--asset-inset);
}

.dsh-invest-asset-book-item + .dsh-invest-asset-book-item {
  border-top: 1px solid var(--asset-rule);
}

.dsh-invest-asset-book-item.is-open {
  background: var(--asset-sheet);
}

.dsh-invest-asset-book-row {
  position: relative;
  display: grid;
  grid-template-columns: var(--asset-book-cols);
  align-items: baseline;
  column-gap: 8px;
  box-sizing: border-box;
  width: 100%;
  min-height: 40px;
  padding: 10px var(--asset-book-gutter) 10px 0;
  border: 0;
  border-radius: 0;
  color: inherit;
  background: transparent;
  cursor: pointer;
  text-align: left;
  font: inherit;
}

.dsh-invest-asset-book-row-main {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-asset-book-figure {
  font-size: 13px;
  font-weight: 500;
  text-align: right;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-asset-book-pnl {
  font-size: 12px;
  text-align: right;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-asset-book-chevron {
  position: absolute;
  top: 50%;
  right: 2px;
  margin-top: -7px;
  color: var(--asset-muted);
  transition: transform 0.16s ease, color 0.16s ease;
}

.dsh-invest-asset-book-item.is-open .dsh-invest-asset-book-chevron {
  color: var(--asset-accent);
  transform: rotate(180deg);
}

@keyframes dsh-invest-asset-reveal {
  from { opacity: 0; transform: translateY(-3px); }
}

.dsh-invest-asset-book-body {
  padding: 0 var(--asset-book-gutter) 12px 0;
  animation: dsh-invest-asset-reveal 0.16s ease-out;
}

/* 读屏专用:列头是给眼睛的对齐轴,每个数字自己带名字。 */
.dsh-invest-asset-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

.dsh-invest-asset-positions-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 16px;
  padding: 4px 0 8px;
}

.dsh-invest-asset-positions-title {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  color: var(--asset-muted);
  font-size: 11px;
  white-space: nowrap;
}

.dsh-invest-asset-positions-count {
  color: var(--asset-text-soft);
  font-variant-numeric: tabular-nums;
}

.dsh-invest-asset-positions-tools {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 10px;
}

.dsh-invest-asset-positions-label {
  color: var(--asset-muted);
  font-size: 11px;
}

.dsh-invest-asset-segment {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

/* 排序与方向是两组:一条发丝线把它们分开,否则五个小胶囊读成一串。 */
.dsh-invest-asset-segment + .dsh-invest-asset-segment {
  margin-left: 2px;
  padding-left: 8px;
  border-left: 1px solid var(--asset-rule);
}

.dsh-invest-asset-segment-btn {
  padding: 2px 7px;
  border: 1px solid transparent;
  border-radius: 5px;
  color: var(--asset-muted);
  background: transparent;
  cursor: pointer;
  font-size: 11px;
  line-height: 1.5;
  white-space: nowrap;
}

.dsh-invest-asset-segment-btn[aria-pressed='true'] {
  border-color: var(--asset-rule);
  color: var(--asset-text);
}

@media (hover: hover) {
  .dsh-invest-asset-segment-btn:hover {
    background: var(--asset-hover);
  }
}

.dsh-invest-asset-segment-btn:focus-visible {
  outline: 2px solid var(--asset-accent);
  outline-offset: 2px;
}

.dsh-invest-asset-table-wrap {
  container-type: inline-size;
  overflow-x: auto;
}

.dsh-invest-asset-table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-asset-table th {
  padding: 6px 8px;
  border-bottom: 1px solid var(--asset-rule);
  color: var(--asset-muted);
  font-size: 11px;
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
}

.dsh-invest-asset-table td {
  padding: 9px 8px;
  border-bottom: 1px solid color-mix(in srgb, var(--asset-rule) 70%, transparent);
  vertical-align: top;
  white-space: nowrap;
}

.dsh-invest-asset-table tbody tr:last-child td {
  border-bottom: 0;
}

.dsh-invest-asset-table th:first-child,
.dsh-invest-asset-table td:first-child {
  padding-left: 0;
}

.dsh-invest-asset-table th:last-child,
.dsh-invest-asset-table td:last-child {
  padding-right: 0;
}

.dsh-invest-asset-num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

/* 表头默认左对齐会盖过 .num;数值列的表头必须和数字落在同一条右轴上。 */
.dsh-invest-asset-table th.dsh-invest-asset-num,
.dsh-invest-asset-notice-table th.dsh-invest-asset-num {
  text-align: right;
}

/* 对账表的数字列按内容收窄,数字聚在右侧,表头正好压在数字上方。 */
.dsh-invest-asset-notice-table th.dsh-invest-asset-num {
  width: 1%;
  white-space: nowrap;
}

.dsh-invest-asset-cell-symbol {
  width: 44%;
  white-space: normal;
}

.dsh-invest-asset-symbol-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-asset-symbol {
  min-width: 0;
  font-family: var(--dsw-alias-font-mono, ui-monospace, SFMono-Regular, monospace);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-invest-asset-symbol-button {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  cursor: pointer;
  text-align: left;
}

@media (hover: hover) {
  .dsh-invest-asset-symbol-button:hover {
    text-decoration: underline;
  }
}

.dsh-invest-asset-side {
  flex: none;
  padding: 0 4px;
  border: 1px solid var(--asset-rule);
  border-radius: 3px;
  color: var(--asset-muted);
  font-size: 10px;
  line-height: 1.5;
}

.dsh-invest-asset-side.is-long {
  border-color: color-mix(in srgb, var(--asset-long) 45%, var(--asset-rule));
  color: var(--asset-long);
}

.dsh-invest-asset-side.is-short {
  border-color: color-mix(in srgb, var(--asset-short) 45%, var(--asset-rule));
  color: var(--asset-short);
}

.dsh-invest-asset-position-meta {
  display: block;
  margin-top: 2px;
  color: var(--asset-muted);
  font-size: 11px;
}

.dsh-invest-asset-position-mark {
  margin-left: 8px;
  padding-left: 8px;
  border-left: 1px solid var(--asset-rule);
}

.dsh-invest-asset-cell-weight {
  width: 22%;
}

.dsh-invest-asset-weight-bar {
  display: inline-block;
  width: 40px;
  height: 4px;
  margin-right: 6px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--asset-text) 12%, transparent);
  overflow: hidden;
  vertical-align: middle;
}

.dsh-invest-asset-weight-fill {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: var(--asset-long);
}

.dsh-invest-asset-weight-fill.is-short {
  background: var(--asset-short);
}

.dsh-invest-asset-weight-value {
  font-size: 12px;
}

.dsh-invest-asset-position-pct {
  margin-left: 6px;
  color: var(--asset-muted);
  font-size: 11px;
}

.dsh-invest-asset-up {
  color: var(--asset-up);
}

.dsh-invest-asset-down {
  color: var(--asset-down);
}

.dsh-invest-asset-flat {
  color: var(--asset-muted);
}

.dsh-invest-asset-positions-empty {
  margin: 0;
  padding: 14px 0 4px;
  color: var(--asset-muted);
  font-size: 12px;
}

/* provider 卡自带面板与内边距;资产页只负责排布,不再套一层卡片。 */
.dsh-invest-asset-position-cards {
  display: grid;
  gap: 8px;
  padding: 2px 0 4px;
}

.dsh-invest-asset-empty {
  margin: var(--asset-inset);
  padding: 24px 16px;
  border: 1px dashed var(--asset-rule);
  border-radius: 8px;
  text-align: center;
}

.dsh-invest-asset-empty-title {
  color: var(--asset-text);
  font-size: 13px;
  font-weight: 500;
}

.dsh-invest-asset-empty-hint {
  margin-top: 4px;
  color: var(--asset-muted);
  font-size: 12px;
}

.dsh-invest-asset-empty-action {
  margin-top: 10px;
  padding: 6px 12px;
  border: 1px solid var(--asset-rule);
  border-radius: 7px;
  color: var(--asset-text);
  background: transparent;
  font-size: 12px;
  cursor: pointer;
}

@media (hover: hover) {
  .dsh-invest-asset-empty-action:hover {
    background: var(--asset-hover);
  }
}

/* 设置卡片沿用同一份作用域:错误/读取中只有一行字,不加框。 */

.dsh-invest-asset-error {
  color: var(--asset-muted);
  font-size: 12px;
}

.dsh-invest-asset-root[data-density='compact'] .dsh-invest-asset-table td {
  padding-top: 6px;
  padding-bottom: 6px;
}

.dsh-invest-asset-root[data-density='compact'] .dsh-invest-asset-book-row {
  padding: 8px 0;
}

.dsh-invest-asset-root[data-density='compact'] .dsh-invest-asset-position-cards {
  gap: 6px;
}

.dsh-invest-asset-root[data-density='compact'] .dsh-invest-asset-hero-value {
  font-size: 22px;
}

.dsh-invest-asset-root[data-density='compact'] .dsh-invest-asset-stats {
  gap: 8px 10px;
  padding: 8px 0;
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-asset-icon-button.is-refreshing .dsh-invest-asset-refresh-icon {
    animation: none;
  }

  .dsh-invest-asset-book-chevron {
    transition: none;
  }

  .dsh-invest-asset-book-body {
    animation: none;
  }

  .dsh-invest-asset-notice {
    animation: none;
  }
}

@media (pointer: coarse) {
  .dsh-invest-asset-icon-button {
    width: 40px;
    height: 40px;
    border-radius: 10px;
  }

  .dsh-invest-asset-tab {
    min-height: 40px;
    padding: 8px 12px;
    font-size: 13px;
  }

  .dsh-invest-asset-notice-close {
    width: 40px;
    height: 40px;
    margin-right: -8px;
  }

  .dsh-invest-asset-notice-action {
    height: 40px;
    padding: 0 12px;
    font-size: 13px;
  }

  .dsh-invest-asset-empty-action {
    min-height: 40px;
    padding: 8px 14px;
    font-size: 13px;
  }

  .dsh-invest-asset-book-row {
    min-height: 44px;
  }

  .dsh-invest-asset-segment-btn {
    min-height: 40px;
    padding: 8px 10px;
    font-size: 13px;
  }

  .dsh-invest-asset-check {
    min-height: 40px;
  }

  /*
   * iOS Safari 聚焦小于 16px 的文本框会放大整页,而且没有 JS 能还原。
   * 只放大文本类控件;checkbox 的触控面积由它所在的 label 承担。
   */
  .dsh-invest-asset-check input:not([type='checkbox']),
  .dsh-invest-asset-check select {
    min-height: 40px;
    font-size: 16px;
  }
}

@container (min-width: 620px) {
  /*
   * 宽档把数字行铺成一行:列数由格子数决定(上限 6),策略切片的 3 格不会
   * 在 6 列网格里留下半排空白。组合体里的紧凑版也一起铺开 ——
   * 它自己的两列规则选择器更具体,不在这里覆盖就永远停在两列。
   */
  .dsh-invest-asset-stats,
  .dsh-invest-asset-stats.is-inline {
    grid-template-columns: repeat(var(--asset-stat-cols, 3), minmax(0, 1fr));
  }
}

@container (min-width: 680px) {
  /* provider 卡按自身内容宽排两列;侧栏 400px 时仍是一列。 */
  .dsh-invest-asset-position-cards {
    grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  }
}

@container (max-width: 480px) {
  .dsh-invest-asset-header {
    gap: 6px;
  }

  /* 窄档只留图标：文字标签会把页头挤到折行，按钮本身仍是可聚焦的完整控件。 */
  .dsh-invest-asset-connect-button {
    width: 26px;
    padding: 0;
    justify-content: center;
  }

  .dsh-invest-asset-connect-button .dsh-invest-asset-connect-label {
    display: none;
  }

  .dsh-invest-asset-hero {
    padding-top: 10px;
  }

  .dsh-invest-asset-hero-value {
    font-size: 22px;
  }

  .dsh-invest-asset-stats {
    gap: 8px 10px;
  }

  .dsh-invest-asset-positions-head {
    align-items: flex-start;
  }

  .dsh-invest-asset-notice-table td {
    white-space: normal;
    overflow-wrap: anywhere;
  }
}

/*
 * 表格按**自己拿到的宽度**折叠列或改成卡片:侧栏里详情区通常只有 300–500px,
 * 而根容器可能很宽(窗口/全屏)。容器查询挂在 table-wrap 上,不靠根宽度猜。
 */
@container (max-width: 520px) {
  .dsh-invest-asset-book {
    --asset-book-cols: minmax(0, 1fr) 84px 76px;
    --asset-book-gutter: 16px;
  }

  /*
   * 窄档的持仓表已经折成卡片、数字左对齐,不再有需要对齐的右轴;
   * 展开体让出这 16px,工具条才排得下一行。
   */
  .dsh-invest-asset-book-body {
    padding-right: 0;
  }

  .dsh-invest-asset-table {
    min-width: 0;
  }

  .dsh-invest-asset-table thead {
    display: none;
  }

  .dsh-invest-asset-table,
  .dsh-invest-asset-table tbody {
    display: block;
  }

  .dsh-invest-asset-table tr {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px 12px;
    padding: 10px 0;
    border-bottom: 1px solid color-mix(in srgb, var(--asset-rule) 70%, transparent);
  }

  .dsh-invest-asset-table tbody tr:last-child {
    border-bottom: 0;
  }

  .dsh-invest-asset-table td,
  .dsh-invest-asset-table td.dsh-invest-asset-num,
  .dsh-invest-asset-table td.dsh-invest-asset-cell-weight {
    display: block;
    padding: 0;
    border: 0;
    text-align: left;
    white-space: normal;
  }

  .dsh-invest-asset-table td::before {
    content: attr(data-label);
    display: block;
    color: var(--asset-muted);
    font-size: 10px;
    line-height: 1.3;
  }

  .dsh-invest-asset-table td.dsh-invest-asset-cell-symbol {
    grid-column: 1 / -1;
    width: auto;
    padding-bottom: 2px;
  }

  .dsh-invest-asset-table td.dsh-invest-asset-cell-symbol::before {
    content: none;
  }


  .dsh-invest-asset-cell-weight {
    width: auto;
  }

  .dsh-invest-asset-weight-bar {
    width: 56px;
  }
}
/* 会话面板的「交易」区：绑定执行会话、主会话指标与工作台入口。 */
.dsh-invest-asset-session-trading {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 2px;
}
.dsh-invest-asset-session-trading-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.dsh-invest-asset-session-trading-empty,
.dsh-invest-asset-session-trading-notice {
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
.dsh-invest-asset-session-trading-retry {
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
  .dsh-invest-asset-session-trading-retry:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  }
.dsh-invest-asset-session-trading-retry:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 1px;
}
.dsh-invest-asset-session-trading-skeleton-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  padding: 4px 6px;
}
.dsh-invest-asset-session-trading-skeleton-icon {
  flex: none;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--dsw-alias-bg-layer-2, rgba(128, 128, 128, 0.14));
}
.dsh-invest-asset-session-trading-skeleton-lines {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  gap: 5px;
}
.dsh-invest-asset-session-trading-skeleton-line {
  width: 62%;
  height: 9px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2, rgba(128, 128, 128, 0.14));
}
.dsh-invest-asset-session-trading-skeleton-line.is-short {
  width: 40%;
  height: 8px;
  opacity: 0.7;
}
.dsh-invest-asset-session-trading-picker {
  position: relative;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  max-width: 140px;
  height: 22px;
  margin: 0;
  padding: 0 4px;
  border: 0;
  border-radius: var(--dsw-radius-sm, 8px);
  color: var(--dsw-alias-label-primary, inherit);
  background: transparent;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 22px;
  cursor: pointer;
}
.dsh-invest-asset-session-trading-picker-root {
  flex: 0 1 auto;
  min-width: 0;
}
.dsh-invest-asset-session-trading-picker-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-asset-session-trading-picker svg {
  flex: none;
}
.dsh-invest-asset-session-trading-picker:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 1px;
}
  .dsh-invest-asset-session-trading-picker:hover {
    color: var(--dsw-alias-label-primary, inherit);
    background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  }
.dsh-invest-asset-session-trading-positions {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 2px;
  padding: 2px 6px 4px;
}
.dsh-invest-asset-session-trading-positions-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 0 2px 24px;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 11px;
  line-height: 15px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-asset-session-trading-positions-empty {
  display: flex;
  align-items: center;
  min-height: 28px;
  padding: 0 6px 0 30px;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 12px;
  line-height: 17px;
}
.dsh-invest-asset-session-trading-position {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 8px;
  padding: 2px 0;
}
.dsh-invest-asset-session-trading-position-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
}
.dsh-invest-asset-session-trading-position-dot {
  display: block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-label-tertiary, #8a8f98);
}
.dsh-invest-asset-session-trading-position-dot[data-dir='up'] {
  background: var(--dsh-invest-up, var(--dsw-alias-state-error-primary, #f6465d));
}
.dsh-invest-asset-session-trading-position-dot[data-dir='down'] {
  background: var(--dsh-invest-down, var(--dsw-alias-state-success-primary, #0ecb81));
}
.dsh-invest-asset-session-trading-position-main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  gap: 0;
}
.dsh-invest-asset-session-trading-position-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 13px;
  font-weight: 500;
  line-height: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-asset-session-trading-position-detail {
  display: flex;
  min-width: 0;
  gap: 6px;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 10px;
  font-weight: 500;
  line-height: 14px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-asset-session-trading-position-detail > span {
  flex: none;
}
.dsh-invest-asset-session-trading-position-detail > span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-invest-asset-session-trading-position-detail[data-tone='up'] {
  color: var(--dsh-invest-up, var(--dsw-alias-state-error-primary, #f6465d));
}
.dsh-invest-asset-session-trading-position-detail[data-tone='down'] {
  color: var(--dsh-invest-down, var(--dsw-alias-state-success-primary, #0ecb81));
}
.dsh-invest-asset-session-trading-position-spark {
  flex: none;
  width: 96px;
  height: 24px;
  border-radius: 4px;
  background-repeat: no-repeat;
  background-position: center;
  background-size: 100% 100%;
}
.dsh-invest-asset-session-trading-position-quote {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: flex-end;
  gap: 0;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-asset-session-trading-position-pct {
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 13px;
  font-weight: 500;
  line-height: 16px;
}
.dsh-invest-asset-session-trading-position-pct[data-dir='up'] {
  color: var(--dsh-invest-up, var(--dsw-alias-state-error-primary, #f6465d));
}
.dsh-invest-asset-session-trading-position-pct[data-dir='down'] {
  color: var(--dsh-invest-down, var(--dsw-alias-state-success-primary, #0ecb81));
}
.dsh-invest-asset-session-trading-position-price {
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 10px;
  font-weight: 500;
  line-height: 14px;
}
/* 已选会话行：下拉在左、只读/状态标签与打开交易在右。 */
.dsh-invest-asset-session-trading-selected-tag {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2, rgba(128, 128, 128, 0.08));
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 10px;
  line-height: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-asset-session-trading-open {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 2px;
  margin-left: auto;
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
.dsh-invest-asset-session-trading-open:hover {
  color: var(--dsw-alias-label-primary, inherit);
}
.dsh-invest-asset-session-trading-open:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 1px;
}`;

/** 内容版本：插件热重载后旧样式标签还在，新版本仍要注入自己的一份。 */
function versionOf(text: string): string {
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) hash = (Math.imul(hash, 31) + text.charCodeAt(index)) | 0;
  return (hash >>> 0).toString(36);
}

/** 本版本样式表元素的 id。 */
export const ASSET_STYLE_ID = `dsh-invest-asset-styles-${versionOf(ASSET_CSS)}`;

/**
 * 把样式表注入文档(幂等)。
 * @returns 本次是否真的注入了。
 */
export function ensureStyles(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.getElementById(ASSET_STYLE_ID) !== null) return false;
  const style = document.createElement('style');
  style.id = ASSET_STYLE_ID;
  style.textContent = ASSET_CSS;
  document.head.appendChild(style);
  return true;
}
