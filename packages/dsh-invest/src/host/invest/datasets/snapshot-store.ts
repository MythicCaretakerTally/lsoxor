// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * dataset 帧的落盘快照：`$DSH_HOME/invest/cache/datasets.sqlite`。
 *
 * hub 里的 `last` 只留 30s，reader 的 last-good 只在内存里 —— 于是进程一重启、
 * 换一个浏览器、或者某条榜这台机器还没开过，页面就只能从骨架开始等上游；上游在
 * 退避时更是直接失败，明明几小时前才取到过同一份数据。这一层把「最后一次成功
 * 投递的帧」按 topic 键存下来，让下一次订阅能先拿到它。
 *
 * 四条纪律：
 *
 * 1. **读不造东西。** 文件不存在时读返回 undefined；读路径不 `mkdir`、不建表。
 * 2. **坏库不影响取数。** 打不开/坏行/JSON 不认都只返回 undefined 或跳过该行，
 *    缓存是可丢的加速层，不是正确性的一部分。
 * 3. **写不挡热路径。** `node:sqlite` 是同步 API，所以 `put` 只入队，由定时器
 *    批量落盘；一次写失败丢掉这一批并 warn，不重排无限重试。
 * 4. **有界。** 条目数、单条字节、总字节、年龄四个上限都在这里守。
 *
 * 回放的帧一律带 `stale: true`：盘上那份不可能是「刚推来的」。
 *
 * @module dsh-invest/host/invest/datasets/snapshot-store
 */

import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DatasetEvent } from '../../../shared/invest/dataset.ts';

/** 一个 topic 最多存多少条。 */
export const DATASET_SNAPSHOT_MAX_ENTRIES = 256;

/** 单条载荷上限；与 dataset 单份载荷上限同值。 */
export const DATASET_SNAPSHOT_MAX_ENTRY_BYTES = 512 * 1024;

/** 整表上限。 */
export const DATASET_SNAPSHOT_MAX_TOTAL_BYTES = 24 * 1024 * 1024;

/** 一条快照最多能用多久。 */
export const DATASET_SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** 写回合并窗口。 */
export const DATASET_SNAPSHOT_FLUSH_MS = 500;

/** 落盘快照面。 */
export interface DatasetSnapshotStore {
  /** 读一条；文件不存在、过期、版本不符、坏行都返回 undefined。 */
  get(key: string, version?: number): DatasetEvent | undefined;
  /** 记下这一帧并安排写回；同一 key 后写覆盖先写。 */
  put(key: string, event: DatasetEvent, version?: number): void;
  /** 立刻写回待发条目；失败丢掉这一批。 */
  flush(): void;
  /** 写回并关连接；幂等。 */
  dispose(): void;
}

/** 构造参数。 */
export interface DatasetSnapshotStoreOptions {
  /** 库文件绝对路径。 */
  readonly file: string;
  /** 时钟（测试注入）。 */
  readonly now?: () => number;
  /** 条目上限；缺省 {@link DATASET_SNAPSHOT_MAX_ENTRIES}。 */
  readonly maxEntries?: number;
  /** 单条字节上限；缺省 {@link DATASET_SNAPSHOT_MAX_ENTRY_BYTES}。 */
  readonly maxEntryBytes?: number;
  /** 整表字节上限；缺省 {@link DATASET_SNAPSHOT_MAX_TOTAL_BYTES}。 */
  readonly maxTotalBytes?: number;
  /** 年龄上限；缺省 {@link DATASET_SNAPSHOT_MAX_AGE_MS}。 */
  readonly maxAgeMs?: number;
  /** 写回窗口；缺省 {@link DATASET_SNAPSHOT_FLUSH_MS}。 */
  readonly flushMs?: number;
  /** 诊断出口；缺省静默。 */
  readonly warn?: (message: string) => void;
}

/** 待写的一条。 */
interface PendingWrite {
  readonly payload: string;
  readonly asOf: number;
  readonly savedAt: number;
  readonly version: number;
}

const DDL = `CREATE TABLE IF NOT EXISTS dataset_snapshot (
  key      TEXT    PRIMARY KEY,
  payload  TEXT    NOT NULL,
  as_of    INTEGER NOT NULL,
  saved_at INTEGER NOT NULL,
  version  INTEGER NOT NULL DEFAULT 0
)`;

/** 旧库补列；列已存在时 SQLite 抛错，忽略即可。 */
const DDL_MIGRATE = 'ALTER TABLE dataset_snapshot ADD COLUMN version INTEGER NOT NULL DEFAULT 0';

const DDL_INDEX = 'CREATE INDEX IF NOT EXISTS dataset_snapshot_saved_at ON dataset_snapshot (saved_at)';

const UPSERT = 'INSERT INTO dataset_snapshot (key, payload, as_of, saved_at, version)'
  + ' VALUES (?, ?, ?, ?, ?)'
  + ' ON CONFLICT(key) DO UPDATE SET'
  + ' payload = excluded.payload, as_of = excluded.as_of,'
  + ' saved_at = excluded.saved_at, version = excluded.version';

const SELECT_ONE = 'SELECT payload, saved_at, version FROM dataset_snapshot WHERE key = ?';

const PRAGMAS = 'PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;';

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 载荷里能活下来的那几段；`stale` 不写，回放时统一标旧。 */
function frameOf(event: DatasetEvent): Record<string, unknown> {
  return {
    data: event.data,
    asOf: event.asOf,
    ...(event.source === undefined ? {} : { source: event.source }),
    ...(event.degraded === true ? { degraded: true } : {}),
  };
}

/** 读一行；形状不认就给 undefined。 */
function eventOf(raw: string): DatasetEvent | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const record = parsed as Record<string, unknown>;
  const data = record['data'];
  const asOf = record['asOf'];
  if (data === null || data === undefined) return undefined;
  if (typeof asOf !== 'number' || !Number.isFinite(asOf)) return undefined;
  return {
    data,
    asOf,
    // 盘上那份不可能是刚推来的：即使保存时是新鲜的，现在也已经旧了。
    stale: true,
    ...(typeof record['source'] === 'string' ? { source: record['source'] } : {}),
    ...(record['degraded'] === true ? { degraded: true as const } : {}),
  };
}

/**
 * 造一份落盘快照。
 * @param options - 路径、上限、时钟与诊断出口。
 * @returns 快照面。
 */
export function createDatasetSnapshotStore(options: DatasetSnapshotStoreOptions): DatasetSnapshotStore {
  const { file } = options;
  const now = options.now ?? (() => Date.now());
  const maxEntries = Math.max(1, options.maxEntries ?? DATASET_SNAPSHOT_MAX_ENTRIES);
  const maxEntryBytes = Math.max(1, options.maxEntryBytes ?? DATASET_SNAPSHOT_MAX_ENTRY_BYTES);
  const maxTotalBytes = Math.max(1, options.maxTotalBytes ?? DATASET_SNAPSHOT_MAX_TOTAL_BYTES);
  const maxAgeMs = Math.max(1, options.maxAgeMs ?? DATASET_SNAPSHOT_MAX_AGE_MS);
  const flushMs = Math.max(0, options.flushMs ?? DATASET_SNAPSHOT_FLUSH_MS);
  const warn = options.warn ?? (() => {});

  const pending = new Map<string, PendingWrite>();
  let db: DatabaseSync | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  /** 连续失败只报一次；下一次成功再重新武装。 */
  let warned = false;

  const report = (message: string): void => {
    if (warned) return;
    warned = true;
    warn(`dataset 快照缓存: ${message}`);
  };

  /** 打开库；`create` 为假时只在文件存在时打开（读不造东西）。 */
  const open = (create: boolean): DatabaseSync | undefined => {
    if (db !== undefined) return db;
    if (!create && !existsSync(file)) return undefined;
    try {
      if (create) mkdirSync(dirname(file), { recursive: true });
      const database = new DatabaseSync(file);
      database.exec(PRAGMAS);
      db = database;
      return database;
    } catch (error) {
      report(`打不开(${describeError(error)})`);
      return undefined;
    }
  };

  /** 坏库不是用户数据：改名留一份现场后重建。 */
  const moveAside = (): void => {
    const target = `${file}.corrupt-${Date.now()}`;
    try {
      renameSync(file, target);
    } catch {
      return;
    }
    for (const suffix of ['-wal', '-shm']) {
      try {
        renameSync(`${file}${suffix}`, `${target}${suffix}`);
      } catch {
        // 没有 sidecar 是常态。
      }
    }
  };

  const closeQuietly = (): void => {
    if (db === undefined) return;
    try {
      db.close();
    } catch {
      // 关不上也不影响结论。
    }
    db = undefined;
  };

  const ensureSchema = (database: DatabaseSync): void => {
    database.exec(DDL);
    // 旧库没有 version 列；补列失败只说明已经有它。
    try {
      database.exec(DDL_MIGRATE);
    } catch {
      // 列已存在。
    }
    database.exec(DDL_INDEX);
  };

  const writeBatch = (): void => {
    if (pending.size === 0) return;
    const batch = [...pending.entries()];
    pending.clear();
    let database = open(true);
    if (database === undefined) return;
    const at = now();
    try {
      ensureSchema(database);
      database.exec('BEGIN IMMEDIATE');
      const statement = database.prepare(UPSERT);
      for (const [key, entry] of batch) {
        statement.run(key, entry.payload, entry.asOf, entry.savedAt, entry.version);
      }
      database.prepare('DELETE FROM dataset_snapshot WHERE saved_at < ?').run(at - maxAgeMs);
      const count = Number((database.prepare('SELECT COUNT(*) AS n FROM dataset_snapshot').get() as { n?: number } | undefined)?.n ?? 0);
      if (count > maxEntries) {
        database.prepare(
          'DELETE FROM dataset_snapshot WHERE key IN'
          + ' (SELECT key FROM dataset_snapshot ORDER BY saved_at ASC LIMIT ?)',
        ).run(count - maxEntries);
      }
      const sized = database.prepare(
        'SELECT key AS k, LENGTH(CAST(payload AS BLOB)) AS bytes FROM dataset_snapshot'
        + ' ORDER BY saved_at DESC',
      ).all() as { k?: string; bytes?: number }[];
      let total = 0;
      const overflow: string[] = [];
      for (const row of sized) {
        total += Number(row.bytes ?? 0);
        if (total > maxTotalBytes && typeof row.k === 'string') overflow.push(row.k);
      }
      if (overflow.length > 0) {
        database.prepare(
          `DELETE FROM dataset_snapshot WHERE key IN (${overflow.map(() => '?').join(', ')})`,
        ).run(...overflow);
      }
      database.exec('COMMIT');
      warned = false;
    } catch (error) {
      try {
        database.exec('ROLLBACK');
      } catch {
        // 事务可能已经因为错误自己回滚了。
      }
      // 坏库只重建一次：下一次写会重新打开。
      if (/malformed|not a database|corrupt/i.test(describeError(error))) {
        closeQuietly();
        moveAside();
      }
      report(`写回失败(${describeError(error)})`);
    }
  };

  return {
    get(key, version) {
      if (disposed) return undefined;
      const database = open(false);
      if (database === undefined) return undefined;
      let row: { payload?: unknown; saved_at?: unknown; version?: unknown } | undefined;
      try {
        row = database.prepare(SELECT_ONE).get(key) as
          | { payload?: unknown; saved_at?: unknown; version?: unknown }
          | undefined;
      } catch {
        // 旧库没有 version 列：缓存按未命中处理，下一次写会补列。
        return undefined;
      }
      if (row === undefined || typeof row.payload !== 'string') return undefined;
      const savedAt = Number(row.saved_at);
      if (!Number.isFinite(savedAt) || now() - savedAt > maxAgeMs) return undefined;
      if (version !== undefined && Number(row.version) !== version) return undefined;
      return eventOf(row.payload);
    },

    put(key, event, version) {
      if (disposed) return;
      let payload: string;
      try {
        const frame = frameOf(event);
        const text = JSON.stringify(frame);
        if (text === undefined) return;
        payload = text;
      } catch {
        return;
      }
      // 按 UTF-8 字节算，和 SQL 侧的整表预算同一把尺。
      const bytes = Buffer.byteLength(payload, 'utf8');
      if (bytes > maxEntryBytes) return;
      pending.set(key, { payload, asOf: event.asOf, savedAt: now(), version: version ?? 1 });
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        writeBatch();
      }, flushMs);
      timer.unref?.();
    },

    flush() {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      writeBatch();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      writeBatch();
      closeQuietly();
    },
  };
}
