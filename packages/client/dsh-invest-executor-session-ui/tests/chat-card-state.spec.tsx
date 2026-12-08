// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ActivityEventView, ApprovalView, ExecutorSessionView, ExecutorTurnView } from 'dsh-invest-executor-api';
import { expect, it } from 'vitest';
import { ChatView } from '../src/ChatView.tsx';
import { ChatRowView } from '../src/chat-row-view.tsx';
import type { ChatRow } from '../src/chat-row-model.ts';
import { ChatDockActionsProvider } from '../src/chat-dock-actions.tsx';
import { createConversationController } from '../src/conversation-core/index.ts';
import { translatorFor } from '../src/i18n.ts';
import { mount, sessionView } from './helpers.ts';

const t = translatorFor('zh');

function reconcileRow(overrides: Partial<ChatRow> = {}): ChatRow {
  return {
    id: 'reconcile:d-1', priority: 'high', kind: 'reconcile', time: Date.now(),
    title: '外部卖出 0.4 ETH', driftId: 'd-1', reconcileState: 'drift', reconcileDecision: 'escalate',
    ...overrides,
  };
}

function reconcileView(overrides: Partial<ExecutorSessionView['reconcile'][number]> = {}): ExecutorSessionView['reconcile'][number] {
  return {
    status: 'drift', driftId: 'd-1', decision: 'escalate', policyId: 'reconcile-escalate',
    diff: [{ field: 'qty', local: '1.20', external: '0.80' }], outstanding: true, seq: 1,
    ...overrides,
  };
}

function viewWith(reconcile: ExecutorSessionView['reconcile'], injects: ExecutorSessionView['injects'] = []): ExecutorSessionView {
  return { ...sessionView(), approvals: [], inbox: [], reconcile, injects };
}

function actionRow(overrides: Partial<ChatRow> = {}): ChatRow {
  return {
    id: 'action:a-1', priority: 'high', kind: 'agent', time: Date.now(), title: '提交订单',
    actionId: 'a-1', actionName: 'order.place',
    status: { label: t('executor.chat.result.pending'), tone: 'warn' },
    ...overrides,
  };
}

function approvalWith(overrides: Partial<ApprovalView>): ApprovalView {
  return {
    actionId: 'a-1', target: { kind: 'executor', executorId: 'live:longbridge:stock', accountId: 'a3' },
    remainingMs: 0, policy: 'human-approval', ...overrides,
  };
}

it('a handled reconcile card keeps its status and drops every action', () => {
  const view = viewWith([reconcileView({ status: 'resolved', outstanding: false, decision: 'adopt', resolvedBy: 'human' })]);
  const card = mount(<ChatRowView row={reconcileRow({ reconcileState: 'resolved' })} view={view} t={t} mode="balanced" />);
  expect(card.query('[data-chat-reconcile-status]')?.textContent).toBe('已处理');
  expect(card.text()).toContain('决策');
  expect(card.text()).toContain('采纳');
  expect(card.queryAll('[data-chat-followup-action]')).toHaveLength(0);
  expect(card.queryAll('[data-chat-agent-open]')).toHaveLength(0);
  card.unmount();
});

it('an outstanding reconcile keeps the actions even after the policy resolved it', () => {
  const view = viewWith([reconcileView({ status: 'resolved', outstanding: true })]);
  const card = mount(<ChatRowView row={reconcileRow({ reconcileState: 'resolved' })} view={view} t={t} mode="balanced" />);
  expect(card.query('[data-chat-reconcile-status]')).toBeNull();
  expect(card.queryAll('[data-chat-followup-action]').length).toBeGreaterThan(0);
  card.unmount();
});

it('an agent handoff that was resolved by policy no longer offers takeover', () => {
  const reconcile = reconcileView({ status: 'resolved', outstanding: false, decision: 'adopt', resolvedBy: 'policy' });
  const view = viewWith([reconcile], [{
    injectionId: 'inj-1', subscriptionId: 's', agentSessionId: 'agent-1',
    source: { kind: 'reconcile', key: 'd-1' }, messageId: 'm', status: 'delivered', preparedAt: 1,
  }]);
  const card = mount(<ChatRowView row={reconcileRow({ reconcileState: 'drift' })} view={view} t={t} mode="balanced" />);
  expect(card.text()).toContain('已处理');
  expect(card.queryAll('[data-chat-agent-open]')).toHaveLength(0);
  expect(card.queryAll('[data-chat-followup-action]')).toHaveLength(0);
  card.unmount();
});

it('a decided approval settles the action card status and hides the approval link', () => {
  const approved = mount(<ChatRowView row={actionRow()} view={{ ...viewWith([], []), approvals: [approvalWith({ outcome: 'approved' })] }} t={t} mode="balanced" />);
  expect(approved.query('[data-chat-status]')?.textContent).toBe('已批准');
  expect(approved.queryAll('[data-chat-dock-link="approval"]')).toHaveLength(0);
  approved.unmount();

  const rejected = mount(<ChatRowView row={actionRow()} view={{ ...viewWith([], []), approvals: [approvalWith({ outcome: 'rejected' })] }} t={t} mode="balanced" />);
  expect(rejected.query('[data-chat-status]')?.textContent).toBe('已拒绝');
  expect(rejected.queryAll('[data-chat-dock-link="approval"]')).toHaveLength(0);
  rejected.unmount();

  const timeout = mount(<ChatRowView row={actionRow()} view={{ ...viewWith([], []), approvals: [approvalWith({ outcome: 'timeout', decisionSource: 'timeout' })] }} t={t} mode="balanced" />);
  expect(timeout.query('[data-chat-status]')?.textContent).toBe('已超时');
  timeout.unmount();
});

it('a pending approval still links to the composer', () => {
  const view = { ...viewWith([], []), approvals: [approvalWith({ remainingMs: 60_000, deadline: Date.now() + 60_000 })] };
  const card = mount(
    <ChatDockActionsProvider value={{ onFocusApproval: () => {} }}>
      <ChatRowView row={actionRow()} view={view} t={t} mode="balanced" />
    </ChatDockActionsProvider>,
  );
  expect(card.text()).toContain('等待审批');
  expect(card.queryAll('[data-chat-status]')[0]?.textContent).toBe('等待处理');
  expect(card.queryAll('[data-chat-dock-link="approval"]')).toHaveLength(1);
  card.unmount();
});

it('keeps a reconcile card in the chat after a previously escalated drift is resolved', () => {
  const activity: ActivityEventView[] = [
    { seq: 1, time: 1, type: 'cycle/start', data: { turn: 1, cycleId: 'cy1' } },
    { seq: 2, time: 2, type: 'reconcile/drift', data: { turn: 1, driftId: 'd-1', decision: 'escalate', policyId: 'p', outstanding: true, field: 'qty', local: '1.20', venue: '0.80' } },
    { seq: 3, time: 3, type: 'reconcile/resolved', data: { turn: 1, driftId: 'd-1', decision: 'adopt', policyId: 'p', by: 'human', outstanding: false } },
  ];
  const turns: ExecutorTurnView[] = [{ turn: 1, anchorSeq: 1, turnSeq: 1, tickSeq: null, time: 1, status: 'closed', endSeq: 3 }];
  const view: ExecutorSessionView = {
    ...sessionView(), activity, turns, approvals: [], inbox: [],
    reconcile: [reconcileView({ status: 'resolved', outstanding: false, decision: 'adopt', resolvedBy: 'human' })],
  };
  const conversation = createConversationController(activity, turns).snapshot();
  const chat = mount(<ChatView view={view} mode="balanced" onMode={() => {}} conversation={conversation} />);
  expect(chat.queryAll('[data-kind="reconcile"]')[0]?.textContent).toContain('已处理');
  expect(chat.queryAll('[data-chat-followup-action]')).toHaveLength(0);
  chat.unmount();
});
