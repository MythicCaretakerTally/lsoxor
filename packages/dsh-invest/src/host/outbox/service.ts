// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * outbox 的宿主 SQLite 实现：`$DSH_HOME/invest/outbox.sqlite`。
 *
 * 这一层是给用户推送消息的第一级缓存。四条纪律：
 *
 * 1. **读不造东西。** 库文件不存在时 `list` 返回空表，不 `mkdir`、不建表。
 * 2. **坏库只降级。** 打不开/坏行/JSON 不认都退回进程内环形缓冲，消息中心仍可用；
 *    重启丢失，但不把整页压成错误。
 * 3. **幂等。** 同 `id` 或同 `dedupeKey` 的第二次写入返回已有消息，不新增、不再通知。
 * 4. **有界。** 只保留最近 {@link OUTBOX_HOST_LIMIT} 条。
 *
 * @module dsh-invest/host/outbox/service
 */

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  OUTBOX_BODY_MAX,
  OUTBOX_HOST_LIMIT,
  OUTBOX_KINDS,
  OUTBOX_SEVERITIES,
  OUTBOX_TITLE_MAX,
  type InvestOutboxService,
  type OutboxEvent,
  type OutboxKind,
  type OutboxListResult,
  type OutboxMessage,
  type OutboxMessageInput,
  type OutboxMessageRefs,
  type OutboxReadResult,
  type OutboxSeverity,
} from '../../shared/invest/outbox.ts';

/** 输入不合法。路由层据此回 400。 */
export class OutboxInputError extends Error {
  readonly code = 'bad-args';

  constructor(message: string) {
    super(message);
    this.name = 'OutboxInputError';
  }
}

/** 一条 SQLite 行。 */
interface OutboxRow {
  readonly id: string;
  readonly kind: string;
  readonly severity: string;
  readonly title: string;
  readonly body: string | null;
  readonly at: number;
  readonly read_at: number | null;
  readonly source: string | null;
  readonly refs: string | null;
  readonly dedupe_key: string | null;
}

/** 造服务的选项。 */
export interface CreateOutboxServiceOptions {
  /** SQLite 文件绝对路径。 */
  readonly file: string;
  /** 诊断出口；缺省静默。 */
  readonly warn?: (message: string) => void;
  /** 时钟（测试注入）。 */
  readonly now?: () => number;
}

/** 服务面加上释放。 */
export interface OutboxHostService extends InvestOutboxService {
  dispose(): void;
}

const DDL = `CREATE TABLE IF NOT EXISTS outbox (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,
  severity   TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT,
  at         INTEGER NOT NULL,
  read_at    INTEGER,
  source     TEXT,
  refs       TEXT,
  dedupe_key TEXT
);
CREATE INDEX IF NOT EXISTS outbox_at ON outbox(at DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS outbox_dedupe ON outbox(dedupe_key) WHERE dedupe_key IS NOT NULL;`;

const WRITE_PRAGMAS = 'PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 2000;';
const READ_PRAGMAS = 'PRAGMA busy_timeout = 2000;';

const SELECT_ROW = 'SELECT id, kind, severity, title, body, at, read_at, source, refs, dedupe_key FROM outbox';
const SELECT_BY_ID = `${SELECT_ROW} WHERE id = ?`;
const SELECT_BY_DEDUPE = `${SELECT_ROW} WHERE dedupe_key = ?`;
const SELECT_RECENT = `${SELECT_ROW} ORDER BY at DESC, id DESC LIMIT ?`;
const SELECT_UNREAD = 'SELECT COUNT(*) AS n FROM outbox WHERE read_at IS NULL';
const INSERT = `INSERT INTO outbox (id, kind, severity, title, body, at, read_at, source, refs, dedupe_key)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
const TRIM = `DELETE FROM outbox WHERE id NOT IN (
  SELECT id FROM outbox ORDER BY at DESC, id DESC LIMIT ?
)`;
const MARK_ALL = 'UPDATE outbox SET read_at = ? WHERE read_at IS NULL';

function textOf(value: unknown, max: number, field: string, optional = false): string | undefined {
  if (value === undefined || value === null) {
    if (optional) return undefined;
    throw new OutboxInputError(`${field} 必填`);
  }
  if (typeof value !== 'string') throw new OutboxInputError(`${field} 必须是字符串`);
  const text = value.trim();
  if (text === '') {
    if (optional) return undefined;
    throw new OutboxInputError(`${field} 不能为空`);
  }
  if (text.length > max) throw new OutboxInputError(`${field} 不能超过 ${String(max)} 字符`);
  return text;
}

function instantOf(value: unknown, field: string, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string') throw new OutboxInputError(`${field} 必须是 ISO 时间`);
  const at = Date.parse(value);
  if (!Number.isFinite(at)) throw new OutboxInputError(`${field} 必须是合法时间`);
  return at;
}

function kindOf(value: unknown): OutboxKind {
  if (typeof value !== 'string' || !(OUTBOX_KINDS as readonly string[]).includes(value)) {
    throw new OutboxInputError(`kind 必须是 ${OUTBOX_KINDS.join(' / ')}`);
  }
  return value as OutboxKind;
}

function severityOf(value: unknown): OutboxSeverity {
  if (value === undefined) return 'info';
  if (typeof value !== 'string' || !(OUTBOX_SEVERITIES as readonly string[]).includes(value)) {
    throw new OutboxInputError(`severity 必须是 ${OUTBOX_SEVERITIES.join(' / ')}`);
  }
  return value as OutboxSeverity;
}

function idOf(value: unknown): string {
  if (value === undefined || value === null || value === '') return `msg-${randomUUID()}`;
  const id = textOf(value, 128, 'id');
  if (id === undefined || !/^[A-Za-z0-9][A-Za-z0-9:_.-]*$/.test(id)) {
    throw new OutboxInputError('id 只能包含字母、数字与 :_.-');
  }
  return id;
}

function refsOf(value: unknown): OutboxMessageRefs | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw new OutboxInputError('refs 必须是对象');
  const record = value as Record<string, unknown>;
  const out: Record<string, string> = {};
  const limits: Record<keyof OutboxMessageRefs, number> = {
    venue: 64,
    ticker: 128,
    market: 64,
    name: 200,
    alertId: 256,
    hitId: 256,
    taskId: 256,
    chartSlug: 256,
    sessionId: 256,
    workspace: 1_024,
    url: 2_000,
  };
  for (const key of Object.keys(limits) as Array<keyof OutboxMessageRefs>) {
    const text = textOf(record[key], limits[key], `refs.${key}`, true);
    if (text !== undefined) out[key] = text;
  }
  return Object.keys(out).length === 0 ? undefined : out as OutboxMessageRefs;
}

function normalize(input: OutboxMessageInput, now: number): OutboxMessage {
  const at = instantOf(input.at, 'at', now);
  const readAt = instantOf(input.readAt, 'readAt', Number.NaN);
  const title = textOf(input.title, OUTBOX_TITLE_MAX, 'title');
  const body = textOf(input.body, OUTBOX_BODY_MAX, 'body', true);
  const source = textOf(input.source, 64, 'source', true);
  const dedupeKey = textOf(input.dedupeKey, 256, 'dedupeKey', true);
  const refs = refsOf(input.refs);
  if (title === undefined) throw new OutboxInputError('title 必填');
  return {
    id: idOf(input.id),
    kind: kindOf(input.kind),
    severity: severityOf(input.severity),
    title,
    ...(body === undefined ? {} : { body }),
    at: new Date(at).toISOString(),
    ...(Number.isFinite(readAt) ? { readAt: new Date(readAt).toISOString() } : {}),
    ...(source === undefined ? {} : { source }),
    ...(refs === undefined ? {} : { refs }),
    ...(dedupeKey === undefined ? {} : { dedupeKey }),
  };
}

function messageOf(row: OutboxRow): OutboxMessage | undefined {
  if (typeof row.id !== 'string' || typeof row.title !== 'string') return undefined;
  if (typeof row.at !== 'number' || !Number.isFinite(row.at)) return undefined;
  const refs = ((): OutboxMessageRefs | undefined => {
    if (row.refs === null || row.refs === '') return undefined;
    try {
      const parsed: unknown = JSON.parse(row.refs);
      return typeof parsed === 'object' && parsed !== null ? parsed as OutboxMessageRefs : undefined;
    } catch {
      return undefined;
    }
  })();
  return {
    id: row.id,
    kind: (OUTBOX_KINDS as readonly string[]).includes(row.kind) ? row.kind as OutboxKind : 'system',
    severity: (OUTBOX_SEVERITIES as readonly string[]).includes(row.severity) ? row.severity as OutboxSeverity : 'info',
    title: row.title,
    ...(row.body === null ? {} : { body: row.body }),
    at: new Date(row.at).toISOString(),
    ...(row.read_at === null ? {} : { readAt: new Date(row.read_at).toISOString() }),
    ...(row.source === null ? {} : { source: row.source }),
    ...(refs === undefined ? {} : { refs }),
    ...(row.dedupe_key === null ? {} : { dedupeKey: row.dedupe_key }),
  };
}

/**
 * 造 outbox 服务。
 * @param options - 文件、诊断口与时钟。
 * @returns 服务面；宿主卸载时 `dispose()`。
 */
export function createOutboxService(options: CreateOutboxServiceOptions): OutboxHostService {
  const warn = options.warn ?? (() => { /* 缺省静默 */ });
  const now = options.now ?? Date.now;
  const listeners = new Set<(event: OutboxEvent) => void>();
  let db: DatabaseSync | undefined;
  let broken = false;
  let memory: OutboxMessage[] = [];

  const publish = (event: OutboxEvent): void => {
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch (error) {
        warn(`outbox 订阅者抛错：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };

  const openForWrite = (): DatabaseSync | undefined => {
    if (db !== undefined) return db;
    if (broken) return undefined;
    try {
      mkdirSync(dirname(options.file), { recursive: true });
      const opened = new DatabaseSync(options.file);
      opened.exec(WRITE_PRAGMAS);
      opened.exec(DDL);
      db = opened;
      return db;
    } catch (error) {
      broken = true;
      warn(`outbox 数据库打不开(${options.file})：${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  };

  const openForRead = (): DatabaseSync | undefined => {
    if (db !== undefined) return db;
    if (broken || !existsSync(options.file)) return undefined;
    try {
      const opened = new DatabaseSync(options.file);
      opened.exec(READ_PRAGMAS);
      db = opened;
      return db;
    } catch (error) {
      broken = true;
      warn(`outbox 数据库读不出来(${options.file})：${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  };

  const memoryUnread = (): number => memory.filter((one) => one.readAt === undefined).length;

  const memoryPush = (message: OutboxMessage): OutboxMessage => {
    const existing = memory.find((one) => one.id === message.id
      || (message.dedupeKey !== undefined && one.dedupeKey === message.dedupeKey));
    if (existing !== undefined) return existing;
    memory = [message, ...memory]
      .sort((left, right) => right.at.localeCompare(left.at) || right.id.localeCompare(left.id))
      .slice(0, OUTBOX_HOST_LIMIT);
    publish({ type: 'message', message });
    return message;
  };

  const trim = (database: DatabaseSync): void => {
    database.prepare(TRIM).run(OUTBOX_HOST_LIMIT);
  };

  const readRow = (row: unknown): OutboxMessage | undefined =>
    row === undefined || row === null ? undefined : messageOf(row as OutboxRow);

  return {
    push(input) {
      const message = normalize(input, now());
      const database = openForWrite();
      if (database === undefined) return memoryPush(message);
      try {
        if (message.dedupeKey !== undefined) {
          const existing = readRow(database.prepare(SELECT_BY_DEDUPE).get(message.dedupeKey));
          if (existing !== undefined) return existing;
        }
        const byId = readRow(database.prepare(SELECT_BY_ID).get(message.id));
        if (byId !== undefined) return byId;
        database.prepare(INSERT).run(
          message.id,
          message.kind,
          message.severity,
          message.title,
          message.body ?? null,
          Date.parse(message.at),
          message.readAt === undefined ? null : Date.parse(message.readAt),
          message.source ?? null,
          message.refs === undefined ? null : JSON.stringify(message.refs),
          message.dedupeKey ?? null,
        );
        trim(database);
        publish({ type: 'message', message });
        return message;
      } catch (error) {
        warn(`outbox 写入失败，改存内存：${error instanceof Error ? error.message : String(error)}`);
        try { database.close(); } catch { /* 已关闭 */ }
        db = undefined;
        broken = true;
        return memoryPush(message);
      }
    },

    list(options) {
      const limit = Math.min(Math.max(Math.trunc(options?.limit ?? 100), 1), OUTBOX_HOST_LIMIT);
      const database = openForRead();
      if (database === undefined) {
        return { items: memory.slice(0, limit), unread: memoryUnread() } satisfies OutboxListResult;
      }
      try {
        const items = (database.prepare(SELECT_RECENT).all(limit) as unknown[])
          .map(readRow)
          .filter((one): one is OutboxMessage => one !== undefined);
        const row = database.prepare(SELECT_UNREAD).get() as { n?: number } | undefined;
        const unread = typeof row?.n === 'number' ? row.n : items.filter((one) => one.readAt === undefined).length;
        return { items, unread } satisfies OutboxListResult;
      } catch (error) {
        warn(`outbox 读取失败，改用内存：${error instanceof Error ? error.message : String(error)}`);
        return { items: memory.slice(0, limit), unread: memoryUnread() };
      }
    },

    markRead(ids) {
      const readAt = new Date(now()).toISOString();
      const database = openForWrite();
      if (database === undefined) {
        const targets = ids === 'all' ? new Set<string>() : new Set(ids);
        let updated = 0;
        memory = memory.map((one) => {
          const hit = ids === 'all' || targets.has(one.id);
          if (!hit || one.readAt !== undefined) return one;
          updated += 1;
          return { ...one, readAt };
        });
        if (updated > 0 || ids === 'all') {
          publish({ type: 'read', ...(ids === 'all' ? { all: true } : { ids }), readAt });
        }
        return { updated, unread: memoryUnread() } satisfies OutboxReadResult;
      }
      try {
        let updated = 0;
        if (ids === 'all') {
          const result = database.prepare(MARK_ALL).run(Date.parse(readAt));
          updated = Number(result.changes ?? 0);
        } else {
          const clean = [...new Set(ids.filter((id) => typeof id === 'string' && id !== ''))];
          if (clean.length > 0) {
            const marks = clean.map(() => '?').join(', ');
            const result = database
              .prepare(`UPDATE outbox SET read_at = ? WHERE read_at IS NULL AND id IN (${marks})`)
              .run(Date.parse(readAt), ...clean);
            updated = Number(result.changes ?? 0);
          }
        }
        const row = database.prepare(SELECT_UNREAD).get() as { n?: number } | undefined;
        const unread = typeof row?.n === 'number' ? row.n : 0;
        if (updated > 0 || ids === 'all') {
          publish({ type: 'read', ...(ids === 'all' ? { all: true } : { ids }), readAt });
        }
        return { updated, unread } satisfies OutboxReadResult;
      } catch (error) {
        warn(`outbox 已读写入失败：${error instanceof Error ? error.message : String(error)}`);
        try { database.close(); } catch { /* 已关闭 */ }
        db = undefined;
        broken = true;
        const targets = ids === 'all' ? new Set<string>() : new Set(ids);
        let updated = 0;
        memory = memory.map((one) => {
          const hit = ids === 'all' || targets.has(one.id);
          if (!hit || one.readAt !== undefined) return one;
          updated += 1;
          return { ...one, readAt };
        });
        if (updated > 0 || ids === 'all') {
          publish({ type: 'read', ...(ids === 'all' ? { all: true } : { ids }), readAt });
        }
        return { updated, unread: memoryUnread() };
      }
    },

    unread() {
      const database = openForRead();
      if (database === undefined) return memoryUnread();
      try {
        const row = database.prepare(SELECT_UNREAD).get() as { n?: number } | undefined;
        return typeof row?.n === 'number' ? row.n : 0;
      } catch {
        return memoryUnread();
      }
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    dispose() {
      listeners.clear();
      try {
        db?.close();
      } catch {
        /* 已关闭 */
      }
      db = undefined;
      memory = [];
    },
  };
}
