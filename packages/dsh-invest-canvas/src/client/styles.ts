// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 画布样式表(作用域化 + 容器查询)。
 *
 * 三条与本仓库一致的规矩:
 *  1. 每个顶层选择器都以 `.dsh-invest-canvas-*` 开头;
 *  2. 主题令牌只用宿主声明过的名字,并且都带 fallback;
 *  3. 响应式走容器查询(根节点是 `container-type: inline-size`),不用视口宽度。
 *
 * 视觉方向:**蓝图白板**。点阵网格 + 细线卡片 + 一支琥珀色的「当前」—— 选中、辅助线、
 * 连线箭头都用同一支颜色。卡片是纸,画布是桌面;没有渐变、没有大圆角、没有一排投影。
 *
 * @module dsh-invest-canvas/client/styles
 */

const STYLE_ID = 'dsh-invest-canvas-styles';

export const CANVAS_CSS = `
.dsh-invest-canvas-root,
.dsh-invest-canvas-dialog-layer,
.dsh-invest-canvas-readonly {
  --canvas-bg: var(--dsw-alias-bg-base, transparent);
  --canvas-paper: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.06));
  --canvas-paper-solid: var(--dsw-alias-bg-layer-1, #171a1f);
  --canvas-line: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --canvas-line-strong: var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.34));
  --canvas-text: var(--dsw-alias-label-primary, #e6e8eb);
  --canvas-muted: var(--dsw-alias-label-tertiary, #8a8f98);
  --canvas-soft: var(--dsw-alias-label-secondary, #a8adb5);
  --canvas-accent: var(--dsw-alias-state-warn-label, #b45309);
  --canvas-accent-fill: color-mix(in srgb, var(--canvas-accent) 18%, transparent);
  --canvas-up: var(--dsh-invest-up, var(--dsw-alias-state-error-primary, #f6465d));
  --canvas-down: var(--dsh-invest-down, var(--dsw-alias-state-success-primary, #0ecb81));
  --canvas-dot: color-mix(in srgb, var(--canvas-line) 72%, transparent);
  --canvas-edge: color-mix(in srgb, var(--canvas-soft) 62%, transparent);
  --canvas-mono: var(--dsw-alias-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  --canvas-shadow: 0 10px 28px rgba(0, 0, 0, 0.18);
}

.dsh-invest-canvas-root {
  /* 没有导航条时底部控制件回到原位；页面会按导航几何写这个值。 */
  --dsh-invest-canvas-nav-bottom: 0px;
  position: relative;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  color: var(--canvas-text);
  background: var(--canvas-bg);
  container-type: inline-size;
  font-size: 13px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
}

/* ── 工具栏 ─────────────────────────────────────────────── */

.dsh-invest-canvas-toolbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 42px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--canvas-line);
  background: var(--canvas-bg);
}

.dsh-invest-canvas-switcher {
  display: flex;
  align-items: stretch;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.dsh-invest-canvas-switcher::-webkit-scrollbar {
  display: none;
}

.dsh-invest-canvas-tab {
  flex: none;
  max-width: 168px;
  padding: 5px 9px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--canvas-muted);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

.dsh-invest-canvas-tab:hover {
  color: var(--canvas-text);
  background: var(--canvas-paper);
}

.dsh-invest-canvas-tab[data-active="true"] {
  color: var(--canvas-text);
  border-bottom-color: var(--canvas-accent);
  font-weight: 600;
}

.dsh-invest-canvas-tab-new {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  padding: 0;
  border: 1px dashed var(--canvas-line-strong);
  border-radius: 5px;
  color: var(--canvas-muted);
}

.dsh-invest-canvas-spacer {
  flex: 1 1 auto;
  min-width: 0;
}

.dsh-invest-canvas-save {
  flex: none;
  font-family: var(--canvas-mono);
  font-size: 10.5px;
  letter-spacing: 0.02em;
  color: var(--canvas-muted);
  padding: 2px 6px;
  border-radius: 4px;
}

.dsh-invest-canvas-save[data-state="saving"] { color: var(--canvas-accent); }
.dsh-invest-canvas-save[data-state="dirty"] { color: var(--canvas-soft); }
.dsh-invest-canvas-save[data-state="failed"] {
  color: var(--canvas-up);
  background: color-mix(in srgb, var(--canvas-up) 12%, transparent);
}

.dsh-invest-canvas-snap {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--canvas-muted);
  cursor: pointer;
  user-select: none;
}

.dsh-invest-canvas-snap input {
  width: 13px;
  height: 13px;
  accent-color: var(--canvas-accent);
  margin: 0;
}

.dsh-invest-canvas-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border: 1px solid var(--canvas-line-strong);
  border-radius: 6px;
  background: var(--canvas-paper);
  color: var(--canvas-text);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-canvas-btn:hover {
  border-color: var(--canvas-soft);
  background: color-mix(in srgb, var(--canvas-paper) 60%, var(--canvas-bg));
}

.dsh-invest-canvas-btn-primary {
  border-color: transparent;
  background: var(--canvas-accent);
  color: #fff;
  font-weight: 600;
}

.dsh-invest-canvas-btn-primary:hover {
  background: color-mix(in srgb, var(--canvas-accent) 86%, #000);
}

.dsh-invest-canvas-btn-danger {
  border-color: color-mix(in srgb, var(--canvas-up) 55%, transparent);
  color: var(--canvas-up);
  background: color-mix(in srgb, var(--canvas-up) 10%, transparent);
}

.dsh-invest-canvas-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--canvas-muted);
  cursor: pointer;
}

.dsh-invest-canvas-icon:hover {
  color: var(--canvas-text);
  border-color: var(--canvas-line);
  background: var(--canvas-paper);
}

/* ── 舞台与表面 ─────────────────────────────────────────── */

.dsh-invest-canvas-stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.dsh-invest-canvas-board {
  position: absolute;
  inset: 0;
  overflow: hidden;
  touch-action: none;
  cursor: default;
  outline: none;
}

.dsh-invest-canvas-board[data-space="true"] {
  cursor: grab;
}

.dsh-invest-canvas-board:focus-visible {
  box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--canvas-accent) 45%, transparent);
}

.dsh-invest-canvas-world {
  position: absolute;
  left: 0;
  top: 0;
  width: 0;
  height: 0;
  will-change: transform;
}

/* ── 卡片 ───────────────────────────────────────────────── */

.dsh-invest-canvas-card {
  position: absolute;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--canvas-line-strong);
  border-radius: 8px;
  background: var(--canvas-paper-solid);
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.03), 0 6px 18px rgba(0, 0, 0, 0.12);
  overflow: visible;
  cursor: grab;
  user-select: none;
}

.dsh-invest-canvas-card[data-selected="true"] {
  border-color: var(--canvas-accent);
  box-shadow: 0 0 0 1px var(--canvas-accent), 0 10px 26px rgba(0, 0, 0, 0.2);
}

.dsh-invest-canvas-card[data-target="true"] {
  border-color: var(--canvas-accent);
  box-shadow: 0 0 0 3px var(--canvas-accent-fill);
}

.dsh-invest-canvas-card[data-disabled="true"] {
  opacity: 0.55;
}

.dsh-invest-canvas-card-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 7px;
  border-bottom: 1px solid var(--canvas-line);
  cursor: grab;
}

.dsh-invest-canvas-card-type {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 4px;
  background: var(--canvas-paper);
  color: var(--canvas-muted);
  font-family: var(--canvas-mono);
  font-size: 8.5px;
  letter-spacing: 0.02em;
}

.dsh-invest-canvas-card-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
  color: var(--canvas-text);
}

.dsh-invest-canvas-card-title-input {
  min-width: 0;
  flex: 1 1 auto;
  height: 20px;
  padding: 0 4px;
  border: 1px solid var(--canvas-accent);
  border-radius: 4px;
  background: var(--canvas-bg);
  color: var(--canvas-text);
  font: inherit;
  font-size: 12px;
}

.dsh-invest-canvas-card-spacer {
  flex: 1 1 auto;
  min-width: 0;
}

.dsh-invest-canvas-card-off {
  flex: none;
  font-size: 9.5px;
  color: var(--canvas-muted);
  border: 1px solid var(--canvas-line);
  border-radius: 999px;
  padding: 0 5px;
}

.dsh-invest-canvas-card-actions {
  flex: none;
  display: inline-flex;
  gap: 1px;
  opacity: 0;
  transition: opacity 120ms ease;
}

.dsh-invest-canvas-card-head:hover .dsh-invest-canvas-card-actions,
.dsh-invest-canvas-card[data-selected="true"] .dsh-invest-canvas-card-actions,
.dsh-invest-canvas-card-head:focus-within .dsh-invest-canvas-card-actions {
  opacity: 1;
}

.dsh-invest-canvas-card-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 7px 8px;
  font-size: 12px;
}

.dsh-invest-canvas-card[data-selected="true"] .dsh-invest-canvas-card-actions {
  opacity: 1;
}

.dsh-invest-canvas-ports {
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0;
  transition: opacity 120ms ease;
}

.dsh-invest-canvas-card:hover .dsh-invest-canvas-ports,
.dsh-invest-canvas-card[data-selected="true"] .dsh-invest-canvas-ports {
  opacity: 1;
}

.dsh-invest-canvas-port {
  position: absolute;
  width: 10px;
  height: 10px;
  padding: 0;
  border: 1.5px solid var(--canvas-accent);
  border-radius: 50%;
  background: var(--canvas-bg);
  pointer-events: auto;
  cursor: crosshair;
}

.dsh-invest-canvas-port:hover {
  background: var(--canvas-accent);
}

.dsh-invest-canvas-port[data-side="left"] { left: -6px; top: calc(50% - 5px); }
.dsh-invest-canvas-port[data-side="right"] { right: -6px; top: calc(50% - 5px); }
.dsh-invest-canvas-port[data-side="top"] { top: -6px; left: calc(50% - 5px); }
.dsh-invest-canvas-port[data-side="bottom"] { bottom: -6px; left: calc(50% - 5px); }

.dsh-invest-canvas-resize {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 14px;
  height: 14px;
  cursor: nwse-resize;
  opacity: 0;
}

.dsh-invest-canvas-resize::before {
  content: '';
  position: absolute;
  right: 3px;
  bottom: 3px;
  width: 7px;
  height: 7px;
  border-right: 1.5px solid var(--canvas-accent);
  border-bottom: 1.5px solid var(--canvas-accent);
}

.dsh-invest-canvas-card[data-selected="true"] .dsh-invest-canvas-resize {
  opacity: 1;
}

/* ── 边、辅助线、框选 ───────────────────────────────────── */

.dsh-invest-canvas-edge-layer {
  position: absolute;
  left: 0;
  top: 0;
  overflow: visible;
  pointer-events: none;
}

.dsh-invest-canvas-edge {
  color: var(--canvas-edge);
}

.dsh-invest-canvas-edge-hit {
  fill: none;
  stroke: transparent;
  stroke-width: 14;
  pointer-events: stroke;
  cursor: pointer;
}

.dsh-invest-canvas-edge-line {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  pointer-events: none;
}

.dsh-invest-canvas-edge[data-selected="true"] {
  color: var(--canvas-accent);
}

.dsh-invest-canvas-edge[data-selected="true"] .dsh-invest-canvas-edge-line {
  stroke-width: 2;
}

.dsh-invest-canvas-arrowhead {
  fill: currentColor;
}

.dsh-invest-canvas-edge-label {
  fill: var(--canvas-soft);
  font-family: var(--canvas-mono);
  font-size: 10px;
  paint-order: stroke;
  stroke: var(--canvas-paper-solid);
  stroke-width: 3;
  pointer-events: none;
}

.dsh-invest-canvas-edge-delete {
  pointer-events: all;
  cursor: pointer;
}

.dsh-invest-canvas-edge-delete circle {
  fill: var(--canvas-paper-solid);
  stroke: var(--canvas-line-strong);
}

.dsh-invest-canvas-edge-delete path {
  stroke: var(--canvas-soft);
  stroke-width: 1.4;
  fill: none;
}

.dsh-invest-canvas-connect-ghost {
  position: absolute;
  left: 0;
  top: 0;
  overflow: visible;
  pointer-events: none;
}

.dsh-invest-canvas-connect-ghost path {
  fill: none;
  stroke: var(--canvas-accent);
  stroke-width: 1.6;
  stroke-dasharray: 4 4;
}

.dsh-invest-canvas-guide {
  position: absolute;
  background: var(--canvas-accent);
  opacity: 0.75;
  pointer-events: none;
}

.dsh-invest-canvas-guide[data-axis="x"] { width: 1px; }
.dsh-invest-canvas-guide[data-axis="y"] { height: 1px; }

.dsh-invest-canvas-marquee {
  position: absolute;
  border: 1px solid var(--canvas-accent);
  background: var(--canvas-accent-fill);
  pointer-events: none;
}

/* ── 卡片正文的通用排版 ─────────────────────────────────── */

.dsh-invest-canvas-rows {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.dsh-invest-canvas-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 2px 0;
  border-bottom: 1px solid transparent;
}

.dsh-invest-canvas-row-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--canvas-text);
}

.dsh-invest-canvas-row-value {
  flex: none;
  font-family: var(--canvas-mono);
  font-size: 11.5px;
  color: var(--canvas-soft);
  font-variant-numeric: tabular-nums;
}

.dsh-invest-canvas-row-pct {
  flex: none;
  min-width: 52px;
  text-align: right;
  font-family: var(--canvas-mono);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  color: var(--canvas-muted);
}

.dsh-invest-canvas-row-pct[data-trend="up"] { color: var(--canvas-up); }
.dsh-invest-canvas-row-pct[data-trend="down"] { color: var(--canvas-down); }

.dsh-invest-canvas-empty {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 0;
  color: var(--canvas-muted);
  font-size: 11.5px;
}

.dsh-invest-canvas-empty-hint {
  color: var(--canvas-muted);
  opacity: 0.8;
  font-size: 10.5px;
}

.dsh-invest-canvas-muted {
  color: var(--canvas-muted);
}

.dsh-invest-canvas-error {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  color: var(--canvas-up);
  font-size: 11.5px;
}

.dsh-invest-canvas-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--canvas-accent);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.dsh-invest-canvas-link:hover {
  color: color-mix(in srgb, var(--canvas-accent) 80%, var(--canvas-text));
}

.dsh-invest-canvas-stale {
  margin-top: 4px;
  font-size: 10px;
  color: var(--canvas-muted);
}

.dsh-invest-canvas-badge {
  display: inline-flex;
  align-items: center;
  height: 17px;
  padding: 0 5px;
  border: 1px solid var(--canvas-line);
  border-radius: 4px;
  font-family: var(--canvas-mono);
  font-size: 9.5px;
  color: var(--canvas-muted);
}

.dsh-invest-canvas-price {
  font-family: var(--canvas-mono);
  font-size: 17px;
  font-variant-numeric: tabular-nums;
  color: var(--canvas-text);
}

.dsh-invest-canvas-kline {
  display: flex;
  flex-direction: column;
  gap: 4px;
  height: 100%;
}

.dsh-invest-canvas-kline-head {
  display: flex;
  align-items: center;
  gap: 6px;
}

.dsh-invest-canvas-kline-symbol {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--canvas-mono);
  font-size: 10.5px;
  color: var(--canvas-soft);
}

.dsh-invest-canvas-kline-quote {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.dsh-invest-canvas-spark {
  flex: 1 1 auto;
  min-height: 28px;
  width: 100%;
}

.dsh-invest-canvas-spark polyline {
  fill: none;
  stroke: var(--canvas-muted);
  stroke-width: 1.2;
  vector-effect: non-scaling-stroke;
}

.dsh-invest-canvas-spark[data-trend="up"] polyline { stroke: var(--canvas-up); }
.dsh-invest-canvas-spark[data-trend="down"] polyline { stroke: var(--canvas-down); }

.dsh-invest-canvas-session {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.dsh-invest-canvas-session-head {
  display: flex;
  align-items: center;
  gap: 6px;
}

.dsh-invest-canvas-note {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 80px;
  resize: none;
  border: 0;
  background: transparent;
  color: var(--canvas-text);
  font: inherit;
  font-size: 12px;
  line-height: 1.55;
  outline: none;
  white-space: pre-wrap;
  word-break: break-word;
}

.dsh-invest-canvas-note::placeholder {
  color: var(--canvas-muted);
}

.dsh-invest-canvas-note-readonly {
  height: auto;
  overflow: auto;
}

.dsh-invest-canvas-form {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.dsh-invest-canvas-form-actions {
  display: flex;
  gap: 10px;
}

.dsh-invest-canvas-input,
.dsh-invest-canvas-code {
  width: 100%;
  box-sizing: border-box;
  padding: 5px 6px;
  border: 1px solid var(--canvas-line-strong);
  border-radius: 5px;
  background: var(--canvas-bg);
  color: var(--canvas-text);
  font: inherit;
  font-size: 12px;
}

.dsh-invest-canvas-input:focus,
.dsh-invest-canvas-code:focus {
  border-color: var(--canvas-accent);
  outline: none;
}

.dsh-invest-canvas-code {
  font-family: var(--canvas-mono);
  font-size: 11px;
  resize: vertical;
}

.dsh-invest-canvas-segmented {
  display: flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--canvas-line);
  border-radius: 6px;
  background: var(--canvas-paper);
}

.dsh-invest-canvas-segmented button {
  flex: 1 1 0;
  padding: 3px 6px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--canvas-muted);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-canvas-segmented button[data-active="true"] {
  background: var(--canvas-bg);
  color: var(--canvas-text);
}

.dsh-invest-canvas-missing {
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--canvas-muted);
  font-size: 11px;
}

.dsh-invest-canvas-missing-title {
  color: var(--canvas-text);
  font-weight: 600;
}

.dsh-invest-canvas-missing-hint {
  opacity: 0.85;
}

/* ── 缩放控件与状态 ─────────────────────────────────────── */

.dsh-invest-canvas-zoom {
  position: absolute;
  right: 12px;
  bottom: calc(12px + var(--dsh-invest-canvas-nav-bottom, 0px));
  display: flex;
  align-items: center;
  gap: 1px;
  padding: 2px;
  border: 1px solid var(--canvas-line);
  border-radius: 7px;
  background: var(--canvas-paper-solid);
  box-shadow: var(--canvas-shadow);
}

.dsh-invest-canvas-zoom-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--canvas-muted);
  cursor: pointer;
}

.dsh-invest-canvas-zoom-btn:hover {
  background: var(--canvas-paper);
  color: var(--canvas-text);
}

.dsh-invest-canvas-zoom-value {
  min-width: 42px;
  text-align: center;
  font-family: var(--canvas-mono);
  font-size: 10.5px;
  color: var(--canvas-soft);
}

.dsh-invest-canvas-readonly-chip {
  position: absolute;
  left: 12px;
  bottom: calc(12px + var(--dsh-invest-canvas-nav-bottom, 0px));
  padding: 3px 8px;
  border: 1px solid var(--canvas-line);
  border-radius: 999px;
  background: var(--canvas-paper-solid);
  color: var(--canvas-muted);
  font-size: 10.5px;
}

.dsh-invest-canvas-notice {
  position: absolute;
  left: 50%;
  bottom: calc(18px + var(--dsh-invest-canvas-nav-bottom, 0px));
  transform: translateX(-50%);
  max-width: min(560px, calc(100% - 32px));
  padding: 6px 10px;
  border: 1px solid var(--canvas-line-strong);
  border-radius: 7px;
  background: var(--canvas-paper-solid);
  color: var(--canvas-text);
  font-size: 11.5px;
  box-shadow: var(--canvas-shadow);
}

.dsh-invest-canvas-state {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 24px;
  text-align: center;
  color: var(--canvas-muted);
}

.dsh-invest-canvas-state-title {
  color: var(--canvas-text);
  font-size: 13px;
  font-weight: 600;
}

.dsh-invest-canvas-state-hint {
  max-width: 46ch;
  font-size: 12px;
  line-height: 1.6;
}

/* ── 弹层 ───────────────────────────────────────────────── */

.dsh-invest-canvas-dialog-layer {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.dsh-invest-canvas-dialog-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.44);
}

.dsh-invest-canvas-dialog {
  position: relative;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: min(480px, 100%);
  max-height: calc(100% - 16px);
  border: 1px solid var(--canvas-line-strong);
  border-radius: 10px;
  background: var(--canvas-paper-solid);
  box-shadow: var(--canvas-shadow);
  overflow: hidden;
}

.dsh-invest-canvas-dialog-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--canvas-line);
}

.dsh-invest-canvas-dialog-title {
  flex: 1 1 auto;
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.dsh-invest-canvas-dialog-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dsh-invest-canvas-dialog-foot {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid var(--canvas-line);
}

.dsh-invest-canvas-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dsh-invest-canvas-field-label {
  font-size: 10.5px;
  color: var(--canvas-muted);
}

.dsh-invest-canvas-check {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--canvas-text);
  cursor: pointer;
  user-select: none;
}

.dsh-invest-canvas-check input {
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--canvas-accent);
}

.dsh-invest-canvas-confirm-body {
  margin: 0;
  color: var(--canvas-soft);
  font-size: 12px;
}

.dsh-invest-canvas-type-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dsh-invest-canvas-type-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--canvas-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-canvas-type-item:hover {
  border-color: var(--canvas-line);
  background: var(--canvas-paper);
}

.dsh-invest-canvas-type-name {
  flex: none;
  font-size: 12px;
  font-weight: 600;
}

.dsh-invest-canvas-type-desc {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--canvas-muted);
}

.dsh-invest-canvas-type-plus {
  flex: none;
  color: var(--canvas-muted);
}

/* ── 窄屏全屏只读卡 ─────────────────────────────────────── */

.dsh-invest-canvas-readonly {
  position: fixed;
  box-sizing: border-box;
  inset: 0;
  z-index: 1000;
  display: flex;
  flex-direction: column;
  background: var(--canvas-bg, #0b0d10);
  color: var(--canvas-text, #e6e8eb);
  padding: env(safe-area-inset-top, 0) env(safe-area-inset-right, 0) env(safe-area-inset-bottom, 0) env(safe-area-inset-left, 0);
}

.dsh-invest-canvas-readonly-head {
  flex: none;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--canvas-line, rgba(128, 128, 128, 0.22));
}

.dsh-invest-canvas-readonly-headtext {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dsh-invest-canvas-readonly-kicker {
  font-family: var(--canvas-mono, ui-monospace, monospace);
  font-size: 10px;
  color: var(--canvas-muted, #8a8f98);
}

.dsh-invest-canvas-readonly-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.dsh-invest-canvas-readonly-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 14px;
  font-size: 13px;
}

.dsh-invest-canvas-readonly-body .dsh-invest-canvas-row-label { font-size: 13px; }
.dsh-invest-canvas-readonly-body .dsh-invest-canvas-row-value { font-size: 13px; }
.dsh-invest-canvas-readonly-body .dsh-invest-canvas-row-pct { font-size: 12px; }

.dsh-invest-canvas-readonly-foot {
  flex: none;
  padding: 10px 14px 14px;
  color: var(--canvas-muted, #8a8f98);
  font-size: 11px;
  text-align: center;
}

/* ── 响应式:容器查询(不看视口) ───────────────────────── */

@container (max-width: 719px) {
  .dsh-invest-canvas-toolbar {
    gap: 4px;
    padding: 5px 8px;
  }

  .dsh-invest-canvas-tab {
    max-width: 120px;
  }
}

@container (max-width: 420px) {
  .dsh-invest-canvas-save {
    display: none;
  }

  .dsh-invest-canvas-tab {
    max-width: 92px;
  }
}

/* ── 触控:输入框 16px(避免 iOS 聚焦缩放),动作常显 ───────── */

@media (pointer: coarse) {
  .dsh-invest-canvas-root .dsh-invest-canvas-input,
  .dsh-invest-canvas-root .dsh-invest-canvas-code,
  .dsh-invest-canvas-dialog-layer .dsh-invest-canvas-input,
  .dsh-invest-canvas-dialog-layer .dsh-invest-canvas-code {
    font-size: 16px;
  }

  .dsh-invest-canvas-card-actions {
    opacity: 1;
  }

  .dsh-invest-canvas-ports {
    opacity: 1;
  }

  .dsh-invest-canvas-icon,
  .dsh-invest-canvas-zoom-btn {
    width: 32px;
    height: 32px;
  }
}

@media (hover: hover) {
  .dsh-invest-canvas-card:hover .dsh-invest-canvas-card-actions {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-canvas-card-actions,
  .dsh-invest-canvas-ports,
  .dsh-invest-canvas-resize {
    transition: none;
  }
}
`;

/** 注入一次;已有同样的 style 时返回 false。 */
export function ensureStyles(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.getElementById(STYLE_ID) !== null) return false;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CANVAS_CSS;
  document.head.appendChild(style);
  return true;
}
