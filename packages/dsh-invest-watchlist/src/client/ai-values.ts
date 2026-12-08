// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * AI 值的客户端 store:IndexedDB 先画、宿主覆盖、可见时 10s 轮询、单列刷新。
 *
 * 一个表面一份;同页的另一个表面各自拉一次,值在 10s 内收敛。刷新只允许手动触发,
 * 轮询只读宿主快照,不产生模型调用。
 *
 * @module dsh-invest-watchlist/client/ai-values
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { aiCellKey, type AiGroupSnapshot } from '../shared/ai.ts';
import type { AiApi } from './ai.ts';
import { readAiCache, writeAiCache } from './ai-cache.ts';

/** 轮询间隔。 */
const POLL_MS = 10_000;

/**
 * 这份快照值不值得写进首屏缓存。
 *
 * 宿主库临时读失败会回一个 `savedAt:0, values:[], runs:[]` 的空快照;网络抖动
 * 或代理错误也可能给出形状正确但内容为空的 200。空快照不能拿来覆盖手里已经
 * 有值的缓存 —— 缓存就是给「下一次打开/断网」用的,被一次抖动清掉就白做了。
 * 只要有一格成功值、或带旧值的失败格、或一次非 error 的运行,就算可用。
 */
function cacheable(snapshot: AiGroupSnapshot): boolean {
  const hasValue = snapshot.values.some((value) => value.status === 'ok'
    || value.num !== undefined
    || (value.text !== undefined && value.text !== ''));
  const hasRun = snapshot.runs.some((run) => run.status !== 'error');
  return hasValue || hasRun;
}

/** 一次刷新的返回。 */
export interface AiRefreshOutcome {
  readonly ok: boolean;
  readonly error?: string;
  readonly calls?: number;
}

/** 批量刷新进度。 */
export interface AiRefreshProgress {
  readonly done: number;
  readonly total: number;
  readonly calls: number;
}

/** hook 的输入。 */
export interface AiValuesOptions {
  readonly api: AiApi | undefined;
  readonly scopeKey: string;
  readonly groupId: string | undefined;
  /** 当前分组有 AI 列且表格可见时才轮询。 */
  readonly active: boolean;
  readonly locale: 'zh' | 'en';
}

/** hook 的返回。 */
export interface AiValues {
  readonly snapshot: AiGroupSnapshot | undefined;
  readonly refreshing: ReadonlySet<string>;
  /** 正在刷新的单行;键是 {@link aiCellKey}。 */
  readonly refreshingCells: ReadonlySet<string>;
  readonly errors: ReadonlyMap<string, string>;
  readonly error: string | undefined;
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  refresh(columnId: string): Promise<AiRefreshOutcome>;
  refreshCell(columnId: string, membershipId: string): Promise<AiRefreshOutcome>;
  refreshAll(
    columnIds: readonly string[],
    onProgress?: (progress: AiRefreshProgress) => void,
  ): Promise<{ refreshed: number; failed: number }>;
  cancelAll(): void;
  forget(columnId: string): void;
}

/**
 * 订阅一个分组的 AI 值。
 * @param options - API、作用域、分组与可见性。
 * @returns 值、刷新入口与状态。
 */
export function useAiValues(options: AiValuesOptions): AiValues {
  const { api, scopeKey, groupId, active, locale } = options;
  const [snapshot, setSnapshot] = useState<AiGroupSnapshot | undefined>(undefined);
  const [refreshing, setRefreshing] = useState<ReadonlySet<string>>(() => new Set());
  const [refreshingCells, setRefreshingCells] = useState<ReadonlySet<string>>(() => new Set());
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [error, setError] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const current = useRef({ api, scopeKey, groupId, locale });
  current.current = { api, scopeKey, groupId, locale };
  const cancel = useRef(false);
  const inFlight = useRef(new Set<string>());
  const inFlightCells = useRef(new Set<string>());
  const snapshotRef = useRef<AiGroupSnapshot | undefined>(undefined);
  /** `/ai/values` 的请求序号:只让最后一次请求写回,晚到的旧响应直接丢掉。 */
  const loadSeq = useRef(0);

  const applySnapshot = useCallback((next: AiGroupSnapshot): void => {
    const previous = snapshotRef.current;
    if (previous !== undefined) {
      // 晚到的旧快照(例如先发的轮询后回)不能把新值退回去。
      if (next.savedAt < previous.savedAt) return;
      // 空快照不覆盖有值的快照:宿主库临时读失败时正是这个形状。
      if (next.values.length === 0 && next.runs.length === 0 && previous.values.length > 0) return;
    }
    snapshotRef.current = next;
    setSnapshot(next);
    const { scopeKey: scope, groupId: group } = current.current;
    if (group !== undefined && cacheable(next)) void writeAiCache(scope, group, next);
  }, []);

  const refreshCell = useCallback(async (columnId: string, membershipId: string): Promise<AiRefreshOutcome> => {
    const { api: target, groupId: group, locale: language } = current.current;
    if (target === undefined || group === undefined) return { ok: false, error: 'unavailable' };
    const key = aiCellKey(columnId, membershipId);
    if (inFlight.current.has(columnId) || inFlightCells.current.has(key)) return { ok: false, error: 'busy' };
    // 刷新开始后,在途的轮询结果就算回来也不再是权威。
    loadSeq.current += 1;
    inFlightCells.current.add(key);
    setRefreshingCells((previous) => new Set(previous).add(key));
    try {
      const result = await target.refresh(group, columnId, language, membershipId);
      if (result.ok) {
        if (current.current.groupId === group) applySnapshot(result.result.snapshot);
        return { ok: true, calls: result.result.calls };
      }
      return { ok: false, error: result.message };
    } finally {
      inFlightCells.current.delete(key);
      setRefreshingCells((previous) => {
        const next = new Set(previous);
        next.delete(key);
        return next;
      });
    }
  }, [applySnapshot]);

  const load = useCallback(async (quiet: boolean): Promise<void> => {
    const { api: target, groupId: group } = current.current;
    if (target === undefined || group === undefined) return;
    const seq = ++loadSeq.current;
    if (!quiet) setStatus('loading');
    const result = await target.values(group);
    if (seq !== loadSeq.current || current.current.groupId !== group) return;
    if (result.ok) {
      applySnapshot(result.snapshot);
      setError(undefined);
      setStatus('ready');
    } else {
      if (current.current.groupId !== group) return;
      setError(result.message);
      setStatus((previous) => previous === 'ready' ? 'ready' : 'error');
    }
  }, []);

  useEffect(() => {
    snapshotRef.current = undefined;
    setSnapshot(undefined);
    setErrors(new Map());
    setError(undefined);
    setStatus('idle');
    if (groupId === undefined) return undefined;
    // 上一组的在途读取不能写进这一组。
    loadSeq.current += 1;
    let alive = true;
    void (async () => {
      const cached = await readAiCache(scopeKey, groupId);
      /*
       * 首屏缓存只在宿主值还没到时兜底。IndexedDB 读可能比 `/ai/values` 慢;
       * 如果宿主已经先回了一份有值的快照,这里再用旧缓存盖回去,用户会看到
       * 一帧旧值(甚至旧列)。但宿主先回的是一个空/全失败快照(库临时读失败、
       * 代理回了一个 200 空壳)时,缓存里的值比它有用,应当补上。
       */
      if (!alive || cached === undefined) return;
      const current = snapshotRef.current;
      if (current === undefined || (!cacheable(current) && cacheable(cached))) {
        snapshotRef.current = cached;
        setSnapshot(cached);
      }
    })();
    void load(false);
    return () => { alive = false; };
  }, [scopeKey, groupId, load]);

  useEffect(() => {
    if (!active || groupId === undefined) return undefined;
    const timer = setInterval(() => { void load(true); }, POLL_MS);
    return () => clearInterval(timer);
  }, [active, groupId, load]);

  const refresh = useCallback(async (columnId: string): Promise<AiRefreshOutcome> => {
    const { api: target, groupId: group, locale: language } = current.current;
    if (target === undefined || group === undefined) return { ok: false, error: 'unavailable' };
    const cellBusy = [...inFlightCells.current].some((key) => key.startsWith(`${columnId}\u0000`));
    if (inFlight.current.has(columnId) || cellBusy) return { ok: false, error: 'busy' };
    loadSeq.current += 1;
    inFlight.current.add(columnId);
    setRefreshing((previous) => new Set(previous).add(columnId));
    setErrors((previous) => {
      const next = new Map(previous);
      next.delete(columnId);
      return next;
    });
    try {
      const result = await target.refresh(group, columnId, language);
      if (result.ok) {
        if (current.current.groupId === group) applySnapshot(result.result.snapshot);
        return { ok: true, calls: result.result.calls };
      }
      setErrors((previous) => new Map(previous).set(columnId, result.message));
      return { ok: false, error: result.message };
    } finally {
      inFlight.current.delete(columnId);
      setRefreshing((previous) => {
        const next = new Set(previous);
        next.delete(columnId);
        return next;
      });
    }
  }, []);

  const refreshAll = useCallback(async (
    columnIds: readonly string[],
    onProgress?: (progress: AiRefreshProgress) => void,
  ): Promise<{ refreshed: number; failed: number }> => {
    cancel.current = false;
    let refreshed = 0;
    let failed = 0;
    let calls = 0;
    for (const [index, columnId] of columnIds.entries()) {
      if (cancel.current) break;
      const outcome = await refresh(columnId);
      calls += outcome.calls ?? 0;
      if (outcome.ok) refreshed += 1;
      else failed += 1;
      onProgress?.({ done: index + 1, total: columnIds.length, calls });
    }
    return { refreshed, failed };
  }, [refresh]);

  const cancelAll = useCallback((): void => { cancel.current = true; }, []);

  const forget = useCallback((columnId: string): void => {
    const previous = snapshotRef.current;
    if (previous === undefined) return;
    applySnapshot({
      ...previous,
      stale: previous.stale.filter((id) => id !== columnId),
      values: previous.values.filter((value) => value.columnId !== columnId),
      runs: previous.runs.filter((run) => run.columnId !== columnId),
    });
  }, [applySnapshot]);

  return useMemo(() => ({
    snapshot,
    refreshing,
    refreshingCells,
    errors,
    error,
    status,
    refresh,
    refreshCell,
    refreshAll,
    cancelAll,
    forget,
  }), [snapshot, refreshing, refreshingCells, errors, error, status, refresh, refreshCell, refreshAll, cancelAll, forget]);
}
