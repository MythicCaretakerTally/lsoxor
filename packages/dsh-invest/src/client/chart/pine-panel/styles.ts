/**
 * Pine 面板的样式。所有选择器都落在 `dsh-invest-pine-` 命名空间。
 *
 * @module dsh-invest/client/chart/pine-panel/styles
 */

export const PINE_PANEL_CSS = `
.dsh-invest-pine-panel .dsh-invest-pine-body { padding: 0; }
.dsh-invest-pine-panel {
  --dsh-pine-bg: var(--dsw-alias-bg-base, #fff);
  --dsh-pine-bg-2: var(--dsw-alias-bg-layer-2, #f7f8fa);
  --dsh-pine-ink: var(--dsw-alias-label-primary, #1b1f24);
  --dsh-pine-ink-2: var(--dsw-alias-label-secondary, #5b6470);
  --dsh-pine-muted: var(--dsw-alias-label-tertiary, #8a919b);
  --dsh-pine-line: var(--dsw-alias-border-l1, #e3e6ea);
  --dsh-pine-line-2: var(--dsw-alias-border-l2, #cdd3da);
  --dsh-pine-accent: #2962ff;
  --dsh-pine-up: var(--dsw-alias-state-success-primary, #089981);
  --dsh-pine-down: var(--dsw-alias-state-error-primary, #f23645);
  --dsh-pine-warn: var(--dsw-alias-state-warn-primary, #b26a00);
}
.dsh-invest-pine-root {
  --dsh-pine-bg: var(--dsw-alias-bg-base, #fff);
  --dsh-pine-bg-2: var(--dsw-alias-bg-layer-2, #f7f8fa);
  --dsh-pine-ink: var(--dsw-alias-label-primary, #1b1f24);
  --dsh-pine-ink-2: var(--dsw-alias-label-secondary, #5b6470);
  --dsh-pine-muted: var(--dsw-alias-label-tertiary, #8a919b);
  --dsh-pine-line: var(--dsw-alias-border-l1, #e3e6ea);
  --dsh-pine-line-2: var(--dsw-alias-border-l2, #cdd3da);
  --dsh-pine-accent: #2962ff;
  --dsh-pine-up: var(--dsw-alias-state-success-primary, #089981);
  --dsh-pine-down: var(--dsw-alias-state-error-primary, #f23645);
  --dsh-pine-warn: var(--dsw-alias-state-warn-primary, #b26a00);
  --dsh-pine-drawer-h: 360px;
  display: flex;
  flex-direction: column;
  height: 100%;
  margin: 0;
  min-width: 0;
  overflow: hidden;
  position: relative;
  background: var(--dsh-pine-bg);
  color: var(--dsh-pine-ink);
  font-size: 12px;
  container-type: inline-size;
}
.dsh-invest-pine-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
  height: 40px;
  padding: 4px 6px 0;
  background: var(--dsh-pine-bg);
  box-shadow: inset 0 -1px 0 var(--dsh-pine-line);
  min-width: 0;
}
.dsh-invest-pine-tabscroll {
  display: flex;
  align-items: stretch;
  align-self: stretch;
  gap: 2px;
  flex: 0 1 auto;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}
.dsh-invest-pine-tabscroll::-webkit-scrollbar { display: none; }
.dsh-invest-pine-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  max-width: 180px;
  height: 36px;
  padding: 0 7px 0 8px;
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 7px 7px 0 0;
  background: transparent;
  color: var(--dsh-pine-muted);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
  box-sizing: border-box;
}
.dsh-invest-pine-tab:hover:not(.is-active) {
  background: color-mix(in srgb, var(--dsh-pine-ink) 5%, transparent);
  color: var(--dsh-pine-ink-2);
}
.dsh-invest-pine-tab.is-active {
  color: var(--dsh-pine-ink);
  background: var(--dsh-pine-bg);
  border-color: var(--dsh-pine-line-2);
  border-bottom-color: transparent;
  font-weight: 600;
}
.dsh-invest-pine-tab .icon {
  display: inline-flex;
  width: 12px;
  height: 12px;
  color: var(--dsh-pine-muted);
}
.dsh-invest-pine-tab .icon svg { width: 12px; height: 12px; }
.dsh-invest-pine-tab.is-active .icon { color: var(--dsh-pine-accent); }
.dsh-invest-pine-tab .name { overflow: hidden; text-overflow: ellipsis; }
.dsh-invest-pine-tab .dot { width: 5px; height: 5px; border-radius: 50%; background: var(--dsh-pine-warn); flex: none; }
.dsh-invest-pine-tab .close {
  display: inline-grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsh-pine-muted);
  cursor: pointer;
  padding: 0;
  font-size: 11px;
}
.dsh-invest-pine-tab .close svg { width: 10px; height: 10px; }
.dsh-invest-pine-tab .close:hover { background: var(--dsh-pine-line); color: var(--dsh-pine-ink); }
.dsh-invest-pine-add {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsh-pine-muted);
  cursor: pointer;
  font-size: 16px;
  line-height: 1;
}
.dsh-invest-pine-add:hover { background: var(--dsh-pine-bg-2); color: var(--dsh-pine-ink); }
.dsh-invest-pine-spacer { flex: 1 1 auto; min-width: 0; }
.dsh-invest-pine-run {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  flex: none;
  height: 30px;
  min-width: 58px;
  margin-right: 0;
  padding: 0 12px;
  border: 0;
  border-radius: 7px;
  background: var(--dsh-pine-accent);
  color: #fff;
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.dsh-invest-pine-run:hover { background: #1e53e5; }
.dsh-invest-pine-run:disabled { opacity: .45; cursor: not-allowed; }
.dsh-invest-pine-run svg { width: 12px; height: 12px; }
.dsh-invest-pine-spin { display: inline-flex; align-items: center; justify-content: center; animation: dsh-pine-spin .8s linear infinite; }
@keyframes dsh-pine-spin { to { transform: rotate(360deg); } }
.dsh-invest-pine-editor {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  position: relative;
  background: var(--dsh-pine-bg);
}
.dsh-invest-pine-editor .cm-editor { height: 100%; }
.dsh-invest-pine-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex: none;
  height: 25px;
  padding: 0 8px;
  border-top: 1px solid var(--dsh-pine-line);
  background: var(--dsh-pine-bg);
  color: var(--dsh-pine-muted);
  font: 9px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
  white-space: nowrap;
  overflow: hidden;
}
.dsh-invest-pine-status .right { display: flex; align-items: center; gap: 8px; flex: none; }
.dsh-invest-pine-status .ok { color: var(--dsh-pine-up); }
.dsh-invest-pine-status .bad { color: var(--dsh-pine-down); }
.dsh-invest-pine-status .warn { color: var(--dsh-pine-warn); }

/* 底部抽屉模式下 Vela 把整块面板固定成 50% 高;顶边与标题栏都可拖动改高度。 */
.dsh-invest-pine-panel .dsh-invest-pine-panel-header {
  height: 32px;
  min-height: 32px;
  padding: 0 4px 0 6px;
  gap: 4px;
  background: var(--dsh-pine-bg);
  border-bottom: 0;
  box-shadow: inset 0 -1px 0 var(--dsh-pine-line);
  user-select: none;
}
.dsh-invest-pine-panel-header .vela-panel-title { display: none; }
.dsh-invest-pine-panel-header .vela-panel-header-slot {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  gap: 0;
}
.dsh-invest-pine-panel-header .dsh-invest-pine-tabs {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  padding: 0;
  background: var(--dsh-pine-bg);
  box-shadow: none;
}
.dsh-invest-pine-panel-header .dsh-invest-pine-tabscroll { align-items: flex-end; }
.dsh-invest-pine-panel-header .dsh-invest-pine-tab {
  height: 30px;
  padding: 0 6px 0 7px;
  border-radius: 6px 6px 0 0;
  font-size: 10.5px;
}
.dsh-invest-pine-panel-header .dsh-invest-pine-add {
  width: 22px;
  height: 22px;
  font-size: 14px;
}
.dsh-invest-pine-panel-header .dsh-invest-pine-run {
  height: 24px;
  min-width: 46px;
  margin-right: 0;
  padding: 0 8px;
  font-size: 10px;
  gap: 4px;
}
.dsh-invest-pine-panel-header .dsh-invest-pine-run svg { width: 11px; height: 11px; }
.dsh-invest-pine-panel-header .dsh-invest-pine-tab .icon,
.dsh-invest-pine-panel-header .dsh-invest-pine-tab .icon svg { width: 11px; height: 11px; }
.dsh-invest-pine-panel-header .dsh-invest-pine-tab .close { width: 20px; height: 20px; }
.dsh-invest-pine-panel-header button { cursor: pointer; }
.dsh-invest-pine-panel-resizer {
  all: unset;
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 7px;
  z-index: 9;
  cursor: row-resize;
  touch-action: none;
}
.dsh-invest-pine-panel-resizer::after {
  content: "";
  position: absolute;
  left: 50%;
  top: 2px;
  width: 34px;
  height: 2px;
  margin-left: -17px;
  border-radius: 2px;
  background: var(--dsh-pine-line-2);
  opacity: .7;
}
.dsh-invest-pine-panel-resizer:hover::after,
.dsh-invest-pine-panel-resizer:focus-visible::after { background: var(--dsh-pine-accent); opacity: 1; }
.dsh-invest-pine-panel-resizer:focus-visible { outline: 2px solid var(--dsh-pine-accent); outline-offset: -3px; border-radius: 3px; }
.dsh-invest-pine-resizer {
  flex: none;
  height: 7px;
  width: 100%;
  border: 0;
  border-top: 1px solid var(--dsh-pine-line);
  background: var(--dsh-pine-bg-2);
  cursor: row-resize;
  position: relative;
  padding: 0;
}
.dsh-invest-pine-resizer::after {
  content: "";
  position: absolute;
  left: 50%;
  top: 2px;
  width: 30px;
  height: 2px;
  margin-left: -15px;
  border-radius: 2px;
  background: var(--dsh-pine-line-2);
}
.dsh-invest-pine-resizer:hover::after { background: var(--dsh-pine-accent); }
.dsh-invest-pine-drawer {
  flex: none;
  display: flex;
  flex-direction: column;
  height: var(--dsh-pine-drawer-h);
  min-height: 0;
  overflow: hidden;
  background: var(--dsh-pine-bg);
}
.dsh-invest-pine-drawer.is-closed { height: 36px; }
.dsh-invest-pine-drawer.is-closed .dsh-invest-pine-drawer-body { display: none; }
.dsh-invest-pine-drawer-head {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
  height: 36px;
  padding: 4px 5px 0;
  border-top: 1px solid var(--dsh-pine-line);
  background: var(--dsh-pine-bg);
  box-shadow: inset 0 -1px 0 var(--dsh-pine-line);
  min-width: 0;
  cursor: pointer;
}
.dsh-invest-pine-chevron {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsh-pine-muted);
  cursor: pointer;
  font-size: 12px;
}
.dsh-invest-pine-chevron:hover { color: var(--dsh-pine-ink); background: var(--dsh-pine-line); }
.dsh-invest-pine-chevron svg { transition: transform .18s ease; }
.dsh-invest-pine-dtab {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  align-self: flex-end;
  padding: 0 9px;
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 7px 7px 0 0;
  background: transparent;
  color: var(--dsh-pine-muted);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
  box-sizing: border-box;
}
.dsh-invest-pine-dtab .icon { display: inline-flex; align-items: center; justify-content: center; width: 11px; height: 11px; flex: none; }
.dsh-invest-pine-dtab .label { display: inline-flex; align-items: center; line-height: 1; }
.dsh-invest-pine-dtab svg { display: block; width: 11px; height: 11px; flex: none; }
.dsh-invest-pine-dtab:hover:not(.is-active) {
  background: color-mix(in srgb, var(--dsh-pine-ink) 5%, transparent);
  color: var(--dsh-pine-ink-2);
}
.dsh-invest-pine-dtab.is-active {
  color: var(--dsh-pine-ink);
  background: var(--dsh-pine-bg);
  border-color: var(--dsh-pine-line-2);
  border-bottom-color: transparent;
  font-weight: 600;
}
.dsh-invest-pine-dtab .badge {
  min-width: 13px;
  height: 13px;
  padding: 0 3px;
  border-radius: 7px;
  background: var(--dsh-pine-down);
  color: #fff;
  font: 8px/13px ui-monospace, monospace;
  text-align: center;
}
.dsh-invest-pine-drawer-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.dsh-invest-pine-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
}
.dsh-invest-pine-runview { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.dsh-invest-pine-form { flex: 1 1 auto; min-height: 54px; overflow-y: auto; padding: 9px 10px 6px; scrollbar-width: thin; }
.dsh-invest-pine-form-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 7px; }
.dsh-invest-pine-form-head .t { font-size: 10px; font-weight: 650; color: var(--dsh-pine-ink-2); }
.dsh-invest-pine-form-head .n { font: 8px/1 ui-monospace, monospace; color: var(--dsh-pine-muted); }
.dsh-invest-pine-group { margin-bottom: 8px; }
.dsh-invest-pine-group-title { font: 8px/1.4 ui-monospace, monospace; color: var(--dsh-pine-muted); margin-bottom: 3px; }
.dsh-invest-pine-field { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 27px; }
.dsh-invest-pine-field + .dsh-invest-pine-field { border-top: 1px dashed var(--dsh-pine-line); }
.dsh-invest-pine-field .label { font-size: 10px; color: var(--dsh-pine-ink-2); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-pine-field .control { flex: 0 1 150px; min-width: 76px; display: flex; justify-content: flex-end; }
.dsh-invest-pine-inline { display: flex; gap: 6px; padding: 3px 0; border-top: 1px dashed var(--dsh-pine-line); }
.dsh-invest-pine-inline .dsh-invest-pine-field { flex: 1 1 0; min-width: 0; min-height: 0; padding: 0; border-top: 0; flex-direction: column; align-items: stretch; gap: 2px; }
.dsh-invest-pine-inline .dsh-invest-pine-field .control { flex: 1 1 auto; min-width: 0; justify-content: stretch; }
.dsh-invest-pine-inline .dsh-invest-pine-field .label { font-size: 9px; }
.dsh-invest-pine-input,
.dsh-invest-pine-select {
  width: 100%;
  height: 23px;
  min-width: 0;
  border: 1px solid var(--dsh-pine-line);
  border-radius: 5px;
  background: var(--dsh-pine-bg);
  color: var(--dsh-pine-ink);
  font: 10px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
  padding: 0 6px;
  outline: none;
}
.dsh-invest-pine-input:focus,
.dsh-invest-pine-select:focus { border-color: var(--dsh-pine-accent); }
.dsh-invest-pine-color { width: 40px; height: 23px; border: 1px solid var(--dsh-pine-line); border-radius: 5px; background: var(--dsh-pine-bg); padding: 1px; }
.dsh-invest-pine-switch { display: inline-flex; align-items: center; gap: 5px; font: 9px/1 ui-monospace, monospace; color: var(--dsh-pine-muted); }
.dsh-invest-pine-switch input { accent-color: var(--dsh-pine-accent); }
.dsh-invest-pine-empty { padding: 18px 12px; text-align: center; color: var(--dsh-pine-muted); font-size: 11px; line-height: 1.7; }
.dsh-invest-pine-range { margin: 2px 0 8px; padding-top: 7px; border-top: 1px dashed var(--dsh-pine-line); }
.dsh-invest-pine-range-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px; }
.dsh-invest-pine-range-head .t { font-size: 10px; font-weight: 650; color: var(--dsh-pine-ink-2); }
.dsh-invest-pine-range-presets { display: flex; gap: 3px; margin-bottom: 4px; }
.dsh-invest-pine-range-presets button {
  height: 20px;
  padding: 0 6px;
  border: 1px solid var(--dsh-pine-line);
  border-radius: 5px;
  background: transparent;
  color: var(--dsh-pine-muted);
  font: inherit;
  font-size: 9px;
  cursor: pointer;
}
.dsh-invest-pine-range-presets button:hover { border-color: var(--dsh-pine-line-2); color: var(--dsh-pine-ink-2); }
.dsh-invest-pine-range-presets button.is-active {
  border-color: var(--dsh-pine-accent);
  background: color-mix(in srgb, var(--dsh-pine-accent) 10%, transparent);
  color: var(--dsh-pine-accent);
}
.dsh-invest-pine-range-dates { display: flex; align-items: center; gap: 4px; }
.dsh-invest-pine-range-dates .dsh-invest-pine-input { flex: 1 1 0; min-width: 0; }
.dsh-invest-pine-range-dates .sep { flex: none; color: var(--dsh-pine-muted); font-size: 9px; }
.dsh-invest-pine-range-error { margin-top: 3px; color: var(--dsh-pine-down); font-size: 9px; }
.dsh-invest-pine-run-action { flex: none; padding: 6px 10px 7px; border-top: 1px solid var(--dsh-pine-line); display: flex; justify-content: center; }
.dsh-invest-pine-runbtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 142px;
  height: 31px;
  border: 0;
  border-radius: 7px;
  background: var(--dsh-pine-accent);
  color: #fff;
  font: inherit;
  font-size: 11px;
  font-weight: 650;
  cursor: pointer;
}
.dsh-invest-pine-runbtn:disabled { opacity: .45; cursor: not-allowed; }
.dsh-invest-pine-runbtn svg { width: 12px; height: 12px; }
.dsh-invest-pine-history { flex: 0 0 34%; height: auto; min-height: 96px; display: flex; flex-direction: column; border-top: 1px solid var(--dsh-pine-line); background: var(--dsh-pine-bg); }
.dsh-invest-pine-history-head { display: flex; align-items: center; gap: 5px; padding: 6px 10px 5px; border-bottom: 1px solid var(--dsh-pine-line); }
.dsh-invest-pine-history-head .t { font-size: 10px; font-weight: 650; }
.dsh-invest-pine-history-head .n { font: 8px/1 ui-monospace, monospace; color: var(--dsh-pine-muted); }
.dsh-invest-pine-history-head .hint { margin-left: auto; font: 8px/1 ui-monospace, monospace; color: var(--dsh-pine-muted); }
.dsh-invest-pine-history-scope { display: inline-flex; margin-left: auto; border: 1px solid var(--dsh-pine-line); border-radius: 5px; overflow: hidden; }
.dsh-invest-pine-history-scope-btn {
  height: 17px;
  padding: 0 5px;
  border: 0;
  background: transparent;
  color: var(--dsh-pine-muted);
  font: inherit;
  font-size: 8px;
  cursor: pointer;
}
.dsh-invest-pine-history-scope-btn + .dsh-invest-pine-history-scope-btn { border-left: 1px solid var(--dsh-pine-line); }
.dsh-invest-pine-history-scope-btn.is-active { background: color-mix(in srgb, var(--dsh-pine-ink) 8%, transparent); color: var(--dsh-pine-ink); font-weight: 600; }
.dsh-invest-pine-history-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
.dsh-invest-pine-hrow {
  display: grid;
  grid-template-columns: 55px minmax(0,1fr) 47px 46px 14px;
  gap: 6px;
  align-items: center;
  width: 100%;
  padding: 5px 8px;
  border: 0;
  border-bottom: 1px solid var(--dsh-pine-line);
  background: transparent;
  color: var(--dsh-pine-ink-2);
  font: 9px/1.35 ui-monospace, monospace;
  text-align: left;
  cursor: pointer;
}
.dsh-invest-pine-hrow:hover { background: var(--dsh-pine-bg-2); }
.dsh-invest-pine-hrow.is-latest { background: color-mix(in srgb, var(--dsh-pine-accent) 7%, transparent); }
.dsh-invest-pine-hrow .date { display: flex; flex-direction: column; color: var(--dsh-pine-muted); font-size: 8px; }
.dsh-invest-pine-hrow .ret { font-weight: 650; color: var(--dsh-pine-up); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-pine-hrow .ret.down { color: var(--dsh-pine-down); }
.dsh-invest-pine-hrow .dd { color: var(--dsh-pine-down); text-align: right; }
.dsh-invest-pine-hrow .trades { color: var(--dsh-pine-muted); text-align: right; }
.dsh-invest-pine-hrow .go { color: var(--dsh-pine-muted); text-align: right; }
.dsh-invest-pine-hrow.is-indicator { grid-template-columns: 55px minmax(0,1fr) 48px 14px; }
.dsh-invest-pine-log { padding: 8px 10px; display: flex; flex-direction: column; gap: 5px; }
.dsh-invest-pine-log-row { display: grid; grid-template-columns: 58px 40px minmax(0,1fr); gap: 6px; font: 9px/1.5 ui-monospace, monospace; color: var(--dsh-pine-ink-2); }
.dsh-invest-pine-log-row .time { color: var(--dsh-pine-muted); }
.dsh-invest-pine-log-row .src { color: var(--dsh-pine-accent); overflow: hidden; text-overflow: ellipsis; }
.dsh-invest-pine-log-row .text { overflow-wrap: anywhere; }
.dsh-invest-pine-log-row.is-warn .text { color: var(--dsh-pine-warn); }
.dsh-invest-pine-log-row.is-error .text { color: var(--dsh-pine-down); }
.dsh-invest-pine-diag { padding: 8px 10px; display: flex; flex-direction: column; gap: 7px; }
.dsh-invest-pine-diag-row { border: 1px solid var(--dsh-pine-line); border-left: 2px solid var(--dsh-pine-down); border-radius: 6px; padding: 7px 8px; background: var(--dsh-pine-bg-2); }
.dsh-invest-pine-diag-row.is-warn { border-left-color: var(--dsh-pine-warn); }
.dsh-invest-pine-diag-row .head { display: flex; gap: 6px; align-items: center; font: 9px/1.4 ui-monospace, monospace; color: var(--dsh-pine-ink-2); }
.dsh-invest-pine-diag-row .line { color: var(--dsh-pine-accent); cursor: pointer; border: 0; background: transparent; padding: 0; font: inherit; text-decoration: underline; }
.dsh-invest-pine-diag-row .msg { margin-top: 3px; font-size: 10px; line-height: 1.55; color: var(--dsh-pine-ink); overflow-wrap: anywhere; }
.dsh-invest-pine-result { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.dsh-invest-pine-result-top { display: flex; align-items: center; gap: 6px; flex: none; padding: 5px 8px; border-bottom: 1px solid var(--dsh-pine-line); min-width: 0; }
.dsh-invest-pine-back { display: inline-flex; align-items: center; gap: 3px; flex: none; height: 23px; border: 0; border-radius: 5px; background: transparent; color: var(--dsh-pine-accent); font: 10px/1 inherit; cursor: pointer; padding: 0 5px; }
.dsh-invest-pine-back:hover { background: var(--dsh-pine-bg-2); }
.dsh-invest-pine-result-title { font-size: 11px; font-weight: 650; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-pine-result-meta { font: 8px/1.3 ui-monospace, monospace; color: var(--dsh-pine-muted); white-space: nowrap; }
.dsh-invest-pine-result-tabs { display: flex; flex: none; gap: 1px; padding: 0 6px; border-bottom: 1px solid var(--dsh-pine-line); overflow-x: auto; scrollbar-width: none; }
.dsh-invest-pine-result-tabs::-webkit-scrollbar { display: none; }
.dsh-invest-pine-rtab { flex: none; height: 28px; padding: 0 7px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--dsh-pine-muted); font: inherit; font-size: 10px; cursor: pointer; }
.dsh-invest-pine-rtab.is-active { color: var(--dsh-pine-accent); border-bottom-color: var(--dsh-pine-accent); }
.dsh-invest-pine-result-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 8px; scrollbar-width: thin; }
.dsh-invest-pine-stats { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); border: 1px solid var(--dsh-pine-line); border-radius: 7px; overflow: hidden; background: var(--dsh-pine-bg); }
.dsh-invest-pine-stat { min-width: 0; padding: 5px 6px; border-right: 1px solid var(--dsh-pine-line); border-bottom: 1px solid var(--dsh-pine-line); }
.dsh-invest-pine-stat:nth-child(4n) { border-right: 0; }
.dsh-invest-pine-stat:nth-last-child(-n+4) { border-bottom: 0; }
.dsh-invest-pine-stat .k { font-size: 8px; color: var(--dsh-pine-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsh-invest-pine-stat .v { margin-top: 2px; font: 9.5px/1.3 ui-monospace, monospace; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsh-invest-pine-stat .v.up { color: var(--dsh-pine-up); }
.dsh-invest-pine-stat .v.down { color: var(--dsh-pine-down); }
.dsh-invest-pine-stats.is-four { grid-template-columns: repeat(4, minmax(0,1fr)); }
.dsh-invest-pine-stats.is-four .dsh-invest-pine-stat:nth-child(4n) { border-right: 0; }
.dsh-invest-pine-card { border: 1px solid var(--dsh-pine-line); border-radius: 7px; margin-top: 8px; background: var(--dsh-pine-bg); overflow: hidden; }
.dsh-invest-pine-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 8px; border-bottom: 1px solid var(--dsh-pine-line); }
.dsh-invest-pine-card-head .t { font-size: 10px; font-weight: 650; }
.dsh-invest-pine-card-head .s { font: 8px/1.3 ui-monospace, monospace; color: var(--dsh-pine-muted); }
.dsh-invest-pine-chart { display: block; width: 100%; height: 112px; overflow: visible; }
.dsh-invest-pine-chart.tall { height: 170px; }
.dsh-invest-pine-chart.dd { height: 72px; }
.dsh-invest-pine-legend { display: flex; gap: 8px; padding: 5px 8px 0; font: 8px/1.4 ui-monospace, monospace; color: var(--dsh-pine-muted); flex-wrap: wrap; }
.dsh-invest-pine-legend .dot { display: inline-block; width: 6px; height: 2px; vertical-align: middle; margin-right: 3px; }
.dsh-invest-pine-heatmap { display: grid; grid-template-columns: repeat(6, minmax(0,1fr)); gap: 2px; padding: 6px 7px 7px; }
.dsh-invest-pine-heat { min-width: 0; border-radius: 3px; padding: 3px 2px; text-align: center; font: 7.5px/1.25 ui-monospace, monospace; color: var(--dsh-pine-ink); }
.dsh-invest-pine-heat .m { display: block; color: var(--dsh-pine-muted); font-size: 7px; }
.dsh-invest-pine-bars { display: flex; align-items: flex-end; gap: 4px; height: 62px; padding: 5px 8px 0; }
.dsh-invest-pine-bar { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 2px; height: 100%; }
.dsh-invest-pine-bar .bar { width: 100%; min-height: 2px; border-radius: 2px 2px 0 0; background: var(--dsh-pine-accent); opacity: .75; }
.dsh-invest-pine-bar .n { font: 7px/1 ui-monospace, monospace; color: var(--dsh-pine-muted); }
.dsh-invest-pine-bar .l { font: 7px/1.2 ui-monospace, monospace; color: var(--dsh-pine-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.dsh-invest-pine-trade { width: 100%; border-collapse: collapse; font: 8.5px/1.4 ui-monospace, monospace; }
.dsh-invest-pine-trade th { text-align: left; color: var(--dsh-pine-muted); font-weight: 500; padding: 5px 5px; border-bottom: 1px solid var(--dsh-pine-line); white-space: nowrap; }
.dsh-invest-pine-trade td { padding: 4px 5px; border-bottom: 1px solid var(--dsh-pine-line); color: var(--dsh-pine-ink-2); white-space: nowrap; }
.dsh-invest-pine-trade tr:last-child td { border-bottom: 0; }
.dsh-invest-pine-trade .up { color: var(--dsh-pine-up); }
.dsh-invest-pine-trade .down { color: var(--dsh-pine-down); }
.dsh-invest-pine-settings { display: grid; grid-template-columns: 1fr; gap: 6px; }
.dsh-invest-pine-settings .row { display: flex; justify-content: space-between; gap: 8px; border-bottom: 1px solid var(--dsh-pine-line); padding: 5px 2px; font-size: 10px; }
.dsh-invest-pine-settings .k { color: var(--dsh-pine-muted); }
.dsh-invest-pine-settings .v { font-family: ui-monospace, monospace; text-align: right; overflow-wrap: anywhere; }
.dsh-invest-pine-error-text { padding: 10px; color: var(--dsh-pine-down); font-size: 10px; line-height: 1.6; }
.dsh-invest-pine-loading { padding: 18px 10px; color: var(--dsh-pine-muted); font-size: 10px; text-align: center; }
.dsh-invest-pine-confirm {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 24px 12px 12px;
  background: color-mix(in srgb, var(--dsh-pine-ink) 18%, transparent);
}
.dsh-invest-pine-confirm-card {
  width: min(320px, 100%);
  border: 1px solid var(--dsh-pine-line-2);
  border-radius: 9px;
  background: var(--dsh-pine-bg);
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.22);
  padding: 12px;
}
.dsh-invest-pine-confirm-title { margin: 0; font-size: 12px; font-weight: 650; }
.dsh-invest-pine-confirm-text { margin: 6px 0 0; font-size: 11px; line-height: 1.55; color: var(--dsh-pine-ink-2); overflow-wrap: anywhere; }
.dsh-invest-pine-confirm-actions { display: flex; justify-content: flex-end; gap: 6px; margin-top: 12px; }
.dsh-invest-pine-confirm-btn {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--dsh-pine-line-2);
  border-radius: 6px;
  background: transparent;
  color: var(--dsh-pine-ink);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.dsh-invest-pine-confirm-btn:hover { background: var(--dsh-pine-bg-2); }
.dsh-invest-pine-confirm-btn.is-danger { border-color: transparent; background: var(--dsh-pine-down); color: #fff; }
.dsh-invest-pine-confirm-btn.is-danger:hover { filter: brightness(1.06); }
@container (min-width: 560px) {
  .dsh-invest-pine-result-overview {
    display: grid;
    grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
    gap: 8px;
    align-items: start;
  }
  .dsh-invest-pine-result-overview > .dsh-invest-pine-stats { grid-column: 1 / -1; }
  .dsh-invest-pine-result-overview > .dsh-invest-pine-card { margin-top: 0; }
  .dsh-invest-pine-stats { grid-template-columns: repeat(8, minmax(0,1fr)); }
  .dsh-invest-pine-stat:nth-child(4n) { border-right: 1px solid var(--dsh-pine-line); }
  .dsh-invest-pine-stat:nth-child(8n) { border-right: 0; }
  .dsh-invest-pine-stat:nth-last-child(-n+8) { border-bottom: 0; }
}
@container (max-width: 430px) {
  .dsh-invest-pine-stats { grid-template-columns: repeat(2, minmax(0,1fr)); }
  .dsh-invest-pine-stat:nth-child(4n) { border-right: 1px solid var(--dsh-pine-line); }
  .dsh-invest-pine-stat:nth-child(2n) { border-right: 0; }
  .dsh-invest-pine-stat:nth-last-child(-n+4) { border-bottom: 1px solid var(--dsh-pine-line); }
  .dsh-invest-pine-stat:nth-last-child(-n+2) { border-bottom: 0; }
}
@container (max-width: 370px) {
  .dsh-invest-pine-tab { max-width: 130px; }
  .dsh-invest-pine-hrow { grid-template-columns: 48px minmax(0,1fr) 40px 14px; }
  .dsh-invest-pine-hrow .trades { display: none; }
  .dsh-invest-pine-dtab { padding: 0 5px; }
}
@container (max-width: 300px) {
  .dsh-invest-pine-dtab .label { display: none; }
  .dsh-invest-pine-hrow { grid-template-columns: 46px minmax(0,1fr) 14px; }
  .dsh-invest-pine-hrow .dd { display: none; }
}
`;
