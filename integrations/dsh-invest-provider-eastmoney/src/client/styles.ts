// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 东财自己那几张卡片 body 的样式(作用域化)。
 *
 * 通用卡（热门股票 / 热门板块 / 涨停聚焦 / 主力资金 / 财经日历）的样式已随卡片收归
 * 首页。外框、卡槽网格与卡片标题由首页画,这里只画 body:列宽、状态行、涨跌颜色。
 * 三条规矩与仓库其余界面一致:每个顶层选择器以 `.dsh-invest-*` 开头;主题令牌只用
 * 宿主声明过的名字且带 fallback;响应式走容器查询。
 *
 * @module dsh-invest-provider-eastmoney/client/styles
 */

const STYLE_ID = 'dsh-invest-provider-eastmoney-styles';

/** 样式表正文;`tests/client/cards.spec.tsx` 的类名覆盖用例逐条核对渲染出的类。 */
export const EASTMONEY_CSS = `.dsh-invest-eastmoney-card,
.dsh-invest-eastmoney-detail {
  --eastmoney-text: var(--dsw-alias-label-primary, #e6e8eb);
  --eastmoney-soft: var(--dsw-alias-label-secondary, #a8adb5);
  --eastmoney-muted: var(--dsw-alias-label-tertiary, #8a8f98);
  --eastmoney-border: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --eastmoney-hover: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  --eastmoney-up: var(--dsw-alias-state-error-primary, #e5484d);
  --eastmoney-down: var(--dsw-alias-state-success-primary, #0ecb81);
  --eastmoney-accent: var(--dsw-alias-state-business-primary, #2563eb);
  --eastmoney-warn: var(--dsw-alias-state-warn-primary, #d97706);
  --eastmoney-gap: 4px;
  min-width: 0;
  color: var(--eastmoney-text);
  font-size: 12px;
  line-height: 1.45;
}
.dsh-invest-eastmoney-card {
  container-type: inline-size;
}
.dsh-invest-eastmoney-detail {
  container-type: inline-size;
}
.dsh-invest-eastmoney-caption {
  margin: 0 0 6px;
  color: var(--eastmoney-muted);
  font-size: 11px;
}
.dsh-invest-eastmoney-stale {
  margin: 0 0 6px;
  color: var(--eastmoney-muted);
  font-size: 11px;
}
.dsh-invest-eastmoney-table {
  display: grid;
  /* 列宽由父级网格定义,表头与每一行用 subgrid 共享 —— 这才是同一张表对齐的前提。 */
  column-gap: var(--eastmoney-gap);
  row-gap: 0;
  min-width: 0;
}
.dsh-invest-eastmoney-table[data-table='stocks'] {
  grid-template-columns: 1.8em minmax(0, 1fr) auto auto auto;
}
.dsh-invest-eastmoney-table[data-table='stocks-detail'] {
  grid-template-columns: 1.8em minmax(0, 1fr) auto auto auto;
}
.dsh-invest-eastmoney-table[data-table='sectors'] {
  grid-template-columns: minmax(0, 1fr) auto auto minmax(0, 1fr);
}
.dsh-invest-eastmoney-table[data-table='limit-up'] {
  grid-template-columns: minmax(0, 1fr) auto auto minmax(0, 1.3fr);
}
.dsh-invest-eastmoney-table[data-table='limit-up-detail'] {
  grid-template-columns: minmax(0, 1.2fr) auto auto auto auto minmax(0, 1.2fr);
}
.dsh-invest-eastmoney-table[data-table='st-risk'] {
  grid-template-columns: minmax(0, 1fr) auto;
}
.dsh-invest-eastmoney-table[data-table='lockup'] {
  grid-template-columns: minmax(0, 1fr) auto auto auto;
}
.dsh-invest-eastmoney-table[data-table='lhb'] {
  grid-template-columns: minmax(0, 1.2fr) auto auto;
}
.dsh-invest-eastmoney-table[data-table='monitor'] {
  grid-template-columns: minmax(0, 1fr) auto;
}
.dsh-invest-eastmoney-table[data-table='anomaly'] {
  grid-template-columns: minmax(0, 1.1fr) auto auto;
}
.dsh-invest-eastmoney-table[data-table='ipo'] {
  grid-template-columns: minmax(0, 1fr) auto auto;
}
.dsh-invest-eastmoney-table[data-table='hot-rank'] {
  grid-template-columns: minmax(0, 1fr) auto auto;
}
.dsh-invest-eastmoney-table[data-table='capital-flow'] {
  grid-template-columns: minmax(0, 1fr) auto auto auto;
}
.dsh-invest-eastmoney-table[data-table='capital-flow-detail'] {
  grid-template-columns: 1.8em minmax(0, 1fr) auto auto auto auto;
}
.dsh-invest-eastmoney-head,
.dsh-invest-eastmoney-row {
  display: grid;
  align-items: center;
  min-width: 0;
  /* 横向不留内缩:表头、数据行与卡片标题共用同一条左边线。 */
  padding: 4px 0;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-eastmoney-row-stocks,
.dsh-invest-eastmoney-row-stocks-detail,
.dsh-invest-eastmoney-row-sectors,
.dsh-invest-eastmoney-row-limit-up,
.dsh-invest-eastmoney-row-limit-up-detail,
.dsh-invest-eastmoney-row-capital-flow,
.dsh-invest-eastmoney-row-capital-flow-detail,
.dsh-invest-eastmoney-row-st-risk,
.dsh-invest-eastmoney-row-lockup,
.dsh-invest-eastmoney-row-lhb,
.dsh-invest-eastmoney-row-monitor,
.dsh-invest-eastmoney-row-anomaly,
.dsh-invest-eastmoney-row-ipo,
.dsh-invest-eastmoney-row-hot-rank {
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
}
.dsh-invest-eastmoney-head {
  padding-bottom: 5px;
  color: var(--eastmoney-muted);
  font-size: 10.5px;
  border-bottom: 1px solid color-mix(in srgb, var(--eastmoney-border) 80%, transparent);
}
.dsh-invest-eastmoney-row {
  width: 100%;
  border: 0;
  border-radius: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--eastmoney-border) 50%, transparent);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.dsh-invest-eastmoney-row:last-child {
  border-bottom-color: transparent;
}
@media (hover: hover) {
.dsh-invest-eastmoney-row:hover {
    background: var(--eastmoney-hover);
  }
}
.dsh-invest-eastmoney-row:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary, #2563eb);
  outline-offset: -2px;
}
@media (hover: hover) {
.dsh-invest-eastmoney-limitup-row:hover { background: var(--eastmoney-hover); }
}
@container (max-width: 260px) {
.dsh-invest-eastmoney-limitup-row { grid-template-columns: minmax(0, 1fr) 5.2em 4.6em; }
.dsh-invest-eastmoney-limitup-reason { display: none; }
}
@media (hover: hover) {
.dsh-invest-eastmoney-flow-more:hover { text-decoration: underline; text-underline-offset: 2px; }
}
@media (hover: hover) {
.dsh-invest-eastmoney-sector-row:not([data-static='true']):hover { background: var(--eastmoney-hover); }
}
@container (max-width: 380px) {
.dsh-invest-eastmoney-sector-row { grid-template-columns: minmax(0, 1fr) 4.6em 5.8em minmax(0, 1fr); gap: 6px; }
.dsh-invest-eastmoney-sector-bar { display: none; }
}
@container (max-width: 300px) {
.dsh-invest-eastmoney-sector-row { grid-template-columns: minmax(0, 1fr) 4.6em 5.8em; }
.dsh-invest-eastmoney-sector-leader { display: none; }
}
@media (hover: hover) {
.dsh-invest-eastmoney-stock-row:hover { background: var(--eastmoney-hover); }
}
.dsh-invest-eastmoney-visually-hidden {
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
.dsh-invest-eastmoney-head .dsh-invest-eastmoney-rank {
  background: transparent;
}
.dsh-invest-eastmoney-row[data-rank='1'] .dsh-invest-eastmoney-rank {
  color: var(--eastmoney-accent, #2563eb);
  background: color-mix(in srgb, var(--eastmoney-accent, #2563eb) 12%, transparent);
}
.dsh-invest-eastmoney-row[data-rank='2'] .dsh-invest-eastmoney-rank {
  color: var(--eastmoney-soft);
  background: color-mix(in srgb, var(--eastmoney-text) 8%, transparent);
}
.dsh-invest-eastmoney-row[data-rank='3'] .dsh-invest-eastmoney-rank {
  color: var(--eastmoney-muted);
  background: color-mix(in srgb, var(--eastmoney-text) 7%, transparent);
}
.dsh-invest-eastmoney-name {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-eastmoney-name .dsh-invest-eastmoney-ticker {
  display: block;
  margin-left: 0;
  color: var(--eastmoney-muted);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 10px;
  line-height: 1.2;
  letter-spacing: 0.02em;
}
.dsh-invest-eastmoney-ticker {
  margin-left: 6px;
  color: var(--eastmoney-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-eastmoney-num {
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}
.dsh-invest-eastmoney-pct.dsh-invest-eastmoney-up {
  background: color-mix(in srgb, var(--eastmoney-up) 10%, transparent);
}
.dsh-invest-eastmoney-pct.dsh-invest-eastmoney-down {
  background: color-mix(in srgb, var(--eastmoney-down) 10%, transparent);
}
.dsh-invest-eastmoney-up {
  color: var(--eastmoney-up);
}
.dsh-invest-eastmoney-down {
  color: var(--eastmoney-down);
}
.dsh-invest-eastmoney-count {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0 0 5px;
  padding: 0 1px 5px;
  border-bottom: 1px solid color-mix(in srgb, var(--eastmoney-border) 55%, transparent);
}
.dsh-invest-eastmoney-count-label {
  color: var(--eastmoney-muted);
  font-size: 10.5px;
}
.dsh-invest-eastmoney-count-value {
  color: var(--eastmoney-text);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 20px;
  font-weight: 600;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-eastmoney-ledger-summary {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  margin: 0 0 3px;
  padding: 0 1px 5px;
  border-bottom: 1px solid color-mix(in srgb, var(--eastmoney-border) 60%, transparent);
}
.dsh-invest-eastmoney-ledger-count {
  flex: none;
  color: var(--eastmoney-text);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-eastmoney-ledger-hint {
  min-width: 0;
  overflow: hidden;
  color: var(--eastmoney-muted);
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-eastmoney-ledger-end {
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  color: var(--eastmoney-muted);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-eastmoney-ledger-list {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.dsh-invest-eastmoney-ledger-row {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-width: 0;
  padding: 5px 0;
  border: 0;
  border-radius: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--eastmoney-border) 45%, transparent);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.dsh-invest-eastmoney-ledger-row.is-dated {
  grid-template-columns: 30px minmax(0, 1fr) auto;
  gap: 8px;
}
.dsh-invest-eastmoney-ledger-row.is-ranked {
  grid-template-columns: 24px minmax(0, 1fr) auto;
  gap: 8px;
}
.dsh-invest-eastmoney-ledger-row:last-child {
  border-bottom-color: transparent;
}
@media (hover: hover) {
.dsh-invest-eastmoney-ledger-row:hover {
    background: var(--eastmoney-hover);
  }
}
.dsh-invest-eastmoney-ledger-row:focus-visible {
  outline: 2px solid var(--eastmoney-accent, #2563eb);
  outline-offset: -2px;
}
.dsh-invest-eastmoney-ledger-identity {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.dsh-invest-eastmoney-ledger-name-line {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.dsh-invest-eastmoney-ledger-name {
  min-width: 0;
  overflow: hidden;
  color: var(--eastmoney-text);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-eastmoney-ledger-meta {
  min-width: 0;
  overflow: hidden;
  color: var(--eastmoney-muted);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 9.5px;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-eastmoney-ledger-tail {
  display: flex;
  flex: none;
  align-items: center;
  gap: 5px;
  justify-self: end;
  white-space: nowrap;
}
.dsh-invest-eastmoney-ledger-metric {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: flex-end;
  gap: 0;
  min-width: 0;
}
.dsh-invest-eastmoney-ledger-metric-line {
  display: flex;
  align-items: baseline;
  gap: 3px;
  white-space: nowrap;
}
.dsh-invest-eastmoney-ledger-window {
  color: var(--eastmoney-muted);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 9.5px;
}
.dsh-invest-eastmoney-ledger-value {
  color: var(--eastmoney-text);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 12.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-eastmoney-ledger-caption {
  color: var(--eastmoney-muted);
  font-size: 9.5px;
  line-height: 1.3;
  white-space: nowrap;
}
.dsh-invest-eastmoney-ledger-stamp {
  display: inline-flex;
  flex: none;
  align-items: center;
  padding: 0 5px;
  border: 1px solid color-mix(in srgb, var(--eastmoney-text) 14%, transparent);
  border-radius: 4px;
  color: var(--eastmoney-soft);
  background: color-mix(in srgb, var(--eastmoney-text) 3%, transparent);
  font-size: 9.5px;
  line-height: 1.6;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-eastmoney-ledger-stamp[data-tone='warn'] {
  border-color: color-mix(in srgb, var(--eastmoney-warn) 30%, transparent);
  color: var(--eastmoney-warn);
  background: color-mix(in srgb, var(--eastmoney-warn) 8%, transparent);
}
.dsh-invest-eastmoney-ledger-stamp[data-tone='accent'] {
  border-color: color-mix(in srgb, var(--eastmoney-accent, #2563eb) 28%, transparent);
  color: var(--eastmoney-accent, #2563eb);
  background: color-mix(in srgb, var(--eastmoney-accent, #2563eb) 8%, transparent);
}
.dsh-invest-eastmoney-ledger-stamp[data-tone='up'] {
  border-color: color-mix(in srgb, var(--eastmoney-up) 26%, transparent);
  color: var(--eastmoney-up);
  background: color-mix(in srgb, var(--eastmoney-up) 7%, transparent);
}
.dsh-invest-eastmoney-ledger-stamp[data-tone='down'] {
  border-color: color-mix(in srgb, var(--eastmoney-down) 26%, transparent);
  color: var(--eastmoney-down);
  background: color-mix(in srgb, var(--eastmoney-down) 7%, transparent);
}
.dsh-invest-eastmoney-ledger-tile {
  box-sizing: border-box;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 32px;
  border: 1px solid color-mix(in srgb, var(--eastmoney-border) 90%, transparent);
  border-radius: 7px;
  background: color-mix(in srgb, var(--eastmoney-text) 4%, transparent);
  line-height: 1;
}
.dsh-invest-eastmoney-ledger-tile-month {
  color: var(--eastmoney-muted);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 8.5px;
  letter-spacing: 0.03em;
}
.dsh-invest-eastmoney-ledger-tile-day {
  margin-top: 2px;
  color: var(--eastmoney-text);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-eastmoney-ledger-date {
  color: var(--eastmoney-muted);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 10px;
  white-space: nowrap;
}
.dsh-invest-eastmoney-ma-list {
  display: grid;
  grid-template-columns: 6.6em minmax(0, 1fr) auto auto;
  column-gap: var(--eastmoney-gap);
  row-gap: 0;
  min-width: 0;
}
.dsh-invest-eastmoney-ma-head,
.dsh-invest-eastmoney-ma-row {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  align-items: start;
  min-width: 0;
  padding: 5px 4px 5px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--eastmoney-border) 55%, transparent);
}
.dsh-invest-eastmoney-ma-row {
  position: relative;
}
.dsh-invest-eastmoney-ma-row::before {
  content: '';
  position: absolute;
  left: 4px;
  top: 0;
  bottom: 0;
  width: 1px;
  background: color-mix(in srgb, var(--eastmoney-border) 85%, transparent);
}
.dsh-invest-eastmoney-ma-row::after {
  content: '';
  position: absolute;
  left: 1.5px;
  top: 10px;
  width: 6px;
  height: 6px;
  border: 1px solid var(--eastmoney-border);
  border-radius: 50%;
  background: var(--eastmoney-text);
}
.dsh-invest-eastmoney-ma-head {
  color: var(--eastmoney-muted);
  font-size: 11px;
}
.dsh-invest-eastmoney-ma-date {
  color: var(--eastmoney-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-eastmoney-ma-main {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.dsh-invest-eastmoney-ma-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-eastmoney-ma-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  color: var(--eastmoney-muted);
  font-size: 11px;
}
.dsh-invest-eastmoney-ma-acquirer {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-eastmoney-ma-progress {
  padding: 1px 6px;
  border: 1px solid color-mix(in srgb, var(--eastmoney-accent, #2563eb) 24%, var(--eastmoney-border));
  border-radius: 999px;
  color: var(--eastmoney-soft);
  background: color-mix(in srgb, var(--eastmoney-accent, #2563eb) 7%, transparent);
  font-size: 10.5px;
  white-space: nowrap;
}
.dsh-invest-eastmoney-ma-list.is-detail .dsh-invest-eastmoney-ma-row {
  padding-block: 8px;
}
.dsh-invest-eastmoney-ma-list.is-detail .dsh-invest-eastmoney-ma-progress {
  padding: 0;
  border-color: transparent;
  background: transparent;
  color: var(--eastmoney-soft);
  font-size: 11px;
}
.dsh-invest-eastmoney-ma-listed {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--eastmoney-accent, #2563eb);
  font: inherit;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}
.dsh-invest-eastmoney-ma-listed:hover { text-decoration: underline; text-underline-offset: 2px; }
.dsh-invest-eastmoney-ma-listed:focus-visible { outline: 2px solid var(--eastmoney-accent, #2563eb); outline-offset: 1px; }
.dsh-invest-eastmoney-ma-listed-label { color: var(--eastmoney-muted); font-size: 10px; white-space: nowrap; }
.dsh-invest-eastmoney-ma-listed-name {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dsh-invest-eastmoney-ma-code {
  color: var(--eastmoney-muted);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-variant-numeric: tabular-nums;
}
.dsh-invest-eastmoney-ma-amount {
  color: var(--eastmoney-soft);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-eastmoney-detail .dsh-invest-eastmoney-table {
  /* 桌面详情比卡片宽得多:4px 的列间距在 619px 里会让相邻两列粘成一个数。 */
  column-gap: 10px;
}
.dsh-invest-eastmoney-detail .dsh-invest-eastmoney-ma-list {
  column-gap: 10px;
}
.dsh-invest-eastmoney-detail .dsh-invest-eastmoney-head {
  padding-block: 6px;
  font-size: 11px;
}
.dsh-invest-eastmoney-detail .dsh-invest-eastmoney-row {
  padding-block: 6px;
}
.dsh-invest-eastmoney-card .dsh-invest-eastmoney-pct {
  justify-self: end;
  padding: 0;
  background: transparent;
  font-size: 11px;
}
.dsh-invest-eastmoney-card .dsh-invest-eastmoney-table[data-table='capital-flow'] .dsh-invest-eastmoney-num {
  font-size: 11px;
}
.dsh-invest-eastmoney-detail .dsh-invest-eastmoney-pct {
  padding: 0;
  background: transparent;
  font-size: 11.5px;
}
.dsh-invest-eastmoney-detail .dsh-invest-eastmoney-name .dsh-invest-eastmoney-ticker {
  font-size: 10.5px;
}
.dsh-invest-eastmoney-state {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 10px 2px;
  color: var(--eastmoney-muted);
}
.dsh-invest-eastmoney-state-loading {
  gap: 7px;
  padding: 7px 2px;
}
.dsh-invest-eastmoney-skeleton-line {
  height: 8px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--eastmoney-text) 7%, transparent);
}
.dsh-invest-eastmoney-skeleton-line.is-wide {
  width: 100%;
}
.dsh-invest-eastmoney-skeleton-line.is-mid {
  width: 76%;
}
.dsh-invest-eastmoney-skeleton-line.is-short {
  width: 48%;
}
.dsh-invest-eastmoney-state-error {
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
.dsh-invest-eastmoney-error-message {
  display: -webkit-box;
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  overflow-wrap: anywhere;
  color: var(--eastmoney-text);
  font-size: 12px;
  line-height: 1.45;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.dsh-invest-eastmoney-retry {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  min-height: 22px;
  padding: 0 9px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.32));
  border-radius: 6px;
  background: transparent;
  color: var(--eastmoney-soft);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  cursor: pointer;
}
.dsh-invest-eastmoney-retry:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--eastmoney-accent) 65%, transparent);
  outline-offset: 1px;
}
@media (hover: hover) {
.dsh-invest-eastmoney-retry:hover {
    color: var(--eastmoney-text);
    background: var(--eastmoney-hover);
  }
}
@media (pointer: coarse) {
.dsh-invest-eastmoney-retry {
    min-height: 40px;
  }
}
@container (max-width: 300px) {
.dsh-invest-eastmoney-hide-narrow {
    display: none;
  }
.dsh-invest-eastmoney-ma-list {
    grid-template-columns: minmax(0, 1fr) auto auto;
  }
.dsh-invest-eastmoney-ma-date {
    display: none;
  }
}
.dsh-invest-eastmoney-dc {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dsh-invest-eastmoney-dc-caption {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}
.dsh-invest-eastmoney-dc-caption-title {
  font-weight: 600;
}
.dsh-invest-eastmoney-dc-caption-hint {
  color: var(--eastmoney-muted);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-eastmoney-dc-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  min-width: 0;
}
@container (max-width: 360px) {
.dsh-invest-eastmoney-dc-hint {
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
}
@container (max-width: 340px) {
.dsh-invest-eastmoney-dc-row {
    grid-template-columns: 20px minmax(0, 1fr);
    gap: 5px;
    padding: 6px;
  }
.dsh-invest-eastmoney-dc-icon {
    width: 20px;
    height: 20px;
    border-radius: 6px;
  }
.dsh-invest-eastmoney-dc-arrow {
    display: none;
  }
}
.dsh-invest-eastmoney-dc-row {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 7px 7px;
  border: 1px solid color-mix(in srgb, var(--eastmoney-border) 90%, transparent);
  border-radius: 9px;
  background: color-mix(in srgb, var(--eastmoney-text) 3%, transparent);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 140ms ease, background-color 140ms ease;
}
.dsh-invest-eastmoney-dc-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 7px;
  color: var(--eastmoney-accent, #2563eb);
  background: color-mix(in srgb, var(--eastmoney-accent, #2563eb) 10%, transparent);
}
@media (hover: hover) {
.dsh-invest-eastmoney-dc-row:hover {
    background: var(--eastmoney-hover);
  }
}
.dsh-invest-eastmoney-dc-row:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary, #2563eb);
  outline-offset: -2px;
}
.dsh-invest-eastmoney-dc-main {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.dsh-invest-eastmoney-dc-name {
  font-weight: 600;
}
.dsh-invest-eastmoney-dc-hint {
  color: var(--eastmoney-muted);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-eastmoney-dc-arrow {
  color: var(--eastmoney-muted);
}
.dsh-invest-eastmoney-dc-note {
  margin: 0;
  padding-top: 5px;
  border-top: 1px solid color-mix(in srgb, var(--eastmoney-border) 55%, transparent);
  color: var(--eastmoney-muted);
  font-size: 10.5px;
  line-height: 1.4;
}
.dsh-invest-eastmoney-trend-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* 填满详情面板的正文区：图按剩余高度伸缩，dock 里不需要滚动才能看全基线。 */
  height: 100%;
  min-height: 0;
  padding: 2px 0;
}
.dsh-invest-eastmoney-trend-facts {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: 12px;
  margin: 0;
}
.dsh-invest-eastmoney-trend-fact {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.dsh-invest-eastmoney-trend-fact dt {
  color: var(--eastmoney-muted);
  font-size: 11px;
}
.dsh-invest-eastmoney-trend-fact dd {
  margin: 0;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-eastmoney-trend-fact dd.is-up {
  color: var(--eastmoney-up);
}
.dsh-invest-eastmoney-trend-fact dd.is-down {
  color: var(--eastmoney-down);
}
.dsh-invest-eastmoney-chart {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  gap: 2px;
  min-height: 132px;
  max-height: 380px;
}
.dsh-invest-eastmoney-chart-plot {
  display: grid;
  flex: 1 1 0;
  /* 左右两列是刻度：价格 / 涨跌幅。中间才是画布。 */
  grid-template-columns: 44px minmax(0, 1fr) 44px;
  column-gap: 4px;
  min-height: 0;
}
.dsh-invest-eastmoney-chart-axis {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  color: var(--eastmoney-muted);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}
.dsh-invest-eastmoney-chart-axis.is-percent {
  text-align: right;
}
.dsh-invest-eastmoney-chart-time {
  display: flex;
  justify-content: space-between;
  /* 与中间画布对齐：左 44px 轴 + 4px 间隔，右侧同理。 */
  padding: 0 48px;
  color: var(--eastmoney-muted);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-eastmoney-trend {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 0;
}
.dsh-invest-eastmoney-trend-grid {
  stroke: var(--eastmoney-border);
  stroke-opacity: 0.4;
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}
.dsh-invest-eastmoney-trend-grid.is-mid {
  stroke-opacity: 0.75;
}
.dsh-invest-eastmoney-trend-volume {
  fill: var(--eastmoney-tone);
  fill-opacity: 0.28;
}
.dsh-invest-eastmoney-trend.is-up {
  --eastmoney-tone: var(--eastmoney-up);
}
.dsh-invest-eastmoney-trend.is-down {
  --eastmoney-tone: var(--eastmoney-down);
}
.dsh-invest-eastmoney-trend.is-flat {
  --eastmoney-tone: var(--eastmoney-soft);
}
.dsh-invest-eastmoney-trend-area {
  fill: var(--eastmoney-tone);
  fill-opacity: 0.12;
  stroke: none;
}
.dsh-invest-eastmoney-trend-baseline {
  stroke: var(--eastmoney-border);
  stroke-width: 1;
  stroke-dasharray: 4 4;
  vector-effect: non-scaling-stroke;
}
.dsh-invest-eastmoney-trend-average {
  fill: none;
  stroke: var(--eastmoney-muted);
  stroke-width: 1.2;
  vector-effect: non-scaling-stroke;
}
.dsh-invest-eastmoney-trend-dot {
  fill: var(--eastmoney-tone);
}
.dsh-invest-eastmoney-trend-price {
  fill: none;
  stroke: var(--eastmoney-tone);
  stroke-width: 1.6;
  stroke-linejoin: round;
  vector-effect: non-scaling-stroke;
}`;

/**
 * 把样式表插进文档一次。多次调用(重挂/HMR)不会重复插入。
 */
export function ensureStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID) !== null) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = EASTMONEY_CSS;
  document.head.append(style);
}
