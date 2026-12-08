// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * React 包装：把 `Need` 挂到页面级 `NeedBus`，用 `useSyncExternalStore` 取切片。
 *
 * @module dsh-invest/client/use-data-need
 */

import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type {} from '@deepseek-ai/dsh-client-ui-slots';
import { instrumentRefKey } from '../shared/invest/identity.ts';
import type { QuoteRowInput } from '../shared/invest/quote.ts';
import type { WatchlistQuote } from '../shared/watchlist.ts';
import type { NeedFrameMeta } from './mux/needs.ts';
import {
  needBus,
  needKeyOf,
  type Need,
  type NeedOptions,
  type NeedState,
  type NeedStore,
  type QuoteBatchValue,
} from './mux/needs.ts';

const noop = (): void => {};
const noopSubscribe = (): (() => void) => noop;

const EMPTY_QUOTE_MAP: ReadonlyMap<string, WatchlistQuote> = new Map();

const LOADING: NeedState<never> = { status: 'loading', retry: noop };

function getSnapshotOf<T>(store: NeedStore<T> | undefined): NeedState<T> {
  return store?.getSnapshot() ?? (LOADING as NeedState<T>);
}

function subscribeOf<T>(store: NeedStore<T> | undefined): (listener: () => void) => () => void {
  return store?.subscribe ?? noopSubscribe;
}

/**
 * 声明一条 need。同页多个组件用同一个语义 need 时只发一条 wire 订阅。
 * @param need - 语义 need；`undefined` 表示这次不要数据。
 * @param options - 挂载开关与 quotes 节奏。
 * @returns 该 need 的视图。
 */
export function useDataNeed<T>(need: Need | undefined, options: NeedOptions = {}): NeedState<T> {
  const bus = needBus();
  const key = need === undefined ? 'none' : needKeyOf(need, options);
  const store = useMemo(
    () => (need === undefined ? undefined : bus.createStore<T>(need, options)),
    [bus, key],
  );
  useEffect(() => {
    if (store === undefined) return undefined;
    if (options.enabled === false || options.active === false) return undefined;
    store.attach();
    return () => { store.detach(); };
  }, [store, options.enabled, options.active]);
  return useSyncExternalStore(
    subscribeOf(store),
    () => getSnapshotOf(store),
    () => getSnapshotOf(store),
  );
}

/**
 * 单只标的的最新价。
 * @param target - 结构化标的；未给时不订阅。
 * @param options - 挂载开关与节奏。
 * @returns 该标的的报价视图。
 */
export function usePrice(
  target: QuoteRowInput | undefined,
  options: NeedOptions = {},
): NeedState<WatchlistQuote> {
  const key = target === undefined ? '' : instrumentRefKey(target);
  const need = useMemo<Need | undefined>(
    () => (key === '' ? undefined : { kind: 'price', target: target! }),
    [key],
  );
  return useDataNeed<WatchlistQuote>(need, options);
}

/** 一条 journal need 的视图；每帧通过 `onEvent` 交付，不在状态里覆盖历史。 */
export interface JournalState {
  readonly status: 'loading' | 'ready' | 'empty' | 'error';
  readonly stale: boolean;
  readonly code?: string;
  readonly message?: string;
  retry(): void;
}

/**
 * 订阅 journal 型 need（session-view / session-journal）。
 * @param need - 语义 need。
 * @param onEvent - 每帧回调；回调身份变化不影响订阅。
 * @param options - 挂载开关。
 * @returns 连接状态；帧走 `onEvent`。
 */
export function useDataJournal<T>(
  need: Need | undefined,
  onEvent: (payload: T, meta?: NeedFrameMeta) => void,
  options: NeedOptions = {},
): JournalState {
  const callback = useRef(onEvent);
  callback.current = onEvent;
  const onFrame = useMemo(
    () => (payload: unknown, meta?: NeedFrameMeta) => { callback.current(payload as T, meta); },
    [],
  );
  const state = useDataNeed<unknown>(need, { ...options, onFrame });
  return {
    status: state.status,
    stale: state.status === 'ready' ? state.stale : false,
    ...(state.status === 'error' ? { code: state.code, message: state.message } : {}),
    retry: state.retry,
  };
}

/** 一批标的的最新价；同一页面的不同批量会按 refreshSec/global 取并集。 */
export interface QuoteBatchState {
  readonly status: 'loading' | 'ready' | 'empty' | 'error';
  readonly byId: ReadonlyMap<string, WatchlistQuote>;
  readonly missing: ReadonlySet<string>;
  readonly stale: boolean;
  readonly code?: string;
  readonly message?: string;
  retry(): void;
  /** 按结构化标的取一行；键的口径留在这一层，调用方不自己拼。 */
  quoteOf(target: QuoteRowInput): WatchlistQuote | undefined;
}

function quoteBatchStateOf(
  state: NeedState<QuoteBatchValue>,
  keys: readonly string[],
): QuoteBatchState {
  const quoteOf = (target: QuoteRowInput): WatchlistQuote | undefined =>
    state.status === 'ready' ? state.value.byId.get(instrumentRefKey(target)) : undefined;
  if (state.status === 'ready') {
    return {
      status: 'ready',
      byId: state.value.byId,
      missing: state.value.missing,
      stale: state.stale,
      retry: state.retry,
      quoteOf,
    };
  }
  if (state.status === 'empty') {
    return {
      status: 'empty',
      byId: EMPTY_QUOTE_MAP,
      missing: new Set(keys),
      stale: false,
      retry: state.retry,
      quoteOf,
    };
  }
  if (state.status === 'error') {
    return {
      status: 'error',
      byId: EMPTY_QUOTE_MAP,
      missing: new Set(keys),
      stale: false,
      code: state.code,
      message: state.message,
      retry: state.retry,
      quoteOf,
    };
  }
  return {
    status: 'loading',
    byId: EMPTY_QUOTE_MAP,
    missing: new Set(keys),
    stale: false,
    retry: state.retry,
    quoteOf,
  };
}

/**
 * 订阅一批最新价。
 * @param targets - 结构化标的；内容相同即同一份身份。
 * @param options - 刷新下限与作用域。
 * @returns 按对齐键的批量视图。
 */
export function useQuoteBatch(
  targets: readonly QuoteRowInput[],
  options: NeedOptions = {},
): QuoteBatchState {
  const key = useMemo(
    () => targets.map((target) => instrumentRefKey(target)).sort().join('\u0000'),
    [targets],
  );
  const rows = useMemo(() => {
    const byKey = new Map<string, QuoteRowInput>();
    for (const target of targets) byKey.set(instrumentRefKey(target), target);
    return [...byKey.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, row]) => row);
    // key 已覆盖每行身份；调用方传新对象但内容不变时不重建 need。
  }, [key]);
  const need = useMemo<Need>(
    () => ({
      kind: 'quote-batch',
      targets: rows,
      refreshSec: options.refreshSec,
      global: options.global,
    }),
    [rows, options.refreshSec, options.global],
  );
  const state = useDataNeed<QuoteBatchValue>(need, {
    ...options,
    enabled: rows.length > 0 && options.enabled !== false,
  });
  const keys = useMemo(() => rows.map((row) => instrumentRefKey(row)), [rows]);
  return useMemo(
    () => (keys.length === 0
      ? { status: 'empty', byId: EMPTY_QUOTE_MAP, missing: new Set<string>(), stale: false, retry: noop, quoteOf: () => undefined }
      : quoteBatchStateOf(state, keys)),
    [state, keys],
  );
}

/** hook 的公开 callable 类型；调用点只 import type，不写 `typeof`。 */
export interface UseDataNeed {
  <T>(need: Need | undefined, options?: NeedOptions): NeedState<T>;
}

export interface UsePrice {
  (target: QuoteRowInput | undefined, options?: NeedOptions): NeedState<WatchlistQuote>;
}

export interface UseDataJournal {
  <T>(
    need: Need | undefined,
    onEvent: (payload: T, meta?: NeedFrameMeta) => void,
    options?: NeedOptions,
  ): JournalState;
}

export interface UseQuoteBatch {
  (targets: readonly QuoteRowInput[], options?: NeedOptions): QuoteBatchState;
}


/*
 * 可选:这份能力由宿主经 entry kit 注入,只有走 `renderSlot` 的渲染路径才存在。
 * 老宿主、或核心缺席时的回退路径会直接 `createElement` 卡片 —— 那里没有这些
 * props,写成必填会让消费方以为一律有,一次空调用就炸掉整块发现面。
 */
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface GlobalStandardProps {
    useDataNeed?: UseDataNeed;
    usePrice?: UsePrice;
    useQuoteBatch?: UseQuoteBatch;
    useDataJournal?: UseDataJournal;
  }
}
