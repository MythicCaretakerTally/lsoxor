// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, test } from 'vitest';
import type { ExecutorEvent, ExecutorSessionHeader } from 'dsh-invest-executor-session-format';
import { parseExecutorSessionHeader } from 'dsh-invest-executor-session-format';
import { assertEventRefs, createEventIndex } from '../src/refs.ts';

function header(): ExecutorSessionHeader {
  return parseExecutorSessionHeader({
    v: 4, kind: 'header', sessionId: 'exs_1', seq: 0, createdAt: 1,
    by: 'human:lxy', timezone: 'Asia/Shanghai', restore: 'auto',
    agents: ['agent-1'],
    accounts: [{
      executorId: 'paper:binance:spot', pluginId: 'binance', kind: 'spot', mode: 'paper',
      venue: 'binance', accountId: 'acc-1', accountRef: 'vault:acc-1', instruments: [{ venue: 'binance', ticker: 'BTCUSDT' }],
    }],
    policies: {}, generation: 1,
  });
}

function ev(
  seq: number,
  type: string,
  data: Record<string, unknown>,
  refs?: Record<string, string | number>,
): ExecutorEvent {
  return {
    v: 2, seq, at: 1000 + seq, type: type as ExecutorEvent['type'], data,
    ...(refs === undefined ? {} : { refs }),
  };
}

test('rejects a ref to a future seq and to an unknown id', () => {
  const index = createEventIndex([ev(1, 'cycle/start', { cycleId: 'cy_1' })], header());
  expect(() => assertEventRefs(index, ev(2, 'action/call', { actionId: 'a1' }, { cycle: 'cy_404' })))
    .toThrow('dangling-ref');
  expect(() => assertEventRefs(index, ev(2, 'action/call', { actionId: 'a1' }, { seq: 9 })))
    .toThrow('dangling-ref');
  expect(() => assertEventRefs(index, ev(2, 'action/call', { actionId: 'a1' }, { seq: -1 })))
    .toThrow('dangling-ref');
});

test('accepts earlier ids, header ids and the source key', () => {
  const index = createEventIndex([ev(3, 'cycle/start', { cycleId: 'cy_1' })], header());
  expect(() => assertEventRefs(index, ev(4, 'inject/prepared', { injectionId: 'i1' }, { cycle: 'cy_1' }))).not.toThrow();
  expect(() => assertEventRefs(index, ev(4, 'order/ack', { clientOrderId: 'c1' }, { account: 'acc-1', seq: 3 }))).not.toThrow();
  expect(() => assertEventRefs(index, ev(4, 'inject/prepared', { injectionId: 'i1' }, { source: 'bars:btc' }))).not.toThrow();
  expect(() => assertEventRefs(index, ev(4, 'action/call', { actionId: 'a1' }, { agent: 'agent-1' }))).not.toThrow();
});

test('an event with no refs is always fine', () => {
  const index = createEventIndex([], header());
  expect(() => assertEventRefs(index, ev(1, 'session/created', {}))).not.toThrow();
});
