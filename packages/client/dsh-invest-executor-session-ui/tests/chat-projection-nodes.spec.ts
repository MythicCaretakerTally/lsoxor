// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { AccountView, ApprovalView, ClockView } from 'dsh-invest-executor-api';
import { buildProjectionNodes } from '../src/conversation-core/build-nodes.ts';
import { buildExecutorGroups } from '../src/conversation-core/group-definition.ts';

const clock: ClockView = { status: 'running', scheduleKind: 'every', nextAt: 1, lastTickAt: 1, lastCause: 'schedule', coalescedCount: 0, barCount: 1 };
const account: AccountView = { accountId: 'a', executorId: 'x', label: 'x', mode: 'paper', venue: 'binance', equity: '1', currency: 'USDT', status: 'assigned', diff: [] } as AccountView;
const approval: ApprovalView = { actionId: 'a1', target: { kind: 'executor', executorId: 'x', accountId: 'a' }, remainingMs: 0, policy: 'human-approval' };

describe('projection-only nodes', () => {
  it('creates stable session/approval/account nodes and keeps them out of groups', () => {
    const nodes = buildProjectionNodes({
      executorSessionId: 'es1', status: 'running', clock, approvals: [approval], accounts: [account],
      activity: [{ seq: 7, time: 7, type: 'risk/assess', data: { actionId: 'a1', verdict: 'ask' } }],
    });
    expect(nodes.map((node) => node.key)).toEqual(['session:es1', 'approval:a1', 'account:x:a']);
    expect(nodes.every((node) => node.source === 'projection')).toBe(true);
    expect(nodes[1]?.anchorSeq).toBe(7);
    const groups = buildExecutorGroups(nodes, [{ turn: 1, anchorSeq: 1, turnSeq: 2, tickSeq: 1, time: 1, status: 'closed', endSeq: 3 }]);
    expect(groups.byNode.size).toBe(0);
  });

  it('seeds baseline open actions, orders, and approvals as projection nodes', () => {
    const nodes = buildProjectionNodes({
      executorSessionId: 'es1', status: 'running', clock, approvals: [], accounts: [],
      activity: [],
      baseline: {
        projectionAsOfSeq: 20,
        turns: [],
        openTurn: { turn: 1, tickSeq: 1, anchorSeq: 1, turnSeq: 2, processStartSeq: 2, stepKeys: [], actionKeys: [], lastSeq: 20 },
        openActions: [{ actionId: 'a1', name: 'order.place', actor: 'agent', admission: 'next-step', target: { kind: 'executor', executorId: 'x', accountId: 'a' }, seq: 3, time: 3 }],
        openOrders: [{ clientOrderId: 'o1', executorId: 'x', accountId: 'a', mode: 'paper', status: 'intent', qty: '1', price: '2' }],
        activeApprovals: [approval],
      },
    });
    expect(nodes.map((node) => node.key)).toContain('action:a1');
    expect(nodes.map((node) => node.key)).toContain('order:o1');
    expect(nodes.find((node) => node.key === 'action:a1')?.turn).toBe(1);
  });
});
