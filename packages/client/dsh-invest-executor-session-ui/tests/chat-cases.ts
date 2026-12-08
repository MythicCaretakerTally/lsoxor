// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ApprovalView, ExecutorSessionView, ExecutorTurnView } from 'dsh-invest-executor-api';
import { ChatView } from '../src/ChatView.tsx';
import type { ChatMode } from '../src/state.ts';
import { createConversationController } from '../src/conversation-core/index.ts';
import { translatorFor } from '../src/i18n.ts';
import { SESSION_UI_CSS } from '../src/styles.ts';
import { account, executor, HK, HM, sessionView, SPOT } from './helpers.ts';

export type ChatCaseId = 'main' | 'risk' | 'rejected' | 'approval' | 'reconcile' | 'reconcileOrder' | 'stop' | 'external' | 'agent' | 'agentOffline' | 'failed';

export interface ChatCase {
  readonly id: ChatCaseId;
  readonly label: string;
  readonly view: ExecutorSessionView;
  readonly expectKind?: string;
  readonly expectText: readonly string[];
}

/**
 * 十一个用例都从真实的 ExecutorSessionView / activity 事件形状出发，
 * 而不是给 ChatView 塞一段演示 HTML：这样用例同时守住投影→行的映射。
 * 设计稿的第四条执行器/账户在这里补齐（fixture 基数只有 3 条）。
 */
const EXTRA = 'live:hsbc:stock';
const base = ((): ExecutorSessionView => {
  const seed = sessionView();
  return {
    ...seed,
    executorSessionId: 'es_ui_next',
    executors: [...seed.executors, executor(EXTRA, 'hsbc', 'hk', 'a4', 'live')],
    accounts: [...seed.accounts, account('a4', EXTRA, 'HKD', '8800')],
  };
})();
const T0 = Date.now() - 6 * 60_000;
const at = (seconds: number): number => T0 + seconds * 1_000;
const event = (seq: number, seconds: number, type: string, data: Record<string, unknown>) => ({ seq, time: at(seconds), type, data: { turn: 1, ...data } });
const turnOf = (turn: number, start: number, end: number | undefined, startSeq: number, endSeq: number | undefined): ExecutorTurnView => ({
  turn,
  anchorSeq: startSeq,
  turnSeq: startSeq,
  tickSeq: null,
  time: at(start),
  ...(endSeq === undefined ? {} : { endSeq }),
  status: end === undefined ? 'open' : 'closed',
  ...(end === undefined ? {} : { reason: 'completed' }),
});

const approvalOf = (overrides: Partial<ApprovalView>): ApprovalView => ({
  actionId: 'a-approval',
  target: { kind: 'executor', executorId: HK, accountId: 'a3' },
  order: 'BUY 100 0700.HK · limit 380.20',
  orderView: {
    clientOrderId: 'c-approval', executorId: HK, accountId: 'a3', mode: 'live', status: 'intent',
    qty: '100', price: '380.20', instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' }, side: 'buy', orderType: 'limit',
  },
  notional: 'HK$38,020',
  reason: '超过本会话单笔上限 HK$30,000',
  remainingMs: 300_000,
  policy: 'human-approval',
  deadline: Date.now() + 300_000,
  ...overrides,
});

const driftOf = (overrides: Partial<ExecutorSessionView['reconcile'][number]>): ExecutorSessionView['reconcile'][number] => ({
  status: 'drift',
  driftId: 'd-1',
  decision: 'escalate',
  policyId: 'reconcile-escalate',
  executorId: HK,
  accountId: 'a3',
  driftClass: 'external-position',
  instrument: { venue: 'binance', ticker: 'ETHUSDT' },
  diff: [{ field: 'qty', local: '1.20', external: '0.80' }],
  outstanding: true,
  detectedAt: at(25),
  seq: at(30),
  ...overrides,
});

const deliveredInject = {
  injectionId: 'inj-1',
  subscriptionId: 'sub-1',
  agentSessionId: 'agent-1',
  source: { kind: 'reconcile', key: 'd-1' },
  messageId: 'm-1',
  status: 'delivered' as const,
  agentSeq: 4,
  preparedAt: at(30),
};
const failedInject = { ...deliveredInject, status: 'failed' as const, reason: 'agent offline' };

/* ── main：三轮，覆盖决策、审批、对账、Agent 交接、系统过程 ───────────── */
const mainActivity = [
  event(1, 0, 'session/created', { by: 'agent' }),
  event(2, 5, 'cycle/start', { cycleId: 'cy1', turn: 1, stimulus: { cause: 'schedule' } }),
  event(3, 8, 'action/call', {
    actionId: 'a-1', name: 'order.place', actor: 'loop', admission: 'next-step', turn: 1,
    target: { kind: 'executor', executorId: HM, accountId: 'a1' },
    args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.05', price: '68,420.0' },
    rationale: '价格回到 68,420，按策略补回 0.05 BTC。',
  }),
  event(4, 9, 'risk/assess', { verdict: 'allow', scope: 'order', policyVersion: 1, actionId: 'a-1', turn: 1 }),
  event(5, 10, 'action/result', { actionId: 'a-1', status: 'accepted', turn: 1 }),
  event(6, 11, 'order/ack', {
    clientOrderId: '842-7f3a', executorId: HM, accountId: 'a1', mode: 'paper', instrument: { venue: 'binance', ticker: 'BTCUSDT' },
    side: 'buy', orderType: 'limit', qty: '0.05', price: '68,420.0', status: 'ack', turn: 1,
  }),
  event(7, 12, 'order/filled', {
    clientOrderId: '842-7f3a', executorId: HM, accountId: 'a1', mode: 'paper', instrument: { venue: 'binance', ticker: 'BTCUSDT' },
    side: 'buy', qty: '0.05', filledQty: '0.05', price: '68,418.0', status: 'filled', turn: 1,
  }),
  event(8, 12, 'fill/fill', {
    fillId: 'f-1', orderId: '842-7f3a', executorId: HM, accountId: 'a1', mode: 'paper',
    instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', qty: '0.05', price: '68,418.0', fee: '1.71', source: 'session', turn: 1,
  }),
  event(9, 13, 'reconcile/started', { executorId: HM, accountId: 'a1', turn: 1 }),
  event(10, 14, 'reconcile/finished', { driftCount: 0, unresolvedCount: 0, turn: 1 }),
  event(11, 14, 'cycle/end', { cycleId: 'cy1', turn: 1, reason: 'completed' }),
  event(12, 60, 'cycle/start', { cycleId: 'cy2', turn: 2, stimulus: { cause: 'bar', barCount: 24 } }),
  event(13, 63, 'action/call', {
    actionId: 'a-2', name: 'order.place', actor: 'agent', agentSessionId: 'agent-1', admission: 'next-step', turn: 2,
    target: { kind: 'executor', executorId: HK, accountId: 'a3' },
    args: { instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' }, side: 'buy', type: 'limit', qty: '100', price: '380.20' },
    rationale: '价格回到 380 附近，买入一手。',
  }),
  event(14, 64, 'approval/request', { approvalId: 'ap-2', actionId: 'a-2', policyId: 'human-approval', dueAt: Date.now() + 200_000, turn: 2 }),
  event(15, 66, 'approval/decided', { approvalId: 'ap-2', outcome: 'approved', by: 'human', policyVersion: 1, turn: 2 }),
  event(16, 67, 'order/ack', {
    clientOrderId: '842-lb-07', executorId: HK, accountId: 'a3', mode: 'live', instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' },
    side: 'buy', orderType: 'limit', qty: '100', price: '380.20', status: 'ack', turn: 2,
  }),
  event(17, 68, 'reconcile/drift', {
    driftId: 'd-main', executorId: HK, accountId: 'a3', field: 'qty', local: '1.20', venue: '0.80',
    decision: 'adopt', policyId: 'reconcile-adopt', outstanding: false, turn: 2,
  }),
  event(18, 69, 'reconcile/resolved', { driftId: 'd-main', decision: 'adopt', policyId: 'reconcile-adopt', by: 'policy', outstanding: false, turn: 2 }),
  event(19, 70, 'order/filled', {
    clientOrderId: '842-lb-07', executorId: HK, accountId: 'a3', mode: 'live', instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' },
    side: 'buy', qty: '100', filledQty: '100', price: '380.20', status: 'filled', turn: 2,
  }),
  event(20, 70, 'fill/fill', {
    fillId: 'f-2', orderId: '842-lb-07', executorId: HK, accountId: 'a3', mode: 'live',
    instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' }, side: 'buy', qty: '100', price: '380.20', fee: '5.09', source: 'reconciled', turn: 2,
  }),
  event(21, 71, 'cycle/end', { cycleId: 'cy2', turn: 2, reason: 'completed' }),
  event(22, 240, 'cycle/start', { cycleId: 'cy3', turn: 3, stimulus: { cause: 'manual' } }),
  event(23, 241, 'action/call', {
    actionId: 'a-3', name: 'order.cancel', actor: 'human', admission: 'immediate', turn: 3,
    target: { kind: 'executor', executorId: HM, accountId: 'a1' },
    args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, qty: '0.02' },
    rationale: '把剩余 0.02 的挂单撤掉。',
  }),
  event(24, 242, 'order/canceled', {
    clientOrderId: '842-7f3b', executorId: HM, accountId: 'a1', mode: 'paper', instrument: { venue: 'binance', ticker: 'BTCUSDT' },
    side: 'buy', qty: '0.05', price: '68,420.0', status: 'canceled', turn: 3,
  }),
  event(25, 243, 'reconcile/started', { executorId: HK, accountId: 'a3', turn: 3 }),
  event(26, 245, 'reconcile/drift', {
    driftId: 'd-3', executorId: HK, accountId: 'a3', field: 'qty', local: '1.20', venue: '0.80',
    decision: 'escalate', policyId: 'reconcile-escalate', outstanding: true, turn: 3,
  }),
  event(27, 245, 'inject/delivered', { ...deliveredInject, source: { kind: 'reconcile', key: 'd-3' }, turn: 3 }),
  event(28, 246, 'reconcile/finished', { driftCount: 1, unresolvedCount: 1, turn: 3 }),
];

/* ── risk：风控拒绝，决策卡里带拒绝理由与调整风控的操作者行 ─────────── */
const riskActivity = [
  event(1, 0, 'session/created', { by: 'agent' }),
  event(2, 50, 'cycle/start', { cycleId: 'cy1', turn: 1, stimulus: { cause: 'bar', barCount: 31 } }),
  event(3, 52, 'action/call', {
    actionId: 'a-risk', name: 'order.place', actor: 'loop', admission: 'next-step', turn: 1,
    target: { kind: 'executor', executorId: HM, accountId: 'a1' },
    args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.03', price: '68,500.0' },
    rationale: '这笔会把单笔名义推到 $7,120，超过 $5,000 上限。',
  }),
  event(4, 52, 'risk/assess', { verdict: 'deny', scope: 'order', policyVersion: 1, actionId: 'a-risk', reason: '单笔名义上限 $5,000；本笔 $7,120', turn: 1 }),
  event(5, 53, 'action/result', { actionId: 'a-risk', status: 'rejected', turn: 1 }),
  event(6, 60, 'policy/set', { policyId: 'risk', by: 'human', version: 2, turn: 1 }),
  event(7, 61, 'risk/assess', { verdict: 'allow', scope: 'order', policyVersion: 2, actionId: 'a-risk', turn: 1 }),
  event(8, 70, 'cycle/end', { cycleId: 'cy1', turn: 1, reason: 'completed' }),
];

/* ── rejected：手动卖出被交易所拒绝 ─────────────────────────────────── */
const rejectedActivity = [
  event(1, 0, 'session/created', { by: 'agent' }),
  event(2, 90, 'cycle/start', { cycleId: 'cy1', turn: 1, stimulus: { cause: 'manual' } }),
  event(3, 91, 'action/call', {
    actionId: 'a-sell', name: 'order.place', actor: 'human', admission: 'immediate', turn: 1,
    target: { kind: 'executor', executorId: HM, accountId: 'a1' },
    args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'sell', type: 'limit', qty: '0.05', price: '68,430.0' },
  }),
  event(4, 92, 'order/rejected', {
    clientOrderId: 'co-9c21', executorId: HM, accountId: 'a1', mode: 'paper', instrument: { venue: 'binance', ticker: 'BTCUSDT' },
    side: 'sell', qty: '0.05', price: '68,430.0', status: 'rejected', reason: 'POST_ONLY_WOULD_TAKE', turn: 1,
  }),
  event(5, 93, 'action/result', { actionId: 'a-sell', status: 'rejected', turn: 1 }),
  event(6, 100, 'cycle/end', { cycleId: 'cy1', turn: 1, reason: 'completed' }),
];

/* ── approval：审批超时自动拒绝 ─────────────────────────────────────── */
const approvalActivity = [
  event(1, 0, 'session/created', { by: 'agent' }),
  event(2, 120, 'cycle/start', { cycleId: 'cy1', turn: 1, stimulus: { cause: 'bar', barCount: 12 } }),
  event(3, 122, 'action/call', {
    actionId: 'a-lb', name: 'order.place', actor: 'loop', admission: 'next-step', turn: 1,
    target: { kind: 'executor', executorId: HK, accountId: 'a3' },
    args: { instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' }, side: 'buy', type: 'limit', qty: '100', price: '380.20' },
    rationale: '限价 380.20；名义 HK$38,020，触达单笔上限后转人工审批。',
  }),
  event(4, 123, 'risk/assess', { verdict: 'warn', scope: 'order', policyVersion: 1, actionId: 'a-lb', reason: '触达单笔名义上限，转人工审批', turn: 1 }),
  event(5, 124, 'approval/request', { approvalId: 'a-timeout', actionId: 'a-lb', policyId: 'human-approval', dueAt: at(240), turn: 1 }),
  event(6, 240, 'approval/decided', { approvalId: 'a-timeout', outcome: 'rejected', by: 'timeout', policyVersion: 1, turn: 1 }),
  event(7, 246, 'cycle/end', { cycleId: 'cy1', turn: 1, reason: 'completed' }),
];

/* ── reconcile：运行中拉取快照失败（failed 事件不带 driftId，也不带差异） ── */
const reconcileActivity = [
  event(1, 0, 'session/created', { by: 'agent' }),
  event(2, 300, 'cycle/start', { cycleId: 'cy1', turn: 1, stimulus: { cause: 'schedule' } }),
  event(3, 301, 'reconcile/started', { executorId: HK, accountId: 'a3', turn: 1 }),
  event(4, 310, 'reconcile/failed', {
    executorId: HK, accountId: 'a3', reason: 'venue timeout：本轮拉取仓位快照失败', retryable: true, turn: 1,
  }),
  event(5, 311, 'inject/failed', { ...failedInject, turn: 1 }),
  event(6, 312, 'risk/kill-switch', { latched: true, reason: '新订单暂停', turn: 1 }),
  event(7, 320, 'cycle/end', { cycleId: 'cy1', turn: 1, reason: 'error' }),
];

/* ── stop：停止会话、撤单、终局对账、审批撤回 ───────────────────────── */
const stopActivity = [
  event(1, 0, 'session/created', { by: 'agent' }),
  event(2, 420, 'cycle/start', { cycleId: 'cy1', turn: 1, stimulus: { cause: 'manual' } }),
  event(3, 421, 'session/stopped', { reason: 'user' }),
  event(4, 422, 'order/canceled', {
    clientOrderId: 'co-8a11', executorId: HM, accountId: 'a1', mode: 'paper', instrument: { venue: 'binance', ticker: 'BTCUSDT' },
    side: 'buy', qty: '0.02', price: '68,420.0', status: 'canceled', turn: 1,
  }),
  event(5, 423, 'reconcile/finished', { driftCount: 0, unresolvedCount: 0, turn: 1 }),
  event(6, 424, 'fill/fill', {
    fillId: 'f-late', orderId: 'co-8a11', executorId: HM, accountId: 'a1', mode: 'paper',
    instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', qty: '0.01', price: '68,420.0', fee: '0.34', source: 'external', turn: 1,
  }),
];

/* ── external：对账发现外部成交并自动采纳 ───────────────────────────── */
const externalActivity = [
  event(1, 0, 'session/created', { by: 'agent' }),
  event(2, 600, 'cycle/start', { cycleId: 'cy1', turn: 1, stimulus: { cause: 'schedule' } }),
  event(3, 601, 'reconcile/drift', {
    driftId: 'ext-1', executorId: HK, accountId: 'a3', field: 'qty', local: '1.20', venue: '0.80',
    decision: 'adopt', policyId: 'reconcile-adopt', outstanding: false, turn: 1,
  }),
  event(4, 602, 'reconcile/resolved', { driftId: 'ext-1', decision: 'adopt', policyId: 'reconcile-adopt', by: 'policy', outstanding: false, turn: 1 }),
  event(5, 603, 'fill/fill', {
    fillId: 'f-ext', orderId: '842-ext-3', executorId: HK, accountId: 'a3', mode: 'live',
    instrument: { venue: 'binance', ticker: 'ETHUSDT' }, side: 'sell', qty: '0.4', price: '3180.0', fee: '0', source: 'external', turn: 1,
  }),
  event(6, 610, 'cycle/end', { cycleId: 'cy1', turn: 1, reason: 'completed' }),
];

/* ── agent：差异升级给 Agent，处理中 ───────────────────────────────── */
const agentActivity = [
  event(1, 0, 'session/created', { by: 'agent' }),
  event(2, 700, 'cycle/start', { cycleId: 'cy1', turn: 1, stimulus: { cause: 'schedule' } }),
  event(3, 701, 'reconcile/started', { executorId: HK, accountId: 'a3', turn: 1 }),
  event(4, 703, 'reconcile/drift', {
    driftId: 'ag-1', executorId: HK, accountId: 'a3', field: 'qty', local: '1.20', venue: '0.80',
    decision: 'escalate', policyId: 'reconcile-escalate', outstanding: true, turn: 1,
  }),
  event(5, 704, 'inject/delivered', { ...deliveredInject, source: { kind: 'reconcile', key: 'ag-1' }, turn: 1 }),
  event(6, 710, 'reconcile/finished', { driftCount: 1, unresolvedCount: 1, turn: 1 }),
];

/* ── agentOffline：投递 Agent 失败，需要人工处理 ─────────────────────── */
const agentOfflineActivity = [
  event(1, 0, 'session/created', { by: 'agent' }),
  event(2, 800, 'cycle/start', { cycleId: 'cy1', turn: 1, stimulus: { cause: 'schedule' } }),
  event(3, 801, 'reconcile/drift', {
    driftId: 'ag-off', executorId: HK, accountId: 'a3', field: 'qty', local: '1.20', venue: '0.80',
    decision: 'escalate', policyId: 'reconcile-escalate', outstanding: true, turn: 1,
  }),
  event(4, 802, 'inject/failed', { ...failedInject, source: { kind: 'reconcile', key: 'ag-off' }, turn: 1 }),
  event(5, 803, 'reconcile/finished', { driftCount: 1, unresolvedCount: 1, turn: 1 }),
];

/* ── failed：执行器连接中断，终局对账失败 ───────────────────────────── */
const failedActivity = [
  event(1, 0, 'session/created', { by: 'agent' }),
  event(2, 900, 'cycle/start', { cycleId: 'cy1', turn: 1, stimulus: { cause: 'error' } }),
  event(3, 904, 'session/failed', { code: 'executor-crashed', reason: '执行器连接中断' }),
  event(4, 906, 'reconcile/failed', { executorId: HK, accountId: 'a3', reason: '仓位可能过期', retryable: false, turn: 1 }),
];

function view(overrides: Partial<ExecutorSessionView>): ExecutorSessionView {
  return {
    ...base,
    status: 'running',
    turns: [turnOf(1, 0, 71, 2, 20)],
    activity: [],
    approvals: [],
    inbox: [],
    reconcile: [],
    injects: [],
    ...overrides,
  };
}

const approved = approvalOf({ actionId: 'a-2', order: 'BUY 100 0700.HK · limit 380.20', outcome: 'approved', decidedBy: 'human', decisionSource: 'human', remainingMs: 0, deadline: at(66) });
const pending = approvalOf({ actionId: 'a-lb', deadline: Date.now() + 300_000 });
const timedOut = approvalOf({ actionId: 'a-lb', outcome: 'timeout', decidedBy: 'timeout', decisionSource: 'timeout', remainingMs: 0, deadline: at(240) });
const withdrawn = approvalOf({ actionId: 'co-8a11', order: 'BUY 0.02 BTCUSDT · limit 68,420.0', outcome: 'rejected', decidedBy: 'session', decisionSource: 'withdrawn', remainingMs: 0, deadline: at(421) });

export const CHAT_CASES: readonly ChatCase[] = [
  {
    id: 'main', label: '主路径',
    view: view({
      status: 'running',
      turns: [turnOf(1, 5, 14, 2, 11), turnOf(2, 60, 71, 12, 21), turnOf(3, 240, undefined, 22, undefined)],
      activity: mainActivity,
      approvals: [approved, pending],
      reconcile: [
        driftOf({ driftId: 'd-main', status: 'resolved', decision: 'adopt', outstanding: false, seq: at(68) }),
        driftOf({ driftId: 'd-3', seq: at(245) }),
      ],
      injects: [{ ...deliveredInject, source: { kind: 'reconcile', key: 'd-3' } }],
    }),
    expectKind: 'approval', expectText: ['执行会话已启动', '待审批', '全部成交', 'Agent 处理中', '已由策略采纳'],
  },
  {
    id: 'risk', label: '风控拒绝',
    view: view({ turns: [turnOf(1, 50, 70, 2, 8)], activity: riskActivity }),
    expectKind: 'executor', expectText: ['风控', '单笔名义上限'],
  },
  {
    id: 'rejected', label: '订单拒绝',
    view: view({ turns: [turnOf(1, 90, 100, 2, 6)], activity: rejectedActivity }),
    expectKind: 'venue', expectText: ['被拒绝', 'POST_ONLY'],
  },
  {
    id: 'approval', label: '审批超时',
    view: view({ turns: [turnOf(1, 120, 246, 2, 7)], activity: approvalActivity, approvals: [timedOut] }),
    expectKind: 'executor', expectText: ['审批超时', '自动拒绝', '380.20'],
  },
  {
    id: 'reconcile', label: '对账失败',
    view: view({
      status: 'running',
      turns: [{ ...turnOf(1, 300, 320, 2, 8), status: 'error', reason: 'error' }],
      activity: reconcileActivity,
      reconcile: [],
      injects: [failedInject],
    }),
    expectKind: 'reconcile', expectText: ['对账失败', 'venue timeout', '拉闸', '平仓'],
  },
  {
    id: 'reconcileOrder', label: '对账仍有未决（挂单缺失）',
    view: view({
      status: 'running',
      turns: [turnOf(1, 330, 350, 2, 6)],
      activity: [
        event(1, 330, 'cycle/start', { cycleId: 'cr1', turn: 1, stimulus: { cause: 'schedule' } }),
        event(2, 335, 'reconcile/drift', {
          driftId: 'drift-miss', executorId: HK, accountId: 'a3', class: 'missing-order',
          field: 'open-order', local: 'aos_XuXQzyETz2KJQYtBjspT', venue: 'missing',
          decision: 'escalate', policyId: 'record', severity: 'warn', turn: 1,
        }),
        event(3, 336, 'reconcile/resolved', { driftId: 'drift-miss', decision: 'escalate', policyId: 'record', by: 'policy', outstanding: true, turn: 1 }),
        event(4, 350, 'cycle/end', { cycleId: 'cr1', turn: 1, reason: 'completed' }),
      ],
      reconcile: [driftOf({
        driftId: 'drift-miss', status: 'resolved', decision: 'escalate', policyId: 'record',
        driftClass: 'missing-order', instrument: { venue: 'binance', ticker: 'BTCUSDT' },
        diff: [{ field: 'open-order', local: 'aos_XuXQzyETz2KJQYtBjspT', external: 'missing' }],
        outstanding: true, resolvedBy: 'policy', detectedAt: at(335), seq: at(336),
      })],
    }),
    expectKind: 'reconcile',
    expectText: ['需要你处理', '挂单在交易所查不到', 'BTCUSDT', '本地挂单', '交易所挂单', '没有', '决策', '升级待处理', '策略', '仅记录', '未决', '是', '拉闸', '平仓'],
  },
  {
    id: 'stop', label: '停止会话',
    view: view({
      status: 'stopped',
      turns: [turnOf(1, 420, 424, 2, 6)],
      activity: stopActivity,
      approvals: [withdrawn],
      reconcile: [],
    }),
    expectText: ['已停止'],
  },
  {
    id: 'external', label: '外部成交',
    view: view({
      status: 'running',
      turns: [turnOf(1, 600, 610, 2, 6)],
      activity: externalActivity,
      reconcile: [driftOf({ driftId: 'ext-1', status: 'resolved', decision: 'adopt', outstanding: false, diff: [{ field: 'qty', local: '1.20', external: '0.80' }], seq: at(601), executorId: HK, accountId: 'a3' })],
    }),
    expectKind: 'turn', expectText: ['已完成'],
  },
  {
    id: 'agent', label: 'Agent 已接管',
    view: view({
      status: 'running',
      turns: [turnOf(1, 700, 710, 2, 6)],
      activity: agentActivity,
      reconcile: [driftOf({ driftId: 'ag-1', seq: at(703) })],
      injects: [{ ...deliveredInject, source: { kind: 'reconcile', key: 'ag-1' }, preparedAt: Date.now() - 5_000 }],
    }),
    expectKind: 'reconcile', expectText: ['Agent 处理中', '已处理', '查看 Agent 会话', '手动接管'],
  },
  {
    id: 'agentOffline', label: 'Agent 离线',
    view: view({
      status: 'running',
      turns: [turnOf(1, 800, 803, 2, 5)],
      activity: agentOfflineActivity,
      reconcile: [driftOf({ driftId: 'ag-off', seq: at(801) })],
      injects: [{ ...failedInject, source: { kind: 'reconcile', key: 'ag-off' } }],
    }),
    expectKind: 'reconcile', expectText: ['Agent 离线', '投递失败', '采纳外部', '拉闸'],
  },
  {
    id: 'failed', label: '执行失败',
    view: view({
      status: 'failed',
      turns: [{ ...turnOf(1, 900, 906, 2, 4), status: 'error', reason: 'error' }],
      activity: failedActivity,
      approvals: [],
      reconcile: [],
    }),
    expectKind: 'turn', expectText: ['执行会话失败', '执行器连接中断', '终局对账失败'],
  },
];

export function renderCaseDocument(testCase: { readonly view: ExecutorSessionView }, mode: ChatMode = 'balanced'): string {
  const t = translatorFor('zh');
  const conversation = createConversationController(testCase.view.activity ?? [], testCase.view.turns ?? []).snapshot();
  const activity = testCase.view.activity ?? [];
  const chatHistory = {
    activity, firstSeq: 1, hasMore: false, totalEvents: activity.length, loadedEvents: activity.length,
    status: 'idle' as const, loadOlder: async () => {}, loadThrough: async () => {}, consumeOlder: () => false, retry: async () => {},
  };
  const rendered = renderToStaticMarkup(createElement('div', {
    className: 'dsh-invest-executor-session',
    style: { width: 760, minHeight: 760, background: 'var(--ex-bg)', padding: 12 },
  }, createElement(ChatView, { view: testCase.view, mode, onMode: () => {}, t, conversation, chatHistory, onFocusApproval: () => {}, onOpenDock: () => {}, onOpenAgentSession: () => {} })));
  return `<!doctype html><html lang="zh" data-theme="light"><head><meta charset="utf-8"><style>:root{--dsw-alias-bg-base:#e9eef5;--dsw-alias-bg-layer-1:#fff;--dsw-alias-bg-layer-2:#f3f7fb;--dsw-alias-bg-layer-3:#e8eff7;--dsw-alias-border-l2:#e1e9f2;--dsw-alias-border-l3:#cbd8e6;--dsw-alias-label-primary:#0f1720;--dsw-alias-label-secondary:#526274;--dsw-alias-label-tertiary:#7c8b9c;--dsw-alias-state-success-primary:#4dcd5e;--dsw-alias-state-error-primary:#e5534b;--dsw-alias-state-warn-primary:#e8a33a;--dsw-alias-state-business-primary:#3390ec;}${SESSION_UI_CSS}\nhtml,body{margin:0;background:#e9eef5;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif}</style></head><body>${rendered}</body></html>`;
}
