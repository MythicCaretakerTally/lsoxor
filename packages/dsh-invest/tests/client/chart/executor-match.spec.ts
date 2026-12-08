// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from 'vitest';
import { executorMarketOf, matchingExecutors } from '../../../src/client/chart/executor-match.ts';
import type { TradingAccount } from '../../../src/shared/trading/index.ts';
import type { ExecutorInfo } from '../../../src/client/trading-api.ts';

const account = (overrides: Partial<TradingAccount>): TradingAccount => ({
  id: 'a1', label: 'Binance', executorId: 'live:binance:spot', mode: 'live',
  defaultRiskRuleId: 'human-approval', createdAt: 1, updatedAt: 1, ...overrides,
} as TradingAccount);

const SPOT = { id: 'live:binance:spot', modes: ['live'], mode: 'live', market: 'spot', venue: 'binance', kind: 'spot' } as ExecutorInfo;
const LINEAR = { id: 'live:binance:linear-usdt', modes: ['live'], mode: 'live', market: 'perp', venue: 'binance', kind: 'perp' } as ExecutorInfo;
const PAPER = { id: 'paper:binance:spot', modes: ['paper'], mode: 'paper', market: 'spot', venue: 'binance', kind: 'spot' } as ExecutorInfo;

describe('chart executor matching', () => {
  test('prefers the live spot executor for a spot subject and attaches the account', () => {
    const executors = [PAPER, SPOT, LINEAR];
    const matches = matchingExecutors(
      executors,
      [account({}), account({ id: 'a2', executorId: 'live:binance:linear-usdt' })],
      { venue: 'binance', market: 'spot' },
    );
    expect(matches.map((entry) => entry.executor.id)).toEqual(['live:binance:spot', 'live:binance:linear-usdt', 'paper:binance:spot']);
    expect(matches[0]?.account?.id).toBe('a1');
    expect(matches[1]?.account?.id).toBe('a2');
    expect(matches[2]?.account).toBeUndefined();
  });

  test('prefers perp when the chart declares a perp market key', () => {
    const executors = [SPOT, LINEAR];
    expect(matchingExecutors(
      executors,
      [account({}), account({ id: 'a2', executorId: 'live:binance:linear-usdt' })],
      { venue: 'binance', market: 'linear-usdt' },
    )[0]?.executor.id).toBe('live:binance:linear-usdt');
  });

  test('without a declared market it keeps executor order instead of guessing one', () => {
    const executors = [SPOT, LINEAR];
    expect(matchingExecutors(executors, [account({}), account({ id: 'a2', executorId: 'live:binance:linear-usdt' })], { venue: 'binance' })
      .map((entry) => entry.executor.id)).toEqual(['live:binance:spot', 'live:binance:linear-usdt']);
  });

  test('lists every live account of an executor, not only the first', () => {
    const matches = matchingExecutors([SPOT], [account({}), account({ id: 'a2' })], { venue: 'binance', market: 'spot' });
    expect(matches.map((entry) => entry.account?.id)).toEqual(['a1', 'a2']);
  });

  test('reads the executor market family from its structured fields', () => {
    expect(executorMarketOf(LINEAR)).toBe('perp');
    expect(executorMarketOf(SPOT)).toBe('spot');
    expect(executorMarketOf({ id: 'live:binance:linear', modes: ['live'], marketType: 'linear-usdt' } as ExecutorInfo)).toBe('perp');
  });

  test('does not cross venues and skips live executors without an account', () => {
    const executors = [SPOT, { id: 'live:okx:spot', modes: ['live'], mode: 'live', market: 'spot', venue: 'okx', kind: 'spot' } as ExecutorInfo];
    expect(matchingExecutors(executors, [], { venue: 'binance', market: 'spot' })).toEqual([]);
    expect(matchingExecutors([], [], { venue: 'binance' })).toEqual([]);
    expect(matchingExecutors([SPOT], [], { venue: '  ' })).toEqual([]);
  });
});
