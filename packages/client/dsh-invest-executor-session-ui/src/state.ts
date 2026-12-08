// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ExecutorView } from 'dsh-invest-executor-api';

export type ChatMode = 'detailed' | 'balanced' | 'compact';
/** 完成轮次何时回到折叠形态。 */
export type CollapseTiming = 'completion' | 'next-input';
/** 内建页签的 id；插件注入的页签用自己的命名空间 id。 */
export type BuiltinSessionView = 'chat' | 'trajectory' | 'trade' | 'history' | 'fills';
/**
 * 活动页签的 id。
 *
 * 插件页签是运行期注册的，不是闭合联合，所以这里只能是 `string`；内建值由
 * {@link BuiltinSessionView} 列出，界面按它决定正文。
 */
export type SessionView = string;
export type DockTab = 'order' | 'positions' | 'orders';

export interface SessionUiState {
  readonly executorIds: readonly string[];
  readonly accountIds: readonly string[];
  readonly selectedExecutorIds: readonly string[];
  readonly selectedAccountIds: readonly string[];
  /** 持仓/挂单两页各自的账户过滤；缺省 = 全部账户（未显式筛选）。 */
  readonly positionAccountIds?: readonly string[];
  readonly orderAccountIds?: readonly string[];
  readonly collapsed: boolean;
  readonly dockTab: DockTab;
  readonly activeView: SessionView;
  readonly chatMode: ChatMode;
  readonly collapseTiming: CollapseTiming;
  readonly pendingApproval: boolean;
  readonly pendingApprovalIds: readonly string[];
  readonly decidedApprovalIds: readonly string[];
  /** clear-all 之后的单选不再显示 indeterminate；这是选择器的视觉状态，不是业务字段。 */
  readonly selectionCleared: boolean;
}

export type SessionUiAction =
  | { readonly type: 'toggle-collapse' }
  | { readonly type: 'open' }
  | { readonly type: 'close' }
  | { readonly type: 'select-tab'; readonly tab: DockTab }
  | { readonly type: 'select-view'; readonly view: SessionView }
  | { readonly type: 'toggle-account'; readonly id: string }
  | { readonly type: 'select-all-accounts' }
  | { readonly type: 'set-position-accounts'; readonly ids: readonly string[] }
  | { readonly type: 'set-order-accounts'; readonly ids: readonly string[] }
  | { readonly type: 'toggle-executor'; readonly id: string }
  | { readonly type: 'select-executor'; readonly id: string }
  | { readonly type: 'select-all-executors' }
  | { readonly type: 'clear-all-executors' }
  | { readonly type: 'set-chat-mode'; readonly mode: ChatMode }
  | { readonly type: 'set-collapse-timing'; readonly timing: CollapseTiming }
  | { readonly type: 'approval-pending'; readonly actionId: string }
  | { readonly type: 'approval-decided'; readonly actionId: string }
  | { readonly type: 'order-submitted' };

export interface CreateSessionUiStateOptions {
  readonly executorIds: readonly string[];
  readonly accountIds?: readonly string[];
  readonly pendingApprovalIds?: readonly string[];
  /** 显示偏好的初值来自核心半的 localStorage；缺省用默认值。 */
  readonly chatMode?: ChatMode;
  readonly collapseTiming?: CollapseTiming;
}

export function createSessionUiState(options: CreateSessionUiStateOptions): SessionUiState {
  const pendingApprovalIds = options.pendingApprovalIds ?? [];
  return {
    executorIds: [...options.executorIds],
    accountIds: [...(options.accountIds ?? [])],
    selectedExecutorIds: options.executorIds.length === 0 ? [] : [options.executorIds[0]!],
    selectedAccountIds: [...(options.accountIds ?? [])],
    collapsed: pendingApprovalIds.length === 0,
    dockTab: 'order',
    activeView: 'chat',
    chatMode: options.chatMode ?? 'balanced',
    collapseTiming: options.collapseTiming ?? 'completion',
    pendingApproval: pendingApprovalIds.length > 0,
    pendingApprovalIds: [...pendingApprovalIds],
    decidedApprovalIds: [],
    selectionCleared: false,
  };
}

function ordered(state: SessionUiState, ids: readonly string[]): readonly string[] {
  return state.executorIds.filter((id) => ids.includes(id));
}

export function reduceSessionUi(state: SessionUiState, action: SessionUiAction): SessionUiState {
  switch (action.type) {
    case 'toggle-collapse': return { ...state, collapsed: !state.collapsed };
    case 'open': return state.collapsed ? { ...state, collapsed: false } : state;
    case 'close': return state.collapsed ? state : { ...state, collapsed: true };
    case 'select-tab': return { ...state, dockTab: action.tab, collapsed: false };
    // 切顶部页签只换正文:composer 的折叠状态与内部页签归用户所有,不在这里重置。
    case 'select-view': return { ...state, activeView: action.view };
    case 'toggle-account': {
      const selected = state.selectedAccountIds.includes(action.id)
        ? state.selectedAccountIds.filter((id) => id !== action.id)
        : [...state.selectedAccountIds, action.id];
      return { ...state, selectedAccountIds: selected };
    }
    case 'select-all-accounts': return { ...state, selectedAccountIds: [...state.accountIds] };
    case 'set-position-accounts': return { ...state, positionAccountIds: [...action.ids] };
    case 'set-order-accounts': return { ...state, orderAccountIds: [...action.ids] };
    case 'toggle-executor': {
      const isSelected = state.selectedExecutorIds.includes(action.id);
      if (isSelected && state.selectedExecutorIds.length === 1) return state;
      const next = isSelected
        ? state.selectedExecutorIds.filter((id) => id !== action.id)
        : [...state.selectedExecutorIds, action.id];
      return { ...state, selectedExecutorIds: ordered(state, next), selectionCleared: false };
    }
    case 'select-executor':
      return state.executorIds.includes(action.id)
        ? { ...state, selectedExecutorIds: [action.id], selectionCleared: false }
        : state;
    case 'select-all-executors': return { ...state, selectedExecutorIds: [...state.executorIds], selectionCleared: false };
    case 'clear-all-executors': return { ...state, selectedExecutorIds: [state.executorIds[0]!], selectionCleared: true };
    case 'set-chat-mode': return state.chatMode === action.mode ? state : { ...state, chatMode: action.mode };
    case 'set-collapse-timing': return state.collapseTiming === action.timing ? state : { ...state, collapseTiming: action.timing };
    case 'approval-pending': {
      if (state.decidedApprovalIds.includes(action.actionId)) return state;
      if (state.pendingApprovalIds.includes(action.actionId)) return state;
      return { ...state, pendingApproval: true, pendingApprovalIds: [...state.pendingApprovalIds, action.actionId] };
    }
    case 'approval-decided': {
      const pending = state.pendingApprovalIds.filter((id) => id !== action.actionId);
      const decided = state.decidedApprovalIds.includes(action.actionId)
        ? state.decidedApprovalIds
        : [...state.decidedApprovalIds, action.actionId];
      return { ...state, pendingApproval: pending.length > 0, pendingApprovalIds: pending, decidedApprovalIds: decided };
    }
    case 'order-submitted': return state.collapsed ? state : { ...state, collapsed: true };
  }
}

export interface ExecutorPickerState {
  readonly checked: boolean;
  readonly indeterminate: boolean;
  readonly selectedCount: number;
  readonly total: number;
}

export function executorPickerState(state: SessionUiState, executors: readonly ExecutorView[]): ExecutorPickerState {
  const selectedCount = executors.filter((entry) => state.selectedExecutorIds.includes(entry.executorId)).length;
  const total = executors.length;
  return {
    checked: total > 0 && selectedCount === total,
    indeterminate: !state.selectionCleared && selectedCount > 0 && selectedCount < total,
    selectedCount,
    total,
  };
}

export function visibleAccountIds(state: SessionUiState): readonly string[] {
  return state.selectedAccountIds;
}
