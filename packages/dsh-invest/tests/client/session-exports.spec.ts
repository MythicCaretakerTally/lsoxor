import { expect, it } from 'vitest';
import { positionCsv, transactionCsv } from '../../src/client/session-exports.ts';
import type { ExecutorSessionView } from 'dsh-invest-executor-api';

const view = {
  executorSessionId: 'es_1',
  executors: [{ executorId: 'paper:binance:spot', pluginId: 'binance', kind: 'spot', venue: 'binance' }],
  portfolio: { byAccount: [{ executorId: 'paper:binance:spot', accountId: 'a1', currency: 'USDT', equity: '10000', unrealizedPnl: '12', exposure: '1000' }] },
  orders: [{ clientOrderId: 'c1', executorId: 'paper:binance:spot', accountId: 'a1', status: 'filled', qty: '2', price: '100', filledQty: '2', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', orderType: 'limit', time: 1_700_000_000_000 }],
  fills: [{ fillId: 'f1', orderId: 'c1', executorId: 'paper:binance:spot', accountId: 'a1', qty: '2', price: '100', fee: '0.1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', source: 'session', time: 1_700_000_001_000 }],
  positions: [{ executorId: 'paper:binance:spot', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: '2', avg: '100', mark: '101', unrealizedPnl: '2', notional: '202' }],
} as unknown as ExecutorSessionView;

it('writes transaction.csv from orders plus fills', () => {
  const csv = transactionCsv(view);
  expect(csv.split('\n')[0]).toContain('委托编号');
  expect(csv).toContain('BTC/USDT');
  expect(csv).toContain('c1');
  expect(csv).toContain('0.1');
});

it('writes position.csv with positions and a cash row', () => {
  const csv = positionCsv(view);
  expect(csv.split('\n')[0]).toContain('持仓均价');
  expect(csv).toContain('BTC/USDT');
  expect(csv).toContain('Cash');
  expect(csv).toContain('10000');
});
