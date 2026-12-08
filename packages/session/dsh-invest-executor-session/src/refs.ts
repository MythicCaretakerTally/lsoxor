// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type {
  ExecutorEvent,
  ExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';
import { SessionLifecycleError } from './errors.ts';

/**
 * 日志的因果索引：事件里出现过的 id 与已到达的最大 seq。
 *
 * `refs` 只允许回指更早的事实（spec §10.1 / I1）。索引按 append 顺序增量维护；
 * 读侧（open/恢复）用 `createEventIndex` 一次建好。
 */
export interface EventIndex {
  /** 已应用的最后一条事件的 seq；refs 的数值不能超过它。 */
  seq: number;
  /** 已出现过的业务 id（actionId / cycleId / clientOrderId / injectionId …）。 */
  readonly ids: Set<string>;
}

/** 被视为「定义了一个 id」的载荷键。只收这些键，避免把任意字符串塞进索引。 */
const ID_KEYS = [
  'actionId', 'cycleId', 'clientOrderId', 'fillId', 'injectionId', 'approvalId',
  'reconcileId', 'driftId', 'triggerId', 'fireId', 'subscriptionId', 'watchId',
] as const;

function dataOf(event: Pick<ExecutorEvent, 'data'>): Record<string, unknown> | undefined {
  const data = event.data;
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return undefined;
  return data as Record<string, unknown>;
}

/** 从一条事件里收集它定义的 id。 */
export function rememberEventIndex(
  index: EventIndex,
  event: Pick<ExecutorEvent, 'data'> & { readonly seq?: number },
): void {
  if (typeof event.seq === 'number') index.seq = Math.max(index.seq, event.seq);
  const data = dataOf(event);
  if (data === undefined) return;
  for (const key of ID_KEYS) {
    const value = data[key];
    if (typeof value === 'string' && value !== '') index.ids.add(value);
  }
}

/**
 * 建一个覆盖已有事件与 header 出生事实的索引。
 *
 * header 的 session/account/agent id 也是可回指的事实：`refs.account` 不需要
 * 在事件里再定义一次。
 */
export function createEventIndex(
  events: readonly ExecutorEvent[],
  header: ExecutorSessionHeader,
): EventIndex {
  const index: EventIndex = { seq: 0, ids: new Set<string>() };
  index.ids.add(header.sessionId);
  for (const account of header.accounts) index.ids.add(account.accountId);
  for (const agent of header.agents) index.ids.add(agent);
  if (header.strategy !== undefined) index.ids.add(header.strategy.strategyId);
  for (const event of events) rememberEventIndex(index, event);
  return index;
}

function dangling(detail: string): never {
  throw new SessionLifecycleError('dangling-ref', detail);
}

/**
 * 断言事件里的每个 ref 都指回更早的事实。
 *
 * - 数值 ref：`0 <= value <= index.seq`（未来 seq 与负数都拒绝）。
 * - 字符串 ref：必须出现过；`source` 是 kind+key 的自由文本，不是 id，豁免。
 */
export function assertEventRefs(
  index: EventIndex,
  event: Pick<ExecutorEvent, 'refs'> & { readonly seq?: number },
): void {
  const refs = event.refs;
  if (refs === undefined) return;
  for (const [key, value] of Object.entries(refs)) {
    if (key === 'source') continue;
    if (typeof value === 'number') {
      if (!Number.isSafeInteger(value) || value < 0 || value > index.seq) {
        dangling(`seq ${String(event.seq ?? 'pending')} refs.${key} is not an earlier seq`);
      }
      continue;
    }
    if (!index.ids.has(value)) {
      dangling(`seq ${String(event.seq ?? 'pending')} refs.${key} names an id that has not appeared`);
    }
  }
}
