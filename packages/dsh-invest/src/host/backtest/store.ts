// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 回测运行的 SQLite 索引：`<workspace>/.dsh/invest/backtest.sqlite`。
 *
 * 结果本身仍是 `backtest/<run>/` 下的可重放文件；这张表只回答「跑过哪些、结果如何」，
 * 让模型和界面不必扫目录，也不依赖某张图的 `chart.json` 里还留着旧报告。
 * 文件是权威，表可重建：启动时把目录里已有、但表里没有的运行补进来。
 *
 * @module dsh-invest/host/backtest/store
 */

import { mkdirSync, readFileSync, readdirSync, type Dirent } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ReportMode } from '../../shared/document.ts';
import type { BacktestMetrics } from './index.ts';

/** 一条运行索引。 */
export interface BacktestRunRecord {
  readonly name: string;
  readonly chart?: string;
  readonly studyId?: string;
  readonly mode: ReportMode;
  readonly status: 'staged' | 'committed' | 'completed';
  readonly from?: number;
  readonly to?: number;
  readonly metrics: BacktestMetrics;
  readonly scriptHash: string;
  readonly resultPath: string;
  readonly reportAppended: boolean;
  readonly createdAt: number;
}

/** 写入一段运行。 */
export interface BacktestRunInput {
  readonly name: string;
  readonly chart?: string;
  readonly studyId?: string;
  readonly mode: ReportMode;
  readonly status: BacktestRunRecord['status'];
  readonly from?: number;
  readonly to?: number;
  readonly metrics: BacktestMetrics;
  readonly scriptHash: string;
  readonly resultPath: string;
  readonly reportAppended: boolean;
  readonly createdAt: number;
}

/** 查询条件。 */
export interface BacktestRunFilter {
  readonly chart?: string;
  readonly limit?: number;
}

/** 回测运行索引面。 */
export interface BacktestStore {
  /** 暂存结果写出后记一行；同名重跑会覆盖。 */
  record(input: BacktestRunInput): void;
  /** 报告追加结果更新到同一行。 */
  markReportAppended(name: string, appended: boolean, at: number): void;
  /** 最近的运行；`chart` 省略 = 全部。 */
  list(filter?: BacktestRunFilter): readonly BacktestRunRecord[];
}

/** 读 JSON 文件；读不到返回 undefined。 */
function jsonOf(file: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
}

/** 数值或 undefined。 */
function numberOr(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 字符串或 undefined。 */
function stringOr(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** 指标字典收窄。 */
function metricsOf(value: unknown): BacktestMetrics | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const keys = ['finalEquity', 'totalReturnPct', 'maxDrawdownPct', 'sharpe', 'sortino', 'trades'] as const;
  if (!keys.every((key) => typeof raw[key] === 'number' && Number.isFinite(raw[key] as number))) return undefined;
  return Object.fromEntries(keys.map((key) => [key, raw[key]])) as unknown as BacktestMetrics;
}

/**
 * 造一个运行索引。
 * @param options.file - SQLite 文件。
 * @param options.runsDir - `backtest/<run>/` 的父目录，用于补齐旧运行。
 * @param options.warn - 诊断出口。
 * @returns 索引面；数据库打不开时读回空、写静默跳过。
 */
export function createBacktestStore(options: {
  readonly file: string;
  readonly runsDir: string;
  readonly warn?: (message: string) => void;
}): BacktestStore {
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });
  let db: DatabaseSync | undefined;
  let failed = false;
  let backfilled = false;

  function open(): DatabaseSync | undefined {
    if (db !== undefined) {
      if (!backfilled) {
        backfilled = true;
        backfill(db);
      }
      return db;
    }
    if (failed) return undefined;
    try {
      mkdirSync(dirname(options.file), { recursive: true });
      const opened = new DatabaseSync(options.file);
      opened.exec('PRAGMA busy_timeout = 1000');
      opened.exec('PRAGMA journal_mode = WAL');
      opened.exec(`
        CREATE TABLE IF NOT EXISTS backtest_run (
          name TEXT PRIMARY KEY,
          chart TEXT,
          study_id TEXT,
          mode TEXT NOT NULL,
          status TEXT NOT NULL,
          from_ms INTEGER,
          to_ms INTEGER,
          metrics TEXT NOT NULL,
          script_hash TEXT NOT NULL,
          result_path TEXT NOT NULL,
          report_appended INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
      opened.exec('CREATE INDEX IF NOT EXISTS backtest_run_chart ON backtest_run(chart, created_at DESC)');
      db = opened;
      backfilled = true;
      backfill(opened);
      return db;
    } catch (error) {
      failed = true;
      warn(`[dsh-invest] 回测索引数据库打不开(${options.file}):${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }

  function insert(opened: DatabaseSync, input: BacktestRunInput): void {
    opened.prepare(`
      INSERT INTO backtest_run
        (name, chart, study_id, mode, status, from_ms, to_ms, metrics, script_hash,
         result_path, report_appended, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET
        chart = excluded.chart,
        study_id = excluded.study_id,
        mode = excluded.mode,
        status = excluded.status,
        from_ms = excluded.from_ms,
        to_ms = excluded.to_ms,
        metrics = excluded.metrics,
        script_hash = excluded.script_hash,
        result_path = excluded.result_path,
        report_appended = excluded.report_appended,
        updated_at = excluded.updated_at
    `).run(
      input.name,
      input.chart ?? null,
      input.studyId ?? null,
      input.mode,
      input.status,
      input.from ?? null,
      input.to ?? null,
      JSON.stringify(input.metrics),
      input.scriptHash,
      input.resultPath,
      input.reportAppended ? 1 : 0,
      input.createdAt,
      input.createdAt,
    );
  }

  /** 把目录里已有、表里没有的运行补进来；表是索引，文件是权威。 */
  function backfill(opened: DatabaseSync): void {
    let entries: Dirent[];
    try {
      entries = readdirSync(options.runsDir, { withFileTypes: true, encoding: 'utf8' });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      const result = jsonOf(join(options.runsDir, name, 'result.json'));
      if (result === undefined) continue;
      const exists = opened.prepare('SELECT 1 FROM backtest_run WHERE name = ?').get(name);
      if (exists !== undefined) continue;
      const spec = jsonOf(join(options.runsDir, name, 'spec.json')) ?? {};
      const request = jsonOf(join(options.runsDir, name, 'request.json')) ?? {};
      const source = typeof result['source'] === 'object' && result['source'] !== null && !Array.isArray(result['source'])
        ? result['source'] as Record<string, unknown>
        : {};
      const metrics = metricsOf(result['metrics']);
      if (metrics === undefined) continue;
      const mode = result['mode'] === 'signal' ? 'signal' : 'strategy';
      try {
        insert(opened, {
          name,
          ...(stringOr(request['chart']) === undefined ? {} : { chart: stringOr(request['chart'])! }),
          ...(stringOr(spec['studyId']) === undefined ? {} : { studyId: stringOr(spec['studyId'])! }),
          mode,
          status: 'completed',
          ...(numberOr(spec['from']) === undefined ? {} : { from: numberOr(spec['from'])! }),
          ...(numberOr(spec['to']) === undefined ? {} : { to: numberOr(spec['to'])! }),
          metrics,
          scriptHash: stringOr(result['scriptHash']) ?? '',
          resultPath: join(options.runsDir, name, 'result.json'),
          reportAppended: false,
          createdAt: numberOr(request['createdAt']) ?? numberOr(source['to']) ?? 0,
        });
      } catch (error) {
        warn(`[dsh-invest] 回测索引补齐失败(${name}):${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  return {
    record(input) {
      const opened = open();
      if (opened === undefined) return;
      try {
        insert(opened, input);
      } catch (error) {
        warn(`[dsh-invest] 回测索引写入失败(${input.name}):${error instanceof Error ? error.message : String(error)}`);
      }
    },
    markReportAppended(name, appended, at) {
      const opened = open();
      if (opened === undefined) return;
      try {
        opened.prepare(
          "UPDATE backtest_run SET report_appended = ?, status = 'committed', updated_at = ? WHERE name = ?",
        ).run(appended ? 1 : 0, at, name);
      } catch (error) {
        warn(`[dsh-invest] 回测索引更新失败(${name}):${error instanceof Error ? error.message : String(error)}`);
      }
    },
    list(filter = {}) {
      const opened = open();
      if (opened === undefined) return [];
      const limit = Math.min(Math.max(Math.trunc(filter.limit ?? 20), 1), 100);
      try {
        const rows = filter.chart === undefined
          ? opened.prepare('SELECT * FROM backtest_run ORDER BY created_at DESC LIMIT ?').all(limit)
          : opened.prepare('SELECT * FROM backtest_run WHERE chart = ? ORDER BY created_at DESC LIMIT ?').all(filter.chart, limit);
        return rows.map((row) => {
          const record = row as Record<string, unknown>;
          const metrics = metricsOf(JSON.parse(String(record['metrics'] ?? '{}')));
          return {
            name: String(record['name']),
            ...(stringOr(record['chart']) === undefined ? {} : { chart: stringOr(record['chart'])! }),
            ...(stringOr(record['study_id']) === undefined ? {} : { studyId: stringOr(record['study_id'])! }),
            mode: record['mode'] === 'signal' ? 'signal' : 'strategy',
            status: record['status'] === 'committed' ? 'committed'
              : record['status'] === 'staged' ? 'staged' : 'completed',
            ...(numberOr(record['from_ms']) === undefined ? {} : { from: numberOr(record['from_ms'])! }),
            ...(numberOr(record['to_ms']) === undefined ? {} : { to: numberOr(record['to_ms'])! }),
            metrics: metrics ?? { finalEquity: 0, totalReturnPct: 0, maxDrawdownPct: 0, sharpe: 0, sortino: 0, trades: 0 },
            scriptHash: String(record['script_hash'] ?? ''),
            resultPath: String(record['result_path'] ?? ''),
            reportAppended: record['report_appended'] === 1,
            createdAt: numberOr(record['created_at']) ?? 0,
          } satisfies BacktestRunRecord;
        });
      } catch (error) {
        warn(`[dsh-invest] 回测索引读取失败:${error instanceof Error ? error.message : String(error)}`);
        return [];
      }
    },
  };
}
