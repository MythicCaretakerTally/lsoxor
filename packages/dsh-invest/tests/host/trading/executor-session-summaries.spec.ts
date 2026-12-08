// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { executorSessionSummaryOf } from '../../../src/host/trading/executor-session-summaries.ts';

const entry = { sessionId: 'es_1', createdAt: 10, lastSeq: 3, state: 'running' as const };
const inspection = {
  title: 'Paper',
  strategyId: 'strat_1',
  mode: 'paper' as const,
  agents: ['agent-1'],
  header: { accounts: [{ accountId: 'paper:account' }] },
};

describe('executorSessionSummaryOf', () => {
  it('把策略挂载的会话并入 sessionIds', () => {
    expect(executorSessionSummaryOf(entry, { ...inspection, agents: [] }, 'agent-1').sessionIds).toEqual(['agent-1']);
    expect(executorSessionSummaryOf(entry, inspection, 'agent-1').sessionIds).toEqual(['agent-1']);
    expect(executorSessionSummaryOf(entry, inspection, 'agent-2').sessionIds).toEqual(['agent-1', 'agent-2']);
  });

  it('保留没有策略挂载的会话原样', () => {
    expect(executorSessionSummaryOf(entry, inspection).sessionIds).toEqual(['agent-1']);
    expect(executorSessionSummaryOf(entry, { ...inspection, agents: [] }).sessionIds).toBeUndefined();
  });
});
