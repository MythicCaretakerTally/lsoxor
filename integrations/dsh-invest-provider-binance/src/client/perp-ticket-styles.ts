/**
 * Binance 永续票据的样式表。
 *
 * 与 provider 卡片一样按 `Document` 注入一次。风格按币安合约页：浅灰无边框卡片、
 * 大圆角、黑色主文字、灰标签；绿色多头/买盘、红色空头/卖盘。
 *
 * 顶层选择器一律以 `.dsh-invest-binance-perp` 开头，颜色只读宿主令牌并带 fallback。
 * 根节点自己就是容器，窄 dock 里盘口落到表单下面。
 *
 * @module dsh-invest-provider-binance/client/perp-ticket-styles
 */

export const BINANCE_PERP_CSS = `
.dsh-invest-binance-perp {
  --bp-bg: var(--dsw-alias-bg-base, #0f1319);
  --bp-panel: var(--dsw-alias-bg-layer-1, #141922);
  --bp-card: color-mix(in srgb, var(--dsw-alias-label-primary, #e9eef7) 6%, var(--bp-panel));
  --bp-card-strong: color-mix(in srgb, var(--dsw-alias-label-primary, #e9eef7) 12%, var(--bp-panel));
  --bp-line: var(--dsw-alias-border-l2, #242c37);
  --bp-line-2: var(--dsw-alias-border-l3, #303947);
  --bp-text: var(--dsw-alias-label-primary, #e9eef7);
  --bp-muted: var(--dsw-alias-label-secondary, #9aa7b8);
  --bp-dim: var(--dsw-alias-label-tertiary, #687587);
  --bp-green: var(--dsw-alias-state-success-primary, #0ecb81);
  --bp-red: var(--dsw-alias-state-error-primary, #f6465d);
  --bp-amber: var(--dsw-alias-state-warn-primary, #f0b90b);
  --bp-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  /* 共享 OrderBook 的变量定义在 dsh-invest-ticket 上；这张票据的根是另一个类。 */
  --tk-bg: var(--bp-panel);
  --tk-bg-2: var(--bp-card);
  --tk-bg-3: var(--bp-card-strong);
  --tk-line: var(--bp-line);
  --tk-line-2: var(--bp-line-2);
  --tk-text: var(--bp-text);
  --tk-muted: var(--bp-muted);
  --tk-dim: var(--bp-dim);
  --tk-green: var(--bp-green);
  --tk-red: var(--bp-red);
  --tk-amber: var(--bp-amber);
  --tk-mono: var(--bp-mono);
  container-type: inline-size;
  min-width: 0;
  color: var(--bp-text);
  font-size: 12.5px;
  line-height: 1.3;
}
.dsh-invest-binance-perp *,
.dsh-invest-binance-perp *::before,
.dsh-invest-binance-perp *::after { box-sizing: border-box; }
.dsh-invest-binance-perp button,
.dsh-invest-binance-perp input,
.dsh-invest-binance-perp select { font: inherit; color: inherit; }
.dsh-invest-binance-perp button { cursor: pointer; }
.dsh-invest-binance-perp-head { display: grid; gap: 1px; min-width: 0; }
.dsh-invest-binance-perp-symbol { display: flex; align-items: stretch; gap: 7px; min-width: 0; }
.dsh-invest-binance-perp-symbol-main {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 2px 0 0;
  border: 0;
  background: transparent;
  color: var(--bp-text);
  text-align: left;
}
.dsh-invest-binance-perp-symbol-main:disabled { cursor: progress; opacity: .7; }
.dsh-invest-binance-perp-mark {
  width: 22px;
  height: 22px;
  flex: 0 0 22px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  background: color-mix(in srgb, var(--bp-amber) 16%, var(--bp-panel));
  color: var(--bp-amber);
  font-size: 11px;
  font-weight: 700;
}
.dsh-invest-binance-perp-symbol-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--bp-text);
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -.02em;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-binance-perp-badge {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--bp-card);
  color: var(--bp-muted);
  font-size: 10px;
  line-height: 1.6;
}
.dsh-invest-binance-perp-chevron { flex: 0 0 auto; width: 12px; height: 12px; color: var(--bp-text); }
.dsh-invest-binance-perp-symbol-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 26px;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--bp-text);
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -.02em;
  appearance: none;
}
.dsh-invest-binance-perp-symbol-input option { background: var(--bp-panel); color: var(--bp-text); }
.dsh-invest-binance-perp-open {
  width: 30px;
  height: 30px;
  flex: 0 0 30px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: var(--bp-card);
  color: var(--bp-muted);
}
.dsh-invest-binance-perp-open:hover:not(:disabled) { color: var(--bp-text); }
.dsh-invest-binance-perp-open:disabled { opacity: .5; cursor: default; }
.dsh-invest-binance-perp-open svg { width: 15px; height: 15px; }
.dsh-invest-binance-perp-sub { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; color: var(--bp-dim); font-size: 11.5px; line-height: 1.2; }
.dsh-invest-binance-perp-change { font-family: var(--bp-mono); font-size: 12px; font-weight: 600; }
.dsh-invest-binance-perp-change[data-tone="up"] { color: var(--dsh-invest-up, var(--bp-green)); }
.dsh-invest-binance-perp-change[data-tone="down"] { color: var(--dsh-invest-down, var(--bp-red)); }
.dsh-invest-binance-perp-change i { color: var(--bp-dim); font-family: inherit; font-size: 11px; font-style: normal; font-weight: 400; }
.dsh-invest-binance-perp-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(172px, 1fr);
  align-items: stretch;
  gap: 10px;
  min-width: 0;
  margin-top: 4px;
}
.dsh-invest-binance-perp[data-book="none"] .dsh-invest-binance-perp-layout { grid-template-columns: minmax(0, 1fr); }
.dsh-invest-binance-perp-form { display: grid; align-content: space-between; gap: 3px; min-width: 0; height: 100%; }
.dsh-invest-binance-perp-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
  padding: 2px;
  border-radius: 9px;
  background: var(--bp-card);
}
.dsh-invest-binance-perp-tab {
  height: 22px;
  padding: 2px 0 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--bp-dim);
  font-size: 14.5px;
  font-weight: 600;
  line-height: 1;
}
.dsh-invest-binance-perp-tab[aria-pressed="true"] { background: var(--bp-card-strong); color: var(--bp-text); }
.dsh-invest-binance-perp-chips { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; }
.dsh-invest-binance-perp .dsh-invest-binance-perp-chip {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  min-width: 0;
  padding: 3px 0 0;
  border: 0;
  border-radius: 8px;
  background: var(--bp-card);
  color: var(--bp-text);
  font-size: 15px;
  font-weight: 400;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  cursor: pointer;
}
.dsh-invest-binance-perp .dsh-invest-binance-perp-chip:hover { background: var(--bp-card-strong); }
.dsh-invest-binance-perp .dsh-invest-binance-perp-chip:focus-visible { outline: 2px solid var(--bp-line-2); outline-offset: 1px; }
.dsh-invest-binance-perp-leverage-select {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
  appearance: none;
  z-index: 2;
}
.dsh-invest-binance-perp-notice {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--bp-dim);
  font-size: 10.5px;
  line-height: 1.4;
}
.dsh-invest-binance-perp-select {
  position: relative;
  display: flex;
  align-items: center;
  height: 28px;
  border-radius: 8px;
  background: var(--bp-card);
}
.dsh-invest-binance-perp-type-select {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--bp-text);
  font-size: 14.5px;
  font-weight: 550;
  opacity: 0;
  cursor: pointer;
  appearance: none;
  z-index: 2;
}
.dsh-invest-binance-perp-type-value {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  height: 100%;
  padding: 3px 0 0 4px;
  font-size: 14.5px;
  font-weight: 550;
  line-height: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-invest-binance-perp-type-select option { background: var(--bp-panel); color: var(--bp-text); }
.dsh-invest-binance-perp-type-info {
  position: absolute;
  pointer-events: auto;
  right: 38px;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--bp-dim);
  cursor: pointer;
  z-index: 3;
}
.dsh-invest-binance-perp-type-info svg { width: 14px; height: 14px; }
.dsh-invest-binance-perp-type-divider { position: absolute;
  pointer-events: none; right: 28px; top: 9px; bottom: 9px; width: 1px; background: var(--bp-line); }
.dsh-invest-binance-perp-select > .dsh-invest-binance-perp-chevron { position: absolute; right: 10px; color: var(--bp-muted); }
.dsh-invest-binance-perp-price-row { display: grid; grid-template-columns: minmax(0, 1fr) 92px; gap: 6px; min-width: 0; }
.dsh-invest-binance-perp-price-card {
  display: grid;
  align-content: center;
  gap: 2px;
  min-width: 0;
  height: 38px;
  padding: 1px 4px;
  border-radius: 9px;
  background: var(--bp-card);
}
.dsh-invest-binance-perp-price-card:focus-within { box-shadow: inset 0 0 0 1px var(--bp-line-2); }
.dsh-invest-binance-perp-field-label { color: var(--bp-dim); font-size: 10px; line-height: 1.1; }
.dsh-invest-binance-perp-price-input {
  width: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--bp-text);
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -.01em;
  line-height: 1.1;
}
.dsh-invest-binance-perp-price-input::placeholder { color: var(--bp-dim); }
.dsh-invest-binance-perp-best {
  height: 38px;
  border: 0;
  border-radius: 9px;
  background: var(--bp-card);
  color: var(--bp-text);
  font-size: 14px;
  font-weight: 550;
}
.dsh-invest-binance-perp-best:hover:not(:disabled) { background: var(--bp-card-strong); }
.dsh-invest-binance-perp-best:disabled { opacity: .45; cursor: default; }
.dsh-invest-binance-perp-field {
  display: grid;
  gap: 1px;
  padding: 4px 7px;
  border-radius: 9px;
  background: var(--bp-card);
}
.dsh-invest-binance-perp-field:focus-within { box-shadow: inset 0 0 0 1px var(--bp-line-2); }
.dsh-invest-binance-perp-input {
  width: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--bp-text);
  font-family: var(--bp-mono);
  font-size: 14px;
}
.dsh-invest-binance-perp-qty-card {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 2px 4px 0;
  border-radius: 9px;
  background: var(--bp-card);
}
.dsh-invest-binance-perp-qty-card:focus-within { box-shadow: inset 0 0 0 1px var(--bp-line-2); }
.dsh-invest-binance-perp-qty-input {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--bp-text);
  font-size: 18px;
  font-weight: 500;
  line-height: 1.1;
}
.dsh-invest-binance-perp-qty-input::placeholder { color: var(--bp-dim); font-size: 17px; }
.dsh-invest-binance-perp-unit {
  flex: 0 0 auto;
  height: 28px;
  padding: 0 20px 0 2px;
  line-height: 1;
  border: 0;
  outline: 0;
  background: transparent url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23687587' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") no-repeat right 4px center / 11px;
  color: var(--bp-text);
  font-size: 14px;
  font-weight: 550;
  appearance: none;
}
.dsh-invest-binance-perp-unit option { background: var(--bp-panel); color: var(--bp-text); }
.dsh-invest-binance-perp .dsh-invest-binance-perp-chip-leverage { font-size: 16px; font-weight: 500; letter-spacing: 0; background: var(--bp-card); }
.dsh-invest-binance-perp-type-help {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 4;
  width: min(240px, 80vw);
  padding: 8px 10px;
  border: 1px solid var(--bp-line);
  border-radius: 8px;
  background: var(--bp-panel);
  box-shadow: 0 8px 24px rgba(0, 0, 0, .12);
  color: var(--bp-muted);
  font-size: 11px;
  line-height: 1.45;
  text-align: left;
}
.dsh-invest-binance-perp-percent {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 12px;
  padding: 0 4px;
}
.dsh-invest-binance-perp-percent-line { position: absolute; left: 9px; right: 9px; top: 50%; height: 1px; background: var(--bp-line-2); }
.dsh-invest-binance-perp-percent-stop {
  position: relative;
  z-index: 1;
  width: 10px;
  height: 10px;
  padding: 0;
  border: 1px solid var(--bp-line-2);
  background: var(--bp-panel);
  transform: rotate(45deg);
  cursor: pointer;
}
.dsh-invest-binance-perp-percent-stop[aria-pressed="true"] { border-color: var(--bp-text); background: var(--bp-text); }
.dsh-invest-binance-perp-available { display: flex; align-items: center; gap: 6px; padding: 1px 0 0; color: var(--bp-dim); font-size: 12px; line-height: 1.2; }
.dsh-invest-binance-perp-available b { margin-left: auto; color: var(--bp-text); font-family: var(--bp-mono); font-size: 14px; font-weight: 500; }
.dsh-invest-binance-perp-available b[data-empty] { color: var(--bp-dim); }
.dsh-invest-binance-perp-plus {
  width: 16px;
  height: 16px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--bp-amber);
  color: #3a2a00;
  font-size: 12px;
  cursor: pointer;
  font-weight: 700;
  line-height: 1;
}
.dsh-invest-binance-perp-check { display: flex; align-items: center; gap: 5px; padding-top: 1px; color: var(--bp-muted); font-size: 12.5px; cursor: pointer; user-select: none; line-height: 1.2; }
.dsh-invest-binance-perp-check input { width: 14px; height: 14px; margin: 0; accent-color: var(--bp-text); cursor: pointer; }
.dsh-invest-binance-perp-check span { border-bottom: 1px dotted var(--bp-dim); }
.dsh-invest-binance-perp-tpsl-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
.dsh-invest-binance-perp-tpsl-field {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  height: 34px;
  padding: 0 5px;
  border-radius: 8px;
  background: var(--bp-card);
}
.dsh-invest-binance-perp-tpsl-field > span:first-child { flex: 0 0 auto; color: var(--bp-dim); font-size: 10.5px; }
.dsh-invest-binance-perp-tpsl-field input {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--bp-text);
  font-family: var(--bp-mono);
  font-size: 11.5px;
  text-align: right;
}
.dsh-invest-binance-perp-tpsl-unit { flex: 0 0 auto; color: var(--bp-dim); font-size: 9px; }
.dsh-invest-binance-perp-tif-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.dsh-invest-binance-perp-tif { display: flex; align-items: center; }
.dsh-invest-binance-perp-tif select {
  height: 16px;
  padding: 1px 14px 0 0;
  line-height: 1;
  border: 0;
  outline: 0;
  background: transparent url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23687587' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") no-repeat right 2px center / 11px;
  color: var(--bp-text);
  font-size: 13px;
  font-weight: 550;
  appearance: none;
}
.dsh-invest-binance-perp-tif option { background: var(--bp-panel); color: var(--bp-text); }
.dsh-invest-binance-perp-post { display: flex; align-items: center; gap: 5px; margin-left: auto; color: var(--bp-dim); font-size: 10.5px; cursor: pointer; }
.dsh-invest-binance-perp-post input { width: 13px; height: 13px; margin: 0; accent-color: var(--bp-green); }
.dsh-invest-binance-perp-stats {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  padding-top: 1px;
  gap: 0 6px;
  padding: 0;
  color: var(--bp-dim);
  font-size: 11px;
  line-height: 1.1;
}
.dsh-invest-binance-perp-stat-label { border-bottom: 1px dotted var(--bp-dim); justify-self: start; }
.dsh-invest-binance-perp-stats b { color: var(--bp-text); font-family: var(--bp-mono); font-size: 12.5px; font-weight: 500; text-align: right; }
.dsh-invest-binance-perp-actions-panel {
  position: sticky;
  bottom: 0;
  z-index: 2;
  display: grid;
  gap: 3px;
  padding: 2px 0 0;
  border-top: 1px solid var(--bp-line);
  background: var(--bp-panel);
}
.dsh-invest-binance-perp-action {
  position: relative;
  display: grid;
  place-items: center;
  height: 32px;
  padding-top: 1px;
  border: 0;
  border-radius: 9px;
  font-size: 15px;
  font-weight: 600;
  line-height: 1;
}
.dsh-invest-binance-perp-action small { position: absolute; right: 10%; top: 50%; transform: translateY(-50%); font-size: 11.5px; font-weight: 500; opacity: .9; }
.dsh-invest-binance-perp-action-long { background: var(--bp-green); color: #04130d; }
.dsh-invest-binance-perp-action-short { background: var(--bp-red); color: #22060b; }
.dsh-invest-binance-perp-action:hover:not(:disabled) { filter: brightness(1.04); }
.dsh-invest-binance-perp-action:disabled { opacity: .7; cursor: not-allowed; filter: none; }
.dsh-invest-binance-perp-error {
  margin: 0;
  padding: 5px 8px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--bp-red) 10%, transparent);
  color: var(--bp-red);
  font-size: 11.5px;
}
.dsh-invest-binance-perp-book-col { display: flex; flex-direction: column; min-width: 0; height: 100%; }
.dsh-invest-binance-perp-book { display: grid; align-content: space-between; gap: 0; min-width: 0; height: 100%; }
.dsh-invest-binance-perp-book-funding { display: grid; justify-items: center; gap: 0; padding: 0 0 2px; text-align: center; }
.dsh-invest-binance-perp-book-funding-label { color: var(--bp-dim); font-size: 10.5px; border-bottom: 1px dotted var(--bp-dim); }
.dsh-invest-binance-perp-book-funding b { color: var(--bp-text); font-family: var(--bp-mono); font-size: 12px; font-weight: 500; }
.dsh-invest-binance-perp-book-funding b span { color: var(--bp-dim); margin: 0 1px; }
.dsh-invest-binance-perp-book-head { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; padding: 1px 0 3px; color: var(--bp-dim); font-size: 10.5px; }
.dsh-invest-binance-perp-book-asks,
.dsh-invest-binance-perp-book-bids { display: grid; }
.dsh-invest-binance-perp-book-row {
  position: relative;
  z-index: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  height: 18px;
  padding: 0;
  font-family: var(--bp-mono);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-binance-perp-book-row > span { position: relative; z-index: 1; }
.dsh-invest-binance-perp-book-depth { position: absolute; right: 0; top: 0; bottom: 0; z-index: 0; transition: width .3s ease; }
.dsh-invest-binance-perp-book-depth[data-side="ask"] { background: color-mix(in srgb, var(--bp-red) 12%, transparent); }
.dsh-invest-binance-perp-book-depth[data-side="bid"] { background: color-mix(in srgb, var(--bp-green) 12%, transparent); }
.dsh-invest-binance-perp-book-price[data-side="ask"] { color: var(--bp-red); }
.dsh-invest-binance-perp-book-price[data-side="bid"] { color: var(--bp-green); }
.dsh-invest-binance-perp-book-qty { color: var(--bp-text); }
.dsh-invest-binance-perp-book-mid { display: grid; justify-items: center; gap: 0; padding: 3px 0 5px; }
.dsh-invest-binance-perp-book-mid b { font-family: var(--bp-mono); font-size: 24px; font-weight: 700; letter-spacing: -.03em; line-height: 1.1; }
.dsh-invest-binance-perp-book-mid b[data-tone="up"] { color: var(--dsh-invest-up, var(--bp-green)); }
.dsh-invest-binance-perp-book-mid b[data-tone="down"] { color: var(--dsh-invest-down, var(--bp-red)); }
.dsh-invest-binance-perp-book-mid b[data-tone="flat"] { color: var(--bp-text); }
.dsh-invest-binance-perp-book-mark { color: var(--bp-dim); font-family: var(--bp-mono); font-size: 11.5px; border-bottom: 1px dotted var(--bp-dim); }
.dsh-invest-binance-perp-book-empty { padding: 18px 0; color: var(--bp-dim); font-size: 11px; text-align: center; }
.dsh-invest-binance-perp-book-ratio { display: flex; align-items: center; gap: 6px; padding: 2px 0 2px; font-family: var(--bp-mono); font-size: 10.5px; }
.dsh-invest-binance-perp-book-ratio > span[data-side="bid"] { color: var(--bp-green); }
.dsh-invest-binance-perp-book-ratio > span[data-side="ask"] { color: var(--bp-red); }
.dsh-invest-binance-perp-book-ratio-bar { flex: 1 1 auto; display: flex; height: 5px; overflow: hidden; border-radius: 999px; background: var(--bp-line); }
.dsh-invest-binance-perp-book-ratio-bar i { display: block; height: 100%; background: var(--bp-green); transition: width .3s ease; }
.dsh-invest-binance-perp-book-ratio-bar b { display: block; flex: 1; height: 100%; background: var(--bp-red); }
.dsh-invest-binance-perp-book-foot { display: flex; align-items: center; gap: 6px; padding-top: 3px; }
.dsh-invest-binance-perp-book-step { flex: 1 1 auto; min-width: 0; }
.dsh-invest-binance-perp-book-step select {
  width: 100%;
  height: 26px;
  padding: 1px 12px 0 4px;
  line-height: 1;
  border: 0;
  border-radius: 6px;
  background: var(--bp-card) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23687587' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") no-repeat right 8px center / 11px;
  color: var(--bp-text);
  font-family: var(--bp-mono);
  font-size: 11.5px;
  appearance: none;
}
.dsh-invest-binance-perp-book-step option { background: var(--bp-panel); color: var(--bp-text); }
.dsh-invest-binance-perp-book-depth-toggle {
  width: 26px;
  height: 26px;
  flex: 0 0 26px;
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: 1fr 1fr;
  gap: 2px;
  padding: 6px;
  border: 0;
  border-radius: 8px;
  background: var(--bp-card);
}
.dsh-invest-binance-perp-book-depth-toggle i,
.dsh-invest-binance-perp-book-depth-toggle b { display: block; border-radius: 1px; }
.dsh-invest-binance-perp-book-depth-toggle i[data-side="ask"] { background: var(--bp-red); }
.dsh-invest-binance-perp-book-depth-toggle b[data-side="bid"] { background: var(--bp-green); }
.dsh-invest-binance-perp-book-depth-toggle[aria-pressed="false"] i,
.dsh-invest-binance-perp-book-depth-toggle[aria-pressed="false"] b { opacity: .35; }
@container (max-width: 430px) {
  .dsh-invest-binance-perp-layout { grid-template-columns: minmax(0, 1fr); gap: 14px; }
  .dsh-invest-binance-perp-tpsl-fields { grid-template-columns: 1fr; }
  .dsh-invest-binance-perp-book { min-height: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-invest-binance-perp-book-depth,
  .dsh-invest-binance-perp-book-ratio-bar i { transition: none; }
}
`;

const injected = new WeakSet<Document>();

/** 每个 `Document` 只注入一次；返回的 disposer 允许测试/热重挂再注入。 */
export function ensureBinancePerpStyles(doc: Document = document): () => void {
  if (injected.has(doc)) return () => undefined;
  injected.add(doc);
  const style = doc.createElement('style');
  style.setAttribute('data-dsh-invest-provider', 'binance-perp-ticket');
  style.textContent = BINANCE_PERP_CSS;
  doc.head.appendChild(style);
  return () => {
    style.remove();
    injected.delete(doc);
  };
}
