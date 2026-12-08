// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ActivityEventView, ExecutorTurnView } from 'dsh-invest-executor-api';
import { createExecutorConversation } from '../src/conversation-core/conversation.ts';
import { createJournalWindow } from '../src/conversation-core/journal-window.ts';

const event = (seq: number, type: string, data: Record<string, unknown> = {}): ActivityEventView => ({ seq, time: seq, type, data });
const seedTurn: ExecutorTurnView = { turn: 1, anchorSeq: 1, turnSeq: 2, tickSeq: 1, time: 1, status: 'open' };

function fakeWindow(entries: ActivityEventView[]) {
  return createJournalWindow({
    initial: { entries, hasMore: false },
    fetchPage: async () => ({ activity: [], firstSeq: 0, hasMore: false, totalEvents: 0, loadedEvents: 0, asOfSeq: 0 }),
  });
}

describe('executor conversation', () => {
  it('keeps node/store and groups in sync when a turn closes', () => {
    const window = fakeWindow([
      event(1, 'scheduler/tick'), event(2, 'cycle/start', { turn: 1 }),
      event(3, 'step/start', { turn: 1, step: 1 }), event(4, 'action/call', { actionId: 'a1', turn: 1 }),
    ]);
    const conversation = createExecutorConversation(window, [seedTurn]);
    expect(conversation.snapshot().groups.turns[0]?.closed).toBe(false);
    window.append(event(5, 'cycle/end', { turn: 1, reason: 'completed' }));
    expect(conversation.snapshot().groups.turns[0]?.closed).toBe(true);
    expect(conversation.snapshot().nodes.get('turn-process:1')?.events).toHaveLength(2);
    expect(conversation.snapshot().nodes.get('action:a1')?.anchorSeq).toBe(4);
    expect(conversation.snapshot().parityIssues).toEqual([]);
  });

  it('keeps in-turn clock ticks as process members, not extra turn boundaries', () => {
    const window = fakeWindow([
      event(1, 'scheduler/tick'), event(2, 'cycle/start', { turn: 1 }),
      event(3, 'scheduler/tick'), event(4, 'scheduler/tick'),
      event(5, 'cycle/end', { turn: 1, reason: 'completed' }),
    ]);
    const conversation = createExecutorConversation(window, [seedTurn]);
    const turn = conversation.snapshot().groups.turns[0];
    expect(turn?.groups[0]?.members).toHaveLength(2);
    expect(conversation.snapshot().nodes.get('clock:3')?.kind).toBe('system');
    expect(conversation.snapshot().nodes.get('tick:1')?.kind).toBe('clock-tick');
  });

  it('reuses the group key when older members are prepended', async () => {
    const window = createJournalWindow({
      initial: {
        entries: [event(1, 'scheduler/tick'), event(2, 'cycle/start', { turn: 1 }), event(4, 'step/start', { turn: 1, step: 1 }), event(5, 'action/call', { actionId: 'a1', turn: 1 })],
        hasMore: true,
      },
      fetchPage: async () => ({
        activity: [event(1, 'scheduler/tick'), event(2, 'cycle/start', { turn: 1 }), event(3, 'step/start', { turn: 1, step: 1 })],
        firstSeq: 1, hasMore: false, totalEvents: 5, loadedEvents: 3, asOfSeq: 5,
      }),
    });
    const conversation = createExecutorConversation(window, [{ ...seedTurn, status: 'closed', endSeq: 6 }]);
    const before = conversation.snapshot().groups.turns[0]?.groups[0]?.key;
    await window.loadOlder();
    expect(conversation.snapshot().groups.turns[0]?.groups[0]?.key).toBe(before);
  });
});
