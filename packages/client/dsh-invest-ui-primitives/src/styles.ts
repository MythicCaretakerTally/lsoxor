// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 共享高阶组件的样式表。
 *
 * 以字符串随源码发布、由组件首次渲染时注入一个 `<style>`：这些包没有自己的
 * 打包器 CSS 入口，消费者是核心或子插件的 esbuild 产物。类名统一以
 * `.dsh-invest-ui-` 开头，主题只读宿主声明的令牌并带 fallback。
 *
 * 响应式只用 `@media` 的输入能力查询（`pointer: coarse`）与系统偏好
 * （`prefers-reduced-motion`），不看视口宽度：组件嵌在右侧栏、整页或宿主
 * Modal 里时，宽度由调用方的样式表决定。
 *
 * @module dsh-invest-ui-primitives/styles
 */

/** FNV-1a 32 位；只用来给样式内容取一个稳定的短版本号。 */
function versionOf(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** 共享组件样式。 */
export const UI_PRIMITIVES_CSS = `
.dsh-invest-ui-tablist {
  display: flex;
  align-items: stretch;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}

.dsh-invest-ui-tablist::-webkit-scrollbar {
  display: none;
}

@media (pointer: coarse) {
  .dsh-invest-ui-tablist-trigger {
    min-height: 40px;
  }

  .dsh-invest-ui-time-input {
    height: 40px;
    font-size: 16px;
  }
}

.dsh-invest-ui-swipe-pager-viewport {
  flex: 1 0 auto;
  position: relative;
  touch-action: pan-y;
  overflow: hidden;
  overflow: clip;
  transition: height 180ms ease;
}

.dsh-invest-ui-swipe-pager-track {
  display: flex;
  align-items: flex-start;
  touch-action: pan-y;
  transition: transform 220ms cubic-bezier(0.22, 0.61, 0.36, 1);
  will-change: transform;
}

.dsh-invest-ui-swipe-pager-track[data-dragging='true'] {
  transition: none;
  cursor: grabbing;
}

.dsh-invest-ui-swipe-pager-track[data-instant='true'] {
  transition: none;
}

.dsh-invest-ui-time {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.dsh-invest-ui-time-label {
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 11px;
  font-weight: 500;
}

.dsh-invest-ui-time-input {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 13px;
}

.dsh-invest-ui-time-input:focus {
  border-color: var(--dsw-alias-brand-primary, currentColor);
  outline: 0;
}

.dsh-invest-ui-book {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-ui-book-head,
.dsh-invest-ui-book-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  align-items: center;
}

.dsh-invest-ui-book.is-leveled .dsh-invest-ui-book-head,
.dsh-invest-ui-book.is-leveled .dsh-invest-ui-book-row {
  grid-template-columns: 32px repeat(3, minmax(0, 1fr));
}

.dsh-invest-ui-book-head {
  padding: 0 0 3px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-ui-book-head > span {
  text-align: right;
}

.dsh-invest-ui-book-head-label {
  text-align: left;
}

.dsh-invest-ui-book-row {
  position: relative;
  padding: 2px 0;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-ui-book-label {
  color: var(--dsw-alias-label-tertiary, #808080);
}

.dsh-invest-ui-book-price,
.dsh-invest-ui-book-size,
.dsh-invest-ui-book-total {
  position: relative;
  z-index: 1;
  text-align: right;
}

.dsh-invest-ui-book-size,
.dsh-invest-ui-book-total {
  color: var(--dsw-alias-label-secondary, #606060);
}

.dsh-invest-ui-book-bar {
  position: absolute;
  right: 0;
  top: 0;
  bottom: 0;
  z-index: 0;
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.10));
  pointer-events: none;
  transition: width 220ms ease-out;
}

.dsh-invest-ui-book-mid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 1px 8px;
  align-items: baseline;
  margin: 3px 0;
  padding: 4px 0;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 12.5px;
  font-weight: 500;
}

.dsh-invest-ui-book-mid > span:nth-child(2) {
  text-align: right;
}

.dsh-invest-ui-book-mid > span:nth-child(3) {
  grid-column: 1 / -1;
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 10.5px;
  font-weight: 400;
  text-align: center;
}

.dsh-invest-ui-tape {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.dsh-invest-ui-tape-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 10.5px;
}

.dsh-invest-ui-tape-title {
  font-weight: 500;
}

.dsh-invest-ui-tape-count {
  font-variant-numeric: tabular-nums;
}

.dsh-invest-ui-tape-table {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.dsh-invest-ui-tape-columns {
  display: grid;
  grid-template-columns: 62px minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
  color: var(--dsw-alias-label-tertiary, #808080);
  font-size: 10.5px;
}

.dsh-invest-ui-tape-columns > span {
  text-align: right;
}

.dsh-invest-ui-tape-columns > span:first-child {
  text-align: left;
}

.dsh-invest-ui-tape-list {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.dsh-invest-ui-tape-row {
  display: grid;
  grid-template-columns: 62px minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
  align-items: baseline;
  padding: 2px 0;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-ui-tape-time {
  color: var(--dsw-alias-label-tertiary, #808080);
}

.dsh-invest-ui-tape-price,
.dsh-invest-ui-tape-size {
  text-align: right;
}

.dsh-invest-ui-tape-size {
  color: var(--dsw-alias-label-secondary, #606060);
}

.dsh-invest-ui-code-editor {
  display: flex;
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 0;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 12px;
}

.dsh-invest-ui-code-editor .cm-editor {
  flex: 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: transparent;
  color: inherit;
  font-size: inherit;
}

.dsh-invest-ui-code-editor .cm-editor.cm-focused {
  outline: none;
}

.dsh-invest-ui-code-editor .cm-scroller {
  overflow: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  line-height: 20px;
}

.dsh-invest-ui-code-editor .cm-content {
  padding: 12px 0;
  caret-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-ui-code-editor .cm-line {
  padding: 0 16px;
}

.dsh-invest-ui-code-editor .cm-gutters {
  padding: 12px 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  line-height: 20px;
}

.dsh-invest-ui-code-editor .cm-lineNumbers .cm-gutterElement {
  min-width: 2.4em;
  padding: 0 8px 0 6px;
}

.dsh-invest-ui-code-editor .cm-editor.cm-focused .cm-activeLine {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.04));
}

.dsh-invest-ui-code-editor .cm-editor.cm-focused .cm-activeLineGutter {
  background: transparent;
  color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-ui-code-editor .cm-cursor,
.dsh-invest-ui-code-editor .cm-dropCursor {
  border-left-color: var(--dsw-alias-brand-primary, currentColor);
}

.dsh-invest-ui-code-editor .cm-selectionBackground,
.dsh-invest-ui-code-editor ::selection {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.08));
}

.dsh-invest-ui-code-editor .cm-panels {
  border: 0;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-ui-code-editor .cm-panels.cm-panels-top {
  border-bottom: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-ui-code-editor .cm-panels.cm-panels-bottom {
  border-top: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-ui-code-editor .cm-panel.cm-search {
  padding: 6px 8px;
  font-size: 11px;
}

.dsh-invest-ui-code-editor .cm-panel.cm-search label {
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 10.5px;
}

.dsh-invest-ui-code-editor .cm-panel.cm-search [name=close] {
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-invest-ui-code-editor .cm-textfield {
  padding: 2px 6px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
}

.dsh-invest-ui-code-editor .cm-button {
  padding: 2px 8px;
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  border-radius: 6px;
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  background-image: none;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
}

.dsh-invest-ui-code-editor .cm-searchMatch {
  background: var(--dsw-alias-state-warn-secondary, rgba(255, 200, 0, 0.3));
}

.dsh-invest-ui-code-editor .cm-searchMatch.cm-searchMatch-selected {
  background: var(--dsw-alias-state-warn-primary, rgba(255, 150, 0, 0.4));
}

.dsh-invest-ui-code-editor .cm-tooltip {
  border: 1px solid var(--dsw-alias-border-l2, currentColor);
  background: var(--dsw-alias-bg-layer-3, transparent);
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-ui-code-editor .cm-foldGutter {
  display: none;
}

.dsh-invest-ui-code-heading {
  color: var(--dsw-alias-label-primary, inherit);
  font-weight: 500;
}

.dsh-invest-ui-code-strong {
  font-weight: 500;
}

.dsh-invest-ui-code-emphasis {
  font-style: italic;
}

.dsh-invest-ui-code-link {
  color: var(--dsw-alias-brand-primary, #2962ff);
  text-decoration: underline;
}

.dsh-invest-ui-code-code {
  color: var(--dsw-alias-state-business-primary, currentColor);
}

.dsh-invest-ui-code-quote {
  color: var(--dsw-alias-label-secondary, inherit);
  font-style: italic;
}

.dsh-invest-ui-code-list {
  color: var(--dsw-alias-brand-primary, #2962ff);
}

.dsh-invest-ui-code-strike {
  text-decoration: line-through;
}

.dsh-invest-ui-code-comment {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-style: italic;
}

.dsh-invest-ui-code-muted {
  color: var(--dsw-alias-label-tertiary, inherit);
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-ui-book-bar {
    transition: none;
  }
}
`;

/**
 * 本版本的样式标签 id。
 *
 * 不能固定成一个 id：各个消费包是**独立打包**的，核心更新后装回旧版行情页时，
 * 旧副本先注入的标签会让新组件缺样式。带上内容版本号后，新副本会追加自己的
 * 一份（CSS 是累积的，重复规则无害），旧副本也不会被删。
 */
export const UI_PRIMITIVES_STYLE_ID = `dsh-invest-ui-primitives-styles-${versionOf(UI_PRIMITIVES_CSS)}`;

/**
 * 幂等注入共享样式。
 * @param doc - 目标文档；Node/SSR 下可传 undefined。
 * @returns 移除本次注入的函数；本版本已存在时是 no-op。
 */
export function ensureUiPrimitivesStyles(doc: Document | undefined = typeof document === 'undefined' ? undefined : document): () => void {
  if (doc === undefined) return () => { /* SSR：没有 DOM 可注入 */ };
  const existing = doc.getElementById(UI_PRIMITIVES_STYLE_ID);
  if (existing !== null) return () => { /* 本版本已由另一个实例注入 */ };
  const style = doc.createElement('style');
  style.id = UI_PRIMITIVES_STYLE_ID;
  style.textContent = UI_PRIMITIVES_CSS;
  doc.head.appendChild(style);
  return () => { style.remove(); };
}
