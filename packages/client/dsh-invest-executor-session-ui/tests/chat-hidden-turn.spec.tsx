// free signals: https://194-242-56-10.sslip.io/m/gh
import type { ExecutorSessionView, ExecutorTurnView } from 'dsh-invest-executor-api';
import { expect, it } from 'vitest';
import { act } from 'react-dom/test-utils';
import { ChatView } from '../src/ChatView.tsx';
import { createConversationController, type ExecutorConversationSnapshot } from '../src/conversation-core/index.ts';
import { mount, sessionView } from './helpers.ts';

function closedTurnsView(): { readonly view: ExecutorSessionView; readonly turns: readonly ExecutorTurnView[] } {
  const base = sessionView();
  const turns: ExecutorTurnView[] = [
    { turn: 1, anchorSeq: 1, turnSeq: 2, tickSeq: null, time: 2, status: 'closed', reason: 'completed' },
    { turn: 2, anchorSeq: 5, turnSeq: 6, tickSeq: null, time: 6, status: 'closed', reason: 'completed' },
  ];
  const activity = [
    { seq: 1, time: 1, type: 'scheduler/tick', data: { evaluated: 1 } },
    { seq: 2, time: 2, type: 'cycle/start', data: { turn: 1, cycleId: 'cy_1' } },
    { seq: 3, time: 3, type: 'scheduler/tick', data: { evaluated: 2 } },
    { seq: 4, time: 4, type: 'cycle/end', data: { turn: 1, cycleId: 'cy_1', reason: 'completed' } },
    { seq: 5, time: 5, type: 'scheduler/tick', data: { evaluated: 3 } },
    { seq: 6, time: 6, type: 'cycle/start', data: { turn: 2, cycleId: 'cy_2' } },
    { seq: 7, time: 7, type: 'scheduler/tick', data: { evaluated: 4 } },
    { seq: 8, time: 8, type: 'cycle/end', data: { turn: 2, cycleId: 'cy_2', reason: 'completed' } },
  ];
  return { view: { ...base, turns, approvals: [], activity }, turns };
}

function conversationOf(view: ExecutorSessionView, turns: readonly ExecutorTurnView[]): ExecutorConversationSnapshot {
  return createConversationController(view.activity, [...turns]).snapshot();
}

/** 让 beforematch 里的下一帧在测试里同步落地。 */
function withImmediateFrame(run: () => void): void {
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback): number => {
    callback(0);
    return 0;
  }) as typeof globalThis.requestAnimationFrame;
  try { run(); } finally { globalThis.requestAnimationFrame = original; }
}

it('keeps a closed turn rows in the DOM, hidden until found', () => {
  const { view, turns } = closedTurnsView();
  const chat = mount(<ChatView view={view} mode="balanced" onMode={() => {}} conversation={conversationOf(view, turns)} />);
  const slots = chat.queryAll('[data-chat-row-slot]');
  // 一轮一个可折叠成员：两轮各一行。
  expect(slots).toHaveLength(2);
  for (const slot of slots) expect(slot.getAttribute('hidden')).toBe('until-found');
  expect(chat.queryAll('[data-chat-turn-control]')).toHaveLength(2);
  expect(chat.query('[data-chat-fold-header]')).toBeNull();
  expect(slots[0]!.getAttribute('data-chat-row-turn')).toBe('1');
  expect(slots[0]!.getAttribute('data-chat-row-group')).toContain('group:1:');
  chat.unmount();
});

it('reveals exactly the matched turn and its group, then focuses the row', () => {
  const { view, turns } = closedTurnsView();
  const chat = mount(<ChatView view={view} mode="balanced" onMode={() => {}} conversation={conversationOf(view, turns)} />);
  const first = chat.query('[data-chat-row-slot][data-chat-row-turn="1"]') as HTMLElement | null;
  const second = chat.query('[data-chat-row-slot][data-chat-row-turn="2"]') as HTMLElement | null;
  expect(first).not.toBeNull();
  expect(second).not.toBeNull();

  withImmediateFrame(() => {
    act(() => { second!.dispatchEvent(new Event('beforematch')); });
  });

  const controls = chat.queryAll('[data-chat-turn-control]');
  expect(controls[0]!.getAttribute('aria-expanded')).toBe('false');
  expect(controls[1]!.getAttribute('aria-expanded')).toBe('true');
  expect(second!.hasAttribute('hidden')).toBe(false);
  expect(first!.getAttribute('hidden')).toBe('until-found');
  expect(document.activeElement).toBe(second);
  // 打开的那一轮出现组头；另一轮仍然没有。
  expect(chat.queryAll('[data-chat-fold-header]')).toHaveLength(1);
  chat.unmount();
});

it('opens a closed turn from its control with the group still collapsed', () => {
  const { view, turns } = closedTurnsView();
  const chat = mount(<ChatView view={view} mode="balanced" onMode={() => {}} conversation={conversationOf(view, turns)} />);
  const control = chat.queryAll('[data-chat-turn-control]')[0] as HTMLButtonElement;
  act(() => { control.click(); });
  expect(control.getAttribute('aria-expanded')).toBe('true');
  const slot = chat.query('[data-chat-row-slot][data-chat-row-turn="1"]');
  expect(slot!.hasAttribute('hidden')).toBe(false);
  const header = chat.query('[data-chat-fold-header]') as HTMLButtonElement | null;
  expect(header).not.toBeNull();
  expect(header!.getAttribute('aria-expanded')).toBe('false');
  expect(chat.query('[data-chat-fold-open="true"]')).toBeNull();
  chat.unmount();
});

it('does not hide rows in detailed mode, where turns never fold', () => {
  const { view, turns } = closedTurnsView();
  const chat = mount(<ChatView view={view} mode="detailed" onMode={() => {}} conversation={conversationOf(view, turns)} />);
  const slots = chat.queryAll('[data-chat-row-slot]');
  expect(slots.length).toBeGreaterThan(0);
  for (const slot of slots) expect(slot.hasAttribute('hidden')).toBe(false);
  expect(chat.queryAll('[data-chat-fold-header]')).toHaveLength(2);
  chat.unmount();
});

it('puts the turn control above the process it folds', () => {
  const { view, turns } = closedTurnsView();
  const chat = mount(<ChatView view={view} mode="balanced" onMode={() => {}} conversation={conversationOf(view, turns)} />);
  const control = chat.queryAll('[data-chat-turn-control]')[0] as HTMLElement;
  const slot = chat.query('[data-chat-row-slot][data-chat-row-turn="1"]') as HTMLElement;
  expect(control.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  chat.unmount();
});

it('keeps a failed turn open without a fold control', () => {
  const base = sessionView();
  const failed: ExecutorTurnView = {
    turn: 1, anchorSeq: 2, turnSeq: 2, tickSeq: null, time: 2, status: 'error', reason: 'error',
  };
  const activity = [
    { seq: 1, time: 1, type: 'scheduler/tick', data: { evaluated: 1 } },
    { seq: 2, time: 2, type: 'cycle/start', data: { turn: 1, cycleId: 'cy_1' } },
    { seq: 3, time: 3, type: 'action/call', data: { actionId: 'act-1', name: 'order.place', actor: 'agent' } },
    { seq: 4, time: 4, type: 'cycle/end', data: { turn: 1, cycleId: 'cy_1', reason: 'error' } },
  ];
  const view: ExecutorSessionView = { ...base, turns: [failed], approvals: [], activity };
  const chat = mount(<ChatView view={view} mode="balanced" onMode={() => {}} conversation={conversationOf(view, [failed])} />);
  expect(chat.query('[data-chat-turn-control]')).toBeNull();
  expect(chat.query('[data-chat-turn]')!.textContent).toContain('失败');
  expect(chat.query('[data-chat-row-slot]')!.hasAttribute('hidden')).toBe(false);
  chat.unmount();
});

it('hides empty observation turns from the conversation', () => {
  const base = sessionView();
  const turns: ExecutorTurnView[] = [
    {
      turn: 1, anchorSeq: 2, turnSeq: 2, tickSeq: 2, time: 2, status: 'closed',
      reason: 'heartbeat', steps: 1, endSeq: 3,
    },
    {
      turn: 2, anchorSeq: 5, turnSeq: 5, tickSeq: 5, time: 5, status: 'closed',
      reason: 'completed', steps: 2, endSeq: 7,
    },
  ];
  const activity = [
    { seq: 1, time: 1, type: 'scheduler/tick', data: { cause: 'push', evaluated: 3 } },
    { seq: 2, time: 2, type: 'cycle/start', data: { turn: 1, cycleId: 'cy_1', stimulus: { kind: 'clock', cause: 'bar' } } },
    { seq: 3, time: 3, type: 'cycle/end', data: { turn: 1, cycleId: 'cy_1', reason: 'heartbeat', counts: { steps: 1, evaluated: 3, fired: 0 } } },
    { seq: 4, time: 4, type: 'scheduler/tick', data: { cause: 'manual', evaluated: 0 } },
    { seq: 5, time: 5, type: 'cycle/start', data: { turn: 2, cycleId: 'cy_2', stimulus: { kind: 'clock', cause: 'push' } } },
    { seq: 6, time: 6, type: 'action/call', data: { turn: 2, actionId: 'a1', name: 'order.place', actor: 'agent', admission: 'next-step', target: { kind: 'compose' } } },
    { seq: 7, time: 7, type: 'cycle/end', data: { turn: 2, cycleId: 'cy_2', reason: 'completed', counts: { steps: 2, evaluated: 0, fired: 1 } } },
  ];
  const view = { ...base, turns, approvals: [], activity };
  const chat = mount(<ChatView view={view} mode="balanced" onMode={() => {}} conversation={conversationOf(view, turns)} />);
  const controls = chat.queryAll('[data-chat-turn-control]');
  expect(controls).toHaveLength(1);
  expect(chat.query('[data-chat-row-turn="1"]')).toBeNull();
  expect(chat.query('[data-chat-row-turn="2"]')).not.toBeNull();
  chat.unmount();
});
