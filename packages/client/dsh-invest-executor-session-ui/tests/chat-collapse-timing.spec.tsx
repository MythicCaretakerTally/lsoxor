// free signals: https://194-242-56-10.sslip.io/m/gh
import type { ExecutorSessionView, ExecutorTurnView } from 'dsh-invest-executor-api';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react-dom/test-utils';
import { ChatView } from '../src/ChatView.tsx';
import { createConversationController } from '../src/conversation-core/index.ts';
import { mount, sessionView } from './helpers.ts';

type Event = { seq: number; time: number; type: string; data: Record<string, unknown> };

const tick = (seq: number, turn?: number): Event => ({ seq, time: seq, type: 'scheduler/tick', data: { evaluated: 1, ...(turn === undefined ? {} : { turn }) } });
const turnStart = (seq: number, turn: number): Event => ({ seq, time: seq, type: 'cycle/start', data: { turn, cycleId: `cy_${turn}` } });
const turnEnd = (seq: number, turn: number): Event => ({ seq, time: seq, type: 'cycle/end', data: { turn, cycleId: `cy_${turn}`, reason: 'completed' } });

const openFirst: readonly Event[] = [tick(1), turnStart(2, 1), tick(3, 1)];
const closedFirst: readonly Event[] = [...openFirst, turnEnd(4, 1)];
const secondTurn: readonly Event[] = [...closedFirst, tick(5), turnStart(6, 2), tick(7, 2)];

const turnView = (turn: number, anchorSeq: number, status: ExecutorTurnView['status']): ExecutorTurnView =>
  ({ turn, anchorSeq, turnSeq: anchorSeq + 1, tickSeq: null, time: anchorSeq, status, ...(status === 'closed' ? { reason: 'completed' } : {}) });

function viewOf(activity: readonly Event[], turns: readonly ExecutorTurnView[]): { view: ExecutorSessionView; conversation: ReturnType<typeof createConversationController>['snapshot'] extends () => infer S ? S : never } {
  const view: ExecutorSessionView = { ...sessionView(), status: 'stopped', turns: [...turns], approvals: [], activity: [...activity] };
  return { view, conversation: createConversationController(view.activity, [...turns]).snapshot() };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('folds a finished turn right away with completion timing', () => {
  const first = viewOf(openFirst, [turnView(1, 1, 'open')]);
  const chat = mount(<ChatView {...first} mode="balanced" onMode={() => {}} collapseTiming="completion" />);
  chat.rerender(<ChatView {...viewOf(closedFirst, [turnView(1, 1, 'closed')])} mode="balanced" onMode={() => {}} collapseTiming="completion" />);
  expect(chat.query('[data-chat-turn-closing]')).not.toBeNull();
  act(() => { vi.advanceTimersByTime(260); });
  expect(chat.query('[data-chat-turn-closing]')).toBeNull();
  expect(chat.query('[data-chat-row-slot][data-chat-row-turn="1"]')!.getAttribute('hidden')).toBe('until-found');
  chat.unmount();
});

it('keeps a finished turn open until the next turn starts with next-input timing', () => {
  const first = viewOf(openFirst, [turnView(1, 1, 'open')]);
  const chat = mount(<ChatView {...first} mode="balanced" onMode={() => {}} collapseTiming="next-input" />);
  chat.rerender(<ChatView {...viewOf(closedFirst, [turnView(1, 1, 'closed')])} mode="balanced" onMode={() => {}} collapseTiming="next-input" />);
  expect(chat.query('[data-chat-turn-closing]')).toBeNull();
  const control = chat.query('[data-chat-turn-control]') as HTMLButtonElement;
  expect(control.getAttribute('aria-expanded')).toBe('true');
  expect(chat.query('[data-chat-row-slot][data-chat-row-turn="1"]')!.hasAttribute('hidden')).toBe(false);

  chat.rerender(<ChatView {...viewOf(secondTurn, [turnView(1, 1, 'closed'), turnView(2, 5, 'open')])} mode="balanced" onMode={() => {}} collapseTiming="next-input" />);
  expect(chat.query('[data-chat-turn-closing]')).not.toBeNull();
  act(() => { vi.advanceTimersByTime(260); });
  expect(chat.query('[data-chat-row-slot][data-chat-row-turn="1"]')!.getAttribute('hidden')).toBe('until-found');
  chat.unmount();
});

it('lets the reader collapse a deferred turn by hand', () => {
  const first = viewOf(openFirst, [turnView(1, 1, 'open')]);
  const chat = mount(<ChatView {...first} mode="balanced" onMode={() => {}} collapseTiming="next-input" />);
  chat.rerender(<ChatView {...viewOf(closedFirst, [turnView(1, 1, 'closed')])} mode="balanced" onMode={() => {}} collapseTiming="next-input" />);
  const control = chat.query('[data-chat-turn-control]') as HTMLButtonElement;
  act(() => { control.click(); });
  expect(control.getAttribute('aria-expanded')).toBe('false');
  expect(chat.query('[data-chat-row-slot][data-chat-row-turn="1"]')!.getAttribute('hidden')).toBe('until-found');
  chat.unmount();
});

it('keeps a running turn closed when the reader collapses it before it finishes', () => {
  const first = viewOf(openFirst, [turnView(1, 1, 'open')]);
  const chat = mount(<ChatView {...first} mode="balanced" onMode={() => {}} collapseTiming="next-input" />);
  const control = chat.query('[data-chat-turn-control]') as HTMLButtonElement;
  act(() => { control.click(); });
  expect(control.getAttribute('aria-expanded')).toBe('false');
  expect(chat.query('[data-chat-row-slot][data-chat-row-turn="1"]')!.getAttribute('hidden')).toBe('until-found');
  /*
   * 手动收起不是「整轮完成」：不能播报，也不能进 next-input 的待收集合，
   * 否则轮次结束时它会被当成刚完成又弹开。
   */
  expect(chat.query('[role="status"]')!.textContent).toBe('');

  chat.rerender(<ChatView {...viewOf(closedFirst, [turnView(1, 1, 'closed')])} mode="balanced" onMode={() => {}} collapseTiming="next-input" />);
  expect(chat.query('[data-chat-turn-control]')!.getAttribute('aria-expanded')).toBe('false');
  expect(chat.query('[data-chat-row-slot][data-chat-row-turn="1"]')!.getAttribute('hidden')).toBe('until-found');

  chat.rerender(<ChatView {...viewOf(secondTurn, [turnView(1, 1, 'closed'), turnView(2, 5, 'open')])} mode="balanced" onMode={() => {}} collapseTiming="next-input" />);
  expect(chat.query('[data-chat-row-slot][data-chat-row-turn="1"]')!.getAttribute('hidden')).toBe('until-found');
  chat.unmount();
});
