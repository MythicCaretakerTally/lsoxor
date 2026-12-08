// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import {
  createTriggerActions,
  fireIdOf,
  foldTriggers,
  marketWatchFires,
  suppressionOf,
} from '../../../src/host/trading/executor-session-triggers.ts';

const AT = 1_000_000;
const ev = (seq: number, type: string, data: unknown, at = AT): ExecutorEvent => ({
  v: 2, seq, at, type: type as ExecutorEvent['type'], data,
});

const defined = (kind = 'market.watch', params: Record<string, unknown> = {}) => ev(1, 'trigger/defined', {
  triggerId: 'trg_1', definition: { kind, params },
});

it('derives the same fireId for the same occurrence and a new one after rebase', () => {
  expect(fireIdOf('trg_1', 'btc:60:long', 0)).toBe(fireIdOf('trg_1', 'btc:60:long', 0));
  expect(fireIdOf('trg_1', 'btc:60:long', 0)).not.toBe(fireIdOf('trg_1', 'btc:60:long', 1));
  expect(fireIdOf('trg_1', 'btc:60:long', 0)).toMatch(/^tf_[0-9a-f]{8}$/);
});

it('folds defined, armed, fired, rebased and closed', () => {
  const states = foldTriggers([
    defined(),
    ev(2, 'trigger/armed', { triggerId: 'trg_1' }),
    ev(3, 'trigger/fired', { triggerId: 'trg_1', fireId: 'tf_a', occurrenceKey: 'o1' }),
    ev(4, 'trigger/rebased', { triggerId: 'trg_1', reason: 'script-changed' }),
    ev(5, 'trigger/closed', { triggerId: 'trg_1', outcome: 'injected' }),
  ]);
  const state = states.get('trg_1')!;
  expect(state.definition).toEqual({ kind: 'market.watch', params: {} });
  expect(state.fired.map((fire) => fire.fireId)).toEqual(['tf_a']);
  expect(state.generation).toBe(1);
  // closed 只收口那一次 fired，不把触发器本身关掉。
  expect(state.closed).toBe(false);
  expect(state.armed).toBe(true);
});

it('suppresses a disarmed, cooling or over-budget trigger', () => {
  const base = foldTriggers([defined('market.watch', { cooldownMs: 60_000, maxFiresPerDay: 2 })]).get('trg_1')!;
  expect(suppressionOf(base, AT)).toBe('disarmed');

  const armed = foldTriggers([
    defined('market.watch', { cooldownMs: 60_000, maxFiresPerDay: 2 }),
    ev(2, 'trigger/armed', { triggerId: 'trg_1' }),
    ev(3, 'trigger/fired', { triggerId: 'trg_1', fireId: 'tf_a', occurrenceKey: 'o1' }),
  ]).get('trg_1')!;
  expect(suppressionOf(armed, AT + 30_000)).toBe('cooldown');
  expect(suppressionOf(armed, AT + 90_000)).toBeUndefined();

  const budgeted = foldTriggers([
    defined('market.watch', { maxFiresPerDay: 1 }),
    ev(2, 'trigger/armed', { triggerId: 'trg_1' }),
    ev(3, 'trigger/fired', { triggerId: 'trg_1', fireId: 'tf_a', occurrenceKey: 'o1' }),
  ]).get('trg_1')!;
  expect(suppressionOf(budgeted, AT + 60_000)).toBe('budget');
});

it('defines/arms/disarms through the actions and rejects a bad kind', async () => {
  const calls: string[] = [];
  const actions = createTriggerActions({
    define: async (input) => { calls.push(`${input.kind}:${Object.keys(input.params).join(',')}`); return { triggerId: 'trg_1' }; },
    arm: async () => true,
    disarm: async () => true,
  });
  const define = actions.find((action) => action.descriptor.name === 'trigger.define')!;
  const arm = actions.find((action) => action.descriptor.name === 'trigger.arm')!;
  const call = (name: string, args: unknown): Parameters<typeof define.execute>[0] => ({
    actionId: name, name, actor: 'human', admission: 'next-step', target: { kind: 'compose' }, args,
  });
  await expect(define.execute(call('trigger.define', { kind: 'market.watch', params: { instrument: 'BTCUSDT' } })))
    .resolves.toEqual({ status: 'accepted', data: { triggerId: 'trg_1' } });
  expect(calls).toEqual(['market.watch:instrument']);
  await expect(define.execute(call('trigger.define', { kind: 'unknown', params: {} })))
    .resolves.toMatchObject({ status: 'rejected', data: { code: 'bad-kind' } });
  await expect(arm.execute(call('trigger.arm', { triggerId: 'trg_1' })))
    .resolves.toEqual({ status: 'accepted', data: { triggerId: 'trg_1' } });
});

it('fires market.watch only on the bar that crosses the level', () => {
  const states = [...foldTriggers([
    defined('market.watch', { venue: 'binance', instrument: 'BTCUSDT', channel: 'price-cross', level: 100, direction: 'above' }),
    ev(2, 'trigger/armed', { triggerId: 'trg_1' }),
  ]).values()];
  const previous = new Map<string, number>();
  const bar = (close: number, time: number) => ({ venue: 'binance', instrument: 'BTCUSDT', timeframe: '1m', close, toTime: time });
  expect(marketWatchFires(states, [bar(99, 60_000)], previous)).toEqual([]);
  const fires = marketWatchFires(states, [bar(101, 120_000)], previous);
  expect(fires).toHaveLength(1);
  expect(fires[0]).toMatchObject({ triggerId: 'trg_1', occurrenceKey: 'BTCUSDT:120000', evidence: { close: 101, level: 100 } });
  // 已经在上方，下一根不重复触发。
  expect(marketWatchFires(states, [bar(102, 180_000)], previous)).toEqual([]);
});

it('market.watch 的筛选周期与 bar 周期按同一个契约比较', () => {
  const states = [...foldTriggers([
    defined('market.watch', {
      venue: 'binance', instrument: 'BTCUSDT', channel: 'price-cross',
      timeframe: '1h', level: 100, direction: 'above',
    }),
    ev(2, 'trigger/armed', { triggerId: 'trg_1' }),
  ]).values()];
  const previous = new Map<string, number>();
  const bar = (close: number, time: number) => ({ venue: 'binance', instrument: 'BTCUSDT', timeframe: '1h', close, toTime: time });
  expect(marketWatchFires(states, [bar(99, 60_000)], previous)).toEqual([]);
  expect(marketWatchFires(states, [bar(101, 120_000)], previous)).toHaveLength(1);
});
