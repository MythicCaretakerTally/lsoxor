// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ActivityEventView, ExecutorTurnView } from 'dsh-invest-executor-api';
import { checkConversationParity, checkNodeParity } from '../src/conversation-core/shadow-parity.ts';

const event = (seq: number, type: string, data: Record<string, unknown> = {}): ActivityEventView => ({ seq, time: seq, type, data });
const turn: ExecutorTurnView = { turn: 1, anchorSeq: 1, turnSeq: 2, tickSeq: 1, time: 1, status: 'closed', endSeq: 6 };

describe('conversation shadow parity', () => {
  it('assigns every event to one node and keeps group members on their turn', () => {
    const activity = [
      event(1, 'scheduler/tick'), event(2, 'cycle/start', { turn: 1 }), event(3, 'step/start', { turn: 1, step: 1 }),
      event(4, 'action/call', { actionId: 'a1', turn: 1 }), event(5, 'fill/fill', { fillId: 'f1', turn: 1 }), event(6, 'cycle/end', { turn: 1, reason: 'completed' }),
    ];
    const parity = checkConversationParity(activity, [turn]);
    expect(parity.issues).toEqual([]);
    expect(parity.nodes).toHaveLength(5);
  });

  it('reports a duplicated event when two nodes claim the same seq', () => {
    const activity = [event(1, 'scheduler/tick'), event(2, 'cycle/start', { turn: 1 })];
    const nodes = [
      { key: 'a', kind: 'system' as const, source: 'activity' as const, anchorSeq: 1, lastSeq: 1, time: 1, events: [activity[0]!], data: { kind: 'system' as const }, presentation: { at: 1 } },
      { key: 'b', kind: 'system' as const, source: 'activity' as const, anchorSeq: 1, lastSeq: 1, time: 1, events: [activity[0]!], data: { kind: 'system' as const }, presentation: { at: 1 } },
    ];
    const issues = checkNodeParity(activity, nodes, []);
    expect(issues.map((issue) => issue.kind)).toEqual(['duplicate-event', 'missing-event']);
  });
});
