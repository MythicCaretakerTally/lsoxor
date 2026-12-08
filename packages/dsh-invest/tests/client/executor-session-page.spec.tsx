// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { translatorFor } from 'dsh-invest-executor-session-ui';
import { fallbackTranslate, translatorFor as coreTranslatorFor } from '../../src/client/i18n.ts';
import { ExecutorSessionPage, accountStatsOf, dayPnlByAccount } from '../../src/client/executor-session-page.tsx';
import { installSilentExecutorPort } from './helpers/executor-stream.ts';
import type { ExecutorSessionView } from 'dsh-invest-executor-api';
import type { WebSocketLike } from '../../src/client/channel/client.ts';
import { mountShell } from '../../src/client/shell.ts';
import { setUiWorkspace } from '../../src/client/navigation.ts';
import { setSessionId } from '../../src/client/session.ts';
import { readTicketInstrument, rememberTicketInstrument } from '../../src/client/executor-ticket-prefs.ts';
import { installSessionDirectory } from '../../src/client/session-directory.ts';
import { TestCtx } from './helpers/harness.ts';
import { flush, mount } from './helpers/kit.ts';

/** 一个能收宿主帧的 socket：display 通知从这条路进来（与真实页面同一条）。 */
class RecordingSocket implements WebSocketLike {
  static last: RecordingSocket | undefined;
  private readonly listeners = new Map<string, Array<(event: any) => void>>();
  constructor(_url: string) { RecordingSocket.last = this; }
  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: any) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  send(): void { /* 页面用例不关心上行帧 */ }
  close(): void { /* 用例结束由 shell.dispose() 收口 */ }
  deliver(frame: unknown): void {
    for (const listener of [...(this.listeners.get('message') ?? [])]) listener({ data: JSON.stringify(frame) });
  }
}

/* 执行会话页只走订阅面；首屏仍由 HTTP 读。 */
let removeExecutorPort: (() => void) | undefined;
beforeEach(() => {
  removeExecutorPort = installSilentExecutorPort();
});
afterEach(() => {
  removeExecutorPort?.();
  removeExecutorPort = undefined;
});

const view = {
  executorSessionId: 'es_1', asOfSeq: 0, status: 'running', title: '迁移后的会话',
  clock: { status: 'idle', scheduleKind: null, nextAt: null, lastTickAt: null, lastCause: null, coalescedCount: 0, barCount: 0 },
  executors: [{ executorId: 'paper:binance:linear-usdt', pluginId: 'binance', kind: 'perp', mode: 'paper', accountId: 'a1', venue: 'binance', health: 'ok' }],
  accounts: [{ accountId: 'a1', executorId: 'paper:binance:linear-usdt', label: 'Binance Perp', mode: 'paper', venue: 'binance', equity: '1000', currency: 'USDT' }],
  actions: [], inbox: [], orders: [], fills: [], positions: [],
  portfolio: { asOfSeq: 0, currency: 'USDT', equity: '1000', unrealizedPnl: '0', exposure: '0', openOrders: 0, pendingApprovals: 0, byAccount: [] },
  approvals: [], reconcile: [], subscriptions: [], injects: [], link: { status: 'none' }, activity: [],
};

it('loads the migrated session and renders the new five-tab surface', async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(view), { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={translatorFor('zh')} />);
  await flush(async () => { await Promise.resolve(); });
  expect(fetchMock).toHaveBeenCalledWith('/dsh-invest/executor-sessions/es_1', expect.anything());
  expect(page.text()).toContain('迁移后的会话');
  for (const label of ['对话', '轨迹', '交易详情', '订单历史', '成交历史']) expect(page.text()).toContain(label);
  vi.unstubAllGlobals();
});

it('derives account facts from the view instead of reading each account summary', async () => {
  const factView = {
    ...view,
    asOfSeq: 1,
    accounts: [{ ...view.accounts[0], equity: '1010', initialCash: 1000 }],
    portfolio: { ...view.portfolio, byAccount: [{ accountId: 'a1', equity: '1010', exposure: '690', unrealizedPnl: '10' }] },
    positions: [{
      executorId: 'paper:binance:linear-usdt', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, mode: 'paper',
      qty: '0.01', avg: '68000', mark: '69000', notional: '690', unrealizedPnl: '10',
    }],
  };
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    return new Response(JSON.stringify(url.includes('/equity') ? { points: [] } : factView), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }));
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={translatorFor('zh')} />);
  await flush(async () => { await Promise.resolve(); });
  await flush(async () => { await Promise.resolve(); });
  expect(calls.some((url) => url.includes('/summary'))).toBe(false);
  expect(accountStatsOf(factView as unknown as ExecutorSessionView)).toEqual({
    a1: { equity: 1010, positionsValue: 690, pnl: 10, startingEquity: 1000 },
  });
  page.unmount();
  vi.unstubAllGlobals();
});

it('does not treat a live account balance as profit and derives today from the series', () => {
  const live = {
    ...view,
    asOfSeq: 1,
    accounts: [{ ...view.accounts[0], equity: '31.61', cash: '30.46', currency: 'USDT' }],
    portfolio: { ...view.portfolio, byAccount: [{ accountId: 'a1', equity: '31.61', exposure: '190.14', unrealizedPnl: '1.15' }] },
    positions: [{
      executorId: 'paper:binance:linear-usdt', accountId: 'a1', instrument: { venue: 'binance', ticker: 'NVDA/USDT:USDT' },
      mode: 'live', qty: '1.47', avg: '128.56', mark: '129.35', notional: '190.14', unrealizedPnl: '1.15',
    }],
  };
  const stats = accountStatsOf(live as unknown as ExecutorSessionView);
  // 没有起始资金时，盈亏是持仓浮盈，不是「总资产」。
  expect(stats['a1']).toMatchObject({ equity: 31.61, pnl: 1.15, cash: 30.46, positionsValue: 190.14 });

  const now = Date.now();
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const today = start.getTime() + 60_000;
  const changes = dayPnlByAccount([
    { at: start.getTime() - 60_000, accountId: 'a1', equity: 20, cash: 20, positionsValue: 0 },
    { at: today, accountId: 'a1', equity: 30, cash: 30, positionsValue: 0 },
    { at: now, accountId: 'a1', equity: 31.61, cash: 30.46, positionsValue: 190.14 },
  ], now);
  expect(changes.get('a1')).toBeCloseTo(1.61);
  // 只有一条当天采样时不编一个 0。
  expect(dayPnlByAccount([{ at: now, accountId: 'a1', equity: 31.61, cash: 30.46, positionsValue: 190.14 }], now).get('a1')).toBe(0);
});

it('reports a failed read in a host dialog and keeps a retry entry on the page', async () => {
  const fetchMock = vi.fn(async () => { throw new Error('offline'); });
  vi.stubGlobal('fetch', fetchMock);
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={fallbackTranslate} />);
  await flush(async () => { await Promise.resolve(); });
  const dialog = document.body.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain('Could not read the executor session');
  expect(dialog?.textContent).toContain('offline');
  // 关掉弹窗后，页内还留着同一个重试入口，不落进没有出路的空白。
  await flush(() => {
    (dialog?.querySelector('button[aria-label="Close"]') as HTMLButtonElement | null)?.click();
  });
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  expect(page.query('[data-executor-session-error]')).not.toBeNull();
  expect(page.text()).toContain('Could not read the executor session');
  const calls = fetchMock.mock.calls.length;
  await flush(() => { (page.query('[data-executor-session-error] button') as HTMLButtonElement).click(); });
  await flush(async () => { await Promise.resolve(); });
  expect(fetchMock.mock.calls.length).toBeGreaterThan(calls);
  page.unmount();
  vi.unstubAllGlobals();
});

it('turns a 404 read into a readable sentence and offers a way back instead of a useless retry', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } })));
  const back = vi.fn();
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={fallbackTranslate} onBack={back} />);
  await flush(async () => { await Promise.resolve(); });
  const dialog = document.body.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain('This executor session does not exist; it may have been deleted.');
  expect(dialog?.textContent).not.toContain('executor-session-http-404');
  // 会话已经没了：重试读不回来，弹窗主按钮是返回。
  expect(dialog?.querySelector('[data-executor-session-error-leave]')?.textContent).toContain('Back');
  expect(dialog?.textContent).not.toContain('Retry');

  await flush(() => {
    (dialog?.querySelector('[data-executor-session-error-leave]') as HTMLButtonElement | null)?.click();
  });
  expect(back).toHaveBeenCalledTimes(1);

  // 关掉弹窗后页内也留着同一条出路，并把原因写在卡片里。
  await flush(() => {
    (dialog?.querySelector('button[aria-label="Close"]') as HTMLButtonElement | null)?.click();
  });
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  expect(page.query('[data-executor-session-read-error]')?.textContent).toContain('does not exist');
  const card = page.query('[data-executor-session-error]') as HTMLElement;
  expect(card.textContent).not.toContain('Retry');
  await flush(() => { (page.query('[data-executor-session-error-back]') as HTMLButtonElement).click(); });
  expect(back).toHaveBeenCalledTimes(2);
  page.unmount();
  vi.unstubAllGlobals();
});

it('keeps retry as the primary entry for a read failure that can still succeed', async () => {
  const fetchMock = vi.fn(async () => { throw new Error('offline'); });
  vi.stubGlobal('fetch', fetchMock);
  const back = vi.fn();
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={fallbackTranslate} onBack={back} />);
  await flush(async () => { await Promise.resolve(); });
  const dialog = document.body.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain('offline');
  expect(dialog?.querySelector('[data-executor-session-error-leave]')).not.toBeNull();
  const calls = fetchMock.mock.calls.length;
  await flush(() => {
    (dialog?.querySelector('[data-executor-session-error-retry]') as HTMLButtonElement | null)?.click();
  });
  await flush(async () => { await Promise.resolve(); });
  expect(fetchMock.mock.calls.length).toBeGreaterThan(calls);
  expect(back).not.toHaveBeenCalled();
  page.unmount();
  vi.unstubAllGlobals();
});

it('keeps the session page and reports a failed join in a dialog', async () => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === '/dsh-invest/executor-sessions/es_1/link' && init?.method === 'POST') {
      return new Response(JSON.stringify({ code: 'link-failed' }), { status: 404, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify(view), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  await flush(() => { setSessionId('agent-2'); });
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={coreTranslatorFor('zh')} />);
  await flush(async () => { await Promise.resolve(); });
  const join = page.query('[data-session-agent-join]') as HTMLButtonElement;
  await flush(() => { join.click(); });
  await flush(async () => { await Promise.resolve(); });
  // 会话本身没受影响：页还在，只是多了一个弹窗。
  expect(page.query('[data-session-shell]')).not.toBeNull();
  const dialog = document.body.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain('加入失败：执行会话不可用或已经停止。');
  expect(page.text()).not.toContain('执行会话读取失败');
  await flush(() => {
    (dialog?.querySelector('button[aria-label="关闭"]') as HTMLButtonElement | null)?.click();
  });
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  page.unmount();
  await flush(() => { setSessionId(undefined); });
  vi.unstubAllGlobals();
});

it('does not offer join on a terminal session the host will refuse', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...view, status: 'stopped' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })));
  await flush(() => { setSessionId('agent-2'); });
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={coreTranslatorFor('zh')} />);
  await flush(async () => { await Promise.resolve(); });
  expect(page.query('[data-session-agent-join]')).toBeNull();
  page.unmount();
  await flush(() => { setSessionId(undefined); });
  vi.unstubAllGlobals();
});

it('keeps the session page and reports a failed stop in a dialog', async () => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === '/dsh-invest/executor-sessions/es_1/stop' && init?.method === 'POST') {
      return new Response(JSON.stringify({ code: 'invalid-state' }), { status: 500, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify(view), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={coreTranslatorFor('zh')} />);
  await flush(async () => { await Promise.resolve(); });
  await flush(async () => {
    (page.query('[data-session-stop]') as HTMLButtonElement).click();
    await Promise.resolve();
  });
  await flush(async () => { await Promise.resolve(); });
  expect(page.query('[data-session-shell]')).not.toBeNull();
  const dialog = document.body.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain('停止失败：宿主返回 HTTP 500。');
  page.unmount();
  vi.unstubAllGlobals();
});

it('keeps the session page and shows an inline error when a decision fails', async () => {
  const pendingView = { ...view, approvals: [{ actionId: 'act-2', target: { kind: 'executor' as const, executorId: 'paper:binance:linear-usdt', accountId: 'a1' }, remainingMs: 60_000, policy: 'auto-reject' }] };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('/approvals/act-2') && init?.method === 'POST') {
      return new Response(JSON.stringify({ ok: false, message: 'decide failed' }), { status: 500, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify(pendingView), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={translatorFor('zh')} />);
  await flush(async () => { await Promise.resolve(); });
  await flush(() => { (page.query('[data-approval-action="allow"]') as HTMLButtonElement).click(); });
  await flush(async () => { await Promise.resolve(); });
  expect(page.query('[data-session-shell]')).not.toBeNull();
  expect(page.text()).toContain('操作失败');
  expect(page.text()).not.toContain('执行会话读取失败');
  vi.unstubAllGlobals();
});

it('票据标的按执行器市场取目录，清单到达前不挂空标的的票', async () => {
  const perpView = {
    ...view,
    executors: [{ ...view.executors[0], marketType: 'linear-usdt' }],
    actions: [{
      actionId: 'act-order',
      name: 'order.place',
      owner: 'executor',
      inputSchema: {},
      riskClass: 'write',
      target: { kind: 'executor' as const, executorId: 'paper:binance:linear-usdt', accountId: 'a1' },
      executorId: 'paper:binance:linear-usdt',
      accountId: 'a1',
      available: true,
      kind: 'perp',
      pluginId: 'binance',
      mode: 'paper' as const,
      capabilities: {},
    }],
  };
  let releaseCatalog: (() => void) | undefined;
  const catalogGate = new Promise<void>((resolve) => { releaseCatalog = resolve; });
  const urls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    if (url.includes('/catalog/search')) {
      await catalogGate;
      return new Response(JSON.stringify({
        rows: [
          { ticker: '0G/BNB', market: 'spot', quote: 'BNB', status: 'halted' },
          { ticker: 'BTC/USDT:USDT', market: 'linear-usdt', status: 'trading' },
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify(perpView), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  globalThis.localStorage?.clear();
  await flush(() => { setSessionId('session-market'); });
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={translatorFor('zh')} />);
  await flush(async () => { await Promise.resolve(); });
  expect(urls.some((url) => url.includes('/catalog/search') && url.includes('market=linear-usdt'))).toBe(true);
  await flush(() => { (page.query('[data-dock-fold]') as HTMLButtonElement).click(); });
  expect(page.text()).toContain('正在读取可交易标的');

  await flush(async () => { releaseCatalog?.(); await Promise.resolve(); });
  const dockText = page.query('[data-dock]')?.textContent ?? '';
  expect(dockText).toContain('BTC/USDT:USDT');
  expect(dockText).not.toContain('0G/BNB');
  page.unmount();
  await flush(() => { setSessionId(undefined); });
  vi.unstubAllGlobals();
});

it('按 agent session 记住标的：切回另一个会话时恢复它自己的选择', async () => {
  const perpView = {
    ...view,
    executors: [{ ...view.executors[0], marketType: 'linear-usdt' }],
    actions: [{
      actionId: 'act-order',
      name: 'order.place',
      owner: 'executor',
      inputSchema: {},
      riskClass: 'write',
      target: { kind: 'executor' as const, executorId: 'paper:binance:linear-usdt', accountId: 'a1' },
      executorId: 'paper:binance:linear-usdt',
      accountId: 'a1',
      available: true,
      kind: 'perp',
      pluginId: 'binance',
      mode: 'paper' as const,
      capabilities: {},
    }],
  };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/catalog/search')) {
      return new Response(JSON.stringify({
        rows: [
          { ticker: 'BTC/USDT:USDT', market: 'linear-usdt', status: 'trading' },
          { ticker: 'ETH/USDT:USDT', market: 'linear-usdt', status: 'trading' },
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify(perpView), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  globalThis.localStorage?.clear();
  rememberTicketInstrument('session-b', undefined, 'es_1', 'paper:binance:linear-usdt', {
    venue: 'binance', market: 'linear-usdt', ticker: 'ETH/USDT:USDT',
  });
  await flush(() => { setSessionId('session-a'); });
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={translatorFor('zh')} />);
  await flush(async () => { await Promise.resolve(); });
  await flush(async () => { await Promise.resolve(); });
  await flush(() => { (page.query('[data-dock-fold]') as HTMLButtonElement).click(); });
  expect(readTicketInstrument('session-a', undefined, 'es_1', 'paper:binance:linear-usdt')).toEqual({
    venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT',
  });

  await flush(() => { setSessionId('session-b'); });
  await flush(async () => { await Promise.resolve(); });
  await flush(async () => { await Promise.resolve(); });
  const dockText = page.query('[data-dock]')?.textContent ?? '';
  expect(dockText).toContain('ETH/USDT:USDT');
  expect(readTicketInstrument('session-b', undefined, 'es_1', 'paper:binance:linear-usdt')).toEqual({
    venue: 'binance', market: 'linear-usdt', ticker: 'ETH/USDT:USDT',
  });
  page.unmount();
  await flush(() => { setSessionId(undefined); });
  vi.unstubAllGlobals();
});

it('keeps the dock collapsed state and tab across top-tab switches', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(view), { status: 200, headers: { 'content-type': 'application/json' } })));
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={translatorFor('zh')} />);
  await flush(async () => { await Promise.resolve(); });
  await flush(() => { (page.query('[data-dock-fold]') as HTMLButtonElement).click(); });
  await flush(() => { (page.query('[data-dock-tab="positions"]') as HTMLButtonElement).click(); });
  await flush(() => { (page.query('[data-dock-fold]') as HTMLButtonElement).click(); });
  expect(page.query('[data-dock]')?.getAttribute('data-collapsed')).toBe('true');
  await flush(() => { (page.query('[data-view-tab="trade"]') as HTMLButtonElement).click(); });
  expect(page.query('[data-dock]')?.getAttribute('data-collapsed')).toBe('true');
  expect(page.query('[data-dock-tab="positions"]')?.getAttribute('aria-selected')).toBe('true');
  vi.unstubAllGlobals();
});

it('offers Stop only while the session is running, and drops it after the stop lands', async () => {
  let status: 'running' | 'stopped' = 'running';
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === '/dsh-invest/executor-sessions/es_1/stop' && init?.method === 'POST') {
      status = 'stopped';
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ ...view, status }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={translatorFor('zh')} />);
  await flush(async () => { await Promise.resolve(); });
  const stop = page.query('[data-session-stop]') as HTMLButtonElement;
  expect(stop).not.toBeNull();
  await flush(async () => { stop.click(); await Promise.resolve(); });
  expect(fetchMock.mock.calls.some(([input, init]) => String(input) === '/dsh-invest/executor-sessions/es_1/stop' && init?.method === 'POST')).toBe(true);
  await flush(async () => { await Promise.resolve(); });
  expect(page.query('[data-session-stop]')).toBeNull();
  page.unmount();
  vi.unstubAllGlobals();
});

it('does not offer Stop for a created or terminal session', async () => {
  for (const status of ['created', 'stopped', 'failed'] as const) {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...view, status }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={translatorFor('zh')} />);
    await flush(async () => { await Promise.resolve(); });
    expect(page.query('[data-session-stop]'), status).toBeNull();
    page.unmount();
  }
  vi.unstubAllGlobals();
});

it('reads the view again when the host reports an executor display action', async () => {
  let link: { status: string; sessionIds?: readonly string[] } = { status: 'none' };
  const fetchMock = vi.fn(async (_input?: RequestInfo | URL, _init?: RequestInit) => new Response(
    JSON.stringify({ ...view, link }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  ));
  vi.stubGlobal('fetch', fetchMock);
  const shell = mountShell(new TestCtx(), {
    WebSocketImpl: RecordingSocket as unknown as new (url: string) => WebSocketLike,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  });
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={translatorFor('zh')} />);
  await flush(async () => { await Promise.resolve(); });
  expect(page.query('[data-link-status]')?.getAttribute('data-link-status')).toBe('none');
  /** 只数「读整条会话快照」的那条请求（别把权益/统计这些小接口算进来）。 */
  const viewReads = (): number => fetchMock.mock.calls
    .filter(([input]) => String(input) === '/dsh-invest/executor-sessions/es_1').length;
  const before = viewReads();

  // 别的页面的动作不该让这里白读一次。
  await flush(() => { RecordingSocket.last?.deliver({ ch: 'evt', topic: 'display', action: 'chart.set_symbol' }); });
  await flush(async () => { await Promise.resolve(); });
  expect(viewReads()).toBe(before);

  // 连接成功：标题末尾的徽标必须跟着变，而不是停在「未连接」。
  link = { status: 'linked', sessionIds: ['agent-1'] };
  await flush(() => { RecordingSocket.last?.deliver({ ch: 'evt', topic: 'display', action: 'executor.link' }); });
  await flush(async () => { await Promise.resolve(); });
  expect(page.query('[data-link-status]')?.getAttribute('data-link-status')).toBe('linked');
  expect(viewReads()).toBe(before + 1);

  // 旧名字的停止动作对 JSONL 会话也一样生效，同一个页面别漏掉它。
  await flush(() => { RecordingSocket.last?.deliver({ ch: 'evt', topic: 'display', action: 'session.stop' }); });
  await flush(async () => { await Promise.resolve(); });
  expect(viewReads()).toBe(before + 2);
  page.unmount();
  shell.dispose();
  vi.unstubAllGlobals();
});

it('lists every connected agent session by title and switches to the chosen one', async () => {
  const linked = { ...view, link: { status: 'linked' as const, sessionIds: ['agent-1', 'agent-2'] } };
  vi.stubGlobal('fetch', vi.fn(async (_input?: RequestInfo | URL, _init?: RequestInit) => new Response(
    JSON.stringify(linked),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )));
  const openSession = vi.fn();
  // 固定的 updatedAt：替身每读一次都变时间会让快照身份永远在变（真实宿主不会）。
  const now = Date.now();
  let disposeDirectory = (): void => { /* 下面的 flush 里赋值 */ };
  await flush(() => {
    setSessionId('agent-1');
    setUiWorkspace({ openSession });
    disposeDirectory = installSessionDirectory({
      list: {
        getSnapshot: () => ({
          byId: {
            'agent-1': { displayTitle: '主策略会话', running: true, updatedAt: now - 60_000 },
            'agent-2': { displayTitle: '研究会话', running: false, updatedAt: now - 2 * 60 * 60_000 },
          },
        }),
        subscribe: () => () => { /* 用例不推目录更新 */ },
      },
    });
  });
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={translatorFor('zh')} />);
  await flush(async () => { await Promise.resolve(); });
  const trigger = page.query('[data-session-agent-menu]') as HTMLButtonElement;
  expect(trigger).not.toBeNull();
  await flush(() => { trigger.click(); });
  const rows = [...document.body.querySelectorAll('[data-session-agent-row]')];
  expect(rows).toHaveLength(2);
  expect(rows[0]?.textContent).toContain('主策略会话');
  expect(rows[0]?.textContent).toContain('当前会话');
  expect(rows[1]?.textContent).toContain('研究会话');

  const buttons = [...document.body.querySelectorAll('[role="menuitem"]')] as HTMLButtonElement[];
  await flush(() => { buttons[1]!.click(); });
  expect(openSession).toHaveBeenCalledWith('agent-2');
  page.unmount();
  await flush(() => {
    disposeDirectory();
    setUiWorkspace(undefined);
    setSessionId(undefined);
  });
  vi.unstubAllGlobals();
});

it('offers join at the title tail only for a session that is not linked', async () => {
  const linked = { ...view, link: { status: 'linked' as const, sessionIds: ['agent-1'] } };
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), ...(init === undefined ? {} : { init }) });
    if (String(input) === '/dsh-invest/executor-sessions/es_1/link' && init?.method === 'POST') {
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify(linked), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  await flush(() => { setSessionId('agent-1'); });
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={translatorFor('zh')} />);
  await flush(async () => { await Promise.resolve(); });
  // 已连接的就是当前会话：标题末尾只有状态，没有「加入」。
  expect(page.query('[data-session-agent-join]')).toBeNull();

  await flush(() => { setSessionId('agent-2'); });
  const join = page.query('[data-session-agent-join]') as HTMLButtonElement;
  expect(join).not.toBeNull();
  expect(join.textContent).toContain('加入');
  await flush(() => { join.click(); });
  await flush(async () => { await Promise.resolve(); });
  const linkCall = calls.find((call) => call.url === '/dsh-invest/executor-sessions/es_1/link');
  expect(linkCall?.init?.method).toBe('POST');
  expect(JSON.parse(String(linkCall?.init?.body))).toEqual({ agentSessionId: 'agent-2' });

  page.unmount();
  await flush(() => { setSessionId(undefined); });
  vi.unstubAllGlobals();
});

it('offers the account filter on the equity card when the session has several accounts', async () => {
  const twoAccounts = {
    ...view,
    executors: [
      ...view.executors,
      { ...view.executors[0], executorId: 'paper:binance:spot', accountId: 'a2', kind: 'spot' },
    ],
    accounts: [
      ...view.accounts,
      { ...view.accounts[0], accountId: 'a2', executorId: 'paper:binance:spot', label: 'Binance Spot' },
    ],
  };
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(twoAccounts), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })));
  const page = mount(<ExecutorSessionPage executorSessionId="es_1" t={translatorFor('zh')} />);
  await flush(async () => { await Promise.resolve(); });
  await flush(() => { (page.query('[data-view-tab="trade"]') as HTMLButtonElement).click(); });
  expect(page.query('[data-testid="session-equity-account"]')).not.toBeNull();
  page.unmount();
  vi.unstubAllGlobals();
});

it('accountStatsOf 透传快照里的冻结资金、已实现盈亏、保证金、风险率，并以账户 dayPnl 兜底', () => {
  const snapshot = {
    ...view,
    accounts: [{
      ...view.accounts[0], availableCash: '90', buyingPower: '200', frozenCash: '10',
      realizedPnl: '5', dayPnl: '2', margin: '50', maintenanceMargin: '20', riskRatio: '0.25',
    }],
    portfolio: { ...view.portfolio, byAccount: [{ accountId: 'a1', equity: '1000', exposure: '0', unrealizedPnl: '0' }] },
  };
  const stats = accountStatsOf(snapshot as unknown as ExecutorSessionView);
  expect(stats['a1']).toMatchObject({
    availableCash: 90, buyingPower: 200, frozenCash: 10,
    realizedPnl: 5, dayPnl: 2, margin: 50, maintenanceMargin: 20, riskRatio: 0.25,
  });
});

it('账户统计沿用结算币敞口，跳过未读取的实盘账户', () => {
  const snapshot = {
    ...view,
    accounts: [{ accountId: 'a1' }, { accountId: 'a2' }],
    positions: [{ accountId: 'a1', notional: '200' }],
    portfolio: { ...view.portfolio, byAccount: [
      { accountId: 'a1', equity: '1', exposure: '0.0032', unrealizedPnl: '0.0008' },
      { accountId: 'a2', equity: null, exposure: '', unrealizedPnl: '' },
    ] },
  };
  expect(accountStatsOf(snapshot as unknown as ExecutorSessionView)).toEqual({
    a1: { equity: 1, positionsValue: 0.0032, pnl: 0.0008 },
  });
});
