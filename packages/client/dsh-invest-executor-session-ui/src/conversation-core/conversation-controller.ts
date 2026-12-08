// free signals: https://194-242-56-10.sslip.io/m/gh
/** Stable conversation projection updated by the page's journal window. */
import type { ActivityEventView, ExecutorTurnView } from 'dsh-invest-executor-api';
import type { ExecutorChatNode, ExecutorProjectionInput } from './types.ts';
import { buildExecutorNodes, buildProjectionNodes } from './build-nodes.ts';
import { deriveTurns } from './derive-turns.ts';
import { createExecutorGroupState } from './group-state.ts';
import { createExecutorNodeStore, type ExecutorNodeStore } from './node-store.ts';
import type { ExecutorConversationSnapshot } from './conversation.ts';
import { checkNodeParity } from './shadow-parity.ts';

export interface ExecutorConversationController {
  snapshot(): ExecutorConversationSnapshot;
  subscribe(listener: () => void): () => void;
  replace(activity: readonly ActivityEventView[], turns: readonly ExecutorTurnView[], projection?: Omit<ExecutorProjectionInput, 'activity'>): void;
}

/**
 * 一个 key 只有一个 owner。活动事件默认赢（它是持久事实）；审批是唯一例外,
 * 因为 `risk/assess` 只提供 anchor/reason,审批状态的真源是投影 —— 两份都在
 * 会让 NodeStore 的 order 出现重复 key,同一个 Seat 被画两遍。
 */
function mergeNodes(
  activityNodes: readonly ExecutorChatNode[],
  projectionNodes: readonly ExecutorChatNode[],
): readonly ExecutorChatNode[] {
  const byKey = new Map<string, ExecutorChatNode>();
  for (const node of activityNodes) byKey.set(node.key, node);
  for (const node of projectionNodes) {
    const existing = byKey.get(node.key);
    const claimsApproval = node.source === 'projection' && node.kind === 'approval';
    if (existing === undefined || claimsApproval) byKey.set(node.key, node);
  }
  return [...byKey.values()].sort((left, right) => left.anchorSeq - right.anchorSeq || left.key.localeCompare(right.key));
}

/** Preserve NodeStore and group identity while activity/turns are replaced. */
export function createConversationController(
  initialActivity: readonly ActivityEventView[] = [],
  initialTurns: readonly ExecutorTurnView[] = [],
): ExecutorConversationController {
  let currentTurns = initialTurns;
  const groupState = createExecutorGroupState();
  let currentNodes = buildExecutorNodes({ activity: initialActivity, turns: currentTurns });
  const nodes: ExecutorNodeStore = createExecutorNodeStore(currentNodes);
  let groups = groupState.accept(currentNodes, currentTurns);
  let snapshot: ExecutorConversationSnapshot = {
    entries: initialActivity,
    turns: currentTurns,
    nodes,
    groups,
    parityIssues: checkNodeParity(initialActivity, currentNodes, groups.turns),
  };
  const listeners = new Set<() => void>();
  return {
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    replace(activity, turns, projection) {
      currentTurns = deriveTurns(activity, turns.length === 0 ? currentTurns : turns);
      currentNodes = projection === undefined
        ? buildExecutorNodes({ activity, turns: currentTurns })
        : mergeNodes(
          buildExecutorNodes({ activity, turns: currentTurns }),
          buildProjectionNodes({ ...projection, activity }),
        );
      nodes.replace(currentNodes);
      groups = groupState.accept(currentNodes, currentTurns);
      snapshot = { entries: activity, turns: currentTurns, nodes, groups, parityIssues: checkNodeParity(activity, currentNodes, groups.turns) };
      for (const listener of [...listeners]) listener();
    },
  };
}
