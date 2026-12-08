import type { ComposedAccount, ExecutorEvent, ExecutorSessionHeader } from 'dsh-invest-executor-session-format';

export const PAPER_PERP: ComposedAccount = {
  executorId: 'paper:binance:linear-usdt', pluginId: 'binance', kind: 'perp', mode: 'paper', accountId: 'a1', venue: 'binance', accountRef: 'vault:paper', instruments: [],
};

export const LIVE_HK: ComposedAccount = {
  executorId: 'live:longbridge:stock', pluginId: 'longbridge', kind: 'hk', mode: 'live', accountId: 'a2', venue: 'longbridge', accountRef: 'vault:live', instruments: [],
};

export function headerWith(accounts: readonly ComposedAccount[]): ExecutorSessionHeader {
  return {
    v: 4,
    kind: 'header',
    sessionId: 'exs_1',
    seq: 0,
    createdAt: 1_760_000_000_000,
    by: 'agent',
    timezone: 'UTC',
    restore: 'auto',
    agents: [],
    accounts,
    policies: {},
    generation: 1,
  };
}

export function ev(seq: number, type: string, data: unknown): ExecutorEvent {
  return { v: 2, seq, at: 1_760_000_000_000 + seq, type: type as ExecutorEvent['type'], data };
}
