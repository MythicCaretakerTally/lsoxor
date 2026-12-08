// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test, vi } from 'vitest';
import { TradingHeader } from '../../src/client/components/trading-header.tsx';
import type { StrategyView } from '../../src/client/trading-workspace.ts';
import type { ExecutorSession } from '../../src/shared/trading/index.ts';
import { flush, mount } from './helpers/kit.ts';

const t = (key: string): string => key;
const strategy = {
  id: 'main', slug: 'main', name: 'Main',
  strategy: { id: 'main', slug: 'main', name: 'Main', createdAt: 1, updatedAt: 1 },
  accounts: [], executorSessions: [
    { id: 'r1', slug: 'r1', name: 'Executor Session 1', strategyId: 'main', execution: { kind: 'paper', accounts: [{ accountId: 'paper', executorId: 'paper:binance:spot', initialCash: 1000 }] }, sessionId: '', status: 'running', riskRuleId: 'full-access',  createdAt: 1 },
  ], dataProviderIds: ['binance'],
} as unknown as StrategyView;
const executorSession = strategy.executorSessions[0]!;

/** 造第 index 个策略;executorSessions 用来把 Executor Session 菜单也堆到阈值以上。 */
function strategyAt(index: number, executorSessions: ExecutorSession[] = []): StrategyView {
  const id = `s${index}`;
  const name = `Strategy ${index}`;
  return {
    ...strategy,
    id,
    slug: id,
    name,
    strategy: { ...strategy.strategy, id, slug: id, name },
    executorSessions,
  };
}

/** 造第 index 条 Executor Session。 */
function sessionAt(index: number): ExecutorSession {
  return { ...executorSession, id: `r${index}`, slug: `r${index}`, name: `Executor Session ${index}` };
}

/**
 * 往搜索框里输入。
 * @param view - 已挂载的 Header。
 * @param value - 搜索词。
 */
async function search(view: ReturnType<typeof mount>, value: string): Promise<void> {
  const input = view.query('.dsh-invest-workspace-menu-search-input') as HTMLInputElement;
  await flush(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('TradingHeader', () => {
  test('list shows a root breadcrumb and the new-strategy action', () => {
    const onAction = vi.fn();
    const view = mount(<TradingHeader t={t} view={{ kind: 'list' }} strategies={[strategy]} onNavigate={vi.fn()} onAction={onAction} />);
    expect(view.text()).toContain('trading.workspace.root');
    (view.query('[data-testid="trading-new-strategy"]') as HTMLButtonElement).click();
    expect(onAction).toHaveBeenCalledWith('new-strategy');
  });

  test('detail shows the strategy menu and the executorSession action', () => {
    const view = mount(<TradingHeader t={t} view={{ kind: 'strategy', strategyId: 'main' }} strategies={[strategy]} strategy={strategy} onNavigate={vi.fn()} onAction={vi.fn()} />);
    expect(view.query('[data-testid="trading-session-strategy"]')).not.toBeNull();
  });

  test('the breadcrumb is a labelled navigation and marks the current crumb', () => {
    const list = mount(<TradingHeader t={t} view={{ kind: 'list' }} strategies={[strategy]} onNavigate={vi.fn()} onAction={vi.fn()} />);
    expect(list.query('nav')?.getAttribute('aria-label')).toBe('trading.breadcrumb');
    // 列表页只有根这一粒,它就是当前位置。
    expect(list.query('[data-testid="trading-breadcrumb-root"]')?.getAttribute('aria-current')).toBe('page');
    list.unmount();

    const detail = mount(<TradingHeader t={t} view={{ kind: 'strategy', strategyId: 'main' }} strategies={[strategy]} strategy={strategy} onNavigate={vi.fn()} onAction={vi.fn()} />);
    expect(detail.query('[data-testid="trading-breadcrumb-root"]')?.getAttribute('aria-current')).toBeNull();
    const segment = detail.query('[data-testid="trading-strategy-segment"]')!;
    expect(segment.getAttribute('aria-current')).toBe('page');
    expect(segment.getAttribute('aria-haspopup')).toBe('menu');
    detail.unmount();

    const sessionView = mount(<TradingHeader t={t} view={{ kind: 'session', strategyId: 'main', executorSessionId: 'r1' }} strategies={[strategy]} strategy={strategy} executorSession={executorSession} onNavigate={vi.fn()} onAction={vi.fn()} />);
    // 两级都在时,当前粒是最后那粒 Executor Session,策略粒不再标当前。
    expect(sessionView.query('[data-testid="trading-strategy-segment"]')?.getAttribute('aria-current')).toBeNull();
    expect(sessionView.query('[data-testid="trading-session-segment"]')?.getAttribute('aria-current')).toBe('page');
    expect(sessionView.query('[data-testid="trading-session-segment"]')?.getAttribute('aria-haspopup')).toBe('menu');
    sessionView.unmount();
  });

  test('menus portal out of the breadcrumb and keep the overflow-safe list class', async () => {
    const view = mount(<TradingHeader t={t} view={{ kind: 'session', strategyId: 'main', executorSessionId: 'r1' }} strategies={[strategy]} strategy={strategy} executorSession={executorSession} onNavigate={vi.fn()} onAction={vi.fn()} />);
    await flush(() => { (view.query('[data-testid="trading-strategy-segment"]') as HTMLButtonElement).click(); });
    const strategyMenu = view.query('[role="menu"]')!;
    expect(strategyMenu.className).toBe('dsh-invest-workspace-menu-card');
    // 面包屑在滚动容器里,弹层必须 portal 出去;否则会被 overflow 裁掉。
    expect(strategyMenu.getAttribute('data-portal')).toBe('true');
    // 两段都从按钮左缘展开(用户要求 Executor Session 菜单也 align=start)。
    expect(strategyMenu.getAttribute('data-align')).toBeNull();
    await flush(() => { (view.query('[data-testid="trading-session-segment"]') as HTMLButtonElement).click(); });
    expect(view.query('[role="menu"]')?.getAttribute('data-align')).toBe('start');
    // 当前项有 data-current,宿主在右侧画勾(我们不再自己塞第二个 Check)。
    expect(view.query('.dsh-invest-workspace-option[data-current="true"]')).not.toBeNull();
    view.unmount();
  });

  test('exactly 20 strategies keep the plain menu: no search box until the list is longer', async () => {
    const strategies = Array.from({ length: 20 }, (_, index) => strategyAt(index));
    const view = mount(<TradingHeader t={t} view={{ kind: 'strategy', strategyId: 's0' }} strategies={strategies} strategy={strategies[0]} onNavigate={vi.fn()} onAction={vi.fn()} />);
    await flush(() => { (view.query('[data-testid="trading-strategy-segment"]') as HTMLButtonElement).click(); });
    expect(view.query('.dsh-invest-workspace-menu-search-input')).toBeNull();
    expect(view.queryAll('[role="menuitem"]')).toHaveLength(20);
    view.unmount();
  });

  test('21 strategies put a search box above the rows, and typing filters them', async () => {
    const strategies = Array.from({ length: 21 }, (_, index) => strategyAt(index));
    const onNavigate = vi.fn();
    const view = mount(<TradingHeader t={t} view={{ kind: 'strategy', strategyId: 's0' }} strategies={strategies} strategy={strategies[0]} onNavigate={onNavigate} onAction={vi.fn()} />);
    await flush(() => { (view.query('[data-testid="trading-strategy-segment"]') as HTMLButtonElement).click(); });

    const input = view.query('.dsh-invest-workspace-menu-search-input') as HTMLInputElement;
    expect(input).not.toBeNull();
    // 打开即聚焦:否则键盘用户按 Tab 会被 Menu 送进第一行,到不了搜索框。
    expect(document.activeElement).toBe(input);
    // 搜索框在列表顶部,不是排在 21 行之后:输入先于第一条 menuitem。
    const firstRow = view.query('[role="menuitem"]')!;
    expect(input.compareDocumentPosition(firstRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await search(view, 'Strategy 20');
    const rows = view.queryAll('[role="menuitem"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain('Strategy 20');
    await flush(() => { (rows[0] as HTMLButtonElement).click(); });
    expect(onNavigate).toHaveBeenCalledWith({ kind: 'strategy', strategyId: 's20' });
    // 下次打开是完整列表:搜索词不跨这一次打开存活。
    await flush(() => { (view.query('[data-testid="trading-strategy-segment"]') as HTMLButtonElement).click(); });
    expect((view.query('.dsh-invest-workspace-menu-search-input') as HTMLInputElement).value).toBe('');
    expect(view.queryAll('[role="menuitem"]')).toHaveLength(21);
    view.unmount();
  });

  test('a search with no match says so instead of showing an empty card', async () => {
    const strategies = Array.from({ length: 21 }, (_, index) => strategyAt(index));
    const view = mount(<TradingHeader t={t} view={{ kind: 'strategy', strategyId: 's0' }} strategies={strategies} strategy={strategies[0]} onNavigate={vi.fn()} onAction={vi.fn()} />);
    await flush(() => { (view.query('[data-testid="trading-strategy-segment"]') as HTMLButtonElement).click(); });
    await search(view, 'no such strategy');
    expect(view.queryAll('[role="menuitem"]')).toHaveLength(0);
    expect(view.query('.dsh-invest-workspace-menu-empty')?.textContent).toBe('trading.breadcrumb.noMatch');
    view.unmount();
  });

  test('more than 20 executorSessions get the same search and match by slug or status text', async () => {
    const executorSessions = Array.from({ length: 21 }, (_, index) => sessionAt(index));
    const owner = strategyAt(0, executorSessions);
    const onNavigate = vi.fn();
    const view = mount(<TradingHeader t={t} view={{ kind: 'session', strategyId: 's0', executorSessionId: 'r0' }} strategies={[owner]} strategy={owner} executorSession={executorSessions[0]} onNavigate={onNavigate} onAction={vi.fn()} />);
    await flush(() => { (view.query('[data-testid="trading-session-segment"]') as HTMLButtonElement).click(); });
    expect(view.query('.dsh-invest-workspace-menu-search-input')).not.toBeNull();

    await search(view, 'r20');
    const rows = view.queryAll('[role="menuitem"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain('Executor Session 20');
    await flush(() => { (rows[0] as HTMLButtonElement).click(); });
    expect(onNavigate).toHaveBeenCalledWith({ kind: 'session', strategyId: 's0', executorSessionId: 'r20' });
    view.unmount();
  });

  test('a whole segment opens the strategy menu and an option navigates to detail', async () => {
    const onNavigate = vi.fn();
    const view = mount(<TradingHeader t={t} view={{ kind: 'session', strategyId: 'main', executorSessionId: 'r1' }} strategies={[strategy]} strategy={strategy} executorSession={executorSession} onNavigate={onNavigate} onAction={vi.fn()} />);
    await flush(() => { (view.query('[data-testid="trading-strategy-segment"]') as HTMLButtonElement).click(); });
    expect(view.query('[role="menu"]')).not.toBeNull();
    await flush(() => { (view.query('[data-testid="trading-strategy-segment"]') as HTMLButtonElement).click(); });
    expect(view.query('[role="menu"]')).toBeNull();
    await flush(() => { (view.query('[data-testid="trading-strategy-segment"]') as HTMLButtonElement).click(); });
    await flush(() => { ([...view.queryAll('[role="menuitem"]')].find((item) => item.textContent?.includes('Main')) as HTMLButtonElement).click(); });
    expect(onNavigate).toHaveBeenCalledWith({ kind: 'strategy', strategyId: 'main' });
    await flush(() => { (view.query('[data-testid="trading-session-segment"]') as HTMLButtonElement).click(); });
    expect(view.query('[role="menu"]')).not.toBeNull();
    await flush(() => { (view.query('[data-testid="trading-session-segment"]') as HTMLButtonElement).click(); });
    expect(view.query('[role="menu"]')).toBeNull();
    await flush(() => { (view.query('[data-testid="trading-session-segment"]') as HTMLButtonElement).click(); });
    await flush(() => { ([...view.queryAll('[role="menuitem"]')].find((item) => item.textContent?.includes('Executor Session 1')) as HTMLButtonElement).click(); });
    expect(onNavigate).toHaveBeenCalledWith({ kind: 'session', strategyId: 'main', executorSessionId: 'r1' });
    view.unmount();
  });

  test('never renders a manual order action in the header', () => {
    // 下单只在执行会话的 dock 里;Header 不再有第二个入口(含 paper/live 与回测)。
    for (const execution of [{ kind: 'paper', accounts: [{ accountId: 'a1', executorId: 'paper:binance:spot', initialCash: 1000 }] }, { kind: 'backtest', initialCash: 10_000 }]) {
      const session = { ...executorSession, execution } as typeof executorSession;
      const view = mount(<TradingHeader t={t} view={{ kind: 'session', strategyId: 'main', executorSessionId: 'r1' }} strategies={[strategy]} strategy={strategy} executorSession={session} onNavigate={vi.fn()} onAction={vi.fn()} />);
      expect(view.query('[data-testid="trading-manual-order"]')).toBeNull();
      view.unmount();
    }
  });

});
