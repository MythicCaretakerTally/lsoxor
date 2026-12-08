import { expect, it } from 'vitest';
import { createSessionUiState, executorPickerState, reduceSessionUi, visibleAccountIds } from '../src/state.ts';
import type { ExecutorView } from 'dsh-invest-executor-api';

const HM = 'paper:binance:linear-usdt';
const SPOT = 'live:binance:spot';
const HK = 'live:longbridge:stock';
const executors: ExecutorView[] = [
  { executorId: HM, pluginId: 'binance', kind: 'perp', mode: 'paper', accountId: 'a1', venue: 'binance', health: 'ok' },
  { executorId: SPOT, pluginId: 'binance', kind: 'spot', mode: 'live', accountId: 'a2', venue: 'binance', health: 'ok' },
  { executorId: HK, pluginId: 'longbridge', kind: 'hk', mode: 'live', accountId: 'a3', venue: 'longbridge', health: 'ok' },
];

it('starts with one executor, all accounts, collapsed with no approval, order tab, chat, balanced', () => {
  const s = createSessionUiState({ executorIds: [HM, SPOT, HK], accountIds: ['a1', 'a2'] });
  expect(s).toMatchObject({
    selectedExecutorIds: [HM], selectedAccountIds: ['a1', 'a2'], collapsed: true,
    dockTab: 'order', activeView: 'chat', chatMode: 'balanced', pendingApproval: false,
  });
  // 会话还没投影出执行器时允许空集合；界面自己画空态，而不是在构造状态时抛错。
  const empty = createSessionUiState({ executorIds: [] });
  expect(empty.executorIds).toEqual([]);
  expect(empty.selectedExecutorIds).toEqual([]);
});

it('takes saved display preferences as the initial state', () => {
  const s = createSessionUiState({ executorIds: [HM], chatMode: 'compact', collapseTiming: 'next-input' });
  expect(s.chatMode).toBe('compact');
  expect(s.collapseTiming).toBe('next-input');
  expect(reduceSessionUi(s, { type: 'set-collapse-timing', timing: 'completion' }).collapseTiming).toBe('completion');
  expect(createSessionUiState({ executorIds: [HM] }).collapseTiming).toBe('completion');
});

it('never unchecks the last executor and clears back to the declared first', () => {
  let s = createSessionUiState({ executorIds: [HM, SPOT, HK] });
  s = reduceSessionUi(s, { type: 'toggle-executor', id: HM });
  expect(s.selectedExecutorIds).toEqual([HM]);
  s = reduceSessionUi(s, { type: 'select-all-executors' });
  expect(s.selectedExecutorIds).toEqual([HM, SPOT, HK]);
  s = reduceSessionUi(s, { type: 'toggle-executor', id: SPOT });
  expect(s.selectedExecutorIds).toEqual([HM, HK]);
  s = reduceSessionUi(s, { type: 'clear-all-executors' });
  expect(s.selectedExecutorIds).toEqual([HM]);
});

it('focuses exactly one executor without touching the declared set', () => {
  let s = createSessionUiState({ executorIds: [HM, SPOT, HK] });
  s = reduceSessionUi(s, { type: 'select-all-executors' });
  s = reduceSessionUi(s, { type: 'select-executor', id: SPOT });
  expect(s.selectedExecutorIds).toEqual([SPOT]);
  const unchanged = reduceSessionUi(s, { type: 'select-executor', id: 'missing' });
  expect(unchanged.selectedExecutorIds).toEqual([SPOT]);
});

it('expands on dock tab clicks and keeps the inner dock tab and collapse across view switches', () => {
  let s = createSessionUiState({ executorIds: [HM, SPOT] });
  s = reduceSessionUi(s, { type: 'close' });
  s = reduceSessionUi(s, { type: 'select-tab', tab: 'positions' });
  expect([s.collapsed, s.dockTab]).toEqual([false, 'positions']);

  // 折叠后切顶部页签:只换正文,折叠态与内部页签不回到默认。
  s = reduceSessionUi(s, { type: 'close' });
  s = reduceSessionUi(s, { type: 'select-view', view: 'trade' });
  expect([s.collapsed, s.activeView, s.dockTab]).toEqual([true, 'trade', 'positions']);

  // 展开状态下切页签也保持展开与内部页签。
  s = reduceSessionUi(s, { type: 'select-tab', tab: 'orders' });
  s = reduceSessionUi(s, { type: 'select-view', view: 'history' });
  expect([s.collapsed, s.activeView, s.dockTab]).toEqual([false, 'history', 'orders']);
});

it('collapses on a decision and on submit, and keeps live approvals pending', () => {
  let s = createSessionUiState({ executorIds: [HM], pendingApprovalIds: ['act-1'] });
  expect(s.pendingApproval).toBe(true);
  s = reduceSessionUi(s, { type: 'order-submitted' });
  expect(s.collapsed).toBe(true);
  s = reduceSessionUi(s, { type: 'approval-decided', actionId: 'act-1' });
  expect(s).toMatchObject({ collapsed: true, pendingApproval: false, pendingApprovalIds: [], decidedApprovalIds: ['act-1'] });
  s = reduceSessionUi(s, { type: 'approval-pending', actionId: 'act-1' });
  expect(s.pendingApproval).toBe(false);
});

it('keeps the composer collapse state across approval actions', () => {
  let s = createSessionUiState({ executorIds: [HM] });
  s = reduceSessionUi(s, { type: 'close' });
  s = reduceSessionUi(s, { type: 'approval-pending', actionId: 'act-1' });
  expect(s.collapsed).toBe(true);
  s = reduceSessionUi(s, { type: 'approval-decided', actionId: 'act-1' });
  expect(s.collapsed).toBe(true);
  expect(s.pendingApproval).toBe(false);
});

it('keeps per-tab account filters independent and undefined means all', () => {
  let s = createSessionUiState({ executorIds: [HM], accountIds: ['a1', 'a2', 'a3'] });
  expect([s.positionAccountIds, s.orderAccountIds]).toEqual([undefined, undefined]);
  s = reduceSessionUi(s, { type: 'set-position-accounts', ids: ['a2'] });
  s = reduceSessionUi(s, { type: 'set-order-accounts', ids: ['a1', 'a3'] });
  expect([s.positionAccountIds, s.orderAccountIds]).toEqual([['a2'], ['a1', 'a3']]);
  expect(s.selectedExecutorIds).toEqual([HM]);
});

it('keeps the account filter out of the executor set', () => {
  let s = createSessionUiState({ executorIds: [HM, SPOT], accountIds: ['a1', 'a2'] });
  s = reduceSessionUi(s, { type: 'toggle-account', id: 'a2' });
  expect(s.selectedAccountIds).toEqual(['a1']);
  expect(s.selectedExecutorIds).toEqual([HM]);
  expect(visibleAccountIds(s)).toEqual(['a1']);
});

it('computes checked/indeterminate from the selection', () => {
  let s = createSessionUiState({ executorIds: [HM, SPOT, HK] });
  expect(executorPickerState(s, executors)).toMatchObject({ checked: false, indeterminate: true, selectedCount: 1, total: 3 });
  s = reduceSessionUi(s, { type: 'select-all-executors' });
  expect(executorPickerState(s, executors)).toMatchObject({ checked: true, indeterminate: false, selectedCount: 3, total: 3 });
  s = reduceSessionUi(s, { type: 'clear-all-executors' });
  expect(executorPickerState(s, executors)).toMatchObject({ selectedCount: 1, indeterminate: false });
});
