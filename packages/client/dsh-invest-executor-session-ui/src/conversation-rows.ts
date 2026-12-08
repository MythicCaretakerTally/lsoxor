// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { formatChatClock } from './chat-clock.ts';
import { type Translate } from './i18n.ts';
import type { ActivityEventView, ExecutorSessionView, ExecutorTurnView } from 'dsh-invest-executor-api';
import type { ExecutorChatNode, ExecutorConversationSnapshot } from './conversation-core/index.ts';
import { buildChatRows, type ChatRow } from './chat-row-model.ts';

export interface ChatRowOfNodeOptions {
  readonly node: ExecutorChatNode;
  readonly view: ExecutorSessionView;
  readonly t: Translate;
  readonly selectedAccountIds: readonly string[];
  readonly turns: readonly ExecutorTurnView[];
}

/**
 * 空轮次：观察型 bar tick 只做了行情快照，没有动作、没有成交、没有审批。
 * 这类轮次留在轨迹里（审计），但不进对话——否则多标的会话每分钟都会多出
 * 一条「行情推送 / 已完成」的轮次头。
 */
export function isEmptyTurn(turn: ExecutorTurnView): boolean {
  if (turn.status !== 'closed') return false;
  if (turn.reason !== 'heartbeat' && turn.reason !== 'completed') return false;
  // 没有 steps 的旧视图/测试替身无法判断空不空，按非空处理，不误删。
  return turn.steps !== undefined && turn.steps <= 1;
}

/**
 * One Node → one ChatRow. This is the only place a Node's lifecycle events become
 * a row, so the fold model and the NodeKind renderers always agree on what a Node
 * says.
 *
 * A Node merges its whole lifecycle (`step/start`+`step/end`, `reconcile/started`
 * … `reconcile/failed`, every `account/snapshot`), so the row must come from the
 * **last** event that still yields a row. Taking the first one showed a finished
 * step as running and a failed reconcile as "in progress".
 */
export function chatRowOfNode(options: ChatRowOfNodeOptions): ChatRow | undefined {
  const { node, view, t, selectedAccountIds, turns } = options;
  if (node.projection?.kind === 'session') {
    return unkeyedRows(view, t, selectedAccountIds).find((row) => row.id === 'session-status');
  }
  if (node.projection?.kind === 'approval') {
    const actionId = node.projection.approval.actionId;
    return unkeyedRows(view, t, selectedAccountIds).find((row) => row.kind === 'approval' && row.actionId === actionId);
  }
  // 账户投影是账本卡，不是对话行；它们只喂 KPI/持仓页。
  if (node.projection?.kind === 'account') return undefined;
  if (node.events.length === 0) return undefined;
  if (node.kind === 'clock-tick' || node.kind === 'turn-process') {
    const turn = turns.find((entry) => entry.anchorSeq === node.anchorSeq);
    if (turn !== undefined && isEmptyTurn(turn)) return undefined;
  }

  const built = buildChatRows(view, t, selectedAccountIds, node.events);
  const candidate = node.kind === 'turn-process'
    ? built.find((row) => row.kind === 'turn')
    : node.kind === 'clock-tick'
      ? built.find((row) => row.kind === 'system')
      : lastOf(built.filter((row) => row.kind !== 'approval' && row.kind !== 'turn' && row.id !== 'session-status'));
  if (candidate === undefined) return undefined;

  let row: ChatRow = { ...candidate, ...(node.turn === undefined ? {} : { turnKey: String(node.turn) }) };
  /*
   * 曾经作为异常卡出现过的差异，结算后仍是那张卡：状态变成已处理、动作消失。
   * 自动采纳/忽略的差异从未成卡，继续留在系统过程里，不要凭空冒出一张卡。
   */
  if (node.kind === 'reconcile' && node.events.at(-1)?.type === 'reconcile/resolved'
    && row.kind === 'system' && wasAttentionDrift(node)) {
    row = { ...row, kind: 'reconcile', priority: 'high', tone: 'ok', service: false };
  }
  if (node.kind === 'clock-tick') {
    const turn = turns.find((entry) => entry.anchorSeq === node.anchorSeq);
    if (turn !== undefined) {
      row = {
        ...row,
        id: `turn-header:${turn.turn}`,
        kind: 'turn',
        title: t('executor.chat.turn.start', { turn: turn.turn }),
        turnKey: String(turn.turn),
        turnHeader: true,
        turnHeaderStatus: turn.status === 'open' ? t('executor.chat.turnNav.open')
          : turn.status === 'error' ? t('executor.chat.turnNav.failed') : t('executor.chat.turnNav.closed'),
        meta: [
          formatChatClock(turn.time, t),
          turn.tickSeq === null ? '' : `#${String(turn.tickSeq)}`,
        ].filter((value) => value !== ''),
      };
    }
  }
  return row;
}

function lastOf(rows: readonly ChatRow[]): ChatRow | undefined {
  return rows.length === 0 ? undefined : rows[rows.length - 1];
}

/** 这条差异是否曾经需要人/Agent 处理（因此画成过异常卡）。 */
function wasAttentionDrift(node: ExecutorChatNode): boolean {
  return node.events.some((event) => {
    if (event.type !== 'reconcile/drift') return false;
    const data = event.data;
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return false;
    const decision = (data as Record<string, unknown>)['decision'];
    return decision !== 'adopt' && decision !== 'ignore';
  });
}

/** Rows owned by the session projection rather than by one activity Node. */
function unkeyedRows(
  view: ExecutorSessionView,
  t: Translate,
  selectedAccountIds: readonly string[],
): readonly ChatRow[] {
  return buildChatRows(view, t, selectedAccountIds, [])
    .filter((row) => row.kind === 'approval' || row.id === 'session-status');
}

export function buildConversationRowSet(options: {
  readonly view: ExecutorSessionView;
  readonly t: Translate;
  readonly selectedAccountIds: readonly string[];
  readonly activity: readonly ActivityEventView[];
  readonly conversation: ExecutorConversationSnapshot;
}): { readonly rows: readonly ChatRow[]; readonly nodeRows: Map<string, ChatRow>; readonly rowNodeKey: Map<string, string> } {
  const { view, t, selectedAccountIds, conversation } = options;
  const nodeRows = new Map<string, ChatRow>();
  const rowNodeKey = new Map<string, string>();
  const rows: ChatRow[] = [];
  /* 订单节点已经承载了成交（卡里有 filled 进度）；同一笔的 fill 节点不再单独出卡。 */
  const orderKeys = new Set([...conversation.nodes.values()]
    .filter((node) => node.kind === 'order')
    .map((node) => node.key.slice('order:'.length)));
  const actionIds = new Set([...conversation.nodes.values()]
    .filter((node) => node.kind === 'action' && node.data.kind === 'action' && node.data.actionId !== undefined)
    .map((node) => (node.data as { readonly actionId?: string }).actionId));
  for (const node of conversation.nodes.values()) {
    /* 风控裁决已经画进决策卡；同 actionId 的 activity approval 节点不再单独占一行。 */
    if (node.kind === 'approval' && node.source === 'activity' && node.events[0] !== undefined) {
      const payload = node.events[0].data;
      const actionId = payload !== null && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)['actionId']
        : undefined;
      const verdict = payload !== null && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)['verdict']
        : undefined;
      /* 风控拒绝/提醒已画进决策卡；ask 没有独立块，保留它自己的「转人工审批」行。 */
      if (typeof actionId === 'string' && actionIds.has(actionId)
        && (verdict === 'deny' || verdict === 'reject' || verdict === 'block' || verdict === 'warn')) continue;
    }
    if (node.kind === 'fill' && node.events[0] !== undefined) {
      const data = node.events[0].data;
      const orderId = data !== null && typeof data === 'object' && !Array.isArray(data)
        ? (data as Record<string, unknown>)['orderId']
        : undefined;
      if (typeof orderId === 'string' && orderKeys.has(orderId)) continue;
    }
    const row = chatRowOfNode({ node, view, t, selectedAccountIds, turns: conversation.turns });
    if (row === undefined) continue;
    nodeRows.set(node.key, row);
    rowNodeKey.set(row.id, node.key);
    rows.push(row);
  }
  // 没有 Node owner 的行只有 session 状态与审批；有 Node 的同一份事实不再重复画。
  const covered = new Set(nodeRows.keys());
  const hasSession = [...covered].some((key) => key.startsWith('session:'));
  for (const row of unkeyedRows(view, t, selectedAccountIds)) {
    if (row.id === 'session-status' && hasSession) continue;
    /* 只有投影审批节点才是审批线程的 owner；activity 的 risk/assess 也占 approval:* key。 */
    if (row.actionId !== undefined && conversation.nodes.get(`approval:${row.actionId}`)?.source === 'projection') continue;
    rows.push(row);
  }
  rows.sort((left, right) => left.time - right.time || left.id.localeCompare(right.id));
  return { rows, nodeRows, rowNodeKey };
}
