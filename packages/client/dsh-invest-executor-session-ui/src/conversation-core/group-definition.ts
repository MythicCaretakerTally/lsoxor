// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** Single-level Turn process grouping over stable conversation nodes. */
import type { ExecutorTurnView } from 'dsh-invest-executor-api';
import type { ExecutorChatNode, ExecutorChatNodeKind } from './types.ts';

export interface ExecutorGroupCategory {
  readonly kind: ExecutorChatNodeKind;
  readonly count: number;
}

export interface ExecutorProcessGroup {
  readonly key: string;
  readonly turn: number;
  readonly closed: boolean;
  readonly anchorSeq: number;
  readonly members: readonly string[];
  readonly categories: readonly ExecutorGroupCategory[];
}

export interface ExecutorTurnGroups {
  readonly turn: number;
  readonly controlKey: string | null;
  readonly closed: boolean;
  readonly groups: readonly ExecutorProcessGroup[];
}

export interface ExecutorGroupSnapshot {
  readonly turns: readonly ExecutorTurnGroups[];
  readonly byNode: ReadonlyMap<string, string>;
}

/** Nodes that stay outside a Turn process group. */
export function isGroupableNode(node: ExecutorChatNode): boolean {
  if (node.kind === 'clock-tick' || node.kind === 'turn-process' || node.kind === 'approval'
    || node.kind === 'error') return false;
  return node.turn !== undefined;
}

function categoriesOf(nodes: readonly ExecutorChatNode[]): readonly ExecutorGroupCategory[] {
  const counts = new Map<ExecutorChatNodeKind, number>();
  for (const node of nodes) counts.set(node.kind, (counts.get(node.kind) ?? 0) + 1);
  return [...counts.entries()].map(([kind, count]) => ({ kind, count }));
}

function reuseKey(
  previous: readonly ExecutorProcessGroup[],
  members: readonly ExecutorChatNode[],
): string | undefined {
  for (const group of previous) {
    if (group.members.length > members.length) continue;
    for (let offset = 0; offset + group.members.length <= members.length; offset += 1) {
      if (group.members.every((key, index) => members[offset + index]?.key === key)) return group.key;
    }
  }
  return undefined;
}

/**
 * Build one group per Turn. Grouping is presentation-mode independent; the
 * renderer decides whether the group is expanded. Keys are reused when the old
 * members remain a contiguous run in the new member list (prepend or append).
 */
export function buildExecutorGroups(
  nodes: readonly ExecutorChatNode[],
  turns: readonly ExecutorTurnView[],
  previous: readonly ExecutorProcessGroup[] = [],
): ExecutorGroupSnapshot {
  const orderedTurns = [...turns].sort((left, right) => left.anchorSeq - right.anchorSeq);
  const byNode = new Map<string, string>();
  const result: ExecutorTurnGroups[] = [];
  for (const turn of orderedTurns) {
    const members = nodes
      .filter((node) => node.turn === turn.turn && isGroupableNode(node))
      .sort((left, right) => left.anchorSeq - right.anchorSeq || left.key.localeCompare(right.key));
    if (members.length === 0) {
      result.push({
        turn: turn.turn,
        controlKey: nodes.find((node) => node.kind === 'turn-process' && node.turn === turn.turn)?.key ?? null,
        closed: turn.status !== 'open',
        groups: [],
      });
      continue;
    }
    const key = reuseKey(previous.filter((group) => group.turn === turn.turn), members)
      ?? `group:${turn.turn}:${members[0]!.anchorSeq}:${members[0]!.key}`;
    const group: ExecutorProcessGroup = {
      key,
      turn: turn.turn,
      closed: turn.status !== 'open',
      anchorSeq: members[0]!.anchorSeq,
      members: members.map((node) => node.key),
      categories: categoriesOf(members),
    };
    for (const member of members) byNode.set(member.key, key);
    result.push({
      turn: turn.turn,
      controlKey: nodes.find((node) => node.kind === 'turn-process' && node.turn === turn.turn)?.key ?? null,
      closed: turn.status !== 'open',
      groups: [group],
    });
  }
  return { turns: result, byNode };
}
