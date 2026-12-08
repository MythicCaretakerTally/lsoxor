/**
 * 「交易动态 + 动作」的作用域样式。
 *
 * 全部顶层选择器以 `.dsh-invest-executor-context` 开头:插件与宿主共享同一个
 * document,裸选择器会污染整个 DSH。响应式一律用容器查询——右侧栏会折叠、会拖拽,
 * 视口宽度在拖拽过程中一动也不动。
 *
 * @module dsh-invest-executor-context/client/styles
 */

const STYLE_ID = 'dsh-invest-executor-context';

export const DYNAMICS_CSS = `
.dsh-invest-executor-context {
  --ctx-line: var(--dsw-alias-border-l2, #e3e8ef);
  --ctx-line-soft: color-mix(in srgb, var(--dsw-alias-border-l2, #e3e8ef) 55%, transparent);
  --ctx-bg: var(--dsw-alias-bg-layer-1, #ffffff);
  --ctx-bg-2: var(--dsw-alias-bg-layer-2, #f6f8fb);
  --ctx-text: var(--dsw-alias-label-primary, #101827);
  --ctx-muted: var(--dsw-alias-label-secondary, #5d6b7e);
  --ctx-dim: var(--dsw-alias-label-tertiary, #8794a6);
  --ctx-ok: var(--dsw-alias-state-success-primary, #079b62);
  --ctx-bad: var(--dsw-alias-state-error-primary, #d92d4a);
  /* 盈亏的涨跌色跟随宿主设置；ok/bad 仍是状态语义。 */
  --ctx-up: var(--dsh-invest-up, var(--dsw-alias-state-error-primary, #d92d4a));
  --ctx-down: var(--dsh-invest-down, var(--dsw-alias-state-success-primary, #079b62));
  --ctx-warn: var(--dsw-alias-state-warn-primary, #b7791f);
  --ctx-info: var(--dsw-alias-state-business-primary, #2f6fed);
  --ctx-seg-1: #5b8def;
  --ctx-seg-2: #1fa971;
  --ctx-seg-3: #e0a13c;
  --ctx-seg-4: #9a7cf0;
  --ctx-seg-5: #d95c7a;
  --ctx-seg-6: #3aa6b9;
  container-type: inline-size;
  container-name: dsh-invest-act-root;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px 18px;
  color: var(--ctx-text);
  font-size: 13px;
  line-height: 1.45;
  min-width: 0;
}
.dsh-invest-executor-context *,
.dsh-invest-executor-context *::before,
.dsh-invest-executor-context *::after { box-sizing: border-box; }

/* ── 状态条 ───────────────────────────────────────────────────────── */
.dsh-invest-executor-context-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px 16px;
  flex-wrap: wrap;
}
.dsh-invest-executor-context-headline {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dsh-invest-executor-context-live {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex: none;
  background: var(--ctx-dim);
}
.dsh-invest-executor-context-live[data-tone="ok"] {
  background: var(--ctx-ok);
  box-shadow: 0 0 0 0 color-mix(in srgb, var(--ctx-ok) 45%, transparent);
  animation: dsh-invest-executor-context-pulse 2.4s ease-out infinite;
}
.dsh-invest-executor-context-live[data-tone="warn"] { background: var(--ctx-warn); }
.dsh-invest-executor-context-live[data-tone="bad"] { background: var(--ctx-bad); }
.dsh-invest-executor-context-title {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
  letter-spacing: 0.01em;
  white-space: nowrap;
}
.dsh-invest-executor-context-status {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid var(--ctx-line);
  background: var(--ctx-bg-2);
  color: var(--ctx-muted);
  font-size: 11px;
  white-space: nowrap;
}
.dsh-invest-executor-context-status[data-tone="ok"] { color: var(--ctx-ok); border-color: color-mix(in srgb, var(--ctx-ok) 35%, var(--ctx-line)); }
.dsh-invest-executor-context-status[data-tone="warn"] { color: var(--ctx-warn); border-color: color-mix(in srgb, var(--ctx-warn) 35%, var(--ctx-line)); }
.dsh-invest-executor-context-status[data-tone="bad"] { color: var(--ctx-bad); border-color: color-mix(in srgb, var(--ctx-bad) 35%, var(--ctx-line)); }
.dsh-invest-executor-context-meta {
  display: flex;
  align-items: center;
  gap: 4px 10px;
  flex-wrap: wrap;
  color: var(--ctx-muted);
  font-size: 11px;
}
.dsh-invest-executor-context-meta-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.dsh-invest-executor-context-meta-item + .dsh-invest-executor-context-meta-item::before {
  content: "";
  width: 1px;
  height: 9px;
  background: var(--ctx-line);
  margin-right: 6px;
}
.dsh-invest-executor-context-meta-item[data-tone="warn"] { color: var(--ctx-warn); }
.dsh-invest-executor-context-meta-item[data-tone="bad"] { color: var(--ctx-bad); }
.dsh-invest-executor-context-executors {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.dsh-invest-executor-context-executor {
  width: 6px;
  height: 6px;
  border-radius: 2px;
  background: var(--ctx-ok);
}
.dsh-invest-executor-context-executor[data-health="degraded"] { background: var(--ctx-warn); }

/* ── KPI ──────────────────────────────────────────────────────────── */
.dsh-invest-executor-context-kpis {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.dsh-invest-executor-context-kpi {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 9px 11px;
  border: 1px solid var(--ctx-line);
  border-radius: 9px;
  background: var(--ctx-bg);
}
.dsh-invest-executor-context-kpi-label {
  color: var(--ctx-muted);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-invest-executor-context-kpi-value {
  font-size: 19px;
  font-weight: 650;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-invest-executor-context-kpi[data-tone="up"] .dsh-invest-executor-context-kpi-value { color: var(--ctx-up); }
.dsh-invest-executor-context-kpi[data-tone="down"] .dsh-invest-executor-context-kpi-value { color: var(--ctx-down); }
.dsh-invest-executor-context-kpi[data-tone="warn"] .dsh-invest-executor-context-kpi-value { color: var(--ctx-warn); }
.dsh-invest-executor-context-kpi-sub {
  color: var(--ctx-dim);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ── 主栅格 ───────────────────────────────────────────────────────── */
.dsh-invest-executor-context-embedded-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px 12px;
  padding: 2px 0 4px;
  color: var(--ctx-dim);
  font-size: 10.5px;
}
.dsh-invest-executor-context-embedded-status { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-executor-context-embedded-pending { white-space: nowrap; }
.dsh-invest-executor-context-embedded-pending b {
  color: var(--ctx-text);
  font-family: var(--act-mono, ui-monospace);
  font-size: 13px;
  font-weight: 500;
}
.dsh-invest-executor-context-grid {
  --ctx-grid-gap: 12px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-auto-rows: 8px;
  column-gap: var(--ctx-grid-gap);
  align-items: start;
}
.dsh-invest-executor-context-grid-item {
  min-width: 0;
  padding-bottom: var(--ctx-grid-gap);
  grid-column: span 1;
}
@container dsh-invest-act-root (min-width: 680px) {
  .dsh-invest-executor-context-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
.dsh-invest-executor-context-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  border: 1px solid var(--ctx-line);
  border-radius: 10px;
  background: var(--ctx-bg);
  overflow: hidden;
}
.dsh-invest-executor-context-card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--ctx-line-soft);
}
.dsh-invest-executor-context-card-title {
  font-size: 12px;
  font-weight: 650;
  white-space: nowrap;
}
.dsh-invest-executor-context-card-sub {
  margin-left: auto;
  color: var(--ctx-dim);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* ── 空态 ─────────────────────────────────────────────────────────── */
.dsh-invest-executor-context-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 26px 16px;
  text-align: center;
}
.dsh-invest-executor-context-empty[data-compact] { padding: 16px 12px; }
.dsh-invest-executor-context-empty-title { font-size: 12px; font-weight: 600; }
.dsh-invest-executor-context-empty-hint { color: var(--ctx-dim); font-size: 11px; }

/* ── 权益构成 ─────────────────────────────────────────────────────── */
.dsh-invest-executor-context-composition { padding: 10px 12px 12px; }
.dsh-invest-executor-context-bar {
  display: flex;
  height: 8px;
  border-radius: 999px;
  overflow: hidden;
  background: var(--ctx-bg-2);
}
.dsh-invest-executor-context-seg { height: 100%; min-width: 2px; }
.dsh-invest-executor-context-seg[data-index="0"] { background: var(--ctx-seg-1); }
.dsh-invest-executor-context-seg[data-index="1"] { background: var(--ctx-seg-2); }
.dsh-invest-executor-context-seg[data-index="2"] { background: var(--ctx-seg-3); }
.dsh-invest-executor-context-seg[data-index="3"] { background: var(--ctx-seg-4); }
.dsh-invest-executor-context-seg[data-index="4"] { background: var(--ctx-seg-5); }
.dsh-invest-executor-context-seg[data-index="5"] { background: var(--ctx-seg-6); }
.dsh-invest-executor-context-legend {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-top: 9px;
}
.dsh-invest-executor-context-legend-row {
  display: grid;
  grid-template-columns: 8px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 7px;
  font-size: 11px;
}
.dsh-invest-executor-context-legend-dot {
  width: 7px;
  height: 7px;
  border-radius: 2px;
}
.dsh-invest-executor-context-legend-row[data-index="0"] .dsh-invest-executor-context-legend-dot { background: var(--ctx-seg-1); }
.dsh-invest-executor-context-legend-row[data-index="1"] .dsh-invest-executor-context-legend-dot { background: var(--ctx-seg-2); }
.dsh-invest-executor-context-legend-row[data-index="2"] .dsh-invest-executor-context-legend-dot { background: var(--ctx-seg-3); }
.dsh-invest-executor-context-legend-row[data-index="3"] .dsh-invest-executor-context-legend-dot { background: var(--ctx-seg-4); }
.dsh-invest-executor-context-legend-row[data-index="4"] .dsh-invest-executor-context-legend-dot { background: var(--ctx-seg-5); }
.dsh-invest-executor-context-legend-row[data-index="5"] .dsh-invest-executor-context-legend-dot { background: var(--ctx-seg-6); }
.dsh-invest-executor-context-legend-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ctx-text);
}
.dsh-invest-executor-context-legend-value,
.dsh-invest-executor-context-legend-share {
  color: var(--ctx-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-executor-context-legend-share { min-width: 38px; text-align: right; color: var(--ctx-dim); }
.dsh-invest-executor-context-mixed {
  padding: 10px 12px 12px;
  color: var(--ctx-dim);
  font-size: 11px;
}
.dsh-invest-executor-context-mixed-note { margin: 0 0 8px; }
.dsh-invest-executor-context-currency {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.dsh-invest-executor-context-currency-row {
  display: grid;
  grid-template-columns: minmax(0, auto) minmax(0, 1fr) auto;
  align-items: baseline;
  gap: 8px;
  color: var(--ctx-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-executor-context-currency-code {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ctx-text);
  font-weight: 600;
}
.dsh-invest-executor-context-currency-value { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-executor-context-currency-pnl { text-align: right; white-space: nowrap; }
.dsh-invest-executor-context-currency-pnl[data-tone="up"] { color: var(--ctx-up); }
.dsh-invest-executor-context-currency-pnl[data-tone="down"] { color: var(--ctx-down); }

/* ── 持仓 ─────────────────────────────────────────────────────────── */
.dsh-invest-executor-context-positions { display: flex; flex-direction: column; }
.dsh-invest-executor-context-position {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 2px 10px;
  padding: 7px 12px;
  border-bottom: 1px solid var(--ctx-line-soft);
}
.dsh-invest-executor-context-position:last-child { border-bottom: 0; }
.dsh-invest-executor-context-pos-main { min-width: 0; }
.dsh-invest-executor-context-pos-instrument {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-invest-executor-context-pos-side {
  padding: 0 4px;
  border-radius: 3px;
  background: var(--ctx-bg-2);
  color: var(--ctx-muted);
  font-size: 9px;
}
.dsh-invest-executor-context-pos-side[data-side="long"] { color: var(--ctx-ok); }
.dsh-invest-executor-context-pos-side[data-side="short"] { color: var(--ctx-bad); }
.dsh-invest-executor-context-pos-numbers {
  margin-top: 1px;
  color: var(--ctx-dim);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-executor-context-pos-pnl {
  align-self: center;
  text-align: right;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-executor-context-pos-pnl[data-tone="up"] { color: var(--ctx-up); }
.dsh-invest-executor-context-pos-pnl[data-tone="down"] { color: var(--ctx-down); }

.dsh-invest-executor-context-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--ctx-dim);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-executor-context-foot-item[data-tone="warn"] { color: var(--ctx-warn); }
.dsh-invest-executor-context-foot-item[data-tone="bad"] { color: var(--ctx-bad); }

@keyframes dsh-invest-executor-context-pulse {
  0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--ctx-ok) 45%, transparent); }
  70% { box-shadow: 0 0 0 5px color-mix(in srgb, var(--ctx-ok) 0%, transparent); }
  100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--ctx-ok) 0%, transparent); }
}

@container dsh-invest-act-root (max-width: 720px) {
  .dsh-invest-executor-context-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@container dsh-invest-act-root (max-width: 520px) {
  .dsh-invest-executor-context { padding: 10px 12px 14px; }
  .dsh-invest-executor-context-title { font-size: 13px; }
  .dsh-invest-executor-context-kpi-value { font-size: 15px; }
  .dsh-invest-executor-context-kpi { padding: 8px 9px; }
}

/* ── 卡片仪表盘 ─────────────────────────────────────────────────── */
.dsh-invest-executor-context-act-dashboard {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
/*
 * 卡片网格与首页发现页同一套 masonry：8px 自动行 + 实测行跨度；列数按容器宽度
 * 逐档加，卡片用 data-span 声明 1 列（窄卡）或 2 列（宽卡）。列间距与卡槽底
 * 留白共用 --act-masonry-gap，否则纵向节奏与列宽会在断点上错开。
 */
.dsh-invest-executor-context-act-masonry {
  --act-masonry-gap: 12px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-auto-rows: 8px;
  column-gap: var(--act-masonry-gap);
  align-items: start;
}
.dsh-invest-executor-context-act-masonry-item {
  min-width: 0;
  padding-bottom: var(--act-masonry-gap);
  grid-column: span 1;
}
.dsh-invest-executor-context-act-masonry-item[data-span="all"] { grid-column: 1 / -1; }
@container dsh-invest-act-root (min-width: 680px) {
  .dsh-invest-executor-context-act-masonry { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .dsh-invest-executor-context-act-masonry-item[data-span="2"] { grid-column: span 2; }
}
/* 4 列起单列约 300px；dense 让小卡填进大卡留下的洞。2 列不加 dense：严格 DOM 顺序。 */
@container dsh-invest-act-root (min-width: 1200px) {
  .dsh-invest-executor-context-act-masonry {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    grid-auto-flow: row dense;
    --act-masonry-gap: 14px;
  }
}
@container dsh-invest-act-root (min-width: 1900px) {
  .dsh-invest-executor-context-act-masonry { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}
.dsh-invest-executor-context-act-mast {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: end;
  gap: 10px 22px;
}
.dsh-invest-executor-context-act-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  align-self: center;
  color: var(--act-dim);
  font-size: 11px;
  justify-content: flex-end;
}
.dsh-invest-executor-context-act-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.dsh-invest-executor-context-act-card {
  container: dsh-invest-act-card / inline-size;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--ctx-line);
  border-radius: 10px;
  background: var(--ctx-bg);
  max-height: 560px;
}
.dsh-invest-executor-context-act-card-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 10px 12px 8px;
}
.dsh-invest-executor-context-act-card-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 26px;
  height: 26px;
  border-radius: 7px;
  background: var(--ctx-bg-2);
  color: var(--act-warn);
}
.dsh-invest-executor-context-act-card-title {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  font-family: var(--act-serif);
  font-size: 16px;
  font-weight: 500;
  letter-spacing: -0.01em;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@container dsh-invest-act-card (max-width: 430px) {
  .dsh-invest-executor-context-act-card-head { flex-wrap: wrap; }
  .dsh-invest-executor-context-act-card-title { flex: 1 1 auto; }
  .dsh-invest-executor-context-act-card-tail {
    width: 100%;
    margin-left: 0;
    justify-content: space-between;
  }
  .dsh-invest-executor-context-act-card-actions { margin-left: auto; }
}
@container dsh-invest-act-card (max-width: 360px) {
  .dsh-invest-executor-context-act-card-head { gap: 7px; }
  .dsh-invest-executor-context-act-card-meta { font-size: 10px; }
  .dsh-invest-executor-context-act-card-actions .dsh-invest-executor-context-act-filters { gap: 7px; }
}
.dsh-invest-executor-context-act-card-tail {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px 10px;
  min-width: 0;
  margin-left: auto;
}
.dsh-invest-executor-context-act-card-meta {
  color: var(--act-dim);
  font-size: 10.5px;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-card-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.dsh-invest-executor-context-act-card-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 10px 12px 12px;
  overflow-y: auto;
}
.dsh-invest-executor-context-act-card-compose .dsh-invest-executor-context-act-groups,
.dsh-invest-executor-context-act-card-compose .dsh-invest-executor-context-act-group { gap: 10px; }
.dsh-invest-executor-context-act-card-compose .dsh-invest-executor-context-act-detail { margin-top: 4px; }
.dsh-invest-executor-context-act-stat-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.dsh-invest-executor-context-act-stat-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.dsh-invest-executor-context-act-stat-block-wide { grid-column: 1 / -1; }
.dsh-invest-executor-context-act-latency-chart {
  display: block;
  width: 100%;
  height: 110px;
}
.dsh-invest-executor-context-act-latency-grid { stroke: var(--ctx-line-soft); stroke-width: 0.6; }
.dsh-invest-executor-context-act-latency-area { fill: var(--act-good); opacity: 0.12; }
.dsh-invest-executor-context-act-latency-line {
  fill: none;
  stroke: var(--act-good);
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.dsh-invest-executor-context-act-latency-dot { fill: var(--ctx-bg); stroke: var(--act-good); stroke-width: 1.4; }
.dsh-invest-executor-context-act-latency-foot {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-executor-context-act-stat-title {
  color: var(--act-dim);
  font-size: 10.5px;
}
.dsh-invest-executor-context-act-bar-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 2px 8px;
  align-items: baseline;
}
.dsh-invest-executor-context-act-bar-label {
  overflow: hidden;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-bar-count {
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 10px;
}
.dsh-invest-executor-context-act-bar-track {
  grid-column: 1 / -1;
  height: 4px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--ctx-bg-2);
}
.dsh-invest-executor-context-act-bar-track i {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: var(--act-good);
}
.dsh-invest-executor-context-act-bar-track i[data-tone="warn"] { background: var(--act-warn); }
.dsh-invest-executor-context-act-bar-track i[data-tone="bad"] { background: var(--act-bad); }
.dsh-invest-executor-context-act-stack {
  display: flex;
  height: 8px;
  overflow: hidden;
  border-radius: 3px;
  background: var(--ctx-bg-2);
}
.dsh-invest-executor-context-act-stack i { height: 100%; }
.dsh-invest-executor-context-act-stack i[data-tone="good"] { background: var(--act-good); }
.dsh-invest-executor-context-act-stack i[data-tone="warn"] { background: var(--act-warn); }
.dsh-invest-executor-context-act-stack i[data-tone="bad"] { background: var(--act-bad); }
.dsh-invest-executor-context-act-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 3px 10px;
  color: var(--act-dim);
  font-size: 10px;
}
.dsh-invest-executor-context-act-legend > span { display: inline-flex; align-items: center; gap: 4px; }
.dsh-invest-executor-context-act-legend i {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--act-good);
}
.dsh-invest-executor-context-act-legend i[data-tone="warn"] { background: var(--act-warn); }
.dsh-invest-executor-context-act-legend i[data-tone="bad"] { background: var(--act-bad); }
.dsh-invest-executor-context-act-class-list {
  display: flex;
  flex-wrap: wrap;
  gap: 3px 9px;
  color: var(--act-dim);
  font-size: 10px;
}
.dsh-invest-executor-context-act-spark {
  display: flex;
  align-items: flex-end;
  gap: 2px;
  height: 30px;
}
.dsh-invest-executor-context-act-spark i {
  flex: 1;
  min-width: 2px;
  border-radius: 1px 1px 0 0;
  background: var(--act-good);
  opacity: 0.85;
}
.dsh-invest-executor-context-act-events {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}
.dsh-invest-executor-context-act-event {
  display: grid;
  grid-template-columns: 16px 46px minmax(0, 1fr);
  gap: 5px 7px;
  align-items: baseline;
  border-top: 1px solid var(--ctx-line-soft);
  padding: 6px 0;
}
.dsh-invest-executor-context-act-event:first-child { border-top: 0; }
.dsh-invest-executor-context-act-event-icon {
  display: flex;
  color: var(--act-dim);
  padding-top: 1px;
}
.dsh-invest-executor-context-act-event time {
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 10px;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-event-title {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.dsh-invest-executor-context-act-event-title strong {
  font-size: 11.5px;
  font-weight: 500;
}
.dsh-invest-executor-context-act-event-title span {
  overflow: hidden;
  color: var(--act-dim);
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-card-debug .dsh-invest-executor-context-act-log-meta {
  border-bottom: 1px solid var(--ctx-line-soft);
  padding-top: 0;
}
@container dsh-invest-act-root (max-width: 1000px) {
  .dsh-invest-executor-context-act-mast { grid-template-columns: minmax(0, 1fr) auto; }
  .dsh-invest-executor-context-act-detail { grid-template-columns: minmax(0, 1fr); }
}
@container dsh-invest-act-root (max-width: 720px) {
  .dsh-invest-executor-context-act-entry-action { flex-wrap: wrap; }
  .dsh-invest-executor-context-act-entry-payload { flex-basis: 100%; }
  .dsh-invest-executor-context-act-mast { grid-template-columns: minmax(0, 1fr) auto; }
  .dsh-invest-executor-context-act-summary { grid-column: 1 / -1; justify-content: flex-start; }
  .dsh-invest-executor-context-act-stat-grid { grid-template-columns: minmax(0, 1fr); }
}
@container dsh-invest-act-root (max-width: 520px) {
  .dsh-invest-executor-context-act-card-head { padding: 9px 10px 8px; }
  .dsh-invest-executor-context-act-card-body { padding: 9px 10px 11px; }
}

.dsh-invest-executor-context-act-pie-stack {
  display: flex;
  flex-direction: column;
  gap: 11px;
}
.dsh-invest-executor-context-act-pie-block {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.dsh-invest-executor-context-act-pie-title {
  color: var(--act-dim);
  font-size: 10.5px;
}
.dsh-invest-executor-context-act-pie-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.dsh-invest-executor-context-act-donut {
  position: relative;
  flex: none;
}
.dsh-invest-executor-context-act-donut svg { display: block; }
.dsh-invest-executor-context-act-donut-track {
  fill: none;
  stroke: var(--ctx-bg-2);
  stroke-width: 4;
}
.dsh-invest-executor-context-act-donut-seg {
  fill: none;
  stroke-width: 4;
}
.dsh-invest-executor-context-act-donut-seg[data-dim="true"] { opacity: 0.26; }
.dsh-invest-executor-context-act-donut-seg[data-on="true"] { opacity: 1; }
.dsh-invest-executor-context-act-donut-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  padding: 0 6px;
  text-align: center;
  pointer-events: none;
}
.dsh-invest-executor-context-act-donut-center b {
  max-width: 100%;
  overflow: hidden;
  font-family: var(--act-mono);
  font-size: 14px;
  font-weight: 500;
  line-height: 1.15;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-donut-center span {
  color: var(--act-dim);
  font-size: 9.5px;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-slices {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.dsh-invest-executor-context-act-slice {
  display: grid;
  grid-template-columns: 8px minmax(0, 1fr) auto auto;
  gap: 1px 6px;
  align-items: baseline;
  border-radius: 5px;
  padding: 1px 4px;
  min-width: 0;
}
.dsh-invest-executor-context-act-slice[data-on="true"] { background: var(--ctx-bg-2); }
.dsh-invest-executor-context-act-slice[data-dim="true"] { opacity: 0.55; }
.dsh-invest-executor-context-act-slice-dot {
  width: 7px;
  height: 7px;
  border-radius: 2px;
}
.dsh-invest-executor-context-act-slice-label {
  min-width: 0;
  overflow: hidden;
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-slice-pct {
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-executor-context-act-slice-value {
  font-family: var(--act-mono);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-slice-sub {
  grid-column: 2 / -1;
  overflow: hidden;
  color: var(--act-dim);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-slice:focus-visible {
  outline: 2px solid var(--act-warn);
  outline-offset: 1px;
}

.dsh-invest-executor-context-act-vpad {
  margin: 0;
  padding: 0;
  list-style: none;
}
.dsh-invest-executor-context-act-mast-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
}
.dsh-invest-executor-context-act-card-tail .dsh-invest-executor-context-act-filters { gap: 10px; }
.dsh-invest-executor-context-act-chip {
  border: 1px solid var(--ctx-line-soft);
  border-radius: 999px;
  background: var(--ctx-bg-2);
  color: var(--ctx-text);
  font: inherit;
  font-size: 10.5px;
  padding: 2px 7px;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-chip:hover { border-color: var(--act-warn); }
.dsh-invest-executor-context-act-entry[data-highlight="true"],
.dsh-invest-executor-context-act-row[data-highlight="true"],
.dsh-invest-executor-context-act-catalog-row[data-highlight="true"] {
  background: var(--ctx-bg-2);
}
.dsh-invest-executor-context-act-slice[data-selected="true"] {
  background: var(--ctx-bg-2);
  box-shadow: inset 2px 0 0 var(--act-warn);
}
.dsh-invest-executor-context-act-pie-block { position: relative; }
.dsh-invest-executor-context-act-latency-buckets {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  height: 16px;
  padding-top: 3px;
}
.dsh-invest-executor-context-act-latency-buckets i {
  flex: 0 0 3px;
  border-radius: 1px 1px 0 0;
  background: var(--act-good);
  opacity: 0.58;
}
.dsh-invest-executor-context-act-latency-buckets i[data-empty="true"] {
  height: 1px !important;
  background: var(--ctx-line-soft);
}
.dsh-invest-executor-context-act-latency-span {
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-executor-context-act-tip {
  position: absolute;
  z-index: 40;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 120px;
  max-width: 200px;
  padding: 6px 8px;
  border: 1px solid var(--ctx-line);
  border-radius: 7px;
  background: var(--ctx-bg);
  box-shadow: 0 6px 18px color-mix(in srgb, var(--ctx-shadow) 16%, transparent);
  pointer-events: none;
  font-size: 11px;
  line-height: 1.35;
}
.dsh-invest-executor-context-act-tip b {
  overflow: hidden;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-tip span {
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-executor-context-act-skeleton {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 4px 0;
}
.dsh-invest-executor-context-act-skeleton i {
  display: block;
  height: 12px;
  border-radius: 4px;
  background: linear-gradient(90deg, var(--ctx-bg-2), color-mix(in srgb, var(--ctx-line-soft) 55%, var(--ctx-bg-2)));
  background-size: 200% 100%;
  animation: dsh-invest-act-skeleton 1.4s ease-in-out infinite;
}
.dsh-invest-executor-context-act-skeleton i[data-width="0"] { width: 72%; }
.dsh-invest-executor-context-act-skeleton i[data-width="1"] { width: 48%; }
.dsh-invest-executor-context-act-skeleton i[data-width="2"] { width: 86%; }
@keyframes dsh-invest-act-skeleton {
  from { background-position: 100% 0; }
  to { background-position: -100% 0; }
}
.dsh-invest-executor-context-act-more {
  align-self: flex-start;
  border: 0;
  border-radius: 5px;
  background: none;
  color: var(--act-warn);
  font: inherit;
  font-family: var(--act-mono);
  font-size: 10.5px;
  margin-top: 5px;
  padding: 2px 4px;
  cursor: pointer;
}
.dsh-invest-executor-context-act-more:hover { background: var(--ctx-bg-2); }

/* ── 动作页签：能力台账 ─────────────────────────────────────────── */
.dsh-invest-executor-context-actions {
  --act-serif: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
  --act-sans: "Avenir Next", "Segoe UI", system-ui, -apple-system, sans-serif;
  --act-mono: "SFMono-Regular", ui-monospace, "Cascadia Mono", Menlo, monospace;
  --act-paper: var(--ctx-bg);
  --act-paper-2: var(--ctx-bg-2);
  --act-rule: color-mix(in srgb, var(--ctx-text) 20%, transparent);
  --act-rule-strong: color-mix(in srgb, var(--ctx-text) 44%, transparent);
  --act-good: color-mix(in srgb, var(--ctx-text) 32%, #12806a);
  --act-warn: color-mix(in srgb, var(--ctx-text) 30%, #c97a1e);
  --act-bad: color-mix(in srgb, var(--ctx-text) 28%, #c33b3b);
  --act-dim: var(--ctx-muted);
  gap: 0;
  font-family: var(--act-sans);
}
.dsh-invest-executor-context-act-sheet {
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.dsh-invest-executor-context-act-mast {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 13px 24px;
}
.dsh-invest-executor-context-act-title {
  margin: 0;
  font-family: var(--act-serif);
  font-size: 34px;
  font-weight: 500;
  line-height: 0.95;
  letter-spacing: -0.02em;
}
.dsh-invest-executor-context-act-kicker {
  margin: 7px 0 0;
  color: var(--act-dim);
  font-size: 11.5px;
}
.dsh-invest-executor-context-act-signal {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(112px, 1fr));
  gap: 7px 16px;
  min-width: 0;
  border-top: 1px solid var(--act-rule);
  padding-top: 9px;
}
.dsh-invest-executor-context-act-lamp {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas: "label count" "track track";
  gap: 3px 8px;
  min-width: 0;
}
.dsh-invest-executor-context-act-lamp-label {
  grid-area: label;
  color: var(--act-dim);
  font-size: 10.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-lamp-count {
  grid-area: count;
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-lamp-track {
  grid-area: track;
  height: 3px;
  background: var(--act-rule);
}
.dsh-invest-executor-context-act-lamp-track i {
  display: block;
  height: 100%;
  background: var(--act-good);
}
.dsh-invest-executor-context-act-lamp[data-tone="warn"] .dsh-invest-executor-context-act-lamp-track i { background: var(--act-warn); }
.dsh-invest-executor-context-act-lamp[data-tone="bad"] .dsh-invest-executor-context-act-lamp-track i { background: var(--act-bad); }
.dsh-invest-executor-context-act-lamp[data-tone="idle"] .dsh-invest-executor-context-act-lamp-track i { background: var(--act-rule-strong); }
.dsh-invest-executor-context-act-button {
  grid-column: 2;
  grid-row: 1;
  justify-self: end;
  align-self: start;
  border: 1px solid var(--act-rule-strong);
  border-radius: 2px;
  background: transparent;
  color: var(--ctx-text);
  font: inherit;
  font-size: 11.5px;
  padding: 6px 12px;
  cursor: pointer;
}
.dsh-invest-executor-context-act-button:hover { background: var(--act-paper-2); }
.dsh-invest-executor-context-act-notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 0;
  border-top: 1px solid var(--act-bad);
  border-bottom: 1px solid var(--act-bad);
  padding: 6px 2px;
  color: var(--act-bad);
  font-size: 12px;
}
.dsh-invest-executor-context-act-text-button {
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 11px;
  padding: 2px;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}
.dsh-invest-executor-context-act-band {
  border-top: 3px double var(--act-rule-strong);
  padding-top: 9px;
  min-width: 0;
}
.dsh-invest-executor-context-act-band-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid var(--act-rule);
  margin-bottom: 10px;
  padding-bottom: 6px;
}
.dsh-invest-executor-context-act-band-title {
  margin: 0;
  font-family: var(--act-serif);
  font-size: 19px;
  font-weight: 500;
  letter-spacing: -0.01em;
}
.dsh-invest-executor-context-act-band-meta {
  color: var(--act-dim);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}
.dsh-invest-executor-context-act-groups {
  display: flex;
  flex-direction: column;
  gap: 13px;
}
.dsh-invest-executor-context-act-group { padding-top: 5px; }
.dsh-invest-executor-context-act-group-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  border-left: 4px solid var(--act-rule-strong);
  margin-bottom: 3px;
  padding-left: 9px;
}
.dsh-invest-executor-context-act-group-index {
  font-family: var(--act-serif);
  font-size: 15px;
  font-weight: 500;
}
.dsh-invest-executor-context-act-group-mode {
  color: var(--act-dim);
  font-size: 10.5px;
}
.dsh-invest-executor-context-act-group-count {
  margin-left: auto;
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-executor-context-act-rows { display: flex; flex-direction: column; }
.dsh-invest-executor-context-act-row-wrap { display: flex; flex-direction: column; }
.dsh-invest-executor-context-act-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 6px 14px;
  width: 100%;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  padding: 7px 8px 7px 13px;
  cursor: pointer;
}
.dsh-invest-executor-context-act-row:hover,
.dsh-invest-executor-context-act-row[aria-expanded="true"] { background: var(--act-paper-2); }
.dsh-invest-executor-context-act-name {
  min-width: 0;
  overflow: hidden;
  font-family: var(--act-mono);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-row-tags { display: flex; flex-wrap: wrap; gap: 5px 8px; }
.dsh-invest-executor-context-act-tag {
  color: var(--act-dim);
  border-bottom: 1px solid var(--act-rule);
  font-size: 10px;
  line-height: 1.5;
  padding-bottom: 1px;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-tag[data-tone="write"] { color: var(--act-warn); border-color: color-mix(in srgb, var(--act-warn) 45%, transparent); }
.dsh-invest-executor-context-act-tag[data-tone="danger"] { color: var(--act-bad); border-color: color-mix(in srgb, var(--act-bad) 45%, transparent); }
.dsh-invest-executor-context-act-tag[data-tone="display"] { color: var(--act-good); border-color: color-mix(in srgb, var(--act-good) 45%, transparent); }
.dsh-invest-executor-context-act-row-state {
  color: var(--act-good);
  font-size: 10.5px;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-row-state[data-available="false"] { color: var(--act-dim); }
.dsh-invest-executor-context-act-detail {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 16px;
  background: var(--act-paper-2);
  padding: 9px 12px 12px 17px;
}
.dsh-invest-executor-context-act-detail > .dsh-invest-executor-context-act-facts {
  grid-column: 1 / -1;
}
.dsh-invest-executor-context-act-field { display: grid; gap: 4px; min-width: 0; }
.dsh-invest-executor-context-act-field-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.dsh-invest-executor-context-act-field-label { color: var(--act-dim); font-size: 10.5px; }
.dsh-invest-executor-context-act-pre {
  margin: 0;
  max-height: 190px;
  overflow: auto;
  border-left: 2px solid var(--act-rule);
  background: var(--ctx-bg-2);
  color: var(--ctx-text);
  font-family: var(--act-mono);
  font-size: 11px;
  line-height: 1.5;
  padding: 7px 9px;
  white-space: pre-wrap;
  word-break: break-word;
}
.dsh-invest-executor-context-act-facts {
  display: flex;
  flex-wrap: wrap;
  gap: 7px 22px;
  margin: 0;
}
.dsh-invest-executor-context-act-facts > div {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}
.dsh-invest-executor-context-act-facts dt { color: var(--act-dim); font-size: 10.5px; }
.dsh-invest-executor-context-act-facts dd { margin: 0; font-family: var(--act-mono); font-size: 10.5px; word-break: break-all; }
.dsh-invest-executor-context-act-definition {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 4px 14px;
}
.dsh-invest-executor-context-act-definition > div { display: contents; }
.dsh-invest-executor-context-act-definition dt {
  color: var(--act-dim);
  font-size: 10.5px;
}
.dsh-invest-executor-context-act-definition dd {
  margin: 0;
  font-family: var(--act-mono);
  font-size: 10.5px;
  word-break: break-all;
}
.dsh-invest-executor-context-act-facts code,
.dsh-invest-executor-context-act-fact strong { color: var(--ctx-text); font-family: var(--act-mono); font-size: 11px; font-weight: 500; word-break: break-all; }
.dsh-invest-executor-context-act-empty {
  margin: 7px 0;
  border-left: 2px solid var(--act-rule);
  color: var(--act-dim);
  font-size: 12px;
  padding: 2px 0 2px 10px;
}
.dsh-invest-executor-context-act-note { margin: 2px 0; color: var(--act-dim); font-size: 11.5px; }
.dsh-invest-executor-context-act-tools {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  margin-bottom: 6px;
}
.dsh-invest-executor-context-act-search {
  flex: 1 1 150px;
  min-width: 0;
  border: 0;
  border-bottom: 1px solid var(--act-rule-strong);
  border-radius: 0;
  background: transparent;
  color: var(--ctx-text);
  font: inherit;
  font-size: 12px;
  padding: 4px 2px;
}
.dsh-invest-executor-context-act-search::placeholder { color: var(--act-dim); }
.dsh-invest-executor-context-act-filters { display: flex; gap: 13px; }
.dsh-invest-executor-context-act-filter {
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background: transparent;
  color: var(--act-dim);
  font: inherit;
  font-size: 11.5px;
  padding: 2px 0;
  cursor: pointer;
}
.dsh-invest-executor-context-act-filter-count {
  margin-left: 4px;
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-executor-context-act-filter[aria-pressed="true"] {
  color: var(--ctx-text);
  border-bottom-color: var(--act-warn);
}
.dsh-invest-executor-context-act-card-catalog .dsh-invest-executor-context-act-card-body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}
.dsh-invest-executor-context-act-index-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.dsh-invest-executor-context-act-index-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dsh-invest-executor-context-act-index-group { display: flex; flex-direction: column; }
.dsh-invest-executor-context-act-index-title {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin: 0 0 2px;
  font-family: var(--act-serif);
  font-size: 14px;
  font-weight: 500;
}
.dsh-invest-executor-context-act-index-title span {
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 10px;
}
.dsh-invest-executor-context-act-catalog-item { padding: 0; }
.dsh-invest-executor-context-act-catalog-row {
  display: grid;
  grid-template-columns: 14px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  padding: 5px 4px;
  cursor: pointer;
}
.dsh-invest-executor-context-act-catalog-row:hover,
.dsh-invest-executor-context-act-catalog-row[aria-expanded="true"] { background: var(--act-paper-2); }
.dsh-invest-executor-context-act-catalog-mark {
  color: var(--ctx-text);
  font-family: var(--act-mono);
  font-size: 13px;
  line-height: 1;
  opacity: 0.7;
  text-align: center;
}
.dsh-invest-executor-context-act-catalog-name {
  min-width: 0;
  overflow: hidden;
  font-family: var(--act-mono);
  font-size: 12.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-catalog-side { color: var(--act-dim); font-size: 10px; white-space: nowrap; }
.dsh-invest-executor-context-act-catalog-detail {
  display: flex;
  flex-direction: column;
  gap: 9px;
  background: var(--act-paper-2);
  padding: 7px 10px 10px 26px;
}
.dsh-invest-executor-context-act-catalog-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}
.dsh-invest-executor-context-act-catalog-head strong {
  font-family: var(--act-serif);
  font-size: 15px;
  font-weight: 500;
}
.dsh-invest-executor-context-act-catalog-head code {
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 10.5px;
  word-break: break-all;
}
.dsh-invest-executor-context-act-params { display: flex; flex-direction: column; gap: 3px; }
.dsh-invest-executor-context-act-param-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}
.dsh-invest-executor-context-act-param-list { display: flex; flex-direction: column; }
.dsh-invest-executor-context-act-param-row {
  display: grid;
  grid-template-columns: minmax(0, 150px) 64px 16px minmax(0, 1fr);
  align-items: baseline;
  gap: 8px;
  padding: 4px 0;
  font-size: 11.5px;
}
.dsh-invest-executor-context-act-param-name {
  overflow: hidden;
  font-family: var(--act-mono);
  font-size: 11.5px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-param-type { color: var(--act-dim); font-family: var(--act-mono); font-size: 10.5px; }
.dsh-invest-executor-context-act-param-req { color: var(--act-warn); font-size: 10.5px; }
.dsh-invest-executor-context-act-param-req[data-required="false"] { color: var(--act-dim); }
.dsh-invest-executor-context-act-param-desc { color: var(--act-dim); font-size: 11.5px; overflow-wrap: anywhere; }
.dsh-invest-executor-context-act-loading { display: flex; flex-direction: column; gap: 6px; padding: 7px 0; }
.dsh-invest-executor-context-act-loading i {
  display: block;
  height: 9px;
  width: 100%;
  background: var(--act-paper-2);
}
.dsh-invest-executor-context-act-loading i:nth-of-type(2) { width: 78%; }
.dsh-invest-executor-context-act-loading i:nth-of-type(3) { width: 56%; }
.dsh-invest-executor-context-act-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.dsh-invest-executor-context-act-log-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 7px 28px;
  border-bottom: 1px solid var(--act-rule);
  padding: 7px 0 10px;
}
.dsh-invest-executor-context-act-fact { display: flex; align-items: baseline; gap: 7px; min-width: 0; }
.dsh-invest-executor-context-act-fact-wide { flex-basis: 100%; }
.dsh-invest-executor-context-act-client-list { display: flex; flex-wrap: wrap; gap: 6px 14px; min-width: 0; }
.dsh-invest-executor-context-act-client {
  border-bottom: 1px solid var(--act-rule);
  font-family: var(--act-mono);
  font-size: 10.5px;
}
.dsh-invest-executor-context-act-log { padding-top: 9px; }
.dsh-invest-executor-context-act-log-head {
  display: flex;
  align-items: center;
  gap: 14px;
}
.dsh-invest-executor-context-act-log-rule { flex: 1; height: 1px; background: var(--act-rule); }
.dsh-invest-executor-context-act-entries { list-style: none; margin: 4px 0 0; padding: 0; }
.dsh-invest-executor-context-act-entry { padding: 1px 0; }
.dsh-invest-executor-context-act-entry-row {
  display: grid;
  grid-template-columns: 70px 64px minmax(0, 1fr) auto auto auto;
  align-items: center;
  gap: 5px 10px;
  width: 100%;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  padding: 6px 3px;
  cursor: pointer;
}
.dsh-invest-executor-context-act-entry-row:hover { background: var(--act-paper-2); }
.dsh-invest-executor-context-act-time {
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-stamp {
  justify-self: start;
  border: 1px solid currentColor;
  border-radius: 1px;
  color: var(--act-good);
  font-size: 10px;
  padding: 1px 5px;
  transform: rotate(-1deg);
  white-space: nowrap;
}
.dsh-invest-executor-context-act-stamp[data-outcome="rejected"] { color: var(--act-warn); }
.dsh-invest-executor-context-act-stamp[data-outcome="failed"] { color: var(--act-bad); }
.dsh-invest-executor-context-act-entry-action {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.dsh-invest-executor-context-act-entry-name {
  flex: none;
  font-family: var(--act-mono);
  font-size: 12px;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-entry-payload {
  min-width: 0;
  overflow: hidden;
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-code { color: var(--act-bad); font-family: var(--act-mono); font-size: 10.5px; }
.dsh-invest-executor-context-act-ms {
  justify-self: end;
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-executor-context-act-entry-args {
  display: flex;
  align-items: baseline;
  gap: 7px;
  color: var(--act-dim);
  font-size: 11px;
  padding: 4px 3px 8px 141px;
}
.dsh-invest-executor-context-act-entry-args code { color: var(--ctx-text); font-family: var(--act-mono); font-size: 10.5px; }
.dsh-invest-executor-context-act-footnote { margin: 8px 0 0; color: var(--act-dim); font-size: 10.5px; }
.dsh-invest-executor-context-act-button:focus-visible,
.dsh-invest-executor-context-act-row:focus-visible,
.dsh-invest-executor-context-act-catalog-row:focus-visible,
.dsh-invest-executor-context-act-filter:focus-visible,
.dsh-invest-executor-context-act-entry-row:focus-visible,
.dsh-invest-executor-context-act-text-button:focus-visible,
.dsh-invest-executor-context-act-search:focus-visible {
  outline: 2px solid var(--act-warn);
  outline-offset: 2px;
}
@container dsh-invest-act-root (max-width: 1000px) {
  .dsh-invest-executor-context-act-mast { grid-template-columns: minmax(0, 1fr) auto; }
  .dsh-invest-executor-context-act-detail { grid-template-columns: minmax(0, 1fr); }
}
@container dsh-invest-act-root (max-width: 720px) {
  .dsh-invest-executor-context-act-title { font-size: 28px; }
  .dsh-invest-executor-context-act-row { grid-template-columns: minmax(0, 1fr) auto; }
  .dsh-invest-executor-context-act-row-tags { grid-row: 2; }
  .dsh-invest-executor-context-act-entry-row { grid-template-columns: 64px 58px minmax(0, 1fr) auto; }
  .dsh-invest-executor-context-act-entry-row .dsh-invest-executor-context-act-tag { grid-column: 4; grid-row: 1; justify-self: end; }
  .dsh-invest-executor-context-act-code { grid-column: 3; grid-row: 2; }
  .dsh-invest-executor-context-act-ms { grid-column: 4; grid-row: 2; }
}
@container dsh-invest-act-root (max-width: 520px) {
  .dsh-invest-executor-context-act-title { font-size: 24px; }
  .dsh-invest-executor-context-act-mast { gap: 10px; }
  .dsh-invest-executor-context-act-entry-row { grid-template-columns: 56px 54px minmax(0, 1fr) auto; }
  .dsh-invest-executor-context-act-catalog-detail { padding-left: 14px; }
  .dsh-invest-executor-context-act-param-row { grid-template-columns: minmax(0, 100px) 52px 16px; }
  .dsh-invest-executor-context-act-param-desc { grid-column: 1 / -1; }
  .dsh-invest-executor-context-act-entry-args { padding-left: 0; }
  .dsh-invest-executor-context-act-facts { flex-direction: column; gap: 6px; }
}
@keyframes dsh-invest-act-donut-in { from { stroke-dasharray: 0 100; } }
@keyframes dsh-invest-act-row-in { from { opacity: 0; transform: translateY(2px); } }
.dsh-invest-executor-context-act-donut-seg {
  animation: dsh-invest-act-donut-in 0.45s cubic-bezier(0.4, 0, 0.2, 1) calc(var(--act-i, 0) * 45ms) backwards;
}
.dsh-invest-executor-context-act-slice {
  animation: dsh-invest-act-row-in 0.24s ease-out backwards;
}
.dsh-invest-executor-context-act-card-error {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 7px;
  padding: 8px 2px;
  color: var(--act-bad);
  font-size: 11.5px;
  line-height: 1.4;
}
.dsh-invest-executor-context-act-card-error-detail {
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 10px;
}
.dsh-invest-executor-context-act-skeleton-pies {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.dsh-invest-executor-context-act-skeleton-pie {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.dsh-invest-executor-context-act-skeleton-ring {
  flex: none;
  width: 82px;
  height: 82px;
  border: 8px solid var(--ctx-bg-2);
  border-top-color: color-mix(in srgb, var(--ctx-line-soft) 65%, var(--ctx-bg-2));
  border-radius: 50%;
}
.dsh-invest-executor-context-act-skeleton-lines {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.dsh-invest-executor-context-act-skeleton-lines i {
  display: block;
  height: 11px;
  border-radius: 4px;
  background: var(--ctx-bg-2);
}
.dsh-invest-executor-context-act-skeleton-lines i:nth-child(1) { width: 74%; }
.dsh-invest-executor-context-act-skeleton-lines i:nth-child(2) { width: 46%; }
.dsh-invest-executor-context-act-skeleton-lines i:nth-child(3) { width: 62%; }

.dsh-invest-executor-context-act-card-kpi { max-height: none; }
.dsh-invest-executor-context-act-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.dsh-invest-executor-context-act-kpi-skeleton {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.dsh-invest-executor-context-act-kpi-skeleton i {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.dsh-invest-executor-context-act-kpi-skeleton span,
.dsh-invest-executor-context-act-kpi-skeleton b {
  display: block;
  height: 9px;
  border-radius: 4px;
  background: var(--ctx-bg-2);
}
.dsh-invest-executor-context-act-kpi-skeleton b { width: 52%; height: 18px; }
@container dsh-invest-act-root (max-width: 520px) {
  .dsh-invest-executor-context-act-kpi-skeleton { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
.dsh-invest-executor-context-act-kpi {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 2px 0;
}
.dsh-invest-executor-context-act-kpi-pick {
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  border-radius: 5px;
}
.dsh-invest-executor-context-act-kpi-pick:hover { background: var(--ctx-bg-2); }
.dsh-invest-executor-context-act-kpi > small {
  font-family: var(--act-mono);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-executor-context-act-kpi > small[data-tone="up"] { color: var(--act-good); }
.dsh-invest-executor-context-act-kpi > small[data-tone="down"] { color: var(--act-bad); }
.dsh-invest-executor-context-act-kpi > span {
  color: var(--act-dim);
  font-size: 10px;
}
.dsh-invest-executor-context-act-kpi > b {
  font-family: var(--act-mono);
  font-size: 18px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
@container dsh-invest-act-root (max-width: 520px) {
  .dsh-invest-executor-context-act-kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

.dsh-invest-executor-context.dsh-invest-executor-context-embedded {
  padding: 0;
}
/* 根节点保持内容高度；滚动口是 session-ui 的 .session-plugin-pane。
   根节点若 height:100% + overflow:auto，会变成第二个滚动口并把直接子项 flex-shrink 压扁。 */
.dsh-invest-executor-context.dsh-invest-executor-context-actions {
  box-sizing: border-box;
  height: auto;
  min-height: 0;
  overflow: visible;
}

.dsh-invest-executor-context-act-card-kpi,
.dsh-invest-executor-context-act-card-compose,
.dsh-invest-executor-context-act-card-stats,
.dsh-invest-executor-context-act-card-latency {
  max-height: none;
}
.dsh-invest-executor-context-act-card-latency[data-expanded="true"] .dsh-invest-executor-context-act-card-body {
  max-height: 420px;
  overflow-y: auto;
}
.dsh-invest-executor-context-act-card-kpi .dsh-invest-executor-context-act-card-body,
.dsh-invest-executor-context-act-card-compose .dsh-invest-executor-context-act-card-body,
.dsh-invest-executor-context-act-card-stats .dsh-invest-executor-context-act-card-body,
.dsh-invest-executor-context-act-card-latency .dsh-invest-executor-context-act-card-body {
  overflow: visible;
}
.dsh-invest-executor-context-act-card-catalog { max-height: 560px; }
.dsh-invest-executor-context-act-card-events { max-height: 420px; }

.dsh-invest-executor-context-act-card-trend { max-height: none; }
.dsh-invest-executor-context-act-trend-chart {
  display: flex;
  align-items: flex-end;
  gap: 2px;
  height: 120px;
  padding: 8px 0 4px;
  border-bottom: 1px solid var(--ctx-line-soft);
}
.dsh-invest-executor-context-act-trend-bar {
  flex: 1;
  min-width: 2px;
  border: 0;
  border-radius: 2px 2px 0 0;
  background: color-mix(in srgb, var(--act-good) 65%, var(--ctx-bg));
  opacity: 0.72;
}
.dsh-invest-executor-context-act-trend-bar[data-empty="true"] { height: 3px !important; opacity: 0.3; }
.dsh-invest-executor-context-act-trend-bar[data-active="true"] { background: var(--act-warn); opacity: 1; }
.dsh-invest-executor-context-act-trend-bar:focus-visible { outline: 2px solid var(--act-warn); outline-offset: 1px; }
.dsh-invest-executor-context-act-trend-axis {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding-top: 4px;
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 9.5px;
}
.dsh-invest-executor-context-act-trend-detail {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  min-height: 18px;
  padding-top: 4px;
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-executor-context-act-trend-detail time { color: var(--ctx-text); }

.dsh-invest-executor-context-act-search-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}
.dsh-invest-executor-context-act-search-row .dsh-invest-executor-context-act-search { flex: 1; }
.dsh-invest-executor-context-act-day {
  grid-column: 1 / -1;
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 9.5px;
  padding: 3px 0 2px;
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-executor-context-live[data-tone="ok"] { animation: none; }
  .dsh-invest-executor-context-act-donut-seg,
  .dsh-invest-executor-context-act-slice,
  .dsh-invest-executor-context-act-skeleton i { animation: none; }
}
`;

/**
 * 注入样式;同一个 Document 只注入一次。
 * @param doc - 目标文档。
 * @returns 移除本次注入的 disposer。
 */
export function ensureDynamicsStyles(doc: Document = document): () => void {
  const existing = doc.getElementById(STYLE_ID);
  if (existing !== null) return () => undefined;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.setAttribute('data-dsh-invest-executor-context', '');
  style.textContent = DYNAMICS_CSS;
  doc.head.append(style);
  return () => { style.remove(); };
}
