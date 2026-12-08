// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 本插件的样式表(作用域化 + 容器查询)。
 *
 * 三条规矩与核心一致:
 *  1. 每个顶层选择器都以 `.dsh-invest-me-*` 开头 —— 这是宿主界面里的一个页面,
 *     裸元素选择器或与宿主撞名的类会污染整个 DSH;
 *  2. 主题令牌只用宿主声明过的名字,并且都带 fallback;
 *  3. 响应式走容器查询,不用视口 media:侧栏宽度跟随折叠/拖拽,而视口不动。
 *
 * 唯一的 `@media` 是输入能力查询(`pointer: coarse`):它问的是有没有精确指针,
 * 与面板多宽无关 —— 手机横屏时容器仍可能很宽。
 *
 * @module dsh-invest-me/client/styles
 */

import { ME_STYLE_ID } from './constants.ts';

export const ME_CSS = `
.dsh-invest-me-root {
  --me-text: var(--dsw-alias-label-primary, #e6e8eb);
  --me-text-soft: var(--dsw-alias-label-secondary, #a8adb5);
  --me-muted: var(--dsw-alias-label-tertiary, #8a8f98);
  --me-border: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --me-bg: var(--dsw-alias-bg-base, transparent);
  --me-layer: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.06));
  --me-hover: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.1));
  --me-accent: var(--dsw-alias-brand-primary, #4d8dff);
  --me-warn: var(--dsw-alias-state-warn-primary, #d99a2b);
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: auto;
  color: var(--me-text);
  background: var(--me-bg);
  container-type: inline-size;
  font-size: 13px;
  line-height: 1.45;
}

.dsh-invest-me-inner {
  width: 100%;
  max-width: 640px;
  margin: 0 auto;
  padding: 20px 20px 32px;
  box-sizing: border-box;
}

.dsh-invest-me-header {
  display: flex;
  align-items: baseline;
  padding: 6px 4px 18px;
}

.dsh-invest-me-title {
  margin: 0;
  font-size: 26px;
  font-weight: 600;
  letter-spacing: -0.015em;
  line-height: 1.15;
}

/*
 * 两个分区(插件功能在上、自带系统在下)各是一个带上下细线的列表;
 * 间距只靠这一处 gap,组内行距不重复放大。
 */
.dsh-invest-me-groups {
  display: flex;
  flex-direction: column;
  gap: 22px;
}

.dsh-invest-me-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
  border-top: 1px solid color-mix(in srgb, var(--me-border) 60%, transparent);
  border-bottom: 1px solid color-mix(in srgb, var(--me-border) 60%, transparent);
}

.dsh-invest-me-item {
  margin: 0;
  padding: 0;
}

.dsh-invest-me-row {
  position: relative;
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) auto 16px;
  grid-template-areas: "icon title status chevron";
  align-items: center;
  column-gap: 14px;
  row-gap: 3px;
  width: 100%;
  min-height: 64px;
  margin: 0;
  padding: 10px 8px;
  border: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--me-border) 60%, transparent);
  border-radius: 0;
  color: inherit;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
  transition: background-color 120ms ease;
}

.dsh-invest-me-item:last-child .dsh-invest-me-row {
  border-bottom: 0;
}

.dsh-invest-me-row::before {
  content: '';
  position: absolute;
  left: 0;
  top: 12px;
  bottom: 12px;
  width: 2px;
  border-radius: 2px;
  background: var(--me-accent);
  opacity: 0;
  transition: opacity 120ms ease;
}

.dsh-invest-me-row:hover::before,
.dsh-invest-me-row:focus-visible::before {
  opacity: 1;
}

.dsh-invest-me-row:focus-visible {
  outline: 2px solid var(--me-accent);
  outline-offset: -2px;
}

.dsh-invest-me-row-icon {
  grid-area: icon;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  color: var(--me-text-soft);
  transition: color 120ms ease;
}

.dsh-invest-me-row-title {
  grid-area: title;
  min-width: 0;
  color: var(--me-text);
  font-size: 15px;
  font-weight: 500;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.dsh-invest-me-row-status {
  grid-area: status;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  min-width: 0;
  max-width: 240px;
  color: var(--me-muted);
  font-size: 12px;
  line-height: 1.4;
}

.dsh-invest-me-row-status-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-me-row-status[data-tone='accent'] {
  color: var(--me-accent);
}

.dsh-invest-me-row-status[data-tone='warn'] {
  color: var(--me-warn);
}

.dsh-invest-me-row-status[data-tone='alert'] {
  color: var(--dsw-alias-state-error-primary, #f6465d);
}

.dsh-invest-me-row-alert {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-state-error-primary, #f6465d);
}

.dsh-invest-me-row-chevron {
  grid-area: chevron;
  justify-self: end;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--me-muted);
  transition: color 120ms ease, transform 120ms ease;
}

.dsh-invest-me-empty {
  margin: 0;
  padding: 36px 8px;
  color: var(--me-muted);
  font-size: 13px;
}

.dsh-invest-me-notice {
  margin: 12px 4px 0;
  color: var(--me-warn);
  font-size: 12.5px;
  line-height: 1.5;
}

.dsh-invest-me-page-content {
  --me-text: var(--dsw-alias-label-primary, #e6e8eb);
  --me-text-soft: var(--dsw-alias-label-secondary, #a8adb5);
  --me-muted: var(--dsw-alias-label-tertiary, #8a8f98);
  --me-border: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --me-bg: var(--dsw-alias-bg-base, transparent);
  --me-layer: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.06));
  --me-hover: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.1));
  --me-accent: var(--dsw-alias-brand-primary, #4d8dff);
  --me-warn: var(--dsw-alias-state-warn-primary, #d99a2b);
  display: flex;
  flex: 1 0 auto;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  color: var(--me-text);
  background: var(--me-bg);
  font-size: 13px;
  line-height: 1.5;
}

.dsh-invest-me-body {
  width: 100%;
  padding: 10px 20px 32px;
  box-sizing: border-box;
}

.dsh-invest-me-field {
  display: grid;
  grid-template-columns: minmax(120px, 180px) minmax(0, 1fr) auto;
  grid-template-areas: "label value action";
  align-items: center;
  column-gap: 24px;
  row-gap: 4px;
  padding: 14px 4px;
  border-bottom: 1px solid color-mix(in srgb, var(--me-border) 60%, transparent);
}

.dsh-invest-me-field:last-child {
  border-bottom: 0;
}

.dsh-invest-me-label {
  grid-area: label;
  color: var(--me-muted);
  font-size: 12px;
  line-height: 1.4;
}

.dsh-invest-me-value {
  grid-area: value;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  color: var(--me-text);
  font-size: 13.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.dsh-invest-me-value-note {
  color: var(--me-muted);
  font-size: 11.5px;
  line-height: 1.4;
}

.dsh-invest-me-field-action {
  grid-area: action;
  justify-self: end;
}

.dsh-invest-me-code {
  color: var(--me-text-soft);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.dsh-invest-me-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 32px;
  padding: 4px 12px;
  border: 1px solid var(--me-border);
  border-radius: 8px;
  color: var(--me-text);
  background: var(--me-layer);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.dsh-invest-me-button:disabled {
  cursor: default;
  opacity: 0.55;
}

.dsh-invest-me-button:focus-visible {
  outline: 2px solid var(--me-accent);
  outline-offset: 2px;
}

.dsh-invest-me-copy {
  flex: none;
}

.dsh-invest-me-note {
  margin: 12px 4px 0;
  color: var(--me-muted);
  font-size: 12.5px;
  line-height: 1.5;
}

.dsh-invest-me-error {
  margin: 12px 4px 0;
  color: var(--me-warn);
  font-size: 12.5px;
  line-height: 1.5;
}

.dsh-invest-me-loading {
  padding: 16px 4px;
  color: var(--me-muted);
  font-size: 12.5px;
}

.dsh-invest-me-status-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 4px;
  border-bottom: 1px solid color-mix(in srgb, var(--me-border) 60%, transparent);
  color: var(--me-text-soft);
  font-size: 13px;
}

.dsh-invest-me-status-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--me-muted);
}

.dsh-invest-me-status-row[data-state='ok'] .dsh-invest-me-status-dot {
  background: var(--dsw-alias-state-success-primary, #0ecb81);
}

.dsh-invest-me-status-row[data-state='error'] .dsh-invest-me-status-dot {
  background: var(--me-warn);
}

.dsh-invest-me-link {
  color: var(--me-accent);
  text-decoration: none;
}

.dsh-invest-me-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.dsh-invest-me-about-hero {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 4px 18px;
}

.dsh-invest-me-about-mark {
  display: grid;
  place-items: center;
  flex: none;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  color: var(--me-accent);
  background: var(--me-layer);
  font: 600 13px/1 var(--me-text);
  letter-spacing: 0.04em;
}

.dsh-invest-me-about-name {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-me-about-name b {
  color: var(--me-text);
  font-size: 15px;
  font-weight: 600;
}

.dsh-invest-me-about-name span {
  color: var(--me-muted);
  font-size: 12px;
}

.dsh-invest-me-about-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  padding: 14px 4px 2px;
}

.dsh-invest-me-about-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 22px;
  padding: 14px 4px 0;
  border-top: 1px solid color-mix(in srgb, var(--me-border) 60%, transparent);
}

.dsh-invest-me-about-section-title {
  color: var(--me-muted);
  font-size: 12px;
}

.dsh-invest-me-channel {
  display: inline-flex;
  gap: 4px;
}

.dsh-invest-me-channel-button {
  min-height: 28px;
  padding: 3px 10px;
  border: 1px solid var(--me-border);
  border-radius: 7px;
  color: var(--me-muted);
  background: transparent;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-me-channel-button[aria-pressed='true'] {
  border-color: color-mix(in srgb, var(--me-accent) 50%, var(--me-border));
  color: var(--me-accent);
  background: color-mix(in srgb, var(--me-accent) 10%, transparent);
}

.dsh-invest-me-channel-button:disabled {
  cursor: default;
  opacity: 0.55;
}

.dsh-invest-me-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.dsh-invest-me-confirm {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  color: var(--me-text-soft);
  font-size: 12px;
  line-height: 1.5;
}

@media (hover: hover) {
  .dsh-invest-me-row:hover {
    background: var(--me-hover);
  }

  .dsh-invest-me-row:hover .dsh-invest-me-row-icon {
    color: var(--me-accent);
  }

  .dsh-invest-me-row:hover .dsh-invest-me-row-chevron {
    color: var(--me-text-soft);
    transform: translateX(2px);
  }

  .dsh-invest-me-button:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--me-accent) 45%, var(--me-border));
    background: var(--me-hover);
  }
}

@container (max-width: 480px) {
  .dsh-invest-me-inner {
    padding: 10px 12px 28px;
  }

  .dsh-invest-me-body {
    padding: 8px 12px 24px;
  }

  .dsh-invest-me-row {
    grid-template-columns: 24px minmax(0, 1fr) 16px;
    grid-template-areas:
      "icon title chevron"
      "icon status chevron";
    align-items: start;
    column-gap: 12px;
    padding: 12px 8px;
  }

  .dsh-invest-me-row-icon {
    margin-top: 1px;
  }

  .dsh-invest-me-row-status {
    justify-content: flex-start;
    max-width: none;
    font-size: 13px;
  }

  .dsh-invest-me-row-status-text {
    white-space: normal;
    overflow: visible;
    text-overflow: clip;
  }

  /*
   * Token Plan 在窄档也保持单行:图标 + 标题 + 状态 + 箭头。
   * 状态文字比其它条目长,超出省略;完整账单在它的详情页。
   */
  .dsh-invest-me-row[data-entry-id='token-plan'] {
    grid-template-columns: 24px auto minmax(0, 1fr) 16px;
    grid-template-areas: "icon title status chevron";
    align-items: center;
  }

  .dsh-invest-me-row[data-entry-id='token-plan'] .dsh-invest-me-row-icon {
    margin-top: 0;
  }

  .dsh-invest-me-row[data-entry-id='token-plan'] .dsh-invest-me-row-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dsh-invest-me-row[data-entry-id='token-plan'] .dsh-invest-me-row-status {
    justify-content: flex-end;
    font-size: 12px;
  }

  .dsh-invest-me-row[data-entry-id='token-plan'] .dsh-invest-me-row-status-text {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .dsh-invest-me-row-chevron {
    align-self: center;
  }

  .dsh-invest-me-field {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      "label action"
      "value value";
    column-gap: 12px;
    row-gap: 2px;
    padding: 12px 4px;
  }
}

@media (pointer: coarse) {
  .dsh-invest-me-row {
    min-height: 68px;
  }

  .dsh-invest-me-row-title,
  .dsh-invest-me-row-status,
  .dsh-invest-me-value,
  .dsh-invest-me-status-row {
    font-size: 16px;
  }

  .dsh-invest-me-value-note {
    font-size: 13px;
  }

  .dsh-invest-me-row-icon {
    width: 26px;
    height: 26px;
  }

  .dsh-invest-me-button {
    min-height: 40px;
    padding: 6px 14px;
    font-size: 16px;
  }

  .dsh-invest-me-code {
    font-size: 16px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-me-row,
  .dsh-invest-me-row::before,
  .dsh-invest-me-row-icon,
  .dsh-invest-me-row-chevron,
  .dsh-invest-me-button {
    transition: none;
  }

  .dsh-invest-me-row:hover .dsh-invest-me-row-chevron {
    transform: none;
  }
}
`;

/**
 * 注入样式表(幂等)。
 * @returns 这次真的插入了时为 true。
 */
export function ensureStyles(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.getElementById(ME_STYLE_ID) !== null) return false;
  const style = document.createElement('style');
  style.id = ME_STYLE_ID;
  style.textContent = ME_CSS;
  document.head.appendChild(style);
  return true;
}
