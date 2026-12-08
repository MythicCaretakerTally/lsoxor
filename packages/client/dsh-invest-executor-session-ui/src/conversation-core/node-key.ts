// free signals: https://194-242-56-10.sslip.io/m/gh
/** Stable identity policy for executor conversation nodes. */
import type { ActivityEventView, ExecutorTurnView } from 'dsh-invest-executor-api';

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
}

/** event seq → 它所属的 turn（cycle）。turn 的边界来自投影里的 turns。 */
export function turnBySeq(turns: readonly ExecutorTurnView[]): ReadonlyMap<number, number> {
  const result = new Map<number, number>();
  for (const turn of turns) {
    const end = turn.endSeq ?? Number.MAX_SAFE_INTEGER;
    for (let seq = turn.turnSeq; seq <= end && seq < turn.turnSeq + 10_000; seq += 1) result.set(seq, turn.turn);
  }
  return result;
}

/** Map a scheduler tick seq to the tickSeq carried by the following cycle/start. */
export function tickSeqByAnchor(turns: readonly ExecutorTurnView[]): ReadonlyMap<number, number> {
  const result = new Map<number, number>();
  for (const turn of turns) {
    if (turn.tickSeq !== null && turn.tickSeq !== undefined) result.set(turn.anchorSeq, turn.tickSeq);
  }
  return result;
}

/** @returns the stable key and semantic coordinates for one activity event. */
export function identityOf(
  event: ActivityEventView,
  tickSeqByAnchorSeq: ReadonlyMap<number, number>,
  inheritedTurn?: number,
  boundaryTicks: ReadonlySet<number> = new Set(tickSeqByAnchorSeq.keys()),
): { readonly key: string; readonly kind: import('./types.ts').ExecutorChatNodeKind; readonly turn?: number } {
  const data = objectOf(event.data) ?? {};
  const turn = number(data['turn']) ?? inheritedTurn;
  switch (event.type) {
    case 'scheduler/tick': {
      if (boundaryTicks.has(event.seq)) {
        const tickSeq = tickSeqByAnchorSeq.get(event.seq);
        return { key: tickSeq === undefined ? `tick:seq:${event.seq}` : `tick:${tickSeq}`, kind: 'clock-tick', ...(turn === undefined ? {} : { turn }) };
      }
      // Only the tick immediately before cycle/start is the Turn boundary; ticks
      // inside an open Turn are process rows and belong to its group.
      return { key: `clock:${event.seq}`, kind: 'system', ...(turn === undefined ? {} : { turn }) };
    }
    case 'cycle/start':
    case 'cycle/end': {
      const key = turn === undefined ? `turn-process:${text(data['cycleId']) || String(event.seq)}` : `turn-process:${turn}`;
      return { key, kind: 'turn-process', ...(turn === undefined ? {} : { turn }) };
    }
    case 'action/call':
    case 'action/result':
    case 'action/rejected': {
      const actionId = text(data['actionId']);
      return { key: actionId === '' ? `action:seq:${event.seq}` : `action:${actionId}`, kind: 'action', ...(turn === undefined ? {} : { turn }) };
    }
    case 'order/intent':
    case 'order/ack':
    case 'order/partial':
    case 'order/filled':
    case 'order/canceled':
    case 'order/rejected':
    case 'order/unknown':
    case 'order/adopted': {
      const clientOrderId = text(data['clientOrderId']) || text(data['orderId']);
      return { key: clientOrderId === '' ? `order:seq:${event.seq}` : `order:${clientOrderId}`, kind: 'order', ...(turn === undefined ? {} : { turn }) };
    }
    case 'fill/fill': {
      const fillId = text(data['fillId']);
      return { key: fillId === '' ? `fill:seq:${event.seq}` : `fill:${fillId}`, kind: 'fill', ...(turn === undefined ? {} : { turn }) };
    }
    case 'risk/assess': {
      const actionId = text(data['actionId']);
      return { key: actionId === '' ? `approval:seq:${event.seq}` : `approval:${actionId}`, kind: 'approval', ...(turn === undefined ? {} : { turn }) };
    }
    case 'book/snapshot': {
      const executorId = text(data['executorId']);
      const accountId = text(data['accountId']);
      return { key: `account:${executorId}:${accountId}`, kind: 'account' };
    }
    case 'reconcile/started':
    case 'reconcile/snapshot':
    case 'reconcile/drift':
    case 'reconcile/resolved':
    case 'reconcile/finished':
    case 'reconcile/failed': {
      const executorId = text(data['executorId']);
      const accountId = text(data['accountId']);
      const driftId = text(data['driftId']);
      return { key: driftId === '' ? `reconcile:${executorId}:${accountId}` : `reconcile:${driftId}`, kind: 'reconcile', ...(turn === undefined ? {} : { turn }) };
    }
    case 'error/raised':
    case 'error/cleared':
      return { key: `error:${event.seq}`, kind: 'error', ...(turn === undefined ? {} : { turn }) };
    default:
      return { key: `event:${event.seq}`, kind: 'system', ...(turn === undefined ? {} : { turn }) };
  }
}
