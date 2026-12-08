import { registerExecutorSessionTab, registerExecutorTradeSection, type ExecutorSessionTabProps } from 'dsh-invest-executor-ui';
import { expect, it, vi } from 'vitest';
import { SessionShell } from '../src/SessionShell.tsx';
import { SESSION_UI_CSS } from '../src/styles.ts';
import { buildSessionTabs, CORE_SESSION_TABS, resolveActiveSessionView } from '../src/session-tabs.ts';
import { createSessionUiState, reduceSessionUi } from '../src/state.ts';
import { flush, mount, sessionView } from './helpers.ts';

function Body(): null {
  return null;
}

function stateOf(view: ReturnType<typeof sessionView>) {
  return createSessionUiState({
    executorIds: view.executors.map((entry) => entry.executorId),
    accountIds: view.accounts.map((entry) => entry.accountId),
  });
}

it('orders plugin tabs among the core tabs and falls back after the core five', () => {
  const tabs = buildSessionTabs([
    { id: 'demo:late', label: 'late', component: Body },
    { id: 'demo:early', label: 'early', order: 5, component: Body },
  ]);
  expect(tabs.slice(0, 3).map((tab) => tab.id)).toEqual(['chat', 'demo:early', 'trajectory']);
  expect(tabs.at(-1)?.id).toBe('demo:late');
  expect(CORE_SESSION_TABS.map((tab) => tab.id)).toEqual(['chat', 'trajectory', 'trade', 'history', 'fills']);
});

it('falls back to chat when the active plugin tab disappears', () => {
  const tabs = buildSessionTabs([]);
  expect(resolveActiveSessionView(tabs, 'demo:gone')).toBe('chat');
  expect(resolveActiveSessionView(tabs, 'history')).toBe('history');
});

it('插件正文有独立的纵向滚动容器', () => {
  expect(SESSION_UI_CSS).toMatch(/\.dsh-invest-executor-session-plugin-pane\s*\{[^}]*flex: 1 1 0;[^}]*overflow: auto;/s);
});

it('renders registered trade sections inside the built-in trade tab', async () => {
  const view = sessionView();
  const ui = reduceSessionUi(stateOf(view), { type: 'select-view', view: 'trade' });
  const shell = mount(<SessionShell view={view} ui={ui} onUi={() => {}} />);
  let dispose = (): void => { /* 注册失败时没有可撤的 */ };
  await flush(() => {
    dispose = registerExecutorTradeSection({
      id: 'demo:trade-extra', order: 15,
      component: (props) => <div data-trade-section>{props.view.executorSessionId}</div>,
    });
  });
  try {
    expect(shell.query('[data-trade] [data-trade-section]')?.textContent).toBe('es_1');
  } finally {
    await flush(() => { dispose(); });
    expect(shell.query('[data-trade-section]')).toBeNull();
    shell.unmount();
  }
});

it('translates core labels and leaves provider labels verbatim', async () => {
  const view = sessionView();
  const shell = mount(<SessionShell view={view} ui={stateOf(view)} onUi={() => {}} />);
  let dispose = (): void => { /* 注册失败时没有可撤的 */ };
  await flush(() => {
    dispose = registerExecutorSessionTab({ id: 'demo:literal', label: 'executor.tab.chat', component: Body });
  });
  try {
    expect((shell.query('[data-chat-trigger]') as HTMLElement).textContent).toBe('对话');
    // 插件文案不是字典 key：即使长得像，也不能被翻译。
    expect((shell.query('[data-plugin-tab="demo:literal"]') as HTMLElement).textContent).toBe('executor.tab.chat');
  } finally {
    await flush(() => { dispose(); });
    shell.unmount();
  }
});

it('shows a tab registered after mount, renders its body on selection, and falls back on disposal', async () => {
  const view = sessionView();
  const base = stateOf(view);
  const onUi = vi.fn();
  const seen: ExecutorSessionTabProps[] = [];
  const tradeStats = { a1: { equity: 10_000, pnl: 120.5, dayPnl: 8, positionsValue: 6_840 } };
  const shell = mount(<SessionShell view={view} ui={base} onUi={onUi} />);
  const strip = (): HTMLElement => shell.query('[role="tablist"]') as HTMLElement;
  expect(strip().querySelector('[data-plugin-tab="demo:depth"]')).toBeNull();

  let dispose = (): void => { /* 注册失败时没有可撤的 */ };
  // 页面已经画完才注册：provider 的 client 半晚到是正常时序。
  await flush(() => {
    dispose = registerExecutorSessionTab({
      id: 'demo:depth', label: '深度', order: 25,
      component: (props) => {
        seen.push(props);
        return <div data-plugin-session-tab={props.view.executorSessionId}>深度正文 · {props.selectedAccountIds.length} 个账户</div>;
      },
    });
  });
  try {
    // 注入的页签直接排在 tablist 里，不再藏进 More。
    const tab = strip().querySelector<HTMLElement>('[data-plugin-tab="demo:depth"]');
    expect(tab).not.toBeNull();
    expect(tab!.textContent).toContain('深度');
    expect(tab!.getAttribute('role')).toBe('tab');
    await flush(() => { tab!.click(); });
    expect(onUi).toHaveBeenCalledWith({ type: 'select-view', view: 'demo:depth' });

    shell.rerender(<SessionShell view={view} ui={reduceSessionUi(base, { type: 'select-view', view: 'demo:depth' })} onUi={onUi} tradeStats={tradeStats} />);
    expect(shell.query('[data-plugin-pane]')).not.toBeNull();
    const body = shell.query('[data-plugin-session-tab]');
    expect(body).not.toBeNull();
    expect(body!.textContent).toContain('深度正文');
    expect(shell.query('[data-chat]')).toBeNull();
    const received = seen.at(-1)!;
    expect(received.view.executorSessionId).toBe('es_1');
    expect(received.selectedAccountIds).toEqual(base.selectedAccountIds);
    // 宿主补的账户汇总随页签正文一起下传（交易动态页签用它画权益/盈亏）。
    expect(received.stats).toEqual(tradeStats);

    await flush(() => { dispose(); });
    expect(shell.query('[data-plugin-tab="demo:depth"]')).toBeNull();
    // 没有注入页签、也没有宿主给的 More 动作时，不画空 More 入口。
    expect(shell.query('[data-more-trigger]')).toBeNull();
    // 活动 id 还停在已撤销的页签上：正文必须回退到对话，不能落进最后那个内建分支。
    expect(shell.query('[data-plugin-session-tab]')).toBeNull();
    expect(shell.query('[data-chat]')).not.toBeNull();
  } finally {
    dispose();
    shell.unmount();
  }
});
