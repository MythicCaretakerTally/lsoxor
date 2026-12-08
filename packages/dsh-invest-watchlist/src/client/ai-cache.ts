// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * AI 值的 IndexedDB 首屏缓存。
 *
 * 每个「作用域 × 分组」存一条快照;打开/切组时先读它,宿主值到了再覆盖。
 * 任何失败都放行 —— 缓存坏了只影响第一帧,不影响刷新。
 *
 * @module dsh-invest-watchlist/client/ai-cache
 */

import { normalizeAiSnapshot, type AiGroupSnapshot } from '../shared/ai.ts';

const DB_NAME = 'dsh-invest-watchlist-ai';
const DB_VERSION = 1;
const STORE = 'groups';
const MAX_GROUPS = 50;

interface CacheRecord {
  readonly key: string;
  readonly savedAt: number;
  readonly groupId: string;
  readonly snapshot: AiGroupSnapshot;
}

function factory(): IDBFactory | undefined {
  try {
    return (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  } catch {
    return undefined;
  }
}

let opening: Promise<IDBDatabase | undefined> | undefined;

function open(): Promise<IDBDatabase | undefined> {
  if (opening !== undefined) return opening;
  const idb = factory();
  if (idb === undefined) {
    opening = Promise.resolve(undefined);
    return opening;
  }
  opening = new Promise((resolve) => {
    try {
      const request = idb.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(undefined);
      request.onblocked = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
  return opening;
}

function run<T>(work: (db: IDBDatabase) => Promise<T>, fallback: T): Promise<T> {
  return open().then(async (db) => {
    if (db === undefined) return fallback;
    try {
      return await work(db);
    } catch {
      return fallback;
    }
  }, () => fallback);
}

function keyOf(scopeKey: string, groupId: string): string {
  return `${scopeKey}|${groupId}`;
}

/**
 * 读一个分组的缓存。
 * @param scopeKey - 'global' 或工作区键。
 * @param groupId - 分组 id。
 * @returns 快照;没有/读不出来时 undefined。
 */
export function readAiCache(scopeKey: string, groupId: string): Promise<AiGroupSnapshot | undefined> {
  return run<AiGroupSnapshot | undefined>((db) => new Promise((resolve) => {
    const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(keyOf(scopeKey, groupId));
    request.onsuccess = () => {
      const record = request.result as CacheRecord | undefined;
      const snapshot = normalizeAiSnapshot(record?.snapshot, groupId);
      resolve(snapshot);
    };
    request.onerror = () => resolve(undefined);
  }), undefined);
}

/**
 * 写一个分组的缓存,顺手淘汰最旧的分组。
 * @param scopeKey - 作用域键。
 * @param groupId - 分组 id。
 * @param snapshot - 快照。
 * @returns 完成后 resolve;失败静默。
 */
export function writeAiCache(scopeKey: string, groupId: string, snapshot: AiGroupSnapshot): Promise<void> {
  return run<void>((db) => new Promise((resolve) => {
    const transaction = db.transaction(STORE, 'readwrite');
    const store = transaction.objectStore(STORE);
    const record: CacheRecord = { key: keyOf(scopeKey, groupId), savedAt: Date.now(), groupId, snapshot };
    store.put(record);
    transaction.oncomplete = () => {
      // 事务结束后不能再用它的 store;淘汰另开一个读事务。
      const read = db.transaction(STORE, 'readonly').objectStore(STORE).getAll() as IDBRequest<CacheRecord[]>;
      read.onsuccess = () => {
        const rows = read.result;
        if (rows.length <= MAX_GROUPS) { resolve(); return; }
        rows.sort((left, right) => left.savedAt - right.savedAt);
        const remove = rows.slice(0, rows.length - MAX_GROUPS);
        const next = db.transaction(STORE, 'readwrite');
        const target = next.objectStore(STORE);
        for (const row of remove) target.delete(row.key);
        next.oncomplete = () => resolve();
        next.onerror = () => resolve();
      };
      read.onerror = () => resolve();
    };
    transaction.onerror = () => resolve();
  }), undefined);
}

/**
 * 丢掉一个分组的缓存(删除列后由调用方重写,或测试清理)。
 * @param scopeKey - 作用域键。
 * @param groupId - 分组 id。
 * @returns 完成后 resolve。
 */
export function dropAiCache(scopeKey: string, groupId: string): Promise<void> {
  return run<void>((db) => new Promise((resolve) => {
    const transaction = db.transaction(STORE, 'readwrite');
    transaction.objectStore(STORE).delete(keyOf(scopeKey, groupId));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => resolve();
  }), undefined);
}

/** 测试用:丢掉打开的连接与缓存。 */
export function resetAiCacheForTests(): void {
  opening = undefined;
}
