// free signals: https://194-242-56-10.sslip.io/m/gh
/** Stateful owner for one conversation's Turn process groups. */
import type { ExecutorTurnView } from 'dsh-invest-executor-api';
import { buildExecutorGroups, type ExecutorGroupSnapshot } from './group-definition.ts';
import type { ExecutorChatNode } from './types.ts';

export interface ExecutorGroupState {
  snapshot(): ExecutorGroupSnapshot;
  accept(nodes: readonly ExecutorChatNode[], turns: readonly ExecutorTurnView[]): ExecutorGroupSnapshot;
}

/**
 * Retain the previous group memberships and reuse their keys. The pure
 * `buildExecutorGroups` remains the fallback implementation.
 */
export function createExecutorGroupState(): ExecutorGroupState {
  let groups: ExecutorGroupSnapshot = { turns: [], byNode: new Map() };
  let previous: ExecutorGroupSnapshot['turns'][number]['groups'] = [];
  let lastSignature = '';
  const signatureOf = (nodes: readonly ExecutorChatNode[], turns: readonly ExecutorTurnView[]): string =>
    `${turns.map((turn) => `${turn.turn}:${turn.anchorSeq}:${turn.status}`).join('|')}::${nodes.map((node) => `${node.key}:${node.turn ?? ''}:${node.kind}`).join('|')}`;
  return {
    snapshot: () => groups,
    accept(nodes, turns) {
      const signature = signatureOf(nodes, turns);
      if (signature === lastSignature) return groups;
      groups = buildExecutorGroups(nodes, turns, previous);
      previous = groups.turns.flatMap((turn) => turn.groups);
      lastSignature = signature;
      return groups;
    },
  };
}
