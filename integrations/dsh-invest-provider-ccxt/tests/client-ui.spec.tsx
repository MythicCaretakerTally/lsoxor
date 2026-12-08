import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { OrderForm } from 'dsh-invest';
import { resolveExecutorUi, type TicketUiProps } from 'dsh-invest-executor-ui';
import { registerCcxtExecutorUi } from '../src/client/executor-ui.tsx';

it('registers one prefix contribution for every ccxt venue', () => {
  let cleanup: (() => void) | undefined;
  registerCcxtExecutorUi({ effect: (fn) => { cleanup = fn(); } });
  try {
    for (const pluginId of ['ccxt.binance', 'ccxt.coinbase', 'ccxt.some-long-tail']) {
      expect(resolveExecutorUi(pluginId, 'spot').Ticket).toBeTypeOf('function');
      expect(resolveExecutorUi(pluginId, 'perp').PositionCard).toBeTypeOf('function');
    }
    expect(resolveExecutorUi('binance', 'spot').Ticket).toBeUndefined();
  } finally {
    cleanup?.();
  }
  expect(resolveExecutorUi('ccxt.binance', 'spot').Ticket).toBeUndefined();
});

const FORM: OrderForm = {
  currency: 'USDT',
  entries: [
    { type: 'limit', fields: ['price'] },
    { type: 'market', reference: 'last', fields: [] },
  ],
  quantity: { unit: 'coin', minQty: 0, step: 0 },
  price: { tick: 0.1 },
  settlement: { days: 0 },
  feeds: ['book', 'ticker'],
};

function ticketProps(kind: string, pluginId = 'ccxt.binance', marketType: string | null = kind): TicketUiProps {
  const executorId = `paper:${pluginId}:${kind}`;
  return {
    executor: {
      executorId, pluginId, kind, mode: 'paper', accountId: 'a1', venue: pluginId, health: 'ok',
      ...(marketType === null ? {} : { marketType }),
    },
    account: { accountId: 'a1', executorId, label: 'paper', mode: 'paper', venue: pluginId, equity: '10000', currency: 'USDT' },
    action: {
      actionId: 'a1', name: 'order.place', actor: 'human', admission: 'next-step',
      target: { kind: 'executor', executorId, accountId: 'a1' }, args: {},
      capabilities: { instruments: [{ symbol: 'BTC/USDT' }] }, available: true,
      kind, pluginId, mode: 'paper',
    } as unknown as TicketUiProps['action'],
    form: FORM,
    instruments: [{ symbol: 'BTC/USDT' }],
    submit: () => {},
  };
}

it('renders the CCXT ticket from the executor form for every market', () => {
  let cleanup: (() => void) | undefined;
  registerCcxtExecutorUi({ effect: (fn) => { cleanup = fn(); } });
  try {
    const Spot = resolveExecutorUi('ccxt.binance', 'spot').Ticket!;
    const spot = renderToStaticMarkup(<Spot {...ticketProps('spot')} />);
    expect(spot).toContain('data-executor-ui="ccxt"');
    expect(spot).toContain('data-ticket-submit');
    expect(spot).toContain('BTC/USDT');

    const Perp = resolveExecutorUi('ccxt.binanceusdm', 'linear-usdt').Ticket!;
    expect(renderToStaticMarkup(<Perp {...ticketProps('linear-usdt', 'ccxt.binanceusdm')} />)).toContain('data-ticket-submit');

    const Prediction = resolveExecutorUi('ccxt.polymarket', 'prediction').Ticket!;
    expect(renderToStaticMarkup(<Prediction {...ticketProps('prediction', 'ccxt.polymarket')} />)).toContain('data-ticket-submit');

    for (const [market, plugin] of [['fx', 'ccxt.deribit'], ['inverse-btc', 'ccxt.binancecoinm']] as const) {
      const Loose = resolveExecutorUi(plugin, market).Ticket!;
      const html = renderToStaticMarkup(<Loose {...ticketProps(market, plugin)} />);
      expect(html).toContain('data-executor-ui="ccxt"');
      expect(html).toContain('data-ticket-submit');
    }

    const Unknown = resolveExecutorUi('ccxt.binance', 'linear-usdt').Ticket!;
    const unknown = renderToStaticMarkup(<Unknown {...ticketProps('linear-usdt', 'ccxt.binance', null)} />);
    expect(unknown).toContain('data-executor-ui="ccxt"');
    expect(unknown).toContain('data-ticket-submit');
  } finally {
    cleanup?.();
  }
});

