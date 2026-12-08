// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
export const ACTION_UI_CSS = `
.dsh-invest-executor-action-thread { display: grid; gap: 8px; }
.dsh-invest-executor-action-card,
.dsh-invest-executor-action-approval-thread,
.dsh-invest-executor-action-approval-panel,
.dsh-invest-executor-action-reconcile-thread {
  --act-panel: var(--dsw-alias-bg-layer-1, #141922);
  --act-panel-2: var(--dsw-alias-bg-layer-2, #191f29);
  --act-line: var(--dsw-alias-border-l2, #242c37);
  --act-line-2: var(--dsw-alias-border-l3, #303947);
  --act-text: var(--dsw-alias-label-primary, #e9eef7);
  --act-muted: var(--dsw-alias-label-secondary, #9aa7b8);
  --act-dim: var(--dsw-alias-label-tertiary, #687587);
  --act-green: var(--dsw-alias-state-success-primary, #0ecb81);
  --act-red: var(--dsw-alias-state-error-primary, #f6465d);
  --act-amber: var(--dsw-alias-state-warn-primary, #f0b90b);
  --act-blue: var(--dsw-alias-state-business-primary, #5b9cff);
  --act-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --act-radius-xl: var(--dsw-radius-xl, 20px);
  min-width: 0;
  padding: 9px 10px;
  border: 1px solid var(--act-line);
  border-radius: 9px;
  background: var(--act-panel);
  color: var(--act-text);
  font-size: 11.5px;
}
.dsh-invest-executor-action-card,
.dsh-invest-executor-action-approval-thread { display: grid; gap: 5px; }
.dsh-invest-executor-action-head,
.dsh-invest-executor-action-approval-head,
.dsh-invest-executor-action-reconcile-head { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.dsh-invest-executor-action-actor {
  padding: 0 5px;
  border: 1px solid var(--act-line);
  border-radius: 4px;
  background: var(--act-panel-2);
  color: var(--act-dim);
  font-family: var(--act-mono);
  font-size: 8.5px;
  line-height: 16px;
}
.dsh-invest-executor-action-title { margin: 0; color: var(--act-text); font-size: 12px; font-weight: 600; }
.dsh-invest-executor-action-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 17px;
  padding: 0 6px;
  border: 1px solid var(--act-line);
  border-radius: 999px;
  background: var(--act-panel);
  color: var(--act-muted);
  font-size: 9px;
  font-weight: 600;
  white-space: nowrap;
}
.dsh-invest-executor-action-head .dsh-invest-executor-action-pill { margin-left: auto; }
.dsh-invest-executor-action-target,
.dsh-invest-executor-action-meta { margin: 0; color: var(--act-dim); font-family: var(--act-mono); font-size: 9px; line-height: 1.45; }
.dsh-invest-executor-action-reason { margin: 0; color: var(--act-amber); font-size: 10.5px; line-height: 1.5; }
.dsh-invest-executor-action-code {
  display: inline-block;
  margin-top: 3px;
  padding: 1px 5px;
  border: 1px solid var(--act-line);
  border-radius: 4px;
  background: var(--act-panel-2);
  color: var(--act-muted);
  font-family: var(--act-mono);
  font-size: 9.5px;
}
.dsh-invest-executor-action-details { margin-top: 2px; }
.dsh-invest-executor-action-details > summary {
  color: var(--act-dim);
  font-size: 9.5px;
  cursor: pointer;
  list-style: none;
  padding: 2px 0;
}
.dsh-invest-executor-action-details > summary::-webkit-details-marker { display: none; }
.dsh-invest-executor-action-details > summary::before { content: "›"; display: inline-block; margin-right: 4px; transition: transform .15s; }
.dsh-invest-executor-action-details[open] > summary::before { transform: rotate(90deg); }
.dsh-invest-executor-action-button {
  min-height: 28px;
  padding: 4px 10px;
  border: 1px solid var(--act-line);
  border-radius: 7px;
  background: transparent;
  color: var(--act-muted);
  font-size: 10.5px;
  white-space: nowrap;
}
.dsh-invest-executor-action-button:hover { border-color: var(--act-line-2); color: var(--act-text); }
.dsh-invest-executor-action-button:disabled { opacity: .45; cursor: not-allowed; }
.dsh-invest-executor-action-button-primary {
  border-color: color-mix(in srgb, var(--act-green) 32%, var(--act-line));
  background: color-mix(in srgb, var(--act-green) 12%, var(--act-panel));
  color: var(--act-green);
  font-weight: 650;
}
.dsh-invest-executor-action-approval-panel:focus,
.dsh-invest-executor-action-approval-panel:focus-visible { outline: none; }
.dsh-invest-executor-action-approval-panel {
  display: grid;
  gap: 7px;
  border-color: color-mix(in srgb, var(--act-amber) 30%, var(--act-line));
  background: color-mix(in srgb, var(--act-amber) 6%, var(--act-panel));
}
.dsh-invest-executor-action-approval-title { color: var(--act-text); font-size: 12px; font-weight: 600; }
.dsh-invest-executor-action-warning-dot {
  width: 7px;
  height: 7px;
  flex: 0 0 auto;
  border-radius: 999px;
  background: var(--act-amber);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--act-amber) 16%, transparent);
}
.dsh-invest-executor-action-approval-grid {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 3px 12px;
  font-size: 10.5px;
}
.dsh-invest-executor-action-approval-grid > span { color: var(--act-dim); font-family: var(--act-mono); font-size: 9px; }
.dsh-invest-executor-action-approval-grid > b {
  color: var(--act-muted);
  font-family: var(--act-mono);
  font-size: 10px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-invest-executor-action-approval-reason { margin: 0; color: var(--act-muted); font-size: 10.5px; line-height: 1.55; }
.dsh-invest-executor-action-approval-result { margin: 0; color: var(--act-muted); font-size: 10px; }
.dsh-invest-executor-action-approval-timeout {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 3px 6px;
  padding-top: 6px;
  border-top: 1px solid color-mix(in srgb, var(--act-amber) 16%, var(--act-line));
  color: var(--act-dim);
  font-size: 9px;
}
.dsh-invest-executor-action-approval-timeout b { color: var(--act-amber); font-family: var(--act-mono); font-size: 9.5px; font-weight: 560; }
.dsh-invest-executor-action-sep { color: var(--act-line-2); }
.dsh-invest-executor-action-timeout-now {
  margin-left: auto;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--act-dim);
  font-size: 8.5px;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.dsh-invest-executor-action-timeout-now:hover { color: var(--act-text); }
.dsh-invest-executor-action-approval-policy { display: flex; flex-wrap: wrap; gap: 3px; }
.dsh-invest-executor-action-approval-policy button {
  height: 20px;
  padding: 0 6px;
  border: 1px solid var(--act-line);
  border-radius: 5px;
  background: var(--act-panel);
  color: var(--act-dim);
  font-size: 8.5px;
}
.dsh-invest-executor-action-approval-policy button:hover { color: var(--act-muted); }
.dsh-invest-executor-action-approval-policy button[aria-pressed="true"] {
  border-color: color-mix(in srgb, var(--act-amber) 28%, var(--act-line));
  background: color-mix(in srgb, var(--act-amber) 7%, var(--act-panel));
  color: var(--act-amber);
}
.dsh-invest-executor-action-approval-policy button:disabled { opacity: .7; cursor: default; }
.dsh-invest-executor-action-approval-body { display: grid; gap: 7px; min-width: 0; }
.dsh-invest-executor-action-approval-panel[data-approval-variant="composer"] {
  padding: 12px 14px;
  border-radius: var(--act-radius-xl);
}
.dsh-invest-executor-action-approval-panel[data-approval-variant="composer"] .dsh-invest-executor-action-approval-head {
  margin: -12px -14px 0;
  padding: 10px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--act-amber) 22%, var(--act-line));
  border-radius: var(--act-radius-xl) var(--act-radius-xl) 0 0;
  background: color-mix(in srgb, var(--act-amber) 10%, var(--act-panel));
}
.dsh-invest-executor-action-approval-panel[data-approval-variant="composer"] .dsh-invest-executor-action-approval-body {
  max-height: min(42vh, 360px);
  overflow-y: auto;
  padding-right: 2px;
}
.dsh-invest-executor-action-approval-panel[data-approval-variant="composer"] .dsh-invest-executor-action-approval-title { font-size: 13px; }
.dsh-invest-executor-action-approval-panel[data-approval-variant="composer"] .dsh-invest-executor-action-approval-grid { font-size: 11px; gap: 4px 14px; }
.dsh-invest-executor-action-approval-panel[data-approval-variant="composer"] .dsh-invest-executor-action-approval-grid > span { font-size: 10px; }
.dsh-invest-executor-action-approval-panel[data-approval-variant="composer"] .dsh-invest-executor-action-approval-grid > b { font-size: 11.5px; }
.dsh-invest-executor-action-approval-panel[data-approval-variant="composer"] .dsh-invest-executor-action-approval-reason { font-size: 12px; }
.dsh-invest-executor-action-approval-panel[data-approval-variant="composer"] .dsh-invest-executor-action-approval-timeout { font-size: 10px; }
.dsh-invest-executor-action-approval-panel[data-approval-variant="composer"] .dsh-invest-executor-action-approval-actions { padding-top: 4px; }
.dsh-invest-executor-action-approval-panel[data-approval-variant="composer"] .dsh-invest-executor-action-approval-actions .dsh-invest-executor-action-button {
  height: 28px;
  padding: 0 12px;
  font-size: 11.5px;
}
.dsh-invest-executor-action-approval-queue { margin-left: auto; color: var(--act-dim); font-variant-numeric: tabular-nums; }
.dsh-invest-executor-action-approval-settings { border-top: 1px solid var(--act-line); padding-top: 7px; }
.dsh-invest-executor-action-approval-settings > summary { color: var(--act-dim); cursor: pointer; font-size: 10px; }
.dsh-invest-executor-action-approval-error { margin: 0; color: var(--act-red); font-size: 10.5px; line-height: 1.5; }
.dsh-invest-executor-action-approval-actions { display: flex; gap: 6px; justify-content: flex-end; }
.dsh-invest-executor-action-approval-thread-head { display: flex; align-items: baseline; gap: 7px; flex-wrap: wrap; }
.dsh-invest-executor-action-approval-order {
  color: var(--act-text);
  font-family: var(--act-mono);
  font-size: 10.5px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-invest-executor-action-approval-meta { margin: 0; color: var(--act-dim); font-family: var(--act-mono); font-size: 9px; }
.dsh-invest-executor-action-approval-detail { display: grid; gap: 3px; margin-top: 4px; }
.dsh-invest-executor-action-approval-policy-line { margin: 0; color: var(--act-dim); font-size: 9px; }
.dsh-invest-executor-action-approval-decision { margin: 0; color: var(--act-muted); font-size: 9.5px; }
.dsh-invest-executor-action-approval-thread[data-outcome="approved"] { border-color: color-mix(in srgb, var(--act-green) 30%, var(--act-line)); }
.dsh-invest-executor-action-approval-thread[data-outcome="rejected"] { border-color: color-mix(in srgb, var(--act-red) 30%, var(--act-line)); }
.dsh-invest-executor-action-approval-thread[data-outcome="approved"] .dsh-invest-executor-action-pill { color: var(--act-green); border-color: color-mix(in srgb, var(--act-green) 25%, var(--act-line)); }
.dsh-invest-executor-action-approval-thread[data-outcome="rejected"] .dsh-invest-executor-action-pill { color: var(--act-red); border-color: color-mix(in srgb, var(--act-red) 25%, var(--act-line)); }
.dsh-invest-executor-action-reconcile-thread { display: grid; gap: 6px; }
.dsh-invest-executor-action-warn { color: var(--act-amber); font-size: 9.5px; }
.dsh-invest-executor-action-diff { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.dsh-invest-executor-action-diff caption { padding-bottom: 4px; color: var(--act-dim); font-family: var(--act-mono); font-size: 9px; text-align: left; }
.dsh-invest-executor-action-diff th,
.dsh-invest-executor-action-diff td { padding: 4px 6px; border-bottom: 1px solid var(--act-line); text-align: left; font-size: 10px; }
.dsh-invest-executor-action-diff th { color: var(--act-dim); font-weight: 600; font-size: 9px; }
.dsh-invest-executor-action-diff td { color: var(--act-muted); font-family: var(--act-mono); }
.dsh-invest-executor-action-approval-order-card { grid-column: 1 / -1; min-width: 0; }
.dsh-invest-executor-action-approval-thread .dsh-invest-executor-action-approval-order-card { margin-top: 5px; }
`;

const injected = new WeakSet<Document>();

export function ensureActionUiStyles(doc: Document = document): () => void {
  if (injected.has(doc)) return () => undefined;
  injected.add(doc);
  const style = doc.createElement('style');
  style.setAttribute('data-dsh-invest-executor', 'action-ui');
  style.textContent = ACTION_UI_CSS;
  doc.head.appendChild(style);
  return () => { style.remove(); injected.delete(doc); };
}
