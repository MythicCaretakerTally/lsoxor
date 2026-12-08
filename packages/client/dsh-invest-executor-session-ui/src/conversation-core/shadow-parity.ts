// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** Data-level parity between the flat activity window and the Node model. */
import type { ActivityEventView } from 'dsh-invest-executor-api';
import { buildExecutorNodes } from './build-nodes.ts';
import { buildExecutorGroups, isGroupableNode } from './group-definition.ts';
import type { ExecutorTurnView } from 'dsh-invest-executor-api';
import type { ExecutorChatNode } from './types.ts';

export interface ParityIssue {
  readonly kind: 'missing-event' | 'duplicate-event' | 'bad-anchor' | 'bad-group-member' | 'group-turn-mismatch';
  readonly detail: string;
}

/**
 * Compare a journal window against its Node/Group projection. This is a
 * development shadow check, not a renderer: it verifies that every durable
 * event has exactly one owner and that group members point at real Nodes.
 */
export function checkConversationParity(
  activity: readonly ActivityEventView[],
  turns: readonly ExecutorTurnView[],
): { readonly issues: readonly ParityIssue[]; readonly nodes: readonly ExecutorChatNode[] } {
  const nodes = buildExecutorNodes({ activity, turns });
  const groups = buildExecutorGroups(nodes, turns);
  return { issues: checkNodeParity(activity, nodes, groups.turns), nodes };
}

/** Runtime shadow check used by the conversation controller. */
export function checkNodeParity(
  activity: readonly ActivityEventView[],
  nodes: readonly ExecutorChatNode[],
  turns: readonly import('./group-definition.ts').ExecutorTurnGroups[],
): readonly ParityIssue[] {
  const issues: ParityIssue[] = [];
  const owners = new Map<number, string>();
  for (const node of nodes) {
    for (const event of node.events) {
      const previous = owners.get(event.seq);
      if (previous !== undefined) issues.push({ kind: 'duplicate-event', detail: `seq ${event.seq}: ${previous} + ${node.key}` });
      owners.set(event.seq, node.key);
    }
    if (node.anchorSeq > node.lastSeq) issues.push({ kind: 'bad-anchor', detail: `${node.key}: ${node.anchorSeq} > ${node.lastSeq}` });
  }
  for (const event of activity) {
    if (!owners.has(event.seq)) issues.push({ kind: 'missing-event', detail: `seq ${event.seq}` });
  }
  const byKey = new Map(nodes.map((node) => [node.key, node]));
  for (const turn of turns) {
    for (const group of turn.groups) {
      for (const key of group.members) {
        const node = byKey.get(key);
        if (node === undefined) issues.push({ kind: 'bad-group-member', detail: `${group.key} -> ${key}` });
        else if (node.turn !== group.turn) issues.push({ kind: 'group-turn-mismatch', detail: `${group.key} -> ${key} turn ${String(node.turn)}` });
        else if (!isGroupableNode(node)) issues.push({ kind: 'bad-group-member', detail: `${group.key} -> ${key} not groupable` });
      }
    }
  }
  return issues;
}
