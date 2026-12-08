// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 自选浏览器半的缓存:文档、行情帧、字段目录,以及同 key 在途请求去重。
 *
 * 模块加载时创建单例,自选 tab、`watchlist:table` 窗口与详情内嵌共用一份。
 * 命中缓存只影响首帧画什么:调用方仍要发真实请求,读到即覆盖。
 *
 * 工作区文档与字段目录同时落 `localStorage`:整页重载后首帧就能画出表,不必等
 * `/watchlist` 回来。键里带工作区路径,换个工作区不会读到别人的自选。
 *
 * @module dsh-invest-watchlist/client/cache
 */

import type { WatchlistDocument, WatchlistFieldDecl, WatchlistQuote } from 'dsh-invest/client/service';
import { rememberSparks, stripSpark, watchlistHistory } from './history.ts';

/** 缓存作用域:工作区自选与全局自选互不串用。 */
export type CacheScope = 'workspace' | 'global';

/** `localStorage` 的最小切面(测试注入)。 */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** 文档的持久化键前缀;`key` 里带工作区路径。 */
const DOCUMENT_KEY_PREFIX = 'dsh-invest:watchlist:doc:v2:';

/** 字段目录是全局的(所有工作区同一份)。 */
const FIELDS_STORAGE_KEY = 'dsh-invest:watchlist:fields:v1';

/** 行情单元格的持久化键前缀；`key` 里带工作区路径。 */
const QUOTES_KEY_PREFIX = 'dsh-invest:watchlist:quotes:v2:';

/** 最多持久化多少行行情，避免 10,000 行撑爆 localStorage。 */
const QUOTES_PERSIST_LIMIT = 2_000;

/** 行情落盘的最小间隔：内存帧每帧更新，磁盘只留首屏要用的那份。 */
const QUOTES_PERSIST_MIN_MS = 10_000;

/** 一份缓存下来的文档。 */
export interface CachedDocument {
  readonly document: WatchlistDocument;
  readonly revision: number;
  readonly source: 'file' | 'backup' | 'default';
}

/** 一帧缓存下来的行情。 */
export interface CachedQuotesFrame {
  readonly quotes: readonly WatchlistQuote[];
  readonly at: number;
}

/** 缓存面。 */
export interface WatchlistCache {
  /** @param key - 作用域键:`global` / `workspace:<路径>`。 */
  document(key: string): CachedDocument | undefined;
  rememberDocument(key: string, value: CachedDocument): void;
  quotes(key: string): CachedQuotesFrame | undefined;
  rememberQuotes(key: string, quotes: readonly WatchlistQuote[]): void;
  fields(): readonly WatchlistFieldDecl[] | undefined;
  rememberFields(value: readonly WatchlistFieldDecl[]): void;
  /**
   * 同一 key 的在途请求只跑一次;settle 即移除,失败不落缓存。
   * @param key - 请求身份。
   * @param run - 实际发出的请求。
   * @returns 该次请求的结果。
   */
  once<T>(key: string, run: () => Promise<T>): Promise<T>;
  clear(): void;
}

/** 构造参数。 */
export interface WatchlistCacheOptions {
  readonly now?: () => number;
  /** 文档寿命;缺省 5 分钟。 */
  readonly documentTtlMs?: number;
  /** 行情帧寿命;缺省 30 分钟。 */
  readonly quotesTtlMs?: number;
  /** 字段目录寿命;缺省 10 分钟。 */
  readonly catalogTtlMs?: number;
  /** 持久化面;缺省不落盘(测试与进程内用法)。 */
  readonly storage?: StorageLike;
}

const DOCUMENT_TTL_MS = 300_000;
const QUOTES_TTL_MS = 30 * 60_000;
const CATALOG_TTL_MS = 600_000;

interface Stamped<T> {
  readonly value: T;
  readonly at: number;
}

/**
 * 造一份缓存。
 * @param options - 时钟与各条目寿命。
 * @returns 缓存面。
 */
export function createWatchlistCache(options: WatchlistCacheOptions = {}): WatchlistCache {
  const now = options.now ?? Date.now;
  const documentTtlMs = options.documentTtlMs ?? DOCUMENT_TTL_MS;
  const quotesTtlMs = options.quotesTtlMs ?? QUOTES_TTL_MS;
  const catalogTtlMs = options.catalogTtlMs ?? CATALOG_TTL_MS;
  const storage = options.storage;
  const documents = new Map<string, Stamped<CachedDocument>>();
  const quotesCache = new Map<string, CachedQuotesFrame>();
  const persistedQuotesAt = new Map<string, number>();
  let fields: Stamped<readonly WatchlistFieldDecl[]> | undefined;
  /** 文档只持久化带工作区路径的键;裸 `workspace` 是测试/未知作用域。 */
  const persistable = (key: string): boolean => storage !== undefined && key.startsWith('workspace:');
  /** 行情可以持久化 `workspace:` / `session:` / `global`；裸 `workspace` 不落盘，避免串工作区。 */
  const persistableQuotes = (key: string): boolean => storage !== undefined
    && (key.startsWith('workspace:') || key.startsWith('session:') || key === 'global');
  /** 持久化时机:落盘失败只丢下一次首帧,不影响功能。 */
  const persist = (key: string, value: unknown): void => {
    if (!persistable(key)) return;
    try {
      storage?.setItem(DOCUMENT_KEY_PREFIX + key, JSON.stringify(value));
    } catch {
      /* 配额满/隐私模式:退回进程内缓存。 */
    }
  };
  const readPersisted = (key: string): CachedDocument | undefined => {
    if (!persistable(key)) return undefined;
    try {
      const raw = storage?.getItem(DOCUMENT_KEY_PREFIX + key);
      if (raw === null || raw === undefined) return undefined;
      const parsed = JSON.parse(raw) as { document?: unknown; revision?: unknown; source?: unknown; at?: unknown };
      if (typeof parsed.at !== 'number' || typeof parsed.revision !== 'number') return undefined;
      if (parsed.source !== 'file' && parsed.source !== 'backup' && parsed.source !== 'default') return undefined;
      if (typeof parsed.document !== 'object' || parsed.document === null) return undefined;
      if (now() - parsed.at > documentTtlMs) {
        storage?.removeItem(DOCUMENT_KEY_PREFIX + key);
        return undefined;
      }
      return {
        document: parsed.document as CachedDocument['document'],
        revision: parsed.revision,
        source: parsed.source,
      };
    } catch {
      // 坏数据只影响首帧;直接丢掉。
      try { storage?.removeItem(DOCUMENT_KEY_PREFIX + key); } catch { /* 同上。 */ }
      return undefined;
    }
  };
  const inflight = new Map<string, Promise<unknown>>();

  const persistQuotes = (key: string, value: CachedQuotesFrame): void => {
    if (!persistableQuotes(key)) return;
    try {
      /*
       * 有历史库时 spark 的持久副本只留在那边；localStorage 这份只留能让首帧
       * 画出价格/涨跌的标量。没有历史库时保持旧行为，不能把走势列弄丢。
       */
      const persisted = watchlistHistory() === undefined
        ? value
        : { ...value, quotes: value.quotes.map(stripSpark) };
      storage?.setItem(QUOTES_KEY_PREFIX + key, JSON.stringify(persisted));
    } catch {
      /* 配额满/隐私模式:退回进程内缓存。 */
    }
  };
  const readPersistedQuotes = (key: string): CachedQuotesFrame | undefined => {
    if (!persistableQuotes(key)) return undefined;
    try {
      const raw = storage?.getItem(QUOTES_KEY_PREFIX + key);
      if (raw === null || raw === undefined) return undefined;
      const parsed = JSON.parse(raw) as { quotes?: unknown; at?: unknown };
      if (typeof parsed.at !== 'number' || !Number.isFinite(parsed.at)) return undefined;
      if (!Array.isArray(parsed.quotes)) return undefined;
      const quotes: WatchlistQuote[] = [];
      for (const entry of parsed.quotes) {
        if (typeof entry !== 'object' || entry === null) return undefined;
        const quoteKey = (entry as Record<string, unknown>)['key'];
        if (typeof quoteKey !== 'string' || quoteKey === '') return undefined;
        quotes.push(entry as CachedQuotesFrame['quotes'][number]);
      }
      if (now() - parsed.at > quotesTtlMs) {
        storage?.removeItem(QUOTES_KEY_PREFIX + key);
        return undefined;
      }
      const frame: CachedQuotesFrame = { quotes, at: parsed.at };
      quotesCache.set(key, frame);
      return frame;
    } catch {
      try { storage?.removeItem(QUOTES_KEY_PREFIX + key); } catch { /* 同上。 */ }
      return undefined;
    }
  };

  const fresh = <T>(entry: Stamped<T> | undefined, ttlMs: number): T | undefined =>
    entry !== undefined && now() - entry.at <= ttlMs ? entry.value : undefined;

  function once<T>(key: string, run: () => Promise<T>): Promise<T> {
    const existing = inflight.get(key);
    if (existing !== undefined) return existing as Promise<T>;
    const promise = Promise.resolve().then(run);
    inflight.set(key, promise);
    promise.finally(() => {
      if (inflight.get(key) === promise) inflight.delete(key);
    }).catch(() => { /* 失败由调用方处理 */ });
    return promise;
  }

  return {
    document(key) {
      const hit = fresh(documents.get(key), documentTtlMs);
      if (hit !== undefined) return hit;
      const stored = readPersisted(key);
      if (stored === undefined) return undefined;
      documents.set(key, { value: stored, at: now() });
      return stored;
    },
    rememberDocument(key, value) {
      const at = now();
      documents.set(key, { value, at });
      persist(key, { ...value, at });
    },
    quotes(key) {
      const frame = quotesCache.get(key);
      if (frame !== undefined && now() - frame.at <= quotesTtlMs) return frame;
      return readPersistedQuotes(key);
    },
    rememberQuotes(key, list) {
      const at = now();
      const frame = {
        quotes: list.length > QUOTES_PERSIST_LIMIT ? list.slice(-QUOTES_PERSIST_LIMIT) : list,
        at,
      };
      quotesCache.set(key, frame);
      const last = persistedQuotesAt.get(key);
      if (last === undefined || at - last >= QUOTES_PERSIST_MIN_MS) {
        rememberSparks(frame.quotes);
        persistQuotes(key, frame);
        persistedQuotesAt.set(key, at);
      }
    },
    fields() {
      const hit = fresh(fields, catalogTtlMs);
      if (hit !== undefined) return hit;
      if (storage === undefined) return undefined;
      try {
        const raw = storage.getItem(FIELDS_STORAGE_KEY);
        if (raw === null) return undefined;
        const parsed = JSON.parse(raw) as { value?: unknown; at?: unknown };
        if (typeof parsed.at !== 'number' || now() - parsed.at > catalogTtlMs) return undefined;
        if (!Array.isArray(parsed.value)) return undefined;
        const value = parsed.value as readonly WatchlistFieldDecl[];
        fields = { value, at: parsed.at };
        return value;
      } catch {
        return undefined;
      }
    },
    rememberFields(value) {
      const at = now();
      fields = { value, at };
      if (storage === undefined) return;
      try {
        storage.setItem(FIELDS_STORAGE_KEY, JSON.stringify({ value, at }));
      } catch {
        /* 同上:落盘失败不影响本次。 */
      }
    },
    once,
    clear() {
      for (const key of documents.keys()) {
        if (!persistable(key)) continue;
        try { storage?.removeItem(DOCUMENT_KEY_PREFIX + key); } catch { /* 同上。 */ }
      }
      documents.clear();
      persistedQuotesAt.clear();
      for (const key of quotesCache.keys()) {
        if (!persistableQuotes(key)) continue;
        try { storage?.removeItem(QUOTES_KEY_PREFIX + key); } catch { /* 同上。 */ }
      }
      quotesCache.clear();
      fields = undefined;
      inflight.clear();
      try { storage?.removeItem(FIELDS_STORAGE_KEY); } catch { /* 同上。 */ }
    },
  };
}

/** 浏览器里能用的 `localStorage`;隐私模式或缺席时退回进程内缓存。 */
function browserStorage(): StorageLike | undefined {
  try {
    const candidate = (globalThis as { localStorage?: StorageLike }).localStorage;
    return candidate === undefined ? undefined : candidate;
  } catch {
    return undefined;
  }
}

/** 本页共用的缓存。 */
export const watchlistCache: WatchlistCache = createWatchlistCache({ storage: browserStorage() });
