// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { resolveExecutorUi, type TicketUiProps } from 'dsh-invest-executor-ui';
import { registerInfowayExecutorUI } from '../src/client/executor-ui.tsx';

const FORM = {
  currency: 'USD',
  entries: [
    { type: 'limit', fields: ['price'] as const },
    { type: 'market', reference: 'last' as const, fields: [] as const },
  ],
  quantity: { unit: 'share' as const, minQty: 1, step: 1 },
  price: { tick: 0.01 },
  settlement: { days: 1 },
  feeds: ['book', 'ticker'] as const,
};

it('registers every infoway venue through the prefix', () => {
  let cleanup: (() => void) | undefined;
  registerInfowayExecutorUI({ effect: (fn) => { cleanup = fn(); } });
  try {
    for (const pluginId of ['infoway.us', 'infoway.hk', 'infoway.fx']) {
      expect(resolveExecutorUi(pluginId, 'fx').Ticket).toBeTypeOf('function');
      expect(resolveExecutorUi(pluginId, 'stock').OrderCard).toBeTypeOf('function');
    }
    expect(resolveExecutorUi('eastmoney.sh.etf', 'etf').Ticket).toBeUndefined();
  } finally {
    cleanup?.();
  }
  expect(resolveExecutorUi('infoway.us', 'stock').Ticket).toBeUndefined();
});

it('renders the Infoway multi-market form', () => {
  let cleanup: (() => void) | undefined;
  registerInfowayExecutorUI({ effect: (fn) => { cleanup = fn(); } });
  try {
    const Ticket = resolveExecutorUi('infoway.us', 'stock').Ticket!;
    const executorId = 'paper:infoway.us:us-stock';
    const props: TicketUiProps = {
      executor: { executorId, pluginId: 'infoway.us', kind: 'stock', mode: 'paper', accountId: 'a1', venue: 'infoway.us', health: 'ok' },
      account: { accountId: 'a1', executorId, label: 'paper', mode: 'paper', venue: 'infoway.us', equity: '10000', currency: 'USD' },
      action: {
        actionId: 'a1', name: 'order.place', actor: 'human', admission: 'next-step',
        target: { kind: 'executor', executorId, accountId: 'a1' }, args: {},
        capabilities: { instruments: [{ symbol: 'AAPL' }] }, available: true,
        kind: 'stock', pluginId: 'infoway.us', mode: 'paper',
      } as TicketUiProps['action'],
      instruments: [{ symbol: 'AAPL' }],
      book: [{ price: '189.40', qty: '120', side: 'bid' }, { price: '189.50', qty: '90', side: 'ask' }],
      form: FORM,
    submit: () => {},
    };
    const html = renderToStaticMarkup(<Ticket {...props} />);
    expect(html).toContain('data-executor-ui="infoway"');
    expect(html).toContain('AAPL');
    expect(html).toContain('data-ticket-book');
    expect(html).toContain('data-ticket-market-rail');
    expect(html).toContain('data-ticket-ticker');
    expect(html).toContain('189.4');
  } finally {
    cleanup?.();
  }
});
