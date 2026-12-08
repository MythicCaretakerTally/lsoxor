const ORDER_CARD_CSS = `
.dsh-invest-executor-order-card {
  --dsh-order-side: var(--dsw-alias-border-l3, #c8d0db);
  --dsh-order-status: var(--dsw-alias-label-tertiary, #8794a6);
  position: relative;
  display: grid;
  gap: 0;
  min-width: 0;
  padding: 9px 10px 8px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18));
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, #f6f8fb);
  color: var(--dsw-alias-label-primary, #101827);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  -webkit-font-smoothing: antialiased;
}
/* 方向色跟宿主涨跌配色走：cn 红买绿卖、intl 绿买红卖。状态色不跟着换。 */
.dsh-invest-executor-order-card[data-order-side="buy"] { --dsh-order-side: var(--dsh-invest-up, #f6465d); }
.dsh-invest-executor-order-card[data-order-side="sell"] { --dsh-order-side: var(--dsh-invest-down, #0ecb81); }
.dsh-invest-executor-order-card[data-order-side="unknown"] { --dsh-order-side: var(--dsw-alias-border-l3, #c8d0db); }
.dsh-invest-executor-order-head { display: flex; align-items: center; gap: 7px; min-width: 0; }
/* 模式是风险信号，不是场所信息：模拟盘只留文字，实盘/测试网才给彩色小签。 */
.dsh-invest-executor-order-mode {
  flex: none;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 3px;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-size: 9px;
  line-height: 1.55;
  white-space: nowrap;
}
.dsh-invest-executor-order-mode[data-mode="live"] {
  padding: 0 4px;
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #b47500) 32%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #b47500) 8%, transparent);
  color: var(--dsw-alias-state-warn-primary, #b47500);
}
.dsh-invest-executor-order-mode[data-mode="testnet"] {
  padding: 0 4px;
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #2f6fed) 30%, transparent);
  color: var(--dsw-alias-state-business-primary, #2f6fed);
}
.dsh-invest-executor-order-mark {
  display: grid;
  flex: none;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--dsh-order-venue) 13%, transparent);
  color: var(--dsh-order-venue);
  font-size: 9px;
  font-weight: 750;
  letter-spacing: 0.02em;
}
.dsh-invest-executor-order-ticker {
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
.dsh-invest-executor-order-status {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  padding: 2px 6px;
  border: 1px solid color-mix(in srgb, var(--dsh-order-status) 24%, transparent);
  border-radius: 5px;
  background: color-mix(in srgb, var(--dsh-order-status) 8%, transparent);
  color: var(--dsh-order-status);
  font-size: 9.5px;
  font-weight: 650;
  line-height: 1.2;
  white-space: nowrap;
}
.dsh-invest-executor-order-status::before {
  content: "";
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
}
.dsh-invest-executor-order-status[data-tone="working"] { --dsh-order-status: var(--dsw-alias-state-business-primary, #2f6fed); }
.dsh-invest-executor-order-status[data-tone="warn"] { --dsh-order-status: var(--dsw-alias-state-warn-primary, #b47500); }
/* 已成交是「完成」而不是「上涨」：中性印章，把红绿留给方向。 */
.dsh-invest-executor-order-status[data-tone="done"] { --dsh-order-status: var(--dsw-alias-label-secondary, #5d6673); }
.dsh-invest-executor-order-status[data-tone="dead"] { --dsh-order-status: var(--dsw-alias-label-tertiary, #8794a6); }
.dsh-invest-executor-order-status[data-tone="bad"] { --dsh-order-status: var(--dsw-alias-state-error-primary, #d92d4a); }
.dsh-invest-executor-order-sub { display: flex; align-items: center; gap: 6px; min-width: 0; margin-top: 5px; }
.dsh-invest-executor-order-side {
  /* 方向文字用方向色与正文色轻混：浅色主题里压暗一点，10px 也够对比度；
     方向轨/成交条仍用纯方向色，保住视觉信号。 */
  color: color-mix(in srgb, var(--dsh-order-side) 84%, var(--dsw-alias-label-primary, #101827));
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.01em;
  white-space: nowrap;
}
.dsh-invest-executor-order-side[data-side="unknown"] { color: var(--dsw-alias-label-tertiary, #8794a6); }
.dsh-invest-executor-order-type { color: var(--dsw-alias-label-tertiary, #8794a6); font-size: 9px; white-space: nowrap; }
.dsh-invest-executor-order-source {
  flex: none;
  padding: 0 4px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18));
  border-radius: 3px;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-size: 9px;
  line-height: 1.55;
  white-space: nowrap;
}
/* 外部单不是本次会话下的：用警示色让它从「本会话委托」里分出来。 */
.dsh-invest-executor-order-source[data-order-source="external"] {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #b47500) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #b47500) 7%, transparent);
  color: var(--dsw-alias-state-warn-primary, #b47500);
}
.dsh-invest-executor-order-tag {
  padding: 0 4px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18));
  border-radius: 3px;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-size: 9px;
  line-height: 1.55;
  white-space: nowrap;
}
.dsh-invest-executor-order-amend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  margin-top: 6px;
  color: var(--dsw-alias-label-secondary, #556070);
  font-size: 10px;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-executor-order-amend-tag {
  padding: 0 4px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 12%, transparent);
  color: var(--dsw-alias-state-business-primary, #4d6bfe);
  font-size: 9px;
  font-weight: 600;
  line-height: 1.55;
  white-space: nowrap;
}
.dsh-invest-executor-order-quote {
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(0, 1fr) auto;
  gap: 10px;
  align-items: end;
  margin-top: 7px;
}
.dsh-invest-executor-order-label {
  display: block;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-size: 9px;
  line-height: 1.35;
}
.dsh-invest-executor-order-value {
  display: block;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, #101827);
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-order-price { text-align: right; }
.dsh-invest-executor-order-notional { text-align: right; }
.dsh-invest-executor-order-notional .dsh-invest-executor-order-value {
  color: var(--dsw-alias-label-secondary, #5d6673);
  font-size: 10px;
  font-weight: 550;
}
.dsh-invest-executor-order-fill { display: flex; align-items: center; gap: 7px; margin-top: 7px; }
.dsh-invest-executor-order-track {
  flex: 1;
  height: 3px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-border-l2, #d5dbe3) 65%, transparent);
}
.dsh-invest-executor-order-track i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--dsh-order-side);
  transition: width 180ms ease;
}
.dsh-invest-executor-order-fill-rest {
  flex: none;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-executor-order-fill-text {
  flex: none;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 9px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-executor-order-foot {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  margin-top: 7px;
  padding-top: 6px;
  border-top: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18)) 70%, transparent);
}
.dsh-invest-executor-order-id {
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 9px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-order-venue-id {
  flex: none;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 9px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-order-venue {
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-size: 9.5px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-order-actions { display: inline-flex; gap: 4px; flex: none; margin-left: auto; }
.dsh-invest-executor-order-cancel,
.dsh-invest-executor-order-sync,
.dsh-invest-executor-order-amend {
  flex: none;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #5d6673);
  font-size: 9.5px;
  cursor: pointer;
}
.dsh-invest-executor-order-cancel:hover,
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d92d4a) 35%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d92d4a) 7%, transparent);
  color: var(--dsw-alias-state-error-primary, #d92d4a);
}
.dsh-invest-executor-order-cancel:focus-visible,
.dsh-invest-executor-order-sync:focus-visible,
.dsh-invest-executor-order-amend:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary, #2f6fed);
  outline-offset: 1px;
}
/* 历史页的紧凑两行卡：head 只留身份与状态，body 用一条报价/成交/账户/单号带。 */
.dsh-invest-executor-order-card[data-compact="true"] { padding: 7px 9px; }
.dsh-invest-executor-order-compact-body {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: nowrap;
  min-width: 0;
  margin-top: 4px;
}
.dsh-invest-executor-order-compact-left {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
}
.dsh-invest-executor-order-compact-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 48%;
  overflow: hidden;
}
.dsh-invest-executor-order-compact-amount {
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
.dsh-invest-executor-order-compact-fill {
  flex: none;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-invest-executor-order-compact-notional {
  flex: none;
  color: var(--dsw-alias-label-secondary, #5d6673);
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 9.5px;
  white-space: nowrap;
}
.dsh-invest-executor-order-compact-meta {
  flex: 1 1 auto;
  min-width: 0;
  max-width: none;
  margin-left: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, #8794a6);
  font-size: 9.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-order-compact-id {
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
@media (prefers-reduced-motion: reduce) {
  .dsh-invest-executor-order-track i { transition: none; }
}
@container (max-width: 310px) {
  .dsh-invest-executor-order-quote { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .dsh-invest-executor-order-notional { grid-column: 1 / -1; justify-self: end; }
  .dsh-invest-executor-order-foot { flex-wrap: wrap; }
  .dsh-invest-executor-order-venue { margin-left: 0; order: 3; }
  .dsh-invest-executor-order-actions { display: inline-flex; gap: 4px; flex: none; margin-left: auto; }
.dsh-invest-executor-order-cancel,
.dsh-invest-executor-order-sync,
.dsh-invest-executor-order-amend { margin-left: auto; }
}
@container (max-width: 420px) {
  .dsh-invest-executor-order-compact-body { flex-wrap: wrap; }
  .dsh-invest-executor-order-compact-right { width: 100%; max-width: none; justify-content: flex-start; }
  .dsh-invest-executor-order-compact-id { max-width: none; }
  /* 窄栏先保住「数量 @ 价格」；名义金额在展开详情的「名义金额」一行。 */
  .dsh-invest-executor-order-compact-notional { display: none; }
}
`;
const injected = new WeakSet<Document>();
export function ensureOrderCardStyles(doc: Document): void {
  if (injected.has(doc)) return;
  injected.add(doc);
  const style = doc.createElement('style');
  style.setAttribute('data-dsh-invest-executor', 'order-card');
  style.textContent = ORDER_CARD_CSS;
  doc.head.appendChild(style);
}
export { ORDER_CARD_CSS };
