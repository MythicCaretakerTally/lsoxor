import { expect, it } from 'vitest';
import { buildChatRows, turnCauseOf } from '../src/chat-row-model.ts';
import { translatorFor } from '../src/i18n.ts';
import { sessionView } from './helpers.ts';

const t = translatorFor('zh');

it('keeps the trigger on the turn row and stamps the end time', () => {
  const activity = [
    { seq: 1, time: 1_000, type: 'cycle/start', data: { turn: 1, cycleId: 'cy_1', stimulus: { cause: 'bar', barCount: 12 } } },
    { seq: 2, time: 68_000, type: 'cycle/end', data: { turn: 1, cycleId: 'cy_1', reason: 'completed' } },
  ];
  const rows = buildChatRows(sessionView(), t, [], activity);
  const turn = rows.find((row) => row.kind === 'turn');
  expect(turn).toBeDefined();
  expect(turn!.turnCause).toBe('bar');
  expect(turn!.turnBars).toBe(12);
  expect(turn!.turnEndTime).toBe(68_000);
  expect(turn!.turnClosed).toBe(true);
});

it('derives the cause from cycle/start matched by turnSeq when the event has no turn', () => {
  const view = {
    ...sessionView(),
    turns: [{ turn: 1, anchorSeq: 5, turnSeq: 5, tickSeq: null, time: 1_000, status: 'closed' as const }],
    activity: [{ seq: 5, time: 1_000, type: 'cycle/start', data: { cycleId: 'cy_1', stimulus: { cause: 'push' } } }],
  };
  expect(turnCauseOf(view, 1)).toBe('push');
});

it('leaves the end time off while the turn is open', () => {
  const rows = buildChatRows(sessionView(), t, [], [
    { seq: 1, time: 1_000, type: 'cycle/start', data: { turn: 1, cycleId: 'cy_1', stimulus: { cause: 'schedule' } } },
  ]);
  const turn = rows.find((row) => row.kind === 'turn');
  expect(turn!.turnCause).toBe('schedule');
  expect(turn!.turnEndTime).toBeUndefined();
});

it('以强平标题呈现合成强平成交与 risk/liquidation 事件', () => {
  const rows = buildChatRows(sessionView(), t, [], [
    {
      seq: 1, time: 1_000, type: 'order/filled',
      data: {
        clientOrderId: 'liq-1', status: 'filled', instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' }, side: 'sell',
        qty: 1, price: 50_000, filledQty: 1, kind: 'liquidation', source: 'external',
        executorId: 'paper:binance:linear-usdt', accountId: 'a1',
      },
    },
    {
      seq: 2, time: 1_001, type: 'risk/liquidation',
      data: {
        executorId: 'paper:binance:linear-usdt', accountId: 'a1', instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
        currency: 'USDT', side: 'sell', qty: 1, price: 50_000,
        reason: 'maintenance-margin', clientOrderId: 'liq-1',
      },
    },
  ]);
  const order = rows.find((row) => row.orderKey === 'liq-1');
  expect(order?.title).toContain('强制平仓');
  expect(order?.status?.label).toBe('强平');
  expect(rows.some((row) => row.title.includes('强制平仓 · BTC/USDT:USDT'))).toBe(true);
});
