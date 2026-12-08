import { describe, expect, test, vi } from 'vitest';
import { StrategyList } from '../../src/client/components/strategy-list.tsx';
import { DICT_ZH, interpolate } from '../../src/client/i18n.ts';
import type { StrategyView } from '../../src/client/trading-workspace.ts';
import type { ExecutorSessionSummary, ExecutorSession } from '../../src/shared/trading/index.ts';
import { flush, mount } from './helpers/kit.ts';

const t = (key: string, params?: Record<string, string | number>): string => params === undefined ? key : `${key}:${String(params['count'])}:${String(params['executorSessions'])}`;

/** 2026-10-19T00:00:00Z:固定到天,断言才不会随运行日漂移。 */
const DAY = Date.UTC(2026, 9, 19);

const account = { id: 'a1', label: 'Paper', executorId: 'paper', mode: 'paper', limits: {}, defaultRiskRuleId: 'full-access',  createdAt: 1, updatedAt: 1 };
const executorSession = (overrides: Partial<ExecutorSession> = {}): ExecutorSession => ({
  id: 'r1', slug: 'r1', name: 'Executor Session 1', strategyId: 's1',
  execution: { kind: 'paper', accounts: [{ accountId: 'a1', executorId: 'paper:binance:spot', initialCash: 1000 }] },
  sessionId: '', status: 'running', riskRuleId: 'full-access',  createdAt: 2, ...overrides,
} as ExecutorSession);
const summary = (overrides: Partial<ExecutorSessionSummary> = {}): ExecutorSessionSummary => ({
  executorSessionId: 'r1', pnl: 12, pnlPct: 1.2, orders: 2, trades: 1, fees: 0.1, durationMs: 723_000, ...overrides,
});

const strategy = {
  id: 's1',
  slug: 's1',
  name: 'Main',
  strategy: { id: 's1', slug: 's1', name: 'Main', createdAt: 1, updatedAt: DAY },
  accounts: [account],
  executorSessions: [executorSession()],
  dataProviderIds: ['binance'],
  status: 'running',
  lastActivityAt: DAY,
} as unknown as StrategyView;

const empty = {
  ...strategy,
  id: 'empty',
  slug: 'empty',
  name: 'Empty',
  strategy: { id: 'empty', slug: 'empty', name: 'Empty', createdAt: 1, updatedAt: 0 },
  accounts: [],
  executorSessions: [],
  dataProviderIds: [],
  status: 'created',
  lastActivityAt: 0,
} as StrategyView;

/** 全量 props:用例只覆盖自己关心的那几个。 */
function props(overrides: Record<string, unknown> = {}) {
  return {
    t,
    strategies: [strategy],
    onOpenStrategy: vi.fn(),
    onOpenExecutorSession: vi.fn(),
    onRunStrategy: vi.fn(),
    onNewStrategy: vi.fn(),
    ...overrides,
  } as Parameters<typeof StrategyList>[0];
}

async function search(view: ReturnType<typeof mount>, value: string): Promise<void> {
  const input = view.query('input[aria-label="trading.strategies.search"]') as HTMLInputElement;
  await flush(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('StrategyList', () => {
  test('renders the derived status pill on every parent row and expands executor sessions on demand', async () => {
    const onOpenExecutorSession = vi.fn();
    const view = mount(<StrategyList {...props({ strategies: [strategy, empty], onOpenExecutorSession })} />);
    expect(view.queryAll('[data-testid^="strategy-row-"]')).toHaveLength(2);
    // 状态由 Executor Session 推导:有运行的策略是运行中,没有运行的策略是待启动。
    expect(view.query('[data-testid="strategy-row-s1"] .dsh-invest-status')?.getAttribute('data-tone')).toBe('ok');
    expect(view.query('[data-testid="strategy-row-s1"] .dsh-invest-status')?.textContent).toContain('trading.session.status.running');
    expect(view.query('[data-testid="strategy-row-empty"] .dsh-invest-status')?.getAttribute('data-tone')).toBe('idle');
    // 有 Executor Session 时风控来自 Executor Session 的冻结值;没有 Executor Session 也没有策略级模式时写 — 而不是空白。
    expect(view.query('[data-testid="strategy-row-s1"] .dsh-invest-strategy-risk-tag')?.textContent).toContain('trading.risk.fullAccess');
    expect(view.query('[data-testid="strategy-row-empty"] [data-col="risk"]')?.textContent).toBe('—');
    expect(view.query('[data-testid="session-row-r1"]')).toBeNull();
    await flush(() => { (view.query('[data-testid="strategy-row-s1"] button') as HTMLButtonElement).click(); });
    expect(view.query('[data-testid="session-row-r1"]')).not.toBeNull();
    await flush(() => { (view.query('[data-testid="session-open-r1"]') as HTMLButtonElement).click(); });
    expect(onOpenExecutorSession).toHaveBeenCalledWith('s1', 'r1');
    await flush(() => { (view.query('[data-testid="strategy-row-s1"] button') as HTMLButtonElement).click(); });
    expect(view.query('[data-testid="session-row-r1"]')).toBeNull();
    view.unmount();
  });

  test('sources column prefers the /sources label and falls back to the id', async () => {
    const labelView = mount(<StrategyList {...props({ sourceLabels: { binance: 'Binance Spot' } })} />);
    expect(labelView.query('[data-testid="strategy-row-s1"] [data-col="sources"]')?.textContent).toBe('Binance Spot');
    labelView.unmount();

    const idView = mount(<StrategyList {...props()} />);
    expect(idView.query('[data-testid="strategy-row-s1"] [data-col="sources"]')?.textContent).toBe('binance');
    idView.unmount();
  });

  test('executorSession rows carry duration, signed PnL and an open action', async () => {
    const onOpenExecutorSession = vi.fn();
    const view = mount(<StrategyList {...props({ summaries: { r1: summary() }, onOpenExecutorSession })} />);
    await flush(() => { (view.query('[data-testid="strategy-row-s1"] button') as HTMLButtonElement).click(); });
    const row = view.query('[data-testid="session-row-r1"]')!;
    expect(row.textContent).toContain('12m 03s');
    expect(row.textContent).toContain('+$12.00');
    expect(row.querySelector('.dsh-invest-strategy-pnl')?.getAttribute('data-tone')).toBe('up');
    expect(view.query('[data-testid="session-action-r1"]')?.textContent).toBe('trading.session.open');
    await flush(() => { (view.query('[data-testid="session-action-r1"]') as HTMLButtonElement).click(); });
    expect(onOpenExecutorSession).toHaveBeenCalledWith('s1', 'r1');
    view.unmount();
  });

  test('a zero PnL is flat and a missing summary is a dash, not a zero', async () => {
    const flat = { ...strategy, executorSessions: [executorSession({ id: 'r2' }), executorSession({ id: 'r3', name: 'Executor Session 3' })] } as StrategyView;
    const view = mount(<StrategyList {...props({ strategies: [flat], summaries: { r2: summary({ executorSessionId: 'r2', pnl: 0 }) } })} />);
    await flush(() => { (view.query('[data-testid="strategy-row-s1"] button') as HTMLButtonElement).click(); });
    const zero = view.query('[data-testid="session-row-r2"]')!;
    expect(zero.textContent).toContain('$0.00');
    expect(zero.querySelector('.dsh-invest-strategy-pnl')?.getAttribute('data-tone')).toBe('flat');
    const missing = view.query('[data-testid="session-row-r3"]')!;
    expect(missing.querySelector('[data-col="last"]')?.textContent).toBe('—');
    expect(missing.textContent).not.toContain('$');
    view.unmount();
  });

  test('search auto-expands the parent row whose executorSession matched, and the toggle still collapses it', async () => {
    const view = mount(<StrategyList {...props({ strategies: [strategy, empty] })} />);
    await search(view, 'r1');
    expect(view.queryAll('[data-testid^="strategy-row-"]')).toHaveLength(1);
    expect(view.query('[data-testid="session-row-r1"]')).not.toBeNull();
    await flush(() => { (view.query('[data-testid="strategy-row-s1"] button') as HTMLButtonElement).click(); });
    expect(view.query('[data-testid="session-row-r1"]')).toBeNull();
    view.unmount();
  });

  test('row action uses the localized executor-session label, never a bare key', () => {
    const zh = (key: string, params?: Record<string, string | number>): string =>
      interpolate((DICT_ZH as Record<string, string>)[key] ?? key, params);
    const view = mount(<StrategyList {...props({ t: zh })} />);
    const label = view.query('[data-testid="strategy-session-s1"]')?.textContent;
    expect(label).toBe(DICT_ZH['trading.strategies.executorSession']);
    expect(label).not.toContain('trading.strategies');
    view.unmount();
  });

  test('opens a strategy and runs the strategy whose row action was clicked', async () => {
    const onOpenStrategy = vi.fn();
    const onRunStrategy = vi.fn();
    const view = mount(<StrategyList {...props({ onOpenStrategy, onRunStrategy })} />);
    await flush(() => { (view.query('[data-testid="strategy-open-s1"]') as HTMLButtonElement).click(); });
    expect(onOpenStrategy).toHaveBeenCalledWith('s1');
    // 行内动作必须传自己那条策略的 id:组件里没有「当前策略」这种东西。
    await flush(() => { (view.query('[data-testid="strategy-session-s1"]') as HTMLButtonElement).click(); });
    expect(onRunStrategy).toHaveBeenCalledWith('s1');
    expect(onRunStrategy).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('refresh calls onRefresh once and is absent when the page gives no handler', async () => {
    const onRefresh = vi.fn();
    const view = mount(<StrategyList {...props({ onRefresh })} />);
    await flush(() => { (view.query('[data-testid="trading-refresh"]') as HTMLButtonElement).click(); });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    view.unmount();

    const bare = mount(<StrategyList {...props()} />);
    expect(bare.query('[data-testid="trading-refresh"]')).toBeNull();
    // 没有额外动作时不画「更多」:一个空菜单比没有菜单更像坏了。
    expect(bare.query('[data-testid="trading-more"]')).toBeNull();
    bare.unmount();
  });

  test('sorts by last activity and restores the data order on the second click', async () => {
    const view = mount(<StrategyList {...props({ strategies: [empty, strategy] })} />);
    const order = () => view.queryAll('[data-testid^="strategy-row-"]').map((row) => row.getAttribute('data-testid'));
    expect(order()).toEqual(['strategy-row-empty', 'strategy-row-s1']);
    await flush(() => { (view.query('[data-testid="trading-sort-activity"]') as HTMLButtonElement).click(); });
    expect(order()).toEqual(['strategy-row-s1', 'strategy-row-empty']);
    await flush(() => { (view.query('[data-testid="trading-sort-activity"]') as HTMLButtonElement).click(); });
    expect(order()).toEqual(['strategy-row-empty', 'strategy-row-s1']);
    view.unmount();
  });

  test('a query that matches nothing says so instead of claiming there are no strategies', async () => {
    const view = mount(<StrategyList {...props({ strategies: [strategy, empty] })} />);
    await search(view, 'zzz');
    expect(view.text()).toContain('trading.strategies.noMatch');
    expect(view.text()).not.toContain('trading.strategies.empty');
    view.unmount();
  });

  test('renders the last-activity day in the given locale, ISO otherwise', () => {
    const iso = mount(<StrategyList {...props()} />);
    expect(iso.query('[data-testid="strategy-row-s1"] [data-col="last"]')?.textContent).toBe('2026-10-19');
    iso.unmount();

    // 只钉 ja-JP 会漏掉 en/zh 的分隔符差异;这两条是真实界面最常出现的两种。
    const en = mount(<StrategyList {...props({ locale: 'en' })} />);
    expect(en.query('[data-testid="strategy-row-s1"] [data-col="last"]')?.textContent).toBe('10/19/2026');
    en.unmount();

    const zh = mount(<StrategyList {...props({ locale: 'zh' })} />);
    expect(zh.query('[data-testid="strategy-row-s1"] [data-col="last"]')?.textContent).toBe('2026/10/19');
    zh.unmount();
  });

  test('renders a plugin rule id verbatim', () => {
    const plugin = { ...strategy, executorSessions: [executorSession({ riskRuleId: 'plugin:auto', slug: 'r1' })] } as StrategyView;
    const view = mount(<StrategyList {...props({ strategies: [plugin] })} />);
    expect(view.text()).toContain('plugin:auto');
    view.unmount();
  });

  test('renders human-approval risk and searches executorSession slugs', async () => {
    const human = { ...strategy, executorSessions: [executorSession({ riskRuleId: 'human-approval', slug: 'r1' })] } as StrategyView;
    const view = mount(<StrategyList {...props({ strategies: [human] })} />);
    expect(view.text()).toContain('trading.risk.human');
    await search(view, 'r1');
    expect(view.queryAll('[data-testid^="strategy-row-"]')).toHaveLength(1);
    view.unmount();
  });

  test('search filters strategies by their own names, slugs and executorSession names', async () => {
    const slugged = {
      ...empty,
      id: 'slugged',
      slug: 'beta',
      name: 'Alpha',
      strategy: { id: 'slugged', slug: 'beta', name: 'Alpha', createdAt: 1, updatedAt: DAY },
    } as StrategyView;
    const view = mount(<StrategyList {...props({ strategies: [strategy, slugged] })} />);
    await search(view, 'main');
    expect(view.queryAll('[data-testid^="strategy-row-"]')).toHaveLength(1);
    // 名字里没有、别名里有的策略也要能被搜到。
    await search(view, 'beta');
    expect(view.queryAll('[data-testid^="strategy-row-"]')).toHaveLength(1);
    expect(view.query('[data-testid="strategy-row-slugged"]')).not.toBeNull();
    // Executor Session 名(而不是别名)同样要能命中。
    await search(view, 'Executor Session 1');
    expect(view.query('[data-testid="strategy-row-s1"]')).not.toBeNull();
    view.unmount();
  });

  test('每条 th/td 都带 data-col,窄面板才藏得掉低优先级列', () => {
    const view = mount(<StrategyList {...props()} />);
    // 列名是 CSS 容器查询与后续任务的共同契约:th 与 td 必须一一对上。
    expect(view.queryAll('thead [data-col]').map((cell) => cell.getAttribute('data-col')))
      .toEqual(['sources', 'accounts', 'risk', 'last', 'actions']);
    const cells = view.queryAll('[data-testid="strategy-row-s1"] [data-col]')
      .map((cell) => cell.getAttribute('data-col'));
    expect(cells).toEqual(['sources', 'accounts', 'risk', 'last', 'actions']);
    view.unmount();
  });

  test('shows an honest empty state', () => {
    const view = mount(<StrategyList {...props({ strategies: [] })} />);
    expect(view.text()).toContain('trading.strategies.empty');
    expect(view.text()).not.toContain('trading.strategies.noMatch');
    view.unmount();
  });

  test('filters by status and by date range', async () => {
    const recent = { ...strategy, id: 'recent', slug: 'recent', status: 'running', lastActivityAt: Date.now() } as StrategyView;
    const old = { ...strategy, id: 'old', slug: 'old', status: 'stopped', lastActivityAt: Date.now() - 40 * 24 * 60 * 60 * 1000 } as StrategyView;
    const view = mount(<StrategyList {...props({ strategies: [recent, old] })} />);
    const filter = view.query('[data-testid="trading-filter"]') as HTMLSelectElement;
    await flush(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(filter, 'stopped');
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(view.query('[data-testid="strategy-row-old"]')).not.toBeNull();
    expect(view.query('[data-testid="strategy-row-recent"]')).toBeNull();

    const range = view.query('[data-testid="trading-range"]') as HTMLSelectElement;
    await flush(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(range, '7d');
      range.dispatchEvent(new Event('change', { bubbles: true }));
    });
    // 近 7 天里没有 stopped 的策略:两种过滤同时生效。
    expect(view.query('[data-testid="strategy-row-old"]')).toBeNull();
    expect(view.text()).toContain('trading.strategies.noMatch');
    view.unmount();
  });

  test('columns can be hidden and restored without touching the rows', async () => {
    const view = mount(<StrategyList {...props()} />);
    expect(view.queryAll('th[data-col="sources"]')).toHaveLength(1);
    await flush(() => { (view.query('[data-testid="trading-columns"]') as HTMLButtonElement).click(); });
    const toggle = view.query('[data-testid="trading-column-sources"]') as HTMLInputElement;
    await flush(() => { toggle.click(); });
    expect(view.queryAll('th[data-col="sources"]')).toHaveLength(0);
    expect(view.query('[data-testid="strategy-row-s1"]')?.querySelector('td[data-col="sources"]')).toBeNull();
    // 再点一次恢复:隐藏不是单向的。
    await flush(() => { (view.query('[data-testid="trading-column-sources"]') as HTMLInputElement).click(); });
    expect(view.queryAll('th[data-col="sources"]')).toHaveLength(1);
    view.unmount();
  });

  test('the more menu owns the legacy management entry and only one popup opens at a time', async () => {
    const onManage = vi.fn();
    const view = mount(<StrategyList {...props({ onManage })} />);
    const more = view.query('[data-testid="trading-more"]') as HTMLButtonElement;
    expect(more).not.toBeNull();
    more.focus();

    await flush(() => { more.click(); });
    expect(view.query('[data-testid="trading-manage-workspace"]')).not.toBeNull();
    await flush(() => { (view.query('[data-testid="trading-columns"]') as HTMLButtonElement).click(); });
    // 打开列设置会收起「更多」;再打开「更多」也会收起列设置。
    expect(view.query('[data-testid="trading-manage-workspace"]')).toBeNull();
    expect(view.query('[data-testid="trading-column-sources"]')).not.toBeNull();
    await flush(() => { more.click(); });
    expect(view.query('[data-testid="trading-column-sources"]')).toBeNull();
    expect(view.query('[data-testid="trading-manage-workspace"]')).not.toBeNull();

    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(view.query('[data-testid="trading-manage-workspace"]')).toBeNull();
    // Esc 关闭后焦点回到触发器,键盘用户不会掉到文档开头。
    expect(document.activeElement).toBe(more);

    await flush(() => { more.click(); });
    await flush(() => { (view.query('[data-testid="trading-manage-workspace"]') as HTMLButtonElement).click(); });
    expect(onManage).toHaveBeenCalledTimes(1);
    expect(view.query('[data-testid="trading-manage-workspace"]')).toBeNull();
    view.unmount();
  });

  test('pointerdown outside an open popup dismisses it', async () => {
    const view = mount(<StrategyList {...props({ onManage: vi.fn() })} />);
    await flush(() => { (view.query('[data-testid="trading-columns"]') as HTMLButtonElement).click(); });
    expect(view.query('[data-testid="trading-column-sources"]')).not.toBeNull();
    await flush(() => { document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); });
    expect(view.query('[data-testid="trading-column-sources"]')).toBeNull();
    view.unmount();
  });

  test('export downloads the visible rows as CSV', async () => {
    const anchors: HTMLAnchorElement[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function capture(this: HTMLAnchorElement) { anchors.push(this); });
    try {
      const view = mount(<StrategyList {...props()} />);
      await flush(() => { (view.query('[data-testid="trading-export"]') as HTMLButtonElement).click(); });
      expect(anchors).toHaveLength(1);
      expect(anchors[0]!.download).toBe('strategies.csv');
      expect(decodeURIComponent(anchors[0]!.href)).toContain('Main,binance,Paper');
      view.unmount();
    } finally {
      click.mockRestore();
    }
  });

  test('hiding a column also removes it from expanded executorSession rows', async () => {
    const view = mount(<StrategyList {...props({ summaries: { r1: summary() } })} />);
    await flush(() => { (view.query('[data-testid="strategy-row-s1"] .dsh-invest-strategy-expand') as HTMLButtonElement).click(); });
    await flush(() => { (view.query('[data-testid="trading-columns"]') as HTMLButtonElement).click(); });
    for (const id of ['sources', 'accounts', 'risk', 'last']) {
      await flush(() => { (view.query(`[data-testid="trading-column-${id}"]`) as HTMLInputElement).click(); });
    }
    const row = view.query('[data-testid="session-row-r1"]')!;
    expect(row.querySelectorAll('td[data-col]')).toHaveLength(1);
    expect(row.querySelector('td[data-col="actions"]')).not.toBeNull();
    view.unmount();
  });
});
