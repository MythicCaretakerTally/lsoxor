// free signals: https://194-242-56-10.sslip.io/m/gh
import type { ExecutorTurnView } from 'dsh-invest-executor-api';
import { actionLabel } from 'dsh-invest-executor-action-ui';
import { expect, it } from 'vitest';
import { buildExecutorNodes } from '../src/conversation-core/index.ts';
import { translatorFor } from '../src/i18n.ts';
import { liveProcessOf } from '../src/live-process.ts';

const t = translatorFor('zh');
const turn: ExecutorTurnView = { turn: 1, anchorSeq: 1, turnSeq: 2, tickSeq: null, time: 2, status: 'open' };

function nodesOf(activity: readonly { seq: number; time: number; type: string; data: Record<string, unknown> }[]) {
  return buildExecutorNodes({ activity, turns: [turn] });
}

it('names the action being submitted', () => {
  const nodes = nodesOf([
    { seq: 1, time: 1, type: 'scheduler/tick', data: { evaluated: 1 } },
    { seq: 2, time: 2, type: 'action/call', data: { actionId: 'a1', name: 'order.place', actor: 'agent', turn: 1 } },
  ]);
  expect(liveProcessOf(nodes, t)).toBe(t('executor.chat.live.action', { name: actionLabel(t, 'order.place') }));
});

it('names the order being worked on', () => {
  const nodes = nodesOf([
    { seq: 1, time: 1, type: 'order/intent', data: { clientOrderId: 'c1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, status: 'submitted', turn: 1 } },
  ]);
  expect(liveProcessOf(nodes, t)).toBe(t('executor.chat.live.order', { instrument: 'BTCUSDT' }));
});

it('falls back to market or clock wording from the event type', () => {
  const market = nodesOf([{ seq: 1, time: 1, type: 'market/watch-opened', data: { watchId: 'w1', turn: 1 } }]);
  expect(liveProcessOf(market, t)).toBe(t('executor.chat.live.market'));
  const clock = nodesOf([{ seq: 1, time: 1, type: 'scheduler/tick', data: { evaluated: 2 } }]);
  expect(liveProcessOf(clock, t)).toBe(t('executor.chat.live.clock'));
});

it('takes the last node that can say what is happening', () => {
  const nodes = nodesOf([
    { seq: 1, time: 1, type: 'market/watch-opened', data: { watchId: 'w1', turn: 1 } },
    { seq: 2, time: 2, type: 'action/call', data: { actionId: 'a1', name: 'order.cancel', actor: 'agent', turn: 1 } },
  ]);
  expect(liveProcessOf(nodes, t)).toBe(t('executor.chat.live.action', { name: actionLabel(t, 'order.cancel') }));
});

it('says nothing when no member can', () => {
  const nodes = nodesOf([{ seq: 1, time: 1, type: 'fill/fill', data: { fillId: 'f1', turn: 1 } }]);
  expect(liveProcessOf(nodes, t)).toBeUndefined();
});
