/**
 * 权威状态的 SQLite 信封：`<lakeRoot>/_state/invest.sqlite`。
 *
 * `_meta` 下的五份小 JSON（Intent / 结算 / 完成 / 抑制 / 列定义）与 attempt 日志都是
 * **用户数据**，和 `_cache/` 里那份「可删可重建」的缓存是两种东西，所以不共用
 * `lake.sqlite`：
 *
 * - **不自动重置**。`cache.ts` 的库版本不符 / 湖根不符 / `quick_check` 不过时会把
 *   文件改名重建；状态库这么做等于静默删掉用户的下载意图与结算事实。这里只在版本
 *   **比本代码新**时抛错（旧代码不该写新库），损坏交给 SQLite 自己报。
 * - **`synchronous=FULL`**。缓存用 NORMAL 是因为丢了能重算；Intent 与结算丢了不能。
 * - **值仍是原来那份 JSON**。每条记录的形状校验（`intents.ts` 的 `fileProblem`、
 *   `settlements.ts` 的 `first-wins`……）是契约的一部分，测试与文档按字面钉着它；
 *   信封只负责「放哪儿」，不负责「长什么样」。
 *
 * attempt 例外：它是 append-only 日志，17k 行、每次追加重写整份 JSON 不划算，所以
 * 落成实际的行（`event` 表），见 {@link StateDb.events}。
 *
 * @module dsh-invest/host/lake/state
 */

import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** 状态库的表结构版本（`PRAGMA user_version`）。 */
export const STATE_SCHEMA_VERSION = 1 as const;

/** {@link StateDb.pruneEvents} 的选项。 */
export interface PruneEventOptions {
  readonly before?: number;
  readonly orphanIds?: readonly string[];
  readonly orphanBefore?: number;
  readonly keepRecent?: number;
}

/** 库文件位置。 */
export function stateDbPath(root: string): string {
  return join(root, '_state', 'invest.sqlite');
}

/** `_state` 目录（存储汇总会用到）。 */
export function stateDir(root: string): string {
  return join(root, '_state');
}

/**
 * 一条 append-only 事件（`event` 表）。
 *
 * 与旧的 `attempts.jsonl` 一行一一对应：`attempt` 带区间与结果，`retry` 只带时刻。
 */
export interface StateEvent {
  readonly type: 'attempt' | 'retry';
  readonly intentId: string;
  readonly seriesId?: string;
  /** 市场身份；旧行没有，读侧才拆 seriesId。 */
  readonly venue?: string;
  readonly marketType?: string;
  readonly from?: number;
  readonly to?: number;
  readonly at: number;
  readonly outcome?: string;
  readonly code?: string;
  readonly message?: string;
}

/** 状态库。 */
export interface StateDb {
  /** 读一份 JSON 信封；没有这一行时 `undefined`（等价于旧实现里的 ENOENT）。 */
  read(key: string): string | undefined;
  /** 写一份 JSON 信封：单语句 upsert，自己开一个 IMMEDIATE 事务。 */
  write(key: string, value: string): void;
  /** 追加一条事件。 */
  appendEvent(event: StateEvent): void;
  /**
   * 删除旧事件（保留策略）。
   *
   * @param options.before - 删除 `at` 早于这个时刻的行。
   * @param options.orphanIds - 已不存在的 Intent id；配合 `orphanBefore` 使用。
   * @param options.orphanBefore - 只删这些 Intent 的、`at` 早于这个时刻的行。
   * @param options.keepRecent - 至多保留最近这么多条（按 seq）；超出的从最旧删。
   * @returns 删除的行数。
   */
  pruneEvents(options: PruneEventOptions): number;
  /** 事件表的行数与时间范围（统计/管理面用）。 */
  eventStats(): { count: number; oldest: number | null; newest: number | null };
  /** 事件表里出现过的全部 Intent id（算孤儿用）。 */
  intentIds(): string[];
  /** 收缩库文件（VACUUM）；必须在事务外调用。 */
  vacuum(): void;
  /** 全部事件，按写入顺序。 */
  events(): StateEvent[];
  /** 库文件字节数（存储汇总用）。 */
  bytes(): number;
  close(): void;
}

interface Row {
  [key: string]: unknown;
}

function ddl(): string {
  return `
    CREATE TABLE IF NOT EXISTS object(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS event(
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      intent_id TEXT NOT NULL,
      series_id TEXT,
      venue TEXT,
      market_type TEXT,
      from_ts INTEGER,
      to_ts INTEGER,
      at INTEGER NOT NULL,
      outcome TEXT,
      code TEXT,
      message TEXT
    );
    CREATE INDEX IF NOT EXISTS event_at ON event(at);
    CREATE INDEX IF NOT EXISTS event_intent_at ON event(intent_id, at);
    CREATE INDEX IF NOT EXISTS event_series_at ON event(series_id, at);
  `;
}

/**
 * 打开一个状态库（不缓存）。
 *
 * 由 {@link stateDbFor} 按路径复用；直接调用只在需要独立连接的测试里。
 */
/**
 * 事件表的加法迁移。
 *
 * `CREATE TABLE IF NOT EXISTS` 不给旧表加列，而 schema 版本没变时不重建库；身份列
 * 缺席就补上，旧行留空由读侧兜底。
 * @param db - 已打开的库。
 */
function ensureEventColumns(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(event)').all() as Row[];
  if (!columns.some((column) => String(column['name']) === 'venue')) db.exec('ALTER TABLE event ADD COLUMN venue TEXT');
  if (!columns.some((column) => String(column['name']) === 'market_type')) db.exec('ALTER TABLE event ADD COLUMN market_type TEXT');
}

export function openStateDb(path: string): StateDb {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
  const version = Number((db.prepare('PRAGMA user_version').get() as Row | undefined)?.['user_version'] ?? 0);
  if (version > STATE_SCHEMA_VERSION) {
    /*
     * 比本代码新的库不写：旧代码不认识新表/新列时，「看起来成功」的写入会丢字段，
     * 而且用户装回旧版就再也没法从库里读回自己的 Intent。响亮地失败。
     */
    db.close();
    throw new Error(`lake: 状态库版本 ${version} 比本代码认识的 ${STATE_SCHEMA_VERSION} 新（${path}）`);
  }
  db.exec(ddl());
  ensureEventColumns(db);
  // 临时表按连接隔离；`prune_ids` 在 prepare 前必须存在（SQLite 在 prepare 时校表）。
  db.exec('CREATE TEMP TABLE IF NOT EXISTS prune_ids(id TEXT PRIMARY KEY)');
  if (version === 0) db.exec(`PRAGMA user_version = ${STATE_SCHEMA_VERSION}`);

  const readStatement = db.prepare('SELECT value FROM object WHERE key=?');
  const writeStatement = db.prepare('INSERT OR REPLACE INTO object(key, value) VALUES(?, ?)');
  const appendStatement = db.prepare(`INSERT INTO event(
    type, intent_id, series_id, venue, market_type, from_ts, to_ts, at, outcome, code, message
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  const eventsStatement = db.prepare('SELECT * FROM event ORDER BY seq');
  const statsStatement = db.prepare('SELECT COUNT(*) AS n, MIN(at) AS oldest, MAX(at) AS newest FROM event');
  const intentsStatement = db.prepare('SELECT DISTINCT intent_id AS id FROM event');
  const pruneBefore = db.prepare('DELETE FROM event WHERE at < ?');
  const pruneOrphans = db.prepare(
    'DELETE FROM event WHERE at < ? AND intent_id IN (SELECT id FROM prune_ids)',
  );
  const pruneOverflow = db.prepare(
    'DELETE FROM event WHERE seq IN (SELECT seq FROM event ORDER BY seq ASC LIMIT ?)',
  );

  const transaction = <T>(fn: () => T): T => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      db.exec('COMMIT');
      return value;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };

  return {
    read(key: string): string | undefined {
      const row = readStatement.get(key) as Row | undefined;
      return row === undefined ? undefined : String(row['value']);
    },
    write(key: string, value: string): void {
      transaction(() => writeStatement.run(key, value));
    },
    appendEvent(event: StateEvent): void {
      transaction(() => appendStatement.run(
        event.type,
        event.intentId,
        event.seriesId ?? null,
        event.venue ?? null,
        event.marketType ?? null,
        event.from ?? null,
        event.to ?? null,
        event.at,
        event.outcome ?? null,
        event.code ?? null,
        event.message ?? null,
      ));
    },
    pruneEvents(options: PruneEventOptions): number {
      return transaction(() => {
        let removed = 0;
        if (options.before !== undefined) {
          removed += Number(pruneBefore.run(options.before).changes);
        }
        const orphans = options.orphanIds ?? [];
        if (orphans.length > 0 && options.orphanBefore !== undefined) {
          // 临时表按连接隔离；一次 prune 是单线程的，用完清空即可。
          db.exec('CREATE TEMP TABLE IF NOT EXISTS prune_ids(id TEXT PRIMARY KEY)');
          db.exec('DELETE FROM prune_ids');
          const insert = db.prepare('INSERT OR IGNORE INTO prune_ids(id) VALUES(?)');
          for (const id of orphans) insert.run(id);
          removed += Number(pruneOrphans.run(options.orphanBefore).changes);
          db.exec('DELETE FROM prune_ids');
        }
        if (options.keepRecent !== undefined) {
          const count = Number((statsStatement.get() as Row | undefined)?.['n'] ?? 0);
          if (count > options.keepRecent) {
            removed += Number(pruneOverflow.run(count - options.keepRecent).changes);
          }
        }
        return removed;
      });
    },
    eventStats(): { count: number; oldest: number | null; newest: number | null } {
      const row = statsStatement.get() as Row | undefined;
      const oldest = row?.['oldest'];
      const newest = row?.['newest'];
      return {
        count: Number(row?.['n'] ?? 0),
        oldest: typeof oldest === 'number' ? oldest : null,
        newest: typeof newest === 'number' ? newest : null,
      };
    },
    intentIds(): string[] {
      return (intentsStatement.all() as Row[]).map((row) => String(row['id']));
    },
    vacuum(): void {
      db.exec('VACUUM');
    },
    events(): StateEvent[] {
      const rows = eventsStatement.all() as Row[];
      return rows.map((row) => {
        const type = String(row['type']) === 'retry' ? 'retry' as const : 'attempt' as const;
        const seriesId = row['series_id'];
        const venue = row['venue'];
        const marketType = row['market_type'];
        const from = row['from_ts'];
        const to = row['to_ts'];
        const outcome = row['outcome'];
        const code = row['code'];
        const message = row['message'];
        return {
          type,
          intentId: String(row['intent_id']),
          ...(typeof seriesId === 'string' ? { seriesId } : {}),
          ...(typeof venue === 'string' ? { venue } : {}),
          ...(typeof marketType === 'string' ? { marketType } : {}),
          ...(typeof from === 'number' ? { from } : {}),
          ...(typeof to === 'number' ? { to } : {}),
          at: Number(row['at']),
          ...(typeof outcome === 'string' ? { outcome } : {}),
          ...(typeof code === 'string' ? { code } : {}),
          ...(typeof message === 'string' ? { message } : {}),
        };
      });
    },
    bytes(): number {
      const page = db.prepare('PRAGMA page_count').get() as Row | undefined;
      const size = db.prepare('PRAGMA page_size').get() as Row | undefined;
      return Number(page?.['page_count'] ?? 0) * Number(size?.['page_size'] ?? 0);
    },
    close(): void {
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch {
        // 关库时的维护失败不改变「已经提交的数据是安全的」
      }
      db.close();
    },
  };
}

/**
 * 一个湖根的状态库。
 *
 * 进程内按路径复用同一条连接：状态读写在 `intents.ts` / `settlements.ts` / 调度器
 * 的好几处，各开一条连接会互相抢 WAL 写锁。
 */
const handles = new Map<string, StateDb>();

/** 取（必要时打开并创建）某个湖根的状态库。 */
export function stateDbFor(root: string): StateDb {
  const path = stateDbPath(root);
  const existing = handles.get(path);
  if (existing !== undefined) return existing;
  const opened = openStateDb(path);
  handles.set(path, opened);
  return opened;
}

/**
 * 只在库已经在的时候打开它；没有就返回 `undefined`（**不建目录、不建库**）。
 *
 * 读路径用它：一个只读实例、或一次「这个湖还没建过」的查询，不该因为「读了一下」
 * 就在用户的湖里造出 `_state/`。写路径仍走 {@link stateDbFor}。
 */
export function existingStateDb(root: string): StateDb | undefined {
  const path = stateDbPath(root);
  const existing = handles.get(path);
  if (existing !== undefined) return existing;
  if (!existsSync(path)) return undefined;
  return stateDbFor(root);
}

/**
 * 读一份 JSON 信封，库不存在时当「没有这一行」。
 *
 * 各 store 的读入口都用它：只有写会创建库。
 */
export function readState(root: string, key: string): string | undefined {
  return existingStateDb(root)?.read(key);
}

/** 关掉并忘掉全部状态库（运行时 stop 时调用）。 */
export function closeStateDbs(): void {
  for (const handle of handles.values()) {
    try {
      handle.close();
    } catch {
      // 已关闭 / 已删盘：不该挡住停机
    }
  }
  handles.clear();
}
