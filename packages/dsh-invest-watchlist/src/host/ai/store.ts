// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * AI 值的宿主落盘:每个作用域一份 SQLite。
 *
 * 值是快照,不是用户意图:库坏掉直接重建,读不出来只影响这一屏的旧值。
 * 写入按「成功替换、失败保留旧值」的语义 upsert —— 一条失败的刷新不该把上次
 * 算出来的数抹成空。
 *
 * @module dsh-invest-watchlist/host/ai/store
 */

import { mkdirSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { WatchlistScope } from 'dsh-invest/client/service';
import type { AiRun, AiUsage, AiValueCell } from '../../shared/ai.ts';

/** 数据库文件名。 */
const DB_FILE = 'watchlist-ai.sqlite';

/** schema 版本;值是快照,版本不符直接重建。v2 加了运行历史。 */
const SCHEMA_VERSION = 2;

/** 库里的值多一个定义指纹。 */
export interface AiStoredValue extends AiValueCell {
  readonly definitionHash: string;
}

/** 库里的分组快照。 */
export interface AiStoredSnapshot {
  readonly groupId: string;
  readonly savedAt: number;
  readonly values: readonly AiStoredValue[];
  readonly runs: readonly AiRun[];
}

/**
 * 一个作用域的库路径。
 * @param scope - 工作区或全局。
 * @param homeDir - `ctx.invest.homeDir`(已解析 `$DSH_HOME` / `~/.dsh`)。
 * @returns 绝对路径。
 */
export function aiDbPath(scope: WatchlistScope, homeDir: string): string {
  return scope.kind === 'global'
    ? join(homeDir, 'invest', DB_FILE)
    : join(scope.workspace, '.dsh', 'invest', DB_FILE);
}

/** 落盘面。 */
export interface AiDiskStore {
  read(groupId: string): AiStoredSnapshot;
  write(groupId: string, values: readonly AiStoredValue[], runs: readonly AiRun[]): void;
  /** 删掉不再属于该分组的列/成员对应的行。 */
  prune(groupId: string, columnIds: readonly string[], membershipIds: readonly string[]): void;
  /** 删掉一列里不在本次计算范围内的成员(超过行数上限的那部分)。 */
  dropMembers(columnId: string, membershipIds: readonly string[]): void;
  /** 删掉已不存在的分组的全部行。 */
  dropGroups(keepGroupIds: readonly string[]): void;
  /** 追加一批运行记录(整列或单行)。 */
  appendRuns(groupId: string, runs: readonly AiRun[]): void;
  /** 读一列最近的运行记录(新的在前)。 */
  readRuns(columnId: string, limit: number): AiRun[];
  close(): void;
}

interface Row {
  [key: string]: unknown;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function usageOf(raw: unknown): AiUsage | undefined {
  if (typeof raw !== 'string' || raw === '') return undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const inputTokens = numberOf(parsed['inputTokens']);
    const outputTokens = numberOf(parsed['outputTokens']);
    if (inputTokens === undefined || outputTokens === undefined) return undefined;
    const total = numberOf(parsed['totalTokens']);
    return { inputTokens, outputTokens, ...(total === undefined ? {} : { totalTokens: total }) };
  } catch {
    return undefined;
  }
}

function runOf(row: Row): AiRun {
  const usage = usageOf(row['usage_json']);
  const membershipId = textOf(row['membership_id']);
  const id = numberOf(row['id']);
  const rows = numberOf(row['rows']);
  const failed = numberOf(row['failed']);
  return {
    ...(id === undefined ? {} : { id }),
    columnId: String(row['column_id']),
    metricIndex: Number(row['metric_index']),
    ...(membershipId === undefined ? {} : { membershipId }),
    startedAt: Number(row['started_at'] ?? 0),
    finishedAt: Number(row['finished_at'] ?? 0),
    calls: Number(row['calls'] ?? 0),
    ...(rows === undefined ? {} : { rows }),
    ...(failed === undefined ? {} : { failed }),
    ...(usage === undefined ? {} : { usage }),
    status: row['status'] === 'ok' || row['status'] === 'partial' ? row['status'] : 'error',
    ...(textOf(row['error']) === undefined ? {} : { error: textOf(row['error']) }),
    ...(textOf(row['degraded']) === undefined ? {} : { degraded: textOf(row['degraded']) }),
  };
}

/** 打开一个库;失败只告警,返回空实现。 */
export function createAiStore(options: {
  readonly path: string;
  readonly warn?: (message: string) => void;
}): AiDiskStore {
  let database: DatabaseSync | undefined;
  let failed = false;

  const open = (): DatabaseSync | undefined => {
    if (database !== undefined) return database;
    if (failed) return undefined;
    const setup = (db: DatabaseSync): void => {
      db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;');
      db.exec(`
        CREATE TABLE IF NOT EXISTS ai_values (
          column_id       TEXT NOT NULL,
          group_id        TEXT NOT NULL,
          metric_index    INTEGER NOT NULL,
          membership_id   TEXT NOT NULL,
          num             REAL,
          text            TEXT,
          status          TEXT NOT NULL,
          error           TEXT,
          computed_at     INTEGER NOT NULL,
          definition_hash TEXT NOT NULL,
          PRIMARY KEY (column_id, metric_index, membership_id)
        );
        CREATE TABLE IF NOT EXISTS ai_runs (
          column_id    TEXT NOT NULL,
          group_id     TEXT NOT NULL,
          metric_index INTEGER NOT NULL,
          started_at   INTEGER NOT NULL,
          finished_at  INTEGER NOT NULL,
          calls        INTEGER NOT NULL,
          usage_json   TEXT,
          status       TEXT NOT NULL,
          error        TEXT,
          degraded     TEXT,
          PRIMARY KEY (column_id, metric_index)
        );
        CREATE TABLE IF NOT EXISTS ai_run_log (
          id            INTEGER PRIMARY KEY AUTOINCREMENT,
          column_id     TEXT NOT NULL,
          group_id      TEXT NOT NULL,
          metric_index  INTEGER NOT NULL,
          membership_id TEXT,
          started_at    INTEGER NOT NULL,
          finished_at   INTEGER NOT NULL,
          calls         INTEGER NOT NULL,
          rows          INTEGER NOT NULL,
          failed        INTEGER NOT NULL,
          usage_json    TEXT,
          status        TEXT NOT NULL,
          error         TEXT,
          degraded      TEXT
        );
        CREATE INDEX IF NOT EXISTS ai_values_group ON ai_values (group_id);
        CREATE INDEX IF NOT EXISTS ai_runs_group ON ai_runs (group_id);
        CREATE INDEX IF NOT EXISTS ai_run_log_column ON ai_run_log (column_id, finished_at DESC);
        CREATE INDEX IF NOT EXISTS ai_run_log_group ON ai_run_log (group_id);
        PRAGMA user_version = ${String(SCHEMA_VERSION)};
      `);
    };
    try {
      mkdirSync(dirname(options.path), { recursive: true });
      let db = new DatabaseSync(options.path);
      const version = Number((db.prepare('PRAGMA user_version').get() as Row | undefined)?.['user_version'] ?? 0);
      // v1 没有运行历史表;上面的 CREATE IF NOT EXISTS 会补表,不必丢值。
      if (version !== SCHEMA_VERSION && version !== 0 && version !== 1) {
        db.close();
        renameSync(options.path, `${options.path}.corrupt-${String(Date.now())}`);
        db = new DatabaseSync(options.path);
      }
      setup(db);
      database = db;
      return database;
    } catch (error) {
      failed = true;
      options.warn?.(`AI 值库打不开(${options.path}):${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  };

  const read = (groupId: string): AiStoredSnapshot => {
    const db = open();
    if (db === undefined) return { groupId, savedAt: 0, values: [], runs: [] };
    try {
      const valueRows = db.prepare(
        'SELECT column_id, metric_index, membership_id, num, text, status, error, computed_at, definition_hash FROM ai_values WHERE group_id = ?',
      ).all(groupId) as Row[];
      const runRows = db.prepare(
        'SELECT column_id, metric_index, started_at, finished_at, calls, usage_json, status, error, degraded FROM ai_runs WHERE group_id = ?',
      ).all(groupId) as Row[];
      const values: AiStoredValue[] = valueRows.map((row) => ({
        columnId: String(row['column_id']),
        metricIndex: Number(row['metric_index']),
        membershipId: String(row['membership_id']),
        ...(numberOf(row['num']) === undefined ? {} : { num: numberOf(row['num']) }),
        ...(textOf(row['text']) === undefined ? {} : { text: textOf(row['text']) }),
        status: row['status'] === 'error' ? 'error' : 'ok',
        ...(textOf(row['error']) === undefined ? {} : { error: textOf(row['error']) }),
        computedAt: Number(row['computed_at'] ?? 0),
        definitionHash: String(row['definition_hash'] ?? ''),
      }));
      const runs: AiRun[] = runRows.map(runOf);
      const savedAt = Math.max(
        0,
        ...values.map((cell) => cell.computedAt),
        ...runs.map((run) => run.finishedAt),
      );
      return { groupId, savedAt, values, runs };
    } catch (error) {
      options.warn?.(`AI 值库读取失败:${error instanceof Error ? error.message : String(error)}`);
      return { groupId, savedAt: 0, values: [], runs: [] };
    }
  };

  const write = (groupId: string, values: readonly AiStoredValue[], runs: readonly AiRun[]): void => {
    const db = open();
    if (db === undefined) return;
    const upsert = db.prepare(`
      INSERT INTO ai_values (column_id, group_id, metric_index, membership_id, num, text, status, error, computed_at, definition_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(column_id, metric_index, membership_id) DO UPDATE SET
        group_id = excluded.group_id,
        num = CASE WHEN excluded.status = 'ok' THEN excluded.num ELSE ai_values.num END,
        text = CASE WHEN excluded.status = 'ok' THEN excluded.text ELSE ai_values.text END,
        status = excluded.status,
        error = excluded.error,
        computed_at = CASE WHEN excluded.status = 'ok' THEN excluded.computed_at ELSE ai_values.computed_at END,
        definition_hash = CASE WHEN excluded.status = 'ok' THEN excluded.definition_hash ELSE ai_values.definition_hash END
    `);
    const upsertRun = db.prepare(`
      INSERT INTO ai_runs (column_id, group_id, metric_index, started_at, finished_at, calls, usage_json, status, error, degraded)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(column_id, metric_index) DO UPDATE SET
        group_id = excluded.group_id,
        started_at = excluded.started_at,
        finished_at = excluded.finished_at,
        calls = excluded.calls,
        usage_json = excluded.usage_json,
        status = excluded.status,
        error = excluded.error,
        degraded = excluded.degraded
    `);
    db.exec('BEGIN');
    try {
      for (const cell of values) {
        upsert.run(
          cell.columnId,
          groupId,
          cell.metricIndex,
          cell.membershipId,
          cell.num ?? null,
          cell.text ?? null,
          cell.status,
          cell.error ?? null,
          cell.computedAt,
          cell.definitionHash,
        );
      }
      for (const run of runs) {
        upsertRun.run(
          run.columnId,
          groupId,
          run.metricIndex,
          run.startedAt,
          run.finishedAt,
          run.calls,
          run.usage === undefined ? null : JSON.stringify(run.usage),
          run.status,
          run.error ?? null,
          run.degraded ?? null,
        );
      }
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* 已回滚 */ }
      options.warn?.(`AI 值库写入失败:${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const appendRuns = (groupId: string, runs: readonly AiRun[]): void => {
    const db = open();
    if (db === undefined || runs.length === 0) return;
    const insert = db.prepare(`
      INSERT INTO ai_run_log (column_id, group_id, metric_index, membership_id, started_at, finished_at, calls, rows, failed, usage_json, status, error, degraded)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const trim = db.prepare(`
      DELETE FROM ai_run_log WHERE column_id = ? AND id NOT IN (
        SELECT id FROM ai_run_log WHERE column_id = ? ORDER BY finished_at DESC, id DESC LIMIT 200
      )
    `);
    db.exec('BEGIN');
    try {
      for (const run of runs) {
        insert.run(
          run.columnId,
          groupId,
          run.metricIndex,
          run.membershipId ?? null,
          run.startedAt,
          run.finishedAt,
          run.calls,
          run.rows ?? 0,
          run.failed ?? 0,
          run.usage === undefined ? null : JSON.stringify(run.usage),
          run.status,
          run.error ?? null,
          run.degraded ?? null,
        );
      }
      for (const columnId of new Set(runs.map((run) => run.columnId))) trim.run(columnId, columnId);
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* 已回滚 */ }
      options.warn?.(`AI 运行历史写入失败:${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const readRuns = (columnId: string, limit: number): AiRun[] => {
    const db = open();
    if (db === undefined) return [];
    try {
      const rows = db.prepare(
        'SELECT id, column_id, metric_index, membership_id, started_at, finished_at, calls, rows, failed, usage_json, status, error, degraded FROM ai_run_log WHERE column_id = ? ORDER BY finished_at DESC, id DESC LIMIT ?',
      ).all(columnId, Math.max(1, Math.trunc(limit))) as Row[];
      return rows.map(runOf);
    } catch (error) {
      options.warn?.(`AI 运行历史读取失败:${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  };

  const prune = (groupId: string, columnIds: readonly string[], membershipIds: readonly string[]): void => {
    const db = open();
    if (db === undefined) return;
    const keepColumns = new Set(columnIds);
    const keepMembers = new Set(membershipIds);
    try {
      const rows = db.prepare('SELECT DISTINCT column_id, membership_id FROM ai_values WHERE group_id = ?').all(groupId) as Row[];
      const runs = db.prepare('SELECT DISTINCT column_id FROM ai_runs WHERE group_id = ?').all(groupId) as Row[];
      const logColumns = db.prepare('SELECT DISTINCT column_id FROM ai_run_log WHERE group_id = ?').all(groupId) as Row[];
      const remove = db.prepare('DELETE FROM ai_values WHERE column_id = ? AND group_id = ? AND membership_id = ?');
      const removeColumn = db.prepare('DELETE FROM ai_values WHERE column_id = ? AND group_id = ?');
      const removeRun = db.prepare('DELETE FROM ai_runs WHERE column_id = ? AND group_id = ?');
      const removeLog = db.prepare('DELETE FROM ai_run_log WHERE column_id = ? AND group_id = ?');
      db.exec('BEGIN');
      for (const row of [...runs, ...logColumns]) {
        const columnId = String(row['column_id']);
        if (!keepColumns.has(columnId)) {
          removeRun.run(columnId, groupId);
          removeLog.run(columnId, groupId);
        }
      }
      for (const row of rows) {
        const columnId = String(row['column_id']);
        const membershipId = String(row['membership_id']);
        if (!keepColumns.has(columnId)) {
          removeColumn.run(columnId, groupId);
          continue;
        }
        if (!keepMembers.has(membershipId)) remove.run(columnId, groupId, membershipId);
      }
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* 已回滚 */ }
      options.warn?.(`AI 值库清理失败:${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const dropMembers = (columnId: string, membershipIds: readonly string[]): void => {
    const db = open();
    if (db === undefined) return;
    const keep = new Set(membershipIds);
    try {
      const rows = db.prepare('SELECT DISTINCT membership_id FROM ai_values WHERE column_id = ?').all(columnId) as Row[];
      const remove = db.prepare('DELETE FROM ai_values WHERE column_id = ? AND membership_id = ?');
      db.exec('BEGIN');
      for (const row of rows) {
        const membershipId = String(row['membership_id']);
        if (!keep.has(membershipId)) remove.run(columnId, membershipId);
      }
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* 已回滚 */ }
      options.warn?.(`AI 值库清理失败:${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const dropGroups = (keepGroupIds: readonly string[]): void => {
    const db = open();
    if (db === undefined) return;
    const keep = new Set(keepGroupIds);
    try {
      const valueGroups = db.prepare('SELECT DISTINCT group_id FROM ai_values').all() as Row[];
      const runGroups = db.prepare('SELECT DISTINCT group_id FROM ai_runs').all() as Row[];
      const logGroups = db.prepare('SELECT DISTINCT group_id FROM ai_run_log').all() as Row[];
      const removeValues = db.prepare('DELETE FROM ai_values WHERE group_id = ?');
      const removeRuns = db.prepare('DELETE FROM ai_runs WHERE group_id = ?');
      const removeLogs = db.prepare('DELETE FROM ai_run_log WHERE group_id = ?');
      db.exec('BEGIN');
      for (const rows of [valueGroups, runGroups, logGroups]) {
        for (const row of rows) {
          const groupId = String(row['group_id']);
          if (keep.has(groupId)) continue;
          removeValues.run(groupId);
          removeRuns.run(groupId);
          removeLogs.run(groupId);
        }
      }
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* 已回滚 */ }
      options.warn?.(`AI 值库清理失败:${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return {
    read,
    write,
    prune,
    dropMembers,
    dropGroups,
    appendRuns,
    readRuns,
    close() {
      try { database?.close(); } catch { /* 已关闭 */ }
      database = undefined;
    },
  };
}
