// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ApprovalView, InboxView, ReconcileView } from 'dsh-invest-executor-api';

export const PERP = 'paper:binance:linear-usdt';
export const HK = 'live:longbridge:stock';

export function inbox(overrides: Partial<InboxView> = {}): InboxView {
  return {
    actionId: 'act-1', name: 'order.place', status: 'settled', result: 'accepted',
    actor: 'human', admission: 'next-step',
    target: { kind: 'executor', executorId: PERP, accountId: 'a-perp' },
    executorId: PERP, accountId: 'a-perp',
    mode: 'paper', kind: 'perp', pluginId: 'binance', time: 1_000,
    ...overrides,
  };
}
export function approval(overrides: Partial<ApprovalView> = {}): ApprovalView {
  return {
    actionId: 'act-1', target: { kind: 'executor', executorId: PERP, accountId: 'a-perp' },
    order: 'BUY 100 0700.HK · limit 380.20', notional: 'HK$38,020',
    reason: '超过本会话单笔上限 HK$30,000', remainingMs: 300_000, policy: 'human-approval',
    deadline: 301_000,
    ...overrides,
  };
}
export function reconcile(overrides: Partial<ReconcileView> = {}): ReconcileView {
  return {
    status: 'drift', driftId: 'd1', decision: 'adopt', policyId: 'auto-review',
    executorId: HK, accountId: 'a-hk',
    driftClass: 'external-position', instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' },
    diff: [{ field: 'position.0700.HK', local: '0', external: '100' }],
    seq: 1,
    ...overrides,
  };
}
export function mount(element: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root: Root | undefined;
  act(() => { root = createRoot(container); root.render(element); });
  return {
    container,
    text: () => container.textContent ?? '',
    query: (selector: string) => container.querySelector(selector),
    queryAll: (selector: string) => [...container.querySelectorAll(selector)],
    rerender(next: ReactElement) { act(() => root?.render(next)); },
    unmount() { act(() => root?.unmount()); container.remove(); },
  };
}
