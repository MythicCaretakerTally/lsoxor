// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 场景样本账本：内存投影 + 全局 sqlite。
 *
 * 选择在热路径上只读内存；DB 负责三件事：重启后还记得、能回答“最近为什么变差”、
 * 以及让算法以后可以离线重放。写入是**批量**的 —— `node:sqlite` 是同步 API，一次
 * 5s 轮询就 fsync 一次会把宿主卡住。
 *
 * 坏库与打不开的库都不能挡启动：前者改名 `.bad` 后重建，后者降级为纯内存，只
 * warn。统计是**可丢弃的诊断资产**，不是用户数据。
 *
 * @module dsh-invest/host/invest/scenes/stats
 */

import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SceneSample } from '../../../shared/invest/scene.ts';

/** 每对 `(scene, version, source)` 保留的条数。 */
export const SCENE_KEEP_PER_PAIR = 200;
/** 库总行数上限。 */
export const SCENE_MAX_ROWS = 20_000;
/** 样本参与统计的最大年龄；更老的会被清理。 */
export const SCENE_SAMPLE_TTL_MS = 14 * 24 * 60 * 60 * 1_000;
/** schema 版本；不认识就按坏库处理。 */
const SCHEMA_VERSION = 1;

const DDL = `
  CREATE TABLE IF NOT EXISTS samples(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scene TEXT NOT NULL,
    scene_version INTEGER NOT NULL,
    source TEXT NOT NULL,
    at INTEGER NOT NULL,
    ms INTEGER NOT NULL,
    outcome TEXT NOT NULL,
    code TEXT,
    stale INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS samples_pair
    ON samples(scene, scene_version, source, at DESC);

  CREATE TABLE IF NOT EXISTS overrides(
    workspace TEXT NOT NULL,
    scene TEXT NOT NULL,
    source TEXT NOT NULL,
    PRIMARY KEY(workspace, scene, source)
  ) WITHOUT ROWID;

  CREATE TABLE IF NOT EXISTS pins(
    workspace TEXT NOT NULL,
    scene TEXT NOT NULL,
    source TEXT NOT NULL,
    PRIMARY KEY(workspace, scene)
  ) WITHOUT ROWID;
`;

/** 账本构造参数。 */
export interface SceneStatsOptions {
  /** sqlite 文件；`:memory:` 只给测试用。 */
  readonly file: string;
  /** 时钟（测试注入）。 */
  readonly now?: () => number;
  /** 诊断出口。 */
  readonly warn?: (message: string) => void;
  /** 每对保留条数。 */
  readonly maxPerPair?: number;
  /** 总行数上限。 */
  readonly maxRows?: number;
  /** 样本年龄上限。 */
  readonly ttlMs?: number;
}

/** 账本统计。 */
export interface SceneStatsReport {
  /** 库里当前行数（内存模式为内存行数）。 */
  readonly rows: number;
  /** 还没落盘的样本数。 */
  readonly pending: number;
  /** 落盘失败次数；内存统计不受影响。 */
  readonly writeErrors: number;
  /** `memory` = 库打不开，只在进程内活着。 */
  readonly mode: 'sqlite' | 'memory';
}

/** 场景样本账本。 */
export interface SceneStatsStore {
  /** 记一条样本；同步进内存，异步批量落盘。 */
  record(scene: string, version: number, source: string, sample: SceneSample): void;
  /** 读某个候选最近的样本，按时间升序。 */
  window(
    scene: string,
    version: number,
    source: string,
    limit: number,
    since: number,
  ): readonly SceneSample[];
  /** 把待写样本落盘（批量、事务、顺手清理）。 */
  flush(): void;
  /** 当前统计。 */
  stats(): SceneStatsReport;
  /** 某个工作区对某场景排除的 source。 */
  excluded(workspace: string | undefined, scene: string): readonly string[];
  /** 设置/取消排除。 */
  setExcluded(
    workspace: string | undefined,
    scene: string,
    source: string,
    excluded: boolean,
  ): void;
  /** 某个工作区手动指定的候选；没有时 undefined。 */
  pinned(workspace: string | undefined, scene: string): string | undefined;
  /** 指定/清除手动候选（`null` = 回到自动）。 */
  setPinned(workspace: string | undefined, scene: string, source: string | null): void;
  /** 当前模式。 */
  readonly mode: 'sqlite' | 'memory';
  /** flush 后关库；幂等。 */
  dispose(): void;
}

/** `(scene, version, source)` 的键。 */
function pairKey(scene: string, version: number, source: string): string {
  return [scene, String(version), source].join('\u0000');
}

/** 解析键。 */
function parseKey(key: string): { scene: string; version: number; source: string } {
  const [scene = '', version = '0', source = ''] = key.split('\u0000');
  return { scene, version: Number(version), source };
}

/**
 * 造一个账本。
 * @param options - 文件、时钟与上限。
 * @returns 账本。
 */
export function createSceneStatsStore(options: SceneStatsOptions): SceneStatsStore {
  const nowOf = options.now ?? ((): number => Date.now());
  const warn = options.warn ?? ((): void => {});
  const maxPerPair = positive(options.maxPerPair, SCENE_KEEP_PER_PAIR);
  const maxRows = positive(options.maxRows, SCENE_MAX_ROWS);
  const ttlMs = positive(options.ttlMs, SCENE_SAMPLE_TTL_MS);
  const file = options.file;

  let db: DatabaseSync | undefined;
  let mode: 'sqlite' | 'memory' = 'memory';
  const memory = new Map<string, SceneSample[]>();
  const loaded = new Set<string>();
  let pending: Array<{ scene: string; version: number; source: string; sample: SceneSample }> = [];
  let writeErrors = 0;
  let disposed = false;
  /** 内存模式下的排除项（没有库可落）。 */
  const memoryExcludes = new Map<string, string[]>();
  /** sqlite 模式下排除项的内存缓存：读路径每 5s 一次，不能每次都查库。 */
  const excludeCache = new Map<string, string[]>();
  /** 内存模式下的手动指定。 */
  const memoryPins = new Map<string, string>();
  /** sqlite 模式下的手动指定缓存；`null` = 查过、没有。 */
  const pinCache = new Map<string, string | null>();

  const open = (): DatabaseSync | undefined => {
    if (file !== ':memory:') {
      try {
        mkdirSync(dirname(file), { recursive: true });
      } catch (error) {
        warn(`scene stats: 建目录失败，降级为内存(${messageOf(error)})`);
        return undefined;
      }
    }
    try {
      const opened = new DatabaseSync(file);
      try {
        opened.exec('PRAGMA journal_mode = WAL;');
      } catch {
        // 某些文件系统不支持 WAL；继续用默认日志模式。
      }
      opened.exec('PRAGMA busy_timeout = 2000;');
      const version = userVersion(opened);
      if (version === 0) {
        opened.exec(DDL);
        opened.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
      } else if (version !== SCHEMA_VERSION) {
        opened.close();
        throw new Error(`schema user_version=${version} 不认识`);
      } else {
        opened.exec(DDL);
      }
      return opened;
    } catch (error) {
      // 磁盘上的文件可能是坏的：先改名留证，再试一次；仍失败就内存模式。
      if (file !== ':memory:' && existsSync(file)) {
        try {
          renameSync(file, `${file}.bad`);
          warn(`scene stats: 坏库已改名 ${file}.bad(${messageOf(error)})`);
          const recreated = new DatabaseSync(file);
          recreated.exec(DDL);
          recreated.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
          return recreated;
        } catch (again) {
          warn(`scene stats: 重建失败，降级为内存(${messageOf(again)})`);
          return undefined;
        }
      }
      warn(`scene stats: 打不开 ${file}，降级为内存(${messageOf(error)})`);
      return undefined;
    }
  };

  db = open();
  mode = db === undefined ? 'memory' : 'sqlite';

  /** 懒加载一对样本（DB 已存在时）。 */
  const ensureLoaded = (key: string): void => {
    if (loaded.has(key) || db === undefined) return;
    const { scene, version, source } = parseKey(key);
    try {
      const rows = db.prepare(
        `SELECT at, ms, outcome, code, stale FROM samples
         WHERE scene = ? AND scene_version = ? AND source = ?
         ORDER BY at DESC, id DESC LIMIT ?`,
      ).all(scene, version, source, maxPerPair) as Array<{
        at: number; ms: number; outcome: string; code: string | null; stale: number;
      }>;
      memory.set(key, rows.reverse().map(rowOf));
      loaded.add(key);
    } catch (error) {
      warn(`scene stats: 读取 ${key} 失败(${messageOf(error)})`);
      memory.set(key, []);
      loaded.add(key);
    }
  };

  /** DB 删除发生后，把已加载的对重新读一遍，避免内存投影比库旧。 */
  const reloadLoaded = (): void => {
    if (db === undefined) return;
    for (const key of loaded) {
      const { scene, version, source } = parseKey(key);
      try {
        const rows = db.prepare(
          `SELECT at, ms, outcome, code, stale FROM samples
           WHERE scene = ? AND scene_version = ? AND source = ?
           ORDER BY at DESC, id DESC LIMIT ?`,
        ).all(scene, version, source, maxPerPair) as Array<{
          at: number; ms: number; outcome: string; code: string | null; stale: number;
        }>;
        memory.set(key, rows.reverse().map(rowOf));
      } catch (error) {
        warn(`scene stats: 重新加载 ${key} 失败(${messageOf(error)})`);
      }
    }
  };

  /** 事务内清理：每对上限、TTL、总行数。返回是否删过行。 */
  const prune = (database: DatabaseSync, pairs: readonly string[]): boolean => {
    let deleted = false;
    const trim = database.prepare(
      `DELETE FROM samples WHERE id IN (
         SELECT id FROM samples
         WHERE scene = ? AND scene_version = ? AND source = ?
         ORDER BY at DESC, id DESC LIMIT -1 OFFSET ?
       )`,
    );
    for (const key of pairs) {
      const { scene, version, source } = parseKey(key);
      const result = trim.run(scene, version, source, maxPerPair);
      deleted = (result.changes ?? 0) > 0 || deleted;
    }
    const expired = database.prepare('DELETE FROM samples WHERE at < ?').run(nowOf() - ttlMs);
    deleted = (expired.changes ?? 0) > 0 || deleted;

    const total = countRows(database);
    if (total > maxRows) {
      const excess = total - maxRows;
      const oldest = database.prepare(
        'DELETE FROM samples WHERE id IN (SELECT id FROM samples ORDER BY at ASC, id ASC LIMIT ?)',
      ).run(excess);
      deleted = (oldest.changes ?? 0) > 0 || deleted;
    }
    return deleted;
  };

  const flush = (): void => {
    if (disposed || pending.length === 0) return;
    if (db === undefined) {
      // 内存模式：只保留内存里的部分，pending 没有落点。
      pending = [];
      return;
    }
    const batch = pending;
    pending = [];
    const pairs = [...new Set(batch.map((one) => pairKey(one.scene, one.version, one.source)))];
    const insert = db.prepare(
      `INSERT INTO samples(scene, scene_version, source, at, ms, outcome, code, stale)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    try {
      db.exec('BEGIN');
      for (const one of batch) {
        insert.run(
          one.scene,
          one.version,
          one.source,
          one.sample.at,
          one.sample.ms,
          one.sample.outcome,
          one.sample.code ?? null,
          one.sample.stale === true ? 1 : 0,
        );
      }
      if (prune(db, pairs)) reloadLoaded();
      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // 事务可能已经因为错误结束；再回滚一次只会抛，忽略。
      }
      writeErrors += 1;
      warn(`scene stats: 落盘失败(${messageOf(error)})`);
      // 不丢内存里的统计；只把待写队列限制在一个有界范围内。
      pending = [...batch, ...pending].slice(-maxRows);
    }
  };

  return {
    record(scene, version, source, sample) {
      if (disposed) return;
      if (!Number.isFinite(sample.at) || !Number.isFinite(sample.ms)) return;
      const key = pairKey(scene, version, source);
      ensureLoaded(key);
      const list = memory.get(key) ?? [];
      list.push(sample);
      if (list.length > maxPerPair) list.splice(0, list.length - maxPerPair);
      memory.set(key, list);
      pending.push({ scene, version, source, sample });
    },

    window(scene, version, source, limit, since) {
      const key = pairKey(scene, version, source);
      ensureLoaded(key);
      const list = memory.get(key) ?? [];
      const filtered = list
        .filter((sample) => sample.at >= since)
        .sort((left, right) => left.at - right.at);
      return limit > 0 ? filtered.slice(-limit) : [];
    },

    flush,

    stats() {
      const rows = db === undefined
        ? [...memory.values()].reduce((sum, list) => sum + list.length, 0)
        : countRows(db);
      return { rows, pending: pending.length, writeErrors, mode };
    },

    excluded(workspace, scene) {
      const key = workspaceKey(workspace, scene);
      if (db === undefined) return memoryExcludes.get(key) ?? [];
      const cached = excludeCache.get(key);
      if (cached !== undefined) return cached;
      try {
        const rows = db.prepare(
          'SELECT source FROM overrides WHERE workspace = ? AND scene = ? ORDER BY source',
        ).all(workspace ?? '', scene) as Array<{ source: string }>;
        const sources = rows.map((row) => row.source);
        excludeCache.set(key, sources);
        return sources;
      } catch (error) {
        warn(`scene stats: 读取排除项失败(${messageOf(error)})`);
        return [];
      }
    },

    setExcluded(workspace, scene, source, excluded) {
      if (disposed) return;
      if (db === undefined) {
        const key = workspaceKey(workspace, scene);
        const current = new Set(memoryExcludes.get(key) ?? []);
        if (excluded) current.add(source);
        else current.delete(source);
        memoryExcludes.set(key, [...current].sort());
        return;
      }
      try {
        if (excluded) {
          db.prepare(
            'INSERT OR IGNORE INTO overrides(workspace, scene, source) VALUES (?, ?, ?)',
          ).run(workspace ?? '', scene, source);
        } else {
          db.prepare(
            'DELETE FROM overrides WHERE workspace = ? AND scene = ? AND source = ?',
          ).run(workspace ?? '', scene, source);
        }
        excludeCache.delete(workspaceKey(workspace, scene));
      } catch (error) {
        writeErrors += 1;
        warn(`scene stats: 写排除项失败(${messageOf(error)})`);
      }
    },

    get mode() {
      return mode;
    },

    pinned(workspace, scene) {
      const key = workspaceKey(workspace, scene);
      if (db === undefined) return memoryPins.get(key);
      if (pinCache.has(key)) return pinCache.get(key) ?? undefined;
      try {
        const row = db.prepare(
          'SELECT source FROM pins WHERE workspace = ? AND scene = ?',
        ).get(workspace ?? '', scene) as { source?: string } | undefined;
        const source = typeof row?.source === 'string' ? row.source : null;
        pinCache.set(key, source);
        return source ?? undefined;
      } catch (error) {
        warn(`scene stats: 读取手动指定失败(${messageOf(error)})`);
        return undefined;
      }
    },

    setPinned(workspace, scene, source) {
      if (disposed) return;
      const key = workspaceKey(workspace, scene);
      if (db === undefined) {
        if (source === null) memoryPins.delete(key);
        else memoryPins.set(key, source);
        return;
      }
      try {
        if (source === null) {
          db.prepare('DELETE FROM pins WHERE workspace = ? AND scene = ?')
            .run(workspace ?? '', scene);
        } else {
          db.prepare(
            'INSERT OR REPLACE INTO pins(workspace, scene, source) VALUES (?, ?, ?)',
          ).run(workspace ?? '', scene, source);
        }
        pinCache.delete(key);
      } catch (error) {
        writeErrors += 1;
        warn(`scene stats: 写手动指定失败(${messageOf(error)})`);
      }
    },

    dispose() {
      if (disposed) return;
      flush();
      disposed = true;
      try {
        db?.close();
      } catch (error) {
        warn(`scene stats: 关库失败(${messageOf(error)})`);
      }
      db = undefined;
      memory.clear();
      loaded.clear();
      excludeCache.clear();
      memoryExcludes.clear();
      pinCache.clear();
      memoryPins.clear();
      pending = [];
    },
  };
}

/** 排除项的内存键。 */
function workspaceKey(workspace: string | undefined, scene: string): string {
  return [workspace ?? '', scene].join('\u0000');
}

/** 读 `PRAGMA user_version`。 */
function userVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined;
  return typeof row?.user_version === 'number' ? row.user_version : 0;
}

/** 当前行数。 */
function countRows(db: DatabaseSync): number {
  try {
    const row = db.prepare('SELECT COUNT(*) AS n FROM samples').get() as { n?: number } | undefined;
    return typeof row?.n === 'number' ? row.n : 0;
  } catch {
    return 0;
  }
}

/** DB 行 → 样本。 */
function rowOf(row: {
  at: number; ms: number; outcome: string; code: string | null; stale: number;
}): SceneSample {
  return {
    at: row.at,
    ms: row.ms,
    outcome: row.outcome === 'ok' || row.outcome === 'malformed' ? row.outcome : 'error',
    ...(row.stale === 1 ? { stale: true as const } : {}),
    ...(row.code === null ? {} : { code: row.code }),
  };
}

/** 正数上限；坏值走缺省。 */
function positive(value: number | undefined, fallback: number): number {
  return value === undefined || !Number.isFinite(value) || value <= 0 ? fallback : Math.floor(value);
}

/** 异常折成一句话。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
