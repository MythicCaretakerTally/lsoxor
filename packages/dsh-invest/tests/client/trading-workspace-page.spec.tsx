// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { TradingWorkspacePage, refreshesTradingPage } from '../../src/client/components/trading-workspace-page.tsx';
import type { TradingApi } from '../../src/client/trading-api.ts';
import type { InvestDataApi } from '../../src/client/data-api.ts';
import type { ExecutorSession } from '../../src/shared/trading/index.ts';
import type { ExecutorSessionSummaryView } from 'dsh-invest-executor-api';
import { DEFAULT_SETTINGS } from '../../src/shared/settings.ts';
import type { SettingsApi } from '../../src/client/settings-api.ts';
import { flush, mount } from './helpers/kit.ts';
import { setRequestWorkspace, setSessionId } from '../../src/client/session.ts';
import { resetSourcesStore } from '../../src/client/sources-store.ts';
import { createPages, type InvestPagesApi } from '../../src/client/invest/pages.ts';
import { EXECUTOR_SESSION_PAGE, type ExecutorSessionPageParams } from '../../src/client/pages/executor-session-page.tsx';

const t = (key: string, params?: Record<string, string | number>): string => params === undefined ? key : `${key}:${String(params['count'])}:${String(params['executorSessions'])}`;
// 弹窗拿策略的标的白名单当默认值；空清单会让「开始」按设计停用（要先选标的）。
const strategy = {
  id: 'main', slug: 'main', name: 'Main', createdAt: 1, updatedAt: 10,
  riskRuleConfig: { limits: { symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] } },
};
const executorSession = (overrides: Partial<ExecutorSession> = {}): ExecutorSession => ({
  id: 'r1', slug: 'r1', name: 'Executor Session 1', strategyId: 'main',
  execution: { kind: 'paper', accounts: [{ accountId: 'a1', executorId: 'paper:binance:spot', initialCash: 1000 }] },
  sessionId: '', status: 'running', riskRuleId: 'full-access',  createdAt: 2, ...overrides,
} as ExecutorSession);

function summaryOf(session: ExecutorSession): ExecutorSessionSummaryView {
  return {
    executorSessionId: session.id,
    createdAt: session.createdAt,
    lastSeq: 0,
    ...(session.name === session.id ? {} : { title: session.name }),
    ...(session.status === undefined ? {} : { status: session.status }),
    ...(session.strategyId === undefined || session.strategyId === '' ? {} : { strategyId: session.strategyId }),
    ...(session.riskRuleId === undefined ? {} : { riskRuleId: session.riskRuleId }),
    mode: session.execution.kind === 'backtest' || session.execution.kind === 'paper' || session.execution.kind === 'testnet'
      ? session.execution.kind
      : 'live',
  };
}

function api(executorSessions: readonly ExecutorSession[] = [executorSession(), executorSession({ id: 'r2', slug: 'r2', name: 'Executor Session 2', createdAt: 3 })]): TradingApi {
  const state = {
    accounts: { revision: 1, items: [{ id: 'a1', label: 'Binance testnet', executorId: 'testnet:binance:spot', mode: 'testnet', limits: {}, defaultRiskRuleId: 'full-access',  createdAt: 1, updatedAt: 1 }] },
    strategies: { revision: 1, items: [strategy] },
    executorSessions,
    sessionSummaries: executorSessions.map(summaryOf),
  };
  return {
    async readState() { return state as never; },
    async listRiskRules() { return []; },
    async accountPositions() { return []; },
    async accountSummary() { return { cash: 1, positionsValue: 0, equity: 1, pnl: 0, dayPnl: 0 }; },
    async readExecutorSessionReport() { return {}; },
    async readExecutorSessionJournal() { return { records: [], lastSeq: 0, badTail: false }; },
    async listTriggers() { return []; },
    async listTriggerStates() { return []; },
    async openOrders() { return []; },
    // 管理页用它补「从未下载过」的执行器行。
    async listExecutors() { return []; },
  } as unknown as TradingApi;
}

/* 免责确认记在 sessionStorage,弹层 portal 在 body:两条都要在用例之间清掉。 */
afterEach(() => { document.body.innerHTML = ''; sessionStorage.clear(); localStorage.clear(); setSessionId(undefined); setRequestWorkspace(undefined); resetSourcesStore(); vi.unstubAllGlobals(); });

const jsonResponse = (body: unknown): Response => ({ ok: true, json: async () => body } as unknown as Response);
/** 「上次停在哪」的存储键：与核心一致 —— 工作区 + agent session。 */
const viewKey = (workspace: string, sessionId: string): string => `dsh-invest:workspace-view:${workspace}\u0000${sessionId}`;
/* 页面不再读 `/executor-sessions`：会话行随 `/trading/state` 下发。 */
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) } as unknown as Response)));
});

/** 走一次会话级免责门:勾选并确认。 */
async function passDisclaimer(): Promise<void> {
  await flush(() => { (document.body.querySelector('[data-testid="disclaimer-ack"]') as HTMLInputElement).click(); });
  await flush(() => { (document.body.querySelector('[data-testid="disclaimer-confirm"]') as HTMLButtonElement).click(); });
}

/** 页面栈替身：执行会话整页只需要一个可识别的 entry。 */
function pagesWithSession(): InvestPagesApi {
  const pages = createPages();
  pages.register({ kind: EXECUTOR_SESSION_PAGE, component: () => null });
  return pages;
}

describe('TradingWorkspacePage', () => {
  test('does not read the executor inventory until the simulator page opens', async () => {
    /*
     * /trading/executors 要遍历行情湖的整张 series 表，冷启动可到秒级。
     * 策略页挂载时读它，会和 /trading/state 抢同一个同步事件循环 —— 表现就是
     * 「正在读取交易状态…」长时间不动。管理页才是它的消费者，所以挂载时不该发。
     */
    const client = api();
    const listExecutors = vi.spyOn(client, 'listExecutors');
    const view = mount(<TradingWorkspacePage t={t} api={client} />);
    await flush(() => {});
    expect(listExecutors).not.toHaveBeenCalled();
    view.unmount();
  });

  test('会话列表推送一到就重读状态,不再按秒轮询', async () => {
    vi.useFakeTimers();
    try {
      setRequestWorkspace('/Users/you/project');
      const client = api();
      const readState = vi.spyOn(client, 'readState');
      let push: ((event: { readonly data: unknown; readonly asOf: number }) => void) | undefined;
      const data = {
        subscribe: (
          _dataset: string,
          _params: unknown,
          onData: (event: { readonly data: unknown; readonly asOf: number }) => void,
        ) => {
          push = onData;
          return () => undefined;
        },
        refresh: () => undefined,
        peek: () => undefined,
        status: () => 'live',
        scene: {},
      } as unknown as InvestDataApi;
      const view = mount(<TradingWorkspacePage t={t} api={client} data={data} />);
      await flush(() => {});
      expect(readState).toHaveBeenCalledTimes(1);
      // 时间过去不会重读:没有定时器了。
      await flush(() => { vi.advanceTimersByTime(10_000); });
      expect(readState).toHaveBeenCalledTimes(1);

      const rows = [{ executorSessionId: 'r9', status: 'running', createdAt: 9 }];
      // 首帧只落列表;挂载时的读已经覆盖了状态。
      await flush(() => { push!({ data: rows, asOf: 1 }); });
      expect(readState).toHaveBeenCalledTimes(1);
      // 行变了 → 重读一次。
      await flush(() => { push!({ data: [rows[0], { executorSessionId: 'r10', status: 'stopped', createdAt: 10 }], asOf: 2 }); });
      expect(readState).toHaveBeenCalledTimes(2);
      // 同一份列表再来一帧（只改了 lastSeq 之类）不重读。
      await flush(() => { push!({ data: [rows[0], { executorSessionId: 'r10', status: 'stopped', createdAt: 10 }], asOf: 3 }); });
      expect(readState).toHaveBeenCalledTimes(2);
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  test('工作区未解析时用状态里的会话行，不订可能回空帧的 dataset', async () => {
    setSessionId('session-a');
    setRequestWorkspace(undefined);
    const subscribe = vi.fn(() => () => undefined);
    const data = {
      subscribe,
      refresh: () => undefined,
      peek: () => undefined,
      status: () => 'live',
      scene: {},
    } as unknown as InvestDataApi;
    const view = mount(<TradingWorkspacePage t={t} api={api()} data={data} />);
    await flush(() => {});
    expect(subscribe).not.toHaveBeenCalled();
    await flush(() => { (view.query('[data-testid="strategy-open-main"]') as HTMLButtonElement).click(); });
    await flush(() => {});
    // 会话行随 `/trading/state` 到了；没有工作区也不能显示成空。
    expect(view.query('[data-testid="detail-session-r1"]')).not.toBeNull();
    const fetchMock = globalThis.fetch as unknown as { mock: { calls: unknown[][] } };
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/dsh-invest/executor-sessions'))).toBe(false);
    view.unmount();
    setSessionId(undefined);
  });

  test('retries an empty first projection instead of showing an empty list', async () => {
    vi.useFakeTimers();
    try {
      const client = api();
      const full = await client.readState();
      let calls = 0;
      const readState = vi.fn(async () => {
        calls += 1;
        return calls === 1
          ? { ...full, strategies: { ...full.strategies, items: [] } }
          : full;
      });
      (client as unknown as { readState: typeof readState }).readState = readState;
      const view = mount(<TradingWorkspacePage t={t} api={client} />);
      await flush(() => {});
      expect(readState).toHaveBeenCalledTimes(1);
      // 第一次空投影不落成「没有策略」;150ms 后自动重试。
      expect(view.query('[data-testid="strategy-row-main"]')).toBeNull();
      await flush(() => { vi.advanceTimersByTime(150); });
      expect(readState).toHaveBeenCalledTimes(2);
      expect(view.query('[data-testid="strategy-row-main"]')).not.toBeNull();
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  test('coalesces concurrent loads for the same session', async () => {
    const client = api();
    const state = await client.readState();
    let release: (() => void) | undefined;
    const readState = vi.fn(() => new Promise<Awaited<ReturnType<typeof client.readState>>>((resolve) => {
      release = () => { resolve(state); };
    }));
    (client as unknown as { readState: typeof readState }).readState = readState;
    const view = mount(<TradingWorkspacePage t={t} api={client} />);
    await flush(() => {});
    expect(readState).toHaveBeenCalledTimes(1);
    // 打开 tab / 窗口 focus 同时触发:同身份的请求合并,不会打第二枪。
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('focus'));
    await flush(() => {});
    expect(readState).toHaveBeenCalledTimes(1);
    await flush(() => { release?.(); });
    view.unmount();
  });

  test('reloads when the workspace arrives after the first mount', async () => {
    const client = api();
    const readState = vi.spyOn(client, 'readState');
    const view = mount(<TradingWorkspacePage t={t} api={client} />);
    await flush(() => {});
    expect(readState).toHaveBeenCalledTimes(1);
    await flush(() => { setRequestWorkspace('/Users/you/project'); });
    expect(readState).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  test('reloads when the session id arrives after the first mount', async () => {
    setSessionId(undefined);
    const client = api();
    const readState = vi.spyOn(client, 'readState');
    const view = mount(<TradingWorkspacePage t={t} api={client} />);
    await flush(() => {});
    expect(readState).toHaveBeenCalledTimes(1);
    // tab 正文晚到的会话 id:第一次没带会话头,不能把那份空结果当成答案。
    await flush(() => { setSessionId('session-a'); });
    expect(readState).toHaveBeenCalledTimes(2);
    view.unmount();
    setSessionId(undefined);
  });

  test('restores the strategy/executorSession path when the tab remounts', async () => {
    setSessionId('session-a');
    setRequestWorkspace('/Users/you/project');
    const firstPages = pagesWithSession();
    const first = mount(<TradingWorkspacePage t={t} api={api()} pages={firstPages} />);
    await flush(() => {});
    await flush(() => { (first.query('[data-testid="strategy-open-main"]') as HTMLButtonElement).click(); });
    await flush(() => { (first.query('[data-testid="detail-session-r1"]') as HTMLButtonElement).click(); });
    expect(firstPages.stack().some((entry) => entry.kind === EXECUTOR_SESSION_PAGE)).toBe(true);
    first.unmount();

    // 侧栏 tab 被关掉再打开:同一个会话应回到 Executor Session 整页,而不是列表。
    const secondPages = pagesWithSession();
    const second = mount(<TradingWorkspacePage t={t} api={api()} pages={secondPages} />);
    await flush(() => {});
    await flush(() => {});
    expect(secondPages.stack().some((entry) => entry.kind === EXECUTOR_SESSION_PAGE)).toBe(true);
    second.unmount();
    setSessionId(undefined);
  });

  test('restores a saved executorSession page once the state brings its session row', async () => {
    /*
     * 保存的 session 路径可能先于状态到达：第一拍 state 还没回来，不能判「不存在」
     * 把整页退掉；状态带着这条会话的摘要回来之后，整页必须还在。
     */
    setSessionId('session-a');
    setRequestWorkspace('/Users/you/project');
    localStorage.setItem(viewKey('/Users/you/project', 'session-a'), JSON.stringify({ kind: 'session', strategyId: 'main', executorSessionId: 'j1' }));
    const client = api();
    const full = await client.readState();
    let release: ((value: Awaited<ReturnType<typeof client.readState>>) => void) | undefined;
    (client as unknown as { readState: () => Promise<unknown> }).readState = () => new Promise((resolve) => { release = resolve as never; });
    const pages = createPages();
    pages.register({ kind: EXECUTOR_SESSION_PAGE, component: () => null });
    const view = mount(<TradingWorkspacePage t={t} api={client} pages={pages} />);
    await flush(() => {});
    const page = (): boolean => pages.stack().some((entry) => (entry.params as { executorSessionId?: string }).executorSessionId === 'j1');
    expect(page()).toBe(true);
    await flush(() => {
      release?.({
        ...full,
        sessionSummaries: [{ executorSessionId: 'j1', status: 'running', createdAt: 1, lastSeq: 0, title: 'JSONL 1', strategyId: 'main' }],
      });
    });
    expect(page()).toBe(true);
    view.unmount();
    setSessionId(undefined);
  });

  test('loads the simulator executor list page by page', async () => {
    const client = api();
    const calls: Array<{ cursor?: string; limit?: number }> = [];
    (client as unknown as { listExecutorsPage: (options: { cursor?: string; limit?: number }) => Promise<unknown> }).listExecutorsPage = vi.fn(async (options) => {
      calls.push(options);
      if (options.cursor === undefined) {
        return { executors: [{ id: 'paper:bench:0', modes: ['paper'], venue: 'bench', marketType: 'spot' }], hasNext: true, nextCursor: 'paper:bench:0' };
      }
      return { executors: [{ id: 'paper:bench:1', modes: ['paper'], venue: 'bench', marketType: 'spot' }], hasNext: false };
    });
    const view = mount(<TradingWorkspacePage t={t} api={client} />);
    await flush(() => {});
    await flush(() => { (view.query('[data-testid="trading-downloads"]') as HTMLButtonElement).click(); });
    await flush(() => {});
    expect(calls[0]).toMatchObject({ limit: 200 });
    const more = view.query('[data-testid="simulator-more"]') as HTMLButtonElement | null;
    expect(more).not.toBeNull();
    await flush(() => { more!.click(); });
    await flush(() => {});
    expect(calls[1]).toMatchObject({ cursor: 'paper:bench:0', limit: 200 });
    expect(view.query('[data-testid="simulator-more"]')).toBeNull();
    view.unmount();
  });

  test('shows a skeleton (not a bare loading line) while the first state is loading', async () => {
    const client = api();
    const full = await client.readState();
    let release: ((value: Awaited<ReturnType<typeof client.readState>>) => void) | undefined;
    (client as unknown as { readState: () => Promise<unknown> }).readState = () => new Promise((resolve) => { release = resolve as never; });
    const view = mount(<TradingWorkspacePage t={t} api={client} />);
    await flush(() => {});
    expect(view.query('[data-testid="trading-skeleton"]')).not.toBeNull();
    // 骨架条在浅色主题里几乎看不见，必须同时有一句可见的「正在读取」。
    expect(view.query('[data-testid="trading-skeleton"]')?.textContent).toContain('trading.loading');
    await flush(() => { release?.(full); });
    expect(view.query('[data-testid="trading-skeleton"]')).toBeNull();
    expect(view.query('[data-testid="strategy-row-main"]')).not.toBeNull();
    view.unmount();
  });

  test('stops the empty-projection retry after a 2s budget', async () => {
    vi.useFakeTimers();
    try {
      const client = api();
      const full = await client.readState();
      const readState = vi.fn(async () => ({ ...full, strategies: { ...full.strategies, items: [] } }));
      (client as unknown as { readState: typeof readState }).readState = readState;
      const view = mount(<TradingWorkspacePage t={t} api={client} />);
      await flush(() => {});
      await flush(() => { vi.advanceTimersByTime(6_000); });
      // 旧实现会退避 20 次（18s）；预算到了就落成可交互空列表，最多 5 次。
      expect(readState.mock.calls.length).toBeLessThanOrEqual(5);
      expect(view.text()).toContain('trading.strategies.empty');
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  test('does not leak one agent session path into another', async () => {
    setSessionId('session-a');
    setRequestWorkspace('/Users/you/project');
    const first = mount(<TradingWorkspacePage t={t} api={api()} />);
    await flush(() => {});
    await flush(() => { (first.query('[data-testid="strategy-open-main"]') as HTMLButtonElement).click(); });
    first.unmount();

    setSessionId('session-b');
    const second = mount(<TradingWorkspacePage t={t} api={api()} />);
    await flush(() => {});
    expect(second.query('.dsh-invest-strategy-detail')).toBeNull();
    expect(second.query('[data-testid="strategy-row-main"]')).not.toBeNull();
    second.unmount();
  });

  test('does not restore a path remembered in another workspace', async () => {
    /*
     * 执行会话只属于一个工作区。切到另一个工作区（agent session 也跟着换）时，
     * 旧工作区记下的会话页必须失效 —— 恢复它只会读到一条 404 会话。
     */
    setSessionId('session-a');
    setRequestWorkspace('/Users/you/one');
    localStorage.setItem(viewKey('/Users/you/one', 'session-a'), JSON.stringify({
      kind: 'session', strategyId: 'main', executorSessionId: 'r1',
    }));
    const pages = pagesWithSessionPage();
    const view = mount(<TradingWorkspacePage t={t} api={api()} pages={pages} />);
    await flush(() => {});
    await flush(() => {});
    expect(pages.top()?.kind).toBe(EXECUTOR_SESSION_PAGE);

    // 就在页面上换工作区：整页跟着失效。
    await flush(() => { setRequestWorkspace('/Users/you/two'); });
    await flush(() => {});
    await flush(() => {});
    expect(pages.stack().some((entry) => entry.kind === EXECUTOR_SESSION_PAGE)).toBe(false);
    expect(view.query('[data-testid="strategy-row-main"]')).not.toBeNull();
    view.unmount();

    // 在另一个工作区重新挂载 tab：同一个 agent session 也不恢复旧工作区的路径。
    const freshPages = pagesWithSessionPage();
    const fresh = mount(<TradingWorkspacePage t={t} api={api()} pages={freshPages} />);
    await flush(() => {});
    await flush(() => {});
    expect(freshPages.stack()).toHaveLength(0);
    expect(fresh.query('[data-testid="strategy-row-main"]')).not.toBeNull();
    fresh.unmount();
    setSessionId(undefined);
  });

  test('keeps a restored session page when the workspace arrives after the first state read', async () => {
    /*
     * 工作区可能晚到：先按「没有工作区」读到状态，随后保存的路径把整页恢复出来。
     * 不能让一次工作区切换把已经打开的整页关掉。
     */
    setSessionId('session-a');
    localStorage.setItem(viewKey('/Users/you/one', 'session-a'), JSON.stringify({
      kind: 'session', strategyId: 'main', executorSessionId: 'r1',
    }));
    const pages = pagesWithSessionPage();
    const view = mount(<TradingWorkspacePage t={t} api={api()} pages={pages} />);
    await flush(() => {});
    await flush(() => {});

    await flush(() => { setRequestWorkspace('/Users/you/one'); });
    await flush(() => {});
    await flush(() => {});
    await flush(() => {});
    expect(pages.top()?.kind).toBe(EXECUTOR_SESSION_PAGE);
    view.unmount();
    setSessionId(undefined);
  });

  test('starts on the strategy list and opens detail, then the executorSession page', async () => {
    const pages = pagesWithSession();
    const view = mount(<TradingWorkspacePage t={t} api={api()} pages={pages} />);
    await flush(() => {});
    expect(view.query('[data-testid="strategy-row-main"]')).not.toBeNull();
    await flush(() => { (view.query('[data-testid="strategy-open-main"]') as HTMLButtonElement).click(); });
    expect(view.query('.dsh-invest-strategy-detail')).not.toBeNull();
    await flush(() => { (view.query('[data-testid="detail-session-r1"]') as HTMLButtonElement).click(); });
    expect(pages.stack().some((entry) => entry.kind === EXECUTOR_SESSION_PAGE)).toBe(true);
    // 手工下单只剩执行会话 dock 一个入口;Header 不再放第二个按钮/抽屉。
    expect(view.query('[data-testid="trading-manual-order"]')).toBeNull();
    view.unmount();
  });

  test('hands the page locale down to the last-activity column', async () => {
    const view = mount(<TradingWorkspacePage t={t} api={api()} locale="ja-JP" />);
    await flush(() => {});
    const cell = view.query('[data-testid="strategy-row-main"] [data-col="last"]')?.textContent ?? '';
    // 页面不带 locale 时是 ISO;带了就必须跟着变,否则这个入参只是装饰。
    expect(cell).not.toBe('1970-01-01');
    expect(cell).toContain('1970');
    view.unmount();
  });

  test('refresh re-reads the state', async () => {
    const client = api();
    const readState = vi.spyOn(client, 'readState');
    const view = mount(<TradingWorkspacePage t={t} api={client} />);
    await flush(() => {});
    await flush(() => { (view.query('[data-testid="trading-refresh"]') as HTMLButtonElement).click(); });
    await flush(() => {});
    expect(readState).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  test('the live launcher creates a executorSession and opens it', async () => {
    /*
     * 新建的会话只走 session.jsonl:启动按钮 POST 到 `/executor-sessions`,
     * 不再经过 legacy 的 `client.createExecutorSession`。断言请求体里的 header
     * 形状与打开行为。
     */
    const posts: Array<Record<string, unknown>> = [];
    const client = api();
    const state = await client.readState() as unknown as { sessionSummaries: ExecutorSessionSummaryView[] };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.includes('/dsh-invest/executor-sessions') || (init?.method ?? 'GET') !== 'POST') {
        return { ok: false, status: 404, json: async () => ({}) } as unknown as Response;
      }
      posts.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      // create 返回前宿主已经把这条会话写进策略；下一次读状态就能拿到它。
      state.sessionSummaries = [...state.sessionSummaries, {
        executorSessionId: 'r9', status: 'created', createdAt: 9, lastSeq: 0, strategyId: 'main', title: 'Executor Session 9',
      }];
      return jsonResponse({ executorSessionId: 'r9' });
    }));
    const pages = pagesWithSession();
    const view = mount(<TradingWorkspacePage t={t} api={client} pages={pages} />);
    await flush(() => {});
    await flush(() => { (view.query('[data-testid="strategy-open-main"]') as HTMLButtonElement).click(); });
    await flush(() => { (view.query('[data-testid="trading-session-strategy"]') as HTMLButtonElement).click(); });
    await flush(() => { (document.body.querySelector('.dsh-invest-session-start') as HTMLButtonElement).click(); });
    await flush(() => {});
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      strategyId: 'main',
      riskMode: 'full-access',
      accounts: [expect.objectContaining({ mode: 'testnet', accountId: 'a1', executorId: 'testnet:binance:spot' })],
    });
    // 创建并启动成功后页面打开那条 Executor Session,弹窗随之关掉。
    expect(pages.stack().some((entry) => (entry.params as { executorSessionId?: string }).executorSessionId === 'r9')).toBe(true);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    view.unmount();
  });

  test('the list row executorSession action opens the backtest launcher instead of touching a missing strategy', async () => {
    const view = mount(<TradingWorkspacePage t={t} api={api()} />);
    await flush(() => {});
    // 回归:列表页没有「当前策略」,旧代码 `setBacktest(strategy!.id)` 会在这里抛错。
    await flush(() => { (view.query('[data-testid="strategy-session-main"]') as HTMLButtonElement).click(); });
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    await flush(() => { ([...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((item) => item.textContent === 'trading.session.cancel') as HTMLButtonElement).click(); });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    view.unmount();
  });

  test('surfaces no-client and read failures', async () => {
    const missing = mount(<TradingWorkspacePage t={t} />);
    await flush(() => {});
    expect(missing.text()).toContain('trading.unavailable');
    missing.unmount();

    const broken = api();
    broken.readState = async () => { throw 'offline'; };
    const view = mount(<TradingWorkspacePage t={t} api={broken} />);
    await flush(() => {});
    expect(view.text()).toContain('offline');
    view.unmount();
  });

  test('management keeps the existing flat workspace reachable and returns to the list', async () => {
    const view = mount(<TradingWorkspacePage t={t} api={api()} />);
    await flush(() => {});
    await flush(() => { (view.query('[data-testid="trading-more"]') as HTMLButtonElement).click(); });
    await flush(() => { (view.query('[data-testid="trading-manage-workspace"]') as HTMLButtonElement).click(); });
    expect(view.query('[data-testid="manage-page"]')).not.toBeNull();
    expect(view.query('[data-testid="session-create"]')).not.toBeNull();
    await flush(() => { (view.query('[data-testid="manage-back"]') as HTMLButtonElement).click(); });
    await flush(() => {});
    expect(view.query('[data-testid="strategy-row-main"]')).not.toBeNull();
    view.unmount();
  });

  test('the header new-strategy action opens the wizard and creation reloads the list', async () => {
    // 新建出来的策略没有 riskRuleConfig；显式收宽元素类型，别让字面量推断把它钉死。
    let items: Array<Record<string, unknown>> = [strategy];
    const client = api();
    client.readState = async () => ({
      accounts: { revision: 1, items: [{ id: 'a1', label: 'Binance testnet', executorId: 'testnet:binance:spot', mode: 'testnet', limits: {}, defaultRiskRuleId: 'full-access',  createdAt: 1, updatedAt: 1 }] },
      strategies: { revision: items.length, items },
      executorSessions: [],
    }) as never;
    const createStrategy = vi.fn(async (input: { id: string; name: string; slug: string }) => {
      const created = { id: input.id, slug: input.slug, name: input.name, createdAt: 2, updatedAt: 2 };
      items = [...items, created];
      return { value: created, revision: items.length };
    });
    client.createStrategy = createStrategy;
    client.writeStrategyDocument = vi.fn(async () => ({ path: 'strategies/wizard-created/strategy.md', markdown: '# Wizard Created\n' }));
    client.deleteStrategy = vi.fn();

    const view = mount(<TradingWorkspacePage t={t} api={client} />);
    await flush(() => {});
    await flush(() => { (view.query('[data-testid="trading-new-strategy"]') as HTMLButtonElement).click(); });
    // 第一次新建先过免责提示;确认之后才打开向导第 1 步。
    expect(document.body.querySelector('[data-testid="strategy-wizard"]')).toBeNull();
    await passDisclaimer();
    expect(document.body.querySelector('[data-testid="strategy-wizard"]')).not.toBeNull();

    // 最短轨迹:来源+提示词 → 名称 → 跳过数据源/账户 → 风险 → 确认 → 创建。
    await flush(() => { (document.body.querySelector('[data-testid="wizard-choice-prompt"]') as HTMLButtonElement).click(); });
    const prompt = document.body.querySelector('[data-testid="wizard-prompt"]') as HTMLTextAreaElement;
    await flush(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(prompt, 'Buy breakouts.');
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const name = document.body.querySelector('[data-testid="wizard-name"]') as HTMLInputElement;
    await flush(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Wizard Created');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush(() => { (document.body.querySelector('[data-testid="wizard-next"]') as HTMLButtonElement).click(); });
    await flush(() => { (document.body.querySelector('[data-testid="wizard-next"]') as HTMLButtonElement).click(); });
    await flush(() => { (document.body.querySelector('[data-testid="wizard-next"]') as HTMLButtonElement).click(); });
    await flush(() => { (document.body.querySelector('[data-testid="wizard-create"]') as HTMLButtonElement).click(); });
    await flush(() => {});
    await flush(() => {});

    expect(createStrategy).toHaveBeenCalledWith(expect.objectContaining({ id: 'wizard-created', slug: 'wizard-created', baseRevision: 1 }));
    // 成功后关闭向导并重读 state:新行来自重新读到的数据,不是本地乐观插入。
    expect(document.body.querySelector('[data-testid="strategy-wizard"]')).toBeNull();
    expect(view.query('[data-testid="strategy-row-wizard-created"]')).not.toBeNull();
    view.unmount();
  });

  test('the manage workspace can open the same wizard', async () => {
    const view = mount(<TradingWorkspacePage t={t} api={api()} />);
    await flush(() => {});
    await flush(() => { (view.query('[data-testid="trading-more"]') as HTMLButtonElement).click(); });
    await flush(() => { (view.query('[data-testid="trading-manage-workspace"]') as HTMLButtonElement).click(); });
    await flush(() => { (view.query('[data-testid="manage-new-strategy"]') as HTMLButtonElement).click(); });
    await passDisclaimer();
    expect(document.body.querySelector('[data-testid="strategy-wizard"]')).not.toBeNull();
    // 向导打开时退回策略列表,避免两个「新建」入口叠在一起。
    expect(view.query('[data-testid="manage-page"]')).toBeNull();
    await flush(() => { (document.body.querySelector('[data-testid="wizard-close"]') as HTMLButtonElement).click(); });
    expect(document.body.querySelector('[data-testid="strategy-wizard"]')).toBeNull();
    view.unmount();
  });

  test('a state read failure offers an in-place retry', async () => {
    const client = api();
    const read = vi.fn()
      .mockRejectedValueOnce(new Error('state down'))
      .mockResolvedValue({
        accounts: { revision: 1, items: [{ id: 'a1', label: 'Binance testnet', executorId: 'testnet:binance:spot', mode: 'testnet', limits: {}, defaultRiskRuleId: 'full-access',  createdAt: 1, updatedAt: 1 }] },
        strategies: { revision: 1, items: [strategy] },
        executorSessions: [],
      });
    client.readState = read as never;
    const view = mount(<TradingWorkspacePage t={t} api={client} />);
    await flush(() => {});
    expect(view.text()).toContain('state down');
    const retry = view.query('[data-testid="workspace-retry"]') as HTMLButtonElement;
    expect(retry).not.toBeNull();
    await flush(() => { retry.click(); });
    await flush(() => {});
    expect(view.text()).not.toContain('state down');
    expect(view.query('[data-testid="strategy-row-main"]')).not.toBeNull();
    view.unmount();
  });
});

describe('TradingWorkspacePage / 对话框接线', () => {
  test('the wizard can open the settings dialog and closing it keeps the wizard state', async () => {
    const settingsApi = {
      async read() { return DEFAULT_SETTINGS; },
      async write(next: unknown) { return next; },
    } as unknown as SettingsApi;
    const view = mount(<TradingWorkspacePage t={t} api={api()} settingsApi={settingsApi} />);
    await flush(() => {});
    await flush(() => { (view.query('[data-testid="trading-new-strategy"]') as HTMLButtonElement).click(); });
    await passDisclaimer();
    await flush(() => { (document.body.querySelector('[data-testid="wizard-choice-prompt"]') as HTMLButtonElement).click(); });
    const prompt = document.body.querySelector('[data-testid="wizard-prompt"]') as HTMLTextAreaElement;
    await flush(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(prompt, 'buy the breakout');
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const name = document.body.querySelector('[data-testid="wizard-name"]') as HTMLInputElement;
    await flush(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Bindings');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush(() => { (document.body.querySelector('[data-testid="wizard-next"]') as HTMLButtonElement).click(); });
    // 第 2 步的「添加数据源」打开设置对话框,并停在提供商配置页(策略不绑账户)。
    expect(document.body.querySelector('[data-testid="wizard-add-account"]')).toBeNull();
    await flush(() => { (document.body.querySelector('[data-testid="wizard-add-source"]') as HTMLButtonElement).click(); });
    const dialog = document.body.querySelector('.dsh-invest-dialog');
    expect(dialog).not.toBeNull();
    expect(document.body.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('prefs.tab.providers');
    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    // 设置关掉后向导还在(输入没有丢)。
    expect(document.body.querySelector('.dsh-invest-dialog')).toBeNull();
    expect(document.body.querySelector('[data-testid="strategy-wizard"]')).not.toBeNull();
    view.unmount();
    document.body.innerHTML = '';
  });
});

describe('插件源 label 的双语解析', () => {
  /** 把源投影塞进全局 fetch（向导走共享 sources store，store 用全局 `fetch`）。 */
  function stubSources(): void {
    vi.stubGlobal('fetch', vi.fn(async () => {
      return jsonResponse({
        sources: [{
          id: 'tencent',
          label: { zh: '腾讯行情', en: 'Tencent Finance' },
          venue: { id: 'tencent', timeframes: ['D'], maxLimit: 0 },
        }, {
          id: 'broken',
          // 旧宿主/坏 wire：label 还是字符串。两种语言都认不出来时退回 id。
          label: 'Broken String',
          venue: { id: 'broken', timeframes: ['D'], maxLimit: 0 },
        }],
      });
    }));
  }

  /** 走到向导第 3 步（数据源绑定），返回页面。 */
  async function openBindings(t: (key: string, params?: Record<string, string | number>) => string) {
    const view = mount(<TradingWorkspacePage t={t} api={api()} />);
    await flush(() => {});
    // `/sources` 读回来的这一帧必须先生效，否则第 3 步只有设置里的源。
    await flush(() => {});
    await flush(() => { (view.query('[data-testid="trading-new-strategy"]') as HTMLButtonElement).click(); });
    await passDisclaimer();
    await flush(() => { (document.body.querySelector('[data-testid="wizard-choice-prompt"]') as HTMLButtonElement).click(); });
    const prompt = document.body.querySelector('[data-testid="wizard-prompt"]') as HTMLTextAreaElement;
    await flush(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(prompt, 'buy the breakout');
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const name = document.body.querySelector('[data-testid="wizard-name"]') as HTMLInputElement;
    await flush(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Labels');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush(() => { (document.body.querySelector('[data-testid="wizard-next"]') as HTMLButtonElement).click(); });
    return view;
  }

  test('label 是 LocalizedText：中文界面显示中文，不把对象/英文当字符串', async () => {
    stubSources();
    const tZh = Object.assign((key: string) => key, { locale: 'zh' as const });
    const view = await openBindings(tZh);
    const row = document.body.querySelector('[data-testid="wizard-source-tencent"]')?.closest('label');
    expect(row?.textContent).toContain('腾讯行情');
    expect(row?.textContent).not.toContain('Tencent Finance');
    view.unmount();
    document.body.innerHTML = '';
  });

  test('英语界面选英文；label 形状不认时退回源 id', async () => {
    stubSources();
    const tEn = Object.assign((key: string) => key, { locale: 'en' as const });
    const view = await openBindings(tEn);
    const row = document.body.querySelector('[data-testid="wizard-source-tencent"]')?.closest('label');
    expect(row?.textContent).toContain('Tencent Finance');
    expect(row?.textContent).not.toContain('腾讯行情');
    const broken = document.body.querySelector('[data-testid="wizard-source-broken"]')?.closest('label');
    expect(broken?.textContent).toContain('broken');
    expect(broken?.textContent).not.toContain('Broken String');
    view.unmount();
    document.body.innerHTML = '';
  });
});

describe('display 通知:agent 改了 Executor Session 状态时页面要自动刷新', () => {
  test('只认交易类动作;图表类由图表页自己订阅', () => {
    // 本页画了 Executor Session/订单/保护单/触发器/策略/账户/审批徽标 —— 这些动作要重读。
    for (const action of [
      'session.start', 'session.pause', 'session.resume', 'session.kill_switch', 'session.create', 'session.stop',
      'trade.place', 'trade.cancel', 'protective.add', 'protective.cancel',
      'trigger.add', 'trigger.remove', 'strategy.create', 'strategy.update',
      'account.update', 'approval.cancel',
    ]) {
      expect([action, refreshesTradingPage(action)]).toEqual([action, true]);
    }
    // 图表页自己订阅 chart.;本页不画分配与信号;设置/自选是别的页。
    for (const action of ['chart.set_symbol', 'chart.apply_script', 'allocation.replace', 'signal.emit', 'settings.write', 'watchlist.add']) {
      expect([action, refreshesTradingPage(action)]).toEqual([action, false]);
    }
  });
});

/** 一个只登记了 Executor Session 页的栈；页面组件本身由页面组件的用例覆盖。 */
function pagesWithSessionPage(): InvestPagesApi {
  const pages = createPages();
  pages.register({
    kind: EXECUTOR_SESSION_PAGE,
    title: (params: ExecutorSessionPageParams) => params.name ?? params.executorSessionId,
    component: () => null,
  });
  return pages;
}

/** 展开策略行并点开第一条 Executor Session。 */
async function openFirstSession(view: ReturnType<typeof mount>): Promise<void> {
  await flush(() => { (view.query('[data-testid="strategy-row-main"] button') as HTMLButtonElement).click(); });
  await flush(() => { (view.query('[data-testid="session-open-r1"]') as HTMLButtonElement).click(); });
  await flush(() => {});
}

describe('TradingWorkspacePage / Executor Session 整页', () => {
  test('压进页面栈，底页停在进入前的列表', async () => {
    const pages = pagesWithSessionPage();
    const view = mount(<TradingWorkspacePage t={t} api={api()} pages={pages} />);
    await flush(() => {});
    await openFirstSession(view);

    expect(pages.stack()).toHaveLength(1);
    expect(pages.top()).toMatchObject({ kind: EXECUTOR_SESSION_PAGE, title: 'Executor Session 1' });
    expect((pages.top()!.params as ExecutorSessionPageParams)).toMatchObject({
      executorSessionId: 'r1',
      name: 'Executor Session 1',
    });
    // 整页在栈顶时底页不再内联同一份 Executor Session。
    expect(view.query('.dsh-invest-session-page')).toBeNull();
    expect(view.query('[data-testid="strategy-row-main"]')).not.toBeNull();

    // 退栈回到进入前那一层。
    await flush(() => { pages.back(); });
    expect(view.query('[data-testid="strategy-row-main"]')).not.toBeNull();
    view.unmount();
  });

  test('记住的 Executor Session 路径在重启后仍然打开整页', async () => {
    setSessionId('session-a');
    setRequestWorkspace('/Users/you/project');
    localStorage.setItem(viewKey('/Users/you/project', 'session-a'), JSON.stringify({
      kind: 'session', strategyId: 'main', executorSessionId: 'r1',
    }));
    const pages = pagesWithSessionPage();
    const view = mount(<TradingWorkspacePage t={t} api={api()} pages={pages} />);
    await flush(() => {});
    await flush(() => {});
    expect(pages.top()?.kind).toBe(EXECUTOR_SESSION_PAGE);
    // 退栈落在策略详情：恢复的是「这个策略下的执行会话」，来处最具体的一层是详情。
    expect(view.query('.dsh-invest-strategy-detail')).not.toBeNull();
    await flush(() => { pages.back(); });
    expect(view.query('.dsh-invest-strategy-detail')).not.toBeNull();
    view.unmount();
    localStorage.clear();
    setSessionId(undefined);
  });
});
