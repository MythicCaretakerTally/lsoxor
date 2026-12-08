// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 会话面板用的执行会话实时面。
 *
 * 列表来自 `dsh-invest:executor-sessions` 推送，首帧另发一次 HTTP 读保证
 * 旧宿主（没有这个 dataset）也能读到；主视图先读快照，再用 mux 的
 * `session-view` 增量流续上。两条路都只读，不写任何交易数据。
 *
 * @module dsh-invest/client/executor-session-live
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ExecutorSessionSummaryView, ExecutorSessionView } from 'dsh-invest-executor-api';
import { SESSION_LIST_DATASET_ID } from '../shared/invest/session.ts';
import type { InvestDataApi } from './data-api.ts';
import { executorSessionRowsOf } from './executor-session-binding.ts';
import {
  listExecutorSessions,
  readExecutorSessionView,
  subscribeExecutorSessionView,
  type ExecutorSessionListQuery,
  type ExecutorSessionStreamHandlers,
} from './executor-session-api.ts';

const EMPTY_ROWS: readonly ExecutorSessionSummaryView[] = [];

/** 列表视图的状态。 */
export interface ExecutorSessionListResult {
  readonly status: 'loading' | 'ready' | 'error';
  readonly rows: readonly ExecutorSessionSummaryView[];
  retry(): void;
}

/** 列表读取的依赖。 */
export type ExecutorSessionListReader = (
  query: ExecutorSessionListQuery,
) => Promise<readonly ExecutorSessionSummaryView[]>;

export interface ExecutorSessionListOptions {
  readonly data?: InvestDataApi;
  readonly sessionId?: string;
  readonly workspace?: string;
  /** 读取实现（测试注入）；缺省走 HTTP 列表。 */
  readonly list?: ExecutorSessionListReader;
}

function queryOf(sessionId: string | undefined, workspace: string | undefined): ExecutorSessionListQuery {
  return {
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(workspace === undefined ? {} : { workspace }),
  };
}

/**
 * 订阅执行会话列表。推送先到就覆盖 HTTP，晚到的 HTTP 结果不会盖回旧列表。
 * @param options - 数据面、会话身份与读取实现。
 * @returns 列表状态与重试入口。
 */
export function useExecutorSessionList(options: ExecutorSessionListOptions): ExecutorSessionListResult {
  const { data, sessionId, workspace } = options;
  const list = options.list ?? listExecutorSessions;
  const identity = `${sessionId ?? ''}\u0000${workspace ?? ''}`;
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<{
    identity: string;
    status: ExecutorSessionListResult['status'];
    rows: readonly ExecutorSessionSummaryView[];
  }>({
    identity,
    status: 'loading',
    rows: EMPTY_ROWS,
  });
  useEffect(() => {
    if (sessionId === undefined && workspace === undefined) {
      setState({ identity, status: 'loading', rows: EMPTY_ROWS });
      return undefined;
    }
    let alive = true;
    let framed = false;
    setState({ identity, status: 'loading', rows: EMPTY_ROWS });
    const applyPushed = (rows: readonly ExecutorSessionSummaryView[]): void => {
      if (!alive) return;
      framed = true;
      setState({ identity, status: 'ready', rows });
    };
    void list(queryOf(sessionId, workspace)).then(
      (rows) => {
        if (!alive || framed) return;
        setState({ identity, status: 'ready', rows });
      },
      () => {
        if (!alive || framed) return;
        setState((current) => (current.status === 'ready' && current.identity === identity
          ? current
          : { identity, status: 'error', rows: EMPTY_ROWS }));
      },
    );
    let off: (() => void) | undefined;
    if (data !== undefined) {
      try {
        off = data.subscribe(
          SESSION_LIST_DATASET_ID,
          workspace === undefined ? {} : { workspace },
          (frame) => {
            const rows = executorSessionRowsOf(frame.data);
            if (rows !== undefined) applyPushed(rows);
          },
        );
      } catch {
        // 推送只是加速层，HTTP 读还兜着。
      }
    }
    return () => {
      alive = false;
      off?.();
    };
  }, [data, identity, list, sessionId, workspace, nonce]);
  const retry = useCallback(() => { setNonce((value) => value + 1); }, []);
  return state.identity === identity
    ? { status: state.status, rows: state.rows, retry }
    : { status: 'loading', rows: EMPTY_ROWS, retry };
}

/** 执行会话主视图的状态。 */
export interface ExecutorSessionViewResult {
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly view?: ExecutorSessionView;
  /** 已有快照但增量流断开：数据仍可读，只是不再实时。 */
  readonly stale: boolean;
  retry(): void;
}

/** 主视图读取的依赖。 */
export type ExecutorSessionViewReader = (sessionId: string) => Promise<ExecutorSessionView>;

/** 主视图订阅的依赖。 */
export type ExecutorSessionViewSubscriber = (
  sessionId: string,
  fromSeq: number,
  handlers: ExecutorSessionStreamHandlers,
  workspace?: string,
) => () => void;

export interface ExecutorSessionViewOptions {
  readonly sessionId?: string;
  /** 会话所在工作区；标题尾部与正文都拿它来解析同样的执行会话栈。 */
  readonly workspace?: string;
  /** 读取实现（测试注入）；缺省走 HTTP 快照。 */
  readonly read?: ExecutorSessionViewReader;
  /** 订阅实现（测试注入）；缺省走 mux 端口。 */
  readonly subscribe?: ExecutorSessionViewSubscriber;
}

/**
 * 读一条执行会话的主视图并接上增量；取消订阅会随 id 变化或卸载停止。
 * @param options - 会话 id 与读取/订阅实现。
 * @returns 主视图、状态与重试入口。
 */
export function useExecutorSessionView(options: ExecutorSessionViewOptions): ExecutorSessionViewResult {
  const { sessionId, workspace } = options;
  const read = options.read ?? readExecutorSessionView;
  const subscribe = options.subscribe ?? subscribeExecutorSessionView;
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<{
    id: string | undefined;
    status: ExecutorSessionViewResult['status'];
    view?: ExecutorSessionView;
    stale: boolean;
  }>({
    id: undefined,
    status: 'idle',
    stale: false,
  });
  useEffect(() => {
    if (sessionId === undefined || sessionId === '') {
      setState({ id: sessionId, status: 'idle', stale: false });
      return undefined;
    }
    let alive = true;
    let stop: (() => void) | undefined;
    setState({ id: sessionId, status: 'loading', stale: false });
    const follow = (view: ExecutorSessionView): void => {
      if (view.asOfSeq === 0) return;
      try {
        stop = subscribe(sessionId, view.asOfSeq + 1, {
          onView: (next) => {
            if (alive) setState({ id: sessionId, status: 'ready', view: next, stale: false });
          },
          onPatch: (patch) => {
            if (!alive) return;
            setState((current) => current.id === sessionId && current.status === 'ready' && current.view !== undefined
              ? { id: sessionId, status: 'ready', view: { ...current.view, ...patch } as ExecutorSessionView, stale: current.stale }
              : current);
          },
          onError: () => {
            if (!alive) return;
            setState((current) => (current.id === sessionId && current.status === 'ready'
              ? { ...current, stale: true }
              : current));
          },
        }, workspace);
      } catch {
        if (alive) setState((current) => (current.id === sessionId && current.status === 'ready'
          ? { ...current, stale: true }
          : current));
      }
    };
    void read(sessionId).then(
      (view) => {
        if (!alive) return;
        setState({ id: sessionId, status: 'ready', view, stale: false });
        follow(view);
      },
      () => {
        if (alive) setState({ id: sessionId, status: 'error', stale: false });
      },
    );
    return () => {
      alive = false;
      stop?.();
    };
  }, [read, sessionId, subscribe, workspace, nonce]);
  const retry = useCallback(() => { setNonce((value) => value + 1); }, []);
  if (state.id !== sessionId) {
    return { status: sessionId === undefined ? 'idle' : 'loading', stale: false, retry };
  }
  return {
    status: state.status,
    ...(state.view === undefined ? {} : { view: state.view }),
    stale: state.stale,
    retry,
  };
}

/** 一组执行会话是否有持仓；用于会话面板决定交易区是否值得显示。 */
export interface ExecutorSessionPositionsOptions {
  readonly sessionIds: readonly string[];
  readonly workspace?: string;
  readonly read?: ExecutorSessionViewReader;
  readonly subscribe?: ExecutorSessionViewSubscriber;
}

/** 组内任一视图有持仓，以及所有视图是否都读到了空持仓。 */
export interface ExecutorSessionPositionsResult {
  readonly hasPositions: boolean;
  /** 所有视图都读到了；读取失败时保持 false，避免把未知当成空。 */
  readonly settled: boolean;
}

/**
 * 订阅一组执行会话的主视图，只汇总「有没有持仓」。
 *
 * 会话列表本身不带持仓，工作区里有会话不等于有内容；这里按 id 读一遍并
 * 接上增量，全部视图读到且都没有持仓时调用方才把这组当成空的。
 * @param options - 会话 id 组、工作区与读取/订阅实现。
 * @returns 是否有持仓、是否已确认全空。
 */
export function useExecutorSessionPositions(options: ExecutorSessionPositionsOptions): ExecutorSessionPositionsResult {
  const { workspace } = options;
  const read = options.read ?? readExecutorSessionView;
  const subscribe = options.subscribe ?? subscribeExecutorSessionView;
  const idsKey = [...new Set(options.sessionIds.filter((id) => id !== ''))].join('\u0000');
  const ids = useMemo(() => (idsKey === '' ? [] : idsKey.split('\u0000')), [idsKey]);
  const [records, setRecords] = useState<Readonly<Record<string, {
    readonly status: 'loading' | 'ready' | 'error';
    readonly positions: boolean;
  }>>>({});
  useEffect(() => {
    if (ids.length === 0) {
      setRecords({});
      return undefined;
    }
    let alive = true;
    const stops: Array<() => void> = [];
    const set = (id: string, status: 'loading' | 'ready' | 'error', positions: boolean): void => {
      if (!alive) return;
      setRecords((current) => {
        const previous = current[id];
        if (previous?.status === status && previous.positions === positions) return current;
        return { ...current, [id]: { status, positions } };
      });
    };
    setRecords((current) => {
      const next: Record<string, { readonly status: 'loading' | 'ready' | 'error'; readonly positions: boolean }> = {};
      for (const id of ids) next[id] = current[id] ?? { status: 'loading', positions: false };
      return next;
    });
    for (const id of ids) {
      set(id, 'loading', false);
      const follow = (view: ExecutorSessionView): void => {
        if (view.asOfSeq === 0) return;
        try {
          stops.push(subscribe(id, view.asOfSeq + 1, {
            onView: (next) => { set(id, 'ready', next.positions.length > 0); },
            onPatch: (patch) => {
              if (patch.positions === undefined) return;
              set(id, 'ready', patch.positions.length > 0);
            },
            onError: () => { /* 断流保留上一次快照 */ },
          }, workspace));
        } catch {
          // 没有 mux 时只有快照。
        }
      };
      void read(id).then(
        (view) => {
          if (!alive) return;
          set(id, 'ready', view.positions.length > 0);
          follow(view);
        },
        () => { set(id, 'error', false); },
      );
    }
    return () => {
      alive = false;
      for (const stop of stops) stop();
    };
    // ids 由 idsKey 派生，key 不变时复用上一轮的订阅。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, read, subscribe, workspace]);
  const current = ids.map((id) => records[id]);
  return {
    hasPositions: current.some((record) => record?.positions === true),
    settled: ids.length === 0 || current.every((record) => record?.status === 'ready'),
  };
}

