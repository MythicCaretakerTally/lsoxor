// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 测试替身:一个够真的 ExecutorSessionView、一个可以切语言的假语言面、一个
 * React 挂载器。
 *
 * 用例一律 import `src/**`;不 import 核心或 session-ui。
 */
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type {
  ActivityEventView, ExecutorSessionView, ExecutorView,
} from 'dsh-invest-executor-api';
import type { LocaleFace } from '../../src/client/types.ts';

const HM = 'paper:binance:linear-usdt';
const HK = 'live:longbridge:stock';
const T0 = Date.UTC(2026, 10, 21, 6, 30, 0);

function executor(id: string, pluginId: string, kind: string, accountId: string, mode: 'paper' | 'live'): ExecutorView {
  return { executorId: id, pluginId, kind, mode, accountId, venue: pluginId, health: 'ok' };
}

function event(seq: number, offset: number, type: string, data: Record<string, unknown>): ActivityEventView {
  return { seq, time: T0 + offset, type, data };
}

/**
 * 一个含两个账户、两种币种、审批/持仓/委托/成交/事件流的会话。
 * @returns 视图。
 */
export function sessionView(): ExecutorSessionView {
  return {
    executorSessionId: 'es_1',
    asOfSeq: 10,
    status: 'running',
    title: '多市场组合',
    link: { status: 'linked', sessionIds: ['agent-1'] },
    clock: {
      status: 'running', scheduleKind: 'every', nextAt: T0 + 300_000, lastTickAt: T0 + 9_000,
      lastCause: 'schedule', coalescedCount: 0, barCount: 1,
    },
    executors: [executor(HM, 'binance', 'perp', 'a1', 'paper'), executor(HK, 'longbridge', 'stock', 'a2', 'live')],
    accounts: [
      { accountId: 'a1', executorId: HM, label: 'Binance Perp', mode: 'paper', venue: 'binance', equity: '10000', currency: 'USDT' },
      { accountId: 'a2', executorId: HK, label: 'Longbridge', mode: 'live', venue: 'longbridge', equity: '42500', currency: 'HKD' },
    ],
    actions: [
      {
        actionId: 'act-hm-place', name: 'order.place', owner: 'executor',
        inputSchema: { type: 'object', required: ['qty'], properties: { qty: { type: 'number' } } },
        riskClass: 'write', admission: 'next-step', available: true,
        kind: 'perp', pluginId: 'binance', mode: 'paper',
        target: { kind: 'executor', executorId: HM, accountId: 'a1' }, executorId: HM, accountId: 'a1',
      },
      {
        actionId: 'act-hk-cancel', name: 'order.cancel', owner: 'executor',
        inputSchema: { type: 'object' }, riskClass: 'write', admission: 'next-step', available: true,
        kind: 'stock', pluginId: 'longbridge', mode: 'live',
        target: { kind: 'executor', executorId: HK, accountId: 'a2' }, executorId: HK, accountId: 'a2',
      },
      {
        actionId: 'act-compose-status', name: 'session.status', owner: 'compose',
        inputSchema: { type: 'object' }, riskClass: 'display', available: true,
        kind: 'compose', pluginId: 'compose', mode: 'paper', target: { kind: 'compose' },
      },
    ],
    inbox: [
      {
        actionId: 'act-1', name: 'order.place', status: 'settled', result: 'accepted', actor: 'agent', admission: 'next-step',
        target: { kind: 'executor', executorId: HM, accountId: 'a1' }, executorId: HM, accountId: 'a1',
        mode: 'paper', kind: 'perp', pluginId: 'binance', time: T0 + 1_000,
      },
      {
        actionId: 'act-2', name: 'order.place', status: 'pending', actor: 'agent', admission: 'next-step',
        target: { kind: 'executor', executorId: HK, accountId: 'a2' }, executorId: HK, accountId: 'a2',
        mode: 'live', kind: 'stock', pluginId: 'longbridge', time: T0 + 7_000, rationale: '超过单笔上限',
      },
    ],
    orders: [
      { clientOrderId: 'c1', executorId: HM, accountId: 'a1', mode: 'paper', status: 'filled', qty: '0.05', price: '68000', filledQty: '0.05', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', orderType: 'limit', time: T0 + 3_000 },
      { clientOrderId: 'c2', executorId: HK, accountId: 'a2', mode: 'live', status: 'ack', qty: '100', price: '380.20', instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' }, side: 'sell', orderType: 'limit', time: T0 + 6_500 },
      { clientOrderId: 'c3', executorId: HM, accountId: 'a1', mode: 'paper', status: 'canceled', qty: '0.02', price: '69000', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'sell', time: T0 + 5_000 },
    ],
    fills: [
      { fillId: 'f1', orderId: 'c1', executorId: HM, accountId: 'a1', mode: 'paper', qty: '0.05', price: '68000', fee: '1.2', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', source: 'session', seq: 5, time: T0 + 4_000 },
      { fillId: 'f2', orderId: 'c2', executorId: HK, accountId: 'a2', mode: 'live', qty: '100', price: '380.20', fee: '5', instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' }, side: 'sell', source: 'external', seq: 9, time: T0 + 8_000 },
    ],
    positions: [
      { executorId: HM, accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, mode: 'paper', qty: '0.1', avg: '68000', mark: '68400', unrealizedPnl: '40', notional: '6840' },
      { executorId: HK, accountId: 'a2', instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' }, mode: 'live', qty: '-100', avg: '380', mark: '379', unrealizedPnl: '100', notional: '37900' },
    ],
    portfolio: {
      asOfSeq: 10,
      currency: 'mixed',
      equity: '',
      unrealizedPnl: '',
      exposure: '',
      openOrders: 1,
      pendingApprovals: 1,
      byAccount: [
        { executorId: HM, accountId: 'a1', mode: 'paper', currency: 'USDT', equity: '10000', unrealizedPnl: '120.5', exposure: '3000' },
        { executorId: HK, accountId: 'a2', mode: 'live', currency: 'HKD', equity: '42500', unrealizedPnl: '-80', exposure: '0' },
      ],
    },
    approvals: [
      {
        actionId: 'act-2', target: { kind: 'executor', executorId: HK, accountId: 'a2' },
        order: 'BUY 100 0700.HK · limit 380.20', notional: 'HK$38,020', reason: '超过本会话单笔上限',
        remainingMs: 90_000, policy: 'human-approval',
      },
      { actionId: 'act-9', target: { kind: 'compose' }, remainingMs: 0, policy: 'auto', outcome: 'approved' },
    ],
    reconcile: [
      {
        status: 'drift', driftId: 'd1', decision: 'escalate', policyId: 'record',
        executorId: HK, accountId: 'a2',
        diff: [{ field: 'qty', local: '100', external: '99' }, { field: 'price', local: '380', external: '381' }],
        seq: 9,
      },
    ],
    subscriptions: [],
    injects: [],
    attention: [],
    connectivity: { scheduler: 'running', venue: 'ok', watch: 'open' },
    activity: [
      event(1, 0, 'session/created', {}),
      event(2, 1_000, 'action/call', { actionId: 'act-1', name: 'order.place', actor: 'agent', admission: 'next-step', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, qty: '0.05', price: '68000', executorId: HM, accountId: 'a1', mode: 'paper', target: { kind: 'executor', executorId: HM, accountId: 'a1' } }),
      event(3, 2_000, 'action/result', { actionId: 'act-1', name: 'order.place', actor: 'agent', status: 'accepted', latencyMs: 42, accountId: 'a1' }),
      event(4, 3_000, 'order/ack', { clientOrderId: 'c1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, qty: '0.05', price: '68000', accountId: 'a1', mode: 'paper', status: 'ack' }),
      event(5, 4_000, 'fill/fill', { fillId: 'f1', clientOrderId: 'c1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, qty: '0.05', price: '68000', fee: '1.2', accountId: 'a1', mode: 'paper', source: 'session' }),
      event(6, 5_000, 'order/filled', { clientOrderId: 'c1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, accountId: 'a1', status: 'filled' }),
      event(7, 6_000, 'risk/assess', { verdict: 'allow', reason: 'within limits', accountId: 'a1' }),
      event(8, 7_000, 'error/raised', { code: 'E_TIMEOUT', text: 'venue timeout', accountId: 'a2' }),
      event(9, 8_000, 'reconcile/drift', { accountId: 'a2', status: 'drift' }),
      event(10, 9_000, 'market/bar', { instrument: { venue: 'binance', ticker: 'BTCUSDT' } }),
    ],
  };
}

/** 只保留第一个账户(单币种),用来测 KPI 汇总与权益构成条。 */
export function singleCurrencyView(): ExecutorSessionView {
  const view = sessionView();
  const first = view.accounts[0]!;
  return {
    ...view,
    accounts: [first],
    executors: [view.executors[0]!],
    portfolio: { ...view.portfolio, byAccount: [view.portfolio.byAccount[0]!] },
    positions: view.positions.filter((entry) => entry.accountId === first.accountId),
    orders: view.orders.filter((entry) => entry.accountId === first.accountId),
    fills: view.fills.filter((entry) => entry.accountId === first.accountId),
    approvals: view.approvals.filter((entry) => entry.outcome !== undefined),
    reconcile: [],
    activity: view.activity.filter((entry) => {
      const data = entry.data as Record<string, unknown>;
      return data['accountId'] === undefined || data['accountId'] === first.accountId;
    }),
  };
}

/**
 * 造一个可切语言的假语言面。
 * @returns 语言面与切换函数。
 */
export function makeLocaleFace(): { readonly face: LocaleFace; setLocale(locale: 'zh' | 'en'): void } {
  const dicts = new Map<string, Record<string, Record<string, string>>>();
  let locale: 'zh' | 'en' = 'zh';
  const listeners = new Set<() => void>();
  let version = 0;
  const face: LocaleFace = {
    register(namespace, entries) {
      dicts.set(namespace, entries);
      return () => { dicts.delete(namespace); };
    },
    bind(namespace) {
      return (key) => dicts.get(namespace)?.[locale]?.[key] ?? key;
    },
    getSnapshot: () => ({ locale, version }),
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  return {
    face,
    setLocale(next) {
      locale = next;
      version += 1;
      for (const listener of [...listeners]) listener();
    },
  };
}

/** 挂载一棵 React 树。 */
export function mount(element: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root: Root | undefined;
  act(() => { root = createRoot(container); root.render(element); });
  return {
    container,
    text: () => container.textContent ?? '',
    query: (selector: string) => container.querySelector(selector) as HTMLElement | null,
    queryAll: (selector: string) => [...container.querySelectorAll(selector)] as HTMLElement[],
    rerender(next: ReactElement) { act(() => root?.render(next)); },
    unmount() { act(() => root?.unmount()); container.remove(); },
  };
}

/** 在 act 里跑一次异步动作。 */
export async function flush(fn: () => void | Promise<void>): Promise<void> {
  await act(async () => { await fn(); });
}
