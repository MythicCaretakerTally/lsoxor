// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 本地缓存:Viben 的会话与只读响应落在 `$DSH_HOME/invest/cache/viben.sqlite`。
 *
 * 为什么放在这里而不是浏览器 localStorage:会话是 host 半持有的凭据,缓存是为了
 * **跨进程**复用(DSH 重启后头像、发现流、热榜不用再等上游)。文件权限 0600、
 * 目录 0700;写失败只 warn,退化成「没有缓存」而不是让插件起不来。
 *
 * 表很小:一个会话行 + 一张按 key 覆盖的 HTTP 响应表。缓存永远可以被上游重拉,
 * 所以坏库直接改名后重建。
 *
 * @module dsh-invest-provider-viben/host/cache
 */

import { chmodSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { VibenUser } from '../shared/wire.ts';

/** 一条缓存响应。 */
export interface CachedHttp {
  readonly body: unknown;
  readonly fetchedAt: number;
}

/** 一条持久会话。 */
export interface CachedSession {
  readonly token: string;
  readonly user: VibenUser;
}

/** 缓存面。 */
export interface VibenCache {
  readHttp(key: string): CachedHttp | undefined;
  writeHttp(key: string, body: unknown, at?: number): void;
  readSession(): CachedSession | undefined;
  writeSession(token: string, user: VibenUser): void;
  clearSession(): void;
  close(): void;
}

/** DSH 的全局 home(与核心里 `host/paths.ts` 同一规则)。 */
export function dshHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.DSH_HOME ?? join(homedir(), '.dsh');
}

/** 默认缓存文件。 */
export function defaultCacheFile(env: NodeJS.ProcessEnv = process.env): string {
  return join(dshHome(env), 'invest', 'cache', 'viben.sqlite');
}

/** 表结构。 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS http_cache (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS session (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  token TEXT NOT NULL,
  user_json TEXT NOT NULL,
  saved_at INTEGER NOT NULL
);
`;

/** 只保留最近这么多条响应。 */
const MAX_HTTP_ROWS = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseUser(raw: string): VibenUser | undefined {
  try {
    const value = JSON.parse(raw) as unknown;
    if (!isRecord(value)) return undefined;
    if (typeof value['id'] !== 'string' || typeof value['name'] !== 'string') return undefined;
    const handle = typeof value['handle'] === 'string' ? value['handle'] : undefined;
    const avatarUrl = typeof value['avatarUrl'] === 'string' ? value['avatarUrl'] : undefined;
    return {
      id: value['id'],
      name: value['name'],
      ...(handle === undefined ? {} : { handle }),
      ...(avatarUrl === undefined ? {} : { avatarUrl }),
    };
  } catch {
    return undefined;
  }
}

/** 坏库改名(保留现场),不阻塞启动。 */
function quarantine(file: string): void {
  try {
    if (!existsSync(file)) return;
    renameSync(file, `${file}.corrupt-${Date.now()}`);
  } catch {
    /* 改名失败也只能继续用内存 */
  }
}

/**
 * 打开缓存;失败时返回 undefined(调用方退化为内存会话/直连上游)。
 * @param options - 文件路径与 warn。
 */
export function createVibenCache(options: {
  readonly file?: string;
  readonly warn?: (message: string) => void;
} = {}): VibenCache | undefined {
  const warn = options.warn ?? (() => undefined);
  const file = options.file ?? defaultCacheFile();
  let db: DatabaseSync | undefined;
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    db = new DatabaseSync(file);
    db.exec('PRAGMA busy_timeout = 2000;');
    db.exec(SCHEMA);
    try {
      chmodSync(file, 0o600);
    } catch {
      /* Windows 等平台忽略即可 */
    }
  } catch (error) {
    warn(`缓存打开失败,改用内存会话:${error instanceof Error ? error.message : String(error)}`);
    try {
      db?.close();
    } catch {
      /* 已关闭 */
    }
    quarantine(file);
    return undefined;
  }

  const database = db;
  return {
    readHttp(key) {
      try {
        const row = database.prepare('SELECT body, fetched_at FROM http_cache WHERE key = ?')
          .get(key) as { body?: unknown; fetched_at?: unknown } | undefined;
        if (row === undefined || typeof row.body !== 'string' || typeof row.fetched_at !== 'number') {
          return undefined;
        }
        return { body: JSON.parse(row.body) as unknown, fetchedAt: row.fetched_at };
      } catch {
        return undefined;
      }
    },
    writeHttp(key, body, at = Date.now()) {
      try {
        database.prepare(`
          INSERT INTO http_cache (key, body, fetched_at) VALUES (?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at
        `).run(key, JSON.stringify(body), at);
        database.prepare(`
          DELETE FROM http_cache WHERE key NOT IN (
            SELECT key FROM http_cache ORDER BY fetched_at DESC LIMIT ${MAX_HTTP_ROWS}
          )
        `).run();
      } catch {
        /* 缓存写失败只影响下一次是否走网络 */
      }
    },
    readSession() {
      try {
        const row = database.prepare('SELECT token, user_json FROM session WHERE id = 1')
          .get() as { token?: unknown; user_json?: unknown } | undefined;
        if (row === undefined || typeof row.token !== 'string' || typeof row.user_json !== 'string') {
          return undefined;
        }
        const user = parseUser(row.user_json);
        return user === undefined ? undefined : { token: row.token, user };
      } catch {
        return undefined;
      }
    },
    writeSession(token, user) {
      try {
        database.prepare(`
          INSERT INTO session (id, token, user_json, saved_at) VALUES (1, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET token = excluded.token,
            user_json = excluded.user_json, saved_at = excluded.saved_at
        `).run(token, JSON.stringify(user), Date.now());
      } catch {
        /* 会话写失败:本次进程仍可用 */
      }
    },
    clearSession() {
      try {
        database.prepare('DELETE FROM session WHERE id = 1').run();
      } catch {
        /* 忽略 */
      }
    },
    close() {
      try {
        database.close();
      } catch {
        /* 已关闭 */
      }
    },
  };
}
