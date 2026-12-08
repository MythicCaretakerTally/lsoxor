// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 执行器清单的游标分页。
 *
 * `/trading/executors` 在本机是 200+ 行（还能随插件增长），一次拉全量会让「模拟交易」
 * 管理页的首帧和滚动都变重。这里按 `cursor` + `hasNext` 一页一页拿：
 *  - 首屏只拿一页；
 *  - 拿到 `hasNext` 后**空闲预取下一页**，滚到底时直接合并；
 *  - 过滤器/页大小变化时重置；旧请求的结果按 generation 丢掉。
 *
 * 旧 host 没有分页字段时，`fetchPage` 会退回全量并给 `hasNext:false`，这里自然退化。
 *
 * @module dsh-invest/client/executor-pager
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ExecutorInfo, ExecutorPageInfo, ExecutorPageOptions } from './trading-api.ts';

/** 取一页；调用方负责把旧 host 的 `listExecutors()` 包成 {@link ExecutorPageInfo}。 */
export type ExecutorPageFetcher = (options: ExecutorPageOptions) => Promise<ExecutorPageInfo>;

/** 分页参数；改任何一项都会从第一页重新开始。 */
export interface ExecutorPagerOptions {
  readonly enabled?: boolean;
  readonly pageSize?: number;
  readonly mode?: string;
  readonly venue?: string;
  readonly marketType?: string;
  readonly q?: string;
  /**
   * 把清单一路拉完(空闲时连续取下一页),供「无限加载」的列表用。
   *
   * 默认关:管理页那种一堆截图/滚动重排的界面只在需要时取一页。开启时跳过单页预取,
   * 由同一条空闲调度直接驱动 `loadMore`。
   */
  readonly autoLoad?: boolean;
}

/** 分页状态与动作。 */
export interface ExecutorPager {
  readonly executors: readonly ExecutorInfo[];
  readonly hasNext: boolean;
  readonly loading: boolean;
  readonly error: string | undefined;
  /** 滚到底时调用；有预取页就直接消费，不再发请求。 */
  loadMore(): void;
  /** 丢弃所有页，从第一页重读。 */
  refresh(): void;
}

/** 自动加载最多翻多少页:挡住坏游标导致的无限翻页(40 行/页 → 4000 行)。 */
const AUTO_MAX_PAGES = 100;

/** 按 id 合并两页；顺序保持服务端顺序，重复 id 以后到的为准。 */
function mergeExecutors(current: readonly ExecutorInfo[], next: readonly ExecutorInfo[]): readonly ExecutorInfo[] {
  if (next.length === 0) return current;
  const seen = new Set(next.map((executor) => executor.id));
  return [...current.filter((executor) => !seen.has(executor.id)), ...next];
}

/**
 * 执行器游标分页。
 * @param fetchPage - 取一页；应当用 `useCallback` 固定引用，否则每次渲染都会重读。
 * @param options - 是否启用、页大小与过滤条件。
 * @returns 当前已加载的执行器与加载动作。
 */
export function useExecutorPager(fetchPage: ExecutorPageFetcher, options: ExecutorPagerOptions = {}): ExecutorPager {
  const enabled = options.enabled ?? true;
  const pageSize = Math.max(1, Math.min(200, options.pageSize ?? 40));
  const { mode, venue, marketType, q } = options;
  const [executors, setExecutors] = useState<readonly ExecutorInfo[]>([]);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  /** 下一页的游标；`undefined` 表示还没拿到/已到底。 */
  const cursor = useRef<string | undefined>(undefined);
  /** 在途请求的代数；重置/卸载后旧结果直接丢。 */
  const generation = useRef(0);
  const inFlight = useRef(false);
  /** 预取页：游标 + promise + 结果。 */
  const prefetched = useRef<{ cursor: string; promise: Promise<ExecutorPageInfo> } | null>(null);
  const idleTimer = useRef<number | undefined>(undefined);
  const autoLoadRef = useRef(options.autoLoad === true);
  autoLoadRef.current = options.autoLoad === true;
  /** 自动加载已经翻了多少页;刷新/过滤变化时清零。 */
  const autoPages = useRef(0);
  /** 最新一次 `loadMore`(定义在后面,调度器按引用调用)。 */
  const loadMoreRef = useRef<() => void>(() => { /* 首次渲染前是空操作 */ });

  const cancelIdle = useCallback((): void => {
    if (idleTimer.current !== undefined) {
      window.clearTimeout(idleTimer.current);
      idleTimer.current = undefined;
    }
  }, []);

  const applyPage = useCallback((page: ExecutorPageInfo, append: boolean): void => {
    setExecutors((current) => (append ? mergeExecutors(current, page.executors) : page.executors));
    setHasNext(page.hasNext && page.nextCursor !== undefined);
    cursor.current = page.nextCursor;
  }, []);

  /** 空闲预取下一页：不阻塞首屏，也不改变 `loading`。 */
  const prefetchNext = useCallback((generationAtStart: number): void => {
    if (!enabled || cursor.current === undefined || prefetched.current !== null) return;
    const nextCursor = cursor.current;
    const run = (): void => {
      idleTimer.current = undefined;
      if (generation.current !== generationAtStart || cursor.current !== nextCursor || prefetched.current !== null) return;
      const promise = fetchPage({ cursor: nextCursor, limit: pageSize, ...(mode === undefined ? {} : { mode }), ...(venue === undefined ? {} : { venue }), ...(marketType === undefined ? {} : { marketType }), ...(q === undefined ? {} : { q }) });
      prefetched.current = { cursor: nextCursor, promise };
      // 预取失败不改变 UI；`loadMore` 会重新发。
      promise.catch(() => { if (prefetched.current?.promise === promise) prefetched.current = null; });
    };
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(run, { timeout: 600 });
      idleTimer.current = handle as unknown as number;
    } else {
      idleTimer.current = window.setTimeout(run, 200);
    }
  }, [enabled, fetchPage, pageSize, mode, venue, marketType, q]);

  /** 一页落地之后:自动加载就排下一页,否则预取下一页。 */
  const afterPage = useCallback((page: ExecutorPageInfo, generationAtStart: number): void => {
    if (!page.hasNext || page.nextCursor === undefined) return;
    if (!autoLoadRef.current) {
      prefetchNext(generationAtStart);
      return;
    }
    if (autoPages.current >= AUTO_MAX_PAGES) return;
    autoPages.current += 1;
    cancelIdle();
    const run = (): void => {
      idleTimer.current = undefined;
      loadMoreRef.current();
    };
    if (typeof window.requestIdleCallback === 'function') {
      idleTimer.current = window.requestIdleCallback(run, { timeout: 600 }) as unknown as number;
    } else {
      idleTimer.current = window.setTimeout(run, 120);
    }
  }, [cancelIdle, prefetchNext]);

  const requestPage = useCallback(async (append: boolean): Promise<void> => {
    if (!enabled || inFlight.current) return;
    inFlight.current = true;
    const generationAtStart = generation.current;
    setLoading(true);
    setError(undefined);
    try {
      const page = await fetchPage({
        ...(append && cursor.current !== undefined ? { cursor: cursor.current } : {}),
        limit: pageSize,
        ...(mode === undefined ? {} : { mode }),
        ...(venue === undefined ? {} : { venue }),
        ...(marketType === undefined ? {} : { marketType }),
        ...(q === undefined ? {} : { q }),
      });
      if (generation.current !== generationAtStart) return;
      applyPage(page, append);
      afterPage(page, generationAtStart);
    } catch (caught) {
      if (generation.current !== generationAtStart) return;
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      if (generation.current === generationAtStart) setLoading(false);
      inFlight.current = false;
    }
  }, [enabled, fetchPage, pageSize, mode, venue, marketType, q, applyPage, afterPage]);

  const refresh = useCallback((): void => {
    generation.current += 1;
    cursor.current = undefined;
    prefetched.current = null;
    inFlight.current = false;
    cancelIdle();
    setExecutors([]);
    setHasNext(false);
    setError(undefined);
    setLoading(false);
    autoPages.current = 0;
    if (enabled) void requestPage(false);
  }, [cancelIdle, enabled, requestPage]);

  const loadMore = useCallback((): void => {
    if (!enabled || inFlight.current || !hasNext) return;
    const pending = prefetched.current;
    prefetched.current = null;
    if (pending !== null && pending.cursor === cursor.current) {
      inFlight.current = true;
      const generationAtStart = generation.current;
      setLoading(true);
      pending.promise.then((page) => {
        if (generation.current !== generationAtStart) return;
        applyPage(page, true);
        afterPage(page, generationAtStart);
      }).catch((caught: unknown) => {
        if (generation.current === generationAtStart) setError(caught instanceof Error ? caught.message : String(caught));
      }).finally(() => {
        if (generation.current === generationAtStart) setLoading(false);
        inFlight.current = false;
      });
      return;
    }
    void requestPage(true);
  }, [enabled, hasNext, applyPage, afterPage, requestPage]);

  /* 调度器只认引用:每次渲染都指向最新的 loadMore(hasNext/游标是它的闭包)。 */
  loadMoreRef.current = loadMore;

  /* 启用 / 过滤条件 / 页大小变化：从第一页重来。 */
  useEffect(() => {
    generation.current += 1;
    cursor.current = undefined;
    prefetched.current = null;
    inFlight.current = false;
    cancelIdle();
    setExecutors([]);
    setHasNext(false);
    setError(undefined);
    setLoading(false);
    autoPages.current = 0;
    if (enabled) void requestPage(false);
    // requestPage 已把 enabled/filters/pageSize 放进依赖；这里只需要在它们变化时重置。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, pageSize, mode, venue, marketType, q, fetchPage]);

  /* 卸载：让在途/预取结果失效。 */
  useEffect(() => () => {
    generation.current += 1;
    cancelIdle();
  }, [cancelIdle]);

  return { executors, hasNext, loading, error, loadMore, refresh };
}

/** 把旧 host 的全量读取包成一页，供 {@link useExecutorPager} 退化使用。 */
export function pageOfAll(executors: readonly ExecutorInfo[]): ExecutorPageInfo {
  return { executors, hasNext: false };
}
