// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主 `sessions` 服务（客户端半）的只读切片：给「已连接的 agent session」补标题、状态与最近活动。
 *
 * 为什么需要它：执行会话的日志里只有 agent session 的 **id**；而标题挂在宿主的会话
 * 目录上，只能从客户端 `sessions.list` 读到。这一层把它收成一个模块级持有者，
 * 与 `navigation.ts` 同一手法 —— 服务是可选、可晚到、可被替换的，界面按「到了就用」
 * 降级，拿不到标题时只显示 id。
 *
 * 不发起任何请求：读的是宿主已经维护的快照，`useSyncExternalStore` 靠它的 subscribe。
 *
 * @module dsh-invest/client/session-directory
 */

import type { SessionsSnapshotLike } from './types.ts';

/** 一条 agent session 的展示信息；目录缺席时只有 id。 */
export interface AgentSessionInfo {
  readonly sessionId: string;
  readonly title?: string;
  readonly running?: boolean;
  readonly updatedAt?: number;
}

/** 宿主会话列表的最小结构面。 */
interface SessionListLike {
  getSnapshot(): SessionsSnapshotLike;
  subscribe?(listener: () => void): () => void;
}

interface SessionsFaceLike {
  readonly list?: SessionListLike;
}

let face: SessionsFaceLike | undefined;
let detachList: (() => void) | undefined;
const listeners = new Set<() => void>();
/** 最近一次读出的行；`useSyncExternalStore` 要求「没变就返回同一个引用」。 */
let cached: {
  readonly ids: string;
  readonly rows: readonly AgentSessionInfo[];
} | undefined;

function notify(): void {
  cached = undefined;
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // 一个页面抛错不该让同一会话里的其它页面停在旧标题上。
    }
  }
}

/** 只认「`list.getSnapshot` 是函数」；其余形状视为没有这个能力。 */
function faceOf(value: unknown): SessionsFaceLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const list = (value as { readonly list?: unknown }).list;
  if (typeof list !== 'object' || list === null) return undefined;
  if (typeof (list as { readonly getSnapshot?: unknown }).getSnapshot !== 'function') return undefined;
  return { list: list as SessionListLike };
}

function attach(next: SessionsFaceLike | undefined): void {
  if (face === next) return;
  detachList?.();
  detachList = undefined;
  face = next;
  const subscribe = next?.list?.subscribe;
  if (typeof subscribe === 'function') {
    try {
      detachList = subscribe.call(next!.list, notify);
    } catch {
      // 订阅不上只少一次实时刷新；下一次挂载/页面重读仍会拿到新标题。
      detachList = undefined;
    }
  }
  notify();
}

/**
 * 收下宿主 `sessions` 服务。
 * @param value - 注入到的服务值；`undefined` = 服务走了。
 * @returns 撤下这一份（只撤自己装的那个实例）。
 */
export function installSessionDirectory(value: unknown): () => void {
  const next = faceOf(value);
  attach(next);
  return () => {
    if (face === next) attach(undefined);
  };
}

/**
 * 订阅会话目录的变化。
 * @param listener - 宿主会话列表或服务本身变化时调用。
 * @returns 退订函数。
 */
export function subscribeAgentSessions(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 逐字段比对：宿主的快照对象可能每次都是新的，但内容没变就不该换引用。 */
function sameRows(left: readonly AgentSessionInfo[], right: readonly AgentSessionInfo[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (a.sessionId !== b.sessionId || a.title !== b.title || a.running !== b.running || a.updatedAt !== b.updatedAt) {
      return false;
    }
  }
  return true;
}

/**
 * 读这几条 agent session 的展示信息。
 *
 * 顺序跟着 `ids`（也就是 `link/agent-opened` 的顺序），调用方不必再排。
 * @param ids - agent session id。
 * @returns 与 `ids` 等长的行；目录缺席或某条读不到时只带 id。
 */
export function agentSessionInfos(ids: readonly string[]): readonly AgentSessionInfo[] {
  let source: SessionsSnapshotLike | undefined;
  try {
    source = face?.list?.getSnapshot();
  } catch {
    source = undefined;
  }
  const key = ids.join('\u0000');
  const rows = ids.map((sessionId): AgentSessionInfo => {
    const row = source?.byId?.[sessionId];
    const title = textOf(row?.displayTitle) ?? textOf(row?.title);
    return {
      sessionId,
      ...(title === undefined ? {} : { title }),
      ...(typeof row?.running === 'boolean' ? { running: row.running } : {}),
      ...(typeof row?.updatedAt === 'number' && Number.isFinite(row.updatedAt) ? { updatedAt: row.updatedAt } : {}),
    };
  });
  if (cached !== undefined && cached.ids === key && sameRows(cached.rows, rows)) return cached.rows;
  cached = { ids: key, rows };
  return rows;
}
