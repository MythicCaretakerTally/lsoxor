/** Pure turn-scoped process grouping and disclosure state for the chat stream. */
import type { ChatMode } from './state.ts';
import type { ChatRow } from './ChatView.tsx';

export type ChatFoldCategory = 'market' | 'order' | 'fill' | 'account' | 'agent' | 'executor' | 'system' | 'error';

export interface ChatFoldCount {
  readonly category: ChatFoldCategory;
  readonly count: number;
}

export interface ChatProcessGroup {
  readonly key: string;
  readonly rows: readonly ChatRow[];
  readonly categories: readonly ChatFoldCount[];
  /** NodeStore keys in member order; present on the keyed conversation path. */
  readonly nodeKeys?: readonly string[];
}

export interface ChatTurnFold {
  readonly key: string;
  readonly turnKey: string;
  /** 展示用的轮次序号。 */
  readonly turn: number;
  readonly control: ChatRow;
  /** 默认开合：只有正常完成的轮次会默认收起。 */
  readonly closed: boolean;
  /** 失败/中断/进行中的轮次只有标签，没有折叠控件。 */
  readonly collapsible: boolean;
  readonly groups: readonly ChatProcessGroup[];
}

export interface FoldState {
  readonly turns: Readonly<Record<string, boolean>>;
  readonly groups: Readonly<Record<string, boolean>>;
}

export type FoldAction =
  | { readonly type: 'toggle-turn'; readonly key: string }
  /** 组默认开合取决于轮次是否还在跑，所以点击时必须带上当前生效的开合态。 */
  | { readonly type: 'set-group'; readonly key: string; readonly open: boolean }
  /** Reveal for browser find: open, never toggle (beforematch can fire on an already-open row). */
  | { readonly type: 'open'; readonly turnKey: string; readonly groupKey?: string }
  | { readonly type: 'reset-turn'; readonly key: string; readonly groups: readonly string[] }
  | { readonly type: 'reset' };

function isBubble(row: ChatRow): boolean {
  return row.kind === 'user' || row.kind === 'agent' || row.kind === 'venue' || row.kind === 'reconcile' || row.kind === 'approval';
}

function foldable(row: ChatRow, mode: ChatMode): boolean {
  if (row.kind === 'turn' || row.kind === 'approval') return false;
  if (row.priority === 'high') return false;
  if (mode === 'compact') return true;
  if (row.priority === 'low') return true;
  return !isBubble(row);
}

function categoryOf(row: ChatRow): ChatFoldCategory {
  if (row.kind === 'user' || row.kind === 'agent') return 'agent';
  if (row.kind === 'executor') return 'executor';
  if (row.kind === 'venue') return row.event?.toLowerCase().includes('fill') ? 'fill' : row.event?.toLowerCase().includes('order') ? 'order' : 'market';
  if (row.tone === 'bad') return 'error';
  if (row.event?.toLowerCase().includes('balance')) return 'account';
  return 'system';
}

function categoriesOf(rows: readonly ChatRow[]): readonly ChatFoldCount[] {
  const counts = new Map<ChatFoldCategory, number>();
  for (const row of rows) {
    const category = categoryOf(row);
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  return [...counts.entries()].map(([category, count]) => ({ category, count }));
}

/**
 * Build one fold per closed turn. A process run stops at approval/user/error/high
 * rows, but remains part of the same turn; those rows are never placed in a group.
 */
export function buildTurnFolds(rows: readonly ChatRow[], mode: ChatMode): readonly ChatTurnFold[] {
  if (mode === 'detailed') return [];
  const folds: ChatTurnFold[] = [];
  const controls = rows.filter((row): row is ChatRow & { turnKey: string } => row.kind === 'turn'
    && row.turnKey !== undefined && row.turnClosed === true
    && row.turnReason !== 'error' && row.turnReason !== 'aborted' && row.turnReason !== 'interrupted');
  for (const control of controls) {
    let pending: ChatRow[] = [];
    let groups: ChatProcessGroup[] = [];
    const flush = (): void => {
      if (pending.length === 0) return;
      groups.push({
        key: `group:${control.turnKey}:${pending[0]!.id}`,
        rows: pending,
        categories: categoriesOf(pending),
      });
      pending = [];
    };
    for (const row of rows) {
      if (row === control) continue;
      if (row.turnKey !== control.turnKey) continue;
      if (foldable(row, mode)) pending.push(row);
      else if (pending.length > 0) flush();
    }
    // 控制行在轮次开始处；`turnKey` 已经按段标注，不需要再按位置截断。
    flush();
    if (groups.length === 0) continue;
    folds.push({
      key: `turn:${control.turnKey}`,
      turnKey: control.turnKey,
      turn: control.turnNumber ?? 0,
      control,
      closed: true,
      collapsible: true,
      groups,
    });
  }
  return folds;
}

/** Reuse an old group key when its rows remain a contiguous suffix of the new group. */
export function stableGroupKeys(previous: readonly ChatTurnFold[], next: readonly ChatTurnFold[]): Map<string, string> {
  const keys = new Map<string, string>();
  for (const nextFold of next) {
    const previousFold = previous.find((fold) => fold.turnKey === nextFold.turnKey);
    if (previousFold === undefined) continue;
    for (const nextGroup of nextFold.groups) {
      const nextIds = nextGroup.rows.map((row) => row.id);
      const previousGroup = previousFold.groups.find((group) => {
        const ids = group.rows.map((row) => row.id);
        const offset = nextIds.length - ids.length;
        return offset >= 0 && ids.every((id, index) => nextIds[offset + index] === id);
      });
      if (previousGroup !== undefined) keys.set(nextGroup.key, previousGroup.key);
    }
  }
  return keys;
}

export function shouldDeferAutoFold(active: Element | null, foldRoot: Element | null): boolean {
  return active !== null && foldRoot !== null && foldRoot.contains(active);
}

export function isTurnOpen(state: FoldState, key: string, closed: boolean): boolean {
  return state.turns[key] ?? !closed;
}

/**
 * 组默认展开当且仅当它所在的 Turn 还在跑：把正在发生的步骤藏在折叠头后面，
 * 会让「他到底在干什么」变成要靠点一下才知道。
 */
export function isGroupOpen(state: FoldState, key: string, closed = true): boolean {
  return state.groups[key] ?? !closed;
}

export function reduceFoldState(state: FoldState, action: FoldAction): FoldState {
  if (action.type === 'reset') return { turns: {}, groups: {} };
  if (action.type === 'toggle-turn') {
    return { ...state, turns: { ...state.turns, [action.key]: !(state.turns[action.key] ?? false) } };
  }
  if (action.type === 'set-group') {
    return { ...state, groups: { ...state.groups, [action.key]: action.open } };
  }
  if (action.type === 'open') {
    const turns = state.turns[action.turnKey] === true ? state.turns : { ...state.turns, [action.turnKey]: true };
    const groups = action.groupKey === undefined || state.groups[action.groupKey] === true
      ? state.groups
      : { ...state.groups, [action.groupKey]: true };
    return turns === state.turns && groups === state.groups ? state : { ...state, turns, groups };
  }
  const groups = { ...state.groups };
  for (const key of action.groups) delete groups[key];
  return { ...state, turns: { ...state.turns, [action.key]: false }, groups };
}


/** Map executor node kinds onto the UI's five category buckets. */
export function foldCategoryOfKind(kind: string): ChatFoldCategory {
  if (kind === 'order') return 'order';
  if (kind === 'fill') return 'fill';
  if (kind === 'account') return 'account';
  if (kind === 'error') return 'error';
  if (kind === 'market') return 'market';
  if (kind === 'executor') return 'executor';
  if (kind === 'action' || kind === 'agent') return 'agent';
  return 'system';
}
