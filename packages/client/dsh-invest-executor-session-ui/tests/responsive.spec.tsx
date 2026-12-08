// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { SESSION_UI_CSS, SessionShell, ensureSessionUiStyles } from '../src/index.ts';
import { createSessionUiState } from '../src/state.ts';
import { mount, sessionView, withPendingApproval } from './helpers.ts';

it('renders the four-part skeleton and five tabs with no counts', () => {
  const view = sessionView();
  const ui = createSessionUiState({ executorIds: view.executors.map((e) => e.executorId), accountIds: view.accounts.map((a) => a.accountId) });
  const html = renderToStaticMarkup(<SessionShell view={view} ui={ui} onUi={() => {}} />);
  for (const marker of ['data-session-header', 'role="tablist"', 'data-session-body', 'data-dock']) expect(html).toContain(marker);
  expect(html).not.toMatch(/对话\s*(·\s*)?\d/);
});

it('keeps the title row and tablist inside one header, above the body', () => {
  /*
   * agent session 的骨架是「一条 header 规则收住 title + tablist」。
   * tablist 若落到 header 外面，左内边距与底边线都会和标题行错开。
   */
  const view = sessionView();
  const ui = createSessionUiState({ executorIds: view.executors.map((e) => e.executorId), accountIds: view.accounts.map((a) => a.accountId) });
  const html = renderToStaticMarkup(<SessionShell view={view} ui={ui} onUi={() => {}} />);
  const header = html.indexOf('data-session-header');
  const title = html.indexOf('data-session-title');
  const tablist = html.indexOf('role="tablist"');
  const body = html.indexOf('data-session-body');
  expect(header).toBeGreaterThan(-1);
  expect(title).toBeGreaterThan(header);
  expect(tablist).toBeGreaterThan(header);
  expect(body).toBeGreaterThan(tablist);
});

it('sends the approval decision without optimistically hiding the card', () => {
  const view = withPendingApproval(sessionView());
  const ui = createSessionUiState({ executorIds: view.executors.map((entry) => entry.executorId) });
  const onUi = vi.fn();
  const onDecideApproval = vi.fn();
  const shell = mount(<SessionShell view={view} ui={ui} onUi={onUi} onDecideApproval={onDecideApproval} />);
  (shell.query('[data-approval-action="allow"]') as HTMLButtonElement).click();
  expect(onDecideApproval).toHaveBeenCalledWith('act-2', 'approved');
  expect(onUi).not.toHaveBeenCalledWith({ type: 'approval-decided', actionId: 'act-2' });
  shell.unmount();
});

it('mounts the composer over the scroll stage and keeps the footer after it', () => {
  const view = sessionView();
  const ui = createSessionUiState({ executorIds: view.executors.map((entry) => entry.executorId), accountIds: view.accounts.map((entry) => entry.accountId) });
  const shell = mount(<SessionShell view={view} ui={ui} onUi={() => {}} />);
  const stage = shell.query('[data-session-stage]');
  expect(stage).not.toBeNull();
  expect(stage!.contains(shell.query('[data-session-body]'))).toBe(true);
  expect(stage!.contains(shell.query('[data-composer-seat]'))).toBe(true);
  expect(stage!.nextElementSibling?.hasAttribute('data-session-foot')).toBe(true);
  shell.unmount();
});

it('gives the records search and filters a touchable narrow layout', () => {
  const coarseStart = SESSION_UI_CSS.indexOf('@media (pointer: coarse)');
  const coarseEnd = SESSION_UI_CSS.indexOf('@media (prefers-reduced-motion', coarseStart);
  expect(coarseStart).toBeGreaterThan(-1);
  const coarse = SESSION_UI_CSS.slice(coarseStart, coarseEnd === -1 ? undefined : coarseEnd);
  expect(coarse).toContain('.dsh-invest-executor-session-record-search { height: 40px;');
  expect(coarse).toContain('.dsh-invest-executor-session-record-search input { font-size: 16px; }');
  expect(coarse).toContain('.dsh-invest-executor-session-filter { height: 40px;');
  expect(coarse).toContain('.dsh-invest-executor-session-filter-option {');
  expect(coarse).toContain('min-height: 44px;');
  // 窄栏（非触屏侧栏）也不该再回到 26px 的桌面尺寸。
  const narrowStart = SESSION_UI_CSS.indexOf('.dsh-invest-executor-session-record-search {\n    flex: 1 1 100%;');
  expect(narrowStart).toBeGreaterThan(-1);
  const narrow = SESSION_UI_CSS.slice(narrowStart, SESSION_UI_CSS.indexOf('.dsh-invest-executor-session-record-status', narrowStart));
  expect(narrow).toContain('height: 32px;');
  expect(narrow).toContain('.dsh-invest-executor-session-filter {');
});

it('scopes every selector, uses container queries, and injects once', () => {
  const scoped = SESSION_UI_CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const selector of scoped.matchAll(/(^|\})\s*([^@{}][^{}]*)\{/g)) {
    for (const part of (selector[2] ?? '').split(',')) {
      const trimmed = part.trim();
      if (trimmed === '' || trimmed.startsWith('@')) continue;
      // @keyframes 里的 from/to/百分比是动画步骤,不是需要命名空间的选择器。
      if (trimmed === 'from' || trimmed === 'to' || /^\d+(\.\d+)?%$/.test(trimmed)) continue;
      expect(trimmed.startsWith('.dsh-invest-executor-session')).toBe(true);
    }
  }
  expect(SESSION_UI_CSS).toContain('@container (max-width: 1000px)');
  expect(SESSION_UI_CSS).toContain('@container (max-width: 560px)');
  expect(SESSION_UI_CSS).toContain('max-height: 0');
  expect(SESSION_UI_CSS).not.toContain('@media (max-width');
  // 底部 composer 不画外阴影（用户明确要求）；只保留 1px 边框与圆角。
  const dockRule = /\.dsh-invest-executor-session-dock \{[^}]*\}/.exec(SESSION_UI_CSS)?.[0] ?? '';
  expect(dockRule).not.toBe('');
  expect(dockRule).not.toContain('box-shadow');
  // 对齐 DSH chat InputBar 的 radius-panel（28px），并且不再用 body 底部的渐变压暗。
  expect(dockRule).toContain('border-radius: var(--ex-radius-panel)');
  expect(SESSION_UI_CSS).toContain('--ex-radius-panel: var(--dsw-radius-panel, 28px)');
  expect(SESSION_UI_CSS).not.toContain('dsh-invest-executor-session-body::after');
  // composer 覆盖在滚动视口上，chat 的底部留白和回到底部按钮读同一个实测高度。
  const paneRule = /\.dsh-invest-executor-session-pane \{[^}]*\}/.exec(SESSION_UI_CSS)?.[0] ?? '';
  expect(paneRule).toContain('var(--ex-composer-height');
  expect(paneRule).toContain('var(--ex-pane-bottom-gap');
  expect(paneRule).toContain('box-sizing: border-box');
  /*
   * 底部留白只有一处：composer 实测高度 + 共享呼吸位。视图若自己再加
   * padding-bottom，同一个间隙会被算两遍；轨迹页的内滚曾因此盖住 composer。
   */
  expect(SESSION_UI_CSS).toContain('--ex-pane-bottom-gap: 12px');
  const trajectoryRule = /\.dsh-invest-executor-session-trajectory \{[^}]*\}/.exec(SESSION_UI_CSS)?.[0] ?? '';
  expect(trajectoryRule).not.toBe('');
  expect(trajectoryRule).not.toMatch(/[\s;{]padding-bottom\s*:/);
  const pluginPaneRule = /\.dsh-invest-executor-session-plugin-pane \{[^}]*\}/.exec(SESSION_UI_CSS)?.[0] ?? '';
  expect(pluginPaneRule).toContain('var(--ex-pane-bottom-gap');
  const chatRowsRule = /\.dsh-invest-executor-session-chat-rows \{[^}]*\}/.exec(SESSION_UI_CSS)?.[0] ?? '';
  expect(chatRowsRule).toContain('padding: 2px 0 0');
  // chat 的滚动容器拿到确定的 flex 高度，滚动条才能贯穿 stage，而不是停在 composer 顶部。
  const bodyRule = /\.dsh-invest-executor-session-body \{[^}]*\}/.exec(SESSION_UI_CSS)?.[0] ?? '';
  expect(bodyRule).toContain('display: flex');
  expect(bodyRule).toContain('flex-direction: column');
  expect(SESSION_UI_CSS).toContain('.dsh-invest-executor-session-body > * { flex: 1 1 auto; min-height: 0; }');
  const seatRule = /\.dsh-invest-executor-session-composer-seat \{[^}]*\}/.exec(SESSION_UI_CSS)?.[0] ?? '';
  expect(seatRule).toContain('position: absolute');
  expect(seatRule).toContain('bottom: 0');
  /*
   * seat 的高度就是 composer 的高度：SessionShell 用 seat.offsetHeight 写
   * --ex-composer-height。给它 top:0（或 height:100%）会让它撑满 stage，
   * pane 的底部留白随之变成整屏，列表滚到底也停在屏幕中间。
   */
  expect(seatRule).not.toMatch(/[\s;{]top\s*:/);
  expect(seatRule).not.toMatch(/[\s;{]height\s*:/);
  const newEventsRule = /\.dsh-invest-executor-session-chat-new-events \{[^}]*\}/.exec(SESSION_UI_CSS)?.[0] ?? '';
  expect(newEventsRule).toContain('var(--ex-composer-height');
  expect(newEventsRule).toContain('position: absolute');
  expect(newEventsRule).toContain('right: 18px');
  expect(newEventsRule).toContain('display: flex');
  expect(newEventsRule).toContain('+ 6px');
  expect(SESSION_UI_CSS).toContain('.dsh-invest-executor-session-stage {');
  ensureSessionUiStyles(document);
  ensureSessionUiStyles(document);
  expect(document.querySelectorAll('style[data-dsh-invest-executor="session-ui"]')).toHaveLength(1);
});

it('collapses keyed fold bodies with their own grid rule', () => {
  /*
   * 收起的 group 体必须真的变成 0 高。它曾和 legacy `<details>` 共用
   * `.chat-fold-body`，后写的 `display: flex` 覆盖掉前面的 `display: grid`，
   * 于是 grid-template-rows 的 0fr 永远不生效，点组头什么都不会收。
   */
  const collapseRule = /\.dsh-invest-executor-session-chat-fold-collapse \{[^}]*\}/.exec(SESSION_UI_CSS)?.[0] ?? '';
  expect(collapseRule).toContain('display: grid');
  expect(collapseRule).toContain('grid-template-rows: 0fr');
  expect(SESSION_UI_CSS).toMatch(
    /\.dsh-invest-executor-session-chat-fold-collapse\[data-chat-fold-open="true"\] \{[^}]*grid-template-rows: 1fr/,
  );
  // legacy details 的 body 仍走 flex；折叠体不许再挂到这个选择器上。
  expect(SESSION_UI_CSS).not.toMatch(
    /\.dsh-invest-executor-session-chat-fold-body \{[^}]*grid-template-rows/,
  );
});

it('盈亏涨跌色取宿主的配色变量,状态色不跟着换', () => {
  expect(SESSION_UI_CSS).toContain('--ex-up: var(--dsh-invest-up,');
  expect(SESSION_UI_CSS).toContain('--ex-down: var(--dsh-invest-down,');
  for (const cls of ['pos-up', 'pos-down', 'trade-up', 'trade-down', 'foot-up', 'foot-down']) {
    const rule = new RegExp(`\\.dsh-invest-executor-session-${cls} \\{[^}]*\\}`).exec(SESSION_UI_CSS)?.[0] ?? '';
    expect(rule).toContain(cls.endsWith('-up') ? 'var(--ex-up)' : 'var(--ex-down)');
  }
  expect(SESSION_UI_CSS).toMatch(/\.dsh-invest-executor-session-trade-kpi\[data-tone="up"\] \.dsh-invest-executor-session-trade-kpi-value \{[^}]*var\(--ex-up\)/);
  expect(SESSION_UI_CSS).toMatch(/\.dsh-invest-executor-session-trade-kpi\[data-tone="down"\] \.dsh-invest-executor-session-trade-kpi-value \{[^}]*var\(--ex-down\)/);
  // ok/bad 是状态语义,不随涨跌配色对调。
  expect(SESSION_UI_CSS).toMatch(/\.dsh-invest-executor-session-chat-status\[data-tone="ok"\] \{[^}]*var\(--ex-green\)/);
});
