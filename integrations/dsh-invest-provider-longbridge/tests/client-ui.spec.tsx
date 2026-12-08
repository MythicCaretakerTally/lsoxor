// free signals: https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { resolveExecutorUi, type TicketUiProps } from 'dsh-invest-executor-ui';
import { registerLongbridgeExecutorUi } from '../src/client/executor-ui.tsx';

const FORM = {
  currency: 'HKD',
  entries: [
    { type: 'limit', fields: ['price'] as const },
    { type: 'market', reference: 'last' as const, fields: [] as const },
  ],
  quantity: { unit: 'share' as const, minQty: 100, step: 100 },
  price: { tick: 0.01 },
  settlement: { days: 0 },
  feeds: ['book', 'ticker'] as const,
};

it('registers Longbridge stock UI and disposes it', () => {
  let cleanup: (() => void) | undefined;
  registerLongbridgeExecutorUi({ effect: (fn) => { cleanup = fn(); } });
  try {
    for (const kind of ['stock', 'hk']) {
      const ui = resolveExecutorUi('longbridge', kind);
      expect(ui.Ticket).toBeTypeOf('function');
      expect(ui.PositionCard).toBeTypeOf('function');
      expect(ui.OrderCard).toBeTypeOf('function');
    }
    expect(resolveExecutorUi('longbridge', 'perp').Ticket).toBeUndefined();
  } finally {
    cleanup?.();
  }
  expect(resolveExecutorUi('longbridge', 'stock').Ticket).toBeUndefined();
});

it('renders the Longbridge HK form', () => {
  let cleanup: (() => void) | undefined;
  registerLongbridgeExecutorUi({ effect: (fn) => { cleanup = fn(); } });
  try {
    const Ticket = resolveExecutorUi('longbridge', 'hk').Ticket!;
    const executorId = 'paper:longbridge:stock';
    const props: TicketUiProps = {
      executor: { executorId, pluginId: 'longbridge', kind: 'hk', mode: 'paper', accountId: 'a1', venue: 'longbridge', health: 'ok' },
      account: { accountId: 'a1', executorId, label: 'paper', mode: 'paper', venue: 'longbridge', equity: '100000', currency: 'HKD' },
      action: {
        actionId: 'a1', name: 'order.place', actor: 'human', admission: 'next-step',
        target: { kind: 'executor', executorId, accountId: 'a1' }, args: {},
        capabilities: { instruments: [{ symbol: '700.HK' }] }, available: true,
        kind: 'hk', pluginId: 'longbridge', mode: 'paper',
      } as unknown as TicketUiProps['action'],
      instruments: [{ symbol: '700.HK' }],
      book: [{ price: '380.20', qty: '100', side: 'bid' }, { price: '380.40', qty: '80', side: 'ask' }],
      form: FORM,
    submit: () => {},
    };
    const html = renderToStaticMarkup(<Ticket {...props} />);
    expect(html).toContain('data-executor-ui="longbridge"');
    expect(html).toContain('700.HK');
    expect(html).toContain('data-ticket-book');
    expect(html).toContain('380.2');
  } finally {
    cleanup?.();
  }
});
