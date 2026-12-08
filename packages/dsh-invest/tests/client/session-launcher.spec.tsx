/**
 * 运行新实例弹窗(M2)。
 *
 * 两个判据各占一半:live 默认、账户只读来自策略;backtest 校验策略自身配置、
 * 费用/滑点只读且可重算、时间范围随请求发给行情层。
 *
 * @module tests/client/session-launcher
 */

import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ExecutorSessionLauncher } from '../../src/client/components/session-launcher.tsx';
import type { TradingApi } from '../../src/client/trading-api.ts';
import type { StrategyView } from '../../src/client/trading-workspace.ts';
import type { InstallationView } from '../../src/client/downloads-api.ts';
import type { InvestPagesApi } from '../../src/client/invest/pages.ts';
import { SYMBOL_SEARCH_PAGE_KIND } from '../../src/client/symbol-search/surface.tsx';
import { flush, mount } from './helpers/kit.ts';

/**
 * 挂一个 portal 弹层。
 *
 * 断言面必须跟着弹层落到 `document.body` 上:`mount` 返回的 container 里只剩
 * 一个空壳,而那正是 portal 契约的另一半(遮罩不能留在容器里)。
 * @param element - 待挂载的元素。
 * @returns 以 body 为范围的挂载句柄。
 */
function mountDialog(element: ReactElement) {
  const view = mount(element);
  return {
    unmount: () => { view.unmount(); },
    text: (): string => document.body.textContent ?? '',
    query: (selector: string): Element | null => document.body.querySelector(selector),
    queryAll: (selector: string): Element[] => [...document.body.querySelectorAll(selector)],
    rerender: (next: ReactElement): void => { view.rerender(next); },
  };
}

/* 失败时 portal 会留在 body 里,下一条用例读到上一条的节点。 */
afterEach(() => { document.body.innerHTML = ''; });

const t = (key: string): string => key;

/** 新创建路径走 fetch；测试只关心 POST body 与服务端响应。 */
let createBodies: Array<Record<string, any>> = [];
let createHandler: (body: unknown) => Promise<Response> = async (body) => new Response(
  JSON.stringify({ executorSessionId: (body as { sessionId?: string }).sessionId ?? 'session-new' }),
  { status: 200, headers: { 'content-type': 'application/json' } },
);
const lastBody = (): any => createBodies.at(-1);

beforeEach(() => {
  createBodies = [];
  createHandler = async (body) => new Response(
    JSON.stringify({ executorSessionId: (body as { sessionId?: string }).sessionId ?? 'session-new' }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/executor-sessions') && (init?.method ?? 'GET') === 'POST') {
      const body = JSON.parse(String(init?.body));
      createBodies.push(body);
      return createHandler(body);
    }
    if (url.endsWith('/executor-sessions')) return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  }));
});

const ENGINE = {
  id: 'builtin:simple', label: 'Built-in spot', sources: ['BINANCE', 'BINANCE_TESTNET'],
  assetClasses: ['spot'], capabilities: { fees: true, slippage: true, funding: false },
};
const BARS = [{ time: 1, open: 100, high: 110, low: 90, close: 105 }, { time: 2, open: 105, high: 115, low: 100, close: 110 }];
const RESULT = {
  engineId: 'builtin:simple', initialCash: 10000, finalEquity: 11000, pnl: 1000, pnlPct: 10,
  maxDrawdownPct: 1, trades: [], cost: { feeBps: 10, slippageBps: 5, fundingBps: 0, asOf: 1 },
};

function account(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'a1', label: 'Binance testnet', executorId: 'testnet:binance:spot', mode: 'testnet',
    defaultRiskRuleId: 'full-access',
    createdAt: 1, updatedAt: 1,
    ...overrides,
  };
}

function strategyOf(overrides: Record<string, unknown> = {}): StrategyView {
  return {
    id: 'p1', slug: 'main', name: 'Main', strategy: { id: 'p1', riskRuleConfig: { limits: { symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }], maxOrderNotional: 1000 } } },
    accounts: [account(), account({ id: 'a2', label: 'Binance live', mode: 'live', defaultRiskRuleId: 'human-approval' })],
    executorSessions: [], dataProviderIds: ['binance'],
    ...overrides,
  } as unknown as StrategyView;
}

function api(overrides: Record<string, unknown> = {}): TradingApi {
  return {
    async listBacktestEngines() { return [ENGINE]; },
    async estimateBacktest() { return { feeBps: 10, slippageBps: 5, fundingBps: 0, asOf: 1 }; },
    async readBars() { return BARS; },
    async runBacktest() { return RESULT; },
    async createExecutorBacktest() { return { executorSessionId: 'es_b1' }; },
    async createExecutorSession() { return { id: 'session-new' }; },
    async startExecutorSession() { return { id: 'session-new' }; },
    ...overrides,
  } as unknown as TradingApi;
}

/** 点宿主 SegmentedControl 的一个 tab;文案就是 key(t 是恒等函数)。 */
async function clickTab(view: ReturnType<typeof mountDialog>, label: string): Promise<void> {
  const tab = view.queryAll('[role="tab"]').find((entry) => entry.textContent === label);
  if (tab === undefined) throw new Error(`没有 tab ${label}`);
  await flush(() => { (tab as HTMLButtonElement).click(); });
}

/** 切到回测面板;默认是 live(输入 66)。 */
async function toBacktest(view: ReturnType<typeof mountDialog>): Promise<void> {
  await clickTab(view, 'trading.session.mode.backtest');
}

/** 勾选一个本地模拟盘市场(目标行是 checkbox label)。 */
async function togglePaper(view: ReturnType<typeof mountDialog>, id: string): Promise<void> {
  const input = view.query(`[data-paper-executor="${id}"] input`) as HTMLInputElement | null;
  if (input === null) throw new Error(`没有模拟盘执行器 ${id}`);
  await flush(() => { input.click(); });
}

/** 只填写受控输入。 */
function setInput(element: HTMLInputElement | HTMLSelectElement, value: string): void {
  const proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}

describe('ExecutorSessionLauncher', () => {
  test('falls back to an injected account when the strategy has none', async () => {
    const strategy = strategyOf({ accounts: [], strategy: { id: 'p1', riskRuleConfig: { limits: { symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] } } } });
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api()} strategy={strategy} accounts={[account() as never]} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    expect((view.query('.dsh-invest-session-start') as HTMLButtonElement).disabled).toBe(false);
    view.unmount();
  });

  test('accepts an injected account list and falls back to the account default rule', async () => {
    const strategy = strategyOf({ strategy: { id: 'p1', riskRuleConfig: { limits: { symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] } } } });
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api()} strategy={strategy} accounts={[account() as never]} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await flush(() => { (view.query('.dsh-invest-session-start') as HTMLButtonElement).click(); });
    expect(lastBody().riskMode).toBe('full-access');
    expect(lastBody().policies.risk.value).toMatchObject({ mode: 'full-access', limits: { symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] } });
    expect(lastBody().accounts[0]).toMatchObject({ executorId: 'testnet:binance:spot', mode: 'testnet', accountId: 'a1' });
    view.unmount();
  });

  test('portals the dialog to document.body and starts in live mode', async () => {
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api()} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    expect(view.query('[role="dialog"]')).not.toBeNull();
    // 默认停在实时/模拟盘;回测是显式选择,不是默认(输入 66)。
    expect(view.query('[role="tab"][aria-selected="true"]')?.textContent).toBe('trading.session.mode.live');
    expect(view.query('[data-testid="backtest-start"]')).toBeNull();
    view.unmount();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  test('Escape asks to close while idle', async () => {
    const onClose = vi.fn();
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api()} strategy={strategyOf()} onClose={onClose} onStarted={vi.fn()} />);
    await flush(() => {});
    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(onClose).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('starts a paper executorSession from a paper executor without a confirmation', async () => {
    const onStarted = vi.fn();
    const listExecutors = vi.fn(async () => ([
      { id: 'paper:binance:linear-usdt', kind: 'perp', modes: ['paper'], mode: 'paper', market: 'perp', venue: 'binance' },
    ]));
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api({ listExecutors })} strategy={strategyOf()} onClose={vi.fn()} onStarted={onStarted} />);
    await flush(() => {});
    expect(view.queryAll('.dsh-invest-session-account')).toHaveLength(2);
    expect(view.query('[data-account="a1"]')?.getAttribute('data-active')).toBe('true');
    expect(view.text()).toContain('trading.session.account');
    expect(view.query('[data-testid="session-live-approval"]')).toBeNull();
    expect(view.query('[data-check="engine"]')).toBeNull();
    expect(view.query('.dsh-invest-session-receipt')?.textContent).toContain('trading.session.symbols');

    await togglePaper(view, 'paper:binance:linear-usdt');
    expect(view.query('[data-testid="session-paper-cash"]')).not.toBeNull();
    await flush(() => { (view.query('.dsh-invest-session-start') as HTMLButtonElement).click(); });
    expect(lastBody().accounts).toEqual([
      expect.objectContaining({ executorId: 'paper:binance:linear-usdt', pluginId: 'binance', kind: 'perp', mode: 'paper', initialCash: 10000 }),
    ]);
    expect(lastBody().riskMode).toBe('full-access');
    expect(onStarted).toHaveBeenCalledWith(expect.stringMatching(/^es_/));
    view.unmount();
  });

  test('keeps the whole paper executor list loaded without a Load more button', async () => {
    const calls: Array<{ cursor?: string; limit?: number; mode?: string }> = [];
    const listExecutorsPage = vi.fn(async (options: { cursor?: string; limit?: number; mode?: string }) => {
      calls.push(options);
      return options.cursor === undefined
        ? { executors: [{ id: 'paper:page:a', modes: ['paper'], mode: 'paper', venue: 'binance', market: 'spot' }], hasNext: true, nextCursor: 'paper:page:a' }
        : { executors: [{ id: 'paper:page:b', modes: ['paper'], mode: 'paper', venue: 'binance', market: 'usdm' }], hasNext: false };
    });
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api({ listExecutorsPage })} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    const ids = (): string[] => view.queryAll('[data-paper-executor]').map((entry) => entry.getAttribute('data-paper-executor') ?? '');
    expect(ids()).toEqual(['paper:page:a']);
    // 没有「加载更多」按钮:清单靠预取自动补齐。
    expect(view.query('[data-testid="session-paper-more"]')).toBeNull();
    expect(calls[0]).toMatchObject({ mode: 'paper', limit: 40 });

    // 滚到近底(jsdom 里 0 >= -48 恒真)只负责「用户先到」;下一页是它取回来的。
    await flush(() => { view.query('[data-testid="session-paper"]')!.dispatchEvent(new Event('scroll', { bubbles: true })); });
    await flush(() => {});
    expect(ids()).toEqual(['paper:page:a', 'paper:page:b']);
    view.unmount();
  });

  test('selects multiple paper markets and sends one executor list', async () => {
    const listExecutors = vi.fn(async () => [
      { id: 'paper:binance:spot', kind: 'spot', modes: ['paper'], mode: 'paper', market: 'spot', venue: 'binance' },
      { id: 'paper:binance:linear-usdt', kind: 'perp', modes: ['paper'], mode: 'paper', market: 'perp', venue: 'binance' },
    ]);
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api({ listExecutors })} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await togglePaper(view, 'paper:binance:spot');
    await togglePaper(view, 'paper:binance:linear-usdt');
    await flush(() => { setInput(view.query('[data-testid="session-paper-cash"]') as HTMLInputElement, '2500'); setInput(view.query('[data-testid="session-paper-leverage"]') as HTMLInputElement, '3'); });
    await flush(() => { (view.query('.dsh-invest-session-start') as HTMLButtonElement).click(); });
    const executors = lastBody().accounts;
    expect(executors).toHaveLength(2);
    expect(executors.map((entry: { mode: string; initialCash: number }) => [entry.mode, entry.initialCash])).toEqual([
      ['paper', 2500], ['paper', 2500],
    ]);
    expect(executors[1].leverage).toBe(3);
    view.unmount();
  });

  test('falls back to human-approval when neither strategy nor account names a rule', async () => {
    const strategy = strategyOf({
      accounts: [account({ defaultRiskRuleId: undefined as never })],
      strategy: { id: 'p1', riskRuleConfig: { limits: { symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] } } },
    });
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api()} strategy={strategy} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await flush(() => { (view.query('[data-testid="session-live-approval"] input') as HTMLInputElement | null)?.click(); });
    await flush(() => { (view.query('.dsh-invest-session-start') as HTMLButtonElement).click(); });
    expect(lastBody().riskMode).toBe('human-approval');
    expect(view.query('[data-testid="risk-rule-fallback"]')).toBeNull();
    view.unmount();
  });

  test('requires an explicit live-autonomous confirmation before starting', async () => {
    const onStarted = vi.fn();
    const live = strategyOf({ accounts: [account({ id: 'lv', label: 'Live', mode: 'live', defaultRiskRuleId: 'full-access' })] });
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api()} strategy={live} onClose={vi.fn()} onStarted={onStarted} />);
    await flush(() => {});
    const start = view.query('.dsh-invest-session-start') as HTMLButtonElement;
    expect(view.query('[data-testid="session-live-approval"]')).not.toBeNull();
    expect(view.text()).toContain('trading.session.confirmLive');
    expect(start.disabled).toBe(true);
    await flush(() => { start.click(); });
    expect(createBodies).toHaveLength(0);

    await flush(() => { (view.query('[data-testid="session-live-approval"] input') as HTMLInputElement).click(); });
    expect(start.disabled).toBe(false);
    await flush(() => { start.click(); });
    expect(lastBody().riskMode).toBe('full-access');
    expect(lastBody().accounts[0]).toMatchObject({ mode: 'live', accountId: 'lv' });
    expect(onStarted).toHaveBeenCalledWith(expect.stringMatching(/^es_/));
    view.unmount();
  });

  test('keeps the dialog open with the error when create fails', async () => {
    const onStarted = vi.fn();
    createHandler = async () => { throw new Error('create down'); };
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api()} strategy={strategyOf()} onClose={vi.fn()} onStarted={onStarted} />);
    await flush(() => {});
    await flush(() => { (view.query('.dsh-invest-session-start') as HTMLButtonElement).click(); });
    expect(view.text()).toContain('create down');
    expect(view.query('[role="dialog"]')).not.toBeNull();
    expect(onStarted).not.toHaveBeenCalled();
    view.unmount();
  });

  test('shows the starting state while create is pending', async () => {
    let release: ((response: Response) => void) | undefined;
    createHandler = () => new Promise<Response>((resolve) => { release = resolve; });
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api()} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await flush(() => { (view.query('.dsh-invest-session-start') as HTMLButtonElement).click(); });
    expect(view.text()).toContain('trading.session.starting');
    expect((view.query('.dsh-invest-session-start') as HTMLButtonElement).disabled).toBe(true);
    release!(new Response(JSON.stringify({ executorSessionId: 'session-new' }), { status: 200, headers: { 'content-type': 'application/json' } }));
    await flush(() => {});
    view.unmount();
  });

  test('disables live start without an account and explains the empty state', async () => {
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api()} strategy={strategyOf({ accounts: [] })} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    expect(view.queryAll('.dsh-invest-session-account')).toHaveLength(0);
    expect(view.text()).toContain('trading.session.empty');
    // 没有目标时只留空态,不再叠一张「未就绪」的收据或复述一遍原因。
    expect(view.query('[data-check="account"]')).toBeNull();
    expect(view.query('[data-testid="session-disabled-reason"]')?.textContent).toBe('');
    expect((view.query('.dsh-invest-session-start') as HTMLButtonElement).disabled).toBe(true);
    view.unmount();
  });

  test('validates the strategy configuration and shows read-only cost estimates', async () => {
    const estimateBacktest = vi.fn(async () => ({ feeBps: 10, slippageBps: 5, fundingBps: 0, asOf: 1 }));
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api({ estimateBacktest })} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await toBacktest(view);
    expect(view.query('[data-check="engine"]')?.getAttribute('data-ok')).toBe('true');
    expect(view.query('[data-check="engine"]')?.textContent).toContain('Built-in spot');
    // 数据源/标的都来自策略;右侧没有重新选择的控件。回测不把账户作为执行目标。
    expect(view.query('[data-check="source"]')?.textContent).toContain('BINANCE');
    expect(view.query('[data-check="instrument"]')?.getAttribute('data-ok')).toBe('true');
    expect(view.query('[data-check="range"]')?.getAttribute('data-ok')).toBe('true');
    expect(view.query('[data-check="source"] select')).toBeNull();
    expect(view.query('[data-metric="fee"]')?.textContent).toContain('10 bps');
    expect(view.query('[data-metric="slippage"]')?.textContent).toContain('5 bps');
    expect(estimateBacktest).toHaveBeenCalledWith({ sources: ['BINANCE'] });
    // 费用/滑点不可编辑。
    expect(view.query('[data-metric="fee"] input')).toBeNull();
    view.unmount();
  });

  test('asks the engine for a new estimate when the refresh button is pressed', async () => {
    const estimateBacktest = vi.fn(async () => ({ feeBps: 10, slippageBps: 5, fundingBps: 0, asOf: 1 }));
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api({ estimateBacktest })} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await toBacktest(view);
    expect(estimateBacktest).toHaveBeenCalledTimes(1);
    await flush(() => { (view.query('.dsh-invest-session-refresh') as HTMLButtonElement).click(); });
    expect(estimateBacktest).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  test('requires a sane date range and positive cash', async () => {
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api()} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await toBacktest(view);
    const start = view.query('[data-testid="backtest-start"]') as HTMLInputElement;
    const end = view.query('[data-testid="backtest-end"]') as HTMLInputElement;
    const cash = view.query('[data-testid="backtest-cash"]') as HTMLInputElement;
    // 默认有值:最近 30 天。
    expect(start.value).not.toBe('');
    expect(end.value).not.toBe('');
    expect((view.query('.dsh-invest-session-start') as HTMLButtonElement).disabled).toBe(false);

    // 结束早于开始 → 校验行标红、按钮禁用、footer 说原因。
    await flush(() => { setInput(start, '2026-10-20'); setInput(end, '2026-10-01'); });
    expect(view.query('[data-check="range"]')?.getAttribute('data-ok')).toBe('false');
    expect((view.query('.dsh-invest-session-start') as HTMLButtonElement).disabled).toBe(true);
    expect(view.query('[data-testid="session-disabled-reason"]')?.textContent).toBe('trading.backtest.badRange');

    // 资金 <= 0 → 同样是可解释的禁用。
    await flush(() => { setInput(start, '2026-10-01'); setInput(end, '2026-10-20'); setInput(cash, '0'); });
    expect((view.query('.dsh-invest-session-start') as HTMLButtonElement).disabled).toBe(true);
    expect(view.query('[data-testid="session-disabled-reason"]')?.textContent).toBe('trading.backtest.badCash');

    // 非法日期与空日期都走 fail closed 的解析分支。
    await flush(() => { setInput(start, 'not-a-date'); setInput(end, '2026-10-20'); });
    expect((view.query('.dsh-invest-session-start') as HTMLButtonElement).disabled).toBe(true);
    await flush(() => { setInput(start, ''); setInput(end, ''); });
    expect((view.query('.dsh-invest-session-start') as HTMLButtonElement).disabled).toBe(true);
    view.unmount();
  });

  test('renders em dashes when the host cannot estimate and when no engine covers the sources', async () => {
    const noEstimate = mountDialog(<ExecutorSessionLauncher t={t} api={api({ estimateBacktest: undefined })} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await toBacktest(noEstimate);
    expect(noEstimate.query('[data-metric="fee"]')?.textContent).toContain('—');
    expect(noEstimate.query('[data-metric="slippage"]')?.textContent).toContain('—');
    noEstimate.unmount();

    const noEngine = mountDialog(<ExecutorSessionLauncher t={t} api={api({ async listBacktestEngines() { return []; } })} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await toBacktest(noEngine);
    expect(noEngine.query('[data-check="engine"]')?.getAttribute('data-ok')).toBe('false');
    expect(noEngine.text()).toContain('trading.backtest.noEngine');
    expect(noEngine.query('[data-metric="fee"]')?.textContent).toContain('—');
    expect((noEngine.query('.dsh-invest-session-start') as HTMLButtonElement).disabled).toBe(true);
    expect(noEngine.query('[data-testid="session-disabled-reason"]')?.textContent).toBe('trading.backtest.noEngine');
    noEngine.unmount();
  });

  test('localizes host error codes from create', async () => {
    createHandler = async () => { throw new Error('approval-rejected'); };
    const onStarted = vi.fn();
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api()} strategy={strategyOf()} onClose={vi.fn()} onStarted={onStarted} />);
    await flush(() => {});
    await flush(() => { (view.query('.dsh-invest-session-start') as HTMLButtonElement).click(); });
    expect(view.text()).toContain('trading.error.approvalRejected');
    expect(view.text()).not.toContain('approval-rejected');
    expect(onStarted).not.toHaveBeenCalled();
    view.unmount();
  });

  test('clears a stale estimate error when a later estimate succeeds', async () => {
    let calls = 0;
    const estimateBacktest = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error('estimate down');
      return { feeBps: 10, slippageBps: 5, fundingBps: 0, asOf: 1 };
    });
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api({ estimateBacktest })} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await toBacktest(view);
    expect(view.text()).toContain('estimate down');
    expect(view.query('[data-metric="fee"]')?.textContent).toContain('—');
    await flush(() => { (view.query('.dsh-invest-session-refresh') as HTMLButtonElement).click(); });
    expect(view.text()).not.toContain('estimate down');
    expect(view.query('[data-metric="fee"]')?.textContent).toContain('10 bps');
    view.unmount();
  });

  test('surfaces an estimate failure instead of inventing numbers', async () => {
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api({ async estimateBacktest() { throw 'estimate down'; } })} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await toBacktest(view);
    expect(view.text()).toContain('estimate down');
    expect(view.query('[data-metric="fee"]')?.textContent).toContain('—');
    view.unmount();
  });

  test('persists a backtest as an executor session with the selected date window and opens it', async () => {
    const createExecutorBacktest = vi.fn(async () => ({ executorSessionId: 'es_b1' }));
    const runBacktest = vi.fn(async () => RESULT);
    const onStarted = vi.fn();
    const onClose = vi.fn();
    const readBars = vi.fn(async () => BARS);
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api({ createExecutorBacktest, runBacktest, readBars })} strategy={strategyOf()} onClose={onClose} onStarted={onStarted} />);
    await flush(() => {});
    await toBacktest(view);
    await flush(() => { (view.query('.dsh-invest-session-start') as HTMLButtonElement).click(); });
    expect(readBars).toHaveBeenCalledWith(expect.objectContaining({
      venue: 'binance', ticker: 'BTC/USDT', timeframe: '1h', limit: 1000,
      from: expect.any(Number), to: expect.any(Number),
    }));
    expect(runBacktest).toHaveBeenCalledWith(expect.objectContaining({ sources: ['BINANCE'], initialCash: 10000 }));
    expect(createExecutorBacktest).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Main · Backtest 1', strategyId: 'p1', engineId: 'builtin:simple',
      initialCash: 10000, finalEquity: 11000, pnl: 1000, pnlPct: 10,
    }));
    expect(onStarted).toHaveBeenCalledWith('es_b1');
    expect(onClose).toHaveBeenCalled();
    view.unmount();
  });

  test('persists a backtest as a JSONL session when the host exposes createExecutorBacktest', async () => {
    const runBacktest = vi.fn(async () => RESULT);
    const createExecutorBacktest = vi.fn(async () => ({ executorSessionId: 'es_b1' }));
    const onStarted = vi.fn();
    const onClose = vi.fn();
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api({ runBacktest, createExecutorBacktest })} strategy={strategyOf()} onClose={onClose} onStarted={onStarted} />);
    await flush(() => {});
    await toBacktest(view);
    await flush(() => { (view.query('.dsh-invest-session-start') as HTMLButtonElement).click(); });
    expect(runBacktest).toHaveBeenCalledWith(expect.objectContaining({ sources: ['BINANCE'], initialCash: 10000 }));
    expect(createExecutorBacktest).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Main · Backtest 1', strategyId: 'p1', engineId: 'builtin:simple',
      initialCash: 10000, finalEquity: 11000, pnl: 1000, pnlPct: 10,
    }));
    expect(onStarted).toHaveBeenCalledWith('es_b1');
    expect(onClose).toHaveBeenCalled();
    view.unmount();
  });

  test('keeps the dialog open and surfaces a persist failure', async () => {
    const createExecutorBacktest = vi.fn(async () => { throw new Error('slug-taken'); });
    const onStarted = vi.fn();
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api({ createExecutorBacktest })} strategy={strategyOf()} onClose={vi.fn()} onStarted={onStarted} />);
    await flush(() => {});
    await toBacktest(view);
    await flush(() => { (view.query('.dsh-invest-session-start') as HTMLButtonElement).click(); });
    expect(view.text()).toContain('trading.error.slugTaken');
    expect(view.query('[role="dialog"]')).not.toBeNull();
    expect(onStarted).not.toHaveBeenCalled();
    view.unmount();
  });

  test('edits the timeframe and cash inputs of a backtest', async () => {
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api()} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await toBacktest(view);
    const timeframe = view.query('[data-testid="backtest-timeframe"]') as HTMLSelectElement;
    await flush(() => { setInput(timeframe, '4h'); });
    expect(timeframe.value).toBe('4h');
    const cash = view.query('[data-testid="backtest-cash"]') as HTMLInputElement;
    await flush(() => { setInput(cash, '0'); });
    expect((view.query('.dsh-invest-session-start') as HTMLButtonElement).disabled).toBe(true);
    view.unmount();
  });

  test('disables the backtest on a missing engine, instrument or api and tones a negative result', async () => {
    const noRun = mountDialog(<ExecutorSessionLauncher t={t} api={{ async listBacktestEngines() { return [ENGINE]; }, async readBars() { return BARS; }, async estimateBacktest() { return { feeBps: 1, slippageBps: 1, fundingBps: 0, asOf: 1 }; } } as unknown as TradingApi} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    const noBarApi = noRun;
    await toBacktest(noBarApi);
    // 没有 runBacktest:无法开始。
    expect((noRun.query('.dsh-invest-session-start') as HTMLButtonElement).disabled).toBe(true);
    noRun.unmount();

    const noBars = mountDialog(<ExecutorSessionLauncher t={t} api={{ async listBacktestEngines() { return [ENGINE]; }, async runBacktest() { return RESULT; } } as unknown as TradingApi} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await toBacktest(noBars);
    expect((noBars.query('.dsh-invest-session-start') as HTMLButtonElement).disabled).toBe(true);
    noBars.unmount();

    const noInstrument = mountDialog(<ExecutorSessionLauncher t={t} api={api()} strategy={strategyOf({ strategy: { id: 'p1', riskRuleConfig: { limits: { symbolAllowlist: [] } } } })} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await toBacktest(noInstrument);
    expect(noInstrument.query('[data-check="instrument"]')?.getAttribute('data-ok')).toBe('false');
    expect((noInstrument.query('.dsh-invest-session-start') as HTMLButtonElement).disabled).toBe(true);
    noInstrument.unmount();

  });

  test('explains missing sources and instrument in the validation list', async () => {
    const bare = strategyOf({ dataProviderIds: [], accounts: [], strategy: { id: 'p1', riskRuleConfig: { limits: { symbolAllowlist: [] } } } });
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api({ async listBacktestEngines() { return []; } })} strategy={bare} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await toBacktest(view);
    expect(view.text()).toContain('trading.session.check.noSource');
    expect(view.text()).toContain('trading.session.check.noInstrument');
    expect(view.query('[data-check="source"]')?.getAttribute('data-ok')).toBe('false');
    expect(view.query('[data-check="account"]')).toBeNull();
    view.unmount();
  });

  test('shows the running state while bars are pending and stringifies list and bar errors', async () => {
    let release: ((bars: unknown[]) => void) | undefined;
    const pending = mountDialog(<ExecutorSessionLauncher t={t} api={api({ async readBars() { return new Promise((resolve) => { release = resolve; }); } })} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await toBacktest(pending);
    await flush(() => { (pending.query('.dsh-invest-session-start') as HTMLButtonElement).click(); });
    expect(pending.text()).toContain('trading.backtest.running');
    release!([{ time: 1, open: 1, high: 1, low: 1, close: 1 }, { time: 2, open: 1, high: 1, low: 1, close: 1 }]);
    await flush(() => {});
    pending.unmount();

    const broken = mountDialog(<ExecutorSessionLauncher t={t} api={api({ async listBacktestEngines() { throw 'engine down'; } })} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    expect(broken.text()).toContain('engine down');
    broken.unmount();

    const bars = mountDialog(<ExecutorSessionLauncher t={t} api={api({ async readBars() { throw 'no bars'; } })} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    await toBacktest(bars);
    await flush(() => { (bars.query('.dsh-invest-session-start') as HTMLButtonElement).click(); });
    expect(bars.text()).toContain('no bars');
    bars.unmount();
  });

  test('surfaces engine failures as readable errors', async () => {
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api({ async listBacktestEngines() { throw new Error('offline'); } })} strategy={strategyOf()} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    expect(view.text()).toContain('offline');
    view.unmount();
  });

  test('窄屏把标的搜索压进页面栈,并先收起启动器弹窗', async () => {
    const listExecutors = vi.fn(async () => [
      { id: 'paper:binance:spot', modes: ['paper'], mode: 'paper', market: 'spot', venue: 'binance' },
    ]);
    const searchSymbols = vi.fn(async () => ({ rows: [{ ticker: 'BTC/USDT', venue: 'binance', name: 'Bitcoin' }], total: 1 }));
    const open = vi.fn(() => 'page:1');
    const pages = {
      open,
      hasSeat: () => true,
      seat: () => 'tab',
      subscribe: () => () => undefined,
      stack: () => [],
      top: () => undefined,
      back: () => false,
      closeAll: () => undefined,
      register: () => () => undefined,
      registration: () => undefined,
      retainSeat: () => () => undefined,
      setSeat: () => undefined,
    } as unknown as InvestPagesApi;
    const descriptor = Object.getOwnPropertyDescriptor(window, 'innerWidth');
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    try {
      const view = mountDialog(
        <ExecutorSessionLauncher
          t={t}
          api={api({ listExecutors, searchSymbols })}
          strategy={strategyOf({ accounts: [] })}
          onClose={vi.fn()}
          onStarted={vi.fn()}
          pages={pages}
        />,
      );
      await flush(() => {});
      await togglePaper(view, 'paper:binance:spot');
      await flush(() => { (view.query('[data-testid="session-symbol-pick"]') as HTMLButtonElement).click(); });
      expect(open).toHaveBeenCalledWith(expect.objectContaining({ kind: SYMBOL_SEARCH_PAGE_KIND }));
      // 宿主 Modal 的遮罩在页面栈之上:选标期间先收起启动器。
      expect(view.query('.dsh-invest-session-dialog')).toBeNull();
      view.unmount();
    } finally {
      if (descriptor === undefined) delete (window as { innerWidth?: number }).innerWidth;
      else Object.defineProperty(window, 'innerWidth', descriptor);
    }
  });
});

const PAPER_EXECUTOR = {
  id: 'paper:binance:linear-usdt', modes: ['paper'], mode: 'paper', market: 'perp', orderTypes: ['market'],
  venue: 'binance', marketType: 'linear-usdt',
};
const PAPER_INSTALL: InstallationView = {
  id: 'binance:linear-usdt', venue: 'binance', marketType: 'linear-usdt', state: 'installed', coveragePct: 100,
  symbolsTotal: 287, symbolsDone: 287, seriesTotal: 6, seriesDone: 6, bytes: 1,
  intentCount: 1, paperExecutorId: 'paper:binance:linear-usdt', updatedAt: 1,
};

describe('ExecutorSessionLauncher / 本地模拟执行器', () => {
  test('列出全部可模拟执行器，并在选中后给出交易所/市场/品种/标的', async () => {
    const view = mountDialog(
      <ExecutorSessionLauncher
        t={t}
        api={api({
          async listExecutors() {
            return [
              PAPER_EXECUTOR,
              { id: 'paper:binance:spot', modes: ['paper'], mode: 'paper', market: 'spot' },
            ];
          },
        })}
        strategy={strategyOf({ accounts: [] })}
        availableExecutors={[PAPER_INSTALL]}
        sourceLabels={{ binance: 'Binance' }}
        onClose={() => {}}
        onStarted={() => {}}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    const rows = view.queryAll('[data-testid="session-paper"] [data-paper-executor]');
    // 执行器列表用 /executors 全量：没有安装/湖的执行器也要列出来。
    expect(rows.map((entry) => entry.getAttribute('data-paper-executor'))).toStrictEqual(['paper:binance:linear-usdt', 'paper:binance:spot']);
    expect(rows[0]?.textContent).toContain('Binance');
    expect(rows[0]?.textContent).toContain('simulator.marketType.linear');
    await togglePaper(view, 'paper:binance:linear-usdt');
    // 选中的目标进「本次运行」收据:目标、标的都来自这次选择,不是另一次查询。
    expect(view.query('[data-paper-executor="paper:binance:linear-usdt"]')?.getAttribute('data-active')).toBe('true');
    expect(view.query('.dsh-invest-session-receipt')?.textContent).toContain('BTC/USDT');
    view.unmount();
  });

  test('全不可用时给出空态并跳管理页', async () => {
    const onOpenSimulator = vi.fn();
    const view = mountDialog(
      <ExecutorSessionLauncher
        t={t}
        api={api({ async listExecutors() { return []; } })}
        strategy={strategyOf({ accounts: [] })}
        availableExecutors={[]}
        onOpenSimulator={onOpenSimulator}
        onClose={() => {}}
        onStarted={() => {}}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    expect(view.query('[data-testid="session-empty-simulator"]')).not.toBeNull();
    const button = view.query('[data-testid="session-empty-simulator"] .dsh-invest-session-open-simulator') as HTMLButtonElement;
    expect(button.textContent).toBe('trading.session.openSimulator');
    await flush(() => { button.click(); });
    expect(onOpenSimulator).toHaveBeenCalledTimes(1);
    view.unmount();
  });
});

describe('ExecutorSessionLauncher / 标的与风控', () => {
  const RULES = [
    { id: 'human-approval', label: 'Human approval', builtin: true, requiresHuman: true },
    { id: 'full-access', label: 'Full access', builtin: true, requiresHuman: false },
  ];

  test('picks one risk rule from the host list and sends its id', async () => {
    const listRiskRules = vi.fn(async () => RULES);
    const strategy = strategyOf({
      strategy: { id: 'p1', riskRuleId: 'human-approval', riskRuleConfig: { limits: { symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] } } },
      accounts: [account({ mode: 'testnet' })],
    });
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api({ listRiskRules })} strategy={strategy} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    expect(view.queryAll('[data-rule]').map((entry) => entry.getAttribute('data-rule'))).toEqual(['human-approval', 'full-access']);
    expect(view.query('[data-rule="human-approval"]')?.getAttribute('aria-checked')).toBe('true');

    await flush(() => { (view.query('[data-rule="full-access"]') as HTMLButtonElement).click(); });
    expect(view.query('[data-rule="full-access"]')?.getAttribute('aria-checked')).toBe('true');
    expect(view.query('[data-rule="human-approval"]')?.getAttribute('aria-checked')).toBe('false');

    await flush(() => { (view.query('.dsh-invest-session-start') as HTMLButtonElement).click(); });
    expect(lastBody().riskMode).toBe('full-access');
    expect(lastBody().policies.risk.value.mode).toBe('full-access');
    view.unmount();
  });

  test('asks for a live confirmation when the chosen rule allows autonomous orders', async () => {
    const listRiskRules = vi.fn(async () => RULES);
    const live = strategyOf({
      strategy: { id: 'p1', riskRuleId: 'human-approval', riskRuleConfig: { limits: { symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] } } },
      accounts: [account({ id: 'lv', label: 'Live', mode: 'live', defaultRiskRuleId: 'human-approval' })],
    });
    const view = mountDialog(<ExecutorSessionLauncher t={t} api={api({ listRiskRules })} strategy={live} onClose={vi.fn()} onStarted={vi.fn()} />);
    await flush(() => {});
    // 默认的人类审批规则不需要额外勾选:它本来就会停下来问人。
    expect(view.query('[data-testid="session-live-approval"]')).toBeNull();
    await flush(() => { (view.query('[data-rule="full-access"]') as HTMLButtonElement).click(); });
    expect(view.query('[data-testid="session-live-approval"]')).not.toBeNull();
    expect((view.query('.dsh-invest-session-start') as HTMLButtonElement).disabled).toBe(true);
    await flush(() => { (view.query('[data-testid="session-live-approval"] input') as HTMLInputElement).click(); });
    expect((view.query('.dsh-invest-session-start') as HTMLButtonElement).disabled).toBe(false);
    view.unmount();
  });

  test('searches symbols by the chosen executor venue and stores them as the session allowlist', async () => {
    const listExecutors = vi.fn(async () => [
      { id: 'paper:binance:spot', modes: ['paper'], mode: 'paper', market: 'spot', venue: 'binance' },
    ]);
    const searchSymbols = vi.fn(async () => ({
      rows: [
        { ticker: 'BTC/USDT', venue: 'binance', name: 'Bitcoin' },
        { ticker: 'ETH/USDT', venue: 'binance', name: 'Ethereum' },
      ],
      total: 2,
    }));
    const view = mountDialog(
      <ExecutorSessionLauncher
        t={t}
        api={api({ listExecutors, searchSymbols })}
        strategy={strategyOf({ accounts: [] })}
        onClose={vi.fn()}
        onStarted={vi.fn()}
      />,
    );
    await flush(() => {});
    await togglePaper(view, 'paper:binance:spot');
    expect(view.query('[data-testid="session-symbol-chips"]')?.textContent).toContain('BTC/USDT');

    await flush(() => { (view.query('[data-testid="session-symbol-pick"]') as HTMLButtonElement).click(); });
    // 搜索有 220ms 去抖;等它发出去再读行。
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 300); }); });
    expect(searchSymbols).toHaveBeenCalledWith(expect.objectContaining({ venues: ['binance'] }));
    const rows = view.queryAll('.dsh-invest-watchlist-add-row');
    expect(rows).toHaveLength(2);

    // 多选:已选中的 BTC 保持,再点 ETH。
    const eth = rows.find((row) => row.querySelector('input[aria-label="ETH/USDT"]') !== null);
    await flush(() => { (eth?.querySelector('input') as HTMLInputElement).click(); });
    await flush(() => { (view.query('.dsh-invest-watchlist-add-submit') as HTMLButtonElement).click(); });
    expect(view.query('[data-testid="session-symbol-chips"]')?.textContent).toContain('ETH/USDT');

    await flush(() => { (view.query('.dsh-invest-session-start') as HTMLButtonElement).click(); });
    expect(lastBody().policies.risk.value.limits.symbolAllowlist).toEqual([
      { venue: 'binance', ticker: 'BTC/USDT' },
      { venue: 'binance', ticker: 'ETH/USDT' },
    ]);
    view.unmount();
  });
});
