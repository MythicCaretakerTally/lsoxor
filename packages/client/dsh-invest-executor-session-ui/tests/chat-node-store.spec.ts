// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { ActivityEventView } from 'dsh-invest-executor-api';
import { buildExecutorNodes } from '../src/conversation-core/build-nodes.ts';
import { createExecutorNodeStore } from '../src/conversation-core/node-store.ts';
import { buildExecutorGroups } from '../src/conversation-core/group-definition.ts';

const event = (seq: number, type: string, data: Record<string, unknown>): ActivityEventView => ({ seq, time: seq, type, data });

describe('executor node store', () => {
  it('notifies only changed keys and keeps sources stable', () => {
    const initial = buildExecutorNodes({ turns: [], activity: [event(1, 'title/title', {}), event(2, 'error/error', {})] });
    const store = createExecutorNodeStore(initial);
    const first = store.source('event:1');
    const listener = vi.fn();
    first.subscribe(listener);
    store.replace([...initial, ...buildExecutorNodes({ turns: [], activity: [event(3, 'scheduler/tick', {})] })]);
    expect(listener).not.toHaveBeenCalled();
    expect(store.get('clock:3')?.kind).toBe('system');
  });

  it('exposes stable turn data, bottom, and process sources', () => {
    const nodes = buildExecutorNodes({
      turns: [{ turn: 1, anchorSeq: 1, turnSeq: 2, tickSeq: 1, time: 1, status: 'closed' }],
      activity: [event(1, 'scheduler/tick', {}), event(2, 'cycle/start', { turn: 1 }), event(3, 'action/call', { actionId: 'a1', turn: 1 })],
    });
    const store = createExecutorNodeStore(nodes);
    const actionSource = store.turnDataSource(1, 'action');
    const listener = vi.fn();
    actionSource.subscribe(listener);
    expect(actionSource.getSnapshot().map((node) => node.key)).toEqual(['action:a1']);
    expect(store.bottomSource('action:a1').getSnapshot()).toBe(false);
    expect(store.processSource('turn-process:1').getSnapshot()?.kind).toBe('turn-process');
    store.replace([...nodes, ...buildExecutorNodes({ turns: [], activity: [event(4, 'action/call', { actionId: 'a2', turn: 1 })] })]);
    expect(actionSource.getSnapshot().map((node) => node.key)).toEqual(['action:a1', 'action:a2']);
    expect(listener).toHaveBeenCalled();
  });

  it('groups one Turn, leaves tick/approval/error outside, and reuses the key on prepend', () => {
    const turns = [{ turn: 1, anchorSeq: 1, turnSeq: 2, tickSeq: 1, time: 1, status: 'closed' }] as const;
    const later = buildExecutorNodes({
      turns,
      activity: [
        event(1, 'scheduler/tick', {}), event(2, 'cycle/start', { turn: 1 }),
        event(3, 'agent/turn', { agentSessionId: 'a1', decision: 'act', seqFrom: 0, seqTo: 1, turn: 1 }), event(4, 'action/call', { actionId: 'a1', turn: 1 }),
        event(5, 'risk/assess', { actionId: 'a1' }), event(6, 'error/raised', { code: 'x', scope: 'cycle', retryable: false, message: 'boom', turn: 1 }),
        event(7, 'cycle/end', { turn: 1, reason: 'completed' }),
      ],
    });
    const before = buildExecutorGroups(later, turns);
    expect(before.turns[0]?.groups[0]?.members).toEqual(['event:3', 'action:a1']);
    expect(before.turns[0]?.groups[0]?.categories).toEqual([{ kind: 'system', count: 1 }, { kind: 'action', count: 1 }]);
    expect(before.byNode.has('tick:1')).toBe(false);
    expect(before.byNode.has('approval:a1')).toBe(false);
    expect(before.byNode.has('error:6')).toBe(false);
    const earlier = buildExecutorNodes({
      turns,
      activity: [event(1, 'scheduler/tick', {}), event(2, 'cycle/start', { turn: 1 }), event(3, 'agent/turn', { agentSessionId: 'a1', decision: 'act', seqFrom: 0, seqTo: 1, turn: 1 }), event(4, 'action/call', { actionId: 'a1', turn: 1 })],
    });
    const after = buildExecutorGroups(earlier, turns, before.turns.flatMap((turn) => turn.groups));
    expect(after.turns[0]?.groups[0]?.key).toBe(before.turns[0]?.groups[0]?.key);
  });
});
