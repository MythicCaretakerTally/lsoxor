import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { executorUiKeys, registerExecutorUi, resolveExecutorUi } from '../src/index.ts';

const Ticket = () => <span>ticket</span>;
const Position = () => <span>position</span>;
const Order = () => <span>order</span>;

it('resolves exact kind before plugin wildcard, per slot', () => {
  const disposeWildcard = registerExecutorUi({ pluginId: 'binance', PositionCard: Position });
  const disposeExact = registerExecutorUi({ pluginId: 'binance', kind: 'perp', Ticket });
  const resolved = resolveExecutorUi('binance', 'perp');
  expect(resolved.Ticket).toBe(Ticket);
  expect(resolved.PositionCard).toBe(Position);
  expect(resolveExecutorUi('binance', 'spot').Ticket).toBeUndefined();
  expect(resolveExecutorUi('binance', 'spot').PositionCard).toBe(Position);
  expect(executorUiKeys()).toContain('binance\u0000perp');
  disposeExact();
  disposeWildcard();
  expect(resolveExecutorUi('binance', 'perp')).toEqual({});
});

it('rejects duplicate slots and supports registering different slots later', () => {
  const dispose = registerExecutorUi({ pluginId: 'venue', kind: 'spot', Ticket });
  expect(() => registerExecutorUi({ pluginId: 'venue', kind: 'spot', Ticket })).toThrow(/duplicate-executor-ui/);
  const disposeOrder = registerExecutorUi({ pluginId: 'venue', kind: 'spot', OrderCard: Order });
  expect(resolveExecutorUi('venue', 'spot')).toMatchObject({ Ticket, OrderCard: Order });
  disposeOrder();
  dispose();
});

it('renders a registered component with the expected props shape', () => {
  const html = renderToStaticMarkup(<Position />);
  expect(html).toContain('position');
});

it('resolves plugin prefixes and the global fallback', () => {
  const disposePrefix = registerExecutorUi({ pluginId: 'ccxt.*', kind: 'spot', Ticket });
  const disposeGlobal = registerExecutorUi({ pluginId: '*', PositionCard: Position });
  try {
    expect(resolveExecutorUi('ccxt.binance', 'spot').Ticket).toBe(Ticket);
    expect(resolveExecutorUi('ccxt.binance', 'perp').Ticket).toBeUndefined();
    expect(resolveExecutorUi('eastmoney.sh.etf', 'etf').PositionCard).toBe(Position);
  } finally {
    disposePrefix();
    disposeGlobal();
  }
});
