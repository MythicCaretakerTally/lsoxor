// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * outbox 的浏览器 IndexedDB 镜像：`dsh-invest:outbox`。
 *
 * 只存消息与「是否还没补发到宿主」一个标记，不存筛选/展开这类视图状态。
 * 这一层**永不抛错**：隐私模式、配额满、被禁用时都退回内存缓存，列表仍能用。
 *
 * @module dsh-invest/client/outbox/persistence
 */

import { isOutboxMessage, OUTBOX_CLIENT_LIMIT, type OutboxMessage } from '../../shared/invest/outbox.ts';

/** 一条镜像行。 */
export interface StoredOutboxMessage {
  readonly message: OutboxMessage;
  /** 本地先写、还没补发到宿主。 */
  readonly pending: boolean;
}

/** 持久面（测试注入内存实现）。 */
export interface OutboxPersistence {
  load(): Promise<readonly StoredOutboxMessage[]>;
  put(entry: StoredOutboxMessage): Promise<void>;
  replace(entries: readonly StoredOutboxMessage[]): Promise<void>;
  remove(ids: readonly string[]): Promise<void>;
}

/** 构造参数。 */
export interface IdbOutboxOptions {
  readonly name?: string;
  readonly warn?: (message: string) => void;
}

const DEFAULT_DB_NAME = 'dsh-invest:outbox';
const DB_VERSION = 1;
const STORE = 'messages';

/** 浏览器里的 indexedDB；被禁用/不存在时 undefined。 */
function idbOf(): IDBFactory | undefined {
  try {
    return (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  } catch {
    return undefined;
  }
}

function rowOf(value: unknown): StoredOutboxMessage | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  if (!isOutboxMessage(record['message'])) return undefined;
  return { message: record['message'], pending: record['pending'] === true };
}

/**
 * 造一个 IndexedDB 持久面。
 * @param options - 库名与诊断出口。
 * @returns 持久面；环境没有 IndexedDB 时 undefined。
 */
export function createIdbOutboxPersistence(options: IdbOutboxOptions = {}): OutboxPersistence | undefined {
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
        warn(`消息库打开失败：${String(error)}`);
        resolve(undefined);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'id' });
          store.createIndex('at', 'at');
        }
      };
      request.onerror = () => {
        broken = true;
        warn(`消息库打开失败：${request.error?.message ?? 'unknown'}`);
        resolve(undefined);
      };
      request.onblocked = () => {
        broken = true;
        warn('消息库被另一个页面阻塞；本次只用内存缓存。');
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
      broken = true;
      warn(`消息库读写失败：${error instanceof Error ? error.message : String(error)}`);
      return fallback;
    }
  };

  return {
    async load() {
      return run(async (db) => {
        const rows = await new Promise<unknown[]>((resolve, reject) => {
          const tx = db.transaction(STORE, 'readonly');
          const request = tx.objectStore(STORE).getAll();
          request.onsuccess = () => { resolve(request.result as unknown[]); };
          request.onerror = () => { reject(request.error ?? new Error('read failed')); };
        });
        return rows
          .map(rowOf)
          .filter((one): one is StoredOutboxMessage => one !== undefined)
          .sort((left, right) => right.message.at.localeCompare(left.message.at)
            || right.message.id.localeCompare(left.message.id))
          .slice(0, OUTBOX_CLIENT_LIMIT);
      }, []);
    },

    async put(entry) {
      await run(async (db) => {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE, 'readwrite');
          tx.oncomplete = () => { resolve(); };
          tx.onerror = () => { reject(tx.error ?? new Error('transaction failed')); };
          tx.onabort = () => { reject(tx.error ?? new Error('transaction aborted')); };
          tx.objectStore(STORE).put({ id: entry.message.id, at: entry.message.at, message: entry.message, pending: entry.pending });
        });
        return undefined;
      }, undefined);
    },

    async replace(entries) {
      await run(async (db) => {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE, 'readwrite');
          tx.oncomplete = () => { resolve(); };
          tx.onerror = () => { reject(tx.error ?? new Error('transaction failed')); };
          tx.onabort = () => { reject(tx.error ?? new Error('transaction aborted')); };
          const store = tx.objectStore(STORE);
          store.clear();
          for (const entry of entries.slice(0, OUTBOX_CLIENT_LIMIT)) {
            store.put({ id: entry.message.id, at: entry.message.at, message: entry.message, pending: entry.pending });
          }
        });
        return undefined;
      }, undefined);
    },

    async remove(ids) {
      await run(async (db) => {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE, 'readwrite');
          tx.oncomplete = () => { resolve(); };
          tx.onerror = () => { reject(tx.error ?? new Error('transaction failed')); };
          tx.onabort = () => { reject(tx.error ?? new Error('transaction aborted')); };
          const store = tx.objectStore(STORE);
          for (const id of ids) store.delete(id);
        });
        return undefined;
      }, undefined);
    },
  };
}
