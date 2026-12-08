import type { ExecutorSessionView, ExecutorTurnView } from 'dsh-invest-executor-api';
import { expect, it } from 'vitest';
import { ChatView } from '../src/ChatView.tsx';
import { createConversationController } from '../src/conversation-core/index.ts';
import { mount, sessionView } from './helpers.ts';

const openTurn: ExecutorTurnView = { turn: 1, anchorSeq: 1, turnSeq: 2, tickSeq: null, time: 2, status: 'open' };

function withActivity(status: ExecutorSessionView['status'], turns: ExecutorTurnView[], activity: readonly { seq: number; time: number; type: string; data: Record<string, unknown> }[]) {
  const view: ExecutorSessionView = { ...sessionView(), status, turns, approvals: [], activity };
  return { view, conversation: createConversationController(view.activity, turns).snapshot() };
}

it('shows a running clock row for the open turn and drops it when not running', () => {
  const { view, conversation } = withActivity('running', [openTurn], [
    { seq: 1, time: 1, type: 'scheduler/tick', data: { evaluated: 1 } },
    { seq: 2, time: 2, type: 'cycle/start', data: { turn: 1, cycleId: 'cy_1' } },
    { seq: 3, time: 3, type: 'scheduler/tick', data: { evaluated: 2 } },
  ]);
  const chat = mount(<ChatView view={view} mode="balanced" onMode={() => {}} conversation={conversation} />);
  const running = chat.query('[data-chat-running]');
  expect(running).not.toBeNull();
  expect(running!.textContent).toContain('执行器正在执行');
  expect(running!.textContent).toMatch(/\d+:\d{2}/);
  chat.unmount();

  const stopped = withActivity('stopped', [openTurn], [
    { seq: 1, time: 1, type: 'scheduler/tick', data: { evaluated: 1 } },
    { seq: 2, time: 2, type: 'cycle/start', data: { turn: 1, cycleId: 'cy_1' } },
  ]);
  const idle = mount(<ChatView view={stopped.view} mode="balanced" onMode={() => {}} conversation={stopped.conversation} />);
  expect(idle.query('[data-chat-running]')).toBeNull();
  idle.unmount();
});

it('renders a turn without process members as a label, not a control', () => {
  const closed: ExecutorTurnView = { ...openTurn, status: 'closed', reason: 'completed' };
  const { view, conversation } = withActivity('running', [closed], [
    { seq: 1, time: 1, type: 'cycle/start', data: { turn: 1, cycleId: 'cy_1' } },
    { seq: 2, time: 2, type: 'cycle/end', data: { turn: 1, cycleId: 'cy_1', reason: 'completed' } },
  ]);
  const chat = mount(<ChatView view={view} mode="balanced" onMode={() => {}} conversation={conversation} />);
  expect(chat.query('[data-chat-turn-control]')).toBeNull();
  expect(chat.query('[data-chat-turn]')).not.toBeNull();
  expect(chat.text()).toContain('触发');
  expect(chat.text()).toContain('已完成');
  expect(chat.text()).toContain('用时');
  expect(chat.text()).not.toContain('第 1 轮');
  chat.unmount();
});
