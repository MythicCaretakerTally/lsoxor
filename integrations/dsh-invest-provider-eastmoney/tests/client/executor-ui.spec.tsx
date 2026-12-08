// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { resolveExecutorUi, type TicketUiProps } from 'dsh-invest-executor-ui';
import { registerEastmoneyExecutorUi } from '../../src/client/executor-ui.tsx';

const FORM = {
  currency: 'CNY',
  entries: [
    { type: 'limit', fields: ['price'] as const },
    { type: 'market', reference: 'last' as const, fields: [] as const },
  ],
  quantity: { unit: 'share' as const, minQty: 100, step: 100 },
  price: { tick: 0.01 },
  settlement: { days: 1 },
  feeds: ['book', 'ticker'] as const,
};

it('registers Eastmoney ETF/stock UI through the venue prefix', () => {
  let cleanup: (() => void) | undefined;
  registerEastmoneyExecutorUi({ effect: (fn) => { cleanup = fn(); } });
  try {
    for (const pluginId of ['eastmoney.sh.etf', 'eastmoney.sz.stock']) {
      expect(resolveExecutorUi(pluginId, 'etf').Ticket).toBeTypeOf('function');
      expect(resolveExecutorUi(pluginId, 'stock').PositionCard).toBeTypeOf('function');
    }
    expect(resolveExecutorUi('longbridge', 'hk').Ticket).toBeUndefined();
  } finally {
    cleanup?.();
  }
  expect(resolveExecutorUi('eastmoney.sh.etf', 'etf').Ticket).toBeUndefined();
});

it('renders the Eastmoney A-share form', () => {
  let cleanup: (() => void) | undefined;
  registerEastmoneyExecutorUi({ effect: (fn) => { cleanup = fn(); } });
  try {
    const Ticket = resolveExecutorUi('eastmoney.sh.etf', 'etf').Ticket!;
    const executorId = 'paper:eastmoney.sh.etf:etf';
    const props: TicketUiProps = {
      executor: { executorId, pluginId: 'eastmoney.sh.etf', kind: 'etf', mode: 'paper', accountId: 'a1', venue: 'eastmoney.sh.etf', health: 'ok' },
      account: { accountId: 'a1', executorId, label: 'paper', mode: 'paper', venue: 'eastmoney.sh.etf', equity: '10000', currency: 'CNY' },
      action: {
        actionId: 'a1', name: 'order.place', actor: 'human', admission: 'next-step',
        target: { kind: 'executor', executorId, accountId: 'a1' }, args: {},
        capabilities: { instruments: [{ symbol: '510300.SH' }] }, available: true,
        kind: 'etf', pluginId: 'eastmoney.sh.etf', mode: 'paper',
      } as unknown as TicketUiProps['action'],
      instruments: [{ symbol: '510300.SH' }],
      book: [{ price: '3.980', qty: '1000', side: 'bid' }, { price: '3.984', qty: '800', side: 'ask' }],
      form: FORM,
    submit: () => {},
    };
    const html = renderToStaticMarkup(<Ticket {...props} />);
    expect(html).toContain('data-executor-ui="eastmoney"');
    expect(html).toContain('510300.SH');
    expect(html).toContain('data-ticket-book');
    expect(html).toContain('data-ticket-market-rail');
    expect(html).toContain('data-ticket-ticker');
    expect(html).toContain('3.98');
  } finally {
    cleanup?.();
  }
});
