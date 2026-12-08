// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ExecutorSessionView } from 'dsh-invest-executor-api';
import { expect, it } from 'vitest';
import { ChatView, buildChatRows } from '../src/ChatView.tsx';
import { buildConversationRowSet } from '../src/conversation-rows.ts';
import { createConversationController } from '../src/conversation-core/index.ts';
import { LOCAL_TRANSLATE } from '../src/i18n.ts';
import { mount, sessionView } from './helpers.ts';

function viewWith(event: { seq: number; time: number; type: string; data: unknown }): ExecutorSessionView {
  return { ...sessionView(), approvals: [], activity: [event] };
}

it('keeps the event type and payload on the row', () => {
  const rows = buildChatRows(viewWith({ seq: 1, time: 1, type: 'weird/thing', data: { a: 1 } }));
  expect(rows[0]!.unknown).toEqual({ type: 'weird/thing', payload: { a: 1 } });
});

it('shows the payload in a details block', () => {
  const chat = mount(<ChatView view={viewWith({ seq: 1, time: 1, type: 'weird/thing', data: { a: 1 } })} mode="detailed" onMode={() => {}} />);
  const details = chat.query('[data-chat-unknown-payload]');
  expect(details).not.toBeNull();
  expect(details!.querySelector('summary')!.textContent).toContain('weird/thing');
  expect(details!.querySelector('pre')!.textContent).toContain('"a": 1');
  chat.unmount();
});

it('truncates an oversized payload and reports the total length', () => {
  const big = 'x'.repeat(3_000);
  const chat = mount(<ChatView view={viewWith({ seq: 1, time: 1, type: 'weird/big', data: big })} mode="detailed" onMode={() => {}} />);
  const pre = chat.query('[data-chat-unknown-payload] pre')!;
  expect(pre.textContent!.length).toBeLessThanOrEqual(2_000);
  expect(chat.text()).toContain('已截断，共');
  chat.unmount();
});

it('does not mark a known event as unknown', () => {
  const rows = buildChatRows(viewWith({ seq: 1, time: 1, type: 'scheduler/tick', data: { evaluated: 1 } }));
  expect(rows[0]!.unknown).toBeUndefined();
});

it('renders linked-agent and strategy facts without falling back to the unknown card', () => {
  const view: ExecutorSessionView = {
    ...sessionView(),
    approvals: [],
    activity: [
      { seq: 1, time: 1, type: 'link/agent-opened', data: { agentSessionId: 'agent-1' } },
      { seq: 2, time: 2, type: 'strategy/revision', data: { revision: 3 } },
      /* 这几个是内部机制：payload 里的定义/参数不上 wire，对话里只剩 id。 */
      { seq: 3, time: 3, type: 'market/observation', data: { watchId: 'binance:BTCUSDT' } },
      { seq: 4, time: 4, type: 'trigger/fired', data: { triggerId: 'tr-1' } },
      { seq: 5, time: 5, type: 'account/config', data: { accountId: 'a1', marginMode: 'isolated' } },
      { seq: 6, time: 6, type: 'plugin:executor-state', data: { executorId: 'paper:binance:linear-usdt' } },
    ],
  };
  const rows = buildChatRows(view);
  expect(rows.map((row) => row.title)).toEqual(['Agent 已接入', '策略已更新']);
  expect(rows.every((row) => row.unknown === undefined)).toBe(true);
});

it('skips a plugin record on the node-backed conversation path too', () => {
  const view: ExecutorSessionView = {
    ...sessionView(),
    approvals: [],
    activity: [
      { seq: 1, time: 1, type: 'plugin:executor-state', data: { executorId: 'paper:binance:linear-usdt' } },
      { seq: 2, time: 2, type: 'link/agent-opened', data: { agentSessionId: 'agent-1' } },
    ],
  };
  const conversation = createConversationController(view.activity, []).snapshot();
  const set = buildConversationRowSet({ view, t: LOCAL_TRANSLATE, selectedAccountIds: [], activity: view.activity, conversation });
  expect(set.rows.map((row) => row.title)).toEqual(['Agent 已接入']);
});


it('详细模式的事件标签用可读名称，不显示内部事件 id', () => {
  const chat = mount(<ChatView view={viewWith({ seq: 1, time: 1, type: 'scheduler/tick', data: { evaluated: 1 } })} mode="detailed" onMode={() => {}} />);
  expect(chat.text()).toContain('时钟推进');
  expect(chat.text()).not.toContain('scheduler/tick');
  expect(chat.text()).not.toContain('event:1');
  chat.unmount();
});
