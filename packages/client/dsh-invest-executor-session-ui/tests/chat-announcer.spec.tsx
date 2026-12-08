// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ExecutorSessionView } from 'dsh-invest-executor-api';
import { expect, it } from 'vitest';
import { ChatView } from '../src/ChatView.tsx';
import { mount, sessionView } from './helpers.ts';

type Event = { seq: number; time: number; type: string; data: Record<string, unknown> };

function viewWith(activity: readonly Event[]): ExecutorSessionView {
  return { ...sessionView(), approvals: [], activity };
}

const tick = (seq: number): Event => ({ seq, time: seq, type: 'scheduler/tick', data: { evaluated: 1 } });
const turnStart: Event = { seq: 2, time: 2, type: 'cycle/start', data: { turn: 1, cycleId: 'cy_1' } };
const turnEnd: Event = { seq: 9, time: 9, type: 'cycle/end', data: { turn: 1, cycleId: 'cy_1', reason: 'completed' } };

it('announces a finished turn', () => {
  const chat = mount(<ChatView view={viewWith([tick(1), turnStart])} mode="balanced" onMode={() => {}} />);
  expect(chat.query('[role="status"]')!.textContent).toBe('');
  chat.rerender(<ChatView view={viewWith([tick(1), turnStart, turnEnd])} mode="balanced" onMode={() => {}} />);
  expect(chat.query('[role="status"]')!.textContent).toBe('第 1 轮已完成');
  chat.unmount();
});

it('announces a new error row but stays quiet for ordinary rows', () => {
  const chat = mount(<ChatView view={viewWith([tick(1)])} mode="balanced" onMode={() => {}} />);
  chat.rerender(<ChatView view={viewWith([tick(1), tick(2)])} mode="balanced" onMode={() => {}} />);
  expect(chat.query('[role="status"]')!.textContent).toBe('');
  chat.rerender(<ChatView view={viewWith([tick(1), tick(2), { seq: 3, time: 3, type: 'error/raised', data: { message: 'boom' } }])} mode="balanced" onMode={() => {}} />);
  expect(chat.query('[role="status"]')!.textContent).toBe('执行出错');
  chat.unmount();
});
