// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** Merge one activity window into stable conversation nodes. */
import type { ActivityEventView, ExecutorTurnView } from 'dsh-invest-executor-api';
import { instrumentRefOf } from 'dsh-invest-executor-ui';
import type { ExecutorChatNode, ExecutorNodeBuildInput, ExecutorNodeData, ExecutorNodePresentation, ExecutorProjectionInput } from './types.ts';
import { identityOf, tickSeqByAnchor, turnBySeq } from './node-key.ts';

/**
 * Group events by semantic identity. The first event fixes `anchorSeq`; later
 * lifecycle events extend `lastSeq` and keep source order.
 */
export function buildExecutorNodes(input: ExecutorNodeBuildInput): readonly ExecutorChatNode[] {
  const tickMap = tickSeqByAnchor(input.turns);
  const boundaryTicks = new Set(input.turns.map((turn) => turn.anchorSeq));
  const turnMap = turnBySeq(input.turns);
  const byKey = new Map<string, ExecutorChatNode>();
  let inheritedTurn: number | undefined;
  for (const event of input.activity) {
    const data = event.data !== null && typeof event.data === 'object' && !Array.isArray(event.data)
      ? event.data as Record<string, unknown>
      : {};
    if (typeof data['turn'] === 'number' && Number.isSafeInteger(data['turn'])) inheritedTurn = data['turn'];
    const seqTurn = turnMap.get(event.seq);
    if (seqTurn !== undefined) inheritedTurn = seqTurn;
    const identity = identityOf(event, tickMap, inheritedTurn, boundaryTicks);
    const previous = byKey.get(identity.key);
    if (previous === undefined) {
      byKey.set(identity.key, {
        key: identity.key,
        kind: identity.kind,
        source: 'activity',
        anchorSeq: event.seq,
        lastSeq: event.seq,
        time: event.time,
        events: [event],
        data: dataOf(identity.kind, [event], input.turns),
        presentation: presentationOf(dataOf(identity.kind, [event], input.turns), { time: event.time, ...(identity.turn === undefined ? {} : { turn: identity.turn }) }),
        ...(identity.turn === undefined ? {} : { turn: identity.turn }),
      });
      continue;
    }
    byKey.set(identity.key, {
      ...previous,
      lastSeq: Math.max(previous.lastSeq, event.seq),
      time: Math.min(previous.time, event.time),
      events: [...previous.events, event],
      data: dataOf(previous.kind, [...previous.events, event], input.turns),
      presentation: presentationOf(dataOf(previous.kind, [...previous.events, event], input.turns), previous),
    });
  }
  return [...byKey.values()].sort((left, right) => left.anchorSeq - right.anchorSeq || left.key.localeCompare(right.key));
}


/** Build projection-only Nodes that do not have a durable activity event. */
export function buildProjectionNodes(input: ExecutorProjectionInput): readonly ExecutorChatNode[] {
  const nodes: ExecutorChatNode[] = [{
    key: `session:${input.executorSessionId}`,
    kind: 'system',
    source: 'projection',
    anchorSeq: 0,
    lastSeq: 0,
    time: 0,
    events: [],
    presentation: { at: 0 },
    data: { kind: 'session', projection: { kind: 'session', executorSessionId: input.executorSessionId, status: input.status, clock: input.clock } },
    projection: { kind: 'session', executorSessionId: input.executorSessionId, status: input.status, clock: input.clock },
  }];
  const riskSeq = new Map<string, number>();
  for (const event of input.activity) {
    if (event.type !== 'risk/assess') continue;
    const data = event.data !== null && typeof event.data === 'object' && !Array.isArray(event.data)
      ? event.data as Record<string, unknown>
      : {};
    if (typeof data['actionId'] === 'string') riskSeq.set(data['actionId'], event.seq);
  }
  for (const approval of input.approvals) {
    nodes.push({
      key: `approval:${approval.actionId}`,
      kind: 'approval',
      source: 'projection',
      anchorSeq: riskSeq.get(approval.actionId) ?? 0,
      lastSeq: riskSeq.get(approval.actionId) ?? 0,
      time: 0,
      events: [],
      data: { kind: 'approval', projection: { kind: 'approval', approval } },
      presentation: { at: 0 },
      projection: { kind: 'approval', approval },
    });
  }
  for (const account of input.accounts) {
    nodes.push({
      key: `account:${account.executorId}:${account.accountId}`,
      kind: 'account',
      source: 'projection',
      anchorSeq: 0,
      lastSeq: 0,
      time: 0,
      events: [],
      data: { kind: 'account', projection: { kind: 'account', account } },
      presentation: { at: 0 },
      projection: { kind: 'account', account },
    });
  }
  const baseline = input.baseline;
  if (baseline !== undefined) {
    const turn = baseline.openTurn?.turn;
    for (const action of baseline.openActions) {
      if (nodes.some((node) => node.key === `action:${action.actionId}`)) continue;
      const event: ActivityEventView = {
        seq: action.seq,
        time: action.time,
        type: 'action/call',
        data: {
          actionId: action.actionId, name: action.name, actor: action.actor, admission: action.admission,
          target: action.target,
        },
      };
      nodes.push({
        key: `action:${action.actionId}`, kind: 'action', source: 'projection',
        anchorSeq: action.seq, lastSeq: action.seq, time: action.time, events: [event],
        data: dataOf('action', [event], []),
        presentation: { at: action.time, ...(turn === undefined ? {} : { turn }) },
        ...(turn === undefined ? {} : { turn }),
      });
    }
    for (const order of baseline.openOrders) {
      if (nodes.some((node) => node.key === `order:${order.clientOrderId}`)) continue;
      const event: ActivityEventView = {
        seq: baseline.projectionAsOfSeq, time: order.time ?? 0, type: 'order/intent',
        data: {
          clientOrderId: order.clientOrderId, executorId: order.executorId, accountId: order.accountId,
          mode: order.mode, status: order.status, qty: order.qty, price: order.price,
          ...(order.instrument === undefined ? {} : { instrument: order.instrument }),
          ...(order.side === undefined ? {} : { side: order.side }),
          ...(order.orderType === undefined ? {} : { orderType: order.orderType }),
        },
      };
      nodes.push({
        key: `order:${order.clientOrderId}`, kind: 'order', source: 'projection',
        anchorSeq: baseline.projectionAsOfSeq, lastSeq: baseline.projectionAsOfSeq,
        time: order.time ?? 0, events: [event], data: dataOf('order', [event], []), presentation: { at: order.time ?? 0, ...(turn === undefined ? {} : { turn }) }, ...(turn === undefined ? {} : { turn }),
      });
    }
    for (const approval of baseline.activeApprovals) {
      if (nodes.some((node) => node.key === `approval:${approval.actionId}`)) continue;
      nodes.push({
        key: `approval:${approval.actionId}`, kind: 'approval', source: 'projection',
        anchorSeq: 0, lastSeq: 0, time: 0, events: [],
        data: { kind: 'approval', projection: { kind: 'approval', approval } },
        presentation: { at: 0, ...(turn === undefined ? {} : { turn }) },
        projection: { kind: 'approval', approval }, ...(turn === undefined ? {} : { turn }),
      });
    }
  }
  return nodes;
}

function presentationOf(data: ExecutorNodeData, node: { time: number; turn?: number }): ExecutorNodePresentation {
  return {
    at: node.time,
    ...(node.turn === undefined ? {} : { turn: node.turn }),
    ...(data.kind === 'clock-tick' ? { tickSeq: data.tickSeq } : {}),
    ...('status' in data && typeof data.status === 'string' ? { status: data.status } : {}),
  };
}

function recordOf(event: ActivityEventView | undefined): Readonly<Record<string, unknown>> {
  const data = event?.data;
  return data !== null && typeof data === 'object' && !Array.isArray(data) ? data as Readonly<Record<string, unknown>> : {};
}

function dataOf(kind: ExecutorChatNode['kind'], events: readonly ActivityEventView[], turns: readonly ExecutorTurnView[]): ExecutorNodeData {
  const last = events.at(-1);
  const data = recordOf(last);
  switch (kind) {
    case 'clock-tick':
      return {
        kind,
        tickSeq: turns.find((turn) => turn.anchorSeq === (last?.seq ?? 0))?.tickSeq ?? null,
        ...(typeof data['cause'] === 'string' ? { cause: data['cause'] } : {}),
        ...(typeof data['evaluated'] === 'number' ? { barCount: data['evaluated'] } : {}),
      };
    case 'turn-process': {
      const first = events[0];
      const match = turns.find((entry) => entry.turnSeq === (first?.seq ?? 0) || entry.endSeq === (last?.seq ?? 0));
      const reason = typeof data['reason'] === 'string' ? data['reason'] : undefined;
      return {
        kind,
        turn: match?.turn ?? (typeof data['turn'] === 'number' ? data['turn'] : 0),
        status: match?.status ?? 'open',
        ...(reason === undefined ? {} : { reason }),
      };
    }
    case 'action':
      return {
        kind,
        ...(typeof data['actionId'] === 'string' ? { actionId: data['actionId'] } : {}),
        ...(typeof data['name'] === 'string' ? { name: data['name'] } : {}),
        ...(typeof data['actor'] === 'string' ? { actor: data['actor'] } : {}),
        ...(typeof data['admission'] === 'string' ? { admission: data['admission'] } : {}),
        ...(typeof data['status'] === 'string' ? { status: data['status'] } : {}),
      };
    case 'order': {
      const instrument = instrumentRefOf(data['instrument']);
      return {
        kind,
        ...(typeof data['clientOrderId'] === 'string' ? { clientOrderId: data['clientOrderId'] } : {}),
        ...(typeof data['status'] === 'string' ? { status: data['status'] } : {}),
        ...(instrument === undefined ? {} : { instrument: instrument.ticker }),
        ...(typeof data['side'] === 'string' ? { side: data['side'] } : {}),
      };
    }
    case 'fill':
      return {
        kind,
        ...(typeof data['fillId'] === 'string' ? { fillId: data['fillId'] } : {}),
        ...(typeof data['status'] === 'string' ? { status: data['status'] } : {}),
      };
    default:
      return {
        kind: kind as 'reconcile' | 'system' | 'error',
        ...(last === undefined ? {} : { eventType: last.type, data }),
      };
  }
}
