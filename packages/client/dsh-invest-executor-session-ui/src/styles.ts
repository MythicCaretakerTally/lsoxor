// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
export const SESSION_UI_CSS = `
.dsh-invest-executor-session-page { display: flex; flex-direction: column; flex: 1 1 auto; height: 100%; min-height: 0; overflow: hidden; }
/* 账户条也会单独挂进图表面板（那里没有会话容器），所以 token 跟着它自己走。 */
.dsh-invest-executor-session,
.dsh-invest-executor-session-foot-dialog,
.dsh-invest-executor-session-dock-accounts {
  --ex-bg: var(--dsw-alias-bg-base, #0f1319);
  --ex-panel: var(--dsw-alias-bg-layer-1, #141922);
  --ex-panel-2: var(--dsw-alias-bg-layer-2, #191f29);
  --ex-panel-3: var(--dsw-alias-bg-layer-3, #1f2632);
  --ex-line: var(--dsw-alias-border-l2, #242c37);
  --ex-line-2: var(--dsw-alias-border-l3, #303947);
  --ex-text: var(--dsw-alias-label-primary, #e9eef7);
  --ex-muted: var(--dsw-alias-label-secondary, #9aa7b8);
  --ex-dim: var(--dsw-alias-label-tertiary, #687587);
  --ex-green: var(--dsw-alias-state-success-primary, #0ecb81);
  --ex-red: var(--dsw-alias-state-error-primary, #f6465d);
  /* 涨跌语义色：跟随宿主的红涨绿跌/绿涨红跌设置；状态色仍用 --ex-green / --ex-red。 */
  --ex-up: var(--dsh-invest-up, var(--dsw-alias-state-error-primary, #f6465d));
  --ex-down: var(--dsh-invest-down, var(--dsw-alias-state-success-primary, #0ecb81));
  --ex-amber: var(--dsw-alias-state-warn-primary, #f0b90b);
  --ex-blue: var(--dsw-alias-state-business-primary, #5b9cff);
  --ex-violet: #a78bfa;
  --ex-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  /* 对齐 DSH chat InputBar 的 --dsw-radius-panel（28px）与 ApprovalPanel 的 radius-xl（20px）。 */
  --ex-radius-panel: var(--dsw-radius-panel, 28px);
  --ex-radius-xl: var(--dsw-radius-xl, 20px);
  /* 列表滚到底时，最后一行与 composer 之间保留的呼吸位（不含 dock 自己的 8px 上边距）。 */
  --ex-pane-bottom-gap: 12px;
  --ex-shadow-pop: 0 16px 40px rgba(0,0,0,.28);
}
.dsh-invest-executor-session {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--ex-bg);
  color: var(--ex-text);
  font-size: 13px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
.dsh-invest-executor-session button,
.dsh-invest-executor-session input,
.dsh-invest-executor-session select { font: inherit; color: inherit; }
.dsh-invest-executor-session button { cursor: pointer; }
.dsh-invest-executor-session button:disabled { cursor: not-allowed; }
.dsh-invest-executor-session-header {
  flex: 0 0 auto;
  box-sizing: border-box;
  /* agent session 的同一条基线：10 top + 30 title + 10 tab margin + 25 tab。 */
  min-height: 76px;
  padding: 10px 16px 0;
  border-bottom: 1px solid var(--ex-line);
  background: var(--ex-bg);
}
.dsh-invest-executor-session-title-line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  min-width: 0;
}
.dsh-invest-executor-session-title-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 0 1 auto;
}
.dsh-invest-executor-session-title-copy { min-width: 0; flex: 0 1 auto; }
/* 页面栈里的返回键：放进标题行开头，不另起一行 Header。 */
.dsh-invest-executor-session-back {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  /* 24px 命中区里 15px 的箭头居中,视觉上比内容左缘右移约 6px;左移回来,
     让返回箭头与「对话」同一条竖线(命中区仍以内容左缘为中轴)。 */
  position: relative;
  left: -6px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--ex-muted);
  cursor: pointer;
}
.dsh-invest-executor-session-back:hover {
  background: var(--ex-panel-2);
  color: var(--ex-text);
}
.dsh-invest-executor-session-back:focus-visible {
  outline: 2px solid var(--ex-blue);
  outline-offset: 1px;
}
.dsh-invest-executor-session-back svg { width: 15px; height: 15px; }
.dsh-invest-executor-session-title-line h1 {
  margin: 0;
  min-width: 0;
  max-width: 100%;
  /* 设计稿允许标题换行：窄栏里不把组合名截成省略号。 */
  overflow-wrap: anywhere;
  color: var(--ex-text);
  font-size: 15px;
  line-height: 20px;
  font-weight: 560;
  letter-spacing: -.01em;
}
.dsh-invest-executor-session-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 20px;
  padding: 0 8px;
  flex: 0 0 auto;
  border: 1px solid color-mix(in srgb, var(--ex-green) 26%, var(--ex-line));
  border-radius: 999px;
  background: color-mix(in srgb, var(--ex-green) 14%, transparent);
  color: var(--ex-green);
  font-size: 10.5px;
  font-weight: 600;
  white-space: nowrap;
}
.dsh-invest-executor-session-status[data-link-status="none"] {
  border-color: var(--ex-line);
  background: var(--ex-panel);
  color: var(--ex-muted);
}
.dsh-invest-executor-session-status[data-link-status="broken"] {
  border-color: color-mix(in srgb, var(--ex-red) 28%, var(--ex-line));
  background: color-mix(in srgb, var(--ex-red) 12%, transparent);
  color: var(--ex-red);
}
.dsh-invest-executor-session-status.dsh-invest-executor-session-status-link {
  cursor: pointer;
  font: inherit;
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1;
  color: var(--ex-green);
}
.dsh-invest-executor-session-status.dsh-invest-executor-session-status-link:hover {
  border-color: color-mix(in srgb, currentColor 42%, var(--ex-line));
  background: color-mix(in srgb, currentColor 20%, transparent);
}
.dsh-invest-executor-session-status.dsh-invest-executor-session-status-link:focus-visible {
  outline: 2px solid var(--ex-blue);
  outline-offset: 1px;
}
.dsh-invest-executor-session-status.dsh-invest-executor-session-status-link svg {
  width: 10px;
  height: 10px;
  flex: 0 0 auto;
}
.dsh-invest-executor-session-status.dsh-invest-executor-session-status-join {
  cursor: pointer;
  font: inherit;
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1;
  color: var(--ex-blue);
  border-color: color-mix(in srgb, var(--ex-blue) 32%, var(--ex-line));
  background: color-mix(in srgb, var(--ex-blue) 10%, transparent);
}
.dsh-invest-executor-session-status.dsh-invest-executor-session-status-join:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--ex-blue) 52%, var(--ex-line));
  background: color-mix(in srgb, var(--ex-blue) 18%, transparent);
}
.dsh-invest-executor-session-status.dsh-invest-executor-session-status-join:focus-visible {
  outline: 2px solid var(--ex-blue);
  outline-offset: 1px;
}
.dsh-invest-executor-session-status.dsh-invest-executor-session-status-join:disabled {
  cursor: progress;
  opacity: .6;
}
/* 多个 agent session 连着同一个执行会话时，徽标的菜单里每行比默认单行多一层信息。 */
.dsh-invest-executor-session-link-menu { min-width: 240px; }
.dsh-invest-executor-session-link-menu-body { display: flex; flex-direction: column; min-width: 0; }
.dsh-invest-executor-session-link-menu-title {
  padding: 5px 6px 4px;
  color: var(--ex-dim);
  font-size: 9.5px;
  letter-spacing: .04em;
}
.dsh-invest-executor-session-link-option {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 190px;
  white-space: normal;
}
.dsh-invest-executor-session-link-option-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
.dsh-invest-executor-session-link-option-name {
  max-width: 230px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 560;
}
.dsh-invest-executor-session-link-option-current {
  flex: 0 0 auto;
  padding: 0 5px;
  border: 1px solid color-mix(in srgb, var(--ex-blue) 30%, var(--ex-line));
  border-radius: 999px;
  background: color-mix(in srgb, var(--ex-blue) 14%, transparent);
  color: var(--ex-blue);
  font-size: 9px;
  font-weight: 600;
  line-height: 14px;
}
.dsh-invest-executor-session-link-option-meta {
  display: flex;
  align-items: center;
  color: var(--ex-muted);
  font-size: 10px;
  line-height: 13px;
}
.dsh-invest-executor-session-link-option-meta > span + span::before {
  content: '·';
  margin: 0 5px;
  color: var(--ex-dim);
}
.dsh-invest-executor-session-link-option-state[data-state="running"] { color: var(--ex-green); }
.dsh-invest-executor-session-link-option-id { font-family: var(--ex-mono); opacity: .75; }
.dsh-invest-executor-session-header-actions { margin-left: auto; display: flex; align-items: center; gap: 5px; flex: 0 0 auto; }
.dsh-invest-executor-session-header-action {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid var(--ex-line);
  border-radius: 8px;
  background: var(--ex-panel-2);
  color: var(--ex-muted);
}
.dsh-invest-executor-session-header-action:hover { border-color: var(--ex-line-2); background: var(--ex-panel-3); color: var(--ex-text); }
.dsh-invest-executor-session-header-action[data-copied="true"] { border-color: color-mix(in srgb, var(--ex-green) 30%, var(--ex-line)); color: var(--ex-green); }
.dsh-invest-executor-session-header-action svg { width: 15px; height: 15px; }
.dsh-invest-executor-session-header-action:focus-visible { outline: 2px solid color-mix(in srgb, var(--ex-blue) 55%, transparent); outline-offset: 1px; }
.dsh-invest-executor-session-accounts { position: relative; flex: 0 0 auto; min-width: 0; }
.dsh-invest-executor-session-account-trigger {
  height: 26px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--ex-muted);
  font-size: 11.5px;
  white-space: nowrap;
}
.dsh-invest-executor-session-account-trigger:hover { background: var(--ex-panel); color: var(--ex-text); }
.dsh-invest-executor-session-account-trigger[aria-expanded="true"] { background: var(--ex-panel); color: var(--ex-text); }
.dsh-invest-executor-session-account-icons { display: inline-flex; align-items: center; }
/* 第三方 venue 徽标：字母 + 品牌色。和账户菜单、执行器菜单里的 venue 徽标保持一致。 */
.dsh-invest-executor-session-account-icon {
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  margin-left: -4px;
  border: 1.5px solid var(--ex-bg);
  border-radius: 5px;
  background: color-mix(in srgb, currentColor 16%, var(--ex-panel));
  font-family: var(--ex-mono);
  font-size: 8.5px;
  font-weight: 750;
  line-height: 1;
}
.dsh-invest-executor-session-account-icon:first-child { margin-left: 0; }
.dsh-invest-executor-session-account-icon[data-selected="false"] { opacity: .3; }
.dsh-invest-executor-session-account-chevron { width: 10px; height: 10px; flex: 0 0 auto; color: var(--ex-dim); }
.dsh-invest-executor-session-tabs-row {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 10px 12px;
  min-width: 0;
  margin-top: 10px;
}
/* tablist 与右侧动作按钮共用 26px 行高:两者的文字都落在 5px 的同一基线上。 */
.dsh-invest-executor-session-tabs-cluster {
  display: flex;
  align-items: center;
  gap: 0;
  flex: 1 1 auto;
  min-width: 0;
}
.dsh-invest-executor-session-tabs-scroll {
  display: flex;
  align-items: center;
  /* 与 tab 之间的视觉间距一致：末个 tab 的 8px 内边距会被负 margin 抵消，
     这里 16px 落在文字边缘到 More 按钮之间。 */
  gap: 16px;
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
}
.dsh-invest-executor-session-tabs-scroll::-webkit-scrollbar { display: none; }
.dsh-invest-executor-session-tabs {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: nowrap;
  align-items: center;
  gap: 20px;
  min-height: 26px;
}
.dsh-invest-executor-session-tab-button {
  position: relative;
  box-sizing: border-box;
  min-height: 26px;
  flex: 0 0 auto;
  margin: 0 -8px;
  padding: 5px 8px;
  border: 0;
  background: transparent;
  color: var(--ex-dim);
  font-size: 13px;
  line-height: 16px;
  font-weight: 500;
  white-space: nowrap;
  transition: color .15s ease;
}
.dsh-invest-executor-session-tab-button:hover { color: var(--ex-text); }
.dsh-invest-executor-session-tab-button[aria-selected="true"] { color: var(--ex-text); }
.dsh-invest-executor-session-tab-button::after {
  content: "";
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: -1px;
  height: 2px;
  border-radius: 2px;
  background: transparent;
}
.dsh-invest-executor-session-tab-button[aria-selected="true"]::after { background: var(--ex-green); }
.dsh-invest-executor-session-tab-button:focus-visible {
  border-radius: 4px;
  outline: 2px solid color-mix(in srgb, var(--ex-blue) 55%, transparent);
  outline-offset: -2px;
}
.dsh-invest-executor-session-chat-tab { display: inline-flex; align-items: center; flex: 0 0 auto; }
.dsh-invest-executor-session-tab-chevron-btn {
  position: relative;
  box-sizing: border-box;
  width: 22px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 贴到「对话」文字右侧;命中区仍比可见按钮宽。 */
  margin: 0 -4px 0 0;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ex-dim);
  transition: background-color .15s ease, color .15s ease;
}
.dsh-invest-executor-session-tab-chevron-btn::before { content: ""; position: absolute; inset: -4px -8px -4px 0; }
.dsh-invest-executor-session-tab-chevron-btn:hover { background: color-mix(in srgb, var(--ex-text) 7%, transparent); color: var(--ex-muted); }
.dsh-invest-executor-session-tab-chevron-btn[aria-expanded="true"] { background: color-mix(in srgb, var(--ex-text) 10%, transparent); color: var(--ex-text); }
.dsh-invest-executor-session-tab-chevron { width: 12px; height: 12px; transition: transform .24s cubic-bezier(.34,1.56,.64,1); }
.dsh-invest-executor-session-tab-chevron-btn[aria-expanded="true"] .dsh-invest-executor-session-tab-chevron { transform: rotate(180deg); }
/* 插件页签的 More 入口紧跟最后一个 tab，随 tablist 一起横向滚动。 */
.dsh-invest-executor-session-tabs-more {
  box-sizing: border-box;
  width: 22px;
  height: 22px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ex-muted);
  transition: background-color .15s ease, color .15s ease;
}
.dsh-invest-executor-session-tabs-more > svg { width: 13px; height: 13px; }
.dsh-invest-executor-session-tabs-more:hover { background: color-mix(in srgb, var(--ex-text) 7%, transparent); color: var(--ex-text); }
.dsh-invest-executor-session-tabs-more[data-active="true"] { color: var(--ex-blue); }
.dsh-invest-executor-session-tabs-more[aria-expanded="true"] { background: color-mix(in srgb, var(--ex-text) 10%, transparent); color: var(--ex-text); }
.dsh-invest-executor-session-tabs-actions { height: 26px; display: flex; align-items: center; gap: 5px; margin-left: auto; flex: 0 0 auto; }
.dsh-invest-executor-session-action-button {
  box-sizing: border-box;
  height: 26px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border: 1px solid var(--ex-line);
  border-radius: 7px;
  background: var(--ex-panel);
  color: var(--ex-muted);
  font-size: 10.5px;
  white-space: nowrap;
}
.dsh-invest-executor-session-action-button:hover { border-color: var(--ex-line-2); color: var(--ex-text); }
.dsh-invest-executor-session-action-button svg { width: 12px; height: 12px; flex: 0 0 auto; }
.dsh-invest-executor-session-action-danger { color: var(--ex-red); border-color: color-mix(in srgb, var(--ex-red) 24%, var(--ex-line)); }
.dsh-invest-executor-session-action-button:disabled { opacity: .45; }
.dsh-invest-executor-session-body {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  background: var(--ex-bg);
}
/* 视图自己的滚动容器（chat/trade/records/trajectory 都是 .session-pane）必须拿到
   一个确定的 flex 高度；否则 height:100% 会退回内容高度，整页不产生滚动条。 */
.dsh-invest-executor-session-body > * { flex: 1 1 auto; min-height: 0; }
.dsh-invest-executor-session-pane {
  box-sizing: border-box;
  height: 100%;
  overflow: auto;
  /* composer 覆盖在滚动区底部；留出它的实测高度 + 一段呼吸位，最后一行停在 composer 上方。
     各视图不再各自加底部内边距，否则同一块留白会被算两遍。 */
  padding: 14px 16px calc(var(--ex-composer-height, 0px) + var(--ex-pane-bottom-gap, 12px));
  scrollbar-width: thin;
  scrollbar-color: var(--ex-line-2) transparent;
}
.dsh-invest-executor-session-pane::-webkit-scrollbar { width: 9px; }
.dsh-invest-executor-session-pane::-webkit-scrollbar-thumb { background: var(--ex-line-2); border: 3px solid var(--ex-bg); border-radius: 999px; }
/* 插件页签的正文不是 .session-pane；给它一个和视图同级的滚动容器，否则
   body 的 overflow:hidden 会把超长内容直接裁掉。 */
.dsh-invest-executor-session-plugin-pane {
  box-sizing: border-box;
  flex: 1 1 0;
  height: auto;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding-bottom: calc(var(--ex-composer-height, 0px) + var(--ex-pane-bottom-gap, 12px));
  scrollbar-width: thin;
  scrollbar-color: var(--ex-line-2) transparent;
}
.dsh-invest-executor-session-plugin-pane::-webkit-scrollbar { width: 9px; }
.dsh-invest-executor-session-plugin-pane::-webkit-scrollbar-thumb {
  background: var(--ex-line-2);
  border: 3px solid var(--ex-bg);
  border-radius: 999px;
}

.dsh-invest-executor-session-chat-history-sentinel { width: 100%; height: 1px; pointer-events: none; }
.dsh-invest-executor-session-chat-turn-nav {
  position: absolute;
  top: 50%;
  right: 7px;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  max-height: min(42vh, 360px);
  transform: translateY(-50%);
}
.dsh-invest-executor-session-chat-turn-nav-rail {
  display: flex;
  flex-direction: column;
  gap: 0;
  max-height: inherit;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
  padding-block: 8px;
}
.dsh-invest-executor-session-chat-turn-nav-rail::-webkit-scrollbar { display: none; }
.dsh-invest-executor-session-chat-turn-nav button {
  position: relative;
  width: 24px;
  height: 10px;
  flex: 0 0 10px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.dsh-invest-executor-session-chat-turn-nav button::before {
  position: absolute;
  top: 50%;
  right: 0;
  width: 18px;
  height: 2px;
  border-radius: 2px;
  background: var(--ex-line-2);
  content: '';
  transform: translateY(-50%) scaleX(.55);
  transform-origin: right center;
  transition: transform .14s ease, background-color .14s ease, opacity .14s ease;
}
.dsh-invest-executor-session-chat-turn-nav button[data-status="open"]::before { background: var(--ex-amber); opacity: .8; }
.dsh-invest-executor-session-chat-turn-nav button[data-status="error"]::before { background: var(--ex-red); }
.dsh-invest-executor-session-chat-turn-nav button[data-active="true"]::before { background: var(--ex-text); transform: translateY(-50%) scaleX(1); }
.dsh-invest-executor-session-chat-turn-nav button:hover:not(:disabled)::before { background: var(--ex-muted); transform: translateY(-50%) scaleX(.9); }
.dsh-invest-executor-session-chat-turn-nav button[data-busy]::before { animation: dsh-invest-executor-session-turn-busy 1s ease-in-out infinite; }
.dsh-invest-executor-session-chat-turn-nav button:focus-visible { outline: none; }
.dsh-invest-executor-session-chat-turn-nav button:focus-visible::before { background: var(--ex-green); transform: translateY(-50%) scaleX(1); }
.dsh-invest-executor-session-chat-turn-preview {
  position: absolute;
  top: 50%;
  right: calc(100% + 10px);
  display: grid;
  gap: 3px;
  min-width: 116px;
  max-width: 220px;
  padding: 8px 10px;
  border: 1px solid var(--ex-line);
  border-radius: 7px;
  background: var(--ex-panel);
  color: var(--ex-text);
  font-size: 10px;
  line-height: 1.35;
  pointer-events: none;
  box-shadow: var(--ex-shadow-pop);
  transform: translateY(-50%);
}
.dsh-invest-executor-session-chat-turn-preview strong { font-weight: 600; }
.dsh-invest-executor-session-chat-turn-preview span { color: var(--ex-dim); font-size: 9px; }
@keyframes dsh-invest-executor-session-turn-busy { 0%, 100% { opacity: 1; } 50% { opacity: .3; } }
@media (prefers-reduced-motion: reduce) {
  .dsh-invest-executor-session-chat-turn-nav button::before,
  .dsh-invest-executor-session-chat-turn-nav button[data-busy]::before { transition: none; animation: none; }
}
@container (max-width: 520px) { .dsh-invest-executor-session-chat-turn-nav { display: none; } }
.dsh-invest-executor-session-chat-history { display: flex; justify-content: center; padding: 2px 0 8px; }
.dsh-invest-executor-session-chat-history button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 4px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ex-dim);
  font: inherit;
  font-size: 9.5px;
  line-height: 1.4;
  text-align: center;
  cursor: pointer;
}
.dsh-invest-executor-session-chat-history button:hover:not(:disabled) { color: var(--ex-muted); background: var(--ex-panel); }
.dsh-invest-executor-session-chat-history button:disabled { cursor: default; }
.dsh-invest-executor-session-chat-history[data-chat-history="error"] button { color: var(--ex-red); }
.dsh-invest-executor-session-chat-history[data-chat-history="processing"] button { color: var(--ex-amber); }
.dsh-invest-executor-session-load-dot.is-spinning { animation: dsh-invest-executor-session-spin .7s linear infinite; }
.dsh-invest-executor-session-chat-new-events-icon { display: inline-flex; flex: 0 0 auto; }
.dsh-invest-executor-session-chat-new-events-icon svg { display: block; width: 12px; height: 12px; }
.dsh-invest-executor-session-chat-shell {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}
.dsh-invest-executor-session-chat-new-events {
  position: absolute;
  right: 18px;
  bottom: calc(var(--ex-composer-height, 0px) + 6px);
  z-index: 4;
  display: flex;
  align-items: center;
  gap: 5px;
  width: max-content;
  margin: 0;
  padding: 5px 10px;
  border: 1px solid var(--ex-line-2);
  border-radius: 999px;
  background: var(--ex-panel);
  color: var(--ex-text);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
  box-shadow: 0 4px 14px rgba(0, 0, 0, .22);
}
@keyframes dsh-invest-executor-session-spin { to { transform: rotate(360deg); } }
.dsh-invest-executor-session-load-earlier {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 26px;
  margin: 0 auto 6px;
  border: 0;
  background: transparent;
  color: var(--ex-dim);
  font-family: var(--ex-mono);
  font-size: 9px;
}
.dsh-invest-executor-session-load-earlier:hover { color: var(--ex-muted); }
.dsh-invest-executor-session-load-dot {
  width: 7px;
  height: 7px;
  border: 1.5px solid var(--ex-line-2);
  border-top-color: var(--ex-muted);
  border-radius: 999px;
  animation: dsh-invest-executor-session-spin .9s linear infinite;
}
.dsh-invest-executor-session-chat-rows { display: flex; flex-direction: column; gap: 5px; padding: 2px 0 0; }.dsh-invest-executor-session-chat { background-color: var(--ex-bg); background-image: radial-gradient(circle at 1px 1px, color-mix(in srgb, var(--ex-text) 7%, transparent) 1px, transparent 0); background-size: 18px 18px; }
.dsh-invest-executor-session-chat-day { display: flex; align-items: center; gap: 8px; margin: 2px 0 8px 36px; color: var(--ex-dim); font-size: 9.5px; }
.dsh-invest-executor-session-chat-day span { flex: none; }
.dsh-invest-executor-session-chat-day i { flex: 1; height: 1px; background: var(--ex-line); }

.dsh-invest-executor-session-chat-intro { display: grid; grid-template-columns: 30px minmax(0, 1fr); gap: 9px; margin: 2px 0 8px; padding: 10px 12px; border: 1px solid var(--ex-line); border-radius: 12px; background: var(--ex-panel); }
.dsh-invest-executor-session-chat-intro-main { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.dsh-invest-executor-session-chat-intro-head { display: flex; align-items: baseline; gap: 7px; flex-wrap: wrap; }
.dsh-invest-executor-session-chat-intro-title { color: var(--ex-text); font-size: 13px; font-weight: 600; }
.dsh-invest-executor-session-chat-intro-badge { padding: 1px 5px; border-radius: 3px; background: color-mix(in srgb, var(--ex-green) 14%, transparent); color: var(--ex-green); font-size: 8.5px; font-weight: 600; }
.dsh-invest-executor-session-chat-intro-badge[data-tone="failed"] { background: color-mix(in srgb, var(--ex-red) 14%, transparent); color: var(--ex-red); }
.dsh-invest-executor-session-chat-intro-badge[data-tone="stopped"] { background: var(--ex-panel-3); color: var(--ex-dim); }
.dsh-invest-executor-session-chat-intro-meta { color: var(--ex-muted); font-size: 10.5px; line-height: 1.5; display: flex; flex-wrap: wrap; gap: 4px; }

.dsh-invest-executor-session-chat-row { display: flex; align-items: flex-start; gap: 9px; margin: 3px 0; min-width: 0; }
.dsh-invest-executor-session-chat-avatar { order: 0; flex: none; width: 26px; height: 26px; margin-top: 1px; display: grid; place-items: center; border: 1px solid color-mix(in srgb, #fff 22%, transparent); border-radius: 8px; color: #fff; box-shadow: inset 0 1px 0 rgba(255,255,255,.22), 0 2px 6px rgba(0,0,0,.14); }
.dsh-invest-executor-session-chat-avatar svg { width: 14px; height: 14px; }
.dsh-invest-executor-session-chat-avatar[data-role="executor"] { background: linear-gradient(145deg, #5aaaf7, #2f7fd2); }
.dsh-invest-executor-session-chat-avatar[data-role="agent"] { background: linear-gradient(145deg, #8b7cf6, #5b4ad6); }
.dsh-invest-executor-session-chat-avatar[data-role="approval"] { background: linear-gradient(145deg, #f0b04a, #d98a22); }
.dsh-invest-executor-session-chat-avatar[data-role="reconcile"] { background: linear-gradient(145deg, #ef6a62, #cf453c); }
.dsh-invest-executor-session-chat-avatar[data-role="venue"] { background: linear-gradient(145deg, #4fb3b0, #2c7f7d); }
.dsh-invest-executor-session-chat-avatar[data-role="session"] { background: linear-gradient(145deg, #4dcd5e, #2b8f3a); }
.dsh-invest-executor-session-chat-avatar[data-role="user"] { background: linear-gradient(145deg, #475569, #111827); }
.dsh-invest-executor-session-chat-bubble { order: 1; }
.dsh-invest-executor-session-chat-aside { order: 2; }
.dsh-invest-executor-session-chat-row[data-align="end"] .dsh-invest-executor-session-chat-avatar { order: 2; }
.dsh-invest-executor-session-chat-row[data-align="end"] .dsh-invest-executor-session-chat-aside { order: 0; }
.dsh-invest-executor-session-chat-row[data-align="end"] { justify-content: flex-end; }
.dsh-invest-executor-session-chat-bubble {
  order: 1;
  min-width: 0;
  max-width: 72%;
  padding: 10px 12px;
  border: 1px solid var(--ex-line);
  border-radius: 12px;
  background: var(--ex-panel);
  line-height: 1.55;
}
.dsh-invest-executor-session-chat-row[data-align="end"] .dsh-invest-executor-session-chat-bubble {
  order: 2;
  max-width: 70%;
  border-left: 2px solid color-mix(in srgb, var(--ex-green) 55%, var(--ex-line));
  border-radius: 4px 12px 12px 12px;
  background: var(--ex-panel-2);
}
.dsh-invest-executor-session-chat-row[data-align="start"] .dsh-invest-executor-session-chat-bubble {
  min-width: min(320px, 55%);
  border-right: 2px solid var(--ex-line-2);
  border-radius: 12px 4px 12px 12px;
}
.dsh-invest-executor-session-chat-row[data-kind="agent"] .dsh-invest-executor-session-chat-bubble { border-right-color: color-mix(in srgb, var(--ex-violet) 55%, var(--ex-line)); }
.dsh-invest-executor-session-chat-row[data-kind="venue"] .dsh-invest-executor-session-chat-bubble,
.dsh-invest-executor-session-chat-row[data-kind="approval"] .dsh-invest-executor-session-chat-bubble,
.dsh-invest-executor-session-chat-row[data-kind="reconcile"] .dsh-invest-executor-session-chat-bubble { border-right-color: color-mix(in srgb, var(--ex-amber) 55%, var(--ex-line)); }
.dsh-invest-executor-session-chat-row[data-kind="session"] .dsh-invest-executor-session-chat-bubble {
  max-width: 78%;
  border-right-color: color-mix(in srgb, var(--ex-green) 45%, var(--ex-line));
}
.dsh-invest-executor-session-chat-row[data-kind="session"] .dsh-invest-executor-session-chat-who { color: var(--ex-green); }
.dsh-invest-executor-session-chat-title {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--ex-text);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.dsh-invest-executor-session-chat-body { margin-top: 4px; color: var(--ex-muted); font-size: 11.5px; line-height: 1.55; overflow-wrap: anywhere; white-space: pre-wrap; }
.dsh-invest-executor-session-chat-aside {
  order: 2;
  flex: 0 1 28%;
  max-width: 32%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding-top: 1px;
  color: var(--ex-dim);
  font-size: 9px;
  line-height: 1.4;
}
.dsh-invest-executor-session-chat-row[data-align="end"] .dsh-invest-executor-session-chat-aside { order: 0; text-align: right; }
.dsh-invest-executor-session-chat-who { color: var(--ex-muted); font-size: 10px; font-weight: 600; }
.dsh-invest-executor-session-chat-row[data-kind="agent"] .dsh-invest-executor-session-chat-who { color: var(--ex-violet); }
.dsh-invest-executor-session-chat-row[data-kind="venue"] .dsh-invest-executor-session-chat-who,
.dsh-invest-executor-session-chat-row[data-kind="approval"] .dsh-invest-executor-session-chat-who { color: var(--ex-amber); }
.dsh-invest-executor-session-chat-time { color: var(--ex-dim); font-family: var(--ex-mono); font-size: 9px; white-space: nowrap; }
.dsh-invest-executor-session-chat-stack { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
.dsh-invest-executor-session-chat-row { gap: 8px; margin: 6px 0; }
.dsh-invest-executor-session-chat-row[data-align="end"] { justify-content: flex-start; }
.dsh-invest-executor-session-chat-row[data-align="end"] .dsh-invest-executor-session-chat-avatar { order: 0; }
.dsh-invest-executor-session-chat-avatar { width: 30px; height: 30px; margin-top: 0; border-radius: 9px; }
.dsh-invest-executor-session-chat-avatar svg { width: 15px; height: 15px; }
.dsh-invest-executor-session-chat-aside { order: 0; flex: 0 0 auto; max-width: none; flex-direction: row; align-items: baseline; flex-wrap: wrap; gap: 5px; padding: 0 2px 3px; font-size: 9.5px; }
.dsh-invest-executor-session-chat-row[data-align="end"] .dsh-invest-executor-session-chat-aside { order: 0; text-align: left; }
.dsh-invest-executor-session-chat-who { font-size: 11px; }
.dsh-invest-executor-session-chat-time { font-size: 9.5px; }
.dsh-invest-executor-session-chat-bubble,
.dsh-invest-executor-session-chat-row[data-align="end"] .dsh-invest-executor-session-chat-bubble,
.dsh-invest-executor-session-chat-row[data-align="start"] .dsh-invest-executor-session-chat-bubble,
.dsh-invest-executor-session-chat-row[data-kind="session"] .dsh-invest-executor-session-chat-bubble {
  order: 0;
  width: 100%;
  min-width: 0;
  max-width: none;
  margin-top: 2px;
  padding: 11px 13px;
  border: 1px solid var(--ex-line);
  border-left: 2px solid var(--ex-line-2);
  border-radius: 11px;
  background: var(--ex-panel);
}
.dsh-invest-executor-session-chat-row[data-kind="agent"] .dsh-invest-executor-session-chat-bubble { border-left-color: color-mix(in srgb, var(--ex-violet) 55%, var(--ex-line)); border-right-color: var(--ex-line); }
.dsh-invest-executor-session-chat-row[data-kind="venue"] .dsh-invest-executor-session-chat-bubble,
.dsh-invest-executor-session-chat-row[data-kind="approval"] .dsh-invest-executor-session-chat-bubble,
.dsh-invest-executor-session-chat-row[data-kind="reconcile"] .dsh-invest-executor-session-chat-bubble { border-left-color: color-mix(in srgb, var(--ex-amber) 55%, var(--ex-line)); border-right-color: var(--ex-line); }
.dsh-invest-executor-session-chat-row[data-kind="session"] .dsh-invest-executor-session-chat-bubble { border-left-color: color-mix(in srgb, var(--ex-green) 45%, var(--ex-line)); border-right-color: var(--ex-line); }
.dsh-invest-executor-session-chat-row[data-kind="executor"] .dsh-invest-executor-session-chat-bubble { border-left-color: color-mix(in srgb, var(--ex-blue) 40%, var(--ex-line)); }
 .dsh-invest-executor-session-chat-intro-title { font-size: 14px; }
  .dsh-invest-executor-session-chat-intro-meta { font-size: 11px; }
  .dsh-invest-executor-session-chat-turn-head { padding: 12px 0 8px; gap: 6px; }
  .dsh-invest-executor-session-chat-turn-trigger { font-size: 11.5px; }
  .dsh-invest-executor-session-chat-turn-trigger-label { font-size: 9px; }
  .dsh-invest-executor-session-chat-turn-trigger small { font-size: 10px; }
  .dsh-invest-executor-session-chat-turn-state { font-size: 10.5px; }
  .dsh-invest-executor-session-chat-turn-time, .dsh-invest-executor-session-chat-turn-duration { font-size: 10.5px; }
  .dsh-invest-executor-session-chat-turn-badge { font-size: 9.5px; }
  .dsh-invest-executor-session-chat-title { font-size: 13.5px; }
  .dsh-invest-executor-session-chat-body { margin-top: 5px; font-size: 13px; line-height: 1.6; }
  .dsh-invest-executor-session-chat-who { font-size: 11.5px; }
  .dsh-invest-executor-session-chat-field { font-size: 10.5px; }

@container (max-width: 560px) {
  .dsh-invest-executor-session-chat-row .dsh-invest-executor-session-chat-bubble,
  .dsh-invest-executor-session-chat-row[data-align="end"] .dsh-invest-executor-session-chat-bubble { max-width: none; }
  .dsh-invest-executor-session-chat-avatar { width: 26px; height: 26px; border-radius: 8px; }
  .dsh-invest-executor-session-chat-avatar svg { width: 13px; height: 13px; }
}


.dsh-invest-executor-session-chat-notice {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex-wrap: wrap;
  max-width: 94%;
  margin: 5px auto;
  padding: 0 10px;
  color: var(--ex-dim);
  font-size: 10px;
  line-height: 1.5;
  text-align: center;
}
.dsh-invest-executor-session-chat-notice-dot { width: 4px; height: 4px; flex: 0 0 auto; border-radius: 999px; background: var(--ex-line-2); }
.dsh-invest-executor-session-chat-notice[data-tone="ok"] .dsh-invest-executor-session-chat-notice-dot { background: var(--ex-green); }
.dsh-invest-executor-session-chat-notice[data-tone="info"] .dsh-invest-executor-session-chat-notice-dot { background: var(--ex-blue); }
.dsh-invest-executor-session-chat-notice[data-tone="warn"] .dsh-invest-executor-session-chat-notice-dot { background: var(--ex-amber); }
.dsh-invest-executor-session-chat-notice[data-tone="bad"] .dsh-invest-executor-session-chat-notice-dot { background: var(--ex-red); }
.dsh-invest-executor-session-chat-notice-actor { color: var(--ex-dim); font-size: 8.5px; }
.dsh-invest-executor-session-chat-notice-text { color: var(--ex-muted); }
.dsh-invest-executor-session-chat-notice-detail { flex-basis: 100%; color: var(--ex-dim); font-size: 9.5px; white-space: pre-wrap; overflow-wrap: anywhere; }
.dsh-invest-executor-session-chat-notice-time { color: var(--ex-dim); font-family: var(--ex-mono); font-size: 9px; }
.dsh-invest-executor-session-chat-row[data-kind="turn"] { justify-content: stretch; margin: 8px 0 3px; }
.dsh-invest-executor-session-chat-turn {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  color: var(--ex-dim);
  font-family: var(--ex-mono);
  font-size: 9px;
  line-height: 1.45;
  white-space: nowrap;
}
.dsh-invest-executor-session-chat-turn::before,
.dsh-invest-executor-session-chat-turn::after { content: ""; flex: 1; height: 1px; background: var(--ex-line); }
.dsh-invest-executor-session-chat-turn small { color: var(--ex-dim); font-size: 8.5px; }
.dsh-invest-executor-session-chat-meta {
  margin-bottom: 4px;
  color: var(--ex-dim);
  font-family: var(--ex-mono);
  font-size: 9px;
  line-height: 1.45;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.dsh-invest-executor-session-chat-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
  flex-wrap: nowrap;
}
.dsh-invest-executor-session-chat-status {
  flex: 0 0 auto;
  align-self: center;
  padding: 1px 6px;
  white-space: nowrap;
  font-size: 9.5px;
  line-height: 14px;
  border: 1px solid var(--ex-line);
  border-radius: 999px;
  background: var(--ex-panel);
  color: var(--ex-muted);
  font-size: 9px;
  font-weight: 600;
  line-height: 1.35;
  white-space: nowrap;
}
.dsh-invest-executor-session-chat-status[data-tone="ok"] { color: var(--ex-green); border-color: color-mix(in srgb, var(--ex-green) 25%, var(--ex-line)); background: color-mix(in srgb, var(--ex-green) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-chat-status[data-tone="warn"] { color: var(--ex-amber); border-color: color-mix(in srgb, var(--ex-amber) 25%, var(--ex-line)); background: color-mix(in srgb, var(--ex-amber) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-chat-status[data-tone="bad"] { color: var(--ex-red); border-color: color-mix(in srgb, var(--ex-red) 25%, var(--ex-line)); background: color-mix(in srgb, var(--ex-red) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-chat-status[data-tone="info"] { color: var(--ex-blue); border-color: color-mix(in srgb, var(--ex-blue) 25%, var(--ex-line)); background: color-mix(in srgb, var(--ex-blue) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-chat-status-dot {
  flex: 0 0 auto;
  width: 5px;
  height: 5px;
  margin-top: 4px;
  border-radius: 999px;
  background: currentColor;
}
.dsh-invest-executor-session-chat-status-dot[data-tone="ok"] { color: var(--ex-green); }
.dsh-invest-executor-session-chat-status-dot[data-tone="warn"] { color: var(--ex-amber); }
.dsh-invest-executor-session-chat-status-dot[data-tone="bad"] { color: var(--ex-red); }
.dsh-invest-executor-session-chat-status-dot[data-tone="info"] { color: var(--ex-blue); }
.dsh-invest-executor-session-chat-status-dot[data-tone="muted"] { color: var(--ex-dim); }
.dsh-invest-executor-session-chat-stages {
  margin-top: 7px;
  padding-top: 6px;
  border-top: 1px solid color-mix(in srgb, var(--ex-line) 70%, transparent);
  color: var(--ex-dim);
  font-family: var(--ex-mono);
  font-size: 8.5px;
  line-height: 1.5;
  letter-spacing: .01em;
}
.dsh-invest-executor-session-chat-event { color: var(--ex-dim); font-family: var(--ex-mono); font-size: 8.5px; }
.dsh-invest-executor-session-chat-id { color: var(--ex-dim); font-family: var(--ex-mono); font-size: 8px; opacity: .7; }
.dsh-invest-executor-session-chat-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2px 10px;
  margin: 6px 0 0;
}
.dsh-invest-executor-session-chat-field { display: flex; align-items: baseline; gap: 5px; min-width: 0; }
.dsh-invest-executor-session-chat-field dt { flex: 0 0 auto; color: var(--ex-dim); font-size: 9px; }
.dsh-invest-executor-session-chat-field dd {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  color: var(--ex-muted);
  font-family: var(--ex-mono);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-session-chat-field dd[data-tone="ok"] { color: var(--ex-green); }
.dsh-invest-executor-session-chat-field dd[data-tone="bad"] { color: var(--ex-red); }
.dsh-invest-executor-session-chat-field dd[data-tone="warn"] { color: var(--ex-amber); }
.dsh-invest-executor-session-chat-fill {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 6px;
  color: var(--ex-muted);
  font-family: var(--ex-mono);
  font-size: 9px;
  white-space: nowrap;
}
.dsh-invest-executor-session-chat-fill-bar { flex: 1 1 auto; min-width: 40px; height: 4px; border-radius: 999px; background: var(--ex-line); overflow: hidden; }
.dsh-invest-executor-session-chat-fill-bar i { display: block; height: 100%; border-radius: inherit; background: var(--ex-green); }
.dsh-invest-executor-session-chat-fill-value { color: var(--ex-dim); margin-left: auto; }
.dsh-invest-executor-session-chat-row[data-align="end"] .dsh-invest-executor-session-chat-aside { align-items: flex-end; }
.dsh-invest-executor-session-chat-user-title {
  color: var(--ex-text);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.4;
  text-align: right;
  overflow-wrap: anywhere;
}
.dsh-invest-executor-session-chat-turn-control {
  width: 100%;
  padding: 3px 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.dsh-invest-executor-session-chat-turn-head { display: flex; flex-direction: column; gap: 5px; width: 100%; min-width: 0; padding: 10px 0 6px; border: 0; border-top: 1px solid var(--ex-line); border-radius: 0; background: none; color: inherit; text-align: left; }
.dsh-invest-executor-session-chat-turn-control { cursor: pointer; }
.dsh-invest-executor-session-chat-turn-control:hover { color: var(--ex-muted); }
.dsh-invest-executor-session-chat-turn-trigger { display: flex; align-items: center; gap: 5px; min-width: 0; flex-wrap: wrap; color: var(--ex-muted); font-size: 10.5px; }
.dsh-invest-executor-session-chat-turn-trigger-label { padding: 1px 5px; border: 1px solid color-mix(in srgb, var(--ex-blue) 55%, var(--ex-line)); border-radius: 3px; color: var(--ex-blue); font-size: 8.5px; font-weight: 600; letter-spacing: .04em; }
.dsh-invest-executor-session-chat-turn-trigger-icon { display: inline-flex; color: var(--ex-blue); }
.dsh-invest-executor-session-chat-turn-trigger-icon svg { width: 12px; height: 12px; }
.dsh-invest-executor-session-chat-turn-trigger small { color: var(--ex-dim); font-size: 9px; }
.dsh-invest-executor-session-chat-turn-meta { display: flex; align-items: center; gap: 7px; min-width: 0; flex-wrap: wrap; color: var(--ex-muted); font-size: 10px; }
.dsh-invest-executor-session-chat-turn-state { font-size: 9.5px; font-weight: 600; }
.dsh-invest-executor-session-chat-turn-state[data-tone="ok"] { color: var(--ex-green); }
.dsh-invest-executor-session-chat-turn-state[data-tone="warn"] { color: var(--ex-amber); }
.dsh-invest-executor-session-chat-turn-state[data-tone="bad"] { color: var(--ex-red); }
.dsh-invest-executor-session-chat-turn-time { color: var(--ex-dim); font-size: 10px; font-variant-numeric: tabular-nums; }
.dsh-invest-executor-session-chat-turn-duration { color: var(--ex-dim); font-size: 10px; font-variant-numeric: tabular-nums; }
.dsh-invest-executor-session-chat-turn-badge { display: inline-flex; align-items: center; gap: 3px; padding: 1px 5px; border: 1px solid var(--ex-line); border-radius: 3px; color: var(--ex-muted); font-size: 9px; }
.dsh-invest-executor-session-chat-turn-badge svg { width: 10px; height: 10px; }
.dsh-invest-executor-session-chat-turn-chev { margin-left: auto; color: var(--ex-dim); font-size: 14px; line-height: 1; transition: transform .18s ease; }
.dsh-invest-executor-session-chat-turn-chev[data-open="true"] { transform: rotate(90deg); }
.dsh-invest-executor-session-chat-turn-chevron { display: inline-block; margin-left: 2px; transition: transform .18s ease; }
.dsh-invest-executor-session-chat-turn-chevron[data-open="true"] { transform: rotate(90deg); }
.dsh-invest-executor-session-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}
.dsh-invest-executor-session-chat-unknown-payload { flex-basis: 100%; min-width: 0; margin-top: 4px; }
.dsh-invest-executor-session-chat-unknown-payload > summary {
  color: var(--ex-dim);
  font-size: 9.5px;
  cursor: pointer;
  list-style: none;
}
.dsh-invest-executor-session-chat-unknown-payload > summary::before { content: "›"; display: inline-block; margin-right: 4px; transition: transform .15s ease; }
.dsh-invest-executor-session-chat-unknown-payload[open] > summary::before { transform: rotate(90deg); }
.dsh-invest-executor-session-chat-unknown-payload pre {
  max-height: 40vh;
  margin: 4px 0 0;
  overflow: auto;
  color: var(--ex-muted);
  font-family: var(--ex-mono);
  font-size: 9px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-invest-executor-session-chat-unknown-truncated { color: var(--ex-dim); font-size: 9px; }
.dsh-invest-executor-session-chat-row-action {
  display: inline-grid;
  place-items: center;
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: none;
  color: var(--ex-dim);
  opacity: 0;
  cursor: pointer;
  transition: opacity .12s ease, color .12s ease;
}
.dsh-invest-executor-session-chat-row-action svg { width: 12px; height: 12px; }
.dsh-invest-executor-session-chat-dock-link { margin-top: 7px; padding: 0; border: 0; background: none; color: var(--ex-blue); font-size: 10px; font-weight: 600; cursor: pointer; }
.dsh-invest-executor-session-chat-dock-link:hover { text-decoration: underline; }
.dsh-invest-executor-session-chat-row:hover .dsh-invest-executor-session-chat-row-action,
.dsh-invest-executor-session-chat-row:focus-within .dsh-invest-executor-session-chat-row-action { opacity: 1; }
.dsh-invest-executor-session-chat-row-action:hover { color: var(--ex-muted); }
.dsh-invest-executor-session-chat-row-action:focus-visible { opacity: 1; outline: 1px solid var(--ex-muted); outline-offset: 1px; }
.dsh-invest-executor-session-chat-row-action[data-copied] { opacity: 1; color: var(--ex-green); }
@media (prefers-reduced-motion: reduce) {
  .dsh-invest-executor-session-chat-row-action { transition: none; }
}
.dsh-invest-executor-session-chat-turn-duration { color: var(--ex-dim); font-family: var(--ex-mono); font-size: 8.5px; }
.dsh-invest-executor-session-chat-running {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 2px 3px;
  color: var(--ex-muted);
  font-size: 10px;
}
.dsh-invest-executor-session-chat-running-icon { display: inline-flex; color: var(--ex-blue); }
.dsh-invest-executor-session-chat-running-icon svg { width: 14px; height: 14px; animation: dsh-invest-executor-session-running-spin 1.4s linear infinite; }
.dsh-invest-executor-session-chat-running-timer { color: var(--ex-blue); font: 600 10px/1.4 var(--ex-mono); font-variant-numeric: tabular-nums; }
@keyframes dsh-invest-executor-session-running-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .dsh-invest-executor-session-chat-running-icon svg { animation: none; }
}
.dsh-invest-executor-session-chat-mini {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  padding: 2px 3px;
  color: var(--ex-dim);
  font-size: 9.5px;
  line-height: 1.4;
}
.dsh-invest-executor-session-chat-mini-time { flex: none; color: var(--ex-dim); font-family: var(--ex-mono); font-size: 8.5px; }
.dsh-invest-executor-session-chat-mini b { flex: none; color: var(--ex-muted); font-weight: 500; }
.dsh-invest-executor-session-chat-mini-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-executor-session-chat-mini-status { flex: none; margin-left: auto; font-size: 8.5px; }
.dsh-invest-executor-session-chat-mini-status[data-tone="ok"] { color: var(--ex-green); }
.dsh-invest-executor-session-chat-mini-status[data-tone="warn"] { color: var(--ex-amber); }
.dsh-invest-executor-session-chat-mini-status[data-tone="bad"] { color: var(--ex-red); }
.dsh-invest-executor-session-chat-mini[data-kind="venue"] b { color: var(--ex-amber); }
.dsh-invest-executor-session-chat-mini[data-kind="agent"] b { color: var(--ex-violet); }
.dsh-invest-executor-session-chat-fold-header {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 100%;
  padding: 3px 0;
  border: 0;
  background: transparent;
  color: var(--ex-dim);
  font: inherit;
  font-size: 9.5px;
  line-height: 1.4;
  cursor: pointer;
}
.dsh-invest-executor-session-chat-fold-header:hover { color: var(--ex-muted); }
.dsh-invest-executor-session-chat-fold-header small { color: var(--ex-dim); font-size: 8.5px; }
.dsh-invest-executor-session-chat-fold-categories { color: var(--ex-muted); font-family: var(--ex-mono); font-size: 8.5px; }
.dsh-invest-executor-session-chat-fold-chevron[data-open="true"] { transform: rotate(90deg); }
/* 与详情面板的 .chat-fold-body 分开：那份是 flex，display 一样就不能靠 0fr 收起。 */
.dsh-invest-executor-session-chat-fold-collapse {
  display: grid;
  grid-template-rows: 0fr;
  overflow: hidden;
  transition: grid-template-rows .18s ease;
}
.dsh-invest-executor-session-chat-fold-collapse[data-chat-fold-open="true"] {
  grid-template-rows: 1fr;
  max-height: min(52vh, 420px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 2px 0 4px;
}
.dsh-invest-executor-session-chat-fold[data-chat-turn-closing] { animation: dsh-invest-executor-session-fold-out .2s ease forwards; overflow: hidden; }
@keyframes dsh-invest-executor-session-fold-out {
  from { opacity: 1; max-height: 5000px; margin: 2px auto; }
  to { opacity: 0; max-height: 0; margin: 0 auto; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-invest-executor-session-chat-fold[data-chat-turn-closing] { animation: none; }
}
.dsh-invest-executor-session-chat-fold-inner { display: flex; flex-direction: column; gap: 2px; min-height: 0; }
@media (prefers-reduced-motion: reduce) {
  .dsh-invest-executor-session-chat-turn-chevron,
  .dsh-invest-executor-session-chat-fold-chevron,
  .dsh-invest-executor-session-chat-fold-collapse { transition: none; }
}

/* 收起轮次的行仍留在 DOM（hidden="until-found"），靠这个容器做行与行之间的边界。 */
.dsh-invest-executor-session-chat-row-slot { width: 100%; min-width: 0; }
.dsh-invest-executor-session-chat-row-slot:focus { outline: none; }
/* 收起轮次的 group 没有 header，容器不该留着 2px 外边距的空隙。 */
.dsh-invest-executor-session-chat-fold[data-chat-fold-hidden] { margin: 0; }
.dsh-invest-executor-session-chat-fold { width: 100%; max-width: 94%; margin: 2px auto; }
.dsh-invest-executor-session-chat-fold > summary {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 3px 0;
  color: var(--ex-dim);
  font-size: 9.5px;
  line-height: 1.4;
  list-style: none;
  cursor: pointer;
}
.dsh-invest-executor-session-chat-fold > summary::-webkit-details-marker { display: none; }
.dsh-invest-executor-session-chat-fold-chevron { display: inline-block; transition: transform .15s ease; }
.dsh-invest-executor-session-chat-fold[open] .dsh-invest-executor-session-chat-fold-chevron { transform: rotate(90deg); }
.dsh-invest-executor-session-chat-fold-body { display: flex; flex-direction: column; gap: 2px; padding: 2px 0 4px; }
.dsh-invest-executor-session-chat-approval-details { margin-top: 6px; }
.dsh-invest-executor-session-chat-approval-details > summary {
  color: var(--ex-dim);
  font-size: 9.5px;
  line-height: 1.5;
  list-style: none;
  cursor: pointer;
}
.dsh-invest-executor-session-chat-approval-details > summary::-webkit-details-marker { display: none; }
.dsh-invest-executor-session-chat-approval-details > summary::before { content: "›"; display: inline-block; margin-right: 4px; transition: transform .15s ease; }
.dsh-invest-executor-session-chat-approval-details[open] > summary::before { transform: rotate(90deg); }

.dsh-invest-executor-session-chat [data-density="compact"] .dsh-invest-executor-session-chat-bubble {
  padding: 5px 8px;
  border-width: 0 1px;
  background: transparent;
}
.dsh-invest-executor-session-chat [data-density="compact"] .dsh-invest-executor-session-chat-title { color: var(--ex-muted); font-size: 11px; }
.dsh-invest-executor-session-chat [data-density="compact"] .dsh-invest-executor-session-chat-head .dsh-invest-executor-session-chat-status-dot { margin-top: 0; }
.dsh-invest-executor-session-chat [data-density="compact"] .dsh-invest-executor-session-chat-row { margin: 1px 0; }
.dsh-invest-executor-session-chat [data-density="detailed"] .dsh-invest-executor-session-chat-bubble { max-width: 82%; }
.dsh-invest-executor-session-chat .dsh-invest-executor-session-chat-bubble [data-approval-thread] {
  margin-top: 5px;
  padding: 0;
  border: 0;
  background: transparent;
}
.dsh-invest-executor-session-trade { display: flex; flex-direction: column; gap: 10px; }
/* 详情页比一屏高时让 pane 自己滚，卡片/KPI 不许被挤扁（挤扁后 overflow 会裁掉底部事实条）。 */
.dsh-invest-executor-session-trade > * { flex: 0 0 auto; }
.dsh-invest-executor-session-trade-exports {
  display: inline-flex; align-items: center; gap: 5px; margin-left: auto;
}
.dsh-invest-executor-session-trade-exports button {
  height: 22px; padding: 0 7px; border: 1px solid var(--ex-line); border-radius: 6px;
  background: transparent; color: var(--ex-muted); font: inherit; font-size: 9px; cursor: pointer;
}
.dsh-invest-executor-session-trade-exports button:hover { color: var(--ex-text); border-color: var(--ex-muted); }
/* 旧详情页的四张统计卡:独立卡面 + 图标语义,数字用等宽字形保证纵向对位。 */
.dsh-invest-executor-session-trade-kpis {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}
.dsh-invest-executor-session-trade-kpi {
  display: grid;
  gap: 4px;
  min-width: 0;
  padding: 9px 10px 10px;
  border: 1px solid var(--ex-line);
  border-radius: 9px;
  background: var(--ex-panel);
}
.dsh-invest-executor-session-trade-kpi-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
.dsh-invest-executor-session-trade-kpi-icon {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 6px;
  background: color-mix(in srgb, currentColor 12%, var(--ex-panel-2));
  color: var(--ex-muted);
}
.dsh-invest-executor-session-trade-kpi-icon svg { width: 13px; height: 13px; }
.dsh-invest-executor-session-trade-kpi[data-tone="up"] .dsh-invest-executor-session-trade-kpi-icon { color: var(--ex-up); }
.dsh-invest-executor-session-trade-kpi[data-tone="down"] .dsh-invest-executor-session-trade-kpi-icon { color: var(--ex-down); }
.dsh-invest-executor-session-trade-kpi-label {
  min-width: 0;
  overflow: hidden;
  color: var(--ex-dim);
  font-size: 10px;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-session-trade-kpi-value {
  overflow: hidden;
  color: var(--ex-text);
  font-family: var(--ex-mono);
  font-size: 17px;
  font-weight: 500;
  letter-spacing: -.01em;
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-session-trade-kpi[data-tone="up"] .dsh-invest-executor-session-trade-kpi-value { color: var(--ex-up); }
.dsh-invest-executor-session-trade-kpi[data-tone="down"] .dsh-invest-executor-session-trade-kpi-value { color: var(--ex-down); }
.dsh-invest-executor-session-trade-kpi[data-tone="warn"] .dsh-invest-executor-session-trade-kpi-value { color: var(--ex-amber); }
.dsh-invest-executor-session-trade-kpi[data-tone="warn"] .dsh-invest-executor-session-trade-kpi-icon { color: var(--ex-amber); }
.dsh-invest-executor-session-trade-kpi-sub {
  overflow: hidden;
  color: var(--ex-dim);
  font-size: 9.5px;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-session-trade-up { color: var(--ex-up) !important; }
.dsh-invest-executor-session-trade-down { color: var(--ex-down) !important; }
.dsh-invest-executor-session-equity { border: 1px solid var(--ex-line); border-radius: 10px; background: var(--ex-panel); overflow: hidden; }
.dsh-invest-executor-session-equity header { display: flex; align-items: baseline; gap: 7px; flex-wrap: wrap; padding: 8px 10px; border-bottom: 1px solid var(--ex-line); }
.dsh-invest-executor-session-equity header h3 { margin: 0; color: var(--ex-text); font-size: 12px; font-weight: 600; }
.dsh-invest-executor-session-equity header span { color: var(--ex-dim); font-size: 9.5px; }
.dsh-invest-executor-session-equity-empty { display: grid; gap: 3px; padding: 20px 12px; text-align: center; }
.dsh-invest-executor-session-equity-empty b { color: var(--ex-muted); font-size: 11px; font-weight: 550; }
.dsh-invest-executor-session-equity-empty span { color: var(--ex-dim); font-size: 9.5px; line-height: 1.5; }
.dsh-invest-executor-session-account-ledger { display: flex; flex-direction: column; border-top: 1px solid var(--ex-line); }
.dsh-invest-executor-session-account-ledger-head { display: flex; align-items: baseline; gap: 8px; padding: 10px 0 6px; }
.dsh-invest-executor-session-account-ledger-head b { color: var(--ex-text); font-size: 12px; font-weight: 600; }
.dsh-invest-executor-session-account-ledger-head span { color: var(--ex-dim); font-size: 9.5px; }
.dsh-invest-executor-session-account-slice {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 0;
  border-top: 1px solid var(--ex-line);
}
.dsh-invest-executor-session-account-slice-main { min-width: 0; flex: 1 1 180px; display: flex; flex-direction: column; gap: 1px; }
.dsh-invest-executor-session-account-slice-main b { color: var(--ex-text); font-size: 11px; font-weight: 600; }
.dsh-invest-executor-session-account-slice-main span { color: var(--ex-dim); font-family: var(--ex-mono); font-size: 9px; }
.dsh-invest-executor-session-account-slice-cell { min-width: 62px; color: var(--ex-muted); font-family: var(--ex-mono); font-size: 10.5px; text-align: right; }
.dsh-invest-executor-session-account-slice-cell small { display: block; color: var(--ex-dim); font-family: inherit; font-size: 8.5px; }
.dsh-invest-executor-session-account-empty { margin: 0; padding: 12px 0; color: var(--ex-dim); font-size: 10.5px; }
/* ── 订单 / 成交历史 ─────────────────────────────────────────── */
.dsh-invest-executor-session-records { display: flex; flex-direction: column; gap: 10px; }
/*
 * 吸顶筛选头：历史是长列表，滚到几百行仍要能改筛选。负 margin 把头部拉进
 * pane 的顶部内边距里，滚动内容不会从上方漏出来；560 档在容器查询里改成 12px。
 */
.dsh-invest-executor-session-record-head {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: -14px -16px 0;
  padding: 14px 16px 8px;
  background: var(--ex-bg);
  border-bottom: 1px solid var(--ex-line);
}
/* pane 的 14px 顶部内边距在吸顶头之上；补一块同色背景，滚动的行不会从上面漏出来。 */
.dsh-invest-executor-session-record-head::before {
  content: '';
  position: absolute;
  right: 0;
  bottom: 100%;
  left: 0;
  height: 14px;
  background: var(--ex-bg);
}
.dsh-invest-executor-session-record-head-main { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.dsh-invest-executor-session-record-head-main h2 { margin: 0; color: var(--ex-text); font-size: 14px; font-weight: 600; }
.dsh-invest-executor-session-record-head-main > span { color: var(--ex-dim); font-family: var(--ex-mono); font-size: 10px; }
.dsh-invest-executor-session-record-search {
  display: flex;
  align-items: center;
  gap: 5px;
  flex: 1 1 150px;
  min-width: 0;
  max-width: 220px;
  height: 26px;
  margin-left: auto;
  padding: 0 8px;
  border: 1px solid var(--ex-line);
  border-radius: 7px;
  background: var(--ex-panel);
  color: var(--ex-dim);
}
.dsh-invest-executor-session-record-search:focus-within { border-color: var(--ex-line-2); color: var(--ex-muted); }
.dsh-invest-executor-session-record-search svg { width: 11px; height: 11px; flex: 0 0 auto; }
.dsh-invest-executor-session-record-search input {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ex-text);
  font-size: 10px;
  outline: none;
}
.dsh-invest-executor-session-record-search input::placeholder { color: var(--ex-dim); }
.dsh-invest-executor-session-record-head-filters { display: flex; align-items: center; min-width: 0; }
.dsh-invest-executor-session-filters { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin-left: auto; }
.dsh-invest-executor-session-filter {
  height: 26px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 7px;
  border: 1px solid var(--ex-line);
  border-radius: 7px;
  background: var(--ex-panel);
  color: var(--ex-dim);
  font-size: 10px;
  white-space: nowrap;
}
.dsh-invest-executor-session-filter:hover { border-color: var(--ex-line-2); color: var(--ex-muted); }
.dsh-invest-executor-session-filter[aria-expanded="true"] { color: var(--ex-text); }
.dsh-invest-executor-session-filter[data-filter-active="true"] {
  border-color: color-mix(in srgb, var(--ex-green) 30%, var(--ex-line));
  background: color-mix(in srgb, var(--ex-green) 8%, var(--ex-panel));
  color: var(--ex-text);
}
.dsh-invest-executor-session-filter b { color: var(--ex-muted); font-weight: 560; max-width: 110px; overflow: hidden; text-overflow: ellipsis; }
.dsh-invest-executor-session-filter svg { width: 9px; height: 9px; color: var(--ex-dim); }
.dsh-invest-executor-session-filter-clear {
  height: 26px;
  padding: 0 7px;
  border: 1px dashed var(--ex-line-2);
  border-radius: 7px;
  background: transparent;
  color: var(--ex-dim);
  font-size: 10px;
  white-space: nowrap;
}
.dsh-invest-executor-session-filter-clear:hover { border-color: var(--ex-muted); color: var(--ex-text); }
.dsh-invest-executor-session-record-progress { color: var(--ex-dim); font-family: var(--ex-mono); font-size: 9.5px; }
.dsh-invest-executor-session-record-scope {
  padding: 1px 6px;
  border: 1px solid var(--ex-line);
  border-radius: 999px;
  color: var(--ex-muted);
  font-family: var(--ex-mono);
  font-size: 9px;
  white-space: nowrap;
}
.dsh-invest-executor-session-record-list { display: flex; flex-direction: column; gap: 6px; }
.dsh-invest-executor-session-record-day { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dsh-invest-executor-session-record-day + .dsh-invest-executor-session-record-day { margin-top: 3px; }
.dsh-invest-executor-session-record-day-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  padding: 2px 2px 0;
  color: var(--ex-dim);
  font-size: 9.5px;
  letter-spacing: .03em;
}
.dsh-invest-executor-session-record-day-head b { margin-left: auto; color: var(--ex-muted); font-family: var(--ex-mono); font-size: 9px; font-weight: 550; white-space: nowrap; }
.dsh-invest-executor-session-record-row { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.dsh-invest-executor-session-record-top {
  display: flex;
  align-items: stretch;
  gap: 4px;
  min-width: 0;
  border-radius: 10px;
  cursor: pointer;
}
.dsh-invest-executor-session-record-top:focus-visible { outline: 2px solid var(--ex-blue); outline-offset: 2px; }
.dsh-invest-executor-session-record-card-slot { display: flex; flex: 1 1 auto; min-width: 0; }
.dsh-invest-executor-session-record-card-slot > * { flex: 1 1 auto; min-width: 0; }
.dsh-invest-executor-session-record-compact {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
  padding: 7px 9px;
  border: 1px solid var(--ex-line);
  border-radius: 10px;
  background: var(--ex-panel);
}
.dsh-invest-executor-session-record-top:hover .dsh-invest-executor-session-record-compact { border-color: var(--ex-line-2); }
.dsh-invest-executor-session-record-top:hover .dsh-invest-executor-order-card { border-color: var(--ex-line-2); }
.dsh-invest-executor-session-record-top:hover .dsh-invest-executor-fill-card { border-color: var(--ex-line-2); }
.dsh-invest-executor-session-record-compact-main { min-width: 0; flex: 1 1 auto; display: flex; flex-direction: column; gap: 1px; }
.dsh-invest-executor-session-record-compact-main b { color: var(--ex-text); font-size: 11.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-executor-session-record-compact-main span { color: var(--ex-dim); font-family: var(--ex-mono); font-size: 9px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-executor-session-record-compact-id {
  flex: 0 1 auto;
  max-width: 30%;
  overflow: hidden;
  color: var(--ex-dim);
  font-family: var(--ex-mono);
  font-size: 8.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-session-record-chevron { flex: 0 0 auto; align-self: center; display: grid; place-items: center; width: 18px; height: 26px; color: var(--ex-dim); }
.dsh-invest-executor-session-record-chevron svg { width: 11px; height: 11px; transition: transform .14s ease; }
.dsh-invest-executor-session-record-top[aria-expanded="true"] .dsh-invest-executor-session-record-chevron svg { transform: rotate(180deg); }
.dsh-invest-executor-session-record-detail {
  margin: 2px 0 4px;
  padding: 8px 10px;
  border: 1px solid var(--ex-line);
  border-radius: 8px;
  background: var(--ex-panel-2);
}
.dsh-invest-executor-session-record-detail-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.dsh-invest-executor-session-record-detail-head span { color: var(--ex-dim); font-size: 9px; letter-spacing: .04em; }
.dsh-invest-executor-session-record-copy {
  margin-left: auto;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--ex-line);
  border-radius: 6px;
  background: var(--ex-panel);
  color: var(--ex-muted);
  font-size: 9.5px;
  white-space: nowrap;
}
.dsh-invest-executor-session-record-copy:hover { border-color: var(--ex-line-2); color: var(--ex-text); }
.dsh-invest-executor-session-record-copy:focus-visible { outline: 2px solid var(--ex-blue); outline-offset: 1px; }
.dsh-invest-executor-session-record-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 6px 14px; margin: 0; }
.dsh-invest-executor-session-record-facts > div { min-width: 0; }
.dsh-invest-executor-session-record-facts dt { color: var(--ex-dim); font-size: 8.5px; letter-spacing: .03em; }
.dsh-invest-executor-session-record-facts dd { margin: 1px 0 0; color: var(--ex-muted); font-family: var(--ex-mono); font-size: 10px; line-height: 1.45; overflow-wrap: anywhere; }
.dsh-invest-executor-session-record-status {
  flex: 0 0 auto;
  padding: 1px 6px;
  border: 1px solid var(--ex-line);
  border-radius: 999px;
  background: var(--ex-panel);
  color: var(--ex-muted);
  font-size: 9px;
  font-weight: 600;
  white-space: nowrap;
}
.dsh-invest-executor-session-record-status[data-order-status="filled"] { color: var(--ex-green); border-color: color-mix(in srgb, var(--ex-green) 25%, var(--ex-line)); background: color-mix(in srgb, var(--ex-green) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-record-status[data-order-status="partial"],
.dsh-invest-executor-session-record-status[data-order-status="ack"] { color: var(--ex-amber); border-color: color-mix(in srgb, var(--ex-amber) 25%, var(--ex-line)); background: color-mix(in srgb, var(--ex-amber) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-record-status[data-order-status="rejected"] { color: var(--ex-red); border-color: color-mix(in srgb, var(--ex-red) 25%, var(--ex-line)); background: color-mix(in srgb, var(--ex-red) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-record-status[data-fill-source="external"] { color: var(--ex-amber); border-color: color-mix(in srgb, var(--ex-amber) 25%, var(--ex-line)); background: color-mix(in srgb, var(--ex-amber) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-record-status[data-fill-source="reconciled"] { color: var(--ex-blue); border-color: color-mix(in srgb, var(--ex-blue) 25%, var(--ex-line)); background: color-mix(in srgb, var(--ex-blue) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-record-empty { display: grid; gap: 3px; padding: 22px 12px; text-align: center; }
.dsh-invest-executor-session-record-empty b { color: var(--ex-muted); font-size: 11px; font-weight: 550; }
.dsh-invest-executor-session-record-empty span { color: var(--ex-dim); font-size: 9.5px; }
.dsh-invest-executor-session-record-empty-action {
  justify-self: center;
  margin-top: 6px;
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--ex-line);
  border-radius: 7px;
  background: var(--ex-panel);
  color: var(--ex-muted);
  font-size: 10px;
}
.dsh-invest-executor-session-record-empty-action:hover { border-color: var(--ex-line-2); color: var(--ex-text); }
.dsh-invest-executor-session-record-more {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 10px 0 2px;
  color: var(--ex-dim);
  font-size: 9.5px;
  text-align: center;
}
.dsh-invest-executor-session-record-more-button {
  height: 24px;
  padding: 0 9px;
  border: 1px solid var(--ex-line);
  border-radius: 7px;
  background: var(--ex-panel);
  color: var(--ex-muted);
  font-size: 10px;
  white-space: nowrap;
}
.dsh-invest-executor-session-record-more-button:hover { border-color: var(--ex-line-2); color: var(--ex-text); }
.dsh-invest-executor-session-record-end {
  padding: 12px 0 2px;
  color: var(--ex-dim);
  font-family: var(--ex-mono);
  font-size: 9px;
  text-align: center;
}
.dsh-invest-executor-session-trajectory {
  display: flex;
  flex-direction: column;
  gap: 9px;
  overflow: hidden;
}
.dsh-invest-executor-session-trajectory-head {
  display: flex;
  align-items: center;
  gap: 6px 12px;
  flex-wrap: wrap;
  min-width: 0;
}
.dsh-invest-executor-session-trajectory-head-main { display: flex; align-items: baseline; gap: 8px; min-width: 0; flex-wrap: wrap; }
.dsh-invest-executor-session-trajectory-head h2 { margin: 0; font-size: 14px; font-weight: 500; }
.dsh-invest-executor-session-trajectory-head-main > span {
  color: var(--ex-dim);
  font-family: var(--ex-mono);
  font-size: 9.5px;
  white-space: nowrap;
}
.dsh-invest-executor-session-trajectory-head-facts {
  display: flex;
  align-items: center;
  gap: 4px 10px;
  flex-wrap: wrap;
  margin-left: auto;
  color: var(--ex-dim);
  font-family: var(--ex-mono);
  font-size: 9px;
}
.dsh-invest-executor-session-trajectory-head-facts > span { white-space: nowrap; }
.dsh-invest-executor-session-trajectory-head-facts [data-tone="bad"] { color: var(--ex-red); }
.dsh-invest-executor-session-trajectory-head-facts [data-tone="ok"] { color: var(--ex-dim); }
.dsh-invest-executor-session-trajectory-collapse {
  height: 23px;
  padding: 0 7px;
  border: 1px solid var(--ex-line);
  border-radius: 6px;
  background: var(--ex-panel);
  color: var(--ex-dim);
  font-family: inherit;
  font-size: 9px;
  white-space: nowrap;
}
.dsh-invest-executor-session-trajectory-collapse:hover { border-color: var(--ex-line-2); color: var(--ex-text); }
.dsh-invest-executor-session-trajectory-collapse[aria-pressed="true"] {
  border-color: color-mix(in srgb, var(--ex-blue) 28%, var(--ex-line));
  background: color-mix(in srgb, var(--ex-blue) 9%, var(--ex-panel));
  color: var(--ex-text);
}
.dsh-invest-executor-session-trajectory-fallback {
  margin: 0;
  padding: 6px 8px;
  border: 1px dashed var(--ex-line-2);
  border-radius: 7px;
  background: var(--ex-panel);
  color: var(--ex-dim);
  font-size: 9.5px;
  line-height: 1.5;
}
.dsh-invest-executor-session-trajectory-tools { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dsh-invest-executor-session-trajectory-search {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--ex-line);
  border-radius: 8px;
  background: var(--ex-panel);
}
.dsh-invest-executor-session-trajectory-search:focus-within {
  border-color: color-mix(in srgb, var(--ex-blue) 45%, var(--ex-line));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ex-blue) 12%, transparent);
}
.dsh-invest-executor-session-trajectory-search > svg { width: 12px; height: 12px; flex: 0 0 auto; color: var(--ex-dim); }
.dsh-invest-executor-session-trajectory-search input {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--ex-text);
  font-size: 11px;
}
.dsh-invest-executor-session-trajectory-search input::placeholder { color: var(--ex-dim); }
.dsh-invest-executor-session-trajectory-search input::-webkit-search-cancel-button { display: none; }
.dsh-invest-executor-session-trajectory-search-clear {
  width: 20px;
  height: 20px;
  flex: 0 0 auto;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--ex-dim);
  font-family: inherit;
  font-size: 14px;
  line-height: 1;
}
.dsh-invest-executor-session-trajectory-search-clear:hover { background: color-mix(in srgb, var(--ex-text) 8%, transparent); color: var(--ex-text); }
.dsh-invest-executor-session-trajectory-filters {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
  padding-bottom: 1px;
}
.dsh-invest-executor-session-trajectory-filters::-webkit-scrollbar { display: none; }
.dsh-invest-executor-session-trajectory-filter {
  height: 23px;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 7px;
  border: 1px solid var(--ex-line);
  border-radius: 999px;
  background: transparent;
  color: var(--ex-dim);
  font-size: 9.5px;
  white-space: nowrap;
  transition: border-color .14s ease, background-color .14s ease, color .14s ease;
}
.dsh-invest-executor-session-trajectory-filter:hover { border-color: var(--ex-line-2); color: var(--ex-muted); }
.dsh-invest-executor-session-trajectory-filter > span { color: var(--ex-dim); font-family: var(--ex-mono); font-size: 8.5px; }
.dsh-invest-executor-session-trajectory-filter[aria-pressed="true"] {
  border-color: color-mix(in srgb, var(--ex-green) 30%, var(--ex-line));
  background: color-mix(in srgb, var(--ex-green) 10%, var(--ex-panel));
  color: var(--ex-text);
}
.dsh-invest-executor-session-trajectory-filter[aria-pressed="true"] > span { color: var(--ex-green); }
.dsh-invest-executor-session-trajectory-filter-issue[aria-pressed="true"] {
  border-color: color-mix(in srgb, var(--ex-red) 36%, var(--ex-line));
  background: color-mix(in srgb, var(--ex-red) 10%, var(--ex-panel));
  color: var(--ex-red);
}
.dsh-invest-executor-session-trajectory-filter-issue[aria-pressed="true"] > span { color: var(--ex-red); }
.dsh-invest-executor-session-trajectory-clear {
  align-self: flex-start;
  height: 22px;
  padding: 0 7px;
  border: 1px dashed var(--ex-line-2);
  border-radius: 6px;
  background: transparent;
  color: var(--ex-dim);
  font-size: 9px;
}
.dsh-invest-executor-session-trajectory-clear:hover { border-color: var(--ex-muted); color: var(--ex-text); }
.dsh-invest-executor-session-trajectory-timeline {
  padding: 6px 8px 7px;
  border: 1px solid var(--ex-line);
  border-radius: 8px;
  background: var(--ex-panel);
}
.dsh-invest-executor-session-trajectory-timeline-head {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--ex-dim);
  font-family: var(--ex-mono);
  font-size: 8.5px;
}
.dsh-invest-executor-session-trajectory-timeline-head > span:first-child {
  margin-right: auto;
  color: var(--ex-muted);
  font-family: inherit;
  font-size: 9px;
  letter-spacing: .02em;
}
.dsh-invest-executor-session-trajectory-track {
  display: flex;
  align-items: stretch;
  gap: 2px;
  height: 20px;
  margin-top: 5px;
}
.dsh-invest-executor-session-trajectory-segment {
  flex: 1 1 0;
  min-width: 2px;
  max-width: 100%;
  padding: 0;
  border: 0;
  border-radius: 2px;
  background: var(--cat, var(--ex-dim));
  opacity: .72;
  transition: opacity .12s ease, transform .12s ease;
}
.dsh-invest-executor-session-trajectory-segment:hover { opacity: 1; transform: scaleY(1.16); }
.dsh-invest-executor-session-trajectory-segment[data-tone="bad"] { background: var(--ex-red); opacity: .95; }
.dsh-invest-executor-session-trajectory-segment[data-tone="warn"] { background: var(--ex-amber); opacity: .9; }
.dsh-invest-executor-session-trajectory-segment[data-selected="true"] {
  opacity: 1;
  box-shadow: 0 0 0 1px var(--ex-panel), 0 0 0 2px var(--ex-blue);
}
.dsh-invest-executor-session-trajectory-segment:focus-visible {
  outline: 1px solid var(--ex-blue);
  outline-offset: 1px;
}
.dsh-invest-executor-session-trajectory-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 2px 0 0;
  scrollbar-width: thin;
  scrollbar-color: var(--ex-line-2) transparent;
}
.dsh-invest-executor-session-trajectory-scroll::-webkit-scrollbar { width: 9px; }
.dsh-invest-executor-session-trajectory-scroll::-webkit-scrollbar-thumb { background: var(--ex-line-2); border: 3px solid var(--ex-bg); border-radius: 999px; }
.dsh-invest-executor-session-trajectory-group { position: relative; min-width: 0; }
.dsh-invest-executor-session-trajectory-group + .dsh-invest-executor-session-trajectory-group { margin-top: 8px; }
.dsh-invest-executor-session-trajectory-group-head {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--ex-bg);
  padding: 4px 0;
}
.dsh-invest-executor-session-trajectory-group-toggle {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 5px 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ex-dim);
  text-align: left;
}
.dsh-invest-executor-session-trajectory-group-toggle:hover { background: color-mix(in srgb, var(--ex-text) 4%, transparent); }
.dsh-invest-executor-session-trajectory-group-toggle > b {
  flex: 0 0 auto;
  color: var(--ex-text);
  font-size: 11px;
  font-weight: 500;
}
.dsh-invest-executor-session-trajectory-group-meta {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  overflow: hidden;
  color: var(--ex-dim);
  font-family: var(--ex-mono);
  font-size: 8.5px;
  white-space: nowrap;
}
.dsh-invest-executor-session-trajectory-group-meta > span { overflow: hidden; text-overflow: ellipsis; }
.dsh-invest-executor-session-trajectory-chevron {
  width: 9px;
  flex: 0 0 auto;
  color: var(--ex-dim);
  font-size: 12px;
  line-height: 1;
  transition: transform .15s ease;
}
.dsh-invest-executor-session-trajectory-group-toggle[aria-expanded="true"] .dsh-invest-executor-session-trajectory-chevron { transform: rotate(90deg); }
.dsh-invest-executor-session-trajectory-group-empty {
  margin: 0 0 2px 15px;
  padding: 7px 8px;
  border-left: 1px dashed var(--ex-line-2);
  color: var(--ex-dim);
  font-size: 9.5px;
  line-height: 1.5;
}
.dsh-invest-executor-session-trajectory-list {
  margin: 0;
  padding: 0 0 0 7px;
  list-style: none;
  border-left: 1px solid var(--ex-line);
}
.dsh-invest-executor-session-trajectory-row { border-bottom: 1px solid var(--ex-line); min-width: 0; }
.dsh-invest-executor-session-trajectory-row:last-child { border-bottom: 0; }
.dsh-invest-executor-session-trajectory-row[data-tone="bad"] { box-shadow: inset 2px 0 var(--ex-red); }
.dsh-invest-executor-session-trajectory-row[data-tone="warn"] { box-shadow: inset 2px 0 var(--ex-amber); }
.dsh-invest-executor-session-trajectory-row-toggle {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 7px 6px 7px 9px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
}
.dsh-invest-executor-session-trajectory-row-toggle:hover { background: color-mix(in srgb, var(--ex-text) 4%, transparent); }
.dsh-invest-executor-session-trajectory-row[data-selected="true"] > .dsh-invest-executor-session-trajectory-row-toggle {
  background: color-mix(in srgb, var(--ex-blue) 9%, transparent);
}
.dsh-invest-executor-session-trajectory-row-toggle:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--ex-blue) 55%, transparent);
  outline-offset: -2px;
}
.dsh-invest-executor-session-trajectory-row-head { display: flex; align-items: center; gap: 7px; min-width: 0; }
.dsh-invest-executor-session-trajectory-seq { flex: 0 0 auto; min-width: 28px; color: var(--ex-dim); font-family: var(--ex-mono); font-size: 9px; }
.dsh-invest-executor-session-trajectory-time { flex: 0 0 auto; color: var(--ex-muted); font-family: var(--ex-mono); font-size: 9px; white-space: nowrap; }
.dsh-invest-executor-session-trajectory-delta { flex: 0 0 auto; min-width: 44px; color: var(--ex-dim); font-family: var(--ex-mono); font-size: 8.5px; white-space: nowrap; }
.dsh-invest-executor-session-trajectory-tag {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  height: 16px;
  padding: 0 5px;
  border: 1px solid color-mix(in srgb, var(--cat, var(--ex-muted)) 22%, transparent);
  border-radius: 4px;
  background: color-mix(in srgb, var(--cat, var(--ex-muted)) 12%, transparent);
  color: var(--cat, var(--ex-muted));
  font-size: 8.5px;
  font-weight: 500;
  white-space: nowrap;
}
.dsh-invest-executor-session-trajectory-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ex-text);
  font-size: 11px;
  font-weight: 500;
}
.dsh-invest-executor-session-trajectory-status {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  height: 16px;
  padding: 0 5px;
  border: 1px solid var(--ex-line);
  border-radius: 999px;
  background: var(--ex-panel);
  color: var(--ex-muted);
  font-size: 8.5px;
  font-weight: 500;
  white-space: nowrap;
}
.dsh-invest-executor-session-trajectory-status[data-tone="ok"] { color: var(--ex-green); border-color: color-mix(in srgb, var(--ex-green) 25%, var(--ex-line)); background: color-mix(in srgb, var(--ex-green) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-trajectory-status[data-tone="warn"] { color: var(--ex-amber); border-color: color-mix(in srgb, var(--ex-amber) 25%, var(--ex-line)); background: color-mix(in srgb, var(--ex-amber) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-trajectory-status[data-tone="bad"] { color: var(--ex-red); border-color: color-mix(in srgb, var(--ex-red) 25%, var(--ex-line)); background: color-mix(in srgb, var(--ex-red) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-trajectory-status[data-tone="info"] { color: var(--ex-blue); border-color: color-mix(in srgb, var(--ex-blue) 25%, var(--ex-line)); background: color-mix(in srgb, var(--ex-blue) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-trajectory-status[data-tone="muted"] { color: var(--ex-dim); }
.dsh-invest-executor-session-trajectory-row-chevron {
  flex: 0 0 auto;
  color: var(--ex-dim);
  font-size: 12px;
  line-height: 1;
  transition: transform .15s ease;
}
.dsh-invest-executor-session-trajectory-row[data-expanded="true"] .dsh-invest-executor-session-trajectory-row-chevron { transform: rotate(90deg); }
.dsh-invest-executor-session-trajectory-row-body { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.dsh-invest-executor-session-trajectory-detail {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ex-muted);
  font-size: 10px;
}
.dsh-invest-executor-session-trajectory-raw-type {
  flex: 0 0 auto;
  color: var(--ex-dim);
  font-family: var(--ex-mono);
  font-size: 8px;
  opacity: .75;
  white-space: nowrap;
}
.dsh-invest-executor-session-trajectory-detail-panel {
  padding: 0 9px 9px;
  background: color-mix(in srgb, var(--ex-panel) 46%, transparent);
}
.dsh-invest-executor-session-trajectory-facts {
  display: grid;
  grid-template-columns: minmax(64px, max-content) minmax(0, 1fr);
  gap: 3px 10px;
  margin: 0;
  padding: 8px 0 0;
}
.dsh-invest-executor-session-trajectory-facts > div { display: contents; }
.dsh-invest-executor-session-trajectory-facts dt { color: var(--ex-dim); font-size: 9px; }
.dsh-invest-executor-session-trajectory-facts dd {
  margin: 0;
  color: var(--ex-text);
  font-family: var(--ex-mono);
  font-size: 9.5px;
  overflow-wrap: anywhere;
}
.dsh-invest-executor-session-trajectory-body {
  margin: 7px 0 0;
  padding: 6px 8px;
  border-left: 2px solid var(--ex-line-2);
  color: var(--ex-muted);
  font-size: 10px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-invest-executor-session-trajectory-no-facts { margin: 8px 0 0; color: var(--ex-dim); font-size: 9.5px; }
.dsh-invest-executor-session-trajectory-raw { margin-top: 7px; }
.dsh-invest-executor-session-trajectory-raw > summary { color: var(--ex-dim); font-size: 9px; cursor: pointer; }
.dsh-invest-executor-session-trajectory-raw > summary:hover { color: var(--ex-muted); }
.dsh-invest-executor-session-trajectory-raw pre {
  margin: 5px 0 0;
  max-height: 220px;
  overflow: auto;
  padding: 7px 8px;
  border: 1px solid var(--ex-line);
  border-radius: 6px;
  background: var(--ex-panel-2);
  color: var(--ex-muted);
  font-family: var(--ex-mono);
  font-size: 9px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-invest-executor-session-trajectory-empty {
  display: grid;
  gap: 4px;
  justify-items: center;
  padding: 26px 12px;
  border: 1px dashed var(--ex-line-2);
  border-radius: 10px;
  background: var(--ex-panel);
  text-align: center;
}
.dsh-invest-executor-session-trajectory-empty > b { color: var(--ex-muted); font-size: 11px; font-weight: 550; }
.dsh-invest-executor-session-trajectory-empty > span { max-width: 32ch; color: var(--ex-dim); font-size: 9.5px; line-height: 1.6; }
.dsh-invest-executor-session-trajectory-empty-action {
  justify-self: center;
  margin-top: 4px;
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--ex-line);
  border-radius: 7px;
  background: var(--ex-panel);
  color: var(--ex-muted);
  font-size: 10px;
}
.dsh-invest-executor-session-trajectory-empty-action:hover { border-color: var(--ex-line-2); color: var(--ex-text); }
.dsh-invest-executor-session-trajectory mark {
  padding: 0 1px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--ex-amber) 30%, transparent);
  color: var(--ex-text);
}
.dsh-invest-executor-session-trajectory [data-category="session"] { --cat: var(--ex-muted); }
.dsh-invest-executor-session-trajectory [data-category="link"] { --cat: var(--ex-dim); }
.dsh-invest-executor-session-trajectory [data-category="turn"] { --cat: var(--ex-muted); }
.dsh-invest-executor-session-trajectory [data-category="step"] { --cat: var(--ex-muted); }
.dsh-invest-executor-session-trajectory [data-category="clock"] { --cat: var(--ex-blue); }
.dsh-invest-executor-session-trajectory [data-category="market"] { --cat: var(--ex-violet); }
.dsh-invest-executor-session-trajectory [data-category="action"] { --cat: var(--ex-blue); }
.dsh-invest-executor-session-trajectory [data-category="risk"] { --cat: var(--ex-amber); }
.dsh-invest-executor-session-trajectory [data-category="venue"] { --cat: var(--ex-blue); }
.dsh-invest-executor-session-trajectory [data-category="order"] { --cat: var(--ex-amber); }
.dsh-invest-executor-session-trajectory [data-category="fill"] { --cat: var(--ex-green); }
.dsh-invest-executor-session-trajectory [data-category="position"] { --cat: var(--ex-muted); }
.dsh-invest-executor-session-trajectory [data-category="account"] { --cat: var(--ex-muted); }
.dsh-invest-executor-session-trajectory [data-category="reconcile"] { --cat: var(--ex-violet); }
.dsh-invest-executor-session-trajectory [data-category="error"] { --cat: var(--ex-red); }
.dsh-invest-executor-session-trajectory [data-category="title"] { --cat: var(--ex-dim); }
.dsh-invest-executor-session-trajectory [data-category="other"] { --cat: var(--ex-dim); }
@container (max-width: 560px) {
  .dsh-invest-executor-session-trajectory { gap: 8px; }
  .dsh-invest-executor-session-trajectory-head-facts { gap: 3px 8px; }
  .dsh-invest-executor-session-trajectory-head-facts [data-trajectory-span] { display: none; }
  .dsh-invest-executor-session-trajectory-delta { display: none; }
  .dsh-invest-executor-session-trajectory-raw-type { display: none; }
  .dsh-invest-executor-session-trajectory-row-head { gap: 6px; }
  .dsh-invest-executor-session-trajectory-group-meta > span:nth-child(2) { display: none; }
  .dsh-invest-executor-session-trajectory-timeline-head > span:not(:first-child):not(:last-child) { display: none; }
}
@container (max-width: 350px) {
  .dsh-invest-executor-session-trajectory-time { font-size: 8.5px; }
  .dsh-invest-executor-session-trajectory-title { font-size: 10.5px; }
  .dsh-invest-executor-session-trajectory-tag { display: none; }
  .dsh-invest-executor-session-trajectory-head-facts [data-trajectory-warn-count] { display: none; }
}
.dsh-invest-executor-session-stage {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}
/* composer 覆盖在滚动视口底部（而不是作为 flex 兄弟把视口截短），滚动条因此能贯穿到 footer 之前。
   seat 必须靠内容撑高：SessionShell 拿它的 offsetHeight 当 composer 高度；加 top:0 / height:100% 会让底部留白变成整屏。 */
.dsh-invest-executor-session-composer-seat {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  box-sizing: border-box;
  min-height: 0;
  max-height: 100%;
  /* 把 dock 与 footer 之间的 4px 留在 stage 内，避免窄屏 footer 换行时 dock 的
     下边距被 stage 的 overflow 裁掉，看上去像贴住 clock 行。 */
  padding-bottom: 4px;
  pointer-events: none;
}
.dsh-invest-executor-session-composer-seat > * { pointer-events: auto; }
.dsh-invest-executor-session-approval-composer { margin: 8px 12px 0; }
.dsh-invest-executor-session-composer-dock[hidden] { display: none; }
.dsh-invest-executor-session-dock {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
  /*
   * 对齐 DSH 0.2.3-alpha.4 的 InputBar：
   * 状态条上方 4px、页面底部 4px；composer stack 的卡片间距是 6px，clock 行归状态条，按状态条算。
   */
  margin: 8px 12px 0;
  max-height: 100%;
  border: 1px solid var(--ex-line);
  border-radius: var(--ex-radius-panel);
  background: var(--ex-panel-2);
  overflow: hidden;
}
.dsh-invest-executor-session-order-wide {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
}
.dsh-invest-executor-session-order-chart { display: none; min-width: 0; }
.dsh-invest-executor-session-order-main { min-width: 0; }
.dsh-invest-executor-session-order-split { display: none; }
/*
 * 下单页宽屏三栏：图 | 表单 | 盘口（表单和盘口仍在 ticket 自己的两列里）。
 * 图只在会话容器够宽时出现；容器查询跟随右侧栏宽度，不看视口。
 */
@container (min-width: 900px) {
  .dsh-invest-executor-session-order-wide {
    grid-template-columns: var(--ex-order-chart-width, minmax(280px, 0.9fr)) 10px minmax(0, 1.5fr);
    align-items: stretch;
    gap: 0;
  }
  .dsh-invest-executor-session-order-wide[data-resizing='true'] { cursor: col-resize; user-select: none; }
  .dsh-invest-executor-session-order-chart { display: block; min-height: 380px; }
  .dsh-invest-executor-session-order-chart > * { height: 100%; }
  .dsh-invest-executor-session-order-split {
    position: relative;
    display: block;
    width: 10px;
    cursor: col-resize;
    touch-action: none;
  }
  .dsh-invest-executor-session-order-split::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    width: 2px;
    background: var(--ex-line-2);
    transform: translateX(-50%);
  }
  .dsh-invest-executor-session-order-split:hover::before,
  .dsh-invest-executor-session-order-split:focus-visible::before {
    width: 2px;
    background: var(--ex-blue);
  }
  .dsh-invest-executor-session-order-split:focus-visible { outline: none; }
}
.dsh-invest-executor-session-dock-body {
  flex: 1 1 auto;
  min-height: 0;
  max-height: min(58vh, 520px);
  overflow: auto;
  opacity: 1;
  border-bottom: 1px solid var(--ex-line);
  background: var(--ex-panel);
  transition: max-height .24s cubic-bezier(.2,.7,.2,1), opacity .16s ease, border-color .16s ease;
  scrollbar-width: thin;
  scrollbar-color: var(--ex-line-2) transparent;
}
.dsh-invest-executor-session-dock[data-dock-active="order"] .dsh-invest-executor-session-dock-body {
  /* 下单票据比持仓/挂单长：两列的下单页在窄 dock 里需要更多可视高度。 */
  max-height: min(50vh, 460px);
}
.dsh-invest-executor-session-dock-body::-webkit-scrollbar { width: 9px; }
.dsh-invest-executor-session-dock-body::-webkit-scrollbar-thumb { background: var(--ex-line-2); border: 3px solid var(--ex-panel); border-radius: 999px; }
.dsh-invest-executor-session-dock[data-collapsed="true"] .dsh-invest-executor-session-dock-body {
  max-height: 0;
  opacity: 0;
  border-bottom-width: 0;
  border-bottom-color: transparent;
}
.dsh-invest-executor-session-dock-inner {
  padding: 9px 10px 10px;
  opacity: 1;
  transform: translate3d(0, 0, 0);
  transition: transform .3s cubic-bezier(.2,.7,.2,1) .02s, opacity .2s ease;
}
.dsh-invest-executor-session-dock[data-collapsed="true"] .dsh-invest-executor-session-dock-inner {
  opacity: 0;
  transform: translate3d(0, -12px, 0);
}
/* dock 顶部的账户卡片行:下单页单选,持仓/挂单页多选 + 全选。 */
.dsh-invest-executor-session-dock-accounts {
  flex: 0 0 auto;
  display: grid;
  gap: 5px;
  padding: 8px 10px 8px;
  background: var(--ex-panel);
}
.dsh-invest-executor-session-dock[data-collapsed="true"] .dsh-invest-executor-session-dock-accounts { display: none; }
.dsh-invest-executor-session-dock-accounts-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
.dsh-invest-executor-session-dock-accounts-head > span { color: var(--ex-dim); font-size: 9.5px; letter-spacing: .03em; }
.dsh-invest-executor-session-dock-accounts-all {
  height: 20px;
  flex: 0 0 auto;
  padding: 0 7px;
  border: 1px solid var(--ex-line);
  border-radius: 5px;
  background: transparent;
  color: var(--ex-dim);
  font-size: 9.5px;
}
.dsh-invest-executor-session-dock-accounts-all:hover { border-color: var(--ex-line-2); background: var(--ex-panel-2); color: var(--ex-text); }
.dsh-invest-executor-session-dock-accounts-all[aria-pressed="true"] {
  border-color: color-mix(in srgb, var(--ex-green) 32%, var(--ex-line));
  background: color-mix(in srgb, var(--ex-green) 8%, transparent);
  color: var(--ex-green);
}
.dsh-invest-executor-session-dock-account-strip {
  display: flex;
  align-items: stretch;
  gap: 6px;
  min-width: 0;
  padding-bottom: 2px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}
.dsh-invest-executor-session-dock-account-strip::-webkit-scrollbar { display: none; }
.dsh-invest-executor-session-dock-account {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 210px;
  height: 38px;
  padding: 0 8px;
  border: 1px solid var(--ex-line);
  border-radius: 8px;
  background: var(--ex-panel-2);
  color: var(--ex-muted);
  text-align: left;
}
.dsh-invest-executor-session-dock-account:hover { border-color: var(--ex-line-2); color: var(--ex-text); }
.dsh-invest-executor-session-dock-account:focus-visible,
.dsh-invest-executor-session-dock-accounts-all:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--ex-green) 55%, transparent);
  outline-offset: 1px;
}
.dsh-invest-executor-session-dock-account[aria-checked="true"],
.dsh-invest-executor-session-dock-account[aria-pressed="true"] {
  border-color: color-mix(in srgb, var(--ex-green) 42%, var(--ex-line));
  background: color-mix(in srgb, var(--ex-green) 7%, var(--ex-panel-2));
}
.dsh-invest-executor-session-dock-account .dsh-invest-executor-session-venue { width: 20px; height: 20px; }
.dsh-invest-executor-session-dock-account-copy { display: grid; gap: 1px; min-width: 0; }
.dsh-invest-executor-session-dock-account-copy b {
  overflow: hidden;
  color: var(--ex-text);
  font-size: 10.5px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-session-dock-account-copy small { overflow: hidden; color: var(--ex-dim); font-size: 8.5px; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-executor-session-dock-account-check { flex: 0 0 auto; width: 10px; color: var(--ex-green); font-size: 10px; text-align: center; }
.dsh-invest-executor-session-dock-account-empty { color: var(--ex-dim); font-size: 9.5px; }
/* composer 下方的一行统计:轮/步、下次 tick、总盈亏、仓位占比圆环。 */
.dsh-invest-executor-session-foot {
  flex: 0 0 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 3px 14px;
  margin-top: 0;
  padding: 0 12px 4px;
  color: var(--ex-dim);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}
.dsh-invest-executor-session-foot-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding: 1px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  line-height: 1;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}
.dsh-invest-executor-session-foot-item:hover,
.dsh-invest-executor-session-foot-item[aria-expanded="true"] { background: var(--ex-panel-3); color: var(--ex-text); }
.dsh-invest-executor-session-foot-item:focus-visible { outline: 2px solid color-mix(in srgb, var(--ex-blue) 55%, transparent); outline-offset: 1px; }
.dsh-invest-executor-session-foot-item svg { display: block; flex: 0 0 auto; }
.dsh-invest-executor-session-foot-up { color: var(--ex-up); }
.dsh-invest-executor-session-foot-down { color: var(--ex-down); }
.dsh-invest-executor-session-foot-sep { color: var(--ex-line-2); }
.dsh-invest-executor-session-foot-ring { width: 14px; height: 14px; flex: 0 0 auto; }
.dsh-invest-executor-session-foot-ring-track { fill: none; stroke: var(--ex-line-2); stroke-width: 2; }
.dsh-invest-executor-session-foot-ring-fill { fill: none; stroke: var(--ex-blue); stroke-width: 2; stroke-linecap: round; }
.dsh-invest-executor-session-foot-dialog { color: var(--ex-text); font-size: 11px; }
/* 锚点弹层:贴在触发按钮上方,与宿主 StatsPills / ContextMeter 同一种 CSS anchor 定位。 */
.dsh-invest-executor-session-foot-panel {
  position: fixed;
  z-index: 1100;
  box-sizing: border-box;
  width: max-content;
  min-width: min(280px, calc(100vw - 24px));
  max-width: min(360px, calc(100vw - 24px));
  max-height: calc(100dvh - 24px);
  overflow: auto;
  padding: 14px;
  border: 1px solid var(--ex-line);
  border-radius: 12px;
  background: var(--ex-panel);
  box-shadow: var(--ex-shadow-pop);
  color: var(--ex-text);
  font-size: 11px;
  position-area: none;
  top: max(12px, var(--dsh-frame-overlay-top, 12px));
  bottom: max(12px, calc(anchor(top) + 8px));
  left: max(12px, anchor(left));
  right: 12px;
  align-self: end;
  justify-self: start;
  position-try-fallbacks: --dsh-invest-foot-above-end, --dsh-invest-foot-opposite, --dsh-invest-foot-wide, --dsh-invest-foot-tall;
}
.dsh-invest-executor-session-foot-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.dsh-invest-executor-session-foot-panel-head > b { color: var(--ex-text); font-size: 12px; font-weight: 500; }
.dsh-invest-executor-session-foot-panel-close {
  flex: 0 0 auto;
  padding: 1px 5px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--ex-dim);
  font-size: 14px;
  line-height: 1.2;
  cursor: pointer;
}
.dsh-invest-executor-session-foot-panel-close:hover { background: var(--ex-panel-3); color: var(--ex-text); }
/* 右侧的统计位放不下默认的左对齐时,仍然贴在锚点上方,只把面板右缘收进视口。 */
@position-try --dsh-invest-foot-above-end {
  top: auto;
  bottom: max(12px, calc(anchor(top) + 8px));
  left: auto;
  right: 12px;
  align-self: end;
  justify-self: end;
}
@position-try --dsh-invest-foot-opposite {
  top: max(12px, calc(anchor(bottom) + 8px));
  bottom: 12px;
  align-self: start;
  justify-self: start;
}
@position-try --dsh-invest-foot-wide {
  top: max(12px, calc(anchor(bottom) + 8px));
  bottom: 12px;
  left: 12px;
  right: 12px;
  align-self: start;
  justify-self: safe end;
}
@position-try --dsh-invest-foot-tall {
  inset: max(12px, var(--dsh-frame-overlay-top, 12px)) 12px 12px;
  align-self: start;
  justify-self: start;
}
.dsh-invest-executor-session-foot-dialog-body { display: grid; gap: 9px; min-width: 260px; }
.dsh-invest-executor-session-foot-dialog-summary { display: flex; align-items: baseline; gap: 2px; font-size: 15px; font-weight: 500; font-variant-numeric: tabular-nums; }
.dsh-invest-executor-session-foot-dialog-sep { margin: 0 6px; color: var(--ex-line-2); }
.dsh-invest-executor-session-foot-dialog-grid { display: grid; grid-template-columns: auto 1fr; gap: 5px 18px; margin: 0; }
.dsh-invest-executor-session-foot-dialog-grid dt { color: var(--ex-dim); font-size: 10px; }
.dsh-invest-executor-session-foot-dialog-grid dd { margin: 0; color: var(--ex-text); font-variant-numeric: tabular-nums; text-align: right; }
.dsh-invest-executor-session-foot-dialog-grid dd.dsh-invest-executor-session-foot-dialog-long { text-align: left; white-space: pre-wrap; overflow-wrap: anywhere; }
.dsh-invest-executor-session-foot-dialog-list { display: grid; gap: 3px; }
.dsh-invest-executor-session-foot-dialog-turn,
.dsh-invest-executor-session-foot-dialog-account {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 5px 6px;
  border-radius: 6px;
  background: var(--ex-panel-2);
  font-variant-numeric: tabular-nums;
}
.dsh-invest-executor-session-foot-dialog-turn-name,
.dsh-invest-executor-session-foot-dialog-account-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ex-muted); }
.dsh-invest-executor-session-foot-dialog-num { white-space: nowrap; }
.dsh-invest-executor-session-foot-dialog-muted { margin: 0; color: var(--ex-dim); font-size: 10px; }
.dsh-invest-executor-session-foot-dialog-bar { display: flex; gap: 1px; height: 6px; overflow: hidden; border-radius: 999px; background: var(--ex-panel-3); }
.dsh-invest-executor-session-foot-dialog-bar > i { display: block; height: 100%; }
.dsh-invest-executor-session-foot-dialog-bar-exposure { background: var(--ex-blue); }
.dsh-invest-executor-session-foot-dialog-bar-cash { background: var(--ex-line-2); }
.dsh-invest-executor-session-dock-bar {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 42px;
  padding: 4px 7px;
  background: var(--ex-panel-2);
  flex-wrap: nowrap;
}
.dsh-invest-executor-session-dock-fold {
  width: 28px;
  height: 28px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ex-muted);
}
.dsh-invest-executor-session-dock-fold:hover { color: var(--ex-text); }
.dsh-invest-executor-session-dock-fold:focus-visible { outline: 2px solid color-mix(in srgb, var(--ex-blue) 55%, transparent); outline-offset: 1px; }
.dsh-invest-executor-session-dock-chevron { display: grid; place-items: center; width: 14px; height: 14px; transition: transform .2s ease; }
.dsh-invest-executor-session-dock[data-collapsed="true"] .dsh-invest-executor-session-dock-chevron { transform: rotate(90deg); }
.dsh-invest-executor-session-dock-tabs {
  display: flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}
.dsh-invest-executor-session-dock-tabs::-webkit-scrollbar { display: none; }
.dsh-invest-executor-session-dock-tabs button {
  position: relative;
  height: 32px;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 14px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--ex-dim);
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  transition: background .15s ease, color .15s ease;
}
.dsh-invest-executor-session-dock-tabs button:hover { background: color-mix(in srgb, var(--ex-panel-3) 65%, transparent); color: var(--ex-text); }
.dsh-invest-executor-session-dock-tabs button[aria-selected="true"] { background: var(--ex-panel-3); color: var(--ex-text); }
.dsh-invest-executor-session-dock-dot {
  position: absolute;
  top: 3px;
  right: 4px;
  width: 5px;
  height: 5px;
  border-radius: 999px;
  background: var(--ex-amber);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--ex-amber) 16%, transparent);
}
.dsh-invest-executor-session-dock-executor { margin-left: auto; flex: 0 0 auto; min-width: 0; }
.dsh-invest-executor-session-executor-picker { display: inline-flex; min-width: 0; }
.dsh-invest-executor-session-executor-trigger {
  height: 28px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 0 4px 0 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--ex-muted);
  font-size: 13px;
  line-height: 20px;
  font-weight: 400;
}
.dsh-invest-executor-session-executor-trigger:hover { background: var(--ex-panel-3); }
.dsh-invest-executor-session-executor-trigger[aria-expanded="true"] { background: var(--ex-panel-3); }
.dsh-invest-executor-session-executor-name { color: var(--ex-text); font-size: 13px; font-weight: 500; white-space: nowrap; }
.dsh-invest-executor-session-executor-kind { color: var(--ex-dim); font-size: 13px; font-weight: 400; white-space: nowrap; }
.dsh-invest-executor-session-executor-count { color: var(--ex-muted); font-size: 12.5px; white-space: nowrap; }
/* 合并进执行器下拉的账户筛选:触发按钮上的账户数 + 菜单里的账户行。 */
.dsh-invest-executor-session-executor-menu { max-height: min(64vh, 560px); overflow-y: auto; }
.dsh-invest-executor-session-executor-menu .dsh-invest-executor-session-account-empty { display: block; padding: 6px 6px 4px; color: var(--ex-dim); font-size: 10px; }
.dsh-invest-executor-session-executor-chevron { width: 10px; height: 10px; flex: 0 0 auto; color: var(--ex-dim); transition: transform .15s ease; }
.dsh-invest-executor-session-executor-trigger[aria-expanded="true"] .dsh-invest-executor-session-executor-chevron { transform: rotate(180deg); }
.dsh-invest-executor-session-venue {
  width: 20px;
  height: 20px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border-radius: 6px;
  background: color-mix(in srgb, currentColor 12%, var(--ex-panel-3));
  color: var(--ex-amber);
  font-family: var(--ex-mono);
  font-size: 9px;
  font-weight: 750;
}
.dsh-invest-executor-session-account-menu,
.dsh-invest-executor-session-executor-menu,
.dsh-invest-executor-session-mode-menu,
.dsh-invest-executor-session-filter-menu {
  --ex-bg: var(--dsw-alias-bg-base, #0f1319);
  --ex-panel: var(--dsw-alias-bg-layer-1, #141922);
  --ex-panel-2: var(--dsw-alias-bg-layer-2, #191f29);
  --ex-panel-3: var(--dsw-alias-bg-layer-3, #1f2632);
  --ex-line: var(--dsw-alias-border-l2, #242c37);
  --ex-line-2: var(--dsw-alias-border-l3, #303947);
  --ex-text: var(--dsw-alias-label-primary, #e9eef7);
  --ex-muted: var(--dsw-alias-label-secondary, #9aa7b8);
  --ex-dim: var(--dsw-alias-label-tertiary, #687587);
  --ex-green: var(--dsw-alias-state-success-primary, #0ecb81);
  --ex-amber: var(--dsw-alias-state-warn-primary, #f0b90b);
  --ex-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  width: 248px;
  max-width: calc(100vw - 28px);
  padding: 5px;
  border: 1px solid var(--ex-line-2);
  border-radius: 10px;
  background: var(--ex-panel);
  color: var(--ex-text);
  box-shadow: var(--ex-shadow-pop);
  animation: dsh-invest-executor-session-menu-in .14s cubic-bezier(.2,.7,.2,1);
}
.dsh-invest-executor-session-mode-menu { width: 208px; }
.dsh-invest-executor-session-more-menu { width: 288px; max-width: calc(100vw - 24px); }
.dsh-invest-executor-session-filter-menu { width: 168px; }
.dsh-invest-executor-session-menu-body { display: flex; flex-direction: column; gap: 0; min-width: 0; }
.dsh-invest-executor-session-menu-title { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 5px 6px 4px; }
.dsh-invest-executor-session-menu-title span { color: var(--ex-dim); font-size: 9.5px; letter-spacing: .04em; }
.dsh-invest-executor-session-menu-title small { color: var(--ex-dim); font-size: 8.5px; }
.dsh-invest-executor-session-menu-sep { height: 1px; margin: 3px 5px; background: var(--ex-line); }
.dsh-invest-executor-session-account-row,
.dsh-invest-executor-session-executor-row,
.dsh-invest-executor-session-executor-all {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 5px;
  border-radius: 7px;
  color: var(--ex-muted);
  font-size: 11px;
  cursor: pointer;
  min-width: 0;
}
.dsh-invest-executor-session-account-row:hover,
.dsh-invest-executor-session-executor-row:hover,
.dsh-invest-executor-session-executor-all:hover { background: var(--ex-panel-2); color: var(--ex-text); }
.dsh-invest-executor-session-account-row input,
.dsh-invest-executor-session-executor-row input,
.dsh-invest-executor-session-executor-all input { width: 14px; height: 14px; margin: 0; flex: 0 0 auto; accent-color: var(--ex-green); }
.dsh-invest-executor-session-executor-all { background: var(--ex-panel-2); margin-bottom: 2px; }
.dsh-invest-executor-session-account-main,
.dsh-invest-executor-session-executor-main { min-width: 0; flex: 1 1 auto; display: flex; flex-direction: column; gap: 1px; }
.dsh-invest-executor-session-account-name,
.dsh-invest-executor-session-executor-row-name { display: flex; align-items: baseline; gap: 5px; flex-wrap: wrap; color: var(--ex-text); font-size: 11px; font-weight: 550; }
.dsh-invest-executor-session-account-mode,
.dsh-invest-executor-session-executor-row-kind { color: var(--ex-dim); font-size: 9px; font-weight: 400; }
.dsh-invest-executor-session-account-sub,
.dsh-invest-executor-session-executor-sub { color: var(--ex-dim); font-family: var(--ex-mono); font-size: 9px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-executor-session-account-balance { margin-left: auto; color: var(--ex-dim); font-family: var(--ex-mono); font-size: 9px; white-space: nowrap; }
.dsh-invest-executor-session-executor-row-count { margin-left: auto; color: var(--ex-dim); font-family: var(--ex-mono); font-size: 9px; white-space: nowrap; }
.dsh-invest-executor-session-executor-row-balance { margin-left: auto; color: var(--ex-dim); font-family: var(--ex-mono); font-size: 9px; white-space: nowrap; }
.dsh-invest-executor-session-account-all {
  width: 100%;
  margin-top: 4px;
  padding: 6px;
  border: 1px solid var(--ex-line);
  border-radius: 6px;
  background: var(--ex-panel-2);
  color: var(--ex-muted);
  font-size: 10.5px;
}
.dsh-invest-executor-session-account-all:hover { color: var(--ex-text); border-color: var(--ex-line-2); }
.dsh-invest-executor-session-mode-option {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--ex-muted);
  text-align: left;
}
.dsh-invest-executor-session-mode-option:hover { background: var(--ex-panel-2); }
.dsh-invest-executor-session-mode-copy { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.dsh-invest-executor-session-mode-copy b { color: var(--ex-muted); font-size: 11px; font-weight: 600; }
.dsh-invest-executor-session-mode-copy small { color: var(--ex-dim); font-size: 9px; }
.dsh-invest-executor-session-mode-check { margin-left: auto; color: var(--ex-green); font-size: 11px; opacity: 0; }
.dsh-invest-executor-session-mode-option[aria-checked="true"] .dsh-invest-executor-session-mode-check { opacity: 1; }
.dsh-invest-executor-session-mode-option[aria-checked="true"] .dsh-invest-executor-session-mode-copy b { color: var(--ex-text); }
.dsh-invest-executor-session-more-row { display: flex; align-items: center; gap: 8px; width: 100%; }
.dsh-invest-executor-session-more-label { min-width: 0; overflow-wrap: anywhere; white-space: normal; }
.dsh-invest-executor-session-more-check { flex: none; margin-left: auto; color: var(--ex-blue); }
.dsh-invest-executor-session-filter-option {
  width: 100%;
  height: 27px;
  padding: 0 7px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--ex-muted);
  font-size: 10.5px;
  text-align: left;
}
.dsh-invest-executor-session-filter-option:hover { background: var(--ex-panel-2); color: var(--ex-text); }
.dsh-invest-executor-session-filter-option[data-selected="true"] { background: color-mix(in srgb, var(--ex-green) 9%, var(--ex-panel-2)); color: var(--ex-text); }
.dsh-invest-executor-session-dock-order { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.dsh-invest-executor-session-dock-order-head { display: flex; align-items: center; gap: 7px; }
.dsh-invest-executor-session-dock-order-head b { color: var(--ex-text); font-size: 11.5px; font-weight: 600; }
.dsh-invest-executor-session-warning-dot {
  width: 7px;
  height: 7px;
  flex: 0 0 auto;
  border-radius: 999px;
  background: var(--ex-amber);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--ex-amber) 16%, transparent);
}
.dsh-invest-executor-session-pill-warn {
  margin-left: auto;
  padding: 1px 6px;
  border: 1px solid color-mix(in srgb, var(--ex-amber) 28%, var(--ex-line));
  border-radius: 999px;
  background: color-mix(in srgb, var(--ex-amber) 8%, var(--ex-panel));
  color: var(--ex-amber);
  font-size: 9px;
  font-weight: 600;
}
.dsh-invest-executor-session-order-prompt {
  display: grid;
  gap: 3px;
  padding: 22px 16px;
  border: 1px dashed var(--ex-line-2);
  border-radius: 9px;
  text-align: center;
}
.dsh-invest-executor-session-order-prompt b { color: var(--ex-muted); font-size: 11.5px; font-weight: 550; }
.dsh-invest-executor-session-order-prompt span { color: var(--ex-dim); font-size: 10.5px; line-height: 1.6; }
.dsh-invest-executor-session-dock-empty { display: grid; gap: 3px; padding: 18px 12px; text-align: center; }
.dsh-invest-executor-session-dock-empty b { color: var(--ex-muted); font-size: 11px; font-weight: 550; }
.dsh-invest-executor-session-dock-empty span { color: var(--ex-dim); font-size: 10px; }
.dsh-invest-executor-session-pos-ledger { display: flex; flex-direction: column; }
.dsh-invest-executor-session-pos-ledger-head { display: flex; align-items: baseline; gap: 8px; padding-bottom: 8px; border-bottom: 1px solid var(--ex-line); }
.dsh-invest-executor-session-pos-ledger-head b { color: var(--ex-text); font-size: 12px; font-weight: 600; }
.dsh-invest-executor-session-pos-ledger-head span { color: var(--ex-dim); font-size: 9.5px; }
.dsh-invest-executor-session-pos-group { padding: 10px 0 12px; border-bottom: 1px solid var(--ex-line); }
.dsh-invest-executor-session-pos-group:last-of-type { padding-bottom: 0; border-bottom: 0; }
.dsh-invest-executor-session-pos-account { display: flex; align-items: flex-start; gap: 8px; flex-wrap: wrap; }
.dsh-invest-executor-session-pos-account-main { min-width: 0; flex: 1 1 160px; display: flex; flex-direction: column; gap: 2px; }
.dsh-invest-executor-session-pos-account-name { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; min-width: 0; }
.dsh-invest-executor-session-pos-account-name b { color: var(--ex-text); font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-executor-session-pos-account-id {
  flex: 0 1 auto;
  max-width: min(190px, 48%);
  min-width: 0;
  overflow: hidden;
  padding: 0 5px;
  border: 1px solid var(--ex-line);
  border-radius: 4px;
  background: var(--ex-panel);
  color: var(--ex-dim);
  font-family: var(--ex-mono);
  font-size: 8px;
  line-height: 15px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-invest-executor-session-pos-account-sub { color: var(--ex-dim); font-size: 9px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-executor-session-pos-account-balances { margin-left: auto; display: flex; align-items: flex-start; gap: 16px; }
.dsh-invest-executor-session-pos-account-balance { display: grid; gap: 1px; text-align: right; }
.dsh-invest-executor-session-pos-account-balance small { color: var(--ex-dim); font-size: 8.5px; white-space: nowrap; }
.dsh-invest-executor-session-pos-account-balance b { color: var(--ex-muted); font-family: var(--ex-mono); font-size: 11.5px; font-weight: 560; font-variant-numeric: tabular-nums; white-space: nowrap; }
.dsh-invest-executor-session-pos-ribbon { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-top: 9px; }
.dsh-invest-executor-session-pos-metric { min-width: 0; }
.dsh-invest-executor-session-pos-metric > span { display: block; color: var(--ex-dim); font-size: 9px; }
.dsh-invest-executor-session-pos-metric > b { display: block; margin-top: 2px; color: var(--ex-text); font-family: var(--ex-mono); font-size: 14px; font-weight: 500; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsh-invest-executor-session-pos-ratio { height: 3px; margin-top: 5px; border-radius: 999px; background: var(--ex-line); overflow: hidden; }
.dsh-invest-executor-session-pos-ratio i { display: block; height: 100%; border-radius: 999px; background: var(--ex-green); }
.dsh-invest-executor-session-pos-up { color: var(--ex-up) !important; }
.dsh-invest-executor-session-pos-down { color: var(--ex-down) !important; }
.dsh-invest-executor-session-pos-empty { margin: 0; padding: 9px 0 0; color: var(--ex-dim); font-size: 10.5px; }
.dsh-invest-executor-session-pos-empty-block { display: grid; gap: 3px; padding: 22px 12px; text-align: center; }
.dsh-invest-executor-session-pos-empty-block b { color: var(--ex-muted); font-size: 11.5px; font-weight: 550; }
.dsh-invest-executor-session-pos-empty-block span { color: var(--ex-dim); font-size: 10px; line-height: 1.6; }
.dsh-invest-executor-session-order-list { display: flex; flex-direction: column; }
.dsh-invest-executor-session-order-list-head { display: flex; align-items: baseline; gap: 8px; padding-bottom: 7px; border-bottom: 1px solid var(--ex-line); }
.dsh-invest-executor-session-order-list-head b { color: var(--ex-text); font-size: 12px; font-weight: 600; }
.dsh-invest-executor-session-order-list-head span { color: var(--ex-dim); font-size: 9.5px; }
.dsh-invest-executor-session-order-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 2px;
  border-bottom: 1px solid var(--ex-line);
  min-width: 0;
}
.dsh-invest-executor-session-order-main { min-width: 0; flex: 1 1 auto; display: flex; flex-direction: column; gap: 1px; }
.dsh-invest-executor-session-order-main b { color: var(--ex-text); font-size: 11px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-executor-session-order-main span { color: var(--ex-dim); font-family: var(--ex-mono); font-size: 9px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-executor-session-order-status {
  flex: 0 0 auto;
  padding: 1px 6px;
  border: 1px solid var(--ex-line);
  border-radius: 999px;
  background: var(--ex-panel);
  color: var(--ex-muted);
  font-size: 9px;
  font-weight: 600;
}
.dsh-invest-executor-session-order-status[data-order-status="filled"] { color: var(--ex-green); border-color: color-mix(in srgb, var(--ex-green) 25%, var(--ex-line)); }
.dsh-invest-executor-session-order-status[data-order-status="partial"],
.dsh-invest-executor-session-order-status[data-order-status="ack"] { color: var(--ex-amber); border-color: color-mix(in srgb, var(--ex-amber) 25%, var(--ex-line)); }
.dsh-invest-executor-session-order-status[data-order-status="canceled"],
.dsh-invest-executor-session-order-status[data-order-status="cancelled"] { color: var(--ex-dim); }
.dsh-invest-executor-session-order-status[data-order-status="rejected"] { color: var(--ex-red); border-color: color-mix(in srgb, var(--ex-red) 25%, var(--ex-line)); }
.dsh-invest-executor-session-page-error { margin: 0; padding: 8px 12px; border-bottom: 1px solid color-mix(in srgb, var(--ex-red) 30%, var(--ex-line)); background: color-mix(in srgb, var(--ex-red) 8%, var(--ex-bg)); color: var(--ex-red); font-size: 11px; }
.dsh-invest-executor-session-loading { margin: 0; padding: 20px 16px; color: var(--ex-dim); font-size: 11px; }
@container (max-width: 1000px) {
  .dsh-invest-executor-session-chat-avatar { width: 22px; height: 22px; border-radius: 7px; }
  .dsh-invest-executor-session-chat-avatar svg { width: 12px; height: 12px; }
  .dsh-invest-executor-session-chat-bubble { max-width: 76%; }
}
@container (max-width: 350px) {
  .dsh-invest-executor-session-tabs { gap: 14px; }
  .dsh-invest-executor-session-tabs-scroll { gap: 12px; }
  /* 窄栏里 tab 间距收到 8–16px:命中区跟着收,别把「轨迹」的左半边抢走。 */
  .dsh-invest-executor-session-tab-chevron-btn::before { inset: -2px -2px -2px 0; }
}
@container (max-width: 300px) {
  .dsh-invest-executor-session-tabs { gap: 10px; }
  .dsh-invest-executor-session-tabs-scroll { gap: 8px; }
}
@container (max-width: 560px) {
  .dsh-invest-executor-session-header { padding: 10px 12px 0; }
  .dsh-invest-executor-session-title-line { flex-wrap: wrap; }
  .dsh-invest-executor-session-title-main { flex: 1 1 100%; }
  .dsh-invest-executor-session-title-copy { flex: 1 1 auto; }
  .dsh-invest-executor-session-title-line h1 { max-width: 100%; font-size: 14.5px; }
  .dsh-invest-executor-session-tabs-row { gap: 8px 12px; margin-top: 10px; }
  .dsh-invest-executor-session-action-button { padding: 0 6px; }
  .dsh-invest-executor-session-body .dsh-invest-executor-session-pane { padding: 12px 12px calc(var(--ex-composer-height, 0px) + var(--ex-pane-bottom-gap, 12px)); }
  .dsh-invest-executor-session-chat-bubble { max-width: 80%; }
  .dsh-invest-executor-session-chat-row[data-align="end"] .dsh-invest-executor-session-chat-bubble { max-width: 74%; }
  .dsh-invest-executor-session-chat-aside { flex-basis: 24%; max-width: 30%; }
  .dsh-invest-executor-session-dock { margin: 8px 8px 0; border-radius: var(--ex-radius-panel); }
  .dsh-invest-executor-session-dock-body { max-height: min(62vh, 520px); }
  .dsh-invest-executor-session-dock-bar { min-height: 40px; padding: 3px 6px; gap: 5px; }
  .dsh-invest-executor-session-dock-tabs { gap: 10px; }
  .dsh-invest-executor-session-dock-tabs button { font-size: 13px; }
  .dsh-invest-executor-session-executor-trigger { padding-left: 4px; font-size: 12px; }
  .dsh-invest-executor-session-executor-name,
  .dsh-invest-executor-session-executor-kind { font-size: 12px; }
  .dsh-invest-executor-session-executor-menu { width: min(230px, calc(100vw - 36px)); }
  .dsh-invest-executor-session-trade-kpis { grid-template-columns: 1fr 1fr; }
  .dsh-invest-executor-session-trade-kpi { padding: 8px 9px; }
  .dsh-invest-executor-session-trade-kpi-value { font-size: 16px; }
  /* 窄栏里账户名独占一行，四个事实并排等宽；不然 4×62px 会被挤到第二行。 */
  .dsh-invest-executor-session-account-slice-main { flex: 1 1 100%; }
  .dsh-invest-executor-session-account-slice-cell { flex: 1 1 0; min-width: 0; text-align: left; }
  .dsh-invest-executor-session-pos-ribbon { grid-template-columns: 1fr 1fr; }
  .dsh-invest-executor-session-pos-account-balances { width: 100%; margin-left: 0; padding-left: 27px; gap: 14px; }
  .dsh-invest-executor-session-pos-account-balance { text-align: left; }
  .dsh-invest-executor-session-record-head { margin: -12px -12px 0; padding: 12px 12px 8px; }
  .dsh-invest-executor-session-record-head::before { height: 12px; }
  .dsh-invest-executor-session-record-head-main { align-items: center; row-gap: 8px; }
  .dsh-invest-executor-session-record-search {
    flex: 1 1 100%;
    max-width: none;
    height: 32px;
    margin-left: 0;
    padding: 0 10px;
    border-radius: 9px;
    order: 10;
  }
  .dsh-invest-executor-session-record-search svg { width: 13px; height: 13px; }
  .dsh-invest-executor-session-record-search input { font-size: 11.5px; }
  .dsh-invest-executor-session-filters { width: 100%; margin-left: 0; gap: 6px; }
  .dsh-invest-executor-session-filter {
    flex: 1 1 auto;
    height: 32px;
    justify-content: center;
    padding: 0 8px;
    border-radius: 9px;
    font-size: 11px;
  }
  .dsh-invest-executor-session-filter svg { width: 11px; height: 11px; }
  .dsh-invest-executor-session-filter-clear { height: 32px; padding: 0 10px; font-size: 11px; }
  .dsh-invest-executor-session-record-status { margin-left: auto; }
  .dsh-invest-executor-session-record-facts { grid-template-columns: 1fr; }
  .dsh-invest-executor-session-account-slice-cell { min-width: 70px; }
  .dsh-invest-executor-session-dock-order-head { flex-wrap: wrap; }
}
/*
 * 触屏的输入下限：iOS Safari 聚焦小于 16px 的输入框会放大整页，且没有 JS 能还原；
 * 筛选与菜单项按 40px 命中区。这里问的是输入能力，不是宽度 —— 手机横屏时容器
 * 仍可能很宽，容器查询覆盖不到。
 */
@media (pointer: coarse) {
  .dsh-invest-executor-session-record-search { height: 40px; padding: 0 12px; gap: 7px; border-radius: 10px; }
  .dsh-invest-executor-session-record-search svg { width: 15px; height: 15px; }
  .dsh-invest-executor-session-record-search input { font-size: 16px; }
  .dsh-invest-executor-session-filter { height: 40px; padding: 0 10px; border-radius: 10px; gap: 6px; font-size: 13px; }
  .dsh-invest-executor-session-filter b { max-width: 140px; }
  .dsh-invest-executor-session-filter svg { width: 13px; height: 13px; }
  .dsh-invest-executor-session-filter-clear { height: 40px; padding: 0 12px; font-size: 13px; }
  .dsh-invest-executor-session-filter-menu { width: min(220px, calc(100vw - 32px)); padding: 6px; }
  .dsh-invest-executor-session-menu-title { padding: 8px 8px 6px; }
  .dsh-invest-executor-session-menu-title span { font-size: 11px; }
  .dsh-invest-executor-session-menu-title small { font-size: 9.5px; }
  .dsh-invest-executor-session-filter-option {
    min-height: 44px;
    height: auto;
    padding: 8px 10px;
    font-size: 13px;
    line-height: 1.35;
    white-space: normal;
    overflow-wrap: anywhere;
  }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-invest-executor-session-dock-body,
  .dsh-invest-executor-session-dock-inner,
  .dsh-invest-executor-session-dock-chevron,
  .dsh-invest-executor-session-dock-tabs button,
  .dsh-invest-executor-session-dock-tabs button::after,
  .dsh-invest-executor-session-tab-button,
  .dsh-invest-executor-session-tab-chevron,
  .dsh-invest-executor-session-executor-chevron,
  .dsh-invest-executor-session-account-menu,
  .dsh-invest-executor-session-executor-menu,
  .dsh-invest-executor-session-mode-menu,
  .dsh-invest-executor-session-filter-menu,
  .dsh-invest-executor-session-record-chevron svg,
  .dsh-invest-executor-session-load-dot {
    transition: none !important;
    animation: none !important;
  }
}
/* run-log alignment: 26px avatar + 10px gap + full-width cards; turn heads and system folds sit on the content edge. */
.dsh-invest-executor-session-chat-agent-handoff { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; padding: 6px 8px; border: 1px solid var(--ex-line); border-left: 2px solid var(--ex-violet); border-radius: 6px; background: var(--ex-panel-2); color: var(--ex-muted); font-size: 10px; }
.dsh-invest-executor-session-chat-agent-handoff[data-tone="bad"] { border-left-color: var(--ex-red); }
.dsh-invest-executor-session-chat-agent-status { color: var(--ex-violet); font-weight: 600; }
.dsh-invest-executor-session-chat-agent-handoff[data-tone="bad"] .dsh-invest-executor-session-chat-agent-status { color: var(--ex-red); }
.dsh-invest-executor-session-chat-agent-open { margin-left: auto; height: 22px; padding: 0 7px; border: 1px solid var(--ex-line); border-radius: 5px; background: var(--ex-panel); color: var(--ex-blue); font: inherit; font-size: 9.5px; cursor: pointer; }

.dsh-invest-executor-session-chat [data-density="detailed"] .dsh-invest-executor-session-chat-bubble { margin-top: 0; }
.dsh-invest-executor-session-chat .dsh-invest-executor-session-chat-bubble { font-size: 14px; }
.dsh-invest-executor-session-chat .dsh-invest-executor-session-chat-fold-header { min-height: 28px; font-size: 11px; line-height: 1.4; }

.dsh-invest-executor-session-chat-who { font-size: 10px; line-height: 1.2; }
.dsh-invest-executor-session-chat-row .dsh-invest-executor-session-chat-bubble { margin-top: 0; }
.dsh-invest-executor-session-chat-turn-meta { margin-top: 5px; }
.dsh-invest-executor-session-chat-fold-header { min-height: 28px; font-size: 11px; line-height: 1.4; }

.dsh-invest-executor-session-chat-card-time { margin-left: auto; color: var(--ex-dim); font-family: var(--ex-mono); font-size: 9.5px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.dsh-invest-executor-session-chat-bubble > .dsh-invest-executor-session-chat-card-time { float: right; margin-left: 8px; padding-top: 1px; }
.dsh-invest-executor-session-chat-debug { display: flex; gap: 8px; margin-top: 2px; color: var(--ex-dim); font-family: var(--ex-mono); font-size: 8.5px; overflow-wrap: anywhere; }
.dsh-invest-executor-session-chat-debug span + span::before { content: "·"; margin-right: 8px; color: var(--ex-line-2); }

/* dock follows the same 760px run-log seat: 10px page inset, 16px shell, 42px head. */
.dsh-invest-executor-session-composer-seat { padding-bottom: 6px; }
.dsh-invest-executor-session-dock,
.dsh-invest-executor-session-approval-composer { width: calc(100% - 8px); max-width: 760px; margin: 8px auto 0; border-radius: 16px; }
.dsh-invest-executor-session-dock-bar { min-height: 42px; padding: 0 6px; gap: 8px; }
.dsh-invest-executor-session-dock-fold { width: 26px; height: 26px; border-radius: 8px; background: var(--ex-panel-3); }
.dsh-invest-executor-session-dock-tabs { gap: 12px; }
.dsh-invest-executor-session-dock-tabs button { height: 42px; padding: 0; border-radius: 0; font-size: 12px; background: transparent; }
.dsh-invest-executor-session-dock-tabs button:hover { background: transparent; color: var(--ex-text); }
.dsh-invest-executor-session-dock-tabs button[aria-selected="true"] { background: transparent; color: var(--ex-text); font-weight: 600; }
.dsh-invest-executor-session-dock-tabs button[aria-selected="true"]::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 2px; border-radius: 2px; background: var(--ex-blue); }

.dsh-invest-executor-session-chat-day { margin: 4px 0 4px 36px; color: var(--ex-dim); font-size: 10px; }
.dsh-invest-executor-session-chat-turn-trigger { gap: 6px; }
.dsh-invest-executor-session-chat-aside { padding: 0 0 4px; }
.dsh-invest-executor-session-chat-bubble { margin-top: 0; }
.dsh-invest-executor-session-chat-fold-inner .dsh-invest-executor-session-chat-notice {
  display: grid;
  grid-template-columns: 56px 10px minmax(0, 1fr);
  align-items: baseline;
  gap: 6px;
  width: 100%;
  max-width: none;
  margin: 0;
  padding: 3px 0 3px 36px;
  text-align: left;
}
.dsh-invest-executor-session-chat-fold-inner .dsh-invest-executor-session-chat-notice-dot { grid-column: 2; grid-row: 1; }
.dsh-invest-executor-session-chat-fold-inner .dsh-invest-executor-session-chat-notice-time { grid-column: 1; grid-row: 1; text-align: right; }
.dsh-invest-executor-session-chat-fold-inner .dsh-invest-executor-session-chat-notice-text { grid-column: 3; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-invest-executor-session-chat-fold-inner .dsh-invest-executor-session-chat-notice-detail { grid-column: 3; }
.dsh-invest-executor-session-chat-fold-inner .dsh-invest-executor-session-chat-row-action { display: none; }

.dsh-invest-executor-session-chat, .dsh-invest-executor-session-chat * { box-sizing: border-box; }

/* 底部留白必须跟着 composer 高度走：审批 composer 是覆盖层，写死 14px 会把 chat 最后一行压在它下面。 */
.dsh-invest-executor-session-chat { padding: 14px 14px calc(var(--ex-composer-height, 0px) + var(--ex-pane-bottom-gap, 12px)); }
.dsh-invest-executor-session-chat-rows { gap: 0; }
.dsh-invest-executor-session-chat-intro-row { display: flex; align-items: flex-start; gap: 10px; margin: 14px 0; min-width: 0; }
.dsh-invest-executor-session-chat-intro-row > .dsh-invest-executor-session-chat-avatar { margin-top: 0; }
.dsh-invest-executor-session-chat-intro { flex: 1 1 auto; min-width: 0; display: block; margin: 0; padding: 10px 12px; border: 1px solid var(--ex-line); border-radius: 11px; background: var(--ex-panel); }
.dsh-invest-executor-session-chat-row { display: grid; grid-template-columns: 26px minmax(0, 1fr); gap: 10px; margin: 14px 0; align-items: start; }
.dsh-invest-executor-session-chat-row[data-kind="turn"] { display: block; margin: 24px 0 8px; }
.dsh-invest-executor-session-chat-row[data-kind="system"] { display: block; margin: 2px 0; }
.dsh-invest-executor-session-chat-row[data-kind="system"] .dsh-invest-executor-session-chat-notice { width: 100%; }
.dsh-invest-executor-session-chat-fold-inner .dsh-invest-executor-session-chat-notice { justify-content: flex-start; max-width: none; margin: 0; padding: 0 2px; text-align: left; }
.dsh-invest-executor-session-chat-row[data-align="end"] { justify-content: initial; }
.dsh-invest-executor-session-chat-row[data-align="end"] .dsh-invest-executor-session-chat-avatar { order: 0; }
.dsh-invest-executor-session-chat-row[data-align="end"] .dsh-invest-executor-session-chat-aside { order: 0; text-align: left; }
.dsh-invest-executor-session-chat-avatar { width: 26px; height: 26px; margin-top: 0; border-radius: 8px; }
.dsh-invest-executor-session-chat-avatar svg { width: 14px; height: 14px; }
.dsh-invest-executor-session-chat-stack { grid-column: 2; width: 100%; }
.dsh-invest-executor-session-chat-bubble,
.dsh-invest-executor-session-chat-row[data-align="end"] .dsh-invest-executor-session-chat-bubble,
.dsh-invest-executor-session-chat-row[data-kind="session"] .dsh-invest-executor-session-chat-bubble,
.dsh-invest-executor-session-chat [data-density="detailed"] .dsh-invest-executor-session-chat-bubble {
  width: 100%;
  max-width: none;
  margin-top: 2px;
  padding: 10px 12px;
  border-radius: 10px;
}
.dsh-invest-executor-session-chat-turn-head { padding: 12px 0 0; gap: 5px; }
.dsh-invest-executor-session-chat-fold { width: 100%; max-width: none; margin: 10px 0 0; }
.dsh-invest-executor-session-chat-fold > summary,
.dsh-invest-executor-session-chat-fold-header { justify-content: flex-start; text-align: left; }
.dsh-invest-executor-session-chat-fold-header { padding: 5px 8px; border: 1px solid var(--ex-line); border-radius: 6px; background: var(--ex-panel-2); }

.dsh-invest-executor-session-chat [data-density="detailed"] .dsh-invest-executor-session-chat-bubble { margin-top: 0; }
/* ── compact run-log blocks (ui-next.html, after line 945) ─────────────── */
.dsh-invest-executor-session-chat-operator {
  min-width: 0;
  padding: 7px 10px;
  border: 1px solid color-mix(in srgb, var(--ex-blue) 22%, var(--ex-line));
  border-left: 2px solid var(--ex-blue);
  border-radius: 8px;
  background: color-mix(in srgb, var(--ex-blue) 7%, var(--ex-panel));
}
.dsh-invest-executor-session-chat-operator[data-tone="warn"] { border-color: color-mix(in srgb, var(--ex-amber) 26%, var(--ex-line)); border-left-color: var(--ex-amber); background: color-mix(in srgb, var(--ex-amber) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-chat-operator[data-tone="bad"] { border-color: color-mix(in srgb, var(--ex-red) 26%, var(--ex-line)); border-left-color: var(--ex-red); background: color-mix(in srgb, var(--ex-red) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-chat-operator[data-tone="ok"] { border-left-color: var(--ex-green); border-color: color-mix(in srgb, var(--ex-green) 24%, var(--ex-line)); background: color-mix(in srgb, var(--ex-green) 7%, var(--ex-panel)); }
.dsh-invest-executor-session-chat-operator-head { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.dsh-invest-executor-session-chat-operator-verb { display: inline-flex; align-items: center; gap: 4px; color: var(--ex-blue); font-size: 10.5px; font-weight: 600; }
.dsh-invest-executor-session-chat-operator[data-tone="warn"] .dsh-invest-executor-session-chat-operator-verb { color: var(--ex-amber); }
.dsh-invest-executor-session-chat-operator[data-tone="bad"] .dsh-invest-executor-session-chat-operator-verb { color: var(--ex-red); }
.dsh-invest-executor-session-chat-operator[data-tone="ok"] .dsh-invest-executor-session-chat-operator-verb { color: var(--ex-green); }
.dsh-invest-executor-session-chat-operator-verb svg { width: 11px; height: 11px; }
.dsh-invest-executor-session-chat-operator-target { color: var(--ex-text); font-size: 11.5px; font-weight: 600; }
.dsh-invest-executor-session-chat-operator-head time { margin-left: auto; color: var(--ex-dim); font-family: var(--ex-mono); font-size: 9.5px; font-variant-numeric: tabular-nums; }
.dsh-invest-executor-session-chat-operator-fields { display: flex; flex-wrap: wrap; gap: 2px 12px; margin-top: 4px; color: var(--ex-muted); font-size: 10px; }
.dsh-invest-executor-session-chat-operator-fields b { margin-right: 3px; color: var(--ex-dim); font-weight: 500; }

.dsh-invest-executor-session-chat-service {
  display: grid;
  grid-template-columns: 56px 10px minmax(0, 1fr);
  gap: 6px;
  align-items: baseline;
  margin: 2px 0;
  padding: 3px 0 3px 36px;
  color: var(--ex-muted);
  font-size: 10.5px;
  line-height: 1.5;
}
.dsh-invest-executor-session-chat-service time { color: var(--ex-dim); font: 9px/1.5 var(--ex-mono); font-variant-numeric: tabular-nums; text-align: right; }
.dsh-invest-executor-session-chat-service-dot { width: 5px; height: 5px; border-radius: 999px; background: var(--ex-green); align-self: center; }
.dsh-invest-executor-session-chat-service[data-tone="warn"] .dsh-invest-executor-session-chat-service-dot { background: var(--ex-amber); }
.dsh-invest-executor-session-chat-service[data-tone="bad"] .dsh-invest-executor-session-chat-service-dot { background: var(--ex-red); }
.dsh-invest-executor-session-chat-service[data-tone="muted"] .dsh-invest-executor-session-chat-service-dot { background: var(--ex-dim); }

.dsh-invest-executor-session-chat-exception-label { margin-bottom: 3px; color: var(--ex-amber); font-size: 9px; font-weight: 600; letter-spacing: .06em; }
.dsh-invest-executor-session-chat-diff { display: grid; grid-template-columns: 1fr 1fr; gap: 1px; margin-top: 8px; border: 1px solid var(--ex-line); border-radius: 7px; overflow: hidden; background: var(--ex-line); }
.dsh-invest-executor-session-chat-diff-item { display: grid; grid-template-columns: auto 1fr; gap: 1px 6px; align-items: baseline; padding: 6px 8px; background: var(--ex-panel-2); }
.dsh-invest-executor-session-chat-diff-item b { grid-column: 1 / -1; color: var(--ex-dim); font-size: 9px; font-weight: 500; }
.dsh-invest-executor-session-chat-diff-item span { color: var(--ex-text); font-family: var(--ex-mono); font-size: 10.5px; }
.dsh-invest-executor-session-chat-diff-arrow { color: var(--ex-dim); }

.dsh-invest-executor-session-chat-followup { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.dsh-invest-executor-session-chat-followup button { display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 9px; border: 1px solid color-mix(in srgb, var(--ex-blue) 26%, var(--ex-line)); border-radius: 6px; background: var(--ex-panel); color: var(--ex-blue); font: inherit; font-size: 10px; cursor: pointer; }
.dsh-invest-executor-session-chat-followup button[data-tone="bad"] { border-color: color-mix(in srgb, var(--ex-red) 30%, var(--ex-line)); color: var(--ex-red); }
.dsh-invest-executor-session-chat-followup button svg { width: 12px; height: 12px; }
.dsh-invest-executor-session-chat-followup[data-chat-followup] { margin-top: 6px; }

.dsh-invest-executor-session-chat-agent-handoff { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; padding: 6px 8px; border: 1px solid var(--ex-line); border-left: 2px solid var(--ex-violet); border-radius: 6px; background: var(--ex-panel-2); color: var(--ex-muted); font-size: 10px; }
.dsh-invest-executor-session-chat-agent-status { display: inline-flex; align-items: center; gap: 4px; color: var(--ex-violet); font-weight: 600; }
.dsh-invest-executor-session-chat-agent-status svg { width: 12px; height: 12px; }
.dsh-invest-executor-session-chat-agent-elapsed { color: var(--ex-amber); font-variant-numeric: tabular-nums; }

.dsh-invest-executor-session-chat-pending { display: grid; gap: 2px; margin-top: 8px; padding: 7px 9px; border-left: 2px solid var(--ex-amber); border-radius: 6px; background: color-mix(in srgb, var(--ex-amber) 9%, var(--ex-panel)); }
.dsh-invest-executor-session-chat-pending b { color: var(--ex-amber); font-size: 10.5px; font-weight: 600; }
.dsh-invest-executor-session-chat-pending span { color: var(--ex-muted); font-size: 10px; line-height: 1.5; }
.dsh-invest-executor-session-chat-risk { display: grid; gap: 2px; margin-top: 8px; padding: 7px 9px; border-left: 2px solid var(--ex-red); border-radius: 6px; background: color-mix(in srgb, var(--ex-red) 8%, var(--ex-panel)); }
.dsh-invest-executor-session-chat-risk b { color: var(--ex-red); font-size: 10.5px; font-weight: 600; }
.dsh-invest-executor-session-chat-risk span { color: var(--ex-muted); font-size: 10px; line-height: 1.5; }

.dsh-invest-executor-session-chat-policy-wrap { display: flex; flex-direction: column; align-items: flex-start; margin: 10px 0; }
.dsh-invest-executor-session-chat-policy-wrap > .dsh-invest-executor-session-chat-policy { margin: 0; }
.dsh-invest-executor-session-chat-policy-wrap > .dsh-invest-executor-session-chat-dock-link { margin-top: 6px; }
.dsh-invest-executor-session-chat-policy { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto; gap: 8px; align-items: start; margin: 10px 0; padding: 8px 10px; border: 1px solid var(--ex-line); border-left: 2px solid var(--ex-amber); border-radius: 8px; background: var(--ex-panel-2); }
.dsh-invest-executor-session-chat-policy[data-tone="bad"] { border-left-color: var(--ex-red); }
.dsh-invest-executor-session-chat-policy-icon { display: grid; place-items: center; width: 22px; height: 22px; border-radius: 6px; background: color-mix(in srgb, var(--ex-amber) 14%, transparent); color: var(--ex-amber); font-size: 10px; font-weight: 600; }
.dsh-invest-executor-session-chat-policy-copy { min-width: 0; display: grid; gap: 2px; }
.dsh-invest-executor-session-chat-policy-copy b { color: var(--ex-text); font-size: 10.5px; font-weight: 600; }
.dsh-invest-executor-session-chat-policy-copy span { color: var(--ex-muted); font-size: 10px; line-height: 1.5; }
.dsh-invest-executor-session-chat-policy time { color: var(--ex-dim); font-family: var(--ex-mono); font-size: 9.5px; }

.dsh-invest-executor-session-chat-bubble > .dsh-invest-executor-session-chat-dock-link { display: inline-flex; align-items: center; height: 24px; margin-top: 8px; padding: 0 8px; border: 1px solid color-mix(in srgb, var(--ex-blue) 26%, var(--ex-line)); border-radius: 5px; background: var(--ex-panel); color: var(--ex-blue); font: inherit; font-size: 10px; cursor: pointer; }
.dsh-invest-executor-session-chat-fold-label { color: var(--ex-text); font-size: 11px; font-weight: 500; }
.dsh-invest-executor-session-chat-fold-categories { color: var(--ex-muted); font-size: 10.5px; }
.dsh-invest-executor-session-chat-notice-raw { margin-left: 4px; padding: 0 3px; border-radius: 3px; background: var(--ex-panel-3); color: var(--ex-dim); font-family: var(--ex-mono); font-size: 8.5px; }
.dsh-invest-executor-session-chat-notice-status { color: var(--ex-dim); font-size: 9px; }
.dsh-invest-executor-session-chat-overdue { color: var(--ex-red); font-size: 9.5px; }

.dsh-invest-executor-session-chat-body { font-size: 12px; line-height: 1.55; }
.dsh-invest-executor-session-chat-title { font-size: 13px; }
.dsh-invest-executor-session-chat-intro-title { font-size: 13px; }
.dsh-invest-executor-session-chat-intro-meta { font-size: 10.5px; }

@container (max-width: 640px) {
  .dsh-invest-executor-session-chat-operator-head time { flex-basis: 100%; margin-left: 0; }
  .dsh-invest-executor-session-chat-service { grid-template-columns: 48px 8px minmax(0, 1fr); padding-left: 30px; }
  .dsh-invest-executor-session-chat-diff { grid-template-columns: 1fr; }
}

`;

const SESSION_MOTION_CSS = `
@keyframes dsh-invest-executor-session-menu-in {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: translateY(0); }
}
@keyframes dsh-invest-executor-session-spin {
  to { transform: rotate(360deg); }
}

`;

const injected = new WeakSet<Document>();

export function ensureSessionUiStyles(doc: Document = document): () => void {
  if (injected.has(doc)) return () => undefined;
  injected.add(doc);
  const style = doc.createElement('style');
  style.setAttribute('data-dsh-invest-executor', 'session-ui');
  style.textContent = SESSION_UI_CSS;
  doc.head.appendChild(style);
  const motion = doc.createElement('style');
  motion.setAttribute('data-dsh-invest-executor', 'session-ui-motion');
  motion.textContent = SESSION_MOTION_CSS;
  doc.head.appendChild(motion);
  return () => {
    style.remove();
    motion.remove();
    injected.delete(doc);
  };
}
