// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自动化任务页的样式表。
 *
 * 版式是一张发车板:时刻列是唯一的强视觉,其余退到细线与弱色;整页只在
 * 「下一个要触发的任务」上用一次品牌色。
 *
 * 三条与核心一致的规矩:每个顶层选择器都以 `.dsh-invest-schedule-*` 开头;
 * 主题令牌只用宿主声明过的名字并带 fallback;响应式走容器查询。
 * 唯一的 `@media` 是 `pointer: coarse`(输入能力,不是视口宽度)与减少动效。
 *
 * @module dsh-invest-schedule/client/styles
 */

/** 样式表 id;幂等注入靠它。 */
export const SCHEDULE_STYLE_ID = 'dsh-invest-schedule-styles';

export const SCHEDULE_CSS = `
.dsh-invest-schedule-root {
  --sch-ink: var(--dsw-alias-label-primary, #e6e8eb);
  --sch-ink-soft: var(--dsw-alias-label-secondary, #a8adb5);
  --sch-muted: var(--dsw-alias-label-tertiary, #8a8f98);
  --sch-line: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --sch-line-strong: var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.45));
  --sch-bg: var(--dsw-alias-bg-base, transparent);
  --sch-surface: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.06));
  --sch-surface-2: var(--dsw-alias-bg-layer-2, rgba(128, 128, 128, 0.1));
  --sch-hover: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.1));
  --sch-accent: var(--dsw-alias-link, #4d8dff);
  --sch-ok: var(--dsw-alias-state-success-primary, #30a46c);
  --sch-warn: var(--dsw-alias-state-warn-primary, #d99a2b);
  --sch-danger: var(--dsw-alias-state-error-primary, #e5484d);
  --sch-primary-fill: var(--dsw-alias-button-primary-fill, #1f2328);
  --sch-primary-hover: var(--dsw-alias-button-primary-hover, #2b3037);
  --sch-on-primary: var(--dsw-alias-label-primary-inverted, #ffffff);
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  color: var(--sch-ink);
  background: var(--sch-bg);
  container-type: inline-size;
  container-name: dsh-invest;
  font-size: 13px;
  line-height: 1.5;
}

/* 页头由核心 PageHeader 画;这里只让内容自己滚,页头不跟着走。 */
.dsh-invest-schedule-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 14px 20px 28px;
  box-sizing: border-box;
}

/* ── 工具栏 ─────────────────────────────────────────────── */

.dsh-invest-schedule-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px 20px;
  margin-bottom: 16px;
}

.dsh-invest-schedule-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 18px;
}

.dsh-invest-schedule-filter {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  padding: 4px 0 5px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--sch-muted);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.dsh-invest-schedule-filter:hover {
  color: var(--sch-ink-soft);
}

.dsh-invest-schedule-filter[aria-pressed="true"] {
  border-bottom-color: var(--sch-ink);
  color: var(--sch-ink);
}

.dsh-invest-schedule-filter-count {
  color: var(--sch-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-schedule-search {
  flex: 1 1 160px;
  min-width: 120px;
  padding: 5px 0;
  border: 0;
  border-bottom: 1px solid var(--sch-line);
  border-radius: 0;
  background: transparent;
  color: var(--sch-ink);
  font: inherit;
  font-size: 12.5px;
}

.dsh-invest-schedule-search::placeholder {
  color: var(--sch-muted);
}

.dsh-invest-schedule-search:focus-visible {
  outline: none;
  border-bottom-color: var(--sch-accent);
}

.dsh-invest-schedule-header-action {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 11px 5px 9px;
  border: 1px solid var(--sch-line-strong);
  border-radius: 7px;
  background: transparent;
  color: var(--sch-ink);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.dsh-invest-schedule-header-action:hover {
  background: var(--sch-hover);
}

/* 单列发车板:全屏时也不铺满,行宽保持可扫。 */
.dsh-invest-schedule-board {
  min-width: 0;
  max-width: 900px;
}

/* ── 分组与行 ───────────────────────────────────────────── */

.dsh-invest-schedule-group + .dsh-invest-schedule-group {
  margin-top: 22px;
}

.dsh-invest-schedule-declared {
  margin-top: 26px;
  padding-top: 14px;
  border-top: 1px solid var(--sch-line);
}

.dsh-invest-schedule-group-title {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0;
  padding: 0 10px 2px;
  color: var(--sch-muted);
  font-size: 11.5px;
  font-weight: 500;
  letter-spacing: 0.01em;
}

.dsh-invest-schedule-group-count {
  font-size: 11px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-schedule-rows {
  display: flex;
  flex-direction: column;
  overflow: clip;
}

.dsh-invest-schedule-sr-only {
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

.dsh-invest-schedule-row {
  position: relative;
  display: grid;
  grid-template-columns: 50px 9px minmax(0, 1fr) auto;
  column-gap: 12px;
  align-items: start;
  padding: 11px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-schedule-row + .dsh-invest-schedule-row {
  box-shadow: 0 -1px 0 var(--sch-line);
}

.dsh-invest-schedule-row:hover {
  background: var(--sch-hover);
}

.dsh-invest-schedule-row[aria-current="true"] {
  background: var(--sch-surface-2);
}

.dsh-invest-schedule-row:focus-visible {
  outline: 2px solid var(--sch-accent);
  outline-offset: -2px;
}

.dsh-invest-schedule-rail {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-schedule-clock {
  color: var(--sch-ink);
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.02em;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-schedule-day {
  max-width: 100%;
  overflow: hidden;
  color: var(--sch-muted);
  font-size: 10.5px;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-schedule-mark {
  position: relative;
  align-self: stretch;
  width: 9px;
  min-height: 18px;
}

.dsh-invest-schedule-mark::before {
  content: "";
  position: absolute;
  left: 4px;
  top: 8px;
  bottom: -20px;
  width: 1px;
  background: var(--sch-line);
}

.dsh-invest-schedule-mark::after {
  content: "";
  position: absolute;
  left: 0;
  top: 5px;
  width: 9px;
  height: 9px;
  box-sizing: border-box;
  border: 1.5px solid var(--sch-line-strong);
  border-radius: 50%;
  background: var(--sch-bg);
}

.dsh-invest-schedule-row[data-state="active"] .dsh-invest-schedule-mark::after {
  border-color: transparent;
  background: var(--sch-ink-soft);
}

.dsh-invest-schedule-row[data-state="next"] .dsh-invest-schedule-mark::after {
  border: 2px solid var(--sch-accent);
  background: var(--sch-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--sch-accent) 18%, transparent);
}

.dsh-invest-schedule-row[data-state="next"] .dsh-invest-schedule-clock {
  color: var(--sch-accent);
}

.dsh-invest-schedule-row[data-state="retrying"] .dsh-invest-schedule-mark::after {
  border-color: var(--sch-warn);
  background: var(--sch-warn);
}

.dsh-invest-schedule-row[data-state="paused"] .dsh-invest-schedule-mark::after {
  border-color: var(--sch-warn);
  background: var(--sch-bg);
}

.dsh-invest-schedule-row[data-state="ended"] .dsh-invest-schedule-mark::after,
.dsh-invest-schedule-row[data-state="disabled"] .dsh-invest-schedule-mark::after {
  border-color: var(--sch-muted);
  background: var(--sch-bg);
  opacity: 0.6;
}

.dsh-invest-schedule-row[data-state="error"] .dsh-invest-schedule-mark::after {
  border-color: var(--sch-danger);
  background: var(--sch-danger);
}

.dsh-invest-schedule-row-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-schedule-row-title {
  overflow: hidden;
  color: var(--sch-ink);
  font-size: 14px;
  font-weight: 500;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-schedule-row-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 10px;
  min-width: 0;
  color: var(--sch-muted);
  font-size: 11.5px;
  line-height: 1.4;
}

.dsh-invest-schedule-row-query {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-schedule-row-tail {
  display: grid;
  justify-items: end;
  gap: 3px;
  min-width: 0;
}

/*
 * 价格预警行只有「主列 + 尾列」两段（没有 schedule 的钟点/状态点轨道）；
 * 复用 row 的边框/悬停，只把轨道换成两列，避免标题被挤进 50px。
 */
.dsh-invest-schedule-price-row {
  grid-template-columns: minmax(0, 1fr) auto;
}

.dsh-invest-schedule-price-row .dsh-invest-schedule-row-title {
  display: flex;
  align-items: center;
  gap: 6px;
}

.dsh-invest-schedule-price-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-schedule-price-when {
  color: var(--sch-ink);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
  white-space: nowrap;
}


.dsh-invest-schedule-row-last {
  overflow: hidden;
  max-width: 15em;
  color: var(--sch-muted);
  font-size: 11px;
  line-height: 1.4;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-schedule-row-last[data-tone="bad"],
.dsh-invest-schedule-run[data-ok="false"] .dsh-invest-schedule-run-result {
  color: var(--sch-danger);
}

.dsh-invest-schedule-note {
  color: var(--sch-muted);
}

.dsh-invest-schedule-note[data-tone="warn"] {
  color: var(--sch-warn);
}

.dsh-invest-schedule-note[data-tone="bad"] {
  color: var(--sch-danger);
}

/* ── 徽章 / 标签 ────────────────────────────────────────── */

.dsh-invest-schedule-badge {
  align-self: center;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--sch-surface-2);
  color: var(--sch-muted);
  font-size: 10.5px;
  line-height: 1.6;
  white-space: nowrap;
}

.dsh-invest-schedule-badge[data-tone="ok"] {
  background: color-mix(in srgb, var(--sch-ok) 14%, transparent);
  color: var(--sch-ok);
}

.dsh-invest-schedule-badge[data-tone="warn"] {
  background: color-mix(in srgb, var(--sch-warn) 14%, transparent);
  color: var(--sch-warn);
}

.dsh-invest-schedule-badge[data-tone="bad"] {
  background: color-mix(in srgb, var(--sch-danger) 14%, transparent);
  color: var(--sch-danger);
}

.dsh-invest-schedule-tag {
  padding: 0 6px;
  border: 1px solid var(--sch-line);
  border-radius: 999px;
  color: var(--sch-warn);
  font-size: 10px;
  line-height: 1.6;
}

/* ── 空态与推荐 ─────────────────────────────────────────── */

.dsh-invest-schedule-empty {
  padding: 6px 0 0;
}

.dsh-invest-schedule-empty-title {
  margin: 0;
  padding: 0 10px;
  font-size: 15px;
  font-weight: 600;
}

.dsh-invest-schedule-empty-body {
  margin: 2px 0 0;
  padding: 0 10px;
  color: var(--sch-muted);
  font-size: 12.5px;
}

.dsh-invest-schedule-recs {
  margin-top: 14px;
}

.dsh-invest-schedule-rec {
  display: grid;
  grid-template-columns: 50px 9px minmax(0, 1fr) auto;
  column-gap: 12px;
  align-items: center;
  padding: 11px 10px;
  border-top: 1px solid var(--sch-line);
}

.dsh-invest-schedule-rec:last-child {
  border-bottom: 1px solid var(--sch-line);
}

.dsh-invest-schedule-rec .dsh-invest-schedule-mark::before {
  display: none;
}

.dsh-invest-schedule-rec .dsh-invest-schedule-mark::after {
  border-color: var(--sch-muted);
}

.dsh-invest-schedule-rec .dsh-invest-schedule-clock {
  font-size: 13px;
}

.dsh-invest-schedule-rec-main {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-schedule-rec-title {
  font-size: 13.5px;
  font-weight: 500;
}

.dsh-invest-schedule-rec-desc {
  color: var(--sch-muted);
  font-size: 11.5px;
  line-height: 1.4;
}

.dsh-invest-schedule-muted {
  margin: 8px 0;
  padding: 0 10px;
  color: var(--sch-muted);
  font-size: 12.5px;
}

/* ── 检查器 ─────────────────────────────────────────────── */

/* ── 任务详情页 / 编辑页 ─────────────────────────────────── */

.dsh-invest-schedule-task .dsh-invest-schedule-body,
.dsh-invest-schedule-editor .dsh-invest-schedule-body {
  padding: 20px 24px 40px;
}

/* 全屏时内容居中,不贴着左边缘留一大片空白。 */
.dsh-invest-schedule-task .dsh-invest-schedule-detail,
.dsh-invest-schedule-editor .dsh-invest-schedule-form {
  margin-left: auto;
  margin-right: auto;
  width: 100%;
}

.dsh-invest-schedule-detail {
  display: flex;
  flex-direction: column;
  min-width: 0;
  max-width: 780px;
}

.dsh-invest-schedule-hero {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--sch-line);
}

.dsh-invest-schedule-hero-main {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.dsh-invest-schedule-hero-label {
  color: var(--sch-muted);
  font-size: 11.5px;
}

.dsh-invest-schedule-hero-clock {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  margin: 0;
}

.dsh-invest-schedule-hero-time {
  color: var(--sch-ink);
  font-size: 42px;
  font-weight: 600;
  letter-spacing: -0.04em;
  line-height: 1.05;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-schedule-hero-day {
  color: var(--sch-ink-soft);
  font-size: 13px;
}

.dsh-invest-schedule-hero-off {
  color: var(--sch-muted);
  font-size: 20px;
}

.dsh-invest-schedule-countdown {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 2px 0 0;
}

.dsh-invest-schedule-countdown-label {
  color: var(--sch-muted);
  font-size: 11.5px;
}

.dsh-invest-schedule-countdown-time {
  color: var(--sch-ink);
  font-size: 15px;
  font-weight: 500;
  letter-spacing: 0.01em;
  font-variant-numeric: tabular-nums;
}

/* 最后一小时把倒计时提到强调色;到点换成警戒色。 */
.dsh-invest-schedule-countdown[data-soon="true"] .dsh-invest-schedule-countdown-time {
  color: var(--sch-accent);
}

.dsh-invest-schedule-countdown[data-due="true"] .dsh-invest-schedule-countdown-time {
  color: var(--sch-warn);
}

.dsh-invest-schedule-alert {
  margin: 14px 0 0;
  padding: 6px 0 6px 10px;
  border-left: 2px solid var(--sch-warn);
  color: var(--sch-warn);
  font-size: 12px;
}

.dsh-invest-schedule-alert[data-tone="bad"] {
  border-left-color: var(--sch-danger);
  color: var(--sch-danger);
}

.dsh-invest-schedule-actions-end {
  margin-left: auto;
}

.dsh-invest-schedule-section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 12px;
}

.dsh-invest-schedule-section-meta {
  color: var(--sch-muted);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-schedule-history {
  margin-top: 26px;
}

/* 执行历史的状态带:一根一次,成功的绿、失败的紅;最多铺 24 根。 */
.dsh-invest-schedule-strip {
  display: flex;
  align-items: flex-end;
  gap: 3px;
  height: 22px;
  margin: 10px 0 6px;
}

.dsh-invest-schedule-tick {
  flex: 0 0 auto;
  width: 8px;
  height: 100%;
  border-radius: 2px;
  background: color-mix(in srgb, var(--sch-ok) 55%, transparent);
}

.dsh-invest-schedule-tick[data-ok="false"] {
  background: var(--sch-danger);
}

.dsh-invest-schedule-facts {
  margin-top: 26px;
}

.dsh-invest-schedule-children {
  margin-top: 26px;
}

.dsh-invest-schedule-task .dsh-invest-schedule-muted,
.dsh-invest-schedule-editor .dsh-invest-schedule-muted {
  padding: 0;
}

.dsh-invest-schedule-rule {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: 12px 0 0;
  padding: 7px 10px;
  border-radius: 6px;
  background: var(--sch-surface);
  color: var(--sch-ink-soft);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.dsh-invest-schedule-rule code {
  font: inherit;
  color: var(--sch-ink);
}

.dsh-invest-schedule-rule span {
  color: var(--sch-muted);
}

.dsh-invest-schedule-rule[data-readable="true"] {
  color: var(--sch-ink-soft);
  font-family: inherit;
  font-size: 12.5px;
}

.dsh-invest-schedule-fields {
  display: grid;
  gap: 7px;
  margin-top: 16px;
}

.dsh-invest-schedule-field {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  gap: 8px;
  align-items: baseline;
  font-size: 12.5px;
}

.dsh-invest-schedule-field-label {
  color: var(--sch-muted);
  font-size: 11.5px;
}

.dsh-invest-schedule-field-value {
  min-width: 0;
  color: var(--sch-ink-soft);
  overflow-wrap: anywhere;
}

.dsh-invest-schedule-field-value[data-mono="true"] {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
}

.dsh-invest-schedule-owner {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 8px 0 0;
  color: var(--sch-muted);
  font-size: 11.5px;
}

.dsh-invest-schedule-owner span {
  font-size: 11px;
}

.dsh-invest-schedule-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  margin-top: 18px;
}

.dsh-invest-schedule-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 30px;
  padding: 0 12px;
  border: 1px solid var(--sch-line-strong);
  border-radius: 7px;
  background: transparent;
  color: var(--sch-ink-soft);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-schedule-button:hover {
  background: var(--sch-hover);
  color: var(--sch-ink);
}

.dsh-invest-schedule-button[data-variant="primary"] {
  border-color: var(--sch-primary-fill);
  background: var(--sch-primary-fill);
  color: var(--sch-on-primary);
}

.dsh-invest-schedule-button[data-variant="primary"]:hover {
  border-color: var(--sch-primary-hover);
  background: var(--sch-primary-hover);
  color: var(--sch-on-primary);
}

.dsh-invest-schedule-button[data-variant="danger"] {
  border-color: color-mix(in srgb, var(--sch-danger) 45%, transparent);
  color: var(--sch-danger);
}

.dsh-invest-schedule-button[data-variant="danger"]:hover {
  background: color-mix(in srgb, var(--sch-danger) 12%, transparent);
  color: var(--sch-danger);
}

.dsh-invest-schedule-button:disabled {
  opacity: 0.5;
  cursor: default;
}

.dsh-invest-schedule-button:focus-visible,
.dsh-invest-schedule-header-action:focus-visible,
.dsh-invest-schedule-filter:focus-visible,
.dsh-invest-schedule-chip:focus-visible,
.dsh-invest-schedule-link:focus-visible,
.dsh-invest-schedule-subject-add:focus-visible,
.dsh-invest-schedule-input:focus-visible,
.dsh-invest-schedule-textarea:focus-visible {
  outline: 2px solid var(--sch-accent);
  outline-offset: 1px;
}

.dsh-invest-schedule-link {
  margin-left: 6px;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--sch-accent);
  font: inherit;
  font-size: inherit;
  cursor: pointer;
}

.dsh-invest-schedule-link:hover {
  text-decoration: underline;
}

/* ── 运行记录 ───────────────────────────────────────────── */

.dsh-invest-schedule-section-title {
  margin: 22px 0 6px;
  color: var(--sch-muted);
  font-size: 11.5px;
  font-weight: 500;
}

.dsh-invest-schedule-run-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-schedule-run {
  display: grid;
  grid-template-columns: 7px minmax(0, 1fr) auto auto auto;
  align-items: center;
  gap: 8px;
  padding: 7px 0;
  border-top: 1px solid var(--sch-line);
  font-size: 11.5px;
}

.dsh-invest-schedule-run:first-child {
  border-top: 0;
}

.dsh-invest-schedule-run-mark {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--sch-ok);
}

.dsh-invest-schedule-run[data-ok="false"] .dsh-invest-schedule-run-mark {
  background: var(--sch-danger);
}

.dsh-invest-schedule-run-when {
  color: var(--sch-ink-soft);
  font-variant-numeric: tabular-nums;
}

.dsh-invest-schedule-run-trigger {
  color: var(--sch-muted);
}

.dsh-invest-schedule-run-duration {
  color: var(--sch-muted);
  font-variant-numeric: tabular-nums;
}

.dsh-invest-schedule-run-result {
  color: var(--sch-muted);
}

.dsh-invest-schedule-run-error {
  grid-column: 2 / -1;
  color: var(--sch-danger);
  overflow-wrap: anywhere;
}

/* ── 内置任务子项 ───────────────────────────────────────── */

.dsh-invest-schedule-child-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-schedule-child {
  display: grid;
  grid-template-columns: 7px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 9px 0;
  border-top: 1px solid var(--sch-line);
}

.dsh-invest-schedule-child:first-child {
  border-top: 0;
}

/* 有执行会话的子项整行可点:内层按钮撑满整行,边框与间距仍由 li 管。 */
.dsh-invest-schedule-child[data-clickable="true"] {
  padding: 0;
}

.dsh-invest-schedule-child-hit {
  display: grid;
  grid-template-columns: 7px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-schedule-child-hit:hover {
  background: var(--sch-hover);
}

.dsh-invest-schedule-child-hit:focus-visible {
  outline: 2px solid var(--sch-accent);
  outline-offset: -2px;
}

.dsh-invest-schedule-child-mark {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--sch-muted);
}

.dsh-invest-schedule-child-mark[data-tone="ok"] {
  background: var(--sch-ok);
}

.dsh-invest-schedule-child-mark[data-tone="warn"] {
  background: var(--sch-warn);
}

.dsh-invest-schedule-child-mark[data-tone="bad"] {
  background: var(--sch-danger);
}

.dsh-invest-schedule-child-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.dsh-invest-schedule-child-title {
  overflow: hidden;
  color: var(--sch-ink-soft);
  font-size: 12.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-schedule-child-meta {
  overflow: hidden;
  color: var(--sch-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-schedule-child-when {
  color: var(--sch-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* ── 表单 ───────────────────────────────────────────────── */

.dsh-invest-schedule-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: 12px;
  max-width: 760px;
}

/*
 * 宽屏两栏；需要整行的字段（文本域、chip 组、标的列表、动作行）跨两栏。
 * 窄容器（侧栏 / 手机）退回单列。:has 只用来选「这一行里有没有那种控件」。
 */
.dsh-invest-schedule-form > .dsh-invest-schedule-form-row:has(textarea),
.dsh-invest-schedule-form > .dsh-invest-schedule-form-row:has(.dsh-invest-schedule-chips),
.dsh-invest-schedule-form > .dsh-invest-schedule-form-row:has(.dsh-invest-schedule-subjects),
.dsh-invest-schedule-form > .dsh-invest-schedule-targets,
.dsh-invest-schedule-form > .dsh-invest-schedule-form-section,
.dsh-invest-schedule-form > .dsh-invest-schedule-form-error,
.dsh-invest-schedule-form > .dsh-invest-schedule-actions {
  grid-column: 1 / -1;
}

@container dsh-invest (max-width: 640px) {
  .dsh-invest-schedule-form {
    grid-template-columns: minmax(0, 1fr);
    max-width: 100%;
  }
}


.dsh-invest-schedule-form-row {
  display: grid;
  gap: 5px;
  min-width: 0;
}

.dsh-invest-schedule-form-label-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.dsh-invest-schedule-form-label {
  color: var(--sch-muted);
  font-size: 11.5px;
}

.dsh-invest-schedule-input,
.dsh-invest-schedule-textarea {
  width: 100%;
  box-sizing: border-box;
  min-height: 32px;
  padding: 5px 10px;
  border: 1px solid var(--sch-line);
  border-radius: 7px;
  background: transparent;
  color: var(--sch-ink);
  font: inherit;
  font-size: 12.5px;
}

.dsh-invest-schedule-input:disabled {
  color: var(--sch-muted);
  cursor: default;
}

.dsh-invest-schedule-mono,
.dsh-invest-schedule-textarea {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
}

.dsh-invest-schedule-textarea {
  min-height: 82px;
  padding: 8px 10px;
  resize: vertical;
  line-height: 1.6;
}

.dsh-invest-schedule-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.dsh-invest-schedule-chip {
  min-height: 28px;
  padding: 0 10px;
  border: 1px solid var(--sch-line);
  border-radius: 6px;
  background: transparent;
  color: var(--sch-muted);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-schedule-chip:hover {
  color: var(--sch-ink);
  border-color: var(--sch-line-strong);
}

.dsh-invest-schedule-chip[aria-pressed="true"] {
  border-color: var(--sch-ink);
  background: var(--sch-surface-2);
  color: var(--sch-ink);
}

.dsh-invest-schedule-targets {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-schedule-targets-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.dsh-invest-schedule-target-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.dsh-invest-schedule-target-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 3px 8px;
  border: 1px solid var(--sch-line);
  border-radius: 999px;
  background: var(--sch-surface-2);
  font-size: 12px;
}

.dsh-invest-schedule-target-chip[data-state="offline"],
.dsh-invest-schedule-target-chip[data-state="archived"] {
  border-style: dashed;
  color: var(--sch-muted);
}

.dsh-invest-schedule-target-title {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-schedule-target-id {
  color: var(--sch-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-schedule-target-tag {
  padding: 0 5px;
  border: 1px solid var(--sch-line);
  border-radius: 999px;
  color: var(--sch-muted);
  font-size: 10.5px;
}

.dsh-invest-schedule-target-tag[data-tone="warn"] {
  border-color: var(--sch-warn);
  color: var(--sch-warn);
}

.dsh-invest-schedule-target-remove {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--sch-muted);
  font: inherit;
  line-height: 1;
  cursor: pointer;
}

.dsh-invest-schedule-target-remove:hover {
  color: var(--sch-danger);
}

.dsh-invest-schedule-target-picker {
  display: flex;
  flex-direction: column;
  max-height: 220px;
  overflow: auto;
  border: 1px solid var(--sch-line);
  border-radius: 8px;
}

.dsh-invest-schedule-target-option {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  padding: 4px 10px;
  border: 0;
  border-bottom: 1px solid var(--sch-line);
  background: transparent;
  color: var(--sch-ink);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-schedule-target-option:last-child {
  border-bottom: 0;
}

.dsh-invest-schedule-target-option:hover {
  background: var(--sch-hover);
}

.dsh-invest-schedule-target-option[aria-pressed="true"] {
  background: var(--sch-surface-2);
}

.dsh-invest-schedule-target-option[data-state="offline"] .dsh-invest-schedule-target-title,
.dsh-invest-schedule-target-option[data-state="archived"] .dsh-invest-schedule-target-title {
  color: var(--sch-muted);
}

.dsh-invest-schedule-form-inline {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dsh-invest-schedule-form-inline > .dsh-invest-schedule-input {
  width: 96px;
  flex: none;
}

.dsh-invest-schedule-unit {
  color: var(--sch-muted);
  font-size: 11.5px;
}

.dsh-invest-schedule-form-error {
  margin: 0;
  color: var(--sch-danger);
  font-size: 12px;
}

.dsh-invest-schedule-editor-footer {
  flex: none;
  padding: 10px 24px 14px;
  border-top: 1px solid var(--sch-line);
  background: var(--sch-bg);
}

.dsh-invest-schedule-editor-footer-inner {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
}

.dsh-invest-schedule-editor-footer-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

/* ── 提示条 ─────────────────────────────────────────────── */

.dsh-invest-schedule-notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 0 0 14px;
  padding: 6px 0 6px 10px;
  border-left: 2px solid var(--sch-ok);
  color: var(--sch-ink-soft);
  font-size: 12px;
}

.dsh-invest-schedule-notice[data-tone="bad"] {
  border-left-color: var(--sch-danger);
  color: var(--sch-danger);
}

@container (max-width: 540px) {
  .dsh-invest-schedule-body {
    padding: 12px 14px 24px;
  }

  .dsh-invest-schedule-toolbar {
    gap: 8px 12px;
  }

  .dsh-invest-schedule-filters {
    gap: 14px;
  }

  .dsh-invest-schedule-row,
  .dsh-invest-schedule-rec {
    grid-template-columns: 44px 9px minmax(0, 1fr);
    row-gap: 4px;
  }

  .dsh-invest-schedule-rail {
    grid-row: 1 / span 2;
  }

  .dsh-invest-schedule-mark {
    grid-row: 1 / span 2;
  }

  .dsh-invest-schedule-row-main,
  .dsh-invest-schedule-rec-main {
    grid-column: 3;
  }

  .dsh-invest-schedule-row-tail {
    grid-column: 3;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-start;
    gap: 4px 8px;
  }

  .dsh-invest-schedule-row-last {
    max-width: none;
    text-align: left;
    white-space: normal;
  }

  .dsh-invest-schedule-rec .dsh-invest-schedule-button {
    grid-column: 3;
    justify-self: start;
  }

  .dsh-invest-schedule-clock {
    font-size: 15px;
  }

  .dsh-invest-schedule-hero-time {
    font-size: 34px;
  }

  .dsh-invest-schedule-task .dsh-invest-schedule-body,
  .dsh-invest-schedule-editor .dsh-invest-schedule-body {
    padding: 14px 14px 28px;
  }

  .dsh-invest-schedule-editor-footer {
    padding: 10px 14px 12px;
  }

  .dsh-invest-schedule-field {
    grid-template-columns: 68px minmax(0, 1fr);
  }
}


/* ── 事件提醒：表单与命中 ───────────────────────────────── */
.dsh-invest-schedule-form-section {
  margin: 10px 0 0;
  padding-top: 14px;
  border-top: 1px solid var(--dsw-alias-border-l1);
}

.dsh-invest-schedule-form-section-title {
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.02em;
}

.dsh-invest-schedule-chip[data-missing="true"] {
  border-style: dashed;
  color: var(--dsw-alias-state-warn-primary, #d99a2b);
}

.dsh-invest-schedule-select {
  min-height: 30px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
}

.dsh-invest-schedule-subjects {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-schedule-subjects-empty {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border: 1px dashed var(--sch-line);
  border-radius: 8px;
}

.dsh-invest-schedule-subjects-hint {
  color: var(--sch-muted);
  font-size: 12px;
  line-height: 1.4;
}

.dsh-invest-schedule-subject-add {
  width: 100%;
  min-height: 32px;
  padding: 0 10px;
  border: 1px dashed var(--sch-line-strong);
  border-radius: 8px;
  background: transparent;
  color: var(--sch-ink-soft);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-schedule-subject-add:hover {
  background: var(--sch-hover);
  color: var(--sch-ink);
}

.dsh-invest-schedule-subject {
  display: grid;
  grid-template-columns: minmax(84px, 0.7fr) minmax(0, 1.2fr) minmax(0, 0.8fr) auto auto;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-schedule-subject .dsh-invest-schedule-input {
  min-width: 0;
}

.dsh-invest-schedule-subject .dsh-invest-schedule-select {
  min-height: 32px;
}

.dsh-invest-schedule-hits {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
}

.dsh-invest-schedule-hit-list {
  display: flex;
  flex-direction: column;
  gap: 0;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-1);
}

.dsh-invest-schedule-hit {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
}

.dsh-invest-schedule-hit:last-child {
  border-bottom: 0;
}

.dsh-invest-schedule-hit-main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-schedule-hit-title {
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  font-weight: 550;
  text-overflow: ellipsis;
}

.dsh-invest-schedule-hit-title a {
  color: inherit;
  text-decoration: none;
}

.dsh-invest-schedule-hit-title a:hover {
  text-decoration: underline;
}

.dsh-invest-schedule-hit-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0 8px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 10px;
}

.dsh-invest-schedule-hit-reason {
  color: var(--dsw-alias-label-secondary);
  font-size: 10.5px;
}

.dsh-invest-schedule-hit-tail {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}

.dsh-invest-schedule-hit-ref {
  color: var(--dsw-alias-label-tertiary);
  font-family: var(--dsh-invest-mono, ui-monospace, monospace);
  font-size: 9px;
}

@container dsh-invest (max-width: 560px) {
  .dsh-invest-schedule-subject {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .dsh-invest-schedule-subject .dsh-invest-schedule-select,
  .dsh-invest-schedule-subject .dsh-invest-schedule-input {
    grid-column: 1 / -1;
  }

  .dsh-invest-schedule-editor-footer-actions > .dsh-invest-schedule-button {
    flex: 1 1 0;
  }

  .dsh-invest-schedule-hit {
    flex-direction: column;
  }

  .dsh-invest-schedule-hit-tail {
    flex-direction: row;
    align-items: center;
  }
}

@media (pointer: coarse) {
  .dsh-invest-schedule-root {
    font-size: 15px;
  }

  .dsh-invest-schedule-row,
  .dsh-invest-schedule-rec {
    min-height: 52px;
  }

  .dsh-invest-schedule-row-title {
    font-size: 16px;
  }

  .dsh-invest-schedule-row-meta,
  .dsh-invest-schedule-row-last,
  .dsh-invest-schedule-day,
  .dsh-invest-schedule-field,
  .dsh-invest-schedule-field-label,
  .dsh-invest-schedule-input,
  .dsh-invest-schedule-textarea,
  .dsh-invest-schedule-search,
  .dsh-invest-schedule-button,
  .dsh-invest-schedule-chip,
  .dsh-invest-schedule-filter,
  .dsh-invest-schedule-link,
  .dsh-invest-schedule-rec-desc {
    font-size: 16px;
  }

  .dsh-invest-schedule-button,
  .dsh-invest-schedule-chip,
  .dsh-invest-schedule-filter,
  .dsh-invest-schedule-header-action {
    min-height: 40px;
  }

  .dsh-invest-schedule-input,
  .dsh-invest-schedule-search {
    min-height: 40px;
  }

  .dsh-invest-schedule-target-option {
    min-height: 40px;
  }

  .dsh-invest-schedule-target-remove {
    min-width: 28px;
    min-height: 28px;
  }
}
`;

/** 幂等注入样式表。 */
export function ensureScheduleStyles(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.getElementById(SCHEDULE_STYLE_ID) !== null) return false;
  const style = document.createElement('style');
  style.id = SCHEDULE_STYLE_ID;
  style.textContent = SCHEDULE_CSS;
  document.head.appendChild(style);
  return true;
}
