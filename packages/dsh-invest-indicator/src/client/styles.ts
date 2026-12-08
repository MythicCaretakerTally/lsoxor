// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 指标选择器的样式表。
 *
 * 包内自带一份：核心只保留通用 dialog 宿主的定位，选择器卸载后不会留下半套样式。
 *
 * @module dsh-invest-indicator/client/styles
 */

const CSS = String.raw`/* ── 指标选择器（native + 指标库） ─────────────────────────────────── */
.dsh-invest-chart-dialog-host {
  position: fixed;
  inset: 0;
  z-index: 1300;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.62);
}

.dsh-invest-chart-dialog-host.is-panel {
  position: relative;
  inset: auto;
  z-index: auto;
  height: 100%;
  min-height: 0;
  padding: 0;
  background: transparent;
}

.dsh-invest-indicator-dialog {
  position: relative;
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  width: min(1180px, calc(100vw - 48px));
  height: min(760px, calc(100vh - 48px));
  overflow: hidden;
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-bg-layer-1, #1b1b1f);
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 14px;
  box-shadow: 0 30px 90px rgba(0, 0, 0, 0.6);
}

.dsh-invest-chart-dialog-host.is-panel .dsh-invest-indicator-dialog,
.dsh-invest-indicator-dialog.is-panel {
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}

.dsh-invest-indicator-search {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
  height: 68px;
  padding: 0 20px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-indicator-search-icon {
  display: inline-flex;
  flex: none;
  color: var(--dsw-alias-label-tertiary, currentColor);
}

.dsh-invest-indicator-searchfield {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  min-width: 0;
}

.dsh-invest-indicator-search input {
  flex: 1 1 auto;
  min-width: 0;
  height: 36px;
  padding: 0 34px 0 0;
  color: var(--dsw-alias-label-primary, inherit);
  background: transparent;
  border: 0;
  outline: none;
  font: inherit;
  font-size: 20px;
  font-weight: 500;
}

.dsh-invest-indicator-search input::placeholder {
  color: var(--dsw-alias-label-tertiary, currentColor);
}

.dsh-invest-indicator-clear {
  position: absolute;
  right: 2px;
  top: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--dsw-alias-label-tertiary, currentColor);
  background: transparent;
  border: 0;
  border-radius: 50%;
  font: inherit;
  cursor: pointer;
  transform: translateY(-50%);
}

.dsh-invest-indicator-clear:hover {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}

.dsh-invest-indicator-count {
  flex: none;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-indicator-close {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  border: 0;
  border-radius: 8px;
  font: inherit;
  font-size: 20px;
  cursor: pointer;
}

.dsh-invest-indicator-close:hover {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}

.dsh-invest-indicator-filters {
  position: relative;
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
  height: 38px;
  padding: 0 14px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-indicator-filters-scroll {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}

.dsh-invest-indicator-filters-scroll::-webkit-scrollbar,
.dsh-invest-indicator-tabs::-webkit-scrollbar,
.dsh-invest-indicator-category-scroll::-webkit-scrollbar {
  display: none;
}

.dsh-invest-indicator-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.dsh-invest-indicator-tab,
.dsh-invest-indicator-category {
  flex: none;
  padding: 4px 11px;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  border: 0;
  border-radius: 7px;
  font: inherit;
  font-size: 13.5px;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-indicator-tab.is-active,
.dsh-invest-indicator-category.is-active {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
  font-weight: 500;
}

.dsh-invest-indicator-source-divider {
  flex: none;
  width: 1px;
  height: 18px;
  margin: 0 4px;
  background: var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-indicator-sources {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
}

.dsh-invest-indicator-source-chip {
  flex: none;
  height: 26px;
  padding: 0 9px;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  border: 1px solid transparent;
  border-radius: 6px;
  font: inherit;
  font-size: 11.5px;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-indicator-source-chip:hover {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}

.dsh-invest-indicator-source-chip[aria-pressed="true"] {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
  border-color: var(--dsw-alias-border-l1, currentColor);
  font-weight: 600;
}

.dsh-invest-indicator-source-add {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 6px;
  font: inherit;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.dsh-invest-indicator-source-add:hover {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}

.dsh-invest-indicator-source-add.is-mobile {
  display: none;
  margin-left: 2px;
}

.dsh-invest-indicator-source-row {
  display: none;
  position: relative;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  padding: 2px 12px 0;
}

.dsh-invest-indicator-source-mobile {
  display: none;
  flex: 1 1 auto;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  height: 36px;
  padding: 0 8px;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  border: 0;
  border-radius: 7px;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.dsh-invest-indicator-source-mobile:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}

.dsh-invest-indicator-source-mobile svg {
  color: var(--dsw-alias-label-tertiary, currentColor);
}

.dsh-invest-indicator-source-menu-status {
  padding: 6px 8px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10.5px;
}

.dsh-invest-indicator-source-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 12px;
  z-index: 8;
  min-width: 180px;
  padding: 4px;
  background: var(--dsw-alias-bg-layer-1, #1b1b1f);
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 8px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
}

.dsh-invest-indicator-source-menu button {
  display: flex;
  width: 100%;
  align-items: center;
  padding: 7px 8px;
  color: var(--dsw-alias-label-primary, inherit);
  background: transparent;
  border: 0;
  border-radius: 5px;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-indicator-source-menu button:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}

.dsh-invest-indicator-categories {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 6px 18px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-indicator-category-scroll {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.dsh-invest-indicator-category { /* dup-ok: 分类 chip 的紧凑尺寸 */
  height: 26px;
  font-size: 11.5px;
}

.dsh-invest-indicator-sort {
  flex: none;
  height: 28px;
  padding: 0 7px;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: var(--dsw-alias-bg-layer-1, transparent);
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 6px;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-indicator-body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
}

.dsh-invest-indicator-list {
  flex: 1 1 56%;
  min-width: 0;
  padding: 0 18px 18px;
  overflow: auto;
  border-right: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-indicator-detail {
  display: flex;
  flex: 1 1 44%;
  flex-direction: column;
  min-width: 0;
  padding: 20px 22px;
  overflow: auto;
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #000) 3%, var(--dsw-alias-bg-layer-1, #fff));
}

.dsh-invest-indicator-manage-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  margin: 10px 0 4px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 8px;
}

.dsh-invest-indicator-row-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
  border-radius: 8px;
}

.dsh-invest-indicator-manage-main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-indicator-manage-title {
  font-size: 13px;
  font-weight: 600;
}

.dsh-invest-indicator-manage-sub {
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 11px;
}

.dsh-invest-indicator-manage-trigger {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 6px;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-indicator-section {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 14px 2px 6px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  background: var(--dsw-alias-bg-layer-1, #1b1b1f);
  font-size: 11px;
}

.dsh-invest-indicator-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 58px;
  padding: 6px 8px;
  color: inherit;
  text-align: left;
  background: transparent;
  border: 0;
  border-radius: 6px;
  font: inherit;
  cursor: pointer;
}

.dsh-invest-indicator-row:hover,
.dsh-invest-indicator-row.is-focused {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}

.dsh-invest-indicator-row.is-disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.dsh-invest-indicator-tile svg {
  display: block;
}

.dsh-invest-indicator-tile {
  display: grid;
  flex: none;
  place-items: center;
  width: 30px;
  height: 30px;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
  border-radius: 8px;
  font-size: 12px;
}

.dsh-invest-indicator-tile.is-lg {
  width: 44px;
  height: 44px;
  border-radius: 11px;
  font-size: 15px;
}

.dsh-invest-indicator-name {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-indicator-title-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-indicator-title-line strong {
  overflow: hidden;
  font-size: 14px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-indicator-name small {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-indicator-row-name {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-indicator-row-name strong {
  overflow: hidden;
  font-size: 14px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-indicator-row-name small {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-indicator-pill {
  flex: none;
  padding: 1px 5px;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
  border-radius: 4px;
  font-size: 9.5px;
  font-weight: 500;
  white-space: nowrap;
}

.dsh-invest-indicator-pill.is-official {
  color: var(--dsw-alias-brand-primary, #4d6bfe);
  background: var(--dsw-alias-brand-soft, rgba(77, 107, 254, 0.14));
}

.dsh-invest-indicator-pill.is-thirdparty {
  color: var(--dsw-alias-state-warn-primary, #b54708);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #b54708) 12%, transparent);
}

.dsh-invest-indicator-state {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  color: var(--dsw-alias-brand-primary, #4d6bfe);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}

.dsh-invest-indicator-add,
.dsh-invest-indicator-remove {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  border: 0;
  border-radius: 7px;
  font: inherit;
  font-size: 18px;
  cursor: pointer;
}

.dsh-invest-indicator-add:hover {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}

.dsh-invest-indicator-remove { /* dup-ok: 删除按钮比加号更弱 */
  font-size: 16px;
  color: var(--dsw-alias-label-tertiary, currentColor);
}

.dsh-invest-indicator-remove:hover {
  color: var(--dsw-alias-state-error-primary, #f6465d);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}

.dsh-invest-indicator-banner,
.dsh-invest-indicator-empty {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 0;
  padding: 10px 12px;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
  border-radius: 8px;
  font-size: 12px;
}

.dsh-invest-indicator-empty { /* dup-ok: 空态比内联条更高 */
  flex-direction: column;
  justify-content: center;
  padding: 48px 16px;
  text-align: center;
}

.dsh-invest-indicator-empty button,
.dsh-invest-indicator-retry,
.dsh-invest-indicator-more button {
  padding: 4px 9px;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 6px;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-indicator-retry {
  margin-left: auto;
  padding: 2px 0;
  color: var(--dsw-alias-brand-primary, #4d6bfe);
  border: 0;
}

.dsh-invest-indicator-more {
  display: flex;
  justify-content: center;
  padding: 12px 0;
}

.dsh-invest-indicator-skeleton {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 58px;
  padding: 6px 8px;
}

.dsh-invest-indicator-skeleton i {
  display: block;
  width: 30px;
  height: 30px;
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
  border-radius: 8px;
  animation: dsh-invest-indicator-pulse 1.4s ease-in-out infinite;
}

.dsh-invest-indicator-skeleton i:nth-child(2) {
  width: 40%;
  height: 11px;
}

.dsh-invest-indicator-skeleton i:nth-child(3) {
  width: 22%;
  height: 9px;
  margin-left: auto;
}

@keyframes dsh-invest-indicator-pulse {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 1; }
}

.dsh-invest-indicator-detail-head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.dsh-invest-indicator-heading {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.dsh-invest-indicator-detail-title {
  overflow: hidden;
  font-size: 22px;
  font-weight: 500;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}


.dsh-invest-indicator-favorite {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--dsw-alias-label-tertiary, currentColor);
  background: transparent;
  border: 0;
  border-radius: 7px;
  font: inherit;
  font-size: 18px;
  cursor: pointer;
}

.dsh-invest-indicator-favorite:hover {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}

.dsh-invest-indicator-favorite svg {
  display: block;
}

.dsh-invest-indicator-favorite[aria-pressed="true"] {
  color: var(--dsw-alias-brand-primary, #4d6bfe);
}
.dsh-invest-indicator-detail-sub {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-indicator-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 14px;
}

.dsh-invest-indicator-badge {
  padding: 2px 7px;
  color: var(--dsw-alias-label-secondary, currentColor);
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 5px;
  font-size: 10.5px;
}

.dsh-invest-indicator-badge.is-native,
.dsh-invest-indicator-badge.is-family,
.dsh-invest-indicator-badge.is-placement,
.dsh-invest-indicator-badge.is-params {
  color: var(--dsw-alias-label-secondary, currentColor);
  background: color-mix(in srgb, var(--dsw-alias-label-secondary, #888) 13%, transparent);
  border-color: transparent;
}

.dsh-invest-indicator-badge.is-official {
  color: var(--dsw-alias-state-success-primary, #18a058);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #18a058) 14%, transparent);
  border-color: transparent;
}

.dsh-invest-indicator-badge.is-thirdparty {
  color: var(--dsw-alias-state-warn-primary, #d97706);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d97706) 15%, transparent);
  border-color: transparent;
}

.dsh-invest-indicator-badge.is-my,
.dsh-invest-indicator-badge.is-global,
.dsh-invest-indicator-badge.is-pine {
  color: var(--dsw-alias-brand-primary, #4d6bfe);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4d6bfe) 13%, transparent);
  border-color: transparent;
}

.dsh-invest-indicator-badge.is-workspace {
  color: var(--dsw-alias-label-secondary, currentColor);
  background: color-mix(in srgb, var(--dsw-alias-label-secondary, #888) 12%, transparent);
  border-color: transparent;
}

.dsh-invest-indicator-badge.is-beta {
  color: var(--dsw-alias-state-error-primary, #f6465d);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #f6465d) 13%, transparent);
  border-color: transparent;
}

.dsh-invest-indicator-preview {
  position: relative;
  flex: 1 1 auto;
  min-height: 140px;
  margin: 14px 0 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 8px;
}

.dsh-invest-indicator-preview svg {
  display: block;
  width: 100%;
  height: 100%;
}

.dsh-invest-indicator-preview .grid {
  stroke: var(--dsw-alias-border-l1, currentColor);
  stroke-width: 1;
  opacity: 0.55;
}

.dsh-invest-indicator-preview .sep {
  stroke: var(--dsw-alias-border-l1, currentColor);
  stroke-width: 1;
}

.dsh-invest-indicator-preview .price {
  fill: none;
  stroke: var(--dsw-alias-label-tertiary, currentColor);
  stroke-width: 1.2;
  opacity: 0.75;
}

.dsh-invest-indicator-preview .main {
  fill: none;
  stroke: var(--dsw-alias-brand-primary, #4d6bfe);
  stroke-width: 1.8;
}

.dsh-invest-indicator-preview .alt {
  fill: none;
  stroke: var(--dsw-alias-state-warn-primary, #b54708);
  stroke-width: 1.4;
  opacity: 0.9;
}

.dsh-invest-indicator-preview .band {
  fill: color-mix(in srgb, var(--dsw-alias-brand-primary, #4d6bfe) 14%, transparent);
  stroke: none;
}

.dsh-invest-indicator-preview .dash,
.dsh-invest-indicator-preview .zero {
  stroke: var(--dsw-alias-label-tertiary, currentColor);
  stroke-width: 1;
  opacity: 0.55;
}

.dsh-invest-indicator-preview .dash {
  stroke-dasharray: 3 3;
}

.dsh-invest-indicator-preview .zero { /* dup-ok: 零轴比 30/70 虚线更密 */
  stroke-dasharray: 2 3;
}

.dsh-invest-indicator-preview .dot {
  fill: var(--dsw-alias-brand-primary, #4d6bfe);
}

.dsh-invest-indicator-preview .bar-up {
  fill: var(--dsw-alias-state-success-primary, #12b76a);
}

.dsh-invest-indicator-preview .bar-down {
  fill: var(--dsw-alias-state-error-primary, #f04438);
}

.dsh-invest-indicator-preview-label {
  position: absolute;
  top: 7px;
  right: 9px;
  padding: 1px 5px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  background: var(--dsw-alias-bg-layer-1, #fff);
  border-radius: 4px;
  font-size: 9px;
  letter-spacing: 0.08em;
}

.dsh-invest-indicator-desc {
  margin: 14px 0 0;
  color: var(--dsw-alias-label-secondary, currentColor);
  font-size: 13px;
  line-height: 1.6;
}

.dsh-invest-indicator-code {
  margin-top: 16px;
  padding-top: 2px;
  border-top: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-indicator-code-toggle svg {
  transition: transform 120ms ease;
}

.dsh-invest-indicator-code-toggle[aria-expanded="true"] svg {
  transform: rotate(180deg);
}

.dsh-invest-indicator-code-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 10px 0;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  border: 0;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-indicator-code pre {
  max-height: 240px;
  margin: 0 0 4px;
  padding: 10px 12px;
  overflow: auto;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1.55;
}

.dsh-invest-indicator-meta-grid {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dsh-invest-indicator-meta-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--dsw-alias-label-secondary, currentColor);
  font-size: 11px;
}

.dsh-invest-indicator-meta-label {
  flex: none;
  min-width: 28px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10px;
}

.dsh-invest-indicator-meta-value {
  overflow: hidden;
  color: var(--dsw-alias-label-secondary, currentColor);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-indicator-meta-value.is-strong {
  color: var(--dsw-alias-label-primary, inherit);
  font-weight: 500;
}

.dsh-invest-indicator-meta-sep {
  color: var(--dsw-alias-label-tertiary, currentColor);
}

.dsh-invest-indicator-loading-source {
  margin: 4px 0;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 11px;
}

.dsh-invest-indicator-attribution {
  margin-top: 14px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10.5px;
}

.dsh-invest-indicator-my-actions {
  display: flex;
  gap: 8px;
  margin-top: 16px;
}

.dsh-invest-indicator-my-actions .dsh-invest-indicator-btn {
  flex: 1;
}

.dsh-invest-indicator-detail-section {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-indicator-detail-section h4 {
  margin: 0 0 6px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.dsh-invest-indicator-detail-section .dsh-invest-indicator-desc {
  margin: 0;
}

.dsh-invest-indicator-formula {
  margin: 0;
  padding: 9px 10px;
  overflow: auto;
  overflow-wrap: anywhere;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 7px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1.55;
  white-space: pre-wrap;
}

.dsh-invest-indicator-params {
  display: flex;
  flex-direction: column;
  gap: 1px;
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 7px;
}

.dsh-invest-indicator-param {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 7px 9px;
  border-top: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-indicator-param:first-child {
  border-top: 0;
}

.dsh-invest-indicator-param > div {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  min-width: 0;
  font-size: 11.5px;
}

.dsh-invest-indicator-param b {
  color: var(--dsw-alias-label-primary, inherit);
  font-weight: 500;
}

.dsh-invest-indicator-param-copy.dsh-invest-indicator-param-copy {
  padding: 0 8px;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1;
}

.dsh-invest-indicator-param-copy.dsh-invest-indicator-param-copy:hover {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}

.dsh-invest-indicator-param-value {
  min-width: 0;
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-indicator-param-copy.is-copied {
  color: var(--dsw-alias-state-success-primary, #18a058);
}

.dsh-invest-indicator-param small {
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10.5px;
  line-height: 1.45;
}

.dsh-invest-indicator-more {
  margin: 5px 0 0;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10.5px;
}

.dsh-invest-indicator-more button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  padding: 3px 0;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  border: 0;
  font: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.dsh-invest-indicator-more button svg {
  transition: transform 120ms ease;
}

.dsh-invest-indicator-more button[aria-expanded="true"] svg {
  transform: rotate(180deg);
}

.dsh-invest-indicator-guide {
  padding-left: 17px;
  margin: 0;
  color: var(--dsw-alias-label-secondary, currentColor);
  font-size: 12px;
  line-height: 1.65;
}

.dsh-invest-indicator-guide li + li {
  margin-top: 4px;
}

.dsh-invest-indicator-guide.is-caution {
  color: var(--dsw-alias-state-warn-primary, #b54708);
}

.dsh-invest-indicator-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.dsh-invest-indicator-tags span {
  padding: 3px 7px;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
  border-radius: 5px;
  font-size: 10.5px;
}

.dsh-invest-indicator-related {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.dsh-invest-indicator-related button {
  padding: 3px 7px;
  color: var(--dsw-alias-brand-primary, #4d6bfe);
  background: transparent;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 5px;
  font: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.dsh-invest-indicator-related button:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}

.dsh-invest-indicator-pine {
  position: relative;
  margin-top: 4px;
}

.dsh-invest-indicator-pine pre {
  max-height: 320px;
  margin: 0;
  padding: 30px 12px 10px;
  overflow: auto;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 7px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1.55;
  tab-size: 2;
}

.dsh-invest-indicator-copy {
  position: absolute;
  top: 6px;
  right: 7px;
  z-index: 1;
  padding: 2px 7px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  background: var(--dsw-alias-bg-layer-1, transparent);
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 5px;
  font: inherit;
  font-size: 9.5px;
  cursor: pointer;
}

.dsh-invest-indicator-copy:hover {
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-invest-indicator-pine .tok-comment {
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-style: italic;
}

.dsh-invest-indicator-pine .tok-string {
  color: var(--dsw-alias-state-success-primary, #12b76a);
}

.dsh-invest-indicator-pine .tok-number {
  color: var(--dsw-alias-state-warn-primary, #b54708);
}

.dsh-invest-indicator-pine .tok-keyword {
  color: var(--dsw-alias-brand-primary, #4d6bfe);
  font-weight: 600;
}

.dsh-invest-indicator-tooltip {
  position: fixed;
  z-index: 1400;
  max-width: 220px;
  padding: 5px 8px;
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-bg-layer-1, #1b1b1f);
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 6px;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.22);
  font-size: 11.5px;
  line-height: 1.45;
  pointer-events: none;
}

.dsh-invest-indicator-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.dsh-invest-indicator-footer {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
  min-height: 58px;
  padding: 0 18px;
  border-top: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-indicator-hints {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 11px;
  white-space: nowrap;
}

.dsh-invest-indicator-hints kbd {
  padding: 2px 5px;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 4px;
  font: inherit;
  font-size: 10px;
}

.dsh-invest-indicator-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.dsh-invest-indicator-btn {
  height: 32px;
  padding: 0 14px;
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-indicator-pine-icon {
  display: none;
}

.dsh-invest-indicator-btn.is-ghost {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  border: 1px solid transparent;
}

.dsh-invest-indicator-btn.is-outline {
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-indicator-pine-icon {
  display: none;
}

.dsh-invest-indicator-btn.is-ghost {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 6px;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  border: 1px solid transparent;
}

.dsh-invest-indicator-btn.is-primary {
  color: var(--dsw-alias-label-primary-foreground, #fff);
  background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, #4d6bfe));
  border: 1px solid var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, #4d6bfe));
}

.dsh-invest-indicator-btn.is-danger {
  color: var(--dsw-alias-state-error-primary, #f6465d);
  background: transparent;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-indicator-btn:disabled {
  color: var(--dsw-alias-label-tertiary, currentColor);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
  border-color: var(--dsw-alias-border-l1, currentColor);
  cursor: not-allowed;
}

.dsh-invest-indicator-confirm-backdrop {
  position: absolute;
  inset: 0;
  z-index: 24;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.45);
}

.dsh-invest-indicator-confirm {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: min(420px, 100%);
  padding: 18px;
  background: var(--dsw-alias-bg-layer-1, #1b1b1f);
  border: 1px solid var(--dsw-alias-brand-primary, #4d6bfe);
  border-radius: 10px;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.24);
}

.dsh-invest-indicator-confirm h4 {
  margin: 0 0 6px;
  font-size: 14px;
}

.dsh-invest-indicator-confirm p {
  margin: 4px 0;
  color: var(--dsw-alias-label-secondary, currentColor);
  font-size: 12px;
  line-height: 1.55;
}

.dsh-invest-indicator-confirm .dsh-invest-indicator-actions {
  margin-top: 10px;
  margin-left: 0;
  justify-content: flex-end;
}

.dsh-invest-indicator-confirm-row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 0;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 11px;
}

.dsh-invest-indicator-confirm-row b {
  overflow: hidden;
  color: var(--dsw-alias-label-primary, inherit);
  font-weight: 500;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-source-backdrop {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.45);
}

.dsh-invest-source-dialog {
  display: flex;
  flex-direction: column;
  width: min(640px, 100%);
  max-height: calc(100% - 32px);
  overflow: hidden;
  background: var(--dsw-alias-bg-layer-1, #1b1b1f);
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 12px;
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.28);
}

.dsh-invest-source-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 20px 12px;
}

.dsh-invest-source-head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.3;
}

.dsh-invest-source-head .dsh-invest-indicator-close {
  margin-left: auto;
}

.dsh-invest-source-body {
  min-height: 0;
  padding: 0 20px 20px;
  overflow: auto;
}

.dsh-invest-source-section {
  margin-top: 14px;
}

.dsh-invest-source-section > h3 {
  margin: 0 0 6px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.dsh-invest-source-list {
  padding: 0;
  margin: 0;
  overflow: hidden;
  list-style: none;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 8px;
}

.dsh-invest-source-row {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 10px;
  border-top: 1px solid var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-source-row:first-child {
  border-top: 0;
}

.dsh-invest-source-mark {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  color: var(--dsw-alias-brand-primary, #4d6bfe);
  background: var(--dsw-alias-brand-soft, rgba(77, 107, 254, 0.14));
  border-radius: 6px;
  font-size: 10px;
  font-weight: 700;
}

.dsh-invest-source-main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-source-main b {
  overflow: hidden;
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-source-main small {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-source-status {
  flex: none;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10px;
  white-space: nowrap;
}

.dsh-invest-source-status.is-ready {
  color: var(--dsw-alias-state-success-primary, #12b76a);
}

.dsh-invest-source-status.is-error {
  color: var(--dsw-alias-state-warn-primary, #b54708);
}

.dsh-invest-source-retry {
  flex: none;
  padding: 0;
  color: var(--dsw-alias-brand-primary, #4d6bfe);
  background: transparent;
  border: 0;
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.dsh-invest-source-retry:disabled {
  color: var(--dsw-alias-label-tertiary, currentColor);
  cursor: not-allowed;
}

.dsh-invest-source-empty {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 10px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  border: 1px dashed var(--dsw-alias-border-l1, currentColor);
  border-radius: 7px;
  font-size: 11px;
}

.dsh-invest-source-empty button {
  padding: 2px 7px;
  color: var(--dsw-alias-brand-primary, #4d6bfe);
  background: transparent;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 5px;
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.dsh-invest-source-history-button {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  color: var(--dsw-alias-label-tertiary, currentColor);
  background: transparent;
  border: 0;
  border-radius: 5px;
  cursor: pointer;
}

.dsh-invest-source-history-button:hover {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}

.dsh-invest-source-preview {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 7px 9px;
  margin: 0 0 6px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
  border-radius: 7px;
}

.dsh-invest-source-preview-head,
.dsh-invest-source-preview-row,
.dsh-invest-source-preview-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 10.5px;
}

.dsh-invest-source-preview-head {
  color: var(--dsw-alias-label-tertiary, currentColor);
}

.dsh-invest-source-preview-head button {
  display: inline-flex;
  padding: 0;
  color: var(--dsw-alias-label-tertiary, currentColor);
  background: transparent;
  border: 0;
  cursor: pointer;
}

.dsh-invest-source-preview-row {
  color: var(--dsw-alias-label-secondary, currentColor);
}

.dsh-invest-source-preview-counts {
  display: flex;
  gap: 8px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10px;
}

.dsh-invest-source-preview-actions {
  justify-content: flex-end;
}

.dsh-invest-source-preview-actions button {
  padding: 2px 7px;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 4px;
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.dsh-invest-source-preview-actions button:last-child {
  color: var(--dsw-alias-label-primary-foreground, #fff);
  background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, #4d6bfe));
  border-color: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, #4d6bfe));
}

.dsh-invest-source-preview-actions button:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.dsh-invest-source-history {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 7px 9px;
  margin: 0 0 6px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
  border-radius: 7px;
}

.dsh-invest-source-history-head,
.dsh-invest-source-history-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 10.5px;
}

.dsh-invest-source-history-head {
  color: var(--dsw-alias-label-tertiary, currentColor);
}

.dsh-invest-source-history-head button {
  display: inline-flex;
  padding: 0;
  color: var(--dsw-alias-label-tertiary, currentColor);
  background: transparent;
  border: 0;
  cursor: pointer;
}

.dsh-invest-source-history-row {
  color: var(--dsw-alias-label-secondary, currentColor);
}

.dsh-invest-source-history-row button {
  padding: 1px 5px;
  color: var(--dsw-alias-brand-primary, #4d6bfe);
  background: transparent;
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 4px;
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.dsh-invest-source-history-current {
  color: var(--dsw-alias-state-success-primary, #12b76a);
}

.dsh-invest-source-history-empty {
  color: var(--dsw-alias-label-tertiary, currentColor);
  font-size: 10.5px;
}

.dsh-invest-source-remove {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  color: var(--dsw-alias-label-tertiary, currentColor);
  background: transparent;
  border: 0;
  border-radius: 5px;
  font: inherit;
  font-size: 15px;
  cursor: pointer;
}

.dsh-invest-source-remove:hover {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}

.dsh-invest-source-form {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.dsh-invest-source-transport {
  display: flex;
  gap: 4px;
  align-self: flex-start;
  padding: 2px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
  border-radius: 6px;
}

.dsh-invest-source-transport button {
  padding: 4px 9px;
  color: var(--dsw-alias-label-tertiary, currentColor);
  background: transparent;
  border: 0;
  border-radius: 4px;
  font: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.dsh-invest-source-transport button.is-active {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-bg-layer-1, #fff);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
}

.dsh-invest-source-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--dsw-alias-label-secondary, currentColor);
  font-size: 10.5px;
}

.dsh-invest-source-field em {
  color: var(--dsw-alias-state-error-primary, #f04438);
  font-style: normal;
}

.dsh-invest-source-field input {
  height: 32px;
  padding: 0 9px;
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
}

.dsh-invest-source-field input[aria-invalid="true"] {
  border-color: var(--dsw-alias-state-error-primary, #f04438);
}

.dsh-invest-indicator-save-code {
  min-height: 220px;
  padding: 8px 9px;
  resize: vertical;
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
  border: 1px solid var(--dsw-alias-border-l1, currentColor);
  border-radius: 6px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1.5;
}

.dsh-invest-source-notice {
  padding: 7px 9px;
  margin: 2px 0 0;
  color: var(--dsw-alias-label-secondary, currentColor);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #b54708) 10%, transparent);
  border-radius: 6px;
  font-size: 10.5px;
  line-height: 1.45;
}

.dsh-invest-source-error-text {
  margin: 0;
  color: var(--dsw-alias-state-error-primary, #f04438);
  font-size: 10.5px;
}

.dsh-invest-source-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 2px;
}

.dsh-invest-source-actions button {
  height: 30px;
  padding: 0 12px;
  color: var(--dsw-alias-label-primary-foreground, #fff);
  background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, #4d6bfe));
  border: 1px solid var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, #4d6bfe));
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.dsh-invest-source-actions button.is-ghost {
  color: var(--dsw-alias-label-secondary, currentColor);
  background: transparent;
  border-color: var(--dsw-alias-border-l1, currentColor);
}

.dsh-invest-source-actions button:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.dsh-invest-indicator-tab:focus-visible,
.dsh-invest-indicator-category:focus-visible,
.dsh-invest-indicator-row:focus-visible,
.dsh-invest-indicator-add:focus-visible,
.dsh-invest-indicator-remove:focus-visible,
.dsh-invest-indicator-btn:focus-visible,
.dsh-invest-indicator-close:focus-visible,
.dsh-invest-source-remove:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 1px;
}

@container (max-width: 720px) {
  .dsh-invest-indicator-body {
    flex-direction: column;
  }

  .dsh-invest-indicator-list {
    flex: 1 1 55%;
    border-right: 0;
    border-bottom: 1px solid var(--dsw-alias-border-l1, currentColor);
  }

  .dsh-invest-indicator-detail {
    flex: 1 1 45%;
  }
}

@container (max-width: 560px) {
  .dsh-invest-indicator-search {
    height: 56px;
    gap: 8px;
    padding: 0 12px;
  }

  .dsh-invest-indicator-search input {
    height: 40px;
    font-size: 16px;
    font-weight: 400;
  }

  .dsh-invest-indicator-count,
  .dsh-invest-indicator-hints {
    display: none;
  }

  .dsh-invest-indicator-filters {
    height: 44px;
    padding: 0 12px;
  }

  .dsh-invest-indicator-sources,
  .dsh-invest-indicator-source-divider {
    display: none;
  }

  .dsh-invest-indicator-source-row {
    display: flex;
  }

  .dsh-invest-indicator-source-mobile {
    display: flex;
    align-items: center;
  }

  .dsh-invest-indicator-list {
    flex: 1 1 50%;
    padding: 0 12px 12px;
  }

  .dsh-invest-indicator-detail {
    flex: 1 1 50%;
    padding: 14px;
  }

  .dsh-invest-indicator-preview {
    min-height: 112px;
    margin-top: 12px;
  }

  .dsh-invest-indicator-footer {
    min-height: 64px;
    padding: 0 12px max(10px, env(safe-area-inset-bottom));
  }

  .dsh-invest-indicator-actions {
    width: 100%;
  }

  .dsh-invest-indicator-btn.is-primary {
    flex: 1;
  }

  .dsh-invest-indicator-btn.is-outline {
    display: none;
  }

  .dsh-invest-source-backdrop {
    padding: 0;
  }

  .dsh-invest-source-dialog {
    width: 100%;
    height: 100%;
    max-height: none;
    border: 0;
    border-radius: 0;
  }
}

@container (max-width: 480px) {
  .dsh-invest-indicator-list {
    flex: 1 1 52%;
  }

  .dsh-invest-indicator-detail {
    flex: 1 1 48%;
    padding: 10px 12px;
  }

  .dsh-invest-indicator-detail-title {
    font-size: 18px;
  }

  .dsh-invest-indicator-tile.is-lg {
    width: 36px;
    height: 36px;
  }

  .dsh-invest-indicator-badges {
    margin-top: 10px;
  }

  .dsh-invest-indicator-preview {
    min-height: 96px;
    margin-top: 10px;
  }
}

@container (max-width: 360px) {
  .dsh-invest-indicator-tabs {
    gap: 1px;
  }

  .dsh-invest-indicator-tab {
    padding: 4px 5px;
    font-size: 10.5px;
  }

  .dsh-invest-indicator-pill {
    display: none;
  }

  .dsh-invest-indicator-preview {
    min-height: 80px;
  }

  .dsh-invest-indicator-tab {
    padding: 4px 8px;
    font-size: 12px;
  }

  .dsh-invest-indicator-category {
    padding: 3px 6px;
    font-size: 10.5px;
  }
}

@container (max-width: 640px) {
  .dsh-invest-indicator-dialog.is-mobile .dsh-invest-indicator-detail {
    display: none;
  }

  .dsh-invest-indicator-dialog.is-mobile .dsh-invest-indicator-list {
    flex: 1 1 auto;
  }

  .dsh-invest-indicator-dialog.is-mobile .dsh-invest-indicator-manage-row {
    display: none;
  }

  .dsh-invest-indicator-dialog.is-mobile .dsh-invest-indicator-category-scroll {
    flex: 1 1 auto;
    min-width: 0;
  }

  .dsh-invest-indicator-dialog.is-mobile .dsh-invest-indicator-sort {
    display: none;
  }

  .dsh-invest-indicator-sort-mobile {
    display: none;
  }

  .dsh-invest-indicator-dialog.is-mobile .dsh-invest-indicator-sort-mobile {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 28px;
    padding: 0;
    color: var(--dsw-alias-label-tertiary, currentColor);
    background: transparent;
    border: 1px solid var(--dsw-alias-border-l1, currentColor);
    border-radius: 6px;
    font: inherit;
    font-size: 15px;
    cursor: pointer;
  }

  .dsh-invest-indicator-dialog.is-mobile .dsh-invest-indicator-search .dsh-invest-indicator-close {
    display: none;
  }

  .dsh-invest-indicator-dialog.is-mobile .dsh-invest-indicator-source-menu {
    right: 12px;
    left: 12px;
    min-width: 0;
  }

  .dsh-invest-indicator-mobile-back {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    color: var(--dsw-alias-label-secondary, currentColor);
    background: transparent;
    border: 0;
    border-radius: 6px;
    font: inherit;
    font-size: 20px;
    line-height: 1;
    cursor: pointer;
  }

  .dsh-invest-indicator-mobile-detail-head {
    display: none;
  }

  .dsh-invest-indicator-dialog.is-mobile-detail .dsh-invest-indicator-search,
  .dsh-invest-indicator-dialog.is-mobile-detail .dsh-invest-indicator-filters,
  .dsh-invest-indicator-dialog.is-mobile-detail .dsh-invest-indicator-source-row,
  .dsh-invest-indicator-dialog.is-mobile-detail .dsh-invest-indicator-categories {
    display: none;
  }

  .dsh-invest-indicator-dialog.is-mobile-detail .dsh-invest-indicator-body {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .dsh-invest-indicator-dialog.is-mobile-detail .dsh-invest-indicator-list {
    display: none;
  }

  .dsh-invest-indicator-dialog.is-mobile-detail .dsh-invest-indicator-detail {
    display: flex;
    flex: 1 1 auto;
    width: 100%;
    min-width: 0;
    min-height: 0;
    padding: 12px;
    overflow-x: hidden;
    overflow-y: auto;
    border: 0;
    box-sizing: border-box;
  }

  .dsh-invest-indicator-dialog.is-mobile-detail .dsh-invest-indicator-mobile-detail-head {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: -4px 0 6px;
    color: var(--dsw-alias-label-secondary, currentColor);
    font-size: 12px;
    font-weight: 600;
  }

  .dsh-invest-indicator-dialog.is-mobile .dsh-invest-indicator-btn.is-pine {
    flex: none;
    width: 40px;
    padding: 0;
  }

  .dsh-invest-indicator-dialog.is-mobile .dsh-invest-indicator-pine-label {
    display: none;
  }

  .dsh-invest-indicator-dialog.is-mobile .dsh-invest-indicator-pine-icon {
    display: inline-flex;
    align-items: center;
  }

  .dsh-invest-indicator-dialog.is-mobile-detail .dsh-invest-indicator-footer {
    min-height: 64px;
  }
}

@media (pointer: coarse) {
  .dsh-invest-symbol-search-input {
    min-height: 40px;
    font-size: 16px;
  }
  .dsh-invest-symbol-search-close {
    width: 40px;
    height: 40px;
  }
  .dsh-invest-symbol-search-tab {
    min-height: 40px;
  }
  .dsh-invest-symbol-search-expander {
    width: 40px;
    height: 40px;
  }
  .dsh-invest-symbol-search-retry {
    min-height: 40px;
  }
  .dsh-invest-symbol-search-add,
  .dsh-invest-symbol-search-in-watchlist {
    width: 40px;
    height: 40px;
  }
  .dsh-invest-watchlist-add-close,
  .dsh-invest-watchlist-add-back {
    width: 40px;
    height: 40px;
  }

  .dsh-invest-watchlist-add-tabs {
    height: 40px;
  }

  .dsh-invest-indicator-tab,
  .dsh-invest-indicator-category,
  .dsh-invest-indicator-close,
  .dsh-invest-indicator-add,
  .dsh-invest-indicator-btn {
    min-height: 40px;
  }

  .dsh-invest-indicator-close,
  .dsh-invest-indicator-add,
  .dsh-invest-indicator-remove,
  .dsh-invest-indicator-clear {
    width: 40px;
    height: 40px;
  }

  .dsh-invest-indicator-tab {
    display: inline-flex;
    align-items: center;
    padding-top: 0;
    padding-bottom: 0;
  }

  .dsh-invest-indicator-btn {
    height: 40px;
  }

  .dsh-invest-indicator-row {
    height: 56px;
  }

  .dsh-invest-indicator-search input {
    font-size: 16px;
  }

  .dsh-invest-watchlist-add-star,
  .dsh-invest-watchlist-add-tab {
    min-height: 40px;
  }

  .dsh-invest-watchlist-add-market {
    height: 40px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-indicator-skeleton i {
    animation: none;
  }
}

`;

const STYLE_ID = 'dsh-invest-indicator-styles';

/** 幂等注入。 */
export function ensureStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID) !== null) return;
  try {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
  } catch (error) {
    console.warn(`[dsh-invest-indicator] 样式注入失败(界面仍可读):${String(error)}`);
  }
}

/** 测试与诊断用。 */
export const STYLE_TEXT = CSS;
