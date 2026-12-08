// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 会话作用域席位共享的会话与工作区解析。
 *
 * 席位同时可能来自不同宿主版本：新宿主直接给 `sessionId`，旧宿主只给
 * `useSession`；工作区的唯一真源是 `useSessions` 里的 `cwd`。
 *
 * @module dsh-invest/client/slot-session
 */

import { useMemo } from 'react';
import type {
  SessionSelectorLike,
  SessionSnapshotLike,
  SessionsSelectorLike,
  SessionsSnapshotLike,
} from './types.ts';

/** 会话作用域席位拿到的会话面。 */
export interface SessionSlotProps {
  readonly sessionId?: unknown;
  readonly useSession?: SessionSelectorLike;
  readonly useSessions?: SessionsSelectorLike;
}

/**
 * 把宿主给的值收窄成非空字符串。
 * @param value - 宿主值。
 * @returns 非空字符串或 undefined。
 */
export function sessionTextOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/**
 * 当前会话 id：席位直接值优先，选择器兜底。
 * @param props - 会话面。
 * @returns 非空会话 id。
 */
export function sessionIdOfSlot(props: Pick<SessionSlotProps, 'sessionId' | 'useSession'>): string | undefined {
  const direct = sessionTextOf(props.sessionId);
  if (direct !== undefined) return direct;
  if (typeof props.useSession !== 'function') return undefined;
  return sessionTextOf(props.useSession((snapshot: SessionSnapshotLike) => snapshot.sessionId));
}

/** 选择器定义在模块级：身份参与宿主的订阅比较，不能每次渲染新建。 */
function sessionCwdOf(snapshot: SessionsSnapshotLike, sessionId: string): unknown {
  return snapshot.byId?.[sessionId]?.cwd;
}

/**
 * 当前会话的工作区（`useSessions` 列表里该会话的 `cwd`）。
 * @param useSessions - 宿主选择器。
 * @param sessionId - 当前会话。
 * @returns 工作区绝对路径或 undefined。
 */
export function useSessionWorkspaceOfSlot(
  useSessions: SessionsSelectorLike | undefined,
  sessionId: string | undefined,
): string | undefined {
  const selector = useMemo(
    () => (snapshot: SessionsSnapshotLike) => (sessionId === undefined ? undefined : sessionCwdOf(snapshot, sessionId)),
    [sessionId],
  );
  if (typeof useSessions !== 'function') return undefined;
  return sessionTextOf(useSessions(selector));
}
