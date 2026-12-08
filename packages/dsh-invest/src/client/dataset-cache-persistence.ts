// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * dataset / scene 最近一份数据的 IndexedDB 持久面。
 *
 * 与行情历史的 IndexedDB 分开：历史库存不可变的已收盘序列，这里存「上一次页面看到
 * 的那份数据」。两者都按缓存语义处理 —— 删库、配额满、隐私模式只让下一次重取。
 *
 * 两个 object store：
 *  - `records`：完整记录（含载荷），键是缓存键；
 *  - `meta`：键、字节数与写入时刻。裁剪只读它，不必把几十 MB 载荷全拉进内存。
 *
 * 上限按「条数 + 单条字节 + 总额 + 年龄」四条守，超限淘汰 `savedAt` 最旧的。
 *
 * @module dsh-invest/client/dataset-cache-persistence
 */

import type { DatasetVia } from '../shared/invest/dataset.ts';

/** 一条落盘记录。 */
export interface DatasetCacheRecord {
  /** 缓存键：`via + dataset + canonicalParams`（与订阅身份同一份）。 */
  readonly key: string;
  readonly via: DatasetVia;
  readonly dataset: string;
  readonly params: unknown;
  readonly data: unknown;
  readonly asOf: number;
  /** 宿主实际服务的载荷版本；升版前的数据不再回放。 */
  readonly version?: number;
  readonly source?: string;
  readonly degraded?: true;
  /** 写进来的时刻；裁剪与年龄都看它。 */
  readonly savedAt: number;
}

/** 持久面；读失败返回空表，写失败静默。 */
export interface DatasetCachePersistence {
  /** 读进上限内的记录（新的在前）；失败返回空表。 */
  load(): Promise<readonly DatasetCacheRecord[]>;
  /** 写入/覆盖一批；越界条目丢弃，随后按上限裁剪。 */
  write(records: readonly DatasetCacheRecord[]): Promise<void>;
  /** 删掉指定键；失败静默。 */
  remove(keys: readonly string[]): Promise<void>;
  /** 清空整库；失败静默。 */
  clear(): Promise<void>;
}

/** 构造参数。 */
export interface IdbDatasetCachePersistenceOptions {
  /** 数据库名；测试可换。 */
  readonly name?: string;
  /** 时钟（测试注入）。 */
  readonly now?: () => number;
  /** 诊断出口；缺省静默。 */
  readonly warn?: (message: string) => void;
}

/** 单条载荷上限；与核心 dataset 的单份载荷上限同值。 */
export const DATASET_CACHE_MAX_ENTRY_BYTES = 512 * 1024;
/** 最多保留多少条。 */
export const DATASET_CACHE_MAX_ENTRIES = 512;
/** 整库上限。 */
export const DATASET_CACHE_MAX_TOTAL_BYTES = 32 * 1024 * 1024;
/** 一条最多能用多久。 */
export const DATASET_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const DEFAULT_DB_NAME = 'dsh-invest:datasets';
const DB_VERSION = 1;
const RECORDS_STORE = 'records';
const META_STORE = 'meta';

/** 落盘的元数据。 */
interface CacheMetaRow {
  readonly key: string;
  readonly bytes: number;
  readonly savedAt: number;
}

/** 浏览器里的 indexedDB；被禁用/不存在时 undefined。 */
function idbOf(): IDBFactory | undefined {
  try {
    return (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  } catch {
    return undefined;
  }
}

/** 一个请求；失败时 reject，由外层统一降级。 */
function requestOf<T>(make: () => IDBRequest): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const request = make();
    request.onsuccess = () => { resolve(request.result as T); };
    request.onerror = () => { reject(request.error ?? new Error('request failed')); };
  });
}

/** 一个容器内的多请求事务；任一失败即 reject。 */
function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => { resolve(); };
    tx.onerror = () => { reject(tx.error ?? new Error('transaction failed')); };
    tx.onabort = () => { reject(tx.error ?? new Error('transaction aborted')); };
  });
}

/** 一条记录占的字节数；按 JSON 的 UTF-8 近似（载荷上限用同一把尺）。 */
function bytesOf(record: DatasetCacheRecord): number {
  try {
    return JSON.stringify(record).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** 形状检查：不认的行跳过，不连坐整张缓存。 */
function recordOf(row: unknown): DatasetCacheRecord | undefined {
  if (typeof row !== 'object' || row === null) return undefined;
  const value = row as Record<string, unknown>;
  if (typeof value['key'] !== 'string' || value['key'] === '') return undefined;
  if (value['via'] !== 'dataset' && value['via'] !== 'scene') return undefined;
  if (typeof value['dataset'] !== 'string' || value['dataset'] === '') return undefined;
  if (typeof value['asOf'] !== 'number' || !Number.isFinite(value['asOf'])) return undefined;
  if (typeof value['savedAt'] !== 'number' || !Number.isFinite(value['savedAt'])) return undefined;
  if (!('data' in value)) return undefined;
  return {
    key: value['key'],
    via: value['via'],
    dataset: value['dataset'],
    params: value['params'] ?? {},
    data: value['data'],
    asOf: value['asOf'],
    savedAt: value['savedAt'],
    ...(typeof value['version'] === 'number' && Number.isFinite(value['version'])
      ? { version: value['version'] }
      : {}),
    ...(typeof value['source'] === 'string' ? { source: value['source'] } : {}),
    ...(value['degraded'] === true ? { degraded: true as const } : {}),
  };
}

/**
 * 造一个 IndexedDB 缓存持久面。
 * @param options - 库名、时钟与诊断出口。
 * @returns 持久面；环境没有 IndexedDB 时 undefined。
 */
export function createIdbDatasetCachePersistence(
  options: IdbDatasetCachePersistenceOptions = {},
): DatasetCachePersistence | undefined {
  const factory = idbOf();
  if (factory === undefined) return undefined;
  const name = options.name ?? DEFAULT_DB_NAME;
  const now = options.now ?? (() => Date.now());
  const warn = options.warn ?? (() => {});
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
        warn(`dataset 缓存打开失败：${String(error)}`);
        resolve(undefined);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(RECORDS_STORE)) {
          db.createObjectStore(RECORDS_STORE, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(META_STORE)) {
          const meta = db.createObjectStore(META_STORE, { keyPath: 'key' });
          meta.createIndex('savedAt', 'savedAt');
        }
      };
      request.onerror = () => {
        broken = true;
        warn(`dataset 缓存打开失败：${request.error?.message ?? 'unknown'}`);
        resolve(undefined);
      };
      request.onblocked = () => {
        broken = true;
        warn('dataset 缓存被另一个页面阻塞；本次只用内存。');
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

  const run = async <T>(work: (db: IDBDatabase) => Promise<T>, fallback: T): Promise<T> => {
    const db = await open();
    if (db === undefined) return fallback;
    try {
      return await work(db);
    } catch (error) {
      warn(`dataset 缓存读写失败：${error instanceof Error ? error.message : String(error)}`);
      return fallback;
    }
  };

  /** 读全部元数据；坏了按空表。 */
  const metasOf = async (db: IDBDatabase): Promise<CacheMetaRow[]> => {
    const rows = await requestOf<unknown[]>(() => db.transaction(META_STORE, 'readonly').objectStore(META_STORE).getAll());
    const metas: CacheMetaRow[] = [];
    for (const row of rows) {
      if (typeof row !== 'object' || row === null) continue;
      const value = row as Record<string, unknown>;
      if (typeof value['key'] !== 'string') continue;
      if (typeof value['bytes'] !== 'number' || !Number.isFinite(value['bytes'])) continue;
      if (typeof value['savedAt'] !== 'number' || !Number.isFinite(value['savedAt'])) continue;
      metas.push({ key: value['key'], bytes: value['bytes'], savedAt: value['savedAt'] });
    }
    return metas;
  };

  /** 按上限算出要删的键，并真的删掉；返回留下的键。 */
  const prune = async (db: IDBDatabase): Promise<Set<string>> => {
    const metas = await metasOf(db);
    const at = now();
    const kept: CacheMetaRow[] = [];
    const dropped: string[] = [];
    let total = 0;
    for (const meta of metas.sort((left, right) => right.savedAt - left.savedAt)) {
      const dead = at - meta.savedAt > DATASET_CACHE_MAX_AGE_MS
        || kept.length >= DATASET_CACHE_MAX_ENTRIES
        || total + meta.bytes > DATASET_CACHE_MAX_TOTAL_BYTES;
      if (dead) {
        dropped.push(meta.key);
        continue;
      }
      kept.push(meta);
      total += meta.bytes;
    }
    if (dropped.length > 0) {
      const tx = db.transaction([RECORDS_STORE, META_STORE], 'readwrite');
      for (const key of dropped) {
        tx.objectStore(RECORDS_STORE).delete(key);
        tx.objectStore(META_STORE).delete(key);
      }
      await transactionDone(tx);
    }
    return new Set(kept.map((meta) => meta.key));
  };

  return {
    async load() {
      return run(async (db) => {
        const keep = await prune(db);
        if (keep.size === 0) return [] as readonly DatasetCacheRecord[];
        const tx = db.transaction([RECORDS_STORE, META_STORE], 'readonly');
        const rows = await requestOf<unknown[]>(() => tx.objectStore(RECORDS_STORE).getAll());
        const records: DatasetCacheRecord[] = [];
        for (const row of rows) {
          const record = recordOf(row);
          if (record === undefined || !keep.has(record.key)) continue;
          records.push(record);
        }
        records.sort((left, right) => right.savedAt - left.savedAt);
        return records;
      }, [] as readonly DatasetCacheRecord[]);
    },

    async write(records) {
      if (records.length === 0) return;
      await run(async (db) => {
        const tx = db.transaction([RECORDS_STORE, META_STORE], 'readwrite');
        const store = tx.objectStore(RECORDS_STORE);
        const metas = tx.objectStore(META_STORE);
        for (const record of records) {
          const bytes = bytesOf(record);
          if (bytes > DATASET_CACHE_MAX_ENTRY_BYTES) continue;
          store.put(record);
          metas.put({ key: record.key, bytes, savedAt: record.savedAt } satisfies CacheMetaRow);
        }
        await transactionDone(tx);
        await prune(db);
        return undefined;
      }, undefined);
    },

    async remove(keys) {
      if (keys.length === 0) return;
      await run(async (db) => {
        const tx = db.transaction([RECORDS_STORE, META_STORE], 'readwrite');
        for (const key of keys) {
          tx.objectStore(RECORDS_STORE).delete(key);
          tx.objectStore(META_STORE).delete(key);
        }
        await transactionDone(tx);
        return undefined;
      }, undefined);
    },

    async clear() {
      await run(async (db) => {
        const tx = db.transaction([RECORDS_STORE, META_STORE], 'readwrite');
        tx.objectStore(RECORDS_STORE).clear();
        tx.objectStore(META_STORE).clear();
        await transactionDone(tx);
        return undefined;
      }, undefined);
    },
  };
}
