// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 指标库缓存：内存 + IndexedDB。
 *
 * 数据库是权威；缓存让二次打开先有内容，断网时仍能看已读过的源码。IndexedDB
 * 不可用时静默退回内存，界面继续走网络。
 *
 * @module dsh-invest-indicator/client/picker/cache
 */

import type { LibraryPage, LibraryQuery, LibrarySourceText } from './library.ts';

const DB_NAME = 'dsh-invest-indicators';
const PAGE_STORE = 'pages';
const SOURCE_STORE = 'sources';
const META_STORE = 'meta';
const INDICATOR_STORE = 'indicators';
const FAVORITE_STORE = 'favorites';
const TTL = 60_000;
const SOURCE_TTL = 5 * 60_000;

const memory = new Map<string, { at: number; page: LibraryPage }>();
const sourceMemory = new Map<string, { at: number; source: LibrarySourceText }>();
let workspaceKey = '';
let channel: BroadcastChannel | undefined;

/** 设置工作区键；由包入口从核心会话面注入。 */
export function setIndicatorCacheWorkspace(workspace: string | undefined): void {
  workspaceKey = workspace ?? '';
}

/** 查询的缓存键。 */
export function indicatorCacheKey(query: LibraryQuery): string {
  return `${workspaceKey}|${JSON.stringify(query)}`;
}

/** 源码缓存键。 */
function sourceKey(id: string): string {
  return `${workspaceKey}|${id}`;
}

/** 打开 IndexedDB；不可用时返回 undefined。 */
function openDb(): Promise<IDBDatabase | undefined> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(undefined);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 3);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(PAGE_STORE)) db.createObjectStore(PAGE_STORE);
        if (!db.objectStoreNames.contains(SOURCE_STORE)) db.createObjectStore(SOURCE_STORE);
        if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
        if (!db.objectStoreNames.contains(INDICATOR_STORE)) db.createObjectStore(INDICATOR_STORE);
        if (!db.objectStoreNames.contains(FAVORITE_STORE)) db.createObjectStore(FAVORITE_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/** 读页缓存。 */
export async function readPage(key: string): Promise<LibraryPage | undefined> {
  const local = memory.get(key);
  if (local !== undefined && Date.now() - local.at < TTL) return local.page;
  const db = await openDb();
  if (db === undefined) return undefined;
  return new Promise((resolve) => {
    try {
      const request = db.transaction(PAGE_STORE, 'readonly').objectStore(PAGE_STORE).get(key);
      request.onsuccess = () => {
        const value = request.result as { at?: number; page?: LibraryPage } | undefined;
        if (value?.page !== undefined && typeof value.at === 'number' && Date.now() - value.at < TTL) {
          memory.set(key, { at: value.at, page: value.page });
          resolve(value.page);
        } else {
          resolve(undefined);
        }
      };
      request.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/** 写页缓存。 */
export async function writePage(key: string, page: LibraryPage): Promise<void> {
  memory.set(key, { at: Date.now(), page });
  const db = await openDb();
  if (db === undefined) return;
  try {
    db.transaction(PAGE_STORE, 'readwrite').objectStore(PAGE_STORE).put({ at: Date.now(), page }, key);
  } catch {
    // quota / 隐私模式：下一次走网络。
  }
}

/** 读源码缓存。 */
export async function readSourceCache(id: string): Promise<LibrarySourceText | undefined> {
  const key = sourceKey(id);
  const local = sourceMemory.get(key);
  if (local !== undefined && Date.now() - local.at < SOURCE_TTL) return local.source;
  const db = await openDb();
  if (db === undefined) return undefined;
  return new Promise((resolve) => {
    try {
      const request = db.transaction(SOURCE_STORE, 'readonly').objectStore(SOURCE_STORE).get(key);
      request.onsuccess = () => {
        const value = request.result as { at?: number; source?: LibrarySourceText } | undefined;
        if (value?.source !== undefined && typeof value.at === 'number' && Date.now() - value.at < SOURCE_TTL) {
          sourceMemory.set(key, { at: value.at, source: value.source });
          resolve(value.source);
        } else {
          resolve(undefined);
        }
      };
      request.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/** 写源码缓存。 */
export async function writeSourceCache(id: string, source: LibrarySourceText): Promise<void> {
  const key = sourceKey(id);
  sourceMemory.set(key, { at: Date.now(), source });
  const db = await openDb();
  if (db === undefined) return;
  try {
    db.transaction(SOURCE_STORE, 'readwrite').objectStore(SOURCE_STORE).put({ at: Date.now(), source }, key);
  } catch {
    // 同页缓存。
  }
}

/** 记录当前工作区的索引摘要。 */
export async function writeIndexMeta(meta: {
  readonly revision: string;
  readonly corpusRevision: string;
  readonly updatedAt: string;
}): Promise<void> {
  const db = await openDb();
  if (db === undefined) return;
  try {
    db.transaction(META_STORE, 'readwrite').objectStore(META_STORE).put(meta, workspaceKey);
  } catch {
    // 缓存只是加速面。
  }
}

/** 记录当前页的条目元数据。 */
export async function writeIndicatorCache(items: readonly { readonly id: string }[]): Promise<void> {
  const db = await openDb();
  if (db === undefined) return;
  try {
    const tx = db.transaction(INDICATOR_STORE, 'readwrite');
    const store = tx.objectStore(INDICATOR_STORE);
    for (const item of items) store.put(item, `${workspaceKey}|${item.id}`);
  } catch {
    // 缓存只是加速面。
  }
}

/** 记录收藏状态。 */
export async function writeFavoriteCache(id: string, favorite: boolean): Promise<void> {
  const db = await openDb();
  if (db === undefined) return;
  try {
    const tx = db.transaction(FAVORITE_STORE, 'readwrite');
    const store = tx.objectStore(FAVORITE_STORE);
    if (favorite) store.put({ id, at: Date.now() }, `${workspaceKey}|${id}`);
    else store.delete(`${workspaceKey}|${id}`);
  } catch {
    // 缓存只是加速面。
  }
}

/** 跨标签页通知。 */
function channelOf(): BroadcastChannel | undefined {
  if (typeof BroadcastChannel === 'undefined') return undefined;
  if (channel === undefined) {
    try {
      channel = new BroadcastChannel('dsh-invest-indicator');
      channel.addEventListener('message', () => { void clearLocal(); });
    } catch {
      channel = undefined;
    }
  }
  return channel;
}

/** 只清本地，不再广播。 */
async function clearLocal(): Promise<void> {
  memory.clear();
  sourceMemory.clear();
  const db = await openDb();
  if (db === undefined) return;
  try {
    const tx = db.transaction([PAGE_STORE, SOURCE_STORE, META_STORE, INDICATOR_STORE, FAVORITE_STORE], 'readwrite');
    tx.objectStore(PAGE_STORE).clear();
    tx.objectStore(SOURCE_STORE).clear();
    tx.objectStore(META_STORE).clear();
    tx.objectStore(INDICATOR_STORE).clear();
    tx.objectStore(FAVORITE_STORE).clear();
  } catch {
    // 忽略。
  }
}

/** 清空（测试与来源变更后）。 */
export function clearIndicatorCache(): void {
  void clearLocal();
  try { channelOf()?.postMessage('clear'); } catch { /* 跨标签页不可用 */ }
}

/** 关闭测试里的广播通道。 */
export function closeIndicatorCacheChannel(): void {
  channel?.close();
  channel = undefined;
}
