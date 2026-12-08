// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 发现页卡片 body 的样式（作用域化）。
 *
 * 外框、卡槽网格与卡片标题由发现面画，这里只画 body：列宽、状态行、涨跌颜色。
 * 三条规矩与仓库其余界面一致：每个顶层选择器以 `.dsh-invest-*` 开头；主题令牌只用
 * 宿主声明过的名字且带 fallback；响应式走容器查询（卡片自己的根是容器，窄跨度时先
 * 收起次要列，而不是让整页横向溢出）。
 *
 * 卡片归首页之后，原来分在东财与腾讯两个包里的两套 body 样式合到这里；数据仍由
 * 各自的 provider 供，换源不影响这一层。
 *
 * @module dsh-invest-home/client/discover/cards/styles
 */

/** 样式表元素的 id（重复挂载时按它去重）。 */
const STYLE_ID = 'dsh-invest-home-card-styles';

/** 卡片 body 的样式表正文。 */
export const HOME_CARD_CSS = `
/* 东财供数的卡片 */
.dsh-invest-home-cards-card,
.dsh-invest-home-cards-detail {
  --home-cards-text: var(--dsw-alias-label-primary, #e6e8eb);
  --home-cards-soft: var(--dsw-alias-label-secondary, #a8adb5);
  --home-cards-muted: var(--dsw-alias-label-tertiary, #8a8f98);
  --home-cards-border: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --home-cards-hover: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  --home-cards-up: var(--dsw-alias-state-error-primary, #e5484d);
  --home-cards-down: var(--dsw-alias-state-success-primary, #0ecb81);
  --home-cards-accent: var(--dsw-alias-state-business-primary, #2563eb);
  --home-cards-warn: var(--dsw-alias-state-warn-primary, #d97706);
  --home-cards-gap: 4px;
  min-width: 0;
  color: var(--home-cards-text);
  font-size: 12px;
  line-height: 1.45;
}
.dsh-invest-home-cards-card {
  container-type: inline-size;
}
.dsh-invest-home-cards-detail {
  container-type: inline-size;
}
.dsh-invest-home-cards-caption {
  margin: 0 0 6px;
  color: var(--home-cards-muted);
  font-size: 11px;
}
.dsh-invest-home-cards-stale {
  margin: 0 0 6px;
  color: var(--home-cards-muted);
  font-size: 11px;
}
.dsh-invest-home-cards-table {
  display: grid;
  /* 列宽由父级网格定义,表头与每一行用 subgrid 共享 —— 这才是同一张表对齐的前提。 */
  column-gap: var(--home-cards-gap);
  row-gap: 0;
  min-width: 0;
}
.dsh-invest-home-cards-table[data-table='stocks'] {
  grid-template-columns: 1.8em minmax(0, 1fr) auto auto auto;
}
.dsh-invest-home-cards-table[data-table='stocks-detail'] {
  grid-template-columns: 1.8em minmax(0, 1fr) auto auto auto;
}
.dsh-invest-home-cards-table[data-table='sectors'] {
  grid-template-columns: minmax(0, 1fr) auto auto minmax(0, 1fr);
}
.dsh-invest-home-cards-table[data-table='limit-up'] {
  grid-template-columns: minmax(0, 1fr) auto auto minmax(0, 1.3fr);
}
.dsh-invest-home-cards-table[data-table='limit-up-detail'] {
  grid-template-columns: minmax(0, 1.2fr) auto auto auto auto minmax(0, 1.2fr);
}
.dsh-invest-home-cards-table[data-table='capital-flow'] {
  grid-template-columns: minmax(0, 1fr) auto auto auto;
}
.dsh-invest-home-cards-table[data-table='capital-flow-detail'] {
  grid-template-columns: 1.8em minmax(0, 1fr) auto auto auto auto;
}
.dsh-invest-home-cards-head,
.dsh-invest-home-cards-row {
  display: grid;
  align-items: center;
  min-width: 0;
  /* 横向不留内缩:表头、数据行与卡片标题共用同一条左边线。 */
  padding: 4px 0;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-cards-row-stocks,
.dsh-invest-home-cards-row-stocks-detail,
.dsh-invest-home-cards-row-sectors,
.dsh-invest-home-cards-row-limit-up,
.dsh-invest-home-cards-row-limit-up-detail,
.dsh-invest-home-cards-row-capital-flow,
.dsh-invest-home-cards-row-capital-flow-detail,
.dsh-invest-home-cards-row-st-risk,
.dsh-invest-home-cards-row-lockup,
.dsh-invest-home-cards-row-lhb,
.dsh-invest-home-cards-row-monitor,
.dsh-invest-home-cards-row-anomaly,
.dsh-invest-home-cards-row-ipo,
.dsh-invest-home-cards-row-hot-rank {
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
}
.dsh-invest-home-cards-head {
  padding-bottom: 5px;
  color: var(--home-cards-muted);
  font-size: 10.5px;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 80%, transparent);
}
.dsh-invest-home-cards-row {
  width: 100%;
  border: 0;
  border-radius: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 50%, transparent);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.dsh-invest-home-cards-row:last-child {
  border-bottom-color: transparent;
}
.dsh-invest-home-cards-row-bar {
  position: relative;
  overflow: hidden;
}
.dsh-invest-home-cards-bar {
  position: absolute;
  inset: auto auto 0 0;
  height: 2px;
  border-radius: 0 2px 2px 0;
  pointer-events: none;
  opacity: 0.55;
}
.dsh-invest-home-cards-bar-up {
  background: var(--home-cards-up);
}
.dsh-invest-home-cards-bar-down {
  background: var(--home-cards-down);
}

@media (hover: hover) {
.dsh-invest-home-cards-row:hover {
    background: var(--home-cards-hover);
  }
}

.dsh-invest-home-cards-row:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary, #2563eb);
  outline-offset: -2px;
}
.dsh-invest-home-cards-limitup-ladder {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin: 0 0 5px;
}
.dsh-invest-home-cards-limitup-chip {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 1px 6px; border: 1px solid color-mix(in srgb, var(--home-cards-up) 24%, transparent);
  border-radius: 999px; color: var(--home-cards-up);
  background: color-mix(in srgb, var(--home-cards-up) 7%, transparent);
  font-size: 10px; white-space: nowrap;
}
.dsh-invest-home-cards-limitup-chip-label { color: inherit; }
.dsh-invest-home-cards-limitup-chip-count {
  min-width: 12px; padding: 0 3px; border-radius: 999px;
  background: color-mix(in srgb, var(--home-cards-up) 14%, transparent);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 9px; text-align: center;
}
.dsh-invest-home-cards-limitup-list { display: flex; flex-direction: column; min-width: 0; }
.dsh-invest-home-cards-limitup-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 5.2em 4.6em minmax(0, 1fr);
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 4px 0;
  border: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 45%, transparent);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.dsh-invest-home-cards-limitup-row:last-child { border-bottom: 0; }

@media (hover: hover) {
.dsh-invest-home-cards-limitup-row:hover { background: var(--home-cards-hover); }
}

.dsh-invest-home-cards-limitup-row:focus-visible { outline: 2px solid var(--home-cards-accent, #2563eb); outline-offset: -2px; }
.dsh-invest-home-cards-limitup-name {
  display: flex; flex-direction: column; gap: 1px; overflow: hidden;
  color: var(--home-cards-text); font-size: 12px; font-weight: 500;
  text-overflow: ellipsis; white-space: nowrap;
}
.dsh-invest-home-cards-limitup-meta {
  overflow: hidden; color: var(--home-cards-soft); font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 10px; font-weight: 400; text-overflow: ellipsis; white-space: nowrap;
}
.dsh-invest-home-cards-limitup-streak {
  justify-self: end; padding: 1px 6px; border: 1px solid color-mix(in srgb, var(--home-cards-up) 26%, transparent);
  border-radius: 999px; color: var(--home-cards-up); background: color-mix(in srgb, var(--home-cards-up) 8%, transparent);
  font-size: 10px; white-space: nowrap;
}
.dsh-invest-home-cards-limitup-time {
  color: var(--home-cards-soft); font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 10px; text-align: right; white-space: nowrap;
}
.dsh-invest-home-cards-limitup-reason {
  overflow: hidden; color: var(--home-cards-muted); font-size: 11px;
  text-overflow: ellipsis; white-space: nowrap;
}

@container (max-width: 260px) {
.dsh-invest-home-cards-limitup-row { grid-template-columns: minmax(0, 1fr) 5.2em 4.6em; }
.dsh-invest-home-cards-limitup-reason { display: none; }
}

.dsh-invest-home-cards-flow-summary {
  display: flex; align-items: baseline; gap: 9px; margin: 0 0 3px; padding: 0 0 5px;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 60%, transparent);
  font-size: 10px; font-variant-numeric: tabular-nums;
}
.dsh-invest-home-cards-flow-more {
  display: flex; align-items: center; justify-content: flex-end; gap: 2px;
  width: 100%; margin: 0; padding: 6px 0 0;
  border: 0; border-radius: 4px; background: transparent;
  color: var(--home-cards-accent, #2563eb); font: inherit; font-size: 11px; line-height: 1.4;
  text-align: right; cursor: pointer;
}

@media (hover: hover) {
.dsh-invest-home-cards-flow-more:hover { text-decoration: underline; text-underline-offset: 2px; }
}

.dsh-invest-home-cards-flow-more:focus-visible {
  outline: 2px solid var(--home-cards-accent, #2563eb); outline-offset: -2px;
}
.dsh-invest-home-cards-flow-more-arrow { font-size: 13px; line-height: 1; }
.dsh-invest-home-cards-sector-summary {
  display: flex; align-items: baseline; gap: 8px; margin: 0 0 3px; padding: 0 0 5px;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 60%, transparent);
  font-size: 10px; min-width: 0;
}
.dsh-invest-home-cards-sector-summary-inflow {
  margin-left: auto; color: var(--home-cards-muted); font-variant-numeric: tabular-nums; white-space: nowrap;
}
.dsh-invest-home-cards-sector-list { display: flex; flex-direction: column; min-width: 0; }
.dsh-invest-home-cards-sector-row {
  display: grid;
  width: 100%;
  grid-template-columns: minmax(0, 1fr) minmax(3em, 1.1fr) 4.6em 5.8em minmax(0, 1fr);
  align-items: center; gap: 7px; min-width: 0; padding: 5px 0;
  border: 0; border-radius: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 45%, transparent);
  background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer;
}
.dsh-invest-home-cards-sector-row:last-child { border-bottom: 0; }
.dsh-invest-home-cards-sector-row[data-static='true'] { cursor: default; }

@media (hover: hover) {
.dsh-invest-home-cards-sector-row:not([data-static='true']):hover { background: var(--home-cards-hover); }
}

.dsh-invest-home-cards-sector-row:focus-visible { outline: 2px solid var(--home-cards-accent, #2563eb); outline-offset: -2px; }
.dsh-invest-home-cards-sector-id { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.dsh-invest-home-cards-sector-name {
  overflow: hidden; color: var(--home-cards-text); font-size: 12px; font-weight: 500;
  text-overflow: ellipsis; white-space: nowrap;
}
.dsh-invest-home-cards-sector-code {
  color: var(--home-cards-muted); font-family: var(--dsw-alias-font-mono, ui-monospace, monospace); font-size: 9.5px;
}
.dsh-invest-home-cards-sector-bar {
  position: relative; height: 3px; border-radius: 2px;
  background: color-mix(in srgb, var(--home-cards-text) 7%, transparent);
}
.dsh-invest-home-cards-sector-bar::before {
  content: ''; position: absolute; top: -2px; bottom: -2px; left: 50%; width: 1px;
  background: color-mix(in srgb, var(--home-cards-border) 90%, transparent);
}
.dsh-invest-home-cards-sector-bar-fill {
  position: absolute; top: 0; bottom: 0; left: 50%; border-radius: 2px; background: var(--home-cards-up);
}
.dsh-invest-home-cards-sector-bar-fill[data-tone='down'] { right: 50%; left: auto; background: var(--home-cards-down); }
.dsh-invest-home-cards-sector-bar-fill[data-tone='flat'] { width: 0; }
.dsh-invest-home-cards-sector-pct, .dsh-invest-home-cards-sector-inflow {
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace); font-size: 10.5px;
  font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap;
}
.dsh-invest-home-cards-sector-inflow { color: var(--home-cards-soft); }
.dsh-invest-home-cards-sector-leader {
  overflow: hidden; color: var(--home-cards-muted); font-size: 10.5px;
  text-overflow: ellipsis; white-space: nowrap;
}

@container (max-width: 380px) {
.dsh-invest-home-cards-sector-row { grid-template-columns: minmax(0, 1fr) 4.6em 5.8em minmax(0, 1fr); gap: 6px; }
.dsh-invest-home-cards-sector-bar { display: none; }
}

@container (max-width: 300px) {
.dsh-invest-home-cards-sector-row { grid-template-columns: minmax(0, 1fr) 4.6em 5.8em; }
.dsh-invest-home-cards-sector-leader { display: none; }
}

.dsh-invest-home-cards-stock-summary {
  display: flex;
  align-items: baseline;
  gap: 9px;
  margin: 0 0 3px;
  padding: 0 0 5px;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 60%, transparent);
  color: var(--home-cards-muted);
  font-size: 10px;
}
.dsh-invest-home-cards-stock-summary-count { color: var(--home-cards-text); font-weight: 500; }
.dsh-invest-home-cards-stock-summary-turnover { margin-left: auto; font-variant-numeric: tabular-nums; }
.dsh-invest-home-cards-stock-list { display: flex; flex-direction: column; min-width: 0; }
.dsh-invest-home-cards-stock-row {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr) auto 4.6em;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 5px 0;
  border: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 45%, transparent);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.dsh-invest-home-cards-stock-row:last-child { border-bottom: 0; }

@media (hover: hover) {
.dsh-invest-home-cards-stock-row:hover { background: var(--home-cards-hover); }
}

.dsh-invest-home-cards-stock-row:focus-visible { outline: 2px solid var(--home-cards-accent, #2563eb); outline-offset: -2px; }
.dsh-invest-home-cards-stock-rank {
  display: inline-flex; align-items: center; justify-content: center;
  width: 18px; height: 18px; border-radius: 5px;
  background: color-mix(in srgb, var(--home-cards-text) 5%, transparent);
  color: var(--home-cards-muted);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 10px; font-variant-numeric: tabular-nums;
}
.dsh-invest-home-cards-stock-row[data-rank='1'] .dsh-invest-home-cards-stock-rank {
  color: var(--home-cards-accent, #2563eb);
  background: color-mix(in srgb, var(--home-cards-accent, #2563eb) 12%, transparent);
}
.dsh-invest-home-cards-stock-row[data-rank='2'] .dsh-invest-home-cards-stock-rank,
.dsh-invest-home-cards-stock-row[data-rank='3'] .dsh-invest-home-cards-stock-rank {
  color: var(--home-cards-soft); background: color-mix(in srgb, var(--home-cards-text) 8%, transparent);
}
.dsh-invest-home-cards-stock-id { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.dsh-invest-home-cards-stock-name {
  overflow: hidden; color: var(--home-cards-text); font-size: 12px; font-weight: 500;
  text-overflow: ellipsis; white-space: nowrap;
}
.dsh-invest-home-cards-stock-row[data-rank='1'] .dsh-invest-home-cards-stock-name { font-size: 12.5px; }
.dsh-invest-home-cards-stock-meta {
  overflow: hidden; color: var(--home-cards-muted);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace); font-size: 9.5px;
  text-overflow: ellipsis; white-space: nowrap;
}
.dsh-invest-home-cards-stock-price {
  color: var(--home-cards-text); font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 12.5px; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap;
}
.dsh-invest-home-cards-stock-pct {
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace); font-size: 10.5px;
  font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap;
}
.dsh-invest-home-cards-calendar-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dsh-invest-home-cards-calendar-row {
  display: grid;
  grid-template-columns: 4.2em minmax(0, 1fr);
  gap: 7px;
  min-width: 0;
  padding: 6px 4px;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 55%, transparent);
}
.dsh-invest-home-cards-calendar-row:last-of-type {
  border-bottom-color: transparent;
}
.dsh-invest-home-cards-calendar-when {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  color: var(--home-cards-soft);
  font-variant-numeric: tabular-nums;
  line-height: 1.35;
}
.dsh-invest-home-cards-calendar-date {
  white-space: nowrap;
}
.dsh-invest-home-cards-visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
.dsh-invest-home-cards-calendar-tile {
  position: relative;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 34px;
  border: 1px solid color-mix(in srgb, var(--home-cards-border) 90%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--home-cards-text) 4%, transparent);
  line-height: 1;
}
.dsh-invest-home-cards-calendar-tile-month {
  color: var(--home-cards-muted);
  font-size: 9px;
  letter-spacing: 0.04em;
}
.dsh-invest-home-cards-calendar-tile-day {
  margin-top: 2px;
  color: var(--home-cards-text);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-cards-calendar-time {
  color: var(--home-cards-muted);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 10px;
}
.dsh-invest-home-cards-calendar-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dsh-invest-home-cards-calendar-event {
  min-width: 0;
  overflow: hidden;
  color: var(--home-cards-text);
  font-size: 12.5px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-home-cards-calendar-event a { color: inherit; text-decoration: none; }
.dsh-invest-home-cards-calendar-event a:hover { text-decoration: underline; text-underline-offset: 2px; }
.dsh-invest-home-cards-calendar-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  color: var(--home-cards-muted);
  font-size: 11px;
  line-height: 1.35;
}
.dsh-invest-home-cards-calendar-country {
  color: var(--home-cards-soft);
}
.dsh-invest-home-cards-calendar-importance {
  padding: 0 5px;
  border-radius: 4px;
  background: var(--home-cards-hover);
  font-size: 10.5px;
}
.dsh-invest-home-cards-calendar-importance[data-importance='4'],
.dsh-invest-home-cards-calendar-importance-high {
  color: var(--home-cards-up);
  background: color-mix(in srgb, var(--home-cards-up) 10%, transparent);
}
.dsh-invest-home-cards-calendar-importance[data-importance='3'],
.dsh-invest-home-cards-calendar-importance-medium {
  color: var(--home-cards-soft);
}
.dsh-invest-home-cards-calendar-importance-low {
  color: var(--home-cards-muted);
}
.dsh-invest-home-cards-calendar-value {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-home-cards-calendar-foresight {
  margin: 2px 0 0;
  color: var(--home-cards-soft);
  font-size: 11px;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.dsh-invest-home-cards-calendar-list.is-detail .dsh-invest-home-cards-calendar-foresight {
  display: block;
  overflow: visible;
}
.dsh-invest-home-cards-calendar-list.is-detail .dsh-invest-home-cards-calendar-row {
  padding: 8px 4px;
}
.dsh-invest-home-cards-calendar-list.is-detail .dsh-invest-home-cards-calendar-event {
  font-size: 12.5px;
}
.dsh-invest-home-cards-calendar-source {
  margin: 6px 0 0;
  color: var(--home-cards-muted);
  font-size: 11px;
}
.dsh-invest-home-cards-rank {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 5px;
  color: var(--home-cards-muted);
  background: color-mix(in srgb, var(--home-cards-text) 5%, transparent);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-cards-head .dsh-invest-home-cards-rank {
  background: transparent;
}
.dsh-invest-home-cards-row[data-rank='1'] .dsh-invest-home-cards-rank {
  color: var(--home-cards-accent, #2563eb);
  background: color-mix(in srgb, var(--home-cards-accent, #2563eb) 12%, transparent);
}
.dsh-invest-home-cards-row[data-rank='2'] .dsh-invest-home-cards-rank {
  color: var(--home-cards-soft);
  background: color-mix(in srgb, var(--home-cards-text) 8%, transparent);
}
.dsh-invest-home-cards-row[data-rank='3'] .dsh-invest-home-cards-rank {
  color: var(--home-cards-muted);
  background: color-mix(in srgb, var(--home-cards-text) 7%, transparent);
}
.dsh-invest-home-cards-name {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-home-cards-name .dsh-invest-home-cards-ticker {
  display: block;
  margin-left: 0;
  color: var(--home-cards-muted);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 10px;
  line-height: 1.2;
  letter-spacing: 0.02em;
}
.dsh-invest-home-cards-ticker {
  margin-left: 6px;
  color: var(--home-cards-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-cards-num {
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}
.dsh-invest-home-cards-pct {
  justify-self: end;
  padding: 1px 5px;
  border-radius: 5px;
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 11px;
}
.dsh-invest-home-cards-pct.dsh-invest-home-cards-up {
  background: color-mix(in srgb, var(--home-cards-up) 10%, transparent);
}
.dsh-invest-home-cards-pct.dsh-invest-home-cards-down {
  background: color-mix(in srgb, var(--home-cards-down) 10%, transparent);
}
.dsh-invest-home-cards-streak.is-single {
  padding: 0;
  border-color: transparent;
  background: transparent;
  color: var(--home-cards-muted);
}
.dsh-invest-home-cards-streak {
  justify-self: end;
  padding: 1px 6px;
  border: 1px solid color-mix(in srgb, var(--home-cards-up) 26%, transparent);
  border-radius: 999px;
  color: var(--home-cards-up);
  background: color-mix(in srgb, var(--home-cards-up) 8%, transparent);
  font-size: 10.5px;
}
.dsh-invest-home-cards-up {
  color: var(--home-cards-up);
}
.dsh-invest-home-cards-down {
  color: var(--home-cards-down);
}
.dsh-invest-home-cards-reason {
  min-width: 0;
  overflow: hidden;
  color: var(--home-cards-soft);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-home-cards-count {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0 0 5px;
  padding: 0 1px 5px;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 55%, transparent);
}
.dsh-invest-home-cards-count-label {
  color: var(--home-cards-muted);
  font-size: 10.5px;
}
.dsh-invest-home-cards-count-value {
  color: var(--home-cards-text);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 20px;
  font-weight: 600;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-cards-ledger-summary {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  margin: 0 0 3px;
  padding: 0 1px 5px;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 60%, transparent);
}
.dsh-invest-home-cards-ledger-count {
  flex: none;
  color: var(--home-cards-text);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-cards-ledger-hint {
  min-width: 0;
  overflow: hidden;
  color: var(--home-cards-muted);
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-home-cards-ledger-end {
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  color: var(--home-cards-muted);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-home-cards-ledger-stamp {
  display: inline-flex;
  flex: none;
  align-items: center;
  padding: 0 5px;
  border: 1px solid color-mix(in srgb, var(--home-cards-text) 14%, transparent);
  border-radius: 4px;
  color: var(--home-cards-soft);
  background: color-mix(in srgb, var(--home-cards-text) 3%, transparent);
  font-size: 9.5px;
  line-height: 1.6;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-home-cards-ledger-stamp[data-tone='warn'] {
  border-color: color-mix(in srgb, var(--home-cards-warn) 30%, transparent);
  color: var(--home-cards-warn);
  background: color-mix(in srgb, var(--home-cards-warn) 8%, transparent);
}
.dsh-invest-home-cards-ledger-stamp[data-tone='accent'] {
  border-color: color-mix(in srgb, var(--home-cards-accent, #2563eb) 28%, transparent);
  color: var(--home-cards-accent, #2563eb);
  background: color-mix(in srgb, var(--home-cards-accent, #2563eb) 8%, transparent);
}
.dsh-invest-home-cards-ledger-stamp[data-tone='up'] {
  border-color: color-mix(in srgb, var(--home-cards-up) 26%, transparent);
  color: var(--home-cards-up);
  background: color-mix(in srgb, var(--home-cards-up) 7%, transparent);
}
.dsh-invest-home-cards-ledger-stamp[data-tone='down'] {
  border-color: color-mix(in srgb, var(--home-cards-down) 26%, transparent);
  color: var(--home-cards-down);
  background: color-mix(in srgb, var(--home-cards-down) 7%, transparent);
}
.dsh-invest-home-cards-ledger-tile {
  box-sizing: border-box;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 32px;
  border: 1px solid color-mix(in srgb, var(--home-cards-border) 90%, transparent);
  border-radius: 7px;
  background: color-mix(in srgb, var(--home-cards-text) 4%, transparent);
  line-height: 1;
}
.dsh-invest-home-cards-ledger-tile-month {
  color: var(--home-cards-muted);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 8.5px;
  letter-spacing: 0.03em;
}
.dsh-invest-home-cards-ledger-tile-day {
  margin-top: 2px;
  color: var(--home-cards-text);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-cards-ledger-date {
  color: var(--home-cards-muted);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 10px;
  white-space: nowrap;
}
.dsh-invest-home-cards-detail .dsh-invest-home-cards-table {
  /* 桌面详情比卡片宽得多:4px 的列间距在 619px 里会让相邻两列粘成一个数。 */
  column-gap: 10px;
}
.dsh-invest-home-cards-detail .dsh-invest-home-cards-head {
  padding-block: 6px;
  font-size: 11px;
}
.dsh-invest-home-cards-detail .dsh-invest-home-cards-row {
  padding-block: 6px;
}
.dsh-invest-home-cards-card .dsh-invest-home-cards-pct {
  justify-self: end;
  padding: 0;
  background: transparent;
  font-size: 11px;
}
.dsh-invest-home-cards-card .dsh-invest-home-cards-table[data-table='capital-flow'] .dsh-invest-home-cards-num {
  font-size: 11px;
}
.dsh-invest-home-cards-detail .dsh-invest-home-cards-pct {
  padding: 0;
  background: transparent;
  font-size: 11.5px;
}
.dsh-invest-home-cards-detail .dsh-invest-home-cards-name .dsh-invest-home-cards-ticker {
  font-size: 10.5px;
}
.dsh-invest-home-cards-state {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 10px 2px;
  color: var(--home-cards-muted);
}
.dsh-invest-home-cards-state-loading {
  gap: 7px;
  padding: 7px 2px;
}
.dsh-invest-home-cards-skeleton-line {
  height: 8px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--home-cards-text) 7%, transparent);
}
.dsh-invest-home-cards-skeleton-line.is-wide {
  width: 100%;
}
.dsh-invest-home-cards-skeleton-line.is-mid {
  width: 76%;
}
.dsh-invest-home-cards-skeleton-line.is-short {
  width: 48%;
}
.dsh-invest-home-cards-state-error {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  /* 贴内容:原因与重试是一句话,宽卡里也不许拉成一条通栏横幅。 */
  width: fit-content;
  max-width: 100%;
  margin: 2px 0 1px;
  padding: 6px 8px 6px 9px;
  border-left: 2px solid color-mix(in srgb, var(--dsw-alias-state-warn-label, #b26b00) 62%, transparent);
  border-radius: 0 6px 6px 0;
  background: color-mix(in srgb, var(--dsw-alias-state-warn-label, #b26b00) 6%, transparent);
}
.dsh-invest-home-cards-error-message {
  display: -webkit-box;
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  overflow-wrap: anywhere;
  color: var(--home-cards-text);
  font-size: 12px;
  line-height: 1.45;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.dsh-invest-home-cards-retry {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  min-height: 22px;
  padding: 0 9px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.32));
  border-radius: 6px;
  background: transparent;
  color: var(--home-cards-soft);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  cursor: pointer;
}
.dsh-invest-home-cards-retry:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--home-cards-accent) 65%, transparent);
  outline-offset: 1px;
}

@media (hover: hover) {
.dsh-invest-home-cards-retry:hover {
    color: var(--home-cards-text);
    background: var(--home-cards-hover);
  }
}

@media (pointer: coarse) {
.dsh-invest-home-cards-retry {
    min-height: 40px;
  }
}

@container (max-width: 300px) {
.dsh-invest-home-cards-hide-narrow {
    display: none;
  }
}

.dsh-invest-home-cards-trend-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* 填满详情面板的正文区：图按剩余高度伸缩，dock 里不需要滚动才能看全基线。 */
  height: 100%;
  min-height: 0;
  padding: 2px 0;
}
.dsh-invest-home-cards-trend-facts {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: 12px;
  margin: 0;
}
.dsh-invest-home-cards-trend-fact {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.dsh-invest-home-cards-trend-fact dt {
  color: var(--home-cards-muted);
  font-size: 11px;
}
.dsh-invest-home-cards-trend-fact dd {
  margin: 0;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-cards-trend-fact dd.is-up {
  color: var(--home-cards-up);
}
.dsh-invest-home-cards-trend-fact dd.is-down {
  color: var(--home-cards-down);
}
.dsh-invest-home-cards-chart {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  gap: 2px;
  min-height: 132px;
  max-height: 380px;
}
.dsh-invest-home-cards-chart-plot {
  display: grid;
  flex: 1 1 0;
  /* 左右两列是刻度：价格 / 涨跌幅。中间才是画布。 */
  grid-template-columns: 44px minmax(0, 1fr) 44px;
  column-gap: 4px;
  min-height: 0;
}
.dsh-invest-home-cards-chart-axis {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  color: var(--home-cards-muted);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}
.dsh-invest-home-cards-chart-axis.is-percent {
  text-align: right;
}
.dsh-invest-home-cards-chart-time {
  display: flex;
  justify-content: space-between;
  /* 与中间画布对齐：左 44px 轴 + 4px 间隔，右侧同理。 */
  padding: 0 48px;
  color: var(--home-cards-muted);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-cards-trend {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 0;
}
.dsh-invest-home-cards-trend-grid {
  stroke: var(--home-cards-border);
  stroke-opacity: 0.4;
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}
.dsh-invest-home-cards-trend-grid.is-mid {
  stroke-opacity: 0.75;
}
.dsh-invest-home-cards-trend-volume {
  fill: var(--home-cards-tone);
  fill-opacity: 0.28;
}
.dsh-invest-home-cards-trend.is-up {
  --home-cards-tone: var(--home-cards-up);
}
.dsh-invest-home-cards-trend.is-down {
  --home-cards-tone: var(--home-cards-down);
}
.dsh-invest-home-cards-trend.is-flat {
  --home-cards-tone: var(--home-cards-soft);
}
.dsh-invest-home-cards-trend-area {
  fill: var(--home-cards-tone);
  fill-opacity: 0.12;
  stroke: none;
}
.dsh-invest-home-cards-trend-baseline {
  stroke: var(--home-cards-border);
  stroke-width: 1;
  stroke-dasharray: 4 4;
  vector-effect: non-scaling-stroke;
}
.dsh-invest-home-cards-trend-average {
  fill: none;
  stroke: var(--home-cards-muted);
  stroke-width: 1.2;
  vector-effect: non-scaling-stroke;
}
.dsh-invest-home-cards-trend-dot {
  fill: var(--home-cards-tone);
}
.dsh-invest-home-cards-trend-price {
  fill: none;
  stroke: var(--home-cards-tone);
  stroke-width: 1.6;
  stroke-linejoin: round;
  vector-effect: non-scaling-stroke;
}

/* 腾讯供数的卡片 */
.dsh-invest-home-tencent-card,
.dsh-invest-home-tencent-detail {
  --home-cards-text: var(--dsw-alias-label-primary, #e6e8eb);
  --home-cards-soft: var(--dsw-alias-label-secondary, #a8adb5);
  --home-cards-muted: var(--dsw-alias-label-tertiary, #8a8f98);
  --home-cards-border: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --home-cards-bar: var(--dsw-alias-label-tertiary, #8a8f98);
  --home-cards-bar-latest: var(--dsw-alias-state-business-primary, #2563eb);
  --home-cards-up: var(--dsw-alias-state-error-primary, #e5484d);
  --home-cards-down: var(--dsw-alias-state-success-primary, #0ecb81);
  min-width: 0;
  color: var(--home-cards-text);
  font-size: 12px;
  line-height: 1.45;
}
.dsh-invest-home-tencent-card {
  container-type: inline-size;
}
.dsh-invest-home-tencent-detail {
  container-type: inline-size;
}
.dsh-invest-home-tencent-state {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  padding: 6px 2px;
  color: var(--home-cards-muted);
}
.dsh-invest-home-tencent-state-hint {
  font-size: 11px;
}
.dsh-invest-home-tencent-visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
.dsh-invest-home-tencent-state-loading {
  gap: 7px;
  padding: 7px 2px;
}
.dsh-invest-home-tencent-skeleton-line {
  height: 8px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--home-cards-text) 7%, transparent);
}
.dsh-invest-home-tencent-skeleton-line.is-wide {
  width: 100%;
}
.dsh-invest-home-tencent-skeleton-line.is-mid {
  width: 76%;
}
.dsh-invest-home-tencent-skeleton-line.is-short {
  width: 48%;
}
.dsh-invest-home-tencent-state-error {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  /* 贴内容:原因与重试是一句话,宽卡里也不许拉成一条通栏横幅。 */
  width: fit-content;
  max-width: 100%;
  margin: 2px 0 1px;
  padding: 6px 8px 6px 9px;
  border-left: 2px solid color-mix(in srgb, var(--dsw-alias-state-warn-label, #b26b00) 62%, transparent);
  border-radius: 0 6px 6px 0;
  background: color-mix(in srgb, var(--dsw-alias-state-warn-label, #b26b00) 6%, transparent);
}
.dsh-invest-home-tencent-error-message {
  display: -webkit-box;
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  overflow-wrap: anywhere;
  color: var(--home-cards-text);
  font-size: 12px;
  line-height: 1.45;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.dsh-invest-home-tencent-retry {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  min-height: 22px;
  padding: 0 9px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.32));
  border-radius: 6px;
  background: transparent;
  color: var(--home-cards-soft);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  cursor: pointer;
}
.dsh-invest-home-tencent-retry:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--dsw-alias-state-business-primary, #2563eb) 65%, transparent);
  outline-offset: 1px;
}

@media (hover: hover) {
.dsh-invest-home-tencent-retry:hover {
    color: var(--home-cards-text);
    background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  }
}

@media (pointer: coarse) {
.dsh-invest-home-tencent-retry {
    min-height: 40px;
  }
}

.dsh-invest-home-tencent-turnover-summary {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  margin: 0 0 3px;
  padding: 0 0 4px;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 60%, transparent);
}
.dsh-invest-home-tencent-turnover-count {
  flex: none;
  color: var(--home-cards-text);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-tencent-turnover-hint {
  min-width: 0;
  overflow: hidden;
  color: var(--home-cards-muted);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-home-tencent-turnover-delta {
  flex: none;
  margin-left: auto;
  padding: 0 5px;
  border: 1px solid color-mix(in srgb, var(--home-cards-bar-latest) 28%, transparent);
  border-radius: 4px;
  color: var(--home-cards-bar-latest);
  background: color-mix(in srgb, var(--home-cards-bar-latest) 8%, transparent);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 9.5px;
  line-height: 1.6;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-home-tencent-turnover-hero {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  margin: 0 0 2px;
}
.dsh-invest-home-tencent-turnover-hero .dsh-invest-home-tencent-date {
  justify-self: end;
}
.dsh-invest-home-tencent-latest {
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr) auto;
  align-items: baseline;
  gap: 6px;
  margin-bottom: 2px;
  padding-bottom: 5px;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 55%, transparent);
}
.dsh-invest-home-tencent-latest-label {
  color: var(--home-cards-muted);
  font-size: 10.5px;
}
.dsh-invest-home-tencent-amount {
  color: var(--home-cards-text);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 20px;
  font-weight: 600;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-tencent-latest.is-detail .dsh-invest-home-tencent-amount {
  font-size: 26px;
}
.dsh-invest-home-tencent-date {
  min-width: 0;
  overflow: hidden;
  color: var(--home-cards-muted);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-home-tencent-change {
  padding: 1px 6px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--home-cards-text) 5%, transparent);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-tencent-change.dsh-invest-home-tencent-up {
  background: color-mix(in srgb, var(--home-cards-up) 10%, transparent);
}
.dsh-invest-home-tencent-change.dsh-invest-home-tencent-down {
  background: color-mix(in srgb, var(--home-cards-down) 10%, transparent);
}
.dsh-invest-home-tencent-up {
  color: var(--home-cards-up);
}
.dsh-invest-home-tencent-down {
  color: var(--home-cards-down);
}
.dsh-invest-home-tencent-chart {
  display: block;
  width: 100%;
  height: 32px;
  overflow: hidden;
}
.dsh-invest-home-tencent-chart-average {
  stroke: color-mix(in srgb, var(--home-cards-muted) 82%, transparent);
  stroke-width: 0.8;
  stroke-dasharray: 2 2;
  opacity: 0.7;
  vector-effect: non-scaling-stroke;
}
.dsh-invest-home-tencent-chart-detail {
  height: 120px;
  margin: 6px 0 10px;
}
.dsh-invest-home-tencent-bar {
  fill: var(--home-cards-bar);
}
.dsh-invest-home-tencent-bar-latest {
  fill: var(--home-cards-bar-latest);
}
.dsh-invest-home-tencent-caption {
  margin: 3px 0 0;
  color: var(--home-cards-muted);
  font-size: 10px;
}
.dsh-invest-home-tencent-caveat {
  margin: 1px 0 0;
  color: var(--home-cards-muted);
  font-size: 10px;
}
.dsh-invest-home-tencent-table {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dsh-invest-home-tencent-row {
  display: grid;
  grid-template-columns: 86px minmax(0, 1fr) 80px;
  align-items: center;
  gap: 6px;
  padding: 3px 4px;
  border-radius: 6px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-tencent-row-head {
  color: var(--home-cards-muted);
  font-size: 10.5px;
  border-bottom: 1px solid var(--home-cards-border);
  border-radius: 0;
}
.dsh-invest-home-tencent-row-head span {
  white-space: nowrap;
}
.dsh-invest-home-tencent-detail .dsh-invest-home-tencent-row {
  padding-block: 5px;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 45%, transparent);
  border-radius: 0;
}
.dsh-invest-home-tencent-detail .dsh-invest-home-tencent-row:not(.dsh-invest-home-tencent-row-head):last-child {
  border-bottom: 0;
}
.dsh-invest-home-tencent-detail .dsh-invest-home-tencent-row-head {
  font-size: 11px;
}
.dsh-invest-home-tencent-detail .dsh-invest-home-tencent-global-table-row {
  padding-block: 6px;
  border-radius: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 45%, transparent);
}
.dsh-invest-home-tencent-detail .dsh-invest-home-tencent-global-table-head {
  border-bottom: 1px solid var(--home-cards-border);
}
.dsh-invest-home-tencent-detail .dsh-invest-home-tencent-global-table-row:last-child {
  border-bottom: 0;
}
.dsh-invest-home-tencent-num {
  text-align: right;
}
.dsh-invest-home-tencent-global-summary {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin: 0 0 2px;
  color: var(--home-cards-muted);
  font-size: 10px;
}
.dsh-invest-home-tencent-global-summary-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-home-tencent-global-breadth {
  display: inline-flex;
  flex: none;
  gap: 7px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-tencent-global-breadth-flat {
  color: var(--home-cards-muted);
}
.dsh-invest-home-tencent-global-ledger {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto auto;
  column-gap: 10px;
  min-width: 0;
}
.dsh-invest-home-tencent-global-head,
.dsh-invest-home-tencent-global-quote {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  align-items: center;
  min-width: 0;
}
.dsh-invest-home-tencent-global-head {
  padding: 0 0 4px;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 80%, transparent);
  color: var(--home-cards-muted);
  font-size: 10px;
}
.dsh-invest-home-tencent-global-group-head {
  display: flex;
  grid-column: 1 / -1;
  align-items: center;
  gap: 5px;
  padding: 7px 0 2px;
}
.dsh-invest-home-tencent-global-group-title {
  margin: 0;
  color: var(--home-cards-muted);
  font-size: 10px;
  font-weight: 500;
}
.dsh-invest-home-tencent-global-group-count {
  min-width: 14px;
  padding: 0 4px;
  border-radius: 999px;
  color: var(--home-cards-muted);
  background: color-mix(in srgb, var(--home-cards-text) 6%, transparent);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 9px;
  line-height: 1.5;
  text-align: center;
}
.dsh-invest-home-tencent-global-quote {
  padding: 4px 0;
  border-bottom: 1px solid color-mix(in srgb, var(--home-cards-border) 45%, transparent);
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-tencent-global-quote:last-child {
  border-bottom: 0;
}
.dsh-invest-home-tencent-global-quote-name {
  min-width: 0;
  overflow: hidden;
  color: var(--home-cards-soft);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-home-tencent-global-quote-price {
  color: var(--home-cards-text);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 12.5px;
  font-weight: 600;
  text-align: right;
  white-space: nowrap;
}
.dsh-invest-home-tencent-global-quote-change,
.dsh-invest-home-tencent-global-quote-pct {
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 10.5px;
  text-align: right;
  white-space: nowrap;
}
.dsh-invest-home-tencent-global-quote-missing {
  grid-column: 2 / -1;
  color: var(--home-cards-muted);
  font-size: 10.5px;
  text-align: right;
  white-space: nowrap;
}
.dsh-invest-home-tencent-global-footer {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin: 6px 0 0;
}
.dsh-invest-home-tencent-asof {
  color: var(--home-cards-muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-home-tencent-source {
  color: var(--home-cards-muted);
  font-size: 10px;
  white-space: nowrap;
}
.dsh-invest-home-tencent-global-table {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dsh-invest-home-tencent-global-table-row {
  display: grid;
  grid-template-columns: minmax(72px, 1.5fr) repeat(6, minmax(0, 1fr)) minmax(96px, 1.1fr);
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 4px;
  border-radius: 6px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-home-tencent-global-table-head {
  color: var(--home-cards-muted);
  font-size: 11px;
  border-bottom: 1px solid var(--home-cards-border);
  border-radius: 0;
}
.dsh-invest-home-tencent-global-cell {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-home-tencent-global-time {
  padding-left: 6px;
  color: var(--home-cards-muted);
  font-size: 11px;
}

@container (max-width: 340px) {
.dsh-invest-home-tencent-global-ledger {
    grid-template-columns: minmax(0, 1fr) auto auto;
  }
.dsh-invest-home-tencent-global-change-col {
    display: none;
  }
}

@container (max-width: 520px) {
.dsh-invest-home-tencent-global-table-row {
    gap: 4px;
    font-size: 11px;
  }
}

@container (max-width: 220px) {
.dsh-invest-home-tencent-row {
    grid-template-columns: 73px minmax(0, 1fr) 75px;
    gap: 4px;
  }
}
`;

/**
 * 把卡片 body 的样式表注入文档（幂等）。
 * @returns 本次是否真的注入了。
 */
export function ensureCardStyles(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.getElementById(STYLE_ID) !== null) return false;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = HOME_CARD_CSS;
  document.head.appendChild(style);
  return true;
}
