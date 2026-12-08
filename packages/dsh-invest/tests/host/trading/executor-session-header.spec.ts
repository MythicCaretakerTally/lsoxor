// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, test } from 'vitest';
import {
  parseExecutorSessionHeader,
  type ComposedAccount,
} from 'dsh-invest-executor-session-format';
import {
  buildExecutorSessionHeader,
  scheduleOfHeader,
  type ExecutorSessionHeaderInput,
} from '../../../src/host/trading/executor-session-header.ts';

const ACCOUNT: ComposedAccount = {
  executorId: 'paper:binance:spot',
  pluginId: 'binance',
  kind: 'spot',
  mode: 'paper',
  venue: 'binance',
  accountId: 'acc-1',
  accountRef: 'vault:binance-paper-01',
  instruments: [{ venue: 'binance', ticker: 'BTC/USDT' }],
};

function input(patch: Partial<ExecutorSessionHeaderInput> = {}): ExecutorSessionHeaderInput {
  return {
    sessionId: 'exs_header_v2',
    by: 'human:lxy',
    createdAt: 1762596180000,
    accounts: [ACCOUNT],
    ...patch,
  };
}

function headerWithScheduler(value: unknown) {
  return buildExecutorSessionHeader(input({
    policies: { scheduler: { version: 1, value } },
  }));
}

test('builds a minimal header with the documented defaults', () => {
  const header = buildExecutorSessionHeader(input());

  expect(header.v).toBe(4);
  expect(header.kind).toBe('header');
  expect(header.sessionId).toBe('exs_header_v2');
  expect(header.seq).toBe(0);
  expect(header.createdAt).toBe(1762596180000);
  expect(header.by).toBe('human:lxy');
  expect(header.timezone).toBe('UTC');
  expect(header.restore).toBe('auto');
  expect(header.agents).toEqual([]);
  expect(header.accounts).toEqual([ACCOUNT]);
  expect(header.generation).toBe(1);
  expect(header.policies).toEqual({
    risk: { version: 1, value: {} },
    approval: { version: 1, value: {} },
    reconcile: { version: 1, value: {} },
    retention: { version: 1, value: {} },
  });
  expect(Object.isFrozen(header)).toBe(true);
  // builder 的返回值必须能被格式层原样再解析一遍。
  expect(parseExecutorSessionHeader(header)).toEqual(header);
});

test('keeps explicit restore/timezone/agents/strategy/generation', () => {
  const header = buildExecutorSessionHeader(input({
    timezone: 'Asia/Shanghai',
    restore: 'manual',
    agents: ['agent-a', 'agent-b'],
    strategy: { strategyId: 'st_btc', revision: 7, digest: 'sha256:abc' },
    generation: 3,
  }));

  expect(header.timezone).toBe('Asia/Shanghai');
  expect(header.restore).toBe('manual');
  expect(header.agents).toEqual(['agent-a', 'agent-b']);
  expect(header.strategy).toEqual({ strategyId: 'st_btc', revision: 7, digest: 'sha256:abc' });
  expect(header.generation).toBe(3);
});

test('carries accounts field-for-field', () => {
  const live: ComposedAccount = {
    ...ACCOUNT,
    executorId: 'live:binance:spot',
    mode: 'live',
    accountId: 'acc-live-2',
    accountRef: 'vault:binance-live-02',
    instruments: [{ venue: 'binance', ticker: 'BTCUSDT' }, { venue: 'binance', ticker: 'ETHUSDT' }],
  };
  const header = buildExecutorSessionHeader(input({ accounts: [ACCOUNT, live] }));

  expect(header.accounts).toEqual([ACCOUNT, live]);
  expect(header.accounts[1]?.instruments).toEqual([{ venue: 'binance', ticker: 'BTCUSDT' }, { venue: 'binance', ticker: 'ETHUSDT' }]);
  expect(Object.isFrozen(header.accounts[1])).toBe(true);
});

test('passes paper birth facts through and re-parses them', () => {
  const paper: ComposedAccount = { ...ACCOUNT, initialCash: 2500, leverage: 3 };
  const header = buildExecutorSessionHeader(input({ accounts: [paper] }));

  expect(header.accounts[0]).toMatchObject({ initialCash: 2500, leverage: 3 });
  expect(parseExecutorSessionHeader(header)).toEqual(header);
});

test('merges policy overrides over the four defaults', () => {
  const header = buildExecutorSessionHeader(input({
    policies: {
      risk: { version: 4, value: { maxDailyOrders: 3 } },
      scheduler: { version: 1, value: { kind: 'every', everyMs: 60_000 } },
    },
  }));

  expect(header.policies['risk']).toEqual({ version: 4, value: { maxDailyOrders: 3 } });
  expect(header.policies['scheduler']).toEqual({
    version: 1,
    value: { kind: 'every', everyMs: 60_000 },
  });
  // 缺席的默认项不被覆盖。
  expect(header.policies['approval']).toEqual({ version: 1, value: {} });
  expect(header.policies['reconcile']).toEqual({ version: 1, value: {} });
  expect(header.policies['retention']).toEqual({ version: 1, value: {} });
});

test('rejects duplicate account identities and empty ids', () => {
  expect(() => buildExecutorSessionHeader(input({
    accounts: [ACCOUNT, { ...ACCOUNT, accountId: 'acc-2' }],
  }))).toThrow('duplicate executorId');
  expect(() => buildExecutorSessionHeader(input({
    accounts: [ACCOUNT, { ...ACCOUNT, executorId: 'paper:binance:other' }],
  }))).toThrow('duplicate accountId');

  expect(() => buildExecutorSessionHeader(input({ sessionId: '' }))).toThrow('invalid-header');
  expect(() => buildExecutorSessionHeader(input({
    accounts: [{ ...ACCOUNT, executorId: '' }],
  }))).toThrow('invalid-header');
  expect(() => buildExecutorSessionHeader(input({
    accounts: [{ ...ACCOUNT, accountId: '' }],
  }))).toThrow('invalid-header');
});

test('scheduleOfHeader passes every/cron/rrule through', () => {
  expect(scheduleOfHeader(headerWithScheduler({ kind: 'every', everyMs: 60_000 }))).toEqual({
    kind: 'every',
    everyMs: 60_000,
  });
  expect(scheduleOfHeader(headerWithScheduler({
    kind: 'cron',
    expression: '30 9 * * 1-5',
    timeZone: 'Asia/Shanghai',
  }))).toEqual({ kind: 'cron', expression: '30 9 * * 1-5', timeZone: 'Asia/Shanghai' });
  expect(scheduleOfHeader(headerWithScheduler({
    kind: 'rrule',
    rrule: 'RRULE:FREQ=DAILY',
  }))).toEqual({ kind: 'rrule', rrule: 'RRULE:FREQ=DAILY' });
});

test('scheduleOfHeader folds daily/weekly into cron', () => {
  expect(scheduleOfHeader(headerWithScheduler({ kind: 'daily', time: '09:30' }))).toEqual({
    kind: 'cron',
    expression: '30 9 * * *',
    timeZone: 'UTC',
  });
  expect(scheduleOfHeader(headerWithScheduler({
    kind: 'weekly',
    time: '09:30',
    weekdays: [1, 7],
  }))).toEqual({
    kind: 'cron',
    expression: '30 9 * * 0,1',
    timeZone: 'UTC',
  });
  // 显式 timeZone 优先于 header 的 timezone。
  expect(scheduleOfHeader(headerWithScheduler({
    kind: 'daily',
    time: '09:30',
    timeZone: 'Asia/Shanghai',
  }))).toEqual({
    kind: 'cron',
    expression: '30 9 * * *',
    timeZone: 'Asia/Shanghai',
  });
});

test('scheduleOfHeader returns undefined when absent or invalid', () => {
  expect(scheduleOfHeader(buildExecutorSessionHeader(input()))).toBeUndefined();

  expect(scheduleOfHeader(headerWithScheduler({ kind: 'hourly' }))).toBeUndefined();
  expect(scheduleOfHeader(headerWithScheduler({ kind: 'every', everyMs: 10 }))).toBeUndefined();
  expect(scheduleOfHeader(headerWithScheduler({ kind: 'daily', time: '25:00' }))).toBeUndefined();
  expect(scheduleOfHeader(headerWithScheduler({
    kind: 'daily',
    time: '09:30:15',
  }))).toBeUndefined();
  expect(scheduleOfHeader(headerWithScheduler({
    kind: 'daily',
    time: '09:30',
    extra: true,
  }))).toBeUndefined();
  expect(scheduleOfHeader(headerWithScheduler({
    kind: 'weekly',
    time: '09:30',
    weekdays: [],
  }))).toBeUndefined();
  expect(scheduleOfHeader(headerWithScheduler({
    kind: 'weekly',
    time: '09:30',
    weekdays: [8],
  }))).toBeUndefined();
  expect(scheduleOfHeader(headerWithScheduler('every minute'))).toBeUndefined();
});
