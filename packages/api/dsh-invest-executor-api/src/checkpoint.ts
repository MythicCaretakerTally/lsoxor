// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 读取侧的投影检查点：把「折到某个 seq 需要的全部状态」存成一份 JSON。
 *
 * 日志仍是权威；检查点只是 fold 的起点。live 会话在这里做保留窗口：常驻视图只需要
 * 未决项与最近一段历史，旧订单/成交/动作可以从日志重新查，不该无限占内存。
 */
import type { ExecutorEvent, ExecutorSessionHeader } from 'dsh-invest-executor-session-format';
import {
  projectExecutorSession,
  type ExecutorSessionSnapshot,
} from 'dsh-invest-executor-session-projection';
import { foldActionFact, type ActionFact } from './action-facts.ts';
import { EMPTY_SCHEDULER, foldScheduler, type SchedulerState } from './scheduler-facts.ts';
import type { ExecutorTurnView } from './view.ts';
import { turnsOf } from './turn-outline.ts';

/** 检查点里的状态版本；投影/裁剪口径变了就 +1。 */
/*
 * 4：成交投影保留执行器写入的报价币成交额；旧检查点缺失它，需从日志恢复。
 * 3：持仓/订单/成交的 instrument 从展示串改成结构化 { venue, ticker, market? }。
 * 2 的检查点里还是字符串，复用会让组合视图在 instrumentKeyOf 上炸；版本不匹配
 * 就回落到全量重放。
 */
export const PROJECTION_STATE_VERSION: number = 4;

const LIVE_ORDER_KEEP = 500;
const LIVE_FILL_KEEP = 500;
const LIVE_ACTION_KEEP = 500;
const LIVE_TURN_KEEP = 500;
const LIVE_INJECT_KEEP = 300;
const LIVE_RECONCILE_KEEP = 300;

const OPEN_ORDER = new Set(['intent', 'ack', 'partial', 'unknown']);

export interface ProjectionCheckpointState {
  readonly version: number;
  readonly snapshot: ExecutorSessionSnapshot;
  readonly turns: readonly ExecutorTurnView[];
  readonly cycleIndex: Readonly<Record<string, number>>;
  readonly nextTurn: number;
  readonly lastTick?: { readonly seq: number; readonly at: number };
  readonly actions: readonly ActionFact[];
  readonly scheduler: SchedulerState;
  readonly eventTimes: Readonly<Record<number, number>>;
}

export interface CheckpointFoldOptions {
  readonly purpose?: 'strategy' | 'live';
  /**
   * header 的出生名单。
   *
   * header 在事件之外，冷折（没有检查点）时折叠器看不到它；不给就会把
   * 「创建时就带着 agent」的会话读成 `link.none`（live 会话正是这样创建的）。
   * 之后由 `link/agent-closed` 事件覆盖。
   */
  readonly agents?: readonly string[];
}

/** header 的稳定摘要；不引 Node crypto，浏览器与 host 都能算。 */
export function headerDigest(header: ExecutorSessionHeader): string {
  const text = JSON.stringify(header);
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return `fnv1a64:${hash.toString(16)}`;
}

/** 空状态：从 seq 0 折起。 */
export function emptyCheckpointState(snapshot: ExecutorSessionSnapshot): ProjectionCheckpointState {
  return {
    version: PROJECTION_STATE_VERSION,
    snapshot,
    turns: [],
    cycleIndex: {},
    nextTurn: 1,
    actions: [],
    scheduler: EMPTY_SCHEDULER,
    eventTimes: {},
  };
}

/** 冷折。 */
export function checkpointStateOf(
  events: readonly ExecutorEvent[],
  options: CheckpointFoldOptions = {},
): ProjectionCheckpointState {
  const base = emptyCheckpointState(projectExecutorSession([], { agents: options.agents }));
  return foldCheckpoint(base, events, options);
}

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function foldTurns(
  state: ProjectionCheckpointState,
  events: readonly ExecutorEvent[],
): Pick<ProjectionCheckpointState, 'turns' | 'cycleIndex' | 'nextTurn' | 'lastTick'> {
  const turns = new Map<number, ExecutorTurnView>(state.turns.map((turn) => [turn.turn, turn]));
  const cycleIndex: Record<string, number> = { ...state.cycleIndex };
  let nextTurn = state.nextTurn;
  let lastTick = state.lastTick;
  for (const event of events) {
    if (event.type === 'scheduler/tick') {
      lastTick = { seq: event.seq, at: event.at };
      continue;
    }
    const data = objectOf(event.data);
    if (event.type === 'cycle/start') {
      const turn = nextTurn;
      nextTurn += 1;
      turns.set(turn, {
        turn,
        anchorSeq: lastTick?.seq ?? event.seq,
        turnSeq: event.seq,
        tickSeq: lastTick?.seq ?? null,
        time: lastTick?.at ?? event.at,
        status: 'open',
      });
      const cycleId = textOf(data?.['cycleId']);
      if (cycleId !== undefined) cycleIndex[cycleId] = turn;
      continue;
    }
    if (event.type === 'cycle/end') {
      const cycleId = textOf(data?.['cycleId']);
      const turnNo = cycleId === undefined ? undefined : cycleIndex[cycleId];
      if (turnNo === undefined) continue;
      const previous = turns.get(turnNo);
      if (previous === undefined) continue;
      const reason = textOf(data?.['reason']);
      const status = reason === 'error' || reason === 'failed'
        ? 'error'
        : reason === 'interrupted' || reason === 'aborted' ? 'interrupted' : 'closed';
      const counts = objectOf(data?.['counts']);
      const steps = typeof counts?.['steps'] === 'number' && Number.isFinite(counts['steps'])
        ? counts['steps']
        : undefined;
      turns.set(turnNo, {
        ...previous,
        endSeq: event.seq,
        endTime: event.at,
        status,
        ...(reason === undefined ? {} : { reason }),
        ...(steps === undefined ? {} : { steps }),
      });
      delete cycleIndex[cycleId!];
    }
  }
  return {
    turns: [...turns.values()].sort((left, right) => left.turn - right.turn),
    cycleIndex,
    nextTurn,
    ...(lastTick === undefined ? {} : { lastTick }),
  };
}

function foldActions(
  state: ProjectionCheckpointState,
  events: readonly ExecutorEvent[],
): Map<string, ActionFact> {
  let facts = new Map(state.actions.map((fact) => [fact.actionId, fact]));
  for (const event of events) facts = foldActionFact(facts, event) ?? facts;
  return facts;
}

function pruneTurns(
  turns: readonly ExecutorTurnView[],
  cycleIndex: Readonly<Record<string, number>>,
): Pick<ProjectionCheckpointState, 'turns' | 'cycleIndex'> {
  const open = turns.filter((turn) => turn.status === 'open');
  const recent = turns.slice(-LIVE_TURN_KEEP);
  const merged = new Map<number, ExecutorTurnView>();
  for (const turn of open) merged.set(turn.turn, turn);
  for (const turn of recent) merged.set(turn.turn, turn);
  const kept = new Set(merged.keys());
  const nextIndex: Record<string, number> = {};
  for (const [cycleId, turn] of Object.entries(cycleIndex)) {
    if (kept.has(turn)) nextIndex[cycleId] = turn;
  }
  return {
    turns: [...merged.values()].sort((left, right) => left.turn - right.turn),
    cycleIndex: nextIndex,
  };
}

function referencedTimes(
  snapshot: ExecutorSessionSnapshot,
  eventTimes: Readonly<Record<number, number>>,
): Record<number, number> {
  const referenced = new Set<number>();
  for (const order of Object.values(snapshot.orders)) referenced.add(order.asOfSeq);
  for (const fill of Object.values(snapshot.fills)) referenced.add(fill.asOfSeq);
  const kept: Record<number, number> = {};
  for (const seq of referenced) {
    const at = eventTimes[seq];
    if (at !== undefined) kept[seq] = at;
  }
  return kept;
}

function pruneSnapshot(
  snapshot: ExecutorSessionSnapshot,
): ExecutorSessionSnapshot {
  const orders = Object.values(snapshot.orders)
    .filter((order) => OPEN_ORDER.has(order.status))
    .concat(Object.values(snapshot.orders).slice(-LIVE_ORDER_KEEP))
    .filter((order, index, all) => all.findIndex((row) => row.clientOrderId === order.clientOrderId) === index);
  const fills = Object.values(snapshot.fills).slice(-LIVE_FILL_KEEP);
  const injects = snapshot.injects
    .filter((inject) => inject.status === 'prepared' || inject.status === 'sent')
    .concat(snapshot.injects.slice(-LIVE_INJECT_KEEP))
    .filter((inject, index, all) => all.findIndex((row) => row.injectionId === inject.injectionId) === index);
  const reconcile = snapshot.reconcile
    .filter((row) => row.status === 'drift' || row.outstanding === true)
    .concat(snapshot.reconcile.slice(-LIVE_RECONCILE_KEEP))
    .filter((row, index, all) => all.findIndex((item) => item.driftId === row.driftId) === index);
  const approvals = snapshot.approvals
    .filter((row) => row.status === 'pending')
    .concat(snapshot.approvals.slice(-LIVE_ACTION_KEEP))
    .filter((row, index, all) => all.findIndex((item) => item.approvalId === row.approvalId) === index);
  const subscriptions = snapshot.subscriptions
    .filter((row) => row.status === 'pending' || row.status === 'open')
    .concat(snapshot.subscriptions.slice(-LIVE_ACTION_KEEP))
    .filter((row, index, all) => all.findIndex((item) => item.actionId === row.actionId) === index);
  const orderMap = Object.fromEntries(orders.map((order) => [order.clientOrderId, order]));
  const fillMap = Object.fromEntries(fills.map((fill) => [fill.fillId, fill]));
  const attention = [
    ...approvals.filter((row) => row.status === 'pending').map((row) => ({
      kind: 'approval' as const, id: row.approvalId, since: row.requestedAt, actionId: row.actionId,
    })),
    ...reconcile.filter((row) => row.status === 'drift' || row.outstanding === true).map((row) => ({
      kind: 'drift' as const, id: row.driftId, since: row.at ?? 0,
    })),
    ...injects.filter((row) => row.status === 'failed').map((row) => ({
      kind: 'inject' as const, id: row.injectionId, since: row.preparedAt,
    })),
  ].sort((left, right) => left.since - right.since || left.id.localeCompare(right.id));
  return {
    ...snapshot,
    orders: orderMap,
    fills: fillMap,
    approvals,
    subscriptions,
    injects,
    reconcile,
    attention,
  };
}

/** 把一批事件折到检查点上。 */
export function foldCheckpoint(
  state: ProjectionCheckpointState,
  events: readonly ExecutorEvent[],
  options: CheckpointFoldOptions = {},
): ProjectionCheckpointState {
  const snapshot = projectExecutorSession(events, { initial: state.snapshot });
  const turns = foldTurns(state, events);
  const actions = foldActions(state, events);
  const scheduler = events.reduce((current, event) => foldScheduler(current, event), state.scheduler);
  const eventTimes: Record<number, number> = { ...state.eventTimes };
  for (const event of events) {
    if (event.type.startsWith('order/') || event.type === 'fill/fill') eventTimes[event.seq] = event.at;
  }
  if (options.purpose !== 'live') {
    return {
      ...state,
      version: PROJECTION_STATE_VERSION,
      snapshot,
      ...turns,
      actions: [...actions.values()].sort((left, right) => left.seq - right.seq),
      scheduler,
      eventTimes: referencedTimes(snapshot, eventTimes),
    };
  }
  const pruned = pruneSnapshot(snapshot);
  const prunedTurns = pruneTurns(turns.turns, turns.cycleIndex);
  const openActions = [...actions.values()].filter((action) => action.result === undefined);
  const recentActions = [...actions.values()].sort((left, right) => left.seq - right.seq).slice(-LIVE_ACTION_KEEP);
  const actionMap = new Map<string, ActionFact>();
  for (const action of [...openActions, ...recentActions]) actionMap.set(action.actionId, action);
  return {
    ...state,
    version: PROJECTION_STATE_VERSION,
    snapshot: pruned,
    ...turns,
    ...prunedTurns,
    actions: [...actionMap.values()].sort((left, right) => left.seq - right.seq),
    scheduler,
    eventTimes: referencedTimes(pruned, eventTimes),
  };
}

/** 从持久化记录里取出可用状态；版本不符时 undefined。 */
export function checkpointStateOfRecord(value: unknown): ProjectionCheckpointState | undefined {
  const record = objectOf(value);
  if (record === undefined || record['version'] !== PROJECTION_STATE_VERSION) return undefined;
  if (!('snapshot' in record) || !Array.isArray(record['turns']) || !Array.isArray(record['actions'])) return undefined;
  return record as unknown as ProjectionCheckpointState;
}
