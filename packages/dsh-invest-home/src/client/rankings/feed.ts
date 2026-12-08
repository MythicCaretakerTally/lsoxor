// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 榜单数据订阅。
 *
 * 只有当前可见的榜（页面活跃、类目选中、文档可见）才订阅；切走立即退订。
 * store 里的上一帧通过 `peek` 同步种子，SQLite 快照作为第二层缓存；
 * 首帧 10s 看门狗与 retry 和卡片同一套数据态约定。
 *
 * @module dsh-invest-home/client/rankings/feed
 */

import { useEffect, useRef, useState } from 'react';
import type { DatasetVia, InvestDataApi } from 'dsh-invest/client/service';
import type { HomeRankingView } from '../../shared/rankings.ts';
import { canonicalDatasetKey, staleAfterMs } from '../discover/use-card-data.ts';
import { asRecord } from '../services.ts';
import { rowsOf } from './rows.ts';
import type { RankingEntry, RankingFeedState, RankingRow } from './types.ts';

/** 首帧看门狗。 */
export const RANKING_FRAME_TIMEOUT_MS = 10_000;

/** hook 入参。 */
export interface RankingFeedInput {
  readonly data?: InvestDataApi;
  readonly entry: RankingEntry;
  readonly active: boolean;
  readonly locale?: string;
  /** 宿主解析后的订阅身份；缺席时退回描述符里的 dataset。 */
  readonly view?: HomeRankingView;
}

/** hook 返回值。 */
export interface RankingFeed {
  readonly state: RankingFeedState;
  readonly rows: readonly RankingRow[];
  retry(): void;
}

function english(locale: string | undefined): boolean {
  return locale?.toLowerCase().startsWith('en') === true;
}

/** 数据面没就绪/连接断了：说人话，不用「数据面」这种内部词。 */
function unavailableText(locale: string | undefined): string {
  return english(locale) ? 'Market data is unavailable. Try again shortly.' : '行情源暂时不可用，稍后重试。';
}

function readPath(value: unknown, path: string): unknown {
  let current = value;
  for (const part of path.split('.')) {
    const record = asRecord(current);
    if (record === null) return undefined;
    current = record[part];
  }
  return current;
}

function codeOf(error: unknown): string {
  const code = asRecord(error)?.['code'];
  return typeof code === 'string' && code !== '' ? code : 'upstream-error';
}

/*
 * 宿主失败以 `{ code, message, retryable }` 的普通对象过线,不是 Error。
 * 只认 `instanceof Error` 会把「东财限流，39 秒后自动重试」这类可读说明丢掉,
 * 界面只剩一句没有信息量的兜底文案。
 */
function messageOf(error: unknown, locale: string | undefined): string {
  if (error instanceof Error && error.message !== '') return error.message;
  const message = asRecord(error)?.['message'];
  if (typeof message === 'string' && message.trim() !== '') return message.trim();
  return english(locale) ? 'Failed to load this board' : '榜单读取失败';
}

/** 文档此刻是否可见（无 document 时按可见处理）。 */
function documentVisible(): boolean {
  try {
    if (typeof document === 'undefined') return true;
    return document.visibilityState !== 'hidden';
  } catch {
    return true;
  }
}

/** 一帧 store 快照折成可立即渲染的状态。 */
function stateOf(
  value: unknown,
  asOf: number,
  entry: RankingEntry,
  stale: boolean,
): { readonly state: RankingFeedState; readonly rows: readonly RankingRow[] } {
  if (entry.unavailablePath !== undefined && entry.section !== undefined) {
    const unavailable = readPath(value, entry.unavailablePath);
    if (Array.isArray(unavailable) && unavailable.includes(entry.section)) {
      return {
        state: {
          status: 'unavailable',
          code: 'unavailable',
          message: english(undefined) ? 'Data unavailable' : '数据暂不可用',
        },
        rows: [],
      };
    }
  }
  const rows = rowsOf(value, entry);
  return {
    state: rows.length === 0
      ? { status: 'empty' }
      : { status: 'ready', asOf, ...(stale ? { stale: true as const } : {}) },
    rows,
  };
}

/** store 里这一帧还在时直接种子；没有就不发请求。 */
function peekState(
  data: InvestDataApi | undefined,
  target: { readonly id: string; readonly params?: Readonly<Record<string, unknown>> } | undefined,
  entry: RankingEntry,
  via: DatasetVia,
): { readonly state: RankingFeedState; readonly rows: readonly RankingRow[] } | undefined {
  if (data === undefined || target === undefined) return undefined;
  let event: unknown;
  try {
    event = via === 'scene'
      ? data.scene.peek(target.id, target.params ?? {})
      : data.peek(target.id, target.params ?? {});
  } catch {
    return undefined;
  }
  if (typeof event !== 'object' || event === null || !('data' in event)) return undefined;
  const record = event as Readonly<Record<string, unknown>>;
  const value = record['data'];
  if (value === null || value === undefined) {
    return { state: { status: 'empty' }, rows: [] };
  }
  const asOf = typeof record['asOf'] === 'number' && Number.isFinite(record['asOf'])
    ? record['asOf']
    : Date.now();
  const seeded = stateOf(value, asOf, entry, record['stale'] === true);
  return {
    ...seeded,
    state: seeded.state.status === 'ready' ? { ...seeded.state, cached: true } : seeded.state,
  };
}

/**
 * 订阅一条榜。
 * @param input - 数据面、描述符与激活状态。
 * @returns 状态、行与重试。
 */
export function useRankingFeed(input: RankingFeedInput): RankingFeed {
  const { data, entry, active, locale, view } = input;
  const entryRef = useRef(entry);
  entryRef.current = entry;
  const entryKey = `${entry.id}\u0000${entry.itemsPath}\u0000${entry.unavailablePath ?? ''}\u0000${entry.section ?? ''}`;
  const target = view?.resolved
    ?? (entry.dataset === undefined
      ? undefined
      : { id: entry.dataset.id, ...(entry.dataset.params === undefined ? {} : { params: entry.dataset.params }), via: 'dataset' as const });
  /*
   * 兜底身份：宿主把订阅切到场景后，上一轮会话可能是按 dataset 身份缓存的
   * （控制 dataset 晚到、换源、旧宿主）。只按解析后的身份读会在那种时候整片漏掉，
   * 而卡片那边一直两种身份都读。
   */
  const fallback = view?.resolved === undefined
    ? undefined
    : { id: entry.dataset.id, ...(entry.dataset.params === undefined ? {} : { params: entry.dataset.params }) };
  const fallbackKey = fallback === undefined ? '' : canonicalDatasetKey(fallback);
  const via: DatasetVia = target?.via ?? 'dataset';
  const targetKey = target === undefined ? '' : canonicalDatasetKey(target);
  const renderKey = `${via}\u0000${targetKey}\u0000${fallbackKey}\u0000${entryKey}`;
  const staleAfter = staleAfterMs(view?.minIntervalMs);

  /** 先吃 store 里已有的帧；解析后的身份没有就用兜底 dataset 身份。 */
  const seed = (): { readonly state: RankingFeedState; readonly rows: readonly RankingRow[] } | undefined =>
    peekState(data, target, entry, via)
    ?? (fallback === undefined ? undefined : peekState(data, fallback, entry, 'dataset'));

  const [state, setState] = useState<RankingFeedState>(() => seed()?.state ?? { status: 'loading' });
  const [rows, setRows] = useState<readonly RankingRow[]>(() => seed()?.rows ?? []);
  const [renderedKey, setRenderedKey] = useState(renderKey);
  const [attempt, setAttempt] = useState(0);
  const [docVisible, setDocVisible] = useState(documentVisible);
  const stateRef = useRef(state);
  stateRef.current = state;
  const dataRef = useRef(data);
  dataRef.current = data;
  const targetRef = useRef(target);
  targetRef.current = target;
  const targetViaRef = useRef<DatasetVia>(via);
  targetViaRef.current = via;

  if (renderedKey !== renderKey) {
    setRenderedKey(renderKey);
    const seeded = seed();
    setState(seeded?.state ?? { status: 'loading' });
    setRows(seeded?.rows ?? []);
  }

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onChange = (): void => { setDocVisible(documentVisible()); };
    document.addEventListener('visibilitychange', onChange);
    return () => { document.removeEventListener('visibilitychange', onChange); };
  }, []);

  /*
   * 没有新帧时由本地定时器把旧值标旧；和卡片一样用 3× 有效刷新间隔、15s 地板。
   * 只挂一个定时器，不是轮询。
   */
  useEffect(() => {
    if (state.status !== 'ready' || state.stale === true) return undefined;
    const wait = Math.min(2_147_483_647, Math.max(0, state.asOf + staleAfter - Date.now()));
    const timer = setTimeout(() => {
      setState((current) => {
        if (current.status !== 'ready' || current.stale === true) return current;
        if (Date.now() - current.asOf < staleAfter) return current;
        const next: RankingFeedState = { ...current, stale: true };
        stateRef.current = next;
        return next;
      });
    }, wait);
    return () => { clearTimeout(timer); };
  }, [state, staleAfter]);

  const armRef = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    if (target === undefined) {
      setState({ status: 'error', code: 'unavailable', message: english(locale) ? 'Data source not installed' : '数据源未安装' });
      return undefined;
    }
    if (data === undefined) {
      setState({ status: 'error', code: 'unavailable', message: unavailableText(locale) });
      return undefined;
    }
    if (!active || !docVisible) return undefined;
    let off: (() => void) | undefined;
    let stopped = false;
    let gotFrame = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };
    const markStale = (): void => {
      setState((current) => {
        if (current.status !== 'ready' || current.stale === true) return current;
        const next: RankingFeedState = { ...current, stale: true };
        stateRef.current = next;
        return next;
      });
    };
    const arm = (): void => {
      finish();
      timer = setTimeout(() => {
        if (stopped || gotFrame) return;
        setState({
          status: 'error',
          code: 'timeout',
          message: english(locale) ? 'No data arrived within 10 seconds' : '数据在 10 秒内没有到达',
        });
      }, RANKING_FRAME_TIMEOUT_MS);
    };
    armRef.current = arm;
    if (stateRef.current.status !== 'ready' && stateRef.current.status !== 'empty') arm();

    const stop = (): void => {
      if (stopped) return;
      stopped = true;
      off?.();
      off = undefined;
    };
    try {
      const face = via === 'scene' ? data.scene : data;
      off = face.subscribe(
        target.id,
        target.params ?? {},
        (event: { readonly data: unknown; readonly asOf: number; readonly stale?: true }) => {
          if (stopped) return;
          gotFrame = true;
          finish();
          if (entry.unavailablePath !== undefined && entry.section !== undefined) {
            const unavailable = readPath(event.data, entry.unavailablePath);
            if (Array.isArray(unavailable) && unavailable.includes(entry.section)) {
              setState({
                status: 'unavailable',
                code: 'unavailable',
                message: english(locale) ? 'Data unavailable' : '数据暂不可用',
              });
              return;
            }
          }
          const next = rowsOf(event.data, entryRef.current);
          setRows(next);
          setState(next.length === 0
            ? { status: 'empty' }
            : {
              status: 'ready',
              asOf: event.asOf,
              ...(event.stale === true ? { stale: true as const } : {}),
            });
        },
        (failure: unknown) => {
          if (stopped) return;
          finish();
          if (stateRef.current.status === 'ready') {
            markStale();
            return;
          }
          setState({ status: 'error', code: codeOf(failure), message: messageOf(failure, locale) });
        },
        (status: 'live' | 'retrying' | 'down') => {
          if (stopped) return;
          if (status === 'retrying' || status === 'down') {
            if (stateRef.current.status === 'ready') {
              markStale();
              return;
            }
            if (status === 'down' && stateRef.current.status === 'loading') {
              finish();
              setState({ status: 'error', code: 'down', message: unavailableText(locale) });
            }
          }
        },
      );
    } catch (failure) {
      finish();
      setState({ status: 'error', code: codeOf(failure), message: messageOf(failure, locale) });
    }
    return () => {
      armRef.current = undefined;
      finish();
      stop();
    };
  }, [data, via, entryKey, targetKey, active, docVisible, locale, attempt]);

  useEffect(() => {
    if (target === undefined || data === undefined) return undefined;
    let cancelled = false;
    const apply = (): void => {
      if (cancelled) return;
      const hit = (target.via === 'scene' ? data.scene.peek(target.id, target.params ?? {}) : data.peek(target.id, target.params ?? {}))
        ?? (fallback === undefined
          ? undefined
          : data.peek(fallback.id, fallback.params ?? {}));
      if (hit === undefined) return;
      setState((current) => (current.status === 'ready' || current.status === 'empty'
        ? current
        : { status: 'ready', asOf: hit.asOf, cached: true, stale: true }));
      setRows((current) => (current.length > 0 ? current : rowsOf(hit.data, entryRef.current)));
    };
    if (typeof data.ready === 'function') void data.ready().then(apply, apply);
    else apply();
    return () => { cancelled = true; };
  }, [targetKey, fallbackKey, entryKey, data]);

  return {
    state,
    rows,
    retry: () => {
      const currentTarget = targetRef.current;
      const api = dataRef.current;
      if (currentTarget === undefined || api === undefined) return;
      setState((current) => {
        const next: RankingFeedState = current.status === 'ready'
          ? { ...current, stale: true }
          : { status: 'loading' };
        stateRef.current = next;
        return next;
      });
      armRef.current?.();
      try {
        const via = targetViaRef.current;
        if (via === 'scene') api.scene.refresh(currentTarget.id, currentTarget.params ?? {});
        else api.refresh(currentTarget.id, currentTarget.params ?? {});
        return;
      } catch {
        // 旧数据面没有 refresh:退回重开订阅。
      }
      setAttempt((value) => value + 1);
    },
  };
}
