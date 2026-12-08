// free signals: https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { vi } from 'vitest';
import { expect, it } from 'vitest';
import { registerExecutorUi } from 'dsh-invest-executor-ui';
import { buildDockViews } from '../src/views.tsx';
import { ChatView } from '../src/ChatView.tsx';
import { RecordsView } from '../src/RecordsView.tsx';
import { createSessionUiState, reduceSessionUi } from '../src/state.ts';
import { flush, mount, sessionView, ticketFormFor } from './helpers.ts';

it('renders executor-provided ticket, position, and order cards', async () => {
  const view = { ...sessionView(), approvals: [] };
  const ui = reduceSessionUi(createSessionUiState({ executorIds: view.executors.map((entry) => entry.executorId), accountIds: view.accounts.map((entry) => entry.accountId) }), { type: 'open' });
  const dispose = [
    registerExecutorUi({
      pluginId: 'binance', kind: 'perp',
      Ticket: () => <div data-plugin-ui="ticket">plugin ticket</div>,
      PositionCard: () => <div data-plugin-ui="position">plugin position</div>,
      OrderCard: () => <div data-plugin-ui="order">plugin order</div>,
    }),
  ];
  try {
    const dock = buildDockViews({ loadOrderForm: ticketFormFor, t: (key: string) => key, view, ui, onSubmitTicket: () => {} });
    const ticketView = mount(<>{dock.order}</>);
    await flush(() => {});
    expect(ticketView.container.innerHTML).toContain('data-plugin-ui="ticket"');
    ticketView.unmount();

    const positions = renderToStaticMarkup(<>{dock.positions}</>);
    // 默认只选了 HM，而测试夹具的持仓在 HK 上；把 HK 也选上再画一次。
    expect(positions).not.toContain('data-plugin-ui="position"');
    const withHk = reduceSessionUi(ui, { type: 'toggle-executor', id: view.executors[2]!.executorId });
    const hkDispose = registerExecutorUi({
      pluginId: 'longbridge', kind: 'hk',
      PositionCard: () => <div data-plugin-ui="position">plugin position</div>,
    });
    try {
      expect(renderToStaticMarkup(<>{buildDockViews({ loadOrderForm: ticketFormFor, t: (key: string) => key, view, ui: withHk, onSubmitTicket: () => {} }).positions}</>))
        .toContain('data-plugin-ui="position"');
    } finally {
      hkDispose();
    }

    expect(renderToStaticMarkup(<>{dock.orders}</>)).toContain('data-plugin-ui="order"');

    const records = renderToStaticMarkup(<RecordsView t={(key: string) => key} view={view} kind="orders" filters={{}} onFilters={() => {}} />);
    expect(records).toContain('data-plugin-ui="order"');
    expect(records).toContain('data-record-custom="true"');

    const approval = {
      actionId: 'act-chat', target: { kind: 'executor' as const, executorId: 'paper:binance:linear-usdt', accountId: view.accounts[0]!.accountId },
      order: 'BUY 0.05 BTCUSDT', remainingMs: 60_000, policy: 'human-approval',
      orderView: {
        clientOrderId: 'act-chat', executorId: 'paper:binance:linear-usdt', accountId: view.accounts[0]!.accountId,
        mode: 'paper' as const, status: 'intent', qty: '0.05', price: '68420', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy' as const, orderType: 'limit' as const,
      },
    };
    const chat = renderToStaticMarkup(<ChatView t={(key: string) => key} view={{ ...view, approvals: [approval] }} mode="balanced" onMode={() => {}} selectedAccountIds={[]} />);
    expect(chat).toContain('data-plugin-ui="order"');
    expect(chat).not.toContain('data-approval-order>');
  } finally {
    for (const entry of dispose) entry();
  }
});

it('falls back to the generic ticket when no executor component is registered', () => {
  const view = { ...sessionView(), approvals: [] };
  const ui = reduceSessionUi(createSessionUiState({ executorIds: view.executors.map((entry) => entry.executorId) }), { type: 'open' });
  const dock = buildDockViews({ loadOrderForm: ticketFormFor, t: (key: string) => key, view, ui, onSubmitTicket: () => {} });
  expect(renderToStaticMarkup(<>{dock.order}</>)).not.toContain('data-plugin-ui="ticket"');
});

it('routes a plugin ticket intent through the session-ui ActionCall wrapper', async () => {
  const view = { ...sessionView(), approvals: [] };
  const base = createSessionUiState({ executorIds: view.executors.map((entry) => entry.executorId), accountIds: view.accounts.map((entry) => entry.accountId) });
  const ui = reduceSessionUi(base, { type: 'open' });
  const dispose = registerExecutorUi({
    pluginId: 'binance', kind: 'perp',
    Ticket: (props) => (
      <button type="button" data-plugin-submit onClick={() => { props.submit({ actionName: 'order.place', args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy' } }); }}>submit</button>
    ),
  });
  const onSubmitTicket = vi.fn();
  try {
    const dock = buildDockViews({ loadOrderForm: ticketFormFor, t: (key: string) => key, view, ui, onSubmitTicket });
    const tree = mount(<>{dock.order}</>);
    await flush(() => {});
    await flush(() => { (tree.query('[data-plugin-submit]') as HTMLButtonElement).click(); });
    expect(onSubmitTicket).toHaveBeenCalledWith(expect.objectContaining({
      name: 'order.place',
      actor: 'human',
      target: { kind: 'executor', executorId: view.executors[0]!.executorId, accountId: view.accounts[0]!.accountId },
      args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy' },
    }));
    tree.unmount();
  } finally {
    dispose();
  }
});

it('passes position close intent back to session-ui instead of submitting inside the card', async () => {
  const view = sessionView();
  const base = createSessionUiState({ executorIds: view.executors.map((entry) => entry.executorId), accountIds: view.accounts.map((entry) => entry.accountId) });
  const ui = reduceSessionUi(base, { type: 'toggle-executor', id: view.executors[2]!.executorId });
  const onPositionAction = vi.fn();
  const dispose = registerExecutorUi({
    pluginId: 'longbridge', kind: 'hk',
    PositionCard: (props) => (
      <button type="button" data-plugin-close onClick={() => { props.onAction?.({ kind: 'close', position: props.position }); }}>close</button>
    ),
  });
  try {
    const dock = buildDockViews({ loadOrderForm: ticketFormFor, t: (key: string) => key, view, ui, onSubmitTicket: () => {}, onPositionAction });
    const tree = mount(<>{dock.positions}</>);
    await flush(() => { (tree.query('[data-plugin-close]') as HTMLButtonElement).click(); });
    expect(onPositionAction).toHaveBeenCalledWith(expect.objectContaining({ instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' } }), 'close');
    tree.unmount();
  } finally {
    dispose();
  }
});

it('renders the generic ticket for stock, ETF, and prediction executors', () => {
  const base = { ...sessionView(), approvals: [] };
  const baseUi = reduceSessionUi(createSessionUiState({ executorIds: base.executors.map((entry) => entry.executorId), accountIds: base.accounts.map((entry) => entry.accountId) }), { type: 'open' });
  for (const kind of ['stock', 'etf', 'prediction'] as const) {
    const action = base.actions.find((entry) => entry.name === 'order.place')!;
    const view = { ...base, actions: [{ ...action, kind, pluginId: `fallback.${kind}` }] };
    const dock = buildDockViews({ loadOrderForm: ticketFormFor, t: (key: string) => key, view, ui: baseUi, onSubmitTicket: () => {} });
    expect(dock.orderKind).toBe('ticket');
    expect(renderToStaticMarkup(<>{dock.order}</>)).toContain('data-ticket');
  }
});

it('routes generic order controls to the order account and hides unavailable actions', async () => {
  const base = sessionView();
  const place = base.actions[0]!;
  const view = {
    ...base, orders: [base.orders[0]!],
    actions: [place, { ...place, name: 'order.cancel' }, { ...place, name: 'order.sync', available: false }],
  };
  const ui = createSessionUiState({ executorIds: [base.executors[0]!.executorId] });
  const onSubmitTicket = vi.fn();
  const dock = buildDockViews({ loadOrderForm: ticketFormFor, view, ui, onSubmitTicket });
  const rendered = mount(<>{dock.orders}</>);
  try {
    expect(rendered.query('[data-order-action="sync"]')).toBeNull();
    expect(rendered.query('[data-order-action="amend"]')).toBeNull();
    await flush(() => { (rendered.query('[data-order-action="cancel"]') as HTMLButtonElement).click(); });
    expect(onSubmitTicket).toHaveBeenCalledWith(expect.objectContaining({
      name: 'order.cancel', target: place.target, args: { clientOrderId: 'c1' },
    }));
  } finally {
    rendered.unmount();
  }
});
