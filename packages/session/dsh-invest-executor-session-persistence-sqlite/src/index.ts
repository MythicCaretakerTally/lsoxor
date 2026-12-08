// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * executor session 的 SQLite 后端。
 *
 * 一个会话一个库：`<root>/<encoded id>/session.sqlite`，与 JSONL 的 `session.jsonl` /
 * `session.lock` 在同一个会话目录里。表形状保持原样（`session_id` 仍是主键），但每个库
 * 只装一条会话，读写和检查点不再跨会话共用一个文件。
 *
 * 单写者沿用 JSONL 后端的同一把目录锁（`<root>/<encoded id>/session.lock`）：
 * 两种后端指向同一批会话目录，锁文件必须同名，迁移期间才不会出现两个写者。
 *
 * 迁移：旧版共享库 `<root>/sessions.sqlite` 在首次访问时按会话拆进各自的目录，完成后
 * 写 `<root>/sessions.sqlite.migrated` 作为一次性标记，旧库原样留在原处（不删用户数据）。
 *
 * @module dsh-invest-executor-session-persistence-sqlite
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import {
  executorSessionStateOf,
  parseExecutorEvent,
  parseExecutorSessionHeader,
  type ExecutorEvent,
  type ExecutorSessionHeader,
  type ExecutorSessionState,
} from 'dsh-invest-executor-session-format';
import {
  PersistenceError,
  type ExecutorSessionCheckpoint,
  type ExecutorSessionPersistence,
  type ExecutorSessionReadOptions,
  type ExecutorSessionStat,
  type ExecutorSessionSummary,
  type ExecutorSessionWriter,
} from 'dsh-invest-executor-session-persistence';
import {
  acquireSessionLock,
  sessionDirectory,
  sessionFile,
  type SessionLock,
} from 'dsh-invest-executor-session-persistence-jsonl';

/** 表结构版本；比本代码新时拒绝打开。 */
export const EXECUTOR_SESSION_SCHEMA_VERSION = 2;

/** 每个会话目录里的库文件名。 */
const SESSION_DATABASE_FILE = 'session.sqlite';
/** 旧版共享库：`<root>/sessions.sqlite`。 */
const LEGACY_DATABASE_FILE = 'sessions.sqlite';
/** 旧库迁移完成标记；旧库本身不动。 */
const LEGACY_MIGRATION_MARKER = 'sessions.sqlite.migrated';
/** 同时打开的库上限；会话很多时按 LRU 关闭，正在写的会话不关。 */
const MAX_OPEN_DATABASES = 16;

export interface SqliteExecutorSessionPersistenceOptions {
  /** 会话根目录（与 JSONL 后端同一个根）。 */
  readonly root: string;
  /** 诊断出口；迁移或列表时遇到坏库/坏日志用它，不阻断其余会话。 */
  readonly onWarning?: (message: string) => void;
  /** 第一次为一个会话建库时，把同目录的 JSONL 日志导入；缺省 true。 */
  readonly importJsonl?: boolean;
}

interface SessionRow {
  readonly session_id: string;
  readonly header: string;
  readonly purpose: string | null;
  readonly strategy_id: string | null;
  readonly created_at: number;
  readonly last_seq: number;
  readonly state: string;
  readonly title: string | null;
  readonly agents: string;
  readonly updated_at: number | null;
}

interface Statements {
  readonly insertSession: StatementSync;
  readonly insertSessionIfAbsent: StatementSync;
  readonly selectSession: StatementSync;
  readonly updateSession: StatementSync;
  readonly insertEvent: StatementSync;
  readonly insertEventIfAbsent: StatementSync;
  readonly selectRange: StatementSync;
  readonly selectSummaries: StatementSync;
  readonly upsertCheckpoint: StatementSync;
  readonly selectCheckpoint: StatementSync;
  readonly selectCheckpointAt: StatementSync;
  readonly pruneAnchors: StatementSync;
  readonly meta: StatementSync;
  readonly setMeta: StatementSync;
}

interface Store {
  readonly db: DatabaseSync;
  readonly statements: Statements;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS session(
  session_id TEXT PRIMARY KEY,
  header TEXT NOT NULL,
  purpose TEXT,
  strategy_id TEXT,
  created_at INTEGER NOT NULL,
  last_seq INTEGER NOT NULL,
  state TEXT NOT NULL,
  title TEXT,
  agents TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS event(
  session_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  at INTEGER NOT NULL,
  type TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY(session_id, seq)
);
CREATE INDEX IF NOT EXISTS event_type ON event(session_id, type, seq);
CREATE TABLE IF NOT EXISTS checkpoint(
  session_id TEXT NOT NULL,
  as_of_seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  state_version INTEGER NOT NULL,
  header_digest TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  chat_baseline TEXT,
  PRIMARY KEY(session_id, as_of_seq)
);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

function io(detail: string, cause?: unknown): PersistenceError {
  return new PersistenceError('io', detail, cause === undefined ? undefined : { cause });
}

function asPersistence(error: unknown): PersistenceError {
  if (error instanceof PersistenceError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('UNIQUE constraint failed')) return new PersistenceError('duplicate', message);
  return io(message, error);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface Meta {
  state: ExecutorSessionState;
  title?: string;
  agents: string[];
  updatedAt?: number;
}

function metaOf(events: readonly ExecutorEvent[], initial: ExecutorSessionState, initialAgents: readonly string[]): Meta {
  let state = initial;
  let title: string | undefined;
  let updatedAt: number | undefined;
  const agents = [...initialAgents];
  for (const event of events) {
    state = executorSessionStateOf(event.type) ?? state;
    updatedAt = event.at;
    const data = event.data;
    if (event.type === 'title/title' && data !== null && typeof data === 'object' && !Array.isArray(data)) {
      const value = (data as Record<string, unknown>)['title'];
      if (typeof value === 'string' && value !== '') title = value;
      continue;
    }
    if (event.type !== 'link/agent-opened' && event.type !== 'link/agent-closed') continue;
    if (data === null || typeof data !== 'object' || Array.isArray(data)) continue;
    const agent = (data as Record<string, unknown>)['agentSessionId'];
    if (typeof agent !== 'string' || agent === '') continue;
    const index = agents.indexOf(agent);
    if (event.type === 'link/agent-opened') {
      if (index < 0) agents.push(agent);
    } else if (index >= 0) {
      agents.splice(index, 1);
    }
  }
  return {
    state,
    agents,
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(title === undefined ? {} : { title }),
  };
}

function rangeOptions(options: ExecutorSessionReadOptions): { from: number; to: number; limit: number } {
  return {
    from: options.fromSeq ?? 1,
    to: options.toSeq ?? Number.MAX_SAFE_INTEGER,
    limit: options.limit === undefined ? -1 : Math.max(0, options.limit),
  };
}

function textOf(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return null;
  return String(value);
}

function numberOf(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  return fallback;
}

/** 造一个 SQLite 后端；每个会话的库文件惰性打开。 */
export function createSqliteExecutorSessionPersistence(
  options: SqliteExecutorSessionPersistenceOptions,
): ExecutorSessionPersistence {
  const root = options.root;
  const warn = options.onWarning ?? ((): void => undefined);
  const importJsonl = options.importJsonl ?? true;

  /** 按库文件路径缓存连接；插入顺序即 LRU 顺序。 */
  const stores = new Map<string, Store>();
  /** 正在写的会话；它们的连接不能被 LRU 关掉。 */
  const busy = new Set<string>();

  function remember(file: string, store: Store): void {
    stores.delete(file);
    stores.set(file, store);
    for (const [key, value] of stores) {
      if (stores.size <= MAX_OPEN_DATABASES) break;
      if (busy.has(key)) continue;
      try {
        value.db.close();
      } catch {
        // 关不掉的旧连接不影响新的；下一次淘汰再试。
      }
      stores.delete(key);
    }
  }

  function prepare(database: DatabaseSync): Statements {
    const version = Number(
      (database.prepare('PRAGMA user_version').get() as { user_version?: unknown } | undefined)?.user_version ?? 0,
    );
    if (version > EXECUTOR_SESSION_SCHEMA_VERSION) {
      throw io(`session database schema ${String(version)} is newer than ${String(EXECUTOR_SESSION_SCHEMA_VERSION)}`);
    }
    if (version < 2) {
      // 检查点是缓存；旧表没有 (session_id, as_of_seq) 复合键，直接丢掉重建。
      database.exec('DROP TABLE IF EXISTS checkpoint');
    }
    database.exec(SCHEMA);
    database.exec(`PRAGMA user_version = ${String(EXECUTOR_SESSION_SCHEMA_VERSION)}`);
    return {
      insertSession: database.prepare(
        'INSERT INTO session(session_id, header, purpose, strategy_id, created_at, last_seq, state, title, agents, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ),
      insertSessionIfAbsent: database.prepare(
        'INSERT OR IGNORE INTO session(session_id, header, purpose, strategy_id, created_at, last_seq, state, title, agents, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ),
      selectSession: database.prepare('SELECT * FROM session WHERE session_id = ?'),
      updateSession: database.prepare('UPDATE session SET last_seq = ?, state = ?, title = ?, agents = ?, updated_at = ? WHERE session_id = ?'),
      insertEvent: database.prepare('INSERT INTO event(session_id, seq, at, type, body) VALUES (?, ?, ?, ?, ?)'),
      insertEventIfAbsent: database.prepare('INSERT OR IGNORE INTO event(session_id, seq, at, type, body) VALUES (?, ?, ?, ?, ?)'),
      selectRange: database.prepare(
        'SELECT body FROM event WHERE session_id = ? AND seq >= ? AND seq <= ? ORDER BY seq LIMIT ?',
      ),
      selectSummaries: database.prepare(
        'SELECT session_id, created_at, last_seq, state, title, agents, updated_at FROM session ORDER BY created_at, session_id',
      ),
      upsertCheckpoint: database.prepare(
        `INSERT INTO checkpoint(session_id, as_of_seq, kind, state_version, header_digest, snapshot, chat_baseline)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id, as_of_seq) DO UPDATE SET
           kind = excluded.kind,
           state_version = excluded.state_version,
           header_digest = excluded.header_digest,
           snapshot = excluded.snapshot,
           chat_baseline = excluded.chat_baseline`,
      ),
      selectCheckpoint: database.prepare(
        'SELECT * FROM checkpoint WHERE session_id = ? ORDER BY as_of_seq DESC LIMIT 1',
      ),
      selectCheckpointAt: database.prepare(
        'SELECT * FROM checkpoint WHERE session_id = ? AND as_of_seq <= ? ORDER BY as_of_seq DESC LIMIT 1',
      ),
      pruneAnchors: database.prepare(
        `DELETE FROM checkpoint WHERE session_id = ? AND as_of_seq NOT IN
           (SELECT as_of_seq FROM checkpoint WHERE session_id = ? ORDER BY as_of_seq DESC LIMIT 32)`,
      ),
      meta: database.prepare('SELECT value FROM meta WHERE key = ?'),
      setMeta: database.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING'),
    };
  }

  /** 打开已有库；`create` 为真时允许建库。 */
  function storeAt(file: string, create: boolean): Store | undefined {
    const cached = stores.get(file);
    if (cached !== undefined) {
      stores.delete(file);
      stores.set(file, cached);
      return cached;
    }
    if (!create && !existsSync(file)) return undefined;
    const database = new DatabaseSync(file);
    try {
      database.exec('PRAGMA journal_mode = WAL');
      database.exec('PRAGMA synchronous = FULL');
      database.exec('PRAGMA busy_timeout = 5000');
      const opened: Store = { db: database, statements: prepare(database) };
      remember(file, opened);
      return opened;
    } catch (error) {
      database.close();
      throw asPersistence(error);
    }
  }

  function directoryOf(sessionId: string): string {
    try {
      return sessionDirectory(root, sessionId);
    } catch (error) {
      throw asPersistence(error);
    }
  }

  function databaseFileOf(directory: string): string {
    return join(directory, SESSION_DATABASE_FILE);
  }

  function insertSessionRow(
    statements: Statements,
    header: ExecutorSessionHeader,
    lastSeq: number,
    state: ExecutorSessionState,
  ): void {
    statements.insertSession.run(
      header.sessionId,
      JSON.stringify(header),
      header.purpose ?? null,
      header.strategy?.strategyId ?? null,
      header.createdAt,
      lastSeq,
      state,
      null,
      JSON.stringify(header.agents),
      null,
    );
  }

  /**
   * 把同一会话目录里的 JSONL 日志导进它的库；库已存在时什么都不做。
   *
   * 返回「这个目录里现在有没有可读的库」：坏日志只告警，不建库也不阻断其余会话。
   */
  function importJsonlSession(directory: string): boolean {
    if (!importJsonl) return false;
    const file = databaseFileOf(directory);
    if (existsSync(file)) return true;
    let text: string;
    try {
      text = readFileSync(sessionFile(directory), 'utf8');
    } catch {
      return false;
    }
    const lines = text.split('\n').filter((line) => line !== '');
    const headerLine = lines[0];
    if (headerLine === undefined) return false;
    let header: ExecutorSessionHeader;
    let events: ExecutorEvent[];
    try {
      header = parseExecutorSessionHeader(JSON.parse(headerLine) as unknown);
      events = lines.slice(1).map((line) => parseExecutorEvent(JSON.parse(line) as unknown));
    } catch (error) {
      warn(`skip unreadable JSONL session ${basename(directory)}: ${describe(error)}`);
      return false;
    }
    const store = storeAt(file, true);
    if (store === undefined) return false;
    if (store.statements.selectSession.get(header.sessionId) !== undefined) return true;
    const meta = metaOf(events, 'created', header.agents);
    store.db.exec('BEGIN IMMEDIATE');
    try {
      store.statements.insertSession.run(
        header.sessionId,
        JSON.stringify(header),
        header.purpose ?? null,
        header.strategy?.strategyId ?? null,
        header.createdAt,
        events.at(-1)?.seq ?? 0,
        meta.state,
        meta.title ?? null,
        JSON.stringify(meta.agents),
        meta.updatedAt ?? null,
      );
      for (const event of events) {
        store.statements.insertEvent.run(header.sessionId, event.seq, event.at, event.type, JSON.stringify(event));
      }
      store.statements.setMeta.run('legacy_jsonl_imported', String(Date.now()));
      store.db.exec('COMMIT');
    } catch (error) {
      store.db.exec('ROLLBACK');
      warn(`skip conflicting JSONL session ${basename(directory)}: ${describe(error)}`);
    }
    return true;
  }

  /** 旧共享库的一行会话拆进自己的库；重复执行安全（INSERT OR IGNORE / UPSERT）。 */
  function migrateSessionRow(legacy: DatabaseSync, row: Record<string, unknown>): void {
    const sessionId = textOf(row['session_id']);
    if (sessionId === null || sessionId === '') throw new Error('session row has no id');
    const directory = sessionDirectory(root, sessionId);
    mkdirSync(directory, { recursive: true });
    const store = storeAt(databaseFileOf(directory), true);
    if (store === undefined) throw new Error('cannot open session database');
    const header = textOf(row['header']);
    if (header === null) throw new Error(`session ${sessionId} has no header`);
    const events = legacy
      .prepare('SELECT seq, at, type, body FROM event WHERE session_id = ? ORDER BY seq')
      .all(sessionId) as Array<Record<string, unknown>>;
    let checkpoints: Array<Record<string, unknown>>;
    try {
      checkpoints = legacy
        .prepare('SELECT * FROM checkpoint WHERE session_id = ? ORDER BY as_of_seq')
        .all(sessionId) as Array<Record<string, unknown>>;
    } catch {
      // 更老的库只有单条检查点、甚至没有 kind 列；没有就算了，检查组可以重建。
      checkpoints = [];
    }
    store.db.exec('BEGIN IMMEDIATE');
    try {
      store.statements.insertSessionIfAbsent.run(
        sessionId,
        header,
        textOf(row['purpose']),
        textOf(row['strategy_id']),
        numberOf(row['created_at'], 0),
        numberOf(row['last_seq'], events.at(-1) === undefined ? 0 : numberOf(events.at(-1)!['seq'], 0)),
        textOf(row['state']) ?? 'created',
        textOf(row['title']),
        textOf(row['agents']) ?? '[]',
        row['updated_at'] === null || row['updated_at'] === undefined ? null : numberOf(row['updated_at'], 0),
      );
      for (const event of events) {
        store.statements.insertEventIfAbsent.run(
          sessionId,
          numberOf(event['seq'], 0),
          numberOf(event['at'], 0),
          textOf(event['type']) ?? 'unknown',
          textOf(event['body']) ?? '{}',
        );
      }
      for (const checkpoint of checkpoints) {
        store.statements.upsertCheckpoint.run(
          sessionId,
          numberOf(checkpoint['as_of_seq'], 0),
          textOf(checkpoint['kind']) === 'anchor' ? 'anchor' : 'full',
          numberOf(checkpoint['state_version'], 1),
          textOf(checkpoint['header_digest']) ?? '',
          textOf(checkpoint['snapshot']) ?? 'null',
          textOf(checkpoint['chat_baseline']),
        );
      }
      store.db.exec('COMMIT');
    } catch (error) {
      store.db.exec('ROLLBACK');
      throw error;
    }
  }

  function openLegacyDatabase(file: string): DatabaseSync {
    try {
      return new DatabaseSync(file, { readOnly: true });
    } catch {
      // 旧库可能是 WAL 模式且 -shm 缺失，只读打不开；退回普通打开（仍只做 SELECT）。
      return new DatabaseSync(file);
    }
  }

  /** 一次性把 `<root>/sessions.sqlite` 拆进各会话目录；旧库留在原处。 */
  function migrateLegacyDatabase(): void {
    const marker = join(root, LEGACY_MIGRATION_MARKER);
    if (existsSync(marker)) return;
    const legacyFile = join(root, LEGACY_DATABASE_FILE);
    if (!existsSync(legacyFile)) return;
    let legacy: DatabaseSync;
    try {
      legacy = openLegacyDatabase(legacyFile);
    } catch (error) {
      warn(`cannot open legacy session database ${legacyFile}: ${describe(error)}`);
      return;
    }
    let sessions = 0;
    let failed = false;
    try {
      const tables = new Set(
        (legacy.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name?: unknown }>)
          .map((row) => textOf(row.name)),
      );
      if (!tables.has('session') || !tables.has('event')) {
        warn(`legacy session database ${legacyFile} has no session table; leaving it in place`);
        return;
      }
      const rows = legacy
        .prepare('SELECT * FROM session ORDER BY created_at, session_id')
        .all() as Array<Record<string, unknown>>;
      for (const row of rows) {
        try {
          migrateSessionRow(legacy, row);
          sessions += 1;
        } catch (error) {
          failed = true;
          warn(`skip migrating session ${String(row['session_id'])}: ${describe(error)}`);
        }
      }
    } catch (error) {
      warn(`cannot migrate legacy session database ${legacyFile}: ${describe(error)}`);
      return;
    } finally {
      legacy.close();
    }
    if (failed) return;
    try {
      const temporary = `${marker}.${String(process.pid)}.tmp`;
      writeFileSync(temporary, `${JSON.stringify({ migratedAt: Date.now(), source: legacyFile, sessions })}\n`);
      renameSync(temporary, marker);
    } catch (error) {
      warn(`cannot mark legacy session database migration: ${describe(error)}`);
    }
  }

  let migration: Promise<void> | undefined;
  function ensureMigration(): Promise<void> {
    migration ??= Promise.resolve().then(() => {
      try {
        migrateLegacyDatabase();
      } catch (error) {
        warn(`legacy session database migration failed: ${describe(error)}`);
      }
    });
    return migration;
  }

  /**
   * 找到（必要时建立）一个会话的库。
   *
   * 库不存在时先把同目录的 JSONL 导进来（那是旧后端的日志）；`create` 为真时再建空库。
   * `create` 为假且两边都没有时返回 undefined，读路径不留下空目录或空库。
   */
  async function storeForSession(sessionId: string, create: boolean): Promise<Store | undefined> {
    await ensureMigration();
    const directory = directoryOf(sessionId);
    const file = databaseFileOf(directory);
    let store = storeAt(file, false);
    if (store === undefined) {
      importJsonlSession(directory);
      store = storeAt(file, false);
    }
    if (store === undefined && create) {
      mkdirSync(directory, { recursive: true });
      store = storeAt(file, true);
    }
    return store;
  }

  function checkpointOf(value: unknown): ExecutorSessionCheckpoint | undefined {
    const row = value as
      | { session_id: string; as_of_seq: number; kind: string; state_version: number; header_digest: string; snapshot: string; chat_baseline: string | null }
      | undefined;
    if (row === undefined) return undefined;
    return {
      sessionId: row.session_id,
      asOfSeq: row.as_of_seq,
      kind: row.kind === 'anchor' ? 'anchor' : 'full',
      stateVersion: row.state_version,
      headerDigest: row.header_digest,
      snapshot: JSON.parse(row.snapshot) as unknown,
      ...(row.chat_baseline === null ? {} : { chatBaseline: JSON.parse(row.chat_baseline) as unknown }),
    } satisfies ExecutorSessionCheckpoint;
  }

  function rowOf(statements: Statements, sessionId: string): SessionRow {
    const row = statements.selectSession.get(sessionId) as SessionRow | undefined;
    if (row === undefined) throw new PersistenceError('not-found', sessionId);
    return row;
  }

  function makeWriter(
    statements: Statements,
    database: DatabaseSync,
    file: string,
    header: ExecutorSessionHeader,
    lock: SessionLock,
    lastSeq: number,
    state: ExecutorSessionState,
  ): ExecutorSessionWriter {
    let closed = false;
    let tail = lastSeq;
    let lifecycle = state;
    let agents = [...header.agents];
    {
      const row = statements.selectSession.get(header.sessionId) as SessionRow | undefined;
      if (row !== undefined) agents = JSON.parse(row.agents) as string[];
    }
    return {
      sessionId: header.sessionId,
      header,
      async append(events) {
        if (closed) throw new PersistenceError('closed', header.sessionId);
        if (events.length === 0) return;
        for (let index = 0; index < events.length; index += 1) {
          if (events[index]!.seq !== tail + index + 1) {
            throw new PersistenceError('duplicate', `expected seq ${String(tail + index + 1)} at index ${String(index)}`);
          }
        }
        database.exec('BEGIN IMMEDIATE');
        try {
          for (const event of events) {
            statements.insertEvent.run(header.sessionId, event.seq, event.at, event.type, JSON.stringify(event));
          }
          const meta = metaOf(events, lifecycle, agents);
          statements.updateSession.run(
            events.at(-1)!.seq,
            meta.state,
            meta.title ?? null,
            JSON.stringify(meta.agents),
            meta.updatedAt ?? null,
            header.sessionId,
          );
          database.exec('COMMIT');
          tail = events.at(-1)!.seq;
          lifecycle = meta.state;
          agents = meta.agents;
        } catch (error) {
          database.exec('ROLLBACK');
          throw asPersistence(error);
        }
      },
      async flush() {
        if (closed) throw new PersistenceError('closed', header.sessionId);
      },
      async close() {
        if (closed) return;
        closed = true;
        busy.delete(file);
        await lock.release().catch((error: unknown) => {
          throw io('cannot release session lock', error);
        });
      },
    };
  }

  return {
    async create(header) {
      await ensureMigration();
      const directory = directoryOf(header.sessionId);
      let lock: SessionLock;
      try {
        lock = await acquireSessionLock(directory);
      } catch (error) {
        throw asPersistence(error);
      }
      const file = databaseFileOf(directory);
      try {
        let store = storeAt(file, false);
        if (store === undefined) {
          importJsonlSession(directory);
          store = storeAt(file, false);
        }
        store ??= storeAt(file, true);
        if (store === undefined) throw io('cannot open session database');
        if (store.statements.selectSession.get(header.sessionId) !== undefined) {
          throw new PersistenceError('duplicate', header.sessionId);
        }
        store.db.exec('BEGIN IMMEDIATE');
        try {
          insertSessionRow(store.statements, header, 0, 'created');
          store.db.exec('COMMIT');
        } catch (error) {
          store.db.exec('ROLLBACK');
          throw asPersistence(error);
        }
        busy.add(file);
        return makeWriter(store.statements, store.db, file, header, lock, 0, 'created');
      } catch (error) {
        await lock.release().catch(() => undefined);
        throw asPersistence(error);
      }
    },
    async open(sessionId) {
      await ensureMigration();
      const directory = directoryOf(sessionId);
      const file = databaseFileOf(directory);
      // 读路径不建目录：两边都不存在就先判 not found，避免给缺失的会话留一个空目录。
      if (!existsSync(file) && !existsSync(sessionFile(directory))) {
        throw new PersistenceError('not-found', sessionId);
      }
      let lock: SessionLock;
      try {
        lock = await acquireSessionLock(directory);
      } catch (error) {
        throw asPersistence(error);
      }
      try {
        let store = storeAt(file, false);
        if (store === undefined) {
          importJsonlSession(directory);
          store = storeAt(file, false);
        }
        if (store === undefined) throw new PersistenceError('not-found', sessionId);
        const row = rowOf(store.statements, sessionId);
        const header = parseExecutorSessionHeader(JSON.parse(row.header) as unknown);
        busy.add(file);
        return makeWriter(store.statements, store.db, file, header, lock, row.last_seq, row.state as ExecutorSessionState);
      } catch (error) {
        await lock.release().catch(() => undefined);
        throw asPersistence(error);
      }
    },
    async list(): Promise<readonly ExecutorSessionSummary[]> {
      await ensureMigration();
      let entries;
      try {
        entries = readdirSync(root, { withFileTypes: true });
      } catch {
        return [];
      }
      // 根目录自己也可能是会话目录（全局实盘会话就是 `<root>/session.sqlite`）。
      const directories = [root];
      for (const entry of entries) {
        if (entry.isDirectory()) directories.push(join(root, entry.name));
      }
      const summaries: ExecutorSessionSummary[] = [];
      for (const directory of directories) {
        try {
          let store = storeAt(databaseFileOf(directory), false);
          if (store === undefined) {
            if (!importJsonlSession(directory)) continue;
            store = storeAt(databaseFileOf(directory), false);
          }
          if (store === undefined) continue;
          const rows = store.statements.selectSummaries.all() as Array<{
            session_id: string; created_at: number; last_seq: number; state: string;
            title: string | null; agents: string; updated_at: number | null;
          }>;
          for (const row of rows) {
            summaries.push({
              sessionId: row.session_id,
              createdAt: row.created_at,
              lastSeq: row.last_seq,
              state: row.state as ExecutorSessionState,
              agents: JSON.parse(row.agents) as string[],
              ...(row.updated_at === null ? {} : { updatedAt: row.updated_at }),
              ...(row.title === null ? {} : { title: row.title }),
            });
          }
        } catch (error) {
          warn(`skip unreadable SQLite session ${basename(directory)}: ${describe(error)}`);
        }
      }
      return summaries.sort((left, right) => left.createdAt - right.createdAt || left.sessionId.localeCompare(right.sessionId));
    },
    async read(sessionId, readOptions = {}) {
      const store = await storeForSession(sessionId, false);
      if (store === undefined) throw new PersistenceError('not-found', sessionId);
      const { statements } = store;
      rowOf(statements, sessionId);
      const { from, to, limit } = rangeOptions(readOptions);
      if (limit === 0) return [];
      const rows = statements.selectRange.all(sessionId, from, to, limit) as Array<{ body: string }>;
      return rows.map((row) => structuredClone(parseExecutorEvent(JSON.parse(row.body) as unknown)));
    },
    async readHeader(sessionId) {
      const store = await storeForSession(sessionId, false);
      if (store === undefined) return undefined;
      const row = store.statements.selectSession.get(sessionId) as SessionRow | undefined;
      return row === undefined ? undefined : parseExecutorSessionHeader(JSON.parse(row.header) as unknown);
    },
    async stat(sessionId): Promise<ExecutorSessionStat> {
      const store = await storeForSession(sessionId, false);
      if (store === undefined) throw new PersistenceError('not-found', sessionId);
      const row = rowOf(store.statements, sessionId);
      return {
        lastSeq: row.last_seq,
        state: row.state as ExecutorSessionState,
        agents: JSON.parse(row.agents) as string[],
        ...(row.updated_at === null ? {} : { updatedAt: row.updated_at }),
        ...(row.title === null ? {} : { title: row.title }),
      };
    },
    async readCheckpoint(sessionId) {
      const store = await storeForSession(sessionId, false);
      if (store === undefined) return undefined;
      return checkpointOf(store.statements.selectCheckpoint.get(sessionId));
    },
    async readCheckpointAt(sessionId, asOfSeq) {
      const store = await storeForSession(sessionId, false);
      if (store === undefined) return undefined;
      return checkpointOf(store.statements.selectCheckpointAt.get(sessionId, asOfSeq));
    },
    async writeCheckpoint(checkpoint) {
      const store = await storeForSession(checkpoint.sessionId, true);
      if (store === undefined) throw io('cannot open session database');
      store.statements.upsertCheckpoint.run(
        checkpoint.sessionId,
        checkpoint.asOfSeq,
        checkpoint.kind,
        checkpoint.stateVersion,
        checkpoint.headerDigest,
        JSON.stringify(checkpoint.snapshot),
        checkpoint.chatBaseline === undefined ? null : JSON.stringify(checkpoint.chatBaseline),
      );
      store.statements.pruneAnchors.run(checkpoint.sessionId, checkpoint.sessionId);
    },
  };
}
