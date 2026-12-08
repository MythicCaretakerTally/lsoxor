import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { AccountView, ActionView, ExecutorView, OrderForm, OrderView, PositionView } from 'dsh-invest-executor-api';
import { createProviderExecutorUi, registerProviderExecutorUi } from '../src/provider-ui.tsx';
import { resolveExecutorUi } from '../src/registry.ts';
import type { TicketUiProps } from '../src/types.ts';

const executor: ExecutorView = {
  executorId: 'paper:acme:stock', pluginId: 'acme', kind: 'stock', mode: 'paper',
  accountId: 'a1', venue: 'acme', health: 'ok', marketType: 'stock',
};
const account: AccountView = {
  accountId: 'a1', executorId: executor.executorId, label: 'Acme paper', mode: 'paper',
  venue: 'acme', equity: '10000', currency: 'USD',
};
const action = {
  actionId: 'a1', name: 'order.place', actor: 'human', admission: 'next-step',
  target: { kind: 'executor', executorId: executor.executorId, accountId: account.accountId },
  args: {}, capabilities: { instruments: [{ symbol: 'AAPL' }] }, available: true,
  kind: 'stock', pluginId: 'acme', mode: 'paper',
} as unknown as ActionView;

const FORM: OrderForm = {
  currency: 'USD',
  entries: [
    { type: 'limit', fields: ['price'] },
    { type: 'market', reference: 'last', fields: [] },
  ],
  quantity: { unit: 'share', minQty: 1, step: 1 },
  price: { tick: 0.01 },
  settlement: { days: 1 },
  feeds: ['book', 'ticker'],
};

function ticketProps(overrides: Partial<TicketUiProps> = {}): TicketUiProps {
  return {
    executor, account, action, form: FORM, instruments: [{ symbol: 'AAPL' }], submit: () => {},
    ...overrides,
  };
}

it('registers every plugin pattern and removes them on dispose', () => {
  let dispose: (() => void) | undefined;
  registerProviderExecutorUi({ effect: (fn) => { dispose = fn(); } }, {
    patterns: ['acme', 'acme.*'], effectLabel: 'acme:executor-ui',
    provider: 'acme', mark: 'A', accent: '#123456', name: 'Acme',
  });
  try {
    for (const pluginId of ['acme', 'acme.sub']) {
      const ui = resolveExecutorUi(pluginId, 'stock');
      expect(ui.Ticket, pluginId).toBeTypeOf('function');
      expect(ui.PositionCard, pluginId).toBeTypeOf('function');
      expect(ui.OrderCard, pluginId).toBeTypeOf('function');
    }
  } finally {
    dispose?.();
  }
  expect(resolveExecutorUi('acme', 'stock').Ticket).toBeUndefined();
  expect(resolveExecutorUi('acme.sub', 'stock').Ticket).toBeUndefined();
});

it('renders the generic ticket with the provider header', () => {
  const { Ticket } = createProviderExecutorUi({ provider: 'acme', mark: 'A', accent: '#123456', name: 'Acme' });
  const html = renderToStaticMarkup(<Ticket {...ticketProps()} />);
  expect(html).toContain('data-executor-ui="acme"');
  expect(html).toContain('data-executor-ui-slot="ticket"');
  expect(html).toContain('Acme');
  expect(html).toContain('AAPL');
});

it('falls back to the minimal ticket for an unknown market kind', () => {
  const { Ticket } = createProviderExecutorUi({ provider: 'acme', mark: 'A', accent: '#123456', name: 'Acme' });
  const html = renderToStaticMarkup(<Ticket {...ticketProps({ action: { ...action, kind: 'unknown-kind' } as ActionView })} />);
  expect(html).toContain('data-executor-ui-slot="ticket"');
  expect(html).toContain('AAPL');
});

it('renders position and order cards with shares for stock kinds', () => {
  const { PositionCard, OrderCard } = createProviderExecutorUi({ provider: 'acme', mark: 'A', accent: '#123456', name: 'Acme' });
  const position: PositionView = {
    executorId: executor.executorId, accountId: account.accountId,
    instrument: { venue: 'acme', ticker: 'AAPL' }, mode: 'paper', qty: '10', avg: '100', mark: '101',
  };
  const order: OrderView = {
    clientOrderId: 'c1', executorId: executor.executorId, accountId: account.accountId, mode: 'paper',
    status: 'open', qty: '10', price: '100', instrument: { venue: 'acme', ticker: 'AAPL' },
    side: 'buy', orderType: 'limit',
  };
  const positionHtml = renderToStaticMarkup(<PositionCard executor={executor} account={account} position={position} />);
  expect(positionHtml).toContain('data-executor-ui="acme"');
  expect(positionHtml).toContain('data-executor-ui-slot="position"');
  expect(positionHtml).toContain('股');
  const orderHtml = renderToStaticMarkup(<OrderCard executor={executor} account={account} order={order} />);
  expect(orderHtml).toContain('data-executor-ui="acme"');
  expect(orderHtml).toContain('data-executor-ui-slot="order"');
  expect(orderHtml).toContain('股');
});
