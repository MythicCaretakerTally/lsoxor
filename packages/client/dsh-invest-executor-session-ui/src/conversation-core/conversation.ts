/** Composed conversation snapshot fed by a journal window. */
import type { ActivityEventView, ExecutorTurnView } from 'dsh-invest-executor-api';
import { buildExecutorNodes } from './build-nodes.ts';
import { deriveTurns } from './derive-turns.ts';
import { buildExecutorGroups, type ExecutorGroupSnapshot } from './group-definition.ts';
import { checkNodeParity, type ParityIssue } from './shadow-parity.ts';
import type { JournalWindow } from './journal-window.ts';
import { createExecutorNodeStore, type ExecutorNodeStore } from './node-store.ts';

export interface ExecutorConversationSnapshot {
  readonly entries: readonly ActivityEventView[];
  readonly turns: readonly ExecutorTurnView[];
  readonly nodes: ExecutorNodeStore;
  readonly groups: ExecutorGroupSnapshot;
  readonly parityIssues: readonly ParityIssue[];
}

export interface ExecutorConversation {
  snapshot(): ExecutorConversationSnapshot;
  subscribe(listener: () => void): () => void;
}

/**
 * Keep one NodeStore identity while the journal window prepends and appends.
 * The group definition receives the previous groups so keys survive page loads.
 */
export function createExecutorConversation(
  window: JournalWindow,
  seedTurns: readonly ExecutorTurnView[] = [],
): ExecutorConversation {
  let snapshot: ExecutorConversationSnapshot;
  let previousGroups: ExecutorGroupSnapshot['turns'][number]['groups'] = [];
  let currentTurns = seedTurns;
  let currentNodes = buildExecutorNodes({ activity: window.snapshot().entries, turns: currentTurns });
  const nodes = createExecutorNodeStore(currentNodes);
  const listeners = new Set<() => void>();
  const refresh = (): void => {
    const journal = window.snapshot();
    currentTurns = deriveTurns(journal.entries, currentTurns.length === 0 ? seedTurns : currentTurns);
    currentNodes = buildExecutorNodes({ activity: journal.entries, turns: currentTurns });
    nodes.replace(currentNodes);
    const groups = buildExecutorGroups(currentNodes, currentTurns, previousGroups);
    previousGroups = groups.turns.flatMap((turn) => turn.groups);
    snapshot = { entries: journal.entries, turns: currentTurns, nodes, groups, parityIssues: checkNodeParity(journal.entries, currentNodes, groups.turns) };
    for (const listener of [...listeners]) listener();
  };
  const groups = buildExecutorGroups(currentNodes, currentTurns);
  previousGroups = groups.turns.flatMap((turn) => turn.groups);
  snapshot = { entries: window.snapshot().entries, turns: currentTurns, nodes, groups, parityIssues: checkNodeParity(window.snapshot().entries, currentNodes, groups.turns) };
  window.subscribe(refresh);
  return {
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
