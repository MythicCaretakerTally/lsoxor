// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type {
  AccountView, ActionView, ApprovalView, ExecutorSessionView, ExecutorView, FillView, InboxView, OrderView,
} from 'dsh-invest-executor-api';

export const HM = 'paper:binance:linear-usdt';
export const SPOT = 'live:binance:spot';
export const HK = 'live:longbridge:stock';

const BTC_REF = { venue: 'binance', ticker: 'BTCUSDT' } as const;
const HK_REF = { venue: 'longbridge', market: 'stock', ticker: '0700.HK' } as const;

export function executor(id: string, pluginId: string, kind: string, accountId: string, mode: 'paper' | 'live' = 'paper'): ExecutorView {
  return { executorId: id, pluginId, kind, mode, accountId, venue: pluginId, health: 'ok' };
}

export function account(id: string, executorId = id, currency = 'USDT', equity = '1000'): AccountView {
  return { accountId: id, executorId, label: executorId, mode: 'paper', venue: executorId, equity, currency };
}

function actionView(executorId: string, accountId: string, kind: string, pluginId: string, mode: 'paper' | 'live'): ActionView {
  return {
    actionId: `act-order-${executorId}`, name: 'order.place', owner: 'executor',
    inputSchema: { type: 'object' }, riskClass: 'write',
    target: { kind: 'executor', executorId, accountId }, executorId, accountId,
    available: true, kind, pluginId, mode,
    capabilities: { instruments: [{ symbol: kind === 'perp' || kind === 'spot' ? 'BTCUSDT' : kind === 'hk' ? '0700.HK' : '600519.SH' }] },
  };
}

export function sessionView(): ExecutorSessionView {
  const executors = [
    executor(HM, 'binance', 'perp', 'a1'),
    executor(SPOT, 'binance', 'spot', 'a2', 'live'),
    executor(HK, 'longbridge', 'hk', 'a3', 'live'),
  ];
  const accounts = [account('a1', HM), account('a2', SPOT), account('a3', HK, 'HKD', '42500')];
  const inbox: InboxView[] = [
    { actionId: 'act-1', name: 'order.place', status: 'settled', result: 'accepted', actor: 'human', admission: 'next-step', target: { kind: 'executor', executorId: HM, accountId: 'a1' }, executorId: HM, accountId: 'a1', mode: 'paper', kind: 'perp', pluginId: 'binance', time: 1 },
    { actionId: 'act-2', name: 'order.place', status: 'pending', actor: 'agent', admission: 'next-step', target: { kind: 'executor', executorId: HK, accountId: 'a3' }, executorId: HK, accountId: 'a3', mode: 'live', kind: 'hk', pluginId: 'longbridge', time: 2 },
  ];
  const approvals: ApprovalView[] = [
    { actionId: 'act-2', target: { kind: 'executor', executorId: HK, accountId: 'a3' }, order: 'BUY 100 0700.HK · limit 380.20', notional: 'HK$38,020', reason: '超过本会话单笔上限 HK$30,000', remainingMs: 300_000, policy: 'human-approval', deadline: Date.now() + 300_000 },
  ];
  return {
    executorSessionId: 'es_1', asOfSeq: 2, status: 'running', title: '多市场组合', link: { status: 'none' },
    clock: {
      status: 'running', scheduleKind: 'every',
      schedule: { kind: 'every', everyMs: 60_000 },
      nextAt: 60_000, lastTickAt: 2, lastCause: 'schedule',
      coalescedCount: 0, barCount: 0,
    },
    executors, accounts,
    actions: [
      actionView(HM, 'a1', 'perp', 'binance', 'paper'),
      actionView(SPOT, 'a2', 'spot', 'binance', 'live'),
      actionView(HK, 'a3', 'hk', 'longbridge', 'live'),
    ],
    inbox,
    orders: [
      { clientOrderId: 'c1', executorId: HM, accountId: 'a1', mode: 'paper', status: 'ack', qty: '0.05', price: '68420', instrument: BTC_REF, side: 'buy', time: 1 },
      { clientOrderId: 'c2', executorId: SPOT, accountId: 'a2', mode: 'live', status: 'partial', qty: '0.08', price: '67900', instrument: BTC_REF, side: 'buy', time: 2 },
      { clientOrderId: 'c3', executorId: HK, accountId: 'a3', mode: 'live', status: 'filled', qty: '100', price: '380.20', instrument: HK_REF, side: 'buy', time: 2 },
    ],
    fills: [
      { fillId: 'f1', orderId: 'c3', executorId: HK, accountId: 'a3', mode: 'live', qty: '100', price: '380.20', fee: '5', instrument: HK_REF, side: 'buy', source: 'session', time: 2 },
    ],
    positions: [
      { executorId: HK, accountId: 'a3', instrument: HK_REF, mode: 'live', qty: '100', avg: '380.20', mark: '381', unrealizedPnl: '80', notional: '38100' },
    ],
    portfolio: {
      asOfSeq: 2, currency: 'mixed', equity: '233292', unrealizedPnl: '104.56', exposure: '3421',
      openOrders: 2, pendingApprovals: 1,
      byAccount: [
        { executorId: HM, accountId: 'a1', mode: 'paper', currency: 'USDT', equity: '10842.20', unrealizedPnl: '12', exposure: '3421' },
        { executorId: SPOT, accountId: 'a2', mode: 'live', currency: 'USDT', equity: '12450', unrealizedPnl: '0', exposure: '0' },
        { executorId: HK, accountId: 'a3', mode: 'live', currency: 'HKD', equity: '42500', unrealizedPnl: '92.56', exposure: '38100' },
      ],
    },
    approvals,
    reconcile: [],
    subscriptions: [],
    injects: [],
    attention: [],
    connectivity: { scheduler: 'unknown', venue: 'unknown', watch: 'unknown' },
    activity: [],
  };
}

export function withPendingApproval(view: ExecutorSessionView): ExecutorSessionView {
  const pending: ApprovalView = {
    actionId: 'act-2', target: { kind: 'executor', executorId: HK, accountId: 'a3' },
    order: 'BUY 100 0700.HK · limit 380.20', notional: 'HK$38,020',
    reason: '超过本会话单笔上限 HK$30,000', remainingMs: 300_000, policy: 'human-approval', deadline: Date.now() + 300_000,
  };
  return { ...view, approvals: [pending] };
}

export function withManyActions(count: number, view: ExecutorSessionView): ExecutorSessionView {
  const inbox: InboxView[] = Array.from({ length: count }, (_, i) => ({
    actionId: `act-${i}`, name: 'order.place', status: 'settled', result: 'accepted',
    actor: 'human', admission: 'next-step',
    target: { kind: 'executor', executorId: HM, accountId: 'a1' },
    executorId: HM, accountId: 'a1', mode: 'paper', kind: 'perp', pluginId: 'binance', time: i,
  }));
  return { ...view, inbox, approvals: [], fills: [], reconcile: [] };
}

/** 本地正午，跨天时日期键稳定；索引越大越新。 */
function recordTime(index: number): number {
  return new Date(2026, 10, 18 + Math.floor(index / 10), 12, index % 10, 0).getTime();
}

export function withManyOrders(count: number, view: ExecutorSessionView): ExecutorSessionView {
  const orders: OrderView[] = Array.from({ length: count }, (_, index) => {
    const buy = index % 2 === 0;
    return {
      clientOrderId: `c${String(index + 1).padStart(3, '0')}`,
      executorId: buy ? HM : HK,
      accountId: buy ? 'a1' : 'a3',
      mode: buy ? 'paper' : 'live',
      status: index % 5 === 0 ? 'canceled' : index % 3 === 0 ? 'filled' : 'ack',
      side: buy ? 'buy' : 'sell',
      qty: '1',
      price: String(100 + index),
      instrument: buy ? BTC_REF : HK_REF,
      time: recordTime(index),
    };
  });
  return { ...view, orders };
}

export function withManyFills(count: number, view: ExecutorSessionView): ExecutorSessionView {
  const fills: FillView[] = Array.from({ length: count }, (_, index) => ({
    fillId: `f${String(index + 1).padStart(3, '0')}`,
    orderId: `c${String(index + 1).padStart(3, '0')}`,
    executorId: index % 2 === 0 ? HM : HK,
    accountId: index % 2 === 0 ? 'a1' : 'a3',
    mode: index % 2 === 0 ? 'paper' : 'live',
    qty: '1',
    price: String(100 + index),
    fee: '0.1',
    instrument: index % 3 === 0 ? BTC_REF : HK_REF,
    side: index % 2 === 0 ? 'buy' : 'sell',
    source: index % 4 === 0 ? 'external' : 'session',
    time: recordTime(index),
  }));
  return { ...view, fills };
}

export function mount(element: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root: Root | undefined;
  act(() => { root = createRoot(container); root.render(element); });
  return {
    container,
    text: () => container.textContent ?? '',
    query: (selector: string) => container.querySelector(selector) ?? document.querySelector(selector),
    queryAll: (selector: string) => {
      const inside = [...container.querySelectorAll(selector)];
      return inside.length > 0 ? inside : [...document.querySelectorAll(selector)];
    },
    rerender(next: ReactElement) { act(() => root?.render(next)); },
    unmount() { act(() => root?.unmount()); container.remove(); },
  };
}

export async function flush(fn: () => void | Promise<void>): Promise<void> {
  await act(async () => { await fn(); });
}

import type { OrderForm, OrderFormPreview, OrderFormPreviewRequest } from 'dsh-invest-executor-api';

/** 测试默认的下单表单：限价 / 市价、无整手约束的最小形状。 */
export const TEST_ORDER_FORM: OrderForm = {
  currency: 'USDT',
  entries: [
    { type: 'limit', fields: ['price', 'reduceOnly'] },
    { type: 'market', reference: 'last', fields: ['reduceOnly'] },
  ],
  quantity: { unit: 'coin', minQty: 0, step: 0 },
  price: { tick: 0.1 },
  settlement: { days: 0 },
  feeds: ['book', 'ticker'],
};

export function ticketFormFor(_accountId: string, _ticker: string): Promise<OrderForm | null> {
  return Promise.resolve(TEST_ORDER_FORM);
}

export function ticketPreviewFor(_request: OrderFormPreviewRequest): Promise<OrderFormPreview | null> {
  return Promise.resolve({ ok: true });
}
