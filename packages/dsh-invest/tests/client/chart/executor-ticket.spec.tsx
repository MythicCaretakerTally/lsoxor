// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { afterEach, expect, test, vi } from 'vitest';
import type { ExecutorSessionView } from 'dsh-invest-executor-api';
import { ChartExecutorTicket } from '../../../src/client/chart/executor-ticket.tsx';
import type { TradingApi } from '../../../src/client/trading-api.ts';
import { setRequestWorkspace, setSessionId } from '../../../src/client/session.ts';
import { flush, mount } from '../helpers/kit.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  setSessionId(undefined);
  setRequestWorkspace(undefined);
});

const view = {
  executorSessionId: 'es_chart', asOfSeq: 1, status: 'running', title: '图表手动单',
  clock: { status: 'idle', scheduleKind: null, nextAt: null, lastTickAt: null, lastCause: null, coalescedCount: 0, barCount: 0 },
  executors: [{ executorId: 'live:binance:spot', pluginId: 'binance', kind: 'spot', mode: 'live', accountId: 'a1', venue: 'binance', health: 'ok' }],
  accounts: [{ accountId: 'a1', executorId: 'live:binance:spot', label: 'Binance', mode: 'live', venue: 'binance', equity: '1000', currency: 'USDT' }],
  actions: [{
    actionId: 'order.place', name: 'order.place', kind: 'spot', pluginId: 'binance', mode: 'live',
    target: { kind: 'executor', executorId: 'live:binance:spot', accountId: 'a1' },
    available: true, capabilities: { instruments: [{ symbol: 'BTC/USDT' }] },
  }],
  inbox: [], orders: [], fills: [], positions: [],
  portfolio: { asOfSeq: 1, currency: 'USDT', equity: '1000', unrealizedPnl: '0', exposure: '0', openOrders: 0, pendingApprovals: 0, byAccount: [] },
  approvals: [], reconcile: [],
} as unknown as ExecutorSessionView;

test('matches the live executor and mounts its provider ticket on the live session', async () => {
  const posts: unknown[] = [];
  const liveReads: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/executor-sessions') && init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify(view), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('/executor-sessions/live')) liveReads.push(url);
    return new Response(JSON.stringify(view), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  const api = {
    async listExecutors() {
      return [{ id: 'live:binance:spot', modes: ['live'], mode: 'live', market: 'spot', venue: 'binance', kind: 'spot' }];
    },
    async readState() {
      return {
        accounts: { revision: 1, items: [{ id: 'a1', label: 'Binance', executorId: 'live:binance:spot', mode: 'live', defaultRiskRuleId: 'human-approval', createdAt: 1, updatedAt: 1 }] },
        strategies: { revision: 1, items: [] },
        executorSessions: [],
      };
    },
  } as unknown as TradingApi;
  const onActive = vi.fn();
  const text = (zh: string, _en: string): string => zh;
  const mounted = mount(
    <ChartExecutorTicket text={text} api={api} locale="zh" instrument={{ venue: 'binance', ticker: 'BTCUSDT' }} onActive={onActive} />,
  );
  for (let i = 0; i < 8; i += 1) await flush(() => {});
  // 实盘账户归工作区实盘会话：只读 `live`，不再新建一条会被宿主拒绝的会话。
  expect(posts).toEqual([]);
  expect(liveReads.length).toBeGreaterThan(0);
  expect(mounted.query('[data-chart-executor-ticket]')).not.toBeNull();
  expect(mounted.query('[data-executor-id="live:binance:spot"]')).not.toBeNull();
  expect(onActive).toHaveBeenLastCalledWith(true);
  mounted.unmount();
});

test('takes over the chart ticket with the approval composer while an approval is pending', async () => {
  const pendingView = {
    ...view,
    approvals: [{
      actionId: 'act-2',
      target: { kind: 'executor', executorId: 'live:binance:spot', accountId: 'a1' },
      remainingMs: 60_000,
      policy: 'auto-reject',
    }],
  } as unknown as ExecutorSessionView;
  const posts: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') posts.push(url);
    return new Response(JSON.stringify(pendingView), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  const api = {
    async listExecutors() {
      return [{ id: 'live:binance:spot', modes: ['live'], mode: 'live', market: 'spot', venue: 'binance', kind: 'spot' }];
    },
    async readState() {
      return {
        accounts: { revision: 1, items: [{ id: 'a1', label: 'Binance', executorId: 'live:binance:spot', mode: 'live', defaultRiskRuleId: 'human-approval', createdAt: 1, updatedAt: 1 }] },
        strategies: { revision: 1, items: [] },
        executorSessions: [],
      };
    },
  } as unknown as TradingApi;
  const mounted = mount(<ChartExecutorTicket text={(zh) => zh} api={api} locale="zh" instrument={{ venue: 'binance', ticker: 'BTCUSDT' }} />);
  for (let i = 0; i < 8; i += 1) await flush(() => {});
  expect(mounted.query('[data-approval-composer]')).not.toBeNull();
  await flush(() => { (mounted.query('[data-approval-action="allow"]') as HTMLButtonElement).click(); });
  await flush(async () => { await Promise.resolve(); });
  expect(posts.some((url) => url.includes('/approvals/act-2'))).toBe(true);
  mounted.unmount();
});

test('retries a failed chart approval decision in the same card', async () => {
  const pendingView = {
    ...view,
    approvals: [{
      actionId: 'act-2',
      target: { kind: 'executor', executorId: 'live:binance:spot', accountId: 'a1' },
      remainingMs: 60_000,
      policy: 'auto-reject',
    }],
  } as unknown as ExecutorSessionView;
  let posts = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST' && String(input).includes('/approvals/act-2')) {
      posts += 1;
      return new Response(JSON.stringify({ ok: false, message: 'decide failed' }), { status: 500, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify(pendingView), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  const api = {
    async listExecutors() {
      return [{ id: 'live:binance:spot', modes: ['live'], mode: 'live', market: 'spot', venue: 'binance', kind: 'spot' }];
    },
    async readState() {
      return {
        accounts: { revision: 1, items: [{ id: 'a1', label: 'Binance', executorId: 'live:binance:spot', mode: 'live', defaultRiskRuleId: 'human-approval', createdAt: 1, updatedAt: 1 }] },
        strategies: { revision: 1, items: [] },
        executorSessions: [],
      };
    },
  } as unknown as TradingApi;
  const mounted = mount(<ChartExecutorTicket text={(zh) => zh} api={api} locale="zh" instrument={{ venue: 'binance', ticker: 'BTCUSDT' }} />);
  for (let i = 0; i < 8; i += 1) await flush(() => {});
  await flush(() => { (mounted.query('[data-approval-action="allow"]') as HTMLButtonElement).click(); });
  await flush(async () => { await Promise.resolve(); });
  expect(mounted.query('[data-approval-error]')?.textContent).toContain('操作失败');
  expect((mounted.query('[data-approval-action="allow"]') as HTMLButtonElement).disabled).toBe(false);
  expect((mounted.query('[data-approval-action="reject"]') as HTMLButtonElement).disabled).toBe(false);
  await flush(() => { (mounted.query('[data-approval-action="allow"]') as HTMLButtonElement).click(); });
  await flush(async () => { await Promise.resolve(); });
  expect(posts).toBe(2);
  mounted.unmount();
});

test('lists every matching account in a horizontal strip and switches the session on select', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  const posts: Array<{ accounts: Array<{ executorId: string; mode: string }> }> = [];
  const liveView = {
    ...view,
    executors: [{ executorId: 'live:binance:spot', pluginId: 'binance', kind: 'spot', mode: 'live', accountId: 'a9', venue: 'binance', health: 'ok' }],
    accounts: [{ accountId: 'a9', executorId: 'live:binance:spot', label: 'Binance Spot', mode: 'live', venue: 'binance', equity: '1000', currency: 'USDT' }],
    actions: [{
      actionId: 'order.place', name: 'order.place', kind: 'spot', pluginId: 'binance', mode: 'live',
      target: { kind: 'executor', executorId: 'live:binance:spot', accountId: 'a9' },
      available: true, capabilities: { instruments: [{ symbol: 'BTC/USDT' }] },
    }],
  } as unknown as ExecutorSessionView;
  const paperView = {
    ...view,
    executors: [{ executorId: 'paper:binance:spot', pluginId: 'binance', kind: 'spot', mode: 'paper', accountId: 'paper-a', venue: 'binance', health: 'ok' }],
    accounts: [{ accountId: 'paper-a', executorId: 'paper:binance:spot', label: 'Binance Paper', mode: 'paper', venue: 'binance', equity: '10000', currency: 'USDT' }],
    actions: [{
      actionId: 'order.place', name: 'order.place', kind: 'spot', pluginId: 'binance', mode: 'paper',
      target: { kind: 'executor', executorId: 'paper:binance:spot', accountId: 'paper-a' },
      available: true, capabilities: { instruments: [{ symbol: 'BTC/USDT' }] },
    }],
  } as unknown as ExecutorSessionView;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/executor-sessions') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { accounts: Array<{ executorId: string }> };
      posts.push(body as never);
      const paper = body.accounts[0]?.executorId.startsWith('paper') === true;
      return new Response(JSON.stringify(paper ? paperView : liveView), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify(liveView), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  const api = {
    async listExecutors() {
      return [
        { id: 'live:binance:spot', modes: ['live'], mode: 'live', market: 'spot', venue: 'binance', kind: 'spot' },
        { id: 'paper:binance:spot', modes: ['paper'], mode: 'paper', market: 'spot', venue: 'binance', kind: 'spot' },
      ];
    },
    async readState() {
      return {
        accounts: { revision: 1, items: [{ id: 'a9', label: 'Binance Spot', executorId: 'live:binance:spot', mode: 'live', defaultRiskRuleId: 'human-approval', createdAt: 1, updatedAt: 1 }] },
        strategies: { revision: 1, items: [] },
        executorSessions: [],
      };
    },
  } as unknown as TradingApi;
  const mounted = mount(<ChartExecutorTicket text={(zh) => zh} api={api} locale="zh" instrument={{ venue: 'binance', ticker: 'BTCUSDT' }} />);
  for (let i = 0; i < 8; i += 1) await flush(() => {});

  expect(mounted.query('[data-chart-executor-accounts]')).not.toBeNull();
  expect(mounted.queryAll('[data-dock-account]')).toHaveLength(2);
  expect(mounted.query('[data-dock-account="live:binance:spot#a9"]')?.getAttribute('aria-checked')).toBe('true');
  expect(mounted.query('[data-dock-account="paper:binance:spot#paper"]')?.getAttribute('aria-checked')).toBe('false');

  await flush(() => {
    (mounted.query('[data-dock-account="paper:binance:spot#paper"]') as HTMLButtonElement).click();
  });
  for (let i = 0; i < 8; i += 1) await flush(() => {});

  // 实盘那一格复用 `live` 会话；只有切到模拟账户时才新建会话。
  expect(posts.map((entry) => entry.accounts[0]?.mode)).toEqual(['paper']);
  expect(mounted.query('[data-dock-account="paper:binance:spot#paper"]')?.getAttribute('aria-checked')).toBe('true');
  mounted.unmount();
});

test('切换 agent session / 工作区时取自己那条手动会话，不复用别的会话记下的 id', async () => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, String(value)); },
  });
  const posts: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/executor-sessions') && init?.method === 'POST') {
      posts.push(String(init.body));
      return new Response(JSON.stringify(view), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify(view), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  const api = {
    async listExecutors() {
      return [{ id: 'paper:binance:spot', modes: ['paper'], mode: 'paper', market: 'spot', venue: 'binance', kind: 'spot' }];
    },
    async readState() {
      return {
        accounts: { revision: 1, items: [] },
        strategies: { revision: 1, items: [] },
        executorSessions: [],
      };
    },
  } as unknown as TradingApi;

  setSessionId('agent-a');
  setRequestWorkspace('/ws/a');
  const first = mount(<ChartExecutorTicket text={(zh) => zh} api={api} locale="zh" instrument={{ venue: 'binance', ticker: 'BTCUSDT' }} />);
  for (let i = 0; i < 8; i += 1) await flush(() => {});
  expect(posts).toHaveLength(1);
  first.unmount();

  // 工作区 B 的会话 b：A 记下的执行会话 id 在 B 的工作区根下不存在，必须新建一条。
  setSessionId('agent-b');
  setRequestWorkspace('/ws/b');
  const second = mount(<ChartExecutorTicket text={(zh) => zh} api={api} locale="zh" instrument={{ venue: 'binance', ticker: 'BTCUSDT' }} />);
  for (let i = 0; i < 8; i += 1) await flush(() => {});
  expect(posts).toHaveLength(2);
  second.unmount();

  // 每个会话/工作区各有一条键；互不覆盖。
  const keys = [...store.keys()];
  expect(keys.some((key) => key.includes('agent-a') && key.includes('/ws/a'))).toBe(true);
  expect(keys.some((key) => key.includes('agent-b') && key.includes('/ws/b'))).toBe(true);
});

test('explains a missing live session instead of minting a live session', async () => {
  const posts: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/executor-sessions') && init?.method === 'POST') {
      posts.push(url);
      return new Response(JSON.stringify(view), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ code: 'not-found', message: 'no live session' }), { status: 404, headers: { 'content-type': 'application/json' } });
  }));
  const api = {
    async listExecutors() {
      return [{ id: 'live:binance:spot', modes: ['live'], mode: 'live', market: 'spot', venue: 'binance', kind: 'spot' }];
    },
    async readState() {
      return {
        accounts: { revision: 1, items: [{ id: 'a1', label: 'Binance', executorId: 'live:binance:spot', mode: 'live', defaultRiskRuleId: 'human-approval', createdAt: 1, updatedAt: 1 }] },
        strategies: { revision: 1, items: [] },
        executorSessions: [],
      };
    },
  } as unknown as TradingApi;
  const mounted = mount(<ChartExecutorTicket text={(zh) => zh} api={api} locale="zh" instrument={{ venue: 'binance', ticker: 'BTCUSDT' }} />);
  for (let i = 0; i < 8; i += 1) await flush(() => {});
  expect(posts).toEqual([]);
  expect(mounted.query('.dsh-invest-chart-executor-ticket-error')?.textContent).toContain('实盘会话');
  expect(mounted.query('[data-chart-executor-accounts]')).not.toBeNull();
  mounted.unmount();
});

test('shows the host code and message when a session write fails', async () => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/executor-sessions') && init?.method === 'POST') {
      return new Response(
        JSON.stringify({ code: 'bad-body', message: 'live accounts belong to the workspace live session' }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  const api = {
    async listExecutors() {
      return [{ id: 'paper:binance:spot', modes: ['paper'], mode: 'paper', market: 'spot', venue: 'binance', kind: 'spot' }];
    },
    async readState() {
      return { accounts: { revision: 1, items: [] }, strategies: { revision: 1, items: [] }, executorSessions: [] };
    },
  } as unknown as TradingApi;
  const mounted = mount(<ChartExecutorTicket text={(zh) => zh} api={api} locale="zh" instrument={{ venue: 'binance', ticker: 'BTCUSDT' }} />);
  for (let i = 0; i < 8; i += 1) await flush(() => {});
  const error = mounted.query('.dsh-invest-chart-executor-ticket-error')?.textContent ?? '';
  expect(error).toContain('executor-session-http-400');
  expect(error).toContain('bad-body');
  expect(error).toContain('live accounts belong to the workspace live session');
  mounted.unmount();
});
