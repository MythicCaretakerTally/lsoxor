// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
const FILL_CARD_CSS = `
.dsh-invest-executor-fill-card {
  --dsh-fill-side: var(--dsw-alias-border-l3, #c8d0db);
  position: relative;
  display: grid;
  gap: 0;
  min-width: 0;
  padding: 7px 9px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18));
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, #f6f8fb);
  color: var(--dsw-alias-label-primary, #101827);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  -webkit-font-smoothing: antialiased;
}
/* 方向色跟宿主涨跌配色走；成交印章保持中性，不跟红绿抢语义。 */
.dsh-invest-executor-fill-card[data-order-side="buy"] { --dsh-fill-side: var(--dsh-invest-up, #f6465d); }
.dsh-invest-executor-fill-card[data-order-side="sell"] { --dsh-fill-side: var(--dsh-invest-down, #0ecb81); }
.dsh-invest-executor-fill-card[data-order-side="unknown"] { --dsh-fill-side: var(--dsw-alias-border-l3, #c8d0db); }
.dsh-invest-executor-fill-head { display: flex; align-items: center; gap: 7px; min-width: 0; }
.dsh-invest-executor-fill-mark {
  display: grid;
  flex: none;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--dsh-fill-venue) 13%, transparent);
  color: var(--dsh-fill-venue);
  font-size: 9px;
  font-weight: 750;
  letter-spacing: 0.02em;
}
.dsh-invest-executor-fill-ticker {
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, #101827);
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 13px;
  font-weight: 650;
  letter-spacing: 0.01em;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-fill-side {
  flex: none;
  color: color-mix(in srgb, var(--dsh-fill-side) 84%, var(--dsw-alias-label-primary, #101827));
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.01em;
  white-space: nowrap;
}
.dsh-invest-executor-fill-side[data-side="unknown"] { color: var(--dsw-alias-label-tertiary, #8794a6); }
.dsh-invest-executor-fill-mode {
  flex: none;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 3px;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-size: 9px;
  line-height: 1.55;
  white-space: nowrap;
}
.dsh-invest-executor-fill-mode[data-mode="live"] {
  padding: 0 4px;
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #b47500) 32%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #b47500) 8%, transparent);
  color: var(--dsw-alias-state-warn-primary, #b47500);
}
.dsh-invest-executor-fill-mode[data-mode="testnet"] {
  padding: 0 4px;
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #2f6fed) 30%, transparent);
  color: var(--dsw-alias-state-business-primary, #2f6fed);
}
.dsh-invest-executor-fill-source {
  flex: none;
  padding: 0 4px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18));
  border-radius: 3px;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-size: 9px;
  line-height: 1.55;
  white-space: nowrap;
}
.dsh-invest-executor-fill-source[data-fill-source="external"] {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #b47500) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #b47500) 7%, transparent);
  color: var(--dsw-alias-state-warn-primary, #b47500);
}
.dsh-invest-executor-fill-source[data-fill-source="reconciled"] {
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #2f6fed) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #2f6fed) 7%, transparent);
  color: var(--dsw-alias-state-business-primary, #2f6fed);
}
/* 每一条成交都是「已完成」：印章是中性完成态，来源由前面的小签区分。 */
.dsh-invest-executor-fill-stamp {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  padding: 2px 6px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-label-secondary, #5d6673) 24%, transparent);
  border-radius: 5px;
  background: color-mix(in srgb, var(--dsw-alias-label-secondary, #5d6673) 8%, transparent);
  color: var(--dsw-alias-label-secondary, #5d6673);
  font-size: 9.5px;
  font-weight: 650;
  line-height: 1.2;
  white-space: nowrap;
}
.dsh-invest-executor-fill-stamp::before {
  content: "";
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
}
.dsh-invest-executor-fill-body {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px 8px;
  flex-wrap: wrap;
  min-width: 0;
  margin-top: 4px;
}
.dsh-invest-executor-fill-left {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
}
.dsh-invest-executor-fill-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
}
.dsh-invest-executor-fill-amount {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, #101827);
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-fill-notional {
  flex: none;
  color: var(--dsw-alias-label-secondary, #5d6673);
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-executor-fill-fee {
  flex: none;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
/* 名义金额与手续费是两个事实；一个 2px 的圆点比空格更清楚地分开它们。 */
.dsh-invest-executor-fill-sep {
  flex: none;
  width: 2px;
  height: 2px;
  border-radius: 50%;
  background: var(--dsw-alias-label-tertiary, #8794a6);
  opacity: 0.55;
}
.dsh-invest-executor-fill-meta {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-size: 9.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-fill-id {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 45%;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@container (max-width: 420px) {
  /* 窄栏先保住「数量 @ 价格」与手续费；名义金额在展开详情的「名义金额」一行。 */
  .dsh-invest-executor-fill-right { width: 100%; max-width: none; justify-content: flex-start; }
  .dsh-invest-executor-fill-id { max-width: none; }
  .dsh-invest-executor-fill-notional { display: none; }
}
@container (max-width: 310px) {
  .dsh-invest-executor-fill-head { flex-wrap: wrap; }
  .dsh-invest-executor-fill-stamp { margin-left: 0; }
}
`;
const injected = new WeakSet<Document>();
export function ensureFillCardStyles(doc: Document): void {
  if (injected.has(doc)) return;
  injected.add(doc);
  const style = doc.createElement('style');
  style.setAttribute('data-dsh-invest-executor', 'fill-card');
  style.textContent = FILL_CARD_CSS;
  doc.head.appendChild(style);
}
export { FILL_CARD_CSS };
