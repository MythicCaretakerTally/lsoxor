// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Token Plan 页与「我的」行的样式。
 *
 * 版式是一张对账单:金额独占一行,点线引导的账目行,细线分隔;只有金额与主按钮
 * 是强视觉。三条与核心一致的规矩:每个顶层选择器以 `.dsh-invest-ai-` 开头;
 * 主题令牌只用宿主声明过的名字并带 fallback;响应式走容器查询。
 *
 * @module dsh-invest-ai/client/styles
 */

/** 样式表 id;幂等注入靠它。 */
export const AI_STYLE_ID = 'dsh-invest-ai-styles';

export const AI_CSS = `
.dsh-invest-ai-page {
  --ai-ink: var(--dsw-alias-label-primary, #e6e8eb);
  --ai-ink-2: var(--dsw-alias-label-secondary, #a8adb5);
  --ai-muted: var(--dsw-alias-label-tertiary, #8a8f98);
  --ai-line: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --ai-line-2: var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.45));
  --ai-bg: var(--dsw-alias-bg-base, transparent);
  --ai-surface: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.06));
  --ai-surface-2: var(--dsw-alias-bg-layer-2, rgba(128, 128, 128, 0.1));
  --ai-hover: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.1));
  --ai-accent: var(--dsw-alias-link, #4d8dff);
  --ai-ok: var(--dsw-alias-state-success-primary, #30a46c);
  --ai-warn: var(--dsw-alias-state-warn-primary, #d99a2b);
  --ai-bad: var(--dsw-alias-state-error-primary, #e5484d);
  --ai-primary: var(--dsw-alias-button-primary-fill, #1f2328);
  --ai-primary-hover: var(--dsw-alias-button-primary-hover, #2b3037);
  --ai-on-primary: var(--dsw-alias-label-primary-inverted, #ffffff);
  display: flex;
  flex: 1 0 auto;
  flex-direction: column;
  min-width: 0;
  color: var(--ai-ink);
  background: var(--ai-bg);
  container-type: inline-size;
  font-size: 13px;
  line-height: 1.5;
}

/*
 * 宿主 Modal portal 到 body,不在 .dsh-invest-ai-page 里:令牌要在这里再声明一份。
 * 首页的账号弹窗用的是自己的 Modal 类名,表单只带 .dsh-invest-ai-dialog-body;
 * 令牌不写在这层,输入框与按钮的颜色/边框会整条失效(看不见)。
 */
.dsh-invest-ai-dialog,
.dsh-invest-ai-dialog-body {
  --ai-ink: var(--dsw-alias-label-primary, #e6e8eb);
  --ai-ink-2: var(--dsw-alias-label-secondary, #a8adb5);
  --ai-muted: var(--dsw-alias-label-tertiary, #8a8f98);
  --ai-line: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --ai-line-2: var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.45));
  --ai-bg: var(--dsw-alias-bg-base, transparent);
  --ai-surface: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.06));
  --ai-surface-2: var(--dsw-alias-bg-layer-2, rgba(128, 128, 128, 0.1));
  --ai-hover: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.1));
  --ai-accent: var(--dsw-alias-link, #4d8dff);
  --ai-ok: var(--dsw-alias-state-success-primary, #30a46c);
  --ai-warn: var(--dsw-alias-state-warn-primary, #d99a2b);
  --ai-bad: var(--dsw-alias-state-error-primary, #e5484d);
  --ai-primary: var(--dsw-alias-button-primary-fill, #1f2328);
  --ai-primary-hover: var(--dsw-alias-button-primary-hover, #2b3037);
  --ai-on-primary: var(--dsw-alias-label-primary-inverted, #ffffff);
  color: var(--ai-ink);
  font-size: 13px;
  line-height: 1.5;
}

.dsh-invest-ai-dialog-body {
  display: flex;
  flex-direction: column;
  /* 窄屏重排按表单自己的宽度分档;宿主 Modal 在 390 视口下只给到 294px。 */
  container-type: inline-size;
}

.dsh-invest-ai-dialog-submit {
  width: 100%;
  min-height: 36px;
  margin-top: 2px;
}

.dsh-invest-ai-dialog-alt {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--ai-line);
}

.dsh-invest-ai-dialog-register {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--ai-line);
}

.dsh-invest-ai-dialog-register p {
  margin: 0;
  color: var(--ai-muted);
  font-size: 11.5px;
  line-height: 1.55;
}

.dsh-invest-ai-password {
  position: relative;
}

.dsh-invest-ai-password .dsh-invest-ai-input {
  padding-right: 38px;
}

.dsh-invest-ai-password-toggle {
  position: absolute;
  top: 50%;
  right: 4px;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 6px;
  color: var(--ai-muted);
  background: transparent;
  transform: translateY(-50%);
  cursor: pointer;
}

.dsh-invest-ai-password-toggle:focus-visible {
  outline: 2px solid var(--ai-accent);
  outline-offset: 1px;
}

.dsh-invest-ai-register-hint {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 4px;
  margin: 14px 0 0;
  color: var(--ai-muted);
  font-size: 11.5px;
  line-height: 1.55;
}

.dsh-invest-ai-turnstile {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 2px 0;
}

.dsh-invest-ai-turnstile .dsh-invest-ai-note {
  margin: 0;
}

.dsh-invest-ai-turnstile-open {
  width: 100%;
  justify-content: center;
  text-decoration: none;
}

.dsh-invest-ai-turnstile-open:hover {
  text-decoration: none;
}

.dsh-invest-ai-dialog-or {
  display: block;
  margin-bottom: 8px;
  color: var(--ai-muted);
  font-size: 11.5px;
}

.dsh-invest-ai-dialog .dsh-invest-ai-note {
  margin-top: 8px;
}

.dsh-invest-ai-head {
  position: sticky;
  top: 0;
  z-index: 2;
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  min-height: 52px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--ai-line);
  background: var(--dsw-alias-bg-base, #fff);
}

.dsh-invest-ai-back,
.dsh-invest-ai-icon-button {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  margin: 0;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 8px;
  color: var(--ai-ink-2);
  background: transparent;
  cursor: pointer;
}

.dsh-invest-ai-back:focus-visible,
.dsh-invest-ai-icon-button:focus-visible,
.dsh-invest-ai-button:focus-visible,
.dsh-invest-ai-link:focus-visible,
.dsh-invest-ai-head-link:focus-visible,
.dsh-invest-ai-input:focus-visible {
  outline: 2px solid var(--ai-accent);
  outline-offset: 2px;
}

.dsh-invest-ai-title {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  color: var(--ai-ink);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.01em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-ai-head-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.dsh-invest-ai-head-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 0;
  color: var(--ai-muted);
  font-size: 11.5px;
  line-height: 1;
  text-decoration: none;
}

.dsh-invest-ai-body {
  width: 100%;
  max-width: 620px;
  margin: 0 auto;
  padding: 14px 20px 30px;
  box-sizing: border-box;
}

.dsh-invest-ai-account {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 0 15px;
}

.dsh-invest-ai-avatar {
  display: grid;
  place-items: center;
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  color: var(--ai-accent);
  background: var(--ai-surface-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
}

.dsh-invest-ai-account-name {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-ai-account-name b {
  overflow: hidden;
  color: var(--ai-ink);
  font-size: 13.5px;
  font-weight: 550;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-ai-account-name span {
  overflow: hidden;
  color: var(--ai-muted);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-ai-account-right {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
}

.dsh-invest-ai-state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ai-muted);
  font-size: 11.5px;
}

.dsh-invest-ai-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ai-muted);
}

.dsh-invest-ai-state[data-state='ok'] .dsh-invest-ai-dot {
  background: var(--ai-ok);
}

.dsh-invest-ai-state[data-state='warn'] .dsh-invest-ai-dot {
  background: var(--ai-warn);
}

.dsh-invest-ai-text-button {
  margin: 0;
  padding: 2px 0;
  border: 0;
  color: var(--ai-muted);
  background: transparent;
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}

.dsh-invest-ai-balance {
  padding: 15px 0 13px;
  border-top: 1px solid var(--ai-line);
  border-bottom: 1px solid var(--ai-line);
}

.dsh-invest-ai-balance-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.dsh-invest-ai-eyebrow {
  color: var(--ai-muted);
  font-size: 11.5px;
}

.dsh-invest-ai-currency {
  color: var(--ai-muted);
  font-size: 11px;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-ai-amount {
  display: flex;
  align-items: baseline;
  gap: 4px;
  margin: 4px 0 12px;
  color: var(--ai-ink);
  font-size: 40px;
  font-weight: 600;
  line-height: 1.05;
  letter-spacing: -0.035em;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-ai-amount small {
  color: var(--ai-muted);
  font-size: 15px;
  font-weight: 400;
  line-height: 1.2;
  letter-spacing: 0;
}

.dsh-invest-ai-amount[data-tone='warn'] {
  color: var(--ai-warn);
}

.dsh-invest-ai-meter {
  position: relative;
  height: 8px;
  margin: 0 0 7px;
  border-radius: 99px;
  background: var(--ai-surface-2);
  overflow: hidden;
}

.dsh-invest-ai-meter > i {
  position: absolute;
  inset: 0 auto 0 0;
  width: 0;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--ai-accent), color-mix(in srgb, var(--ai-accent) 62%, var(--ai-ink)));
}

.dsh-invest-ai-meter[data-tone='warn'] > i {
  background: var(--ai-warn);
}

.dsh-invest-ai-meter-ticks {
  position: absolute;
  inset: 0;
  display: flex;
  justify-content: space-between;
  padding: 0 2px;
  pointer-events: none;
}

.dsh-invest-ai-meter-ticks span {
  width: 1px;
  height: 100%;
  background: color-mix(in srgb, var(--ai-bg) 55%, transparent);
}

.dsh-invest-ai-meter-caption {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  color: var(--ai-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-ai-ledger {
  margin: 13px 0 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-ai-ledger li {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-height: 25px;
  color: var(--ai-ink-2);
  font-size: 12.5px;
}

.dsh-invest-ai-ledger .lead {
  flex: 1 1 auto;
  min-width: 12px;
  border-bottom: 1px dotted color-mix(in srgb, var(--ai-line-2) 72%, transparent);
  transform: translateY(-4px);
}

.dsh-invest-ai-ledger .val {
  color: var(--ai-ink);
  font-variant-numeric: tabular-nums;
}

.dsh-invest-ai-ledger .val.muted {
  color: var(--ai-muted);
}

.dsh-invest-ai-ledger .val.warn {
  color: var(--ai-warn);
}

.dsh-invest-ai-failure {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  margin-top: 12px;
  padding: 10px 11px;
  border: 1px solid color-mix(in srgb, var(--ai-warn) 34%, var(--ai-line));
  border-radius: 9px;
  background: color-mix(in srgb, var(--ai-warn) 7%, transparent);
  color: var(--ai-ink-2);
  font-size: 12px;
  line-height: 1.5;
}

.dsh-invest-ai-failure svg {
  flex: none;
  margin-top: 1px;
  color: var(--ai-warn);
}

.dsh-invest-ai-failure b {
  color: var(--ai-warn);
  font-weight: 550;
}

.dsh-invest-ai-section {
  margin-top: 21px;
}

.dsh-invest-ai-section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin: 0 0 9px;
}

.dsh-invest-ai-section-title {
  margin: 0;
  color: var(--ai-ink);
  font-size: 12.5px;
  font-weight: 550;
}

.dsh-invest-ai-section-note {
  color: var(--ai-muted);
  font-size: 11px;
}

.dsh-invest-ai-plan {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px 16px;
  align-items: center;
  padding: 12px 13px;
  border: 1px solid var(--ai-line);
  border-radius: 10px;
  background: var(--ai-surface);
}

.dsh-invest-ai-plan-name {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-ai-plan-name b {
  color: var(--ai-ink);
  font-size: 13px;
  font-weight: 550;
}

.dsh-invest-ai-plan-name span {
  color: var(--ai-muted);
  font-size: 11.5px;
}

.dsh-invest-ai-plan-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

.dsh-invest-ai-button {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 32px;
  padding: 4px 11px;
  border: 1px solid var(--ai-line-2);
  border-radius: 7px;
  color: var(--ai-ink);
  background: transparent;
  font: inherit;
  font-size: 12px;
  text-decoration: none;
  cursor: pointer;
  white-space: nowrap;
}

.dsh-invest-ai-button.primary {
  border-color: var(--ai-primary);
  color: var(--ai-on-primary);
  background: var(--ai-primary);
  font-weight: 550;
}

.dsh-invest-ai-button.warn {
  border-color: color-mix(in srgb, var(--ai-warn) 55%, var(--ai-line-2));
  color: var(--ai-warn);
}

.dsh-invest-ai-button:disabled {
  cursor: default;
  opacity: 0.55;
}

.dsh-invest-ai-confirm {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  padding: 10px 11px;
  border: 1px solid color-mix(in srgb, var(--ai-warn) 30%, var(--ai-line));
  border-radius: 9px;
  color: var(--ai-ink-2);
  background: color-mix(in srgb, var(--ai-warn) 6%, transparent);
  font-size: 12px;
  line-height: 1.5;
}

.dsh-invest-ai-plans {
  display: flex;
  flex-direction: column;
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-ai-plans li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 0;
  border-bottom: 1px solid color-mix(in srgb, var(--ai-line) 60%, transparent);
}

.dsh-invest-ai-plans li:last-child {
  border-bottom: 0;
}

.dsh-invest-ai-plans-name {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-ai-plans-name b {
  color: var(--ai-ink);
  font-size: 12.5px;
  font-weight: 550;
}

.dsh-invest-ai-plans-name span {
  color: var(--ai-muted);
  font-size: 11.5px;
}

.dsh-invest-ai-models {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 210px;
  overflow: auto;
  padding-right: 2px;
}

.dsh-invest-ai-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 4px 8px;
  border: 1px solid var(--ai-line);
  border-radius: 6px;
  color: var(--ai-ink-2);
  background: var(--ai-surface);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.6;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-ai-chip::before {
  content: '';
  flex: none;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--ai-ok);
}

.dsh-invest-ai-empty {
  margin: 8px 0 0;
  padding: 12px 0;
  color: var(--ai-muted);
  font-size: 12.5px;
}

.dsh-invest-ai-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 3px 12px;
  margin-top: 22px;
  padding-top: 13px;
  border-top: 1px solid var(--ai-line);
  color: var(--ai-muted);
  font-size: 11px;
  line-height: 1.55;
}

.dsh-invest-ai-foot code {
  color: var(--ai-ink-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10.5px;
}

.dsh-invest-ai-note {
  margin: 10px 0 0;
  color: var(--ai-muted);
  font-size: 11.5px;
  line-height: 1.55;
}

.dsh-invest-ai-error {
  margin: 10px 0 0;
  color: var(--ai-bad);
  font-size: 12px;
  line-height: 1.5;
}

.dsh-invest-ai-loading {
  padding: 18px 0;
  color: var(--ai-muted);
  font-size: 12.5px;
}

.dsh-invest-ai-auth {
  padding: 2px 0;
}

.dsh-invest-ai-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-bottom: 12px;
}

.dsh-invest-ai-field label {
  color: var(--ai-muted);
  font-size: 11.5px;
}

.dsh-invest-ai-input {
  box-sizing: border-box;
  width: 100%;
  min-height: 34px;
  padding: 6px 9px;
  border: 1px solid var(--ai-line-2);
  border-radius: 7px;
  color: var(--ai-ink);
  background: var(--ai-surface);
  font: inherit;
  font-size: 13px;
}

.dsh-invest-ai-input::placeholder {
  color: var(--ai-muted);
}

.dsh-invest-ai-auth-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.dsh-invest-ai-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: 0;
  padding: 0;
  border: 0;
  color: var(--ai-accent);
  background: transparent;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-ai-link:disabled {
  cursor: default;
  opacity: 0.55;
}

.dsh-invest-ai-oauth {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.dsh-invest-ai-unavailable {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  padding: 18px 0;
}

.dsh-invest-ai-unavailable h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 550;
}

@media (hover: hover) {
  .dsh-invest-ai-back:hover,
  .dsh-invest-ai-icon-button:hover {
    color: var(--ai-ink);
    background: var(--ai-hover);
  }

  .dsh-invest-ai-button:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--ai-accent) 45%, var(--ai-line-2));
    background: var(--ai-hover);
  }

  .dsh-invest-ai-button.primary:hover:not(:disabled) {
    border-color: var(--ai-primary-hover);
    background: var(--ai-primary-hover);
  }

  .dsh-invest-ai-link:hover:not(:disabled) {
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .dsh-invest-ai-password-toggle:hover {
    color: var(--ai-ink);
  }

  .dsh-invest-ai-text-button:hover {
    color: var(--ai-ink);
  }

  .dsh-invest-ai-head-link:hover {
    color: var(--ai-ink);
  }
}

@container (max-width: 480px) {
  .dsh-invest-ai-head {
    padding: 8px 10px;
  }

  .dsh-invest-ai-body {
    padding: 12px 12px 24px;
  }

  .dsh-invest-ai-amount {
    font-size: 34px;
  }

  .dsh-invest-ai-plan {
    grid-template-columns: minmax(0, 1fr);
  }

  .dsh-invest-ai-plan-actions {
    justify-content: flex-start;
  }

  .dsh-invest-ai-plan-actions .dsh-invest-ai-button {
    flex: 1 1 auto;
  }

  .dsh-invest-ai-auth-actions {
    align-items: stretch;
  }

  .dsh-invest-ai-auth-actions .dsh-invest-ai-button {
    flex: 1 1 0;
    min-width: 0;
  }

  .dsh-invest-ai-models {
    max-height: none;
  }

  .dsh-invest-ai-ledger li {
    font-size: 12px;
  }

  .dsh-invest-ai-failure {
    font-size: 11.5px;
  }
}

/*
 * 弹窗窄档(390 手机的表单宽度只有 294px,320 时 224px):桌面那套并排的
 * 「或 + 第三方按钮」与行内注册链在这里会挤成两行小字,所以改成整宽堆叠,
 * 注册链变成一个 40px 高的次级操作。桌面对应的容器是 332px,不进这一档。
 */
@container (max-width: 320px) {
  .dsh-invest-ai-dialog-body .dsh-invest-ai-field {
    gap: 6px;
    margin-bottom: 14px;
  }

  .dsh-invest-ai-dialog-body .dsh-invest-ai-field label {
    font-size: 12.5px;
  }

  .dsh-invest-ai-dialog-body .dsh-invest-ai-input {
    min-height: 40px;
  }

  .dsh-invest-ai-dialog-body .dsh-invest-ai-dialog-submit {
    min-height: 44px;
  }

  .dsh-invest-ai-dialog-body .dsh-invest-ai-error {
    margin-top: 12px;
    padding: 8px 10px;
    border-radius: 8px;
    background: color-mix(in srgb, var(--ai-bad) 10%, transparent);
  }

  .dsh-invest-ai-dialog-body .dsh-invest-ai-dialog-alt {
    margin-top: 16px;
    padding-top: 14px;
  }

  .dsh-invest-ai-dialog-body .dsh-invest-ai-dialog-or {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 10px;
  }

  .dsh-invest-ai-dialog-body .dsh-invest-ai-dialog-or::before,
  .dsh-invest-ai-dialog-body .dsh-invest-ai-dialog-or::after {
    content: '';
    flex: 1 1 0;
    height: 1px;
    background: var(--ai-line);
  }

  .dsh-invest-ai-dialog-body .dsh-invest-ai-oauth {
    flex-direction: column;
  }

  .dsh-invest-ai-dialog-body .dsh-invest-ai-oauth .dsh-invest-ai-button {
    width: 100%;
    min-height: 44px;
    font-size: 13px;
  }

  .dsh-invest-ai-dialog-body .dsh-invest-ai-dialog-register {
    margin-top: 16px;
    padding-top: 14px;
  }

  .dsh-invest-ai-dialog-body .dsh-invest-ai-dialog-register p {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
    text-align: center;
    font-size: 12.5px;
  }

  .dsh-invest-ai-dialog-body .dsh-invest-ai-dialog-register .dsh-invest-ai-link {
    justify-content: center;
    min-height: 40px;
    padding: 0 12px;
    border: 1px solid var(--ai-line-2);
    border-radius: 8px;
    font-size: 13px;
    font-weight: 500;
  }
}

@media (pointer: coarse) {
  .dsh-invest-ai-dialog-body .dsh-invest-ai-link,
  .dsh-invest-ai-dialog-body .dsh-invest-ai-text-button {
    min-height: 40px;
    align-items: center;
  }
  .dsh-invest-ai-input {
    min-height: 40px;
    font-size: 16px;
  }

  .dsh-invest-ai-button {
    min-height: 40px;
  }

  .dsh-invest-ai-back,
  .dsh-invest-ai-icon-button {
    width: 40px;
    height: 40px;
  }

  .dsh-invest-ai-password .dsh-invest-ai-input {
    padding-right: 44px;
  }

  .dsh-invest-ai-password-toggle {
    right: 0;
    width: 40px;
    height: 40px;
  }

  .dsh-invest-ai-dialog-submit {
    min-height: 44px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-invest-ai-page *,
  .dsh-invest-ai-page *::before,
  .dsh-invest-ai-page *::after {
    transition: none !important;
    animation: none !important;
  }
}
`;

/** 幂等注入。 */
export function ensureAiStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(AI_STYLE_ID) !== null) return;
  const style = document.createElement('style');
  style.id = AI_STYLE_ID;
  style.textContent = AI_CSS;
  document.head.append(style);
}
