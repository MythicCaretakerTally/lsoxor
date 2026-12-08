// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ActivityEventView, ExecutorTurnView } from 'dsh-invest-executor-api';
import { buildExecutorNodes } from '../src/conversation-core/build-nodes.ts';
import { buildExecutorGroups } from '../src/conversation-core/group-definition.ts';
import { createConversationController } from '../src/conversation-core/conversation-controller.ts';
import { checkConversationParity } from '../src/conversation-core/shadow-parity.ts';

function fixture(events: number, turns: number): { activity: ActivityEventView[]; turns: ExecutorTurnView[] } {
  const activity: ActivityEventView[] = [];
  const outline: ExecutorTurnView[] = [];
  const perTurn = Math.floor(events / turns);
  let seq = 1;
  for (let turn = 1; turn <= turns; turn += 1) {
    const anchor = seq;
    activity.push({ seq: seq++, time: seq, type: 'scheduler/tick', data: { barCount: 1 } });
    const start = seq;
    activity.push({ seq: seq++, time: seq, type: 'cycle/start', data: { turn, trigger: { kind: 'clock', tickSeq: turn } } });
    for (let index = 0; index < perTurn - 3; index += 1) {
      activity.push({ seq: seq++, time: seq, type: 'step/start', data: { turn, step: 1 } });
      activity.push({ seq: seq++, time: seq, type: 'action/call', data: { actionId: `a-${turn}-${index}`, turn } });
    }
    activity.push({ seq: seq++, time: seq, type: 'cycle/end', data: { turn, reason: 'completed' } });
    outline.push({
      turn, anchorSeq: anchor, turnSeq: start, tickSeq: turn,
      endSeq: activity.at(-1)?.seq, time: anchor, status: 'closed',
    });
  }
  return { activity, turns: outline };
}

describe('conversation scale boundary', () => {
  it('builds and groups 10k activity events without pathological cost', () => {
    const { activity, turns } = fixture(10_000, 200);
    const started = performance.now();
    const nodes = buildExecutorNodes({ activity, turns });
    const groups = buildExecutorGroups(nodes, turns);
    const elapsed = performance.now() - started;
    expect(nodes.length).toBeGreaterThan(0);
    expect(groups.turns).toHaveLength(200);
    expect(elapsed).toBeLessThan(3000);
  });

  it('replaces the page conversation window with 10k events within the boundary', () => {
    const { activity, turns } = fixture(10_000, 200);
    const controller = createConversationController();
    const started = performance.now();
    controller.replace(activity, turns);
    const elapsed = performance.now() - started;
    expect(controller.snapshot().entries).toHaveLength(activity.length);
    expect(controller.snapshot().groups.turns).toHaveLength(200);
    expect(elapsed).toBeLessThan(3000);
  });

  it('runs shadow parity over 10k events within the boundary', () => {
    const { activity, turns } = fixture(10_000, 200);
    const started = performance.now();
    const parity = checkConversationParity(activity, turns);
    const elapsed = performance.now() - started;
    expect(parity.issues).toEqual([]);
    expect(elapsed).toBeLessThan(3000);
  });
});
