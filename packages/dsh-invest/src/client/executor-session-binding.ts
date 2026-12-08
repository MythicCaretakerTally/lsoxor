// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * agent session ↔ executor session 的绑定投影。
 *
 * 绑定的真源是执行会话日志里的 link 事件（`link/agent-opened` / `link/agent-closed`），
 * 列表面把它折成 `sessionIds`。这里只做「从列表里挑出当前 agent session 绑定的那一条」，
 * 不碰网络、不缓存 —— 头部入口与测试共用同一份判据。
 *
 * @module dsh-invest/client/executor-session-binding
 */

import type { ExecutorSessionSummaryView } from 'dsh-invest-executor-api';

/**
 * 从 dataset 帧里读出会话行。
 *
 * 形状不认时返回 `undefined`（保留上一份列表）；只丢没有 id 的行，不让一条坏行
 * 把整张列表变成空。
 * @param value - dataset 帧的 `data`。
 * @returns 会话摘要数组；不是数组时 undefined。
 */
export function executorSessionRowsOf(value: unknown): readonly ExecutorSessionSummaryView[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows: ExecutorSessionSummaryView[] = [];
  for (const row of value) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) continue;
    const id = (row as { executorSessionId?: unknown }).executorSessionId;
    if (typeof id !== 'string' || id === '') continue;
    rows.push(row as ExecutorSessionSummaryView);
  }
  return rows;
}

/**
 * 当前 agent session 绑定的执行会话，最近创建的在前。
 *
 * 「最近」按 `createdAt`：绑定是在执行会话出生时写进 header 的，所以创建时间就是
 * 绑定发生的顺序。同刻按 id 定序，避免两次调用顺序漂移。
 * @param rows - 会话摘要。
 * @param agentSessionId - 当前 agent session id。
 * @returns 绑定到它的会话；没有绑定或 id 为空时为空数组。
 */
export function boundExecutorSessionsOf(
  rows: readonly ExecutorSessionSummaryView[],
  agentSessionId: string | undefined,
): readonly ExecutorSessionSummaryView[] {
  const agent = agentSessionId?.trim() ?? '';
  if (agent === '') return [];
  return rows
    .filter((row) => row.sessionIds?.includes(agent) === true)
    .sort((left, right) => right.createdAt - left.createdAt
      || left.executorSessionId.localeCompare(right.executorSessionId));
}

/**
 * 头部入口要展示的那一条会话。
 * @param rows - 会话摘要。
 * @param agentSessionId - 当前 agent session id。
 * @returns 最近创建的绑定会话；没有时 undefined。
 */
export function boundExecutorSessionOf(
  rows: readonly ExecutorSessionSummaryView[],
  agentSessionId: string | undefined,
): ExecutorSessionSummaryView | undefined {
  return boundExecutorSessionsOf(rows, agentSessionId)[0];
}
