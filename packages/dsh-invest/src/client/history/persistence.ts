// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 行情历史的 IndexedDB 持久面。
 *
 * 两个 object store：
 *  - `series`：一条序列的全部 bar（紧凑行），键是 {@link historyKeyOf}；
 *  - `meta`：只放字节数与时间，启动时只读它做 LRU，不必把整库拉进内存。
 *
 * 这一层**永不抛错**：IndexedDB 在隐私模式、配额满、被中间层禁用时都可能缺席
 * 或打开失败。失败只让历史退回「本次会话的内存缓存」，不影响图表。
 *
 * @module dsh-invest/client/history/persistence
 */

import type { SeriesMeta, StoredLineSeries, StoredSeries } from './types.ts';

/** 持久面的最小切面（测试注入内存实现）。 */
export interface HistoryPersistence {
  /** 启动时读全部元数据；失败返回空表。 */
  loadMeta(): Promise<readonly SeriesMeta[]>;
  /** 读一条序列；没有/坏掉返回 undefined。 */
  read(key: string): Promise<StoredSeries | undefined>;
  /** 读一条线序列（spark / trends）；没有/坏掉返回 undefined。 */
  readLine(key: string): Promise<StoredLineSeries | undefined>;
  /** 写一条序列与它的元数据（同一个事务）。 */
  write(series: StoredSeries, meta: SeriesMeta): Promise<void>;
  /** 写一条线序列与它的元数据（同一个事务）。 */
  writeLine(series: StoredLineSeries, meta: SeriesMeta): Promise<void>;
  /** 只更新访问时间（LRU）；失败静默。 */
  touch(meta: SeriesMeta): Promise<void>;
  /** 删一条序列与元数据。 */
  remove(key: string): Promise<void>;
  /** 清空整库。 */
  clear(): Promise<void>;
}

/** 造 IndexedDB 持久面的参数。 */
export interface IdbPersistenceOptions {
  /** 数据库名；测试可换。 */
  readonly name?: string;
  /** 诊断出口；缺省静默。 */
  readonly warn?: (message: string) => void;
}

const DEFAULT_DB_NAME = 'dsh-invest:history';
const DB_VERSION = 2;
const SERIES_STORE = 'series';
const LINES_STORE = 'lines';
const META_STORE = 'meta';

/** 浏览器里的 indexedDB；被禁用/不存在时 undefined。 */
function idbOf(): IDBFactory | undefined {
  try {
    return (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  } catch {
    return undefined;
  }
}

/**
 * 造一个 IndexedDB 持久面。
 * @param options - 库名与诊断出口。
 * @returns 持久面；环境没有 IndexedDB 时 undefined。
 */
export function createIdbPersistence(options: IdbPersistenceOptions = {}): HistoryPersistence | undefined {
  const factory = idbOf();
  if (factory === undefined) return undefined;
  const name = options.name ?? DEFAULT_DB_NAME;
  const warn = options.warn ?? (() => { /* 缺省静默 */ });
  let broken = false;
  let opening: Promise<IDBDatabase | undefined> | undefined;

  const open = (): Promise<IDBDatabase | undefined> => {
    if (broken) return Promise.resolve(undefined);
    if (opening !== undefined) return opening;
    opening = new Promise<IDBDatabase | undefined>((resolve) => {
      let request: IDBOpenDBRequest;
      try {
        request = factory.open(name, DB_VERSION);
      } catch (error) {
        broken = true;
        warn(`行情历史库打开失败：${String(error)}`);
        resolve(undefined);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SERIES_STORE)) db.createObjectStore(SERIES_STORE, { keyPath: 'key' });
        if (!db.objectStoreNames.contains(LINES_STORE)) db.createObjectStore(LINES_STORE, { keyPath: 'key' });
        if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE, { keyPath: 'key' });
      };
      request.onerror = () => {
        broken = true;
        warn(`行情历史库打开失败：${request.error?.message ?? 'unknown'}`);
        resolve(undefined);
      };
      request.onblocked = () => {
        // 另一个标签页占着旧版本：不阻塞页面，本次退化成纯内存。
        broken = true;
        warn('行情历史库被另一个页面阻塞；本次只用内存缓存。');
        resolve(undefined);
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); };
        resolve(db);
      };
    });
    return opening;
  };

  const run = async <T>(
    work: (db: IDBDatabase) => Promise<T>,
    fallback: T,
  ): Promise<T> => {
    const db = await open();
    if (db === undefined) return fallback;
    try {
      return await work(db);
    } catch (error) {
      broken = true;
      warn(`行情历史库读写失败：${error instanceof Error ? error.message : String(error)}`);
      return fallback;
    }
  };

  return {
    async loadMeta() {
      return run(async (db) => {
        const rows = await requestOf<unknown[]>(db, META_STORE, 'readonly', (store) => store.getAll());
        const out: SeriesMeta[] = [];
        for (const row of rows) {
          if (typeof row !== 'object' || row === null) continue;
          const record = row as Record<string, unknown>;
          if (typeof record['key'] !== 'string') continue;
          if (typeof record['bytes'] !== 'number' || !Number.isFinite(record['bytes'])) continue;
          if (typeof record['updatedAt'] !== 'number' || !Number.isFinite(record['updatedAt'])) continue;
          if (typeof record['usedAt'] !== 'number' || !Number.isFinite(record['usedAt'])) continue;
          out.push({
            key: record['key'],
            bytes: record['bytes'],
            updatedAt: record['updatedAt'],
            usedAt: record['usedAt'],
          });
        }
        return out;
      }, []);
    },

    async read(key) {
      return run(async (db) => {
        const row = await requestOf<unknown>(db, SERIES_STORE, 'readonly', (store) => store.get(key));
        return typeof row === 'object' && row !== null ? row as StoredSeries : undefined;
      }, undefined);
    },

    async readLine(key) {
      return run(async (db) => {
        const row = await requestOf<unknown>(db, LINES_STORE, 'readonly', (store) => store.get(key));
        return typeof row === 'object' && row !== null ? row as StoredLineSeries : undefined;
      }, undefined);
    },

    async write(series, meta) {
      await run(async (db) => {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction([SERIES_STORE, META_STORE], 'readwrite');
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('transaction failed'));
          tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
          tx.objectStore(SERIES_STORE).put(series);
          tx.objectStore(META_STORE).put(meta);
        });
        return undefined;
      }, undefined);
    },

    async writeLine(series, meta) {
      await run(async (db) => {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction([LINES_STORE, META_STORE], 'readwrite');
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('transaction failed'));
          tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
          tx.objectStore(LINES_STORE).put(series);
          tx.objectStore(META_STORE).put(meta);
        });
        return undefined;
      }, undefined);
    },

    async touch(meta) {
      await run(async (db) => {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(META_STORE, 'readwrite');
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('transaction failed'));
          tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
          tx.objectStore(META_STORE).put(meta);
        });
        return undefined;
      }, undefined);
    },

    async remove(key) {
      await run(async (db) => {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction([SERIES_STORE, LINES_STORE, META_STORE], 'readwrite');
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('transaction failed'));
          tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
          tx.objectStore(SERIES_STORE).delete(key);
          tx.objectStore(LINES_STORE).delete(key);
          tx.objectStore(META_STORE).delete(key);
        });
        return undefined;
      }, undefined);
    },

    async clear() {
      await run(async (db) => {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction([SERIES_STORE, LINES_STORE, META_STORE], 'readwrite');
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('transaction failed'));
          tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
          tx.objectStore(SERIES_STORE).clear();
          tx.objectStore(LINES_STORE).clear();
          tx.objectStore(META_STORE).clear();
        });
        return undefined;
      }, undefined);
    },
  };
}

/** 一个读请求；失败时 reject。 */
function requestOf<T>(
  db: IDBDatabase,
  storeName: string,
  mode: IDBTransactionMode,
  make: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const request = make(tx.objectStore(storeName));
    request.onsuccess = () => { resolve(request.result as T); };
    request.onerror = () => { reject(request.error ?? new Error('request failed')); };
  });
}
