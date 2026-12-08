// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选 / 交易共用的标的详情卡与单值走势图样式。
 *
 * 组件首次渲染时注入；类名统一以 `.dsh-invest-ui-` 开头，主题只读宿主令牌。
 * 单独一份样式，避免把标的详情卡的 600 字重混进通用高阶组件的样式表。
 *
 * @module dsh-invest-ui-primitives/quote-hover-styles
 */

import { useEffect, useInsertionEffect } from 'react';

const QUOTE_HOVER_CSS = `.dsh-invest-ui-quote-hover-svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.dsh-invest-ui-quote-hover-grid {
  stroke: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  stroke-width: 1;
}

.dsh-invest-ui-quote-hover-axis {
  stroke: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  stroke-width: 1;
}

.dsh-invest-ui-quote-hover-reference {
  stroke: var(--dsw-alias-label-tertiary, #8a8f98);
  stroke-width: 1;
  stroke-dasharray: 3 3;
}

.dsh-invest-ui-quote-hover-axis-text {
  fill: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 8.5px;
  font-variant-numeric: tabular-nums;
  /* 刻度移到绘图区内，价格线会从字底下穿过；用卡片底色描一圈保证可读。 */
  paint-order: stroke;
  stroke: var(--dsw-alias-bg-layer-2, #fff);
  stroke-width: 2px;
  stroke-linejoin: round;
}

.dsh-invest-ui-quote-hover-date-text {
  fill: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 8px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-ui-quote-hover-legend-text {
  fill: var(--dsw-alias-label-secondary, #6b7280);
  font-size: 7.5px;
}

.dsh-invest-ui-quote-hover-pill-text {
  fill: #fff;
  font-size: 8.5px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-ui-quote-hover {
  --quote-hover-up: var(--dsw-alias-state-error-primary, #f6465d);
  --quote-hover-down: var(--dsw-alias-state-success-primary, #0ecb81);
  --quote-hover-flat: var(--dsw-alias-label-tertiary, #8a8f98);
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 8px;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-ui-quote-hover.is-intl {
  --quote-hover-up: var(--dsw-alias-state-success-primary, #0ecb81);
  --quote-hover-down: var(--dsw-alias-state-error-primary, #f6465d);
}

.dsh-invest-ui-quote-hover-head {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 4px;
}

.dsh-invest-ui-quote-hover-title {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 2px;
}

.dsh-invest-ui-quote-hover-name {
  overflow: hidden;
  color: var(--dsw-alias-label-primary, #202020);
  font-size: 14px;
  font-weight: 600;
  line-height: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-ui-quote-hover-meta {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 4px;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 10px;
  line-height: 14px;
}

.dsh-invest-ui-quote-hover-code {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-ui-quote-hover-venue {
  flex: none;
  padding: 0 4px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2, rgba(128, 128, 128, 0.08));
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 9px;
  line-height: 14px;
}

.dsh-invest-ui-quote-hover-price {
  display: inline-flex;
  flex: none;
  align-items: baseline;
  gap: 6px;
  color: var(--quote-hover-flat);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-ui-quote-hover-price strong {
  font-size: 15px;
  font-weight: 600;
  line-height: 20px;
}

.dsh-invest-ui-quote-hover-price span {
  font-size: 11px;
  line-height: 16px;
}

.dsh-invest-ui-quote-hover-price[data-dir='up'] {
  color: var(--quote-hover-up);
}

.dsh-invest-ui-quote-hover-price[data-dir='down'] {
  color: var(--quote-hover-down);
}

.dsh-invest-ui-quote-hover-facts {
  display: flex;
  flex-wrap: wrap;
  column-gap: 10px;
  row-gap: 2px;
}

.dsh-invest-ui-quote-hover-fact {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  font-size: 10px;
  line-height: 14px;
  white-space: nowrap;
}

.dsh-invest-ui-quote-hover-fact-label {
  flex: none;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
}

.dsh-invest-ui-quote-hover-fact-value {
  color: var(--dsw-alias-label-secondary, #a8adb5);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-ui-quote-hover-chart {
  box-sizing: border-box;
  height: 156px;
  min-width: 0;
  padding-top: 6px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
}
.dsh-invest-ui-value-hover-state {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  min-height: 132px;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 11px;
  line-height: 16px;
}`;

/** 内容版本：不同插件包各自打包，旧副本先注入时新样式仍能生效。 */
function versionOf(text: string): string {
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) hash = (Math.imul(hash, 31) + text.charCodeAt(index)) | 0;
  return (hash >>> 0).toString(36);
}

const STYLE_ID = `dsh-invest-ui-quote-hover-styles-${versionOf(QUOTE_HOVER_CSS)}`;

/** 幂等注入共享样式。 */
export function ensureQuoteHoverStyles(doc: Document | undefined = typeof document === 'undefined' ? undefined : document): () => void {
  if (doc === undefined) return () => { /* SSR：没有 DOM 可注入 */ };
  if (doc.getElementById(STYLE_ID) !== null) return () => { /* 已注入 */ };
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = QUOTE_HOVER_CSS;
  doc.head.appendChild(style);
  // 样式由页面上的所有卡共用；单个卡卸载时不能把别的卡还在用的样式抽掉。
  return () => { /* 保留到页面结束 */ };
}

const useInsertion = typeof useInsertionEffect === 'function' ? useInsertionEffect : useEffect;

/** 组件首次渲染时注入。 */
export function useQuoteHoverStyles(): void {
  useInsertion(() => ensureQuoteHoverStyles(), []);
}
