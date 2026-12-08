// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ActivityEventView, ExecutorTurnView } from 'dsh-invest-executor-api';
import { buildConversationRowSet } from '../src/conversation-rows.ts';
import { createConversationController } from '../src/conversation-core/conversation-controller.ts';
import { translatorFor } from '../src/i18n.ts';
import { sessionView } from './helpers.ts';

function fixture(events: number, turns: number): { activity: ActivityEventView[]; outline: ExecutorTurnView[] } {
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
    outline.push({ turn, anchorSeq: anchor, turnSeq: start, tickSeq: turn, endSeq: activity.at(-1)?.seq, time: anchor, status: 'closed' });
  }
  return { activity, outline };
}

describe('conversation row materializer scale', () => {
  it('materializes 10k events without pathological cost', () => {
    const { activity, outline } = fixture(10_000, 200);
    const controller = createConversationController();
    controller.replace(activity, outline);
    const started = performance.now();
    const set = buildConversationRowSet({
      view: sessionView(), t: translatorFor('zh'), selectedAccountIds: [], activity, conversation: controller.snapshot(),
    });
    const elapsed = performance.now() - started;
    expect(set.rows.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(5_000);
  });
});
