// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主会话目录的只读镜像：只为给投递目标显示标题。
 *
 * 在线/归档状态来自宿主的 `/agent-sessions`（见 `components/session-targets.tsx`）；
 * 这里只读 `ctx.sessions.list` 的标题投影，读不到时按会话 id 显示。
 *
 * @module dsh-invest-schedule/client/session-catalog
 */

import type { SessionsFace } from './types.ts';

/** 一行会话摘要。 */
export interface SessionSummaryLike {
  readonly displayTitle?: string;
  readonly title?: string;
  readonly parentId?: string;
  readonly origin?: string;
  readonly running?: boolean;
}

/** 目录快照。 */
export interface SessionCatalogSnapshot {
  readonly byId: Readonly<Record<string, SessionSummaryLike>>;
}

/** 目录持有者；会话服务可能晚到。 */
export interface SessionCatalog {
  subscribe(listener: () => void): () => void;
  getSnapshot(): SessionCatalogSnapshot;
  attach(face: SessionsFace | undefined): () => void;
}

/** 空目录。 */
const EMPTY: SessionCatalogSnapshot = { byId: {} };

/** 造一个目录镜像。 */
export function createSessionCatalog(): SessionCatalog {
  let state: SessionCatalogSnapshot = EMPTY;
  let unsubscribe: (() => void) | undefined;
  const listeners = new Set<() => void>();

  const publish = (byId: Readonly<Record<string, SessionSummaryLike>>): void => {
    if (state.byId === byId) return;
    state = { byId };
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        /* 订阅者抛错不打断其它订阅者 */
      }
    }
  };

  const sync = (face: SessionsFace): void => {
    try {
      const snapshot = face.list?.getSnapshot?.();
      const byId = snapshot?.byId;
      publish(byId !== null && typeof byId === 'object' ? byId : {});
    } catch {
      publish({});
    }
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => state,
    attach(face) {
      unsubscribe?.();
      unsubscribe = undefined;
      if (face === undefined) {
        publish({});
        return () => { /* 没有挂载 */ };
      }
      sync(face);
      try {
        unsubscribe = face.list?.subscribe?.(() => { sync(face); });
      } catch {
        unsubscribe = undefined;
      }
      return () => {
        unsubscribe?.();
        unsubscribe = undefined;
        publish({});
      };
    },
  };
}

/** 会话标题；读不到时用 id。 */
export function sessionTitleOf(snapshot: SessionCatalogSnapshot, id: string): string {
  const row = snapshot.byId[id];
  return row?.displayTitle ?? row?.title ?? id;
}
