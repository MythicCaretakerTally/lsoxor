// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 页面级 need 组合器：语义 need → wire 订阅，按身份合并，quotes 取并集。
 *
 * 服务端 broker 也按 identity 合并上游，但它仍会给每个连接级订阅各发一份帧；
 * 这里在页面内先合并，保证同一只票被多张卡片需要时只发一条 `sub`。
 *
 * @module dsh-invest/client/mux/needs
 */

import { DETAIL_DATASET_IDS } from '../../shared/detail.ts';
import { SESSION_JOURNAL_DATASET_ID, SESSION_VIEW_DATASET_ID } from '../../shared/invest/session.ts';
import { instrumentRefKey, type ContractSpec, type MarketFamily } from '../../shared/invest/identity.ts';
import type { QuoteRowInput } from '../../shared/invest/quote.ts';
import type { KindId } from '../../shared/mux/wire.ts';
import type { WatchlistQuote } from '../../shared/watchlist.ts';
import type { MuxClient, MuxFrameMeta, MuxStreamStatus } from './client.ts';

/** 语义 need。卡片声明它，不决定底层走哪个 kind。 */
export type Need =
  | {
      readonly kind: 'price';
      readonly target: QuoteRowInput;
      readonly refreshSec?: number;
      readonly global?: boolean;
      /** 额外列字段；宿主会再并上行契约。 */
      readonly fields?: readonly string[];
    }
  | {
      readonly kind: 'quote-batch';
      readonly targets: readonly QuoteRowInput[];
      readonly refreshSec?: number;
      readonly global?: boolean;
      readonly fields?: readonly string[];
    }
  | {
      readonly kind: 'bars';
      readonly venue: string;
      readonly symbol: string;
      readonly timeframe: string;
      readonly family?: MarketFamily;
      readonly contract?: ContractSpec;
      readonly session?: 'regular' | 'extended';
      readonly limit?: number;
    }
  | {
      readonly kind: 'orderbook';
      readonly venue: string;
      readonly symbol: string;
      readonly family?: MarketFamily;
      readonly contract?: ContractSpec;
      readonly depth?: number;
    }
  | {
      readonly kind: 'ticker';
      readonly venue: string;
      readonly symbol: string;
      readonly family?: MarketFamily;
      readonly contract?: ContractSpec;
    }
  | {
      readonly kind: 'trades';
      readonly venue: string;
      readonly symbol: string;
      readonly family?: MarketFamily;
      readonly contract?: ContractSpec;
      readonly limit?: number;
    }
  | {
      readonly kind: 'news';
      readonly venue: string;
      readonly symbol: string;
      readonly locale: 'zh' | 'en';
      readonly limit?: number;
      readonly cursor?: string;
    }
  | {
      readonly kind: 'announcements';
      readonly venue: string;
      readonly symbol: string;
      readonly locale: 'zh' | 'en';
    }
  | {
      readonly kind: 'profile';
      readonly venue: string;
      readonly symbol: string;
      readonly locale: 'zh' | 'en';
    }
  | {
      readonly kind: 'session-view';
      readonly sessionId: string;
      readonly fromSeq?: number;
    }
  | {
      readonly kind: 'session-journal';
      readonly sessionId: string;
      readonly fromSeq?: number;
    }
  | {
      readonly kind: 'dataset';
      readonly id: string;
      readonly params?: Readonly<Record<string, unknown>>;
    };

/** hook 选项；`enabled/active` 只影响挂载，不进 wire 身份。 */
export interface NeedOptions {
  readonly enabled?: boolean;
  readonly active?: boolean;
  readonly refreshSec?: number;
  readonly global?: boolean;
  /** price / quote-batch 的默认额外字段。 */
  readonly fields?: readonly string[];
  /** journal 模式：每帧先交给回调，再更新 latest 状态。 */
  readonly onFrame?: (payload: unknown, meta?: NeedFrameMeta) => void;
}

/** 归一后的 wire 订阅。 */
export interface WireNeed {
  readonly kind: KindId;
  readonly key: Record<string, unknown>;
  readonly schemaVersion?: number;
}

/** 一帧的附加信息。 */
export interface NeedFrameMeta {
  readonly asOf?: number;
  readonly stale?: boolean;
  readonly source?: string;
  readonly degraded?: boolean;
}

/** 一条 need 的视图。 */
export type NeedState<T> =
  | { readonly status: 'loading'; retry(): void }
  | {
      readonly status: 'ready';
      readonly value: T;
      readonly asOf: number;
      readonly stale: boolean;
      readonly source?: string;
      readonly degraded?: boolean;
      retry(): void;
    }
  | { readonly status: 'empty'; retry(): void }
  | { readonly status: 'error'; readonly code: string; readonly message: string; retry(): void };

/** quotes 批量 need 的载荷。 */
export interface QuoteBatchValue {
  readonly byId: ReadonlyMap<string, WatchlistQuote>;
  readonly missing: ReadonlySet<string>;
}

/** 一个 need 的 store；hook 用 `useSyncExternalStore` 订阅它。 */
export interface NeedStore<T> {
  getSnapshot(): NeedState<T>;
  subscribe(listener: () => void): () => void;
  attach(): void;
  detach(): void;
  refresh(): void;
}

/** 传输面：只依赖订阅与刷新，测试可给替身。 */
export interface NeedTransport {
  subscribe(
    need: WireNeed,
    handlers: {
      onFrame(payload: unknown, meta?: NeedFrameMeta): void;
      onStatus?(status: MuxStreamStatus): void;
      onError?(code: string, message: string): void;
    },
  ): {
    stop(): void;
    refresh(): void;
    readonly status: MuxStreamStatus;
  };
}

/** 组合器面。 */
export interface NeedBus {
  createStore<T>(need: Need, options?: NeedOptions): NeedStore<T>;
  /** 传输替换：停掉旧订阅，等下一次 flush 重新订阅。 */
  setTransport(transport: (() => NeedTransport | undefined) | undefined): void;
  stats(): { readonly groups: number; readonly subscriptions: number; readonly refs: number };
  dispose(): void;
}

/** 构造参数。 */
export interface NeedBusOptions {
  readonly transport?: () => NeedTransport | undefined;
  readonly schedule?: (fn: () => void, ms: number) => () => void;
  /** 最后一个 store 离开后保留多久；缺省 1s。 */
  readonly graceMs?: number;
  /** quotes 并集变化的去抖；缺省 20ms。 */
  readonly debounceMs?: number;
}

interface InternalStore<T> extends NeedStore<T> {
  readonly need: Need;
  readonly options: NeedOptions;
  readonly wire: WireNeed;
  readonly fallbackWire?: WireNeed;
  group?: Group;
  accept(payload: unknown, meta?: NeedFrameMeta): void;
  onTransportStatus(status: MuxStreamStatus): void;
  onTransportError(code: string, message: string): void;
}

interface Group {
  readonly key: string;
  readonly kind: KindId;
  readonly stores: Set<InternalStore<unknown>>;
  subscribeKey?: string;
  handle?: { stop(): void; refresh(): void; readonly status: MuxStreamStatus };
  status: MuxStreamStatus;
  fallbackActive: boolean;
  last?: { payload: unknown; meta?: NeedFrameMeta };
  flushTimer?: () => void;
  stopTimer?: () => void;
}

const DEFAULT_GRACE_MS = 1_000;
const DEFAULT_DEBOUNCE_MS = 20;
const DEFAULT_REFRESH_SEC = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stableKey(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableKey).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stableKey(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function wireKeyOf(wire: WireNeed): string {
  return `${wire.kind}\u0000${stableKey(wire.key)}`;
}

function groupKeyOf(wire: WireNeed): string {
  if (isQuotesWire(wire)) {
    const params = quotesParamsOf(wire);
    return `quotes\u0000${params.global ? '1' : '0'}\u0000${params.refreshSec}`;
  }
  return wireKeyOf(wire);
}

function rowsOf(wire: WireNeed): readonly QuoteRowInput[] {
  const rows = wire.key['rows'];
  if (!Array.isArray(rows)) return [];
  return rows.filter((row): row is QuoteRowInput => isRecord(row)
    && typeof row['venue'] === 'string' && row['venue'] !== ''
    && typeof row['ticker'] === 'string' && row['ticker'] !== '');
}

function isQuotesWire(wire: WireNeed | undefined): boolean {
  return wire?.kind === 'quotes';
}

function quotesParamsOf(wire: WireNeed): { refreshSec: number; global: boolean } {
  return {
    refreshSec: typeof wire.key['refreshSec'] === 'number' ? wire.key['refreshSec'] : DEFAULT_REFRESH_SEC,
    global: wire.key['global'] === true,
  };
}

/** 按对齐键去重并排序；顺序进身份会让同一批标的换序就变成另一条上游。 */
function sortedRows(rows: readonly QuoteRowInput[]): QuoteRowInput[] {
  const byKey = new Map<string, QuoteRowInput>();
  for (const row of rows) byKey.set(instrumentRefKey(row), row);
  return [...byKey.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, row]) => row);
}

function sortedFields(fields: readonly string[] | undefined): string[] {
  return [...new Set(fields ?? [])].filter((field) => field !== '').sort();
}

function fieldsOf(wire: WireNeed): readonly string[] {
  const fields = wire.key['fields'];
  return Array.isArray(fields) ? fields.filter((field): field is string => typeof field === 'string' && field !== '') : [];
}

/** 语义 need → wire need。 */
export function wireNeedOf(need: Need, options: NeedOptions = {}): WireNeed {
  switch (need.kind) {
    case 'price': {
      const fields = sortedFields(need.fields ?? options.fields);
      return {
        kind: 'quotes',
        key: {
          rows: [need.target],
          refreshSec: need.refreshSec ?? options.refreshSec ?? DEFAULT_REFRESH_SEC,
          global: need.global ?? options.global === true,
          ...(fields.length === 0 ? {} : { fields }),
        },
      };
    }
    case 'quote-batch': {
      const fields = sortedFields(need.fields ?? options.fields);
      return {
        kind: 'quotes',
        key: {
          rows: sortedRows(need.targets),
          refreshSec: need.refreshSec ?? options.refreshSec ?? DEFAULT_REFRESH_SEC,
          global: need.global ?? options.global === true,
          ...(fields.length === 0 ? {} : { fields }),
        },
      };
    }
    case 'bars':
      return {
        kind: 'bars',
        key: {
          venue: need.venue,
          symbol: need.symbol,
          timeframe: need.timeframe,
          ...(need.family === undefined ? {} : { family: need.family }),
          ...(need.contract === undefined ? {} : { contract: need.contract }),
          ...(need.session === undefined ? {} : { session: need.session }),
          ...(need.limit === undefined ? {} : { limit: need.limit }),
        },
      };
    case 'orderbook':
      return {
        kind: 'orderbook',
        key: {
          venue: need.venue,
          symbol: need.symbol,
          timeframe: '1m',
          ...(need.family === undefined ? {} : { family: need.family }),
          ...(need.contract === undefined ? {} : { contract: need.contract }),
          ...(need.depth === undefined ? {} : { depth: need.depth }),
        },
      };
    case 'ticker':
      return {
        kind: 'ticker',
        key: {
          venue: need.venue,
          symbol: need.symbol,
          timeframe: '1m',
          ...(need.family === undefined ? {} : { family: need.family }),
          ...(need.contract === undefined ? {} : { contract: need.contract }),
        },
      };
    case 'trades':
      return {
        kind: 'trades',
        key: {
          venue: need.venue,
          symbol: need.symbol,
          timeframe: '1m',
          ...(need.family === undefined ? {} : { family: need.family }),
          ...(need.contract === undefined ? {} : { contract: need.contract }),
          ...(need.limit === undefined ? {} : { limit: need.limit }),
        },
      };
    case 'news':
      return {
        kind: 'dataset',
        key: {
          dataset: DETAIL_DATASET_IDS.news,
          params: {
            venue: need.venue,
            ticker: need.symbol,
            locale: need.locale,
            ...(need.limit === undefined ? {} : { limit: need.limit }),
            ...(need.cursor === undefined ? {} : { cursor: need.cursor }),
          },
        },
      };
    case 'announcements':
      return {
        kind: 'dataset',
        key: {
          dataset: DETAIL_DATASET_IDS.announcements,
          params: { venue: need.venue, ticker: need.symbol, locale: need.locale },
        },
      };
    case 'profile':
      return {
        kind: 'dataset',
        key: {
          dataset: DETAIL_DATASET_IDS.profile,
          params: { venue: need.venue, ticker: need.symbol, locale: need.locale },
        },
      };
    case 'session-view':
      return {
        kind: 'dataset',
        key: {
          dataset: SESSION_VIEW_DATASET_ID,
          params: { sessionId: need.sessionId, fromSeq: need.fromSeq ?? 0 },
        },
      };
    case 'session-journal':
      return {
        kind: 'dataset',
        key: {
          dataset: SESSION_JOURNAL_DATASET_ID,
          params: { sessionId: need.sessionId, fromSeq: need.fromSeq ?? 1 },
        },
      };
    case 'dataset':
      return {
        kind: 'dataset',
        key: { dataset: need.id, params: need.params ?? {} },
      };
  }
}

/** 详情内容 need 的旧宿主回退：老宿主没有 detail dataset，只能走 detail kind。 */
function fallbackWireOf(need: Need, options: NeedOptions = {}): WireNeed | undefined {
  if (need.kind === 'session-view') {
    return {
      kind: 'exec-view',
      key: { sessionId: need.sessionId, fromSeq: need.fromSeq ?? 0 },
    };
  }
  if (need.kind === 'session-journal') {
    return {
      kind: 'exec-journal',
      key: { sessionId: need.sessionId, fromSeq: need.fromSeq ?? 1 },
    };
  }
  if (need.kind === 'news') {
    return {
      kind: 'detail',
      key: {
        venue: need.venue,
        ticker: need.symbol,
        section: 'news',
        locale: need.locale,
        ...(need.limit === undefined ? {} : { limit: need.limit }),
      },
    };
  }
  if (need.kind === 'announcements') {
    return {
      kind: 'detail',
      key: { venue: need.venue, ticker: need.symbol, section: 'announcements', locale: need.locale },
    };
  }
  if (need.kind === 'profile') {
    return {
      kind: 'detail',
      key: { venue: need.venue, ticker: need.symbol, section: 'profile', locale: need.locale },
    };
  }
  return undefined;
}

/** 一个 need 的稳定键；同键的 hook 复用同一个 store 语义。 */
export function needKeyOf(need: Need, options: NeedOptions = {}): string {
  return groupKeyOf(wireNeedOf(need, options));
}

function quoteMapOf(payload: unknown): ReadonlyMap<string, WatchlistQuote> {
  if (!isRecord(payload)) return new Map();
  const list = payload['quotes'];
  if (!Array.isArray(list)) return new Map();
  const map = new Map<string, WatchlistQuote>();
  for (const item of list) {
    if (!isRecord(item)) continue;
    const key = item['key'];
    if (typeof key !== 'string' || key === '') continue;
    map.set(key, item as unknown as WatchlistQuote);
  }
  return map;
}

function selectValue<T>(need: Need, payload: unknown): T | undefined {
  if (need.kind === 'price') {
    const quote = quoteMapOf(payload).get(instrumentRefKey(need.target));
    return quote as T | undefined;
  }
  if (need.kind === 'quote-batch') {
    const byKey = quoteMapOf(payload);
    const missing = new Set(need.targets.map((target) => instrumentRefKey(target)).filter((key) => !byKey.has(key)));
    return { byId: byKey, missing } as T;
  }
  return payload as T | undefined;
}

function failureOf(payload: unknown, need: Need): { code: string; message: string } | undefined {
  if (need.kind !== 'news' && need.kind !== 'announcements' && need.kind !== 'profile') return undefined;
  if (!isRecord(payload) || payload['ok'] !== false) return undefined;
  const code = typeof payload['code'] === 'string' && payload['code'] !== '' ? payload['code'] : 'upstream-error';
  const message = typeof payload['message'] === 'string' && payload['message'] !== ''
    ? payload['message']
    : code;
  return { code, message };
}

function asOfOf(payload: unknown): number | undefined {
  if (!isRecord(payload)) return undefined;
  const value = payload['asOf'] ?? payload['timestamp'];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function desiredWireOf(group: Group): WireNeed | undefined {
  const first = group.stores.values().next().value as InternalStore<unknown> | undefined;
  if (first === undefined) return undefined;
  const wire = group.fallbackActive && first.fallbackWire !== undefined ? first.fallbackWire : first.wire;
  if (group.fallbackActive && first.fallbackWire !== undefined && !isQuotesWire(wire)) return wire;
  if (!isQuotesWire(wire)) return wire;
  const rows = new Map<string, QuoteRowInput>();
  const fields = new Set<string>();
  for (const store of group.stores) {
    const source = group.fallbackActive && store.fallbackWire !== undefined ? store.fallbackWire : store.wire;
    for (const row of rowsOf(source)) rows.set(instrumentRefKey(row), row);
    for (const field of fieldsOf(source)) fields.add(field);
  }
  const params = quotesParamsOf(wire);
  const sorted = [...fields].sort();
  return {
    kind: 'quotes',
    key: {
      rows: [...rows.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, row]) => row),
      refreshSec: params.refreshSec,
      global: params.global,
      ...(sorted.length === 0 ? {} : { fields: sorted }),
    },
  };
}

/**
 * 造一个组合器。
 * @param options - 传输、定时器与宽限。
 * @returns 组合器面。
 */
export function createNeedBus(options: NeedBusOptions = {}): NeedBus {
  const schedule = options.schedule ?? ((fn: () => void, ms: number) => {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  });
  const graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const groups = new Map<string, Group>();
  let transportProvider = options.transport;
  let disposed = false;

  const setGroupStatus = (group: Group, status: MuxStreamStatus): void => {
    group.status = status;
    for (const store of [...group.stores]) store.onTransportStatus(status);
  };

  const stopGroup = (group: Group): void => {
    group.flushTimer?.();
    group.flushTimer = undefined;
    group.stopTimer?.();
    group.stopTimer = undefined;
    try {
      group.handle?.stop();
    } catch {
      // 已断开的传输；没有可补救的动作。
    }
    group.handle = undefined;
    group.subscribeKey = undefined;
    if (groups.get(group.key) === group) groups.delete(group.key);
  };

  const armStop = (group: Group): void => {
    group.flushTimer?.();
    group.flushTimer = undefined;
    group.stopTimer?.();
    group.stopTimer = undefined;
    if (group.handle === undefined) {
      stopGroup(group);
      return;
    }
    group.stopTimer = schedule(() => {
      group.stopTimer = undefined;
      if (group.stores.size === 0) stopGroup(group);
    }, graceMs);
  };

  const flushGroup = (group: Group): void => {
    if (disposed) return;
    if (group.stores.size === 0) {
      armStop(group);
      return;
    }
    const desired = desiredWireOf(group);
    if (desired === undefined) return;
    const key = wireKeyOf(desired);
    if (group.handle !== undefined && group.subscribeKey === key) return;
    group.handle?.stop();
    group.handle = undefined;
    group.subscribeKey = undefined;
    const transport = transportProvider?.();
    if (transport === undefined) {
      setGroupStatus(group, 'retrying');
      return;
    }
    try {
      const handle = transport.subscribe(desired, {
        onFrame(payload, meta) {
          group.last = { payload, ...(meta === undefined ? {} : { meta }) };
          for (const store of [...group.stores]) store.accept(payload, meta);
        },
        onStatus(status) {
          setGroupStatus(group, status);
        },
        onError(code, message) {
          const fallback = group.stores.values().next().value as InternalStore<unknown> | undefined;
          if ((code === 'not-covered' || code === 'unsupported') && !group.fallbackActive && fallback?.fallbackWire !== undefined) {
            group.fallbackActive = true;
            group.handle?.stop();
            group.handle = undefined;
            group.subscribeKey = undefined;
            group.last = undefined;
            scheduleFlush(group);
            return;
          }
          for (const store of [...group.stores]) store.onTransportError(code, message);
        },
      });
      group.handle = handle;
      group.subscribeKey = key;
      group.status = handle.status;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      for (const store of [...group.stores]) store.onTransportError('internal', message);
    }
  };

  const scheduleFlush = (group: Group): void => {
    if (disposed || group.flushTimer !== undefined) return;
    const delay = group.handle === undefined ? 0 : debounceMs;
    group.flushTimer = schedule(() => {
      group.flushTimer = undefined;
      flushGroup(group);
    }, delay);
  };

  const attach = (store: InternalStore<unknown>): void => {
    if (disposed || store.group !== undefined) return;
    const key = groupKeyOf(store.wire);
    let group = groups.get(key);
    if (group === undefined) {
      group = { key, kind: store.wire.kind, stores: new Set(), status: 'retrying', fallbackActive: false };
      groups.set(key, group);
    }
    group.stores.add(store);
    store.group = group;
    group.stopTimer?.();
    group.stopTimer = undefined;
    if (group.last !== undefined) store.accept(group.last.payload, group.last.meta);
    else store.onTransportStatus(group.status);
    scheduleFlush(group);
  };

  const detach = (store: InternalStore<unknown>): void => {
    const group = store.group;
    if (group === undefined) return;
    store.group = undefined;
    group.stores.delete(store);
    if (group.stores.size === 0) armStop(group);
    else scheduleFlush(group);
  };

  return {
    createStore<T>(need: Need, storeOptions: NeedOptions = {}): NeedStore<T> {
      const wire = wireNeedOf(need, storeOptions);
      let state: NeedState<T> = { status: 'loading', retry: () => { store.refresh(); } };
      let group: Group | undefined;
      const listeners = new Set<() => void>();
      const emit = (next: NeedState<T>): void => {
        state = next;
        for (const listener of [...listeners]) {
          try {
            listener();
          } catch {
            // 单个订阅者抛错不影响其他订阅者。
          }
        }
      };
      const retry = (): void => { store.refresh(); };
      const store: InternalStore<T> = {
        need,
        options: storeOptions,
        wire,
        ...(fallbackWireOf(need, storeOptions) === undefined ? {} : { fallbackWire: fallbackWireOf(need, storeOptions) }),
        get group() { return group; },
        set group(next) { group = next; },
        getSnapshot: () => state,
        subscribe(listener) {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
        attach: () => attach(store as InternalStore<unknown>),
        detach: () => detach(store as InternalStore<unknown>),
        refresh() {
          if (group?.handle !== undefined) group.handle.refresh();
          else if (group !== undefined) scheduleFlush(group);
        },
        accept(payload, meta) {
          storeOptions.onFrame?.(payload, meta);
          const failure = failureOf(payload, need);
          if (failure !== undefined) {
            emit({ status: 'error', code: failure.code, message: failure.message, retry });
            return;
          }
          const value = selectValue<T>(need, payload);
          if (value === undefined) {
            emit({ status: 'empty', retry });
            return;
          }
          emit({
            status: 'ready',
            value,
            asOf: meta?.asOf ?? asOfOf(payload) ?? Date.now(),
            stale: meta?.stale === true,
            ...(meta?.source === undefined ? {} : { source: meta.source }),
            ...(meta?.degraded === true ? { degraded: true } : {}),
            retry,
          });
        },
        onTransportStatus(status) {
          if (status === 'down' && state.status === 'loading') {
            emit({ status: 'error', code: 'unavailable', message: 'mux 连接不可用', retry });
            return;
          }
          if (status !== 'live' && state.status === 'ready') {
            emit({ ...state, stale: true });
          }
        },
        onTransportError(code, message) {
          if (state.status === 'ready') emit({ ...state, stale: true });
          else emit({ status: 'error', code, message, retry });
        },
      };
      return store;
    },

    setTransport(provider) {
      transportProvider = provider;
      for (const group of [...groups.values()]) {
        group.handle?.stop();
        group.handle = undefined;
        group.subscribeKey = undefined;
        group.last = undefined;
        group.fallbackActive = false;
        setGroupStatus(group, 'retrying');
        if (group.stores.size === 0) armStop(group);
        else scheduleFlush(group);
      }
    },

    stats() {
      let refs = 0;
      let subscriptions = 0;
      for (const group of groups.values()) {
        refs += group.stores.size;
        if (group.handle !== undefined) subscriptions += 1;
      }
      return { groups: groups.size, subscriptions, refs };
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const group of [...groups.values()]) stopGroup(group);
      groups.clear();
    },
  };
}

/** 把 `MuxClient` 收成组合器的传输面。 */
export function createMuxNeedTransport(client: MuxClient): NeedTransport {
  return {
    subscribe(need, handlers) {
      const sub = client.subscribe(need, {
        onFrame: (payload, meta) => { handlers.onFrame(payload, meta as NeedFrameMeta | undefined); },
        onStatus: (status) => { handlers.onStatus?.(status); },
        onError: (code, message) => { handlers.onError?.(code, message); },
      });
      return {
        stop: () => { sub.stop(); },
        refresh: () => { sub.refresh(); },
        get status() { return sub.status; },
      };
    },
  };
}

let defaultBus: NeedBus | undefined;
let installedBus: NeedBus | undefined;

/** 当前页面 bus；没有安装时用默认实例。 */
export function needBus(): NeedBus {
  if (installedBus !== undefined) return installedBus;
  defaultBus ??= createNeedBus();
  return defaultBus;
}

/** 测试/多实例装配用：覆盖当前 bus。 */
export function installNeedBus(bus: NeedBus | undefined): void {
  installedBus = bus;
}

/** 把 mux 传输装到当前 bus；返回卸载器。 */
export function installNeedTransport(provider: (() => NeedTransport | undefined) | undefined): () => void {
  const bus = needBus();
  bus.setTransport(provider);
  return () => {
    if (needBus() === bus) bus.setTransport(undefined);
  };
}

/** 丢掉默认 bus（测试用）。 */
export function resetNeedBusForTest(): void {
  installedBus = undefined;
  defaultBus?.dispose();
  defaultBus = undefined;
}

export type { MuxFrameMeta };
