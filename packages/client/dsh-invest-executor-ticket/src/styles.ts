// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
export const TICKET_CSS = `
.dsh-invest-ticket {
  container-type: inline-size;
  --tk-bg: var(--dsw-alias-bg-layer-1, #141922);
  --tk-bg-2: var(--dsw-alias-bg-layer-2, #191f29);
  --tk-bg-3: var(--dsw-alias-bg-layer-3, #1f2632);
  --tk-line: var(--dsw-alias-border-l2, #242c37);
  --tk-line-2: var(--dsw-alias-border-l3, #303947);
  --tk-text: var(--dsw-alias-label-primary, #e9eef7);
  --tk-muted: var(--dsw-alias-label-secondary, #9aa7b8);
  --tk-dim: var(--dsw-alias-label-tertiary, #687587);
  --tk-up: var(--dsh-invest-up, var(--dsw-alias-state-error-primary, #f6465d));
  --tk-down: var(--dsh-invest-down, var(--dsw-alias-state-success-primary, #0ecb81));
  --tk-green: var(--dsw-alias-state-success-primary, #0ecb81);
  --tk-red: var(--dsw-alias-state-error-primary, #f6465d);
  --tk-amber: var(--dsw-alias-state-warn-primary, #f0b90b);
  --tk-blue: var(--dsw-alias-state-business-primary, #5b9cff);
  --tk-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  min-width: 0;
  color: var(--tk-text);
  font-size: 12px;
}
.dsh-invest-ticket button,
.dsh-invest-ticket input,
.dsh-invest-ticket select { font: inherit; color: inherit; box-sizing: border-box; }
.dsh-invest-ticket button { cursor: pointer; }
.dsh-invest-ticket-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(190px, 218px);
  align-items: stretch;
  gap: 12px;
  min-width: 0;
}
.dsh-invest-ticket[data-book="none"] .dsh-invest-ticket-layout { grid-template-columns: minmax(0, 1fr); }
.dsh-invest-ticket-form { display: grid; gap: 6px; min-width: 0; }
.dsh-invest-ticket-form > * { min-width: 0; }
.dsh-invest-ticket-symbol { display: grid; gap: 5px; min-width: 0; }
.dsh-invest-ticket-symbol-row { display: flex; align-items: stretch; gap: 6px; min-width: 0; }
.dsh-invest-ticket-symbol-row > .dsh-invest-ticket-symbol-trigger { flex: 1 1 auto; width: auto; min-width: 0; }
.dsh-invest-ticket-symbol-open {
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid var(--tk-line);
  border-radius: 8px;
  background: var(--tk-bg-2);
  color: var(--tk-dim);
  cursor: pointer;
}
.dsh-invest-ticket-symbol-open:hover:not(:disabled) { border-color: var(--tk-line-2); color: var(--tk-text); }
.dsh-invest-ticket-symbol-open:disabled { opacity: .5; cursor: default; }
.dsh-invest-ticket-symbol-open svg { width: 13px; height: 13px; }
.dsh-invest-ticket-symbol-trigger {
  width: 100%;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  height: 34px;
  color: inherit;
  text-align: left;
  padding: 0 9px;
  border: 1px solid var(--tk-line);
  border-radius: 8px;
  background: var(--tk-bg-2);
}
.dsh-invest-ticket-symbol-trigger:hover { border-color: var(--tk-line-2); }
.dsh-invest-ticket-symbol-trigger:focus-within,
.dsh-invest-ticket-symbol-trigger:focus-visible { outline: 2px solid color-mix(in srgb, var(--tk-blue) 45%, transparent); outline-offset: 1px; }
.dsh-invest-ticket-symbol-trigger:disabled { opacity: .65; cursor: progress; }
.dsh-invest-ticket-symbol-picked {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--tk-text);
  font-family: var(--tk-mono);
  font-size: 12.5px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-ticket-symbol-venue {
  width: 20px;
  height: 20px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border-radius: 6px;
  background: color-mix(in srgb, var(--tk-amber) 12%, var(--tk-bg-3));
  color: var(--tk-amber);
  font-size: 9px;
  font-weight: 750;
}
.dsh-invest-ticket-symbol-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--tk-text);
  font-family: var(--tk-mono);
  font-size: 12.5px;
  font-weight: 650;
  appearance: none;
}
.dsh-invest-ticket-symbol-input option { background: var(--tk-bg); color: var(--tk-text); }
.dsh-invest-ticket-symbol-input::placeholder { color: var(--tk-dim); font-weight: 400; }
.dsh-invest-ticket-symbol-chevron { flex: 0 0 auto; width: 11px; height: 11px; color: var(--tk-dim); }
.dsh-invest-ticket-product { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; color: var(--tk-dim); font-size: 8.5px; line-height: 1.4; }
.dsh-invest-ticket-product-badge {
  padding: 1px 5px;
  border: 1px solid var(--tk-line);
  border-radius: 4px;
  background: var(--tk-bg);
  color: var(--tk-muted);
  font-size: 8px;
}
.dsh-invest-ticket-type {
  display: flex;
  gap: 2px;
  margin: 0 0 1px;
  border-bottom: 1px solid var(--tk-line);
  flex-wrap: nowrap;
  height: 30px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}
.dsh-invest-ticket-type::-webkit-scrollbar { display: none; }
.dsh-invest-ticket-type-option {
  flex: 0 0 auto;
  white-space: nowrap;
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--tk-dim);
  font-size: 11.5px;
}
.dsh-invest-ticket-type-option:hover { color: var(--tk-text); }
.dsh-invest-ticket-type-option[aria-pressed="true"] { color: var(--tk-text); border-bottom-color: var(--tk-text); }
.dsh-invest-ticket-side {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--tk-line);
  border-radius: 9px;
  background: var(--tk-bg-2);
}
.dsh-invest-ticket-side button { height: 28px; border: 0; border-radius: 7px; background: transparent; color: var(--tk-dim); font-size: 11.5px; font-weight: 650; }
.dsh-invest-ticket-side-buy[aria-pressed="true"] { background: color-mix(in srgb, var(--tk-up) 16%, var(--tk-bg-3)); color: var(--tk-up); }
.dsh-invest-ticket-side-sell[aria-pressed="true"] { background: color-mix(in srgb, var(--tk-down) 16%, var(--tk-bg-3)); color: var(--tk-down); }
.dsh-invest-ticket-size {
  display: grid;
  gap: 2px;
  padding: 6px 10px 5px;
  border: 1px solid var(--tk-line);
  border-radius: 9px;
  background: var(--tk-bg-2);
}
.dsh-invest-ticket-size-top { display: flex; align-items: center; gap: 7px; }
.dsh-invest-ticket-size-label { color: var(--tk-dim); font-size: 10px; }
.dsh-invest-ticket-size-input { display: flex; align-items: center; gap: 6px; }
.dsh-invest-ticket-size-input input {
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
  padding: 1px 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--tk-text);
  font-family: var(--tk-mono);
  font-size: 24px;
  font-weight: 500;
  letter-spacing: -.03em;
}
.dsh-invest-ticket-size-input input::placeholder { color: var(--tk-dim); }
.dsh-invest-ticket-size-input > span { flex: 0 0 auto; color: var(--tk-dim); font-size: 10px; white-space: nowrap; }
.dsh-invest-ticket-size-step {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--tk-line);
  border-radius: 6px;
  background: var(--tk-bg);
  color: var(--tk-muted);
  font-size: 14px;
  line-height: 1;
}
.dsh-invest-ticket-size-step:hover:not(:disabled) { border-color: var(--tk-line-2); color: var(--tk-text); }
.dsh-invest-ticket-size-step:disabled { opacity: .4; cursor: not-allowed; }
.dsh-invest-ticket-size-sub { display: flex; flex-wrap: wrap; gap: 2px 8px; color: var(--tk-dim); font-family: var(--tk-mono); font-size: 9px; }
.dsh-invest-ticket-quick { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; margin-top: 4px; }
.dsh-invest-ticket-quick button {
  height: 22px;
  padding: 0 2px;
  border: 1px solid var(--tk-line);
  border-radius: 6px;
  background: var(--tk-bg);
  color: var(--tk-muted);
  font-family: var(--tk-mono);
  font-size: 9.5px;
  white-space: nowrap;
}
.dsh-invest-ticket-quick button:hover { border-color: var(--tk-line-2); color: var(--tk-text); }
.dsh-invest-ticket-price {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 38px;
  padding: 6px 10px;
  border: 1px solid var(--tk-line);
  border-radius: 9px;
  background: var(--tk-bg-2);
}
.dsh-invest-ticket-price:focus-within { border-color: var(--tk-line-2); }
.dsh-invest-ticket-price-label { flex: 0 0 auto; color: var(--tk-dim); font-size: 10px; }
.dsh-invest-ticket-price input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--tk-text);
  font-family: var(--tk-mono);
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -.02em;
  text-align: right;
}
.dsh-invest-ticket-price-unit { flex: 0 0 auto; color: var(--tk-dim); font-size: 10px; }
.dsh-invest-ticket-tpsl {
  border: 1px solid var(--tk-line);
  border-radius: 9px;
  background: var(--tk-bg-2);
  overflow: hidden;
}
.dsh-invest-ticket-tpsl-head {
  width: 100%;
  min-height: 30px;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 4px 9px;
  border: 0;
  background: transparent;
  text-align: left;
}
.dsh-invest-ticket-tpsl-head:disabled { cursor: not-allowed; opacity: .7; }
.dsh-invest-ticket-tpsl-title { color: var(--tk-muted); font-size: 10.5px; }
.dsh-invest-ticket-tpsl-state { margin-left: auto; color: var(--tk-dim); font-size: 9.5px; }
.dsh-invest-ticket-switch {
  position: relative;
  width: 28px;
  height: 16px;
  flex: 0 0 auto;
  border-radius: 999px;
  background: var(--tk-line-2);
  transition: background .15s ease;
}
.dsh-invest-ticket-switch i {
  position: absolute;
  left: 2px;
  top: 2px;
  width: 12px;
  height: 12px;
  border-radius: 999px;
  background: var(--tk-bg);
  transition: left .15s ease, background .15s ease;
}
.dsh-invest-ticket-tpsl-head[aria-checked="true"] .dsh-invest-ticket-switch { background: color-mix(in srgb, var(--tk-green) 50%, var(--tk-line-2)); }
.dsh-invest-ticket-tpsl-head[aria-checked="true"] .dsh-invest-ticket-switch i { left: 14px; background: var(--tk-green); }
.dsh-invest-ticket-tpsl-panel { padding: 7px 9px 8px; border-top: 1px solid var(--tk-line); }
.dsh-invest-ticket-tpsl-note { color: var(--tk-dim); font-size: 8.5px; }
.dsh-invest-ticket-tpsl-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 5px; }
.dsh-invest-ticket-tpsl-field {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding: 5px 7px;
  border: 1px solid var(--tk-line);
  border-radius: 7px;
  background: var(--tk-bg);
}
.dsh-invest-ticket-tpsl-field > span:first-child { flex: 0 0 auto; color: var(--tk-dim); font-size: 9px; }
.dsh-invest-ticket-tpsl-field input {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--tk-text);
  font-family: var(--tk-mono);
  font-size: 10.5px;
  text-align: right;
}
.dsh-invest-ticket-tpsl-unit { flex: 0 0 auto; color: var(--tk-dim); font-size: 8.5px; }
.dsh-invest-ticket-option {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 30px;
  padding: 4px 9px;
  border: 1px solid var(--tk-line);
  border-radius: 9px;
  background: var(--tk-bg-2);
  text-align: left;
}
.dsh-invest-ticket-option:hover { border-color: var(--tk-line-2); }
.dsh-invest-ticket-option-title { color: var(--tk-muted); font-size: 10.5px; }
.dsh-invest-ticket-option-key { margin-left: auto; color: var(--tk-dim); font-family: var(--tk-mono); font-size: 9.5px; }
.dsh-invest-ticket-option[aria-checked="true"] .dsh-invest-ticket-switch { background: color-mix(in srgb, var(--tk-green) 50%, var(--tk-line-2)); }
.dsh-invest-ticket-option[aria-checked="true"] .dsh-invest-ticket-switch i { left: 14px; background: var(--tk-green); }
.dsh-invest-ticket-footer {
  position: sticky;
  bottom: 0;
  z-index: 2;
  display: grid;
  gap: 5px;
  padding: 6px 0 1px;
  border-top: 1px solid var(--tk-line);
  background: var(--tk-bg);
}
.dsh-invest-ticket-summary {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 2px 10px;
  padding: 0;
}
.dsh-invest-ticket-summary-key { color: var(--tk-dim); font-size: 10px; }
.dsh-invest-ticket-summary-value {
  color: var(--tk-muted);
  font-family: var(--tk-mono);
  font-size: 10px;
  text-align: right;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-ticket-error {
  margin: 0;
  padding: 4px 7px;
  border: 1px solid color-mix(in srgb, var(--tk-red) 30%, var(--tk-line));
  border-radius: 6px;
  background: color-mix(in srgb, var(--tk-red) 7%, transparent);
  color: var(--tk-red);
  font-size: 10.5px;
}
.dsh-invest-ticket-submit {
  height: 40px;
  margin-top: 0;
  border: 0;
  border-radius: 9px;
  background: var(--tk-up);
  color: #fff;
  font-size: 13.5px;
  font-weight: 650;
  letter-spacing: .01em;
}
.dsh-invest-ticket[data-side="sell"] .dsh-invest-ticket-submit { background: var(--tk-down); color: #fff; }
.dsh-invest-ticket-submit:hover { filter: brightness(1.05); }
.dsh-invest-ticket-submit:disabled { opacity: .45; cursor: not-allowed; filter: none; }
.dsh-invest-ticket-book {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 160px;
  border: 1px solid var(--tk-line);
  border-radius: 9px;
  background: var(--tk-bg-2);
  overflow: hidden;
}
.dsh-invest-ticket-book-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 7px 9px;
  border-bottom: 1px solid var(--tk-line);
  background: color-mix(in srgb, var(--tk-bg) 55%, transparent);
}
.dsh-invest-ticket-book-head b { color: var(--tk-text); font-size: 11px; font-weight: 600; letter-spacing: .01em; }
.dsh-invest-ticket-book-head span { min-width: 0; max-width: 64%; overflow: hidden; color: var(--tk-dim); font-family: var(--tk-mono); font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-ticket-ob-cols { display: flex; justify-content: space-between; padding: 4px 9px 2px; color: var(--tk-dim); font-size: 8.5px; font-variant-numeric: tabular-nums; }
.dsh-invest-ticket-ob-asks,
.dsh-invest-ticket-ob-bids { display: flex; flex-direction: column; flex: 1; gap: 0; padding: 0; }
.dsh-invest-ticket-ob-row {
  position: relative;
  z-index: 0;
  flex: 1 1 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-height: 20px;
  padding: 0 9px;
  font-family: var(--tk-mono);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-ticket-ob-row > span { position: relative; z-index: 1; }
.dsh-invest-ticket-ob-depth {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 0;
  will-change: width;
  transition: width .36s cubic-bezier(.22,.8,.24,1), background-color .24s ease;
}
.dsh-invest-ticket-ob-depth-ask { background: color-mix(in srgb, var(--tk-down) 13%, transparent); }
.dsh-invest-ticket-ob-depth-bid { background: color-mix(in srgb, var(--tk-up) 12%, transparent); }
.dsh-invest-ticket-ob-asks .dsh-invest-ticket-ob-price { color: var(--tk-down); }
.dsh-invest-ticket-ob-bids .dsh-invest-ticket-ob-price { color: var(--tk-up); }
.dsh-invest-ticket-ob-qty { color: var(--tk-muted); }
.dsh-invest-ticket-ob-price,
.dsh-invest-ticket-ob-qty,
.dsh-invest-ticket-ob-mid-price,
.dsh-invest-ticket-ob-mid-spread { border-radius: 2px; }
.dsh-invest-ticket-ob-price[data-tick],
.dsh-invest-ticket-ob-qty[data-tick],
.dsh-invest-ticket-ob-mid-price[data-tick],
.dsh-invest-ticket-ob-mid-spread[data-tick] { animation: dsh-invest-ticket-ob-tick .24s ease; }
.dsh-invest-ticket-ob-mid {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 9px;
  border-top: 1px solid var(--tk-line);
  border-bottom: 1px solid var(--tk-line);
  background: var(--tk-bg);
  font-family: var(--tk-mono);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--tk-text);
}
.dsh-invest-ticket-ob-mid-price { color: var(--tk-text); font-size: 11.5px; font-weight: 600; }
.dsh-invest-ticket-ob-mid-spread { color: var(--tk-dim); font-family: var(--tk-mono); font-size: 8.5px; }
.dsh-invest-ticket-ob-foot {
  display: grid;
  grid-template-columns: 1fr 1fr;
  align-items: center;
  gap: 4px 8px;
  padding: 5px 9px 7px;
  border-top: 1px solid var(--tk-line);
  color: var(--tk-dim);
  font-family: var(--tk-mono);
  font-size: 8.5px;
}
.dsh-invest-ticket-ob-foot span:last-of-type { text-align: right; }
.dsh-invest-ticket-ob-foot-bar { grid-column: 1 / -1; display: flex; height: 3px; overflow: hidden; border-radius: 999px; background: var(--tk-line); }
.dsh-invest-ticket-ob-foot-bar i { display: block; height: 100%; background: color-mix(in srgb, var(--tk-up) 70%, var(--tk-line)); transition: width .36s cubic-bezier(.22,.8,.24,1); }
.dsh-invest-ticket-ob-foot-bar b { display: block; flex: 1; height: 100%; background: color-mix(in srgb, var(--tk-down) 62%, var(--tk-line)); }
.dsh-invest-ticket-book-empty { flex: 1; display: grid; place-content: center; gap: 4px; padding: 18px 12px; text-align: center; }
.dsh-invest-ticket-book-empty b { color: var(--tk-muted); font-size: 10.5px; font-weight: 600; }
.dsh-invest-ticket-book-empty span { color: var(--tk-dim); font-size: 9px; line-height: 1.5; }
.dsh-invest-ticket-market-rail { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.dsh-invest-ticket-ticker {
  display: grid;
  gap: 6px;
  min-width: 0;
  padding: 8px 9px;
  border: 1px solid var(--tk-line);
  border-radius: 9px;
  background: var(--tk-bg-2);
}
.dsh-invest-ticket-ticker-head { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; min-width: 0; }
.dsh-invest-ticket-ticker-head span { min-width: 0; overflow: hidden; color: var(--tk-dim); font-family: var(--tk-mono); font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-ticket-ticker-head b { font-family: var(--tk-mono); font-size: 10px; font-weight: 600; }
.dsh-invest-ticket-ticker-head b[data-tone="up"] { color: var(--dsh-invest-up, #d92d4a); }
.dsh-invest-ticket-ticker-head b[data-tone="down"] { color: var(--dsh-invest-down, #079b62); }
.dsh-invest-ticket-ticker-head b[data-tone="flat"] { color: var(--tk-dim); }
.dsh-invest-ticket-ticker-last { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; }
.dsh-invest-ticket-ticker-last span { color: var(--tk-dim); font-size: 9px; }
.dsh-invest-ticket-ticker-last b { color: var(--tk-text); font-family: var(--tk-mono); font-size: 15px; font-weight: 650; font-variant-numeric: tabular-nums; }
.dsh-invest-ticket-ticker-pair { display: grid; grid-template-columns: auto minmax(0, 1fr) auto minmax(0, 1fr); gap: 3px 6px; align-items: baseline; }
.dsh-invest-ticket-ticker-pair span { color: var(--tk-dim); font-size: 9px; }
.dsh-invest-ticket-ticker-pair b { color: var(--tk-muted); font-family: var(--tk-mono); font-size: 10px; font-weight: 500; font-variant-numeric: tabular-nums; text-align: right; }
.dsh-invest-ticket [data-ob-empty] { color: var(--tk-dim); }
.dsh-invest-ticket [data-ob-loading] { color: var(--tk-dim); }
@container (max-width: 448px) {
  .dsh-invest-ticket-layout { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; }
  .dsh-invest-ticket-book { min-height: 0; }
}
@container (max-width: 380px) {
  .dsh-invest-ticket-tpsl-fields { grid-template-columns: 1fr; }
  .dsh-invest-ticket-size-input input { font-size: 22px; }
  .dsh-invest-ticket-size-step { width: 22px; height: 22px; }
}
@container (max-width: 320px) {
  .dsh-invest-ticket-layout { grid-template-columns: minmax(0, 1fr); }
  .dsh-invest-ticket-market-rail { display: none; }
}
@keyframes dsh-invest-ticket-ob-tick {
  from { background-color: color-mix(in srgb, var(--tk-text) 12%, transparent); }
  to { background-color: transparent; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-invest-ticket-ob-depth,
  .dsh-invest-ticket-ob-foot-bar i { transition: none; }
  .dsh-invest-ticket-ob-price,
  .dsh-invest-ticket-ob-qty,
  .dsh-invest-ticket-ob-mid-price,
  .dsh-invest-ticket-ob-mid-spread { animation: none; }
}
.dsh-invest-ticket-amend-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 7px 9px;
  border: 1px solid color-mix(in srgb, var(--tk-blue) 35%, var(--tk-line));
  border-radius: 10px;
  background: color-mix(in srgb, var(--tk-blue) 8%, var(--tk-bg-2));
}
.dsh-invest-ticket-amend-title { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 7px; min-width: 0; }
.dsh-invest-ticket-amend-kicker { color: var(--tk-blue); font-size: 10px; font-weight: 700; letter-spacing: .03em; }
.dsh-invest-ticket-amend-title strong { font-size: 13px; font-weight: 600; }
.dsh-invest-ticket-amend-lock { color: var(--tk-muted); font-size: 10px; }
.dsh-invest-ticket-amend-id { color: var(--tk-dim); font-family: var(--tk-mono); font-size: 9px; }
.dsh-invest-ticket-amend-cancel {
  margin-left: auto;
  flex: 0 0 auto;
  padding: 3px 7px;
  border: 1px solid var(--tk-line);
  border-radius: 7px;
  background: transparent;
  color: var(--tk-muted);
  font-size: 10px;
}
.dsh-invest-ticket-amend-cancel:hover { border-color: var(--tk-line-2); color: var(--tk-text); }
.dsh-invest-ticket-amend-was { color: var(--tk-dim); font-size: 9.5px; font-weight: 400; }
.dsh-invest-ticket-amend-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 3px 10px;
  padding: 5px 8px;
  border-left: 2px solid color-mix(in srgb, var(--tk-blue) 55%, var(--tk-line));
  border-radius: 0 6px 6px 0;
  background: color-mix(in srgb, var(--tk-blue) 6%, transparent);
  color: var(--tk-text);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-ticket-amend-summary-title { color: var(--tk-dim); font-size: 9px; letter-spacing: .03em; }
.dsh-invest-ticket-amend-hint { color: var(--tk-dim); font-size: 10px; }
.dsh-invest-ticket[data-ticket-amend="true"] .dsh-invest-ticket-submit { background: var(--tk-blue); color: #fff; }

`;

const injected = new WeakSet<Document>();

export function ensureTicketStyles(doc: Document = document): () => void {
  if (injected.has(doc)) return () => undefined;
  injected.add(doc);
  const style = doc.createElement('style');
  style.setAttribute('data-dsh-invest-executor', 'ticket');
  style.textContent = TICKET_CSS;
  doc.head.appendChild(style);
  return () => { style.remove(); injected.delete(doc); };
}
