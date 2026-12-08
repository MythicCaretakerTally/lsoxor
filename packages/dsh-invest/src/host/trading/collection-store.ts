// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 交易集合文件（accounts.json / strategies.json）的 CAS 存储。
 *
 * 读：文件不存在是第一次使用，返回空集合；JSON 坏或条目形状坏则大声抛错，
 * 绝不把坏文件当空集合覆盖。写：tmp → fsync → rename，并用 `revision` 做
 * compare-and-swap；并发保存的后来者会拿到 `stale-revision`，由页面重读。
 *
 * 读结果按**文件身份**（mtimeMs + size）缓存：交易 tab 每 10 秒读一次
 * accounts/strategies，没有缓存就是每 10 秒一次 readFile + JSON.parse + 逐条 parse。
 * 每次 read 仍先 stat，所以外部进程改文件能被察觉；写成功后整块作废，不猜新身份。
 *
 * @module dsh-invest/host/trading/collection-store
 */

import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

/** 一次读的快照。 */
export interface CollectionSnapshot<T> {
  readonly items: readonly T[];
  readonly revision: number;
}

/** 集合存储。 */
export interface CollectionStore<T> {
  read(): Promise<CollectionSnapshot<T>>;
  create(value: T, baseRevision: number): Promise<{ value: T; revision: number }>;
  /** 整表替换（带 revision CAS）。归因表这类「一组约束」用它，避免逐条改出中间态。 */
  replaceAll(values: readonly T[], baseRevision: number): Promise<{ items: readonly T[]; revision: number }>;
  update(id: string, patch: Partial<T>, baseRevision: number): Promise<{ value: T; revision: number }>;
  remove(id: string, baseRevision: number): Promise<{ revision: number }>;
}

/** 构造参数。 */
export interface CollectionStoreOptions<T> {
  readonly file: string;
  readonly key: 'accounts' | 'strategies' | 'allocations';
  readonly parse: (raw: unknown) => { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };
  readonly idOf: (value: T) => string;
}

/** 取错误码。 */
function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/** 同目录唯一临时文件。 */
function tempFor(target: string): string {
  return join(dirname(target), `.${basename(target)}.${process.pid}.${randomUUID()}.tmp`);
}

/**
 * 造一个集合存储。
 * @param options - 文件/键/解析器。
 * @returns 存储。
 */
export function createCollectionStore<T>(options: CollectionStoreOptions<T>): CollectionStore<T> {
  const { file, key, parse, idOf } = options;
  let queue: Promise<unknown> = Promise.resolve();

  const enqueue = <R>(task: () => Promise<R>): Promise<R> => {
    const next = queue.then(task);
    queue = next.then(() => undefined, () => undefined);
    return next;
  };

  // 只在读成功（含 ENOENT）之后写入。键里的路径对单实例是常量，写出来是为了
  // 让「身份」自解释：两个不同文件恰好 mtime+size 相同也不能共用一条缓存。
  const absentIdentity = `${file}\u0000absent`;
  let cached: { readonly identity: string; readonly snapshot: CollectionSnapshot<T> } | undefined;

  /** 调用方改到 `items` 数组不该污染缓存（readonly 只是类型约束）。 */
  function copyOf(snapshot: CollectionSnapshot<T>): CollectionSnapshot<T> {
    return { items: [...snapshot.items], revision: snapshot.revision };
  }

  function emptySnapshot(): CollectionSnapshot<T> {
    return { items: [], revision: 0 };
  }

  function parseSnapshot(text: string): CollectionSnapshot<T> {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new Error(`collection file corrupt: ${file}`);
    }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new Error(`collection file corrupt: ${file}`);
    }
    const record = raw as Record<string, unknown>;
    const list = record[key];
    if (!Array.isArray(list)) throw new Error(`collection file corrupt: ${file}`);
    const items: T[] = [];
    for (const item of list) {
      const parsed = parse(item);
      if (!parsed.ok) throw new Error(`collection item corrupt: ${parsed.message}`);
      items.push(parsed.value);
    }
    const revision = typeof record.revision === 'number' && Number.isSafeInteger(record.revision) ? record.revision : 0;
    return { items, revision };
  }

  async function read(): Promise<CollectionSnapshot<T>> {
    let identity: string;
    try {
      const stats = await stat(file);
      identity = `${file}\u0000${stats.mtimeMs}\u0000${stats.size}`;
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error;
      identity = absentIdentity;
    }
    if (cached !== undefined && cached.identity === identity) return copyOf(cached.snapshot);
    let snapshot: CollectionSnapshot<T>;
    if (identity === absentIdentity) {
      snapshot = emptySnapshot();
    } else {
      let text: string;
      try {
        text = await readFile(file, 'utf8');
      } catch (error) {
        if (errorCode(error) !== 'ENOENT') throw error;
        // stat 与 readFile 之间被删掉：和从未存在同样处理。
        identity = absentIdentity;
        snapshot = emptySnapshot();
        cached = { identity, snapshot };
        return copyOf(snapshot);
      }
      snapshot = parseSnapshot(text);
    }
    cached = { identity, snapshot };
    return copyOf(snapshot);
  }

  async function write(items: readonly T[], revision: number): Promise<void> {
    await mkdir(dirname(file), { recursive: true });
    const temp = tempFor(file);
    try {
      const handle = await open(temp, 'w');
      try {
        await handle.writeFile(`${JSON.stringify({ schemaVersion: 1, revision, [key]: items }, null, 2)}\n`);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temp, file);
      // 不能拿写方的 items 直接当新缓存：rename 到 stat 之间可能有别的进程再写一次，
      // 那样会把别人的 revision 盖成我们的。作废即可，下一次 read 重新 stat + 解析。
      cached = undefined;
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  }

  return {
    read,

    create(value, baseRevision) {
      return enqueue(async () => {
        const current = await read();
        if (current.revision !== baseRevision) throw new Error('stale-revision');
        const id = idOf(value);
        if (current.items.some((item) => idOf(item) === id)) throw new Error(`duplicate id: ${id}`);
        const items = [...current.items, value];
        const revision = current.revision + 1;
        await write(items, revision);
        return { value, revision };
      });
    },

    replaceAll(values, baseRevision) {
      return enqueue(async () => {
        const current = await read();
        if (current.revision !== baseRevision) throw new Error('stale-revision');
        const seen = new Set<string>();
        const parsed: T[] = [];
        for (const value of values) {
          const id = idOf(value);
          if (seen.has(id)) throw new Error(`duplicate id: ${id}`);
          seen.add(id);
          const next = parse(value);
          if (!next.ok) throw new Error(`collection item corrupt: ${next.message}`);
          parsed.push(next.value);
        }
        const revision = current.revision + 1;
        await write(parsed, revision);
        return { items: parsed, revision };
      });
    },

    update(id, patch, baseRevision) {
      return enqueue(async () => {
        const current = await read();
        if (current.revision !== baseRevision) throw new Error('stale-revision');
        const index = current.items.findIndex((item) => idOf(item) === id);
        if (index < 0) throw new Error(`not-found: ${id}`);
        const merged = { ...current.items[index], ...patch } as T;
        const parsed = parse(merged);
        if (!parsed.ok) throw new Error(`collection item corrupt: ${parsed.message}`);
        const items = [...current.items];
        items[index] = parsed.value;
        const revision = current.revision + 1;
        await write(items, revision);
        return { value: parsed.value, revision };
      });
    },

    remove(id, baseRevision) {
      return enqueue(async () => {
        const current = await read();
        if (current.revision !== baseRevision) throw new Error('stale-revision');
        const index = current.items.findIndex((item) => idOf(item) === id);
        if (index < 0) throw new Error(`not-found: ${id}`);
        const items = current.items.filter((item) => idOf(item) !== id);
        const revision = current.revision + 1;
        await write(items, revision);
        return { revision };
      });
    },
  };
}
