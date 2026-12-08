// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ActivityEventView, ExecutorTurnView } from 'dsh-invest-executor-api';
import { buildExecutorNodes } from '../src/conversation-core/build-nodes.ts';
import { createExecutorGroupState } from '../src/conversation-core/group-state.ts';
import { clearExecutorNodeRenderers, registerExecutorNodeRenderer, resolveExecutorNodeRenderer } from '../src/conversation-core/node-renderers.ts';

const event = (seq: number, type: string, data: Record<string, unknown> = {}): ActivityEventView => ({ seq, time: seq, type, data });
const turn: ExecutorTurnView = { turn: 1, anchorSeq: 1, turnSeq: 2, tickSeq: 1, time: 1, status: 'closed', endSeq: 5 };

describe('executor group state', () => {
  it('returns the cached snapshot until members change and reuses the group key', () => {
    const state = createExecutorGroupState();
    const first = buildExecutorNodes({ turns: [turn], activity: [event(1, 'scheduler/tick'), event(2, 'cycle/start', { turn: 1 }), event(3, 'action/call', { actionId: 'a1', turn: 1 }), event(5, 'cycle/end', { turn: 1 })] });
    const a = state.accept(first, [turn]);
    expect(state.accept(first, [turn])).toBe(a);
    const second = buildExecutorNodes({ turns: [turn], activity: [event(1, 'scheduler/tick'), event(2, 'cycle/start', { turn: 1 }), event(3, 'step/start', { turn: 1, step: 1 }), event(4, 'action/call', { actionId: 'a1', turn: 1 }), event(5, 'cycle/end', { turn: 1 })] });
    const b = state.accept(second, [turn]);
    expect(b.turns[0]?.groups[0]?.key).toBe(a.turns[0]?.groups[0]?.key);
  });
});

describe('executor node renderers', () => {
  it('registers and resolves a kind with an isolated disposer', () => {
    clearExecutorNodeRenderers();
    const renderer = () => null;
    const dispose = registerExecutorNodeRenderer('action', renderer);
    expect(resolveExecutorNodeRenderer('action')).toBe(renderer);
    dispose();
    expect(resolveExecutorNodeRenderer('action')).toBeUndefined();
  });
});
