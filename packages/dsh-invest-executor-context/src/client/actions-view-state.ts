// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 上下文页签的会话级视觉状态。
 *
 * 页签在切走时会被卸载，但筛选/排序/选中属于“我正在看什么”，不是组件临时
 * 状态；存在模块级 Map 里（按 executor session 隔离），刷新页面即清空。
 * 不写 localStorage：字段是跨 bundle 的会话 id，缓存陈旧比丢失更糟。
 *
 * @module dsh-invest-executor-context/client/actions-view-state
 */
import { useCallback, useSyncExternalStore } from 'react';
import type { CatalogSort, LatencySort, TraceFilter, TraceRange } from './actions-model.ts';

export interface ActionsViewState {
  readonly query: string;
  readonly side: 'all' | 'host' | 'client';
  readonly catalogSort: CatalogSort;
  readonly selected: string | null;
  readonly traceFilter: TraceFilter;
  readonly traceQuery: string;
  readonly range: TraceRange;
  readonly latencySort: LatencySort;
  readonly actionFilter: string | null;
}

const DEFAULT_STATE: ActionsViewState = {
  query: '',
  side: 'all',
  catalogSort: 'name',
  selected: null,
  traceFilter: 'all',
  traceQuery: '',
  range: 'all',
  latencySort: 'total',
  actionFilter: null,
};

const states = new Map<string, ActionsViewState>();
const listeners = new Set<() => void>();

function keyOf(sessionId: string | undefined): string {
  return sessionId ?? '';
}

function notify(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      console.warn(`[dsh-invest-executor-context] 视图状态订阅者抛错，已隔离：${String(error)}`);
    }
  }
}

/**
 * 读一个 session 的视觉状态。
 * @param sessionId - 绑定的 agent session id。
 * @returns 稳定快照。
 */
export function getActionsViewState(sessionId: string | undefined): ActionsViewState {
  return states.get(keyOf(sessionId)) ?? DEFAULT_STATE;
}

/**
 * 合并更新一个 session 的视觉状态。
 * @param sessionId - 绑定的 agent session id。
 * @param patch - 局部字段。
 */
export function updateActionsViewState(sessionId: string | undefined, patch: Partial<ActionsViewState>): void {
  const key = keyOf(sessionId);
  states.set(key, { ...getActionsViewState(sessionId), ...patch });
  notify();
}

/**
 * 订阅所有 session 的状态变更。
 * @param listener - 回调。
 * @returns 取消订阅。
 */
export function subscribeActionsViewState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 组件用：读当前 session 状态并更新。
 * @param sessionId - 绑定的 agent session id。
 * @returns [状态, 合并更新]。
 */
export function useActionsViewState(sessionId: string | undefined): readonly [
  ActionsViewState,
  (patch: Partial<ActionsViewState>) => void,
] {
  const state = useSyncExternalStore(
    subscribeActionsViewState,
    () => getActionsViewState(sessionId),
    () => getActionsViewState(sessionId),
  );
  const update = useCallback((patch: Partial<ActionsViewState>) => {
    updateActionsViewState(sessionId, patch);
  }, [sessionId]);
  return [state, update] as const;
}

/** 测试用：清空所有 session 的状态。 */
export function resetActionsViewStateForTests(): void {
  states.clear();
  notify();
}
