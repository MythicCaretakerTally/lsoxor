// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from 'vitest';
import {
  findStrategy,
  lastActivityOf,
  latestExecutorSessionOf,
  listStrategies,
  mergeSessionRows,
  resolveView,
  sessionRowsOfStrategy,
} from '../../src/client/trading-workspace.ts';
import type { TradingState } from '../../src/client/trading-api.ts';
import type { ExecutorSession } from '../../src/shared/trading/index.ts';
import type { ExecutorSessionSummaryView } from 'dsh-invest-executor-api';

const state = {
  accounts: {
    revision: 1,
    items: [
      { id: 'paper', label: 'Paper', executorId: 'paper', mode: 'paper', limits: {}, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1 },
      // 这个账户从没被任何会话用过:它不属于任何策略的账户视图。
      { id: 'testnet', label: 'Testnet', executorId: 'binance', mode: 'testnet', limits: {}, defaultRiskRuleId: 'human-approval', createdAt: 1, updatedAt: 1 },
    ],
  },
  strategies: {
    revision: 1,
    items: [
      { id: 'main', slug: 'main', name: 'Main', createdAt: 1, updatedAt: 2 },
      { id: 'empty', slug: 'empty', name: 'Empty', createdAt: 1, updatedAt: 1 },
    ],
  },
} as unknown as TradingState;

const summary = (input: Partial<ExecutorSessionSummaryView> & Pick<ExecutorSessionSummaryView, 'executorSessionId' | 'createdAt'>): ExecutorSessionSummaryView => ({
  lastSeq: 1,
  ...input,
});

const sessions: readonly ExecutorSessionSummaryView[] = [
  summary({ executorSessionId: 'r1', strategyId: 'main', status: 'running', createdAt: 3, accountIds: ['paper'] }),
  summary({ executorSessionId: 'lost', strategyId: 'gone', status: 'created', createdAt: 2, accountIds: ['paper'] }),
];

const richState = {
  accounts: { revision: 1, items: [
    { id: 'a1', label: 'A1', executorId: 'paper', mode: 'paper', limits: {}, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1 },
    { id: 'a2', label: 'A2', executorId: 'paper', mode: 'paper', limits: {}, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1 },
    { id: 'a3', label: 'A3', executorId: 'paper', mode: 'paper', limits: {}, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1 },
  ] },
  strategies: { revision: 1, items: [
    { id: 'p1', slug: 'p1', name: 'P1', createdAt: 1, updatedAt: 5 },
    { id: 'p2', slug: 'p2', name: 'P2', createdAt: 1, updatedAt: 0 },
    { id: 'p3', slug: 'p3', name: 'P3', sourceIds: ['okx'], createdAt: 1, updatedAt: 9 },
    { id: 'p4', slug: 'p4', name: 'P4', sourceIds: [], createdAt: 1, updatedAt: 1 },
  ] },
} as unknown as TradingState;

const richSessions: readonly ExecutorSessionSummaryView[] = [
  summary({ executorSessionId: 'old', strategyId: 'p1', status: 'running', createdAt: 10, startedAt: 20, accountIds: ['a1'] }),
  summary({ executorSessionId: 'plain', strategyId: 'p1', status: 'stopped', createdAt: 25, accountIds: ['a1', 'a2'] }),
  summary({ executorSessionId: 'new', strategyId: 'p1', status: 'stopped', createdAt: 30, accountIds: ['a3'] }),
];

describe('trading workspace model', () => {
  test('projects strategies with accounts and executor sessions', () => {
    const strategies = listStrategies(state, sessions);
    expect(strategies.map((item) => item.id)).toEqual(['main', 'empty']);
    // 账户不是策略的属性:只有会话用过的账户才出现在这个视图里。
    expect(strategies[0]?.accounts.map((item) => item.id)).toEqual(['paper']);
    expect(strategies[0]?.accounts.map((item) => item.id)).not.toContain('testnet');
    expect(strategies[0]?.executorSessions.map((item) => item.id)).toEqual(['r1']);
    expect(strategies[0]?.dataProviderIds).toEqual([]);
    expect(strategies[1]?.executorSessions).toEqual([]);
    expect(strategies[1]?.accounts).toEqual([]);
  });

  test('derives status from the newest session and last activity from every session', () => {
    const [p1, p2] = listStrategies(richState, richSessions);
    // 最新的是 createdAt 30 那条。
    expect(p1?.status).toBe('stopped');
    // summary 没有 stoppedAt；最后活动取 max(startedAt, createdAt)。
    expect(p1?.lastActivityAt).toBe(30);
    // 没有会话的策略是「待启动」,活动时间退回 Strategy 自己的 updatedAt。
    expect(p2?.status).toBe('created');
    expect(p2?.lastActivityAt).toBe(0);
  });

  test('data sources come from the strategy declaration only', () => {
    const [p1, , p3, p4] = listStrategies(richState, richSessions);
    expect(p1?.dataProviderIds).toEqual([]);
    expect(p3?.dataProviderIds).toEqual(['okx']);
    expect(p4?.dataProviderIds).toEqual([]);
  });

  test('session membership comes from the persisted executorSessionIds', () => {
    const withIds = {
      ...richState,
      strategies: {
        revision: 1,
        items: [{ id: 'p1', slug: 'p1', name: 'P1', createdAt: 1, updatedAt: 0, executorSessionIds: ['s9', 's1'] }],
      },
    } as unknown as TradingState;
    const rows = [
      summary({ executorSessionId: 's1', strategyId: 'p1', status: 'running', createdAt: 1 }),
      summary({ executorSessionId: 's2', strategyId: 'p1', status: 'running', createdAt: 2 }),
      summary({ executorSessionId: 's9', status: 'stopped', createdAt: 3 }),
    ];
    expect(listStrategies(withIds, rows)[0]?.executorSessions.map((item) => item.id)).toEqual(['s9', 's1']);
    // 没有 ids 的旧记录仍按会话的 strategyId 反查。
    expect(sessionRowsOfStrategy({ id: 'p1', slug: 'p1', name: 'P1', createdAt: 1, updatedAt: 0 }, rows)
      .map((row) => row.executorSessionId)).toEqual(['s1', 's2']);
  });

  test('mergeSessionRows lets the pushed row replace the state row', () => {
    const stateRow = summary({ executorSessionId: 'r1', status: 'created', createdAt: 1 });
    const pushed = summary({ executorSessionId: 'r1', status: 'running', createdAt: 1 });
    expect(mergeSessionRows([stateRow], [pushed])).toEqual([pushed]);
    expect(mergeSessionRows(undefined, [pushed])).toEqual([pushed]);
    expect(mergeSessionRows([stateRow], [])).toEqual([stateRow]);
  });

  test('findStrategy resolves against the session rows; legacy session lookup is gone', () => {
    expect(findStrategy(state, 'missing', sessions)).toBeUndefined();
    expect(findStrategy(state, 'main', sessions)?.executorSessions.map((item) => item.id)).toEqual(['r1']);
  });

  test('resolveView falls back to list unless the session is in the JSONL set', () => {
    expect(resolveView(state, { kind: 'strategy', strategyId: 'main' })).toEqual({ kind: 'strategy', strategyId: 'main' });
    expect(resolveView(state, { kind: 'strategy', strategyId: 'missing' })).toEqual({ kind: 'list' });
    expect(resolveView(state, { kind: 'session', strategyId: 'main', executorSessionId: 'r1' })).toEqual({ kind: 'list' });
    expect(resolveView(state, { kind: 'session', strategyId: 'main', executorSessionId: 'r1' }, new Set(['r1'])))
      .toEqual({ kind: 'session', strategyId: 'main', executorSessionId: 'r1' });
  });
});

describe('executorSession selection helpers', () => {
  const base = {
    slug: 'r', name: 'R',
    execution: { kind: 'paper', accounts: [{ accountId: 'a1', executorId: 'paper:binance:spot', initialCash: 1000 }] },
    sessionId: '', riskRuleId: 'full-access', strategyId: 'p1', status: 'running', createdAt: 1,
  } as unknown as ExecutorSession;

  test('latestExecutorSessionOf keeps the later entry on a createdAt tie and tolerates no executorSessions', () => {
    const late = { ...base, id: 'late' } as ExecutorSession;
    expect(latestExecutorSessionOf([])).toBeUndefined();
    expect(latestExecutorSessionOf([base, late])?.id).toBe('late');
    expect(latestExecutorSessionOf([late, base])?.id).toBe(base.id);
    expect(latestExecutorSessionOf([{ ...base, id: 'old', createdAt: 1 }, { ...base, id: 'new', createdAt: 2 }])?.id).toBe('new');
  });

  test('lastActivityOf prefers the stop time, then the start time, then creation', () => {
    expect(lastActivityOf({ ...base, stoppedAt: 3, startedAt: 2 })).toBe(3);
    expect(lastActivityOf({ ...base, startedAt: 2 })).toBe(2);
    expect(lastActivityOf(base)).toBe(1);
  });
});
