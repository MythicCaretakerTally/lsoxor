// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** 一页 journal 所需的 chat 局部状态；从快照 + 事实折，不重放整份投影。 */
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import type { ExecutorSessionSnapshot } from 'dsh-invest-executor-session-projection';
import { actionFactsOf, type ActionFact } from './action-facts.ts';
import type { ApprovalView, ExecutorTurnView, OrderView } from './view.ts';
import type { ExecutorActionBaseline, ExecutorChatBaseline, ExecutorOpenTurnBaseline } from './journal.ts';
import { turnsOf } from './turn-outline.ts';
import { projectExecutorSession } from 'dsh-invest-executor-session-projection';

const OPEN_ORDER_STATUSES = new Set(['intent', 'ack', 'partial', 'unknown']);

export interface BaselineState {
  readonly turns: readonly ExecutorTurnView[];
  readonly actions: ReadonlyMap<string, ActionFact>;
  readonly orders: ExecutorSessionSnapshot['orders'];
  readonly approvals: ExecutorSessionSnapshot['approvals'];
  readonly eventTimes: Readonly<Record<number, number>>;
}

function orderViewOf(order: ExecutorSessionSnapshot['orders'][string], time: number | undefined): OrderView {
  return {
    clientOrderId: order.clientOrderId,
    executorId: order.executorId ?? '',
    accountId: order.accountId ?? '',
    mode: order.mode ?? 'paper',
    status: order.status,
    qty: order.qty === undefined ? '' : String(order.qty),
    price: order.price === undefined ? '' : String(order.price),
    ...(order.filledQty === undefined || order.filledQty === 0 ? {} : { filledQty: String(order.filledQty) }),
    ...(order.venueOrderId === undefined && order.orderId === undefined
      ? {}
      : { venueOrderId: order.venueOrderId ?? order.orderId }),
    ...(order.instrument === undefined ? {} : { instrument: order.instrument }),
    ...(order.side === undefined ? {} : { side: order.side }),
    ...(order.orderType === undefined ? {} : { orderType: order.orderType }),
    ...(order.reduceOnly === undefined ? {} : { reduceOnly: order.reduceOnly }),
    ...(order.leverage === undefined ? {} : { leverage: order.leverage }),
    ...(order.source === undefined ? {} : { source: order.source }),
    ...(time === undefined ? {} : { time }),
  };
}

function openTurnOf(turns: readonly ExecutorTurnView[], actions: ReadonlyMap<string, ActionFact>, asOfSeq: number): ExecutorOpenTurnBaseline | null {
  const open = [...turns].reverse().find((turn) => turn.status === 'open');
  if (open === undefined) return null;
  const actionKeys = [...actions.values()]
    .filter((action) => action.seq >= open.turnSeq)
    .sort((left, right) => left.seq - right.seq)
    .map((action) => `action:${action.actionId}`);
  return {
    turn: open.turn,
    tickSeq: open.tickSeq,
    anchorSeq: open.anchorSeq,
    turnSeq: open.turnSeq,
    processStartSeq: open.turnSeq,
    stepKeys: [],
    actionKeys,
    lastSeq: asOfSeq,
  };
}

function openActionsOf(actions: ReadonlyMap<string, ActionFact>): ExecutorActionBaseline[] {
  return [...actions.values()]
    .filter((action) => action.result === undefined)
    .sort((left, right) => left.seq - right.seq)
    .map((action) => ({
      actionId: action.actionId,
      name: action.name,
      actor: action.actor,
      admission: action.admission,
      target: action.target,
      seq: action.seq,
      time: action.time,
    }));
}

function activeApprovalsOf(
  approvals: ExecutorSessionSnapshot['approvals'],
  actions: ReadonlyMap<string, ActionFact>,
): ApprovalView[] {
  return approvals
    .filter((approval) => approval.status === 'pending')
    .map((approval) => ({
      actionId: approval.actionId,
      target: actions.get(approval.actionId)?.target ?? { kind: 'compose' },
      remainingMs: 0,
      policy: approval.policyId,
      deadline: approval.dueAt,
    }));
}

/** 从检查点状态折出某一段的页首 baseline。 */
export function chatBaselineOf(state: BaselineState, asOfSeq: number): ExecutorChatBaseline {
  return {
    projectionAsOfSeq: asOfSeq,
    turns: state.turns,
    openTurn: openTurnOf(state.turns, state.actions, asOfSeq),
    openActions: openActionsOf(state.actions),
    openOrders: Object.values(state.orders)
      .filter((order) => OPEN_ORDER_STATUSES.has(order.status))
      .map((order) => orderViewOf(order, state.eventTimes[order.asOfSeq])),
    activeApprovals: activeApprovalsOf(state.approvals, state.actions),
  };
}

/** 冷折：直接从日志算一遍（没有检查点时的回退）。 */
export function buildExecutorChatBaseline(events: readonly ExecutorEvent[], asOfSeq: number): ExecutorChatBaseline {
  const prefix = events.filter((event) => event.seq <= asOfSeq);
  const snapshot = projectExecutorSession(prefix);
  return chatBaselineOf({
    turns: turnsOf(prefix),
    actions: actionFactsOf(prefix),
    orders: snapshot.orders,
    approvals: snapshot.approvals,
    eventTimes: Object.fromEntries(prefix.map((event) => [event.seq, event.at])),
  }, asOfSeq);
}
