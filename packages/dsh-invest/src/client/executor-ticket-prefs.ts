/**
 * 下单票据的标的记忆。
 *
 * 同一个执行会话可以从多个 agent session 打开；标的按 agent session（连同工作区、
 * 执行会话、执行器）分桶，切回来时恢复各自的选中项，不会把上一个会话选过的
 * 标的带进来。值只存结构化字段（venue / market / ticker），不从串里反解。
 *
 * @module dsh-invest/client/executor-ticket-prefs
 */

import type { TicketInstrumentRef } from './executor-instruments.ts';

const PREFIX = 'dsh-invest:executor-ticket-instrument:';
/** 隐私模式/localStorage 不可用时的同页后备。 */
const memory = new Map<string, TicketInstrumentRef>();

function keyOf(
  sessionId: string | undefined,
  workspace: string | undefined,
  executorSessionId: string,
  executorId: string,
): string {
  return `${PREFIX}${sessionId ?? ''}\u0000${workspace ?? ''}\u0000${executorSessionId}\u0000${executorId}`;
}

function refOf(value: unknown): TicketInstrumentRef | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  if (typeof row['venue'] !== 'string' || row['venue'].trim() === '') return undefined;
  if (typeof row['ticker'] !== 'string' || row['ticker'].trim() === '') return undefined;
  if (row['market'] !== undefined && typeof row['market'] !== 'string') return undefined;
  const market = typeof row['market'] === 'string' ? row['market'].trim() : '';
  return {
    venue: row['venue'].trim(),
    ...(market === '' ? {} : { market }),
    ticker: row['ticker'].trim(),
  };
}

/**
 * 读这个 agent session 上次为某个执行器选的标的。
 * @param sessionId - 当前 agent session id。
 * @param workspace - 当前工作区（执行会话存储按工作区分开）。
 * @param executorSessionId - 执行会话 id。
 * @param executorId - 执行器 id。
 * @returns 结构化标的；没记过或读不出来时 undefined。
 */
export function readTicketInstrument(
  sessionId: string | undefined,
  workspace: string | undefined,
  executorSessionId: string,
  executorId: string,
): TicketInstrumentRef | undefined {
  const key = keyOf(sessionId, workspace, executorSessionId, executorId);
  const cached = memory.get(key);
  if (cached !== undefined) return cached;
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (raw === null || raw === undefined) return undefined;
    const parsed = refOf(JSON.parse(raw));
    if (parsed !== undefined) memory.set(key, parsed);
    return parsed;
  } catch {
    return undefined;
  }
}

/**
 * 记住当前的标的。
 * @param sessionId - 当前 agent session id。
 * @param workspace - 当前工作区。
 * @param executorSessionId - 执行会话 id。
 * @param executorId - 执行器 id。
 * @param instrument - 结构化标的。
 */
export function rememberTicketInstrument(
  sessionId: string | undefined,
  workspace: string | undefined,
  executorSessionId: string,
  executorId: string,
  instrument: TicketInstrumentRef,
): void {
  const value = refOf(instrument);
  if (value === undefined) return;
  const key = keyOf(sessionId, workspace, executorSessionId, executorId);
  memory.set(key, value);
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // 隐私模式/配额：内存里记住，本页仍能恢复。
  }
}
