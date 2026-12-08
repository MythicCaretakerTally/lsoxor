// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ActionView } from 'dsh-invest-executor-api';

export function actionView(overrides: Partial<ActionView> = {}): ActionView {
  return {
    actionId: 'act-1', name: 'order.place', owner: 'executor', inputSchema: { type: 'object' }, riskClass: 'write',
    target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a-perp' },
    executorId: 'paper:binance:linear-usdt', accountId: 'a-perp',
    available: true, kind: 'perp', pluginId: 'binance', mode: 'paper',
    capabilities: { instruments: [{ symbol: 'BTCUSDT', label: 'BTC 永续' }] },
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
    rerender(next: ReactElement) { act(() => root?.render(next)); },
    unmount() { act(() => root?.unmount()); container.remove(); },
  };
}

import type { AccountView, ExecutorView, OrderForm, OrderFormPreview } from 'dsh-invest-executor-api';
import { createOrderFormDraft, type OrderFormDraft } from '../src/order-form.ts';
import type { OrderFormTicketProps } from '../src/OrderFormTicket.tsx';
import { translatorFor } from '../src/i18n.ts';

export const TEST_FORM: OrderForm = {
  currency: 'CNY',
  entries: [
    { type: 'limit', fields: ['price'] },
    { type: 'market', reference: 'last', fields: [] },
  ],
  quantity: { unit: 'share', minQty: 100, step: 100 },
  price: { tick: 0.01, bandBps: 1_000, prevClose: 10 },
  settlement: { days: 1 },
  feeds: ['book', 'ticker'],
};

export function formTicketProps(overrides: {
  readonly form?: OrderForm;
  readonly draft?: Partial<OrderFormDraft>;
  readonly preview?: OrderFormPreview | null;
  readonly submit?: (intent: { readonly actionName: string; readonly args: Readonly<Record<string, unknown>> }) => void;
  readonly onChange?: (next: OrderFormDraft) => void;
  readonly executor?: Partial<ExecutorView>;
  readonly account?: Partial<AccountView>;
  readonly instruments?: readonly { readonly symbol: string; readonly label?: string }[];
  readonly [key: string]: unknown;
} = {}): OrderFormTicketProps {
  const form = overrides.form ?? TEST_FORM;
  const executor: ExecutorView = {
    executorId: 'paper:test:stock', pluginId: 'test', kind: 'stock', mode: 'paper',
    accountId: 'a1', venue: 'test', health: 'ok', marketType: 'stock',
    ...(overrides.executor ?? {}),
  };
  const account: AccountView = {
    accountId: 'a1', executorId: executor.executorId, label: 'paper', mode: 'paper', venue: 'test',
    equity: '100000', currency: 'CNY', cash: '100000', availableCash: '100000',
    ...(overrides.account ?? {}),
  };
  const draft: OrderFormDraft = {
    ...createOrderFormDraft(form),
    instrument: overrides.instruments?.[0]?.symbol ?? '600519',
    ...(overrides.draft ?? {}),
  };
  return {
    t: translatorFor('zh'),
    form,
    draft,
    executor,
    account,
    action: actionView({ kind: 'stock', pluginId: 'test', target: { kind: 'executor', executorId: executor.executorId, accountId: 'a1' }, capabilities: { instruments: [{ symbol: '600519' }] } }),
    instruments: overrides.instruments ?? [{ symbol: '600519' }],
    preview: overrides.preview ?? null,
    onChange: overrides.onChange ?? (() => {}),
    submit: overrides.submit ?? (() => {}),
    ...Object.fromEntries(Object.entries(overrides).filter(([key]) => !['form', 'draft', 'preview', 'submit', 'onChange', 'executor', 'account', 'instruments'].includes(key))),
  } as OrderFormTicketProps;
}
