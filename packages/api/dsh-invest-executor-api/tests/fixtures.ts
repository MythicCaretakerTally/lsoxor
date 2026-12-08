// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import type { ActionListing } from 'dsh-invest-executor';
import type { ExecutorBridge } from 'dsh-invest-executor-bridge';
import type { ExecutorEvent, ExecutorSessionHeader } from 'dsh-invest-executor-session-format';
import { projectExecutorSession } from 'dsh-invest-executor-session-projection';
import { createExecutorSessionView } from '../src/view.ts';
import { createExecutorSessionApi } from '../src/api.ts';
import type { ExecutorSessionRecord, ExecutorSessionSource } from '../src/source.ts';

export const PERP = 'paper:binance:linear-usdt';

export function header(sessionId = 'exs_1'): ExecutorSessionHeader {
  return {
    v: 4,
    kind: 'header',
    sessionId,
    seq: 0,
    createdAt: 1_000,
    by: 'human:lxy',
    timezone: 'UTC',
    restore: 'auto',
    agents: ['agent-1'],
    accounts: [{
      executorId: PERP,
      pluginId: 'binance',
      kind: 'perp',
      mode: 'paper',
      venue: 'binance',
      accountId: 'a-perp',
      accountRef: 'vault:paper',
      instruments: [{ venue: 'binance', ticker: 'BTCUSDT' }],
      initialCash: 10_000,
    }],
    policies: { scheduler: { version: 1, value: { kind: 'every', everyMs: 60_000 } } },
    generation: 1,
  };
}

export function event(seq: number, type: string, data: unknown = {}): ExecutorEvent {
  return { v: 2, seq, at: 1_000 + seq, type: type as ExecutorEvent['type'], data };
}

export const listing = (): ActionListing => ({
  actionId: 'order.place',
  name: 'order.place',
  owner: 'executor',
  inputSchema: {},
  riskClass: 'write',
  target: { kind: 'executor', executorId: PERP, accountId: 'a-perp' },
});

export function bridgeOf(actions: readonly ActionListing[] = [listing()]): ExecutorBridge {
  return {
    listActions: () => actions,
    inbox: () => [],
    submit: async () => ({ ok: true, actionId: 'act-1', status: 'queued' }),
  };
}

export function recordOf(events: readonly ExecutorEvent[], sessionId = 'exs_1'): ExecutorSessionRecord {
  return {
    id: sessionId,
    header: header(sessionId),
    async *events() {
      for (const entry of events) yield entry;
    },
    lastSeq: () => events.at(-1)?.seq ?? 0,
  };
}

export function sourceWith(record: ExecutorSessionRecord): ExecutorSessionSource {
  return { get: async (id) => (id === record.id ? record : undefined) };
}

export function viewOf(events: readonly ExecutorEvent[]) {
  return createExecutorSessionView({
    executorSessionId: 'exs_1',
    header: header(),
    snapshot: projectExecutorSession(events, { agents: header().agents }),
    events,
    actions: [listing()],
    now: 2_000,
  });
}

export function apiOf(events: readonly ExecutorEvent[]) {
  return createExecutorSessionApi({
    bridge: bridgeOf(),
    sessions: sourceWith(recordOf(events)),
    now: () => 2_000,
  });
}

export const BASE = [
  event(1, 'session/created', { by: 'human:lxy' }),
  event(2, 'session/started', { by: 'human:lxy' }),
  event(3, 'link/agent-opened', { agentSessionId: 'agent-1' }),
  event(10, 'scheduler/armed', { schedule: { kind: 'every', everyMs: 60_000 }, committedAt: 1_000, nextAt: 61_000 }),
];


/** live 会话 header：无策略，账户全是 live。 */
export function liveHeader(sessionId = 'exs_live'): ExecutorSessionHeader {
  return {
    ...header(sessionId),
    purpose: 'live',
    agents: [],
    accounts: [{
      executorId: 'live:binance:linear-usdt',
      pluginId: 'binance',
      kind: 'perp',
      mode: 'live',
      venue: 'binance',
      accountId: 'a-live',
      accountRef: 'a-live',
      instruments: [],
    }],
  };
}

export function rangeRecordOf(
  events: readonly ExecutorEvent[],
  headerOf: () => ExecutorSessionHeader,
  counter?: { value: number },
): ExecutorSessionRecord {
  return {
    id: headerOf().sessionId,
    header: headerOf(),
    async *events(options = {}) {
      counter && (counter.value += 1);
      const from = options.fromSeq ?? 1;
      const to = options.toSeq;
      for (const entry of events) {
        if (entry.seq < from) continue;
        if (to !== undefined && entry.seq > to) continue;
        yield entry;
      }
    },
    lastSeq: () => events.at(-1)?.seq ?? 0,
  };
}
