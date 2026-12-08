// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { assertActionCallTarget, mergeActionSets } from '../src/action-set.ts';
import { account, call, desc, ownDesc } from './helpers/fixtures.ts';

function source(executorId: string, pluginId: string, kind: string, accountId: string, names: readonly string[]) {
  return { executorId, pluginId, kind, account: account(accountId), actions: () => names.map((name) => desc(name)) };
}

it('keeps perp and spot variants and dedupes exact keys', () => {
  const merged = mergeActionSets([], [
    source('paper:binance:linear-usdt', 'binance', 'perp', 'a1', ['order.place']),
    source('paper:binance:spot', 'binance', 'spot', 'a2', ['order.place']),
  ]);
  expect(merged).toHaveLength(2);
  expect(merged.map((item) => item.target)).toEqual([
    { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1', pluginId: 'binance', kindLabel: 'perp', mode: 'paper' },
    { kind: 'executor', executorId: 'paper:binance:spot', accountId: 'a2', pluginId: 'binance', kindLabel: 'spot', mode: 'paper' },
  ]);
  expect(merged.map((item) => item.actionId)).toEqual([
    'executor:order.place:paper:binance:linear-usdt:a1',
    'executor:order.place:paper:binance:spot:a2',
  ]);
  expect(merged.map((item) => item.kind)).toEqual(['perp', 'spot']);
});

it('puts compose own actions first with a compose target', () => {
  const merged = mergeActionSets([ownDesc('compose.pause')], [source('paper:binance:linear-usdt', 'binance', 'perp', 'a1', ['order.place'])]);
  expect(merged[0]).toMatchObject({ name: 'compose.pause', owner: 'compose', target: { kind: 'compose' }, actionId: 'compose:compose.pause:', available: true });
  expect(merged).toHaveLength(2);
});

it('fails closed on an executor descriptor that claims to be compose-owned', () => {
  expect(() => mergeActionSets([], [{ ...source('paper:binance:linear-usdt', 'binance', 'perp', 'a1', []), actions: () => [{ ...desc('x'), owner: 'compose' }] }]))
    .toThrow('bad-owner');
  expect(() => mergeActionSets([desc('x')], [])).toThrow('bad-owner');
});

it('rejects a duplicate variant key', () => {
  const duplicate = source('paper:binance:linear-usdt', 'binance', 'perp', 'a1', ['order.place']);
  expect(() => mergeActionSets([], [duplicate, duplicate])).toThrow('duplicate');
});

it('rejects a call without a complete target but never fills one', () => {
  expect(() => assertActionCallTarget({ target: undefined as never })).toThrow('missing-target');
  expect(() => assertActionCallTarget({ target: { kind: 'executor', executorId: '', accountId: 'a1' } })).toThrow('missing-target');
  expect(() => assertActionCallTarget({ target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: '' } })).toThrow('missing-target');
  expect(() => assertActionCallTarget({ target: { kind: 'host' } as never })).toThrow('foreign-target');
  expect(() => assertActionCallTarget(call('order.place', { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1' }))).not.toThrow();
  expect(() => assertActionCallTarget(call('compose.pause', { kind: 'compose' }))).not.toThrow();
});
