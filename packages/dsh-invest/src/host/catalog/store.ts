// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的目录的持久化：热库（active + previous）与冷库（retired）。
 *
 * 目录是缓存：可以丢、可以重采；坏库改名重建。提交是原子的：读者只读 active 与
 * slot 指针，冷库只保存被替换下来的代。
 *
 * @module dsh-invest/host/catalog/store
 */

import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ASSET_CLASSES,
  type AssetClass,
} from '../../shared/market/ids.ts';
import type {
  CatalogError,
  CatalogField,
  CatalogFilter,
  CatalogGcReport,
  CatalogHit,
  CatalogHitRow,
  CatalogLookup,
  CatalogPage,
  CatalogReport,
  CatalogRow,
  CatalogSearchQuery,
  CatalogSlotDecl,
  CatalogSlotState,
  CatalogSnapshot,
  CatalogSourceReport,
  CatalogContributor,
  CatalogScreenRow,
  CatalogScreenResult,
} from '../../shared/invest/catalog.ts';
import {
  CATALOG_BREAKER_BASE_MS,
  CATALOG_BREAKER_FAILS,
  CATALOG_BREAKER_MAX_MS,
  isCatalogStatus,
} from '../../shared/invest/catalog.ts';
import { constants } from 'node:sqlite';
import type { SceneSample } from '../../shared/invest/scene.ts';
import { CatalogScreenError, screenRowOf } from './screen.ts';
import { SCREEN_MAX_ROWS, SCREEN_TABLE, validateAndPrepare } from './sqlsafe.ts';
import { scoreOf } from '../invest/scenes/score.ts';

/** 热库 schema 版本。 */
const SCHEMA_VERSION = 6;
const SEARCH_LIMIT_MAX = 2_000;
const SEARCH_LIMIT_DEFAULT = 500;
const SEARCH_ESCAPE = '\\';
const STAGING_TTL_MS = 60 * 60 * 1_000;
const GC_INTERVAL_MS = 60 * 60 * 1_000;
/** staging 每批行数；批与批之间让出事件循环。 */
const STAGING_CHUNK = 2_000;
/** 提交后到协调器写下真实排期之间的保守复查间隔。 */
const COMMIT_RECHECK_MS = 60_000;

type Row = Record<string, unknown>;

/** Store 的可恢复错误。 */
export class CatalogStoreError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'CatalogStoreError';
  }
}

/** `node:sqlite` 的 authorizer（Node 24+；老运行期没有就只靠双层校验）。 */
interface AuthorizerDatabase {
  setAuthorizer(
    callback: ((action: number, table: unknown, column: unknown, db: unknown, trigger: unknown) => number) | null,
  ): void;
}

/** authorizer 用到的 SQLite 动作码；`@types/node` 还没把这几个键写进 constants。 */
interface AuthorizerConstants {
  readonly SQLITE_OK: number;
  readonly SQLITE_DENY: number;
  readonly SQLITE_READ: number;
  readonly SQLITE_SELECT: number;
  readonly SQLITE_FUNCTION: number;
  readonly SQLITE_RECURSIVE: number;
}

const AUTHORIZER = constants as unknown as AuthorizerConstants;

/** 构造参数。 */
export interface CatalogStoreOptions {
  readonly file: string;
  readonly archiveFile: string;
  readonly now?: () => number;
  readonly warn?: (message: string) => void;
  /** 测试注入：staging 写完后、换指针前触发（用来模拟进程崩溃）。 */
  readonly onStaging?: () => void;
}

/** 提交输入。 */
export interface CatalogCommitInput {
  readonly slot: CatalogSlotDecl;
  readonly owner: string;
  readonly source: string;
  readonly contributors: readonly CatalogContributor[];
  readonly asOf: number;
  readonly rows: readonly CatalogRow[];
  readonly missing?: readonly CatalogField[];
  readonly nextRefreshAt?: number | null;
}

/** 提交结果。 */
export interface CatalogCommitResult {
  readonly generation: number;
  readonly rows: number;
  readonly digest: string;
  readonly bytes: number;
  /** 内容与上一代相同：没有建新 generation，只推进了时点。 */
  readonly unchanged: boolean;
}

/** Store 面。 */
export interface CatalogStore {
  available(): boolean;
  slot(id: string): CatalogSlotState | undefined;
  slots(): readonly CatalogSlotState[];
  due(now: number): readonly CatalogSlotState[];
  nextDueAt(): number | undefined;
  claim(slot: string, owner: string, ttlMs: number, now: number): boolean;
  /** 当前租约的到期时刻；没有租约时 undefined。 */
  leaseExpiry(slot: string): number | undefined;
  release(slot: string, owner: string): void;
  commit(input: CatalogCommitInput): Promise<CatalogCommitResult>;
  /**
   * 写下一代刷新点；行还不存在（首次刷新失败）时补一条没有 generation 的占位行。
   *
   * `identity` 是 slot 的结构化身份（`CatalogSlotDecl` 的 venue/market）。补占位行
   * 必须有它 —— 从 `slot` 串里拆是另一种身份语法，拆错会写进一个读不回来的 slot。
   * 不补占位行时（行已经存在）可以不传。
   */
  schedule(slot: string, next: {
    nextRefreshAt?: number | null;
    hardDeadlineAt?: number | null;
    state?: CatalogSlotState['state'];
    error?: CatalogError;
    failures?: number;
    /** 暂停自动刷新；只有配置变化或手动刷新才会再试。 */
    blocked?: boolean;
  }, identity?: { readonly venue: string; readonly market: string }): void;
  /** 当前提交版本；客户端只靠它判断内容变没变。 */
  revision(): number;
  search(query: CatalogSearchQuery): CatalogPage;
  get(key: CatalogLookup): CatalogHit | undefined;
  /** text2sql：只读 `screen_instrument`，最多返回 `limit` 行。 */
  screen(sql: string, limit: number): CatalogScreenResult;
  /** 一个 venue 下属于同一个事件的目录行(预测市场)。 */
  rowsByEvent(venue: string, eventId: string): readonly CatalogRow[];
  /** 同一个 `question · outcome` 前缀的目录行(事件字段缺席时的退路)。 */
  rowsByQuestion(venue: string, question: string): readonly CatalogRow[];
  snapshot(slot: string): CatalogSnapshot | undefined;
  iterate(slot: string, filter?: CatalogFilter, generation?: number): AsyncIterable<readonly CatalogRow[]>;
  samples(slot: string, source: string): readonly SceneSample[];
  stateOf(slot: string, source: string): { breakerUntil?: number; demoteUntil?: number; probation?: boolean };
  record(slot: string, source: string, sample: SceneSample, retryAfterMs?: number): void;
  lastRows(slot: string, source: string): number | undefined;
  sources(slot: string): readonly CatalogSourceReport[];
  setOverride(slot: string, source: string, mode: 'pin' | 'exclude' | null): void;
  overrides(): ReadonlyMap<string, 'pin' | 'exclude'>;
  gc(now: number): CatalogGcReport;
  report(): CatalogReport;
  close(): void;
}

/** trigram 一次的匹配单元是 3 个字符;更短的查询切不出三元组,只能 LIKE。 */
const FTS_MIN_QUERY = 3;

/**
 * FTS5 trigram 索引:子串匹配(不是分词匹配)。
 *
 * 用 trigram 而不是默认分词器,是因为标的搜索里 `pepe` 要能命中 `1000PEPEUSDT`,
 * 而默认分词把整串当一个 token,只有前缀查询能命中。`slot/ticker` 用来回连
 * `active_instrument`(它 `WITHOUT ROWID`,没有 rowid 可用),`venue/asset_class`
 * 用来在 FTS 里就把过滤做完,计数不必 join。
 */
const FTS_DDL = `
CREATE VIRTUAL TABLE IF NOT EXISTS instrument_fts USING fts5(
  ticker_upper, base_upper, name, description, event_title,
  slot UNINDEXED, ticker UNINDEXED, venue UNINDEXED, asset_class UNINDEXED,
  tokenize='trigram'
);`;

const HOT_DDL = `
CREATE TABLE IF NOT EXISTS slot (
  id TEXT PRIMARY KEY,
  venue TEXT NOT NULL,
  market TEXT NOT NULL,
  generation INTEGER NOT NULL,
  previous_generation INTEGER,
  source TEXT NOT NULL,
  contributors TEXT NOT NULL,
  missing TEXT NOT NULL DEFAULT '[]',
  as_of INTEGER NOT NULL,
  indexed_at INTEGER NOT NULL,
  rows INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  digest TEXT NOT NULL,
  state TEXT NOT NULL,
  next_refresh_at INTEGER,
  hard_deadline_at INTEGER,
  last_error TEXT,
  failures INTEGER NOT NULL DEFAULT 0,
  unchanged_streak INTEGER NOT NULL DEFAULT 0,
  blocked INTEGER NOT NULL DEFAULT 0,
  policy_hash TEXT
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS active_instrument (
  slot TEXT NOT NULL, venue TEXT NOT NULL, market TEXT NOT NULL,
  ticker TEXT NOT NULL, ticker_upper TEXT NOT NULL,
  base TEXT NOT NULL, base_upper TEXT NOT NULL, quote TEXT NOT NULL DEFAULT '',
  asset_class TEXT NOT NULL, type TEXT, name TEXT, description TEXT,
  status TEXT, mintick REAL, price REAL, market_cap REAL, float_market_cap REAL,
  turnover REAL, volume REAL, change_pct REAL, event_id TEXT, event_title TEXT,
  outcome_index INTEGER, source TEXT NOT NULL, generation INTEGER NOT NULL,
  as_of INTEGER NOT NULL, seq INTEGER NOT NULL,
  PRIMARY KEY (slot, ticker)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS active_ticker_upper ON active_instrument(ticker_upper);
CREATE INDEX IF NOT EXISTS active_base_seq ON active_instrument(base_upper, seq);
CREATE INDEX IF NOT EXISTS active_class_base ON active_instrument(asset_class, base_upper);
-- 单标的查找(/catalog/instrument、事件查询的起点)与事件聚合:
-- 主键是 (slot, ticker),不按 venue 查会全表扫。
CREATE INDEX IF NOT EXISTS active_venue_ticker ON active_instrument(venue, ticker);
CREATE INDEX IF NOT EXISTS active_venue_event ON active_instrument(venue, event_id);

CREATE TABLE IF NOT EXISTS previous_instrument (
  slot TEXT NOT NULL, venue TEXT NOT NULL, market TEXT NOT NULL,
  ticker TEXT NOT NULL, ticker_upper TEXT NOT NULL,
  base TEXT NOT NULL, base_upper TEXT NOT NULL, quote TEXT NOT NULL DEFAULT '',
  asset_class TEXT NOT NULL, type TEXT, name TEXT, description TEXT,
  status TEXT, mintick REAL, price REAL, market_cap REAL, float_market_cap REAL,
  turnover REAL, volume REAL, change_pct REAL, event_id TEXT, event_title TEXT,
  outcome_index INTEGER, source TEXT NOT NULL, generation INTEGER NOT NULL,
  as_of INTEGER NOT NULL,
  PRIMARY KEY (slot, ticker)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS staging_instrument (
  slot TEXT NOT NULL, generation INTEGER NOT NULL, venue TEXT NOT NULL,
  market TEXT NOT NULL, ticker TEXT NOT NULL, ticker_upper TEXT NOT NULL,
  base TEXT NOT NULL, base_upper TEXT NOT NULL, quote TEXT NOT NULL DEFAULT '',
  asset_class TEXT NOT NULL, type TEXT, name TEXT, description TEXT,
  status TEXT, mintick REAL, price REAL, market_cap REAL, float_market_cap REAL,
  turnover REAL, volume REAL, change_pct REAL, event_id TEXT, event_title TEXT,
  outcome_index INTEGER, source TEXT NOT NULL, as_of INTEGER NOT NULL, seq INTEGER NOT NULL,
  PRIMARY KEY (slot, generation, ticker)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS generation (
  slot TEXT, generation INTEGER, state TEXT,
  source TEXT, contributors TEXT, missing TEXT NOT NULL DEFAULT '[]',
  as_of INTEGER, rows INTEGER, bytes INTEGER, digest TEXT,
  created_at INTEGER, committed_at INTEGER, retired_at INTEGER,
  PRIMARY KEY (slot, generation)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS source_sample (
  id INTEGER PRIMARY KEY,
  slot TEXT NOT NULL, source TEXT NOT NULL, at INTEGER NOT NULL,
  ms INTEGER NOT NULL, outcome TEXT NOT NULL, stale INTEGER NOT NULL DEFAULT 0, code TEXT
);

CREATE TABLE IF NOT EXISTS source_state (
  slot TEXT NOT NULL, source TEXT NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0, cooldown_ms INTEGER NOT NULL DEFAULT 0,
  breaker_until INTEGER, demote_until INTEGER, probation INTEGER NOT NULL DEFAULT 0,
  last_rows INTEGER, last_at INTEGER, last_code TEXT, last_message TEXT,
  PRIMARY KEY (slot, source)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS lease (
  slot TEXT PRIMARY KEY, owner TEXT NOT NULL, expires_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS override (
  slot TEXT NOT NULL, source TEXT NOT NULL, mode TEXT NOT NULL,
  PRIMARY KEY (slot, source)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID;
` + FTS_DDL;

const COLD_DDL = `
CREATE TABLE IF NOT EXISTS generation_cold (
  slot TEXT, generation INTEGER, state TEXT,
  source TEXT, contributors TEXT, missing TEXT NOT NULL DEFAULT '[]',
  as_of INTEGER, rows INTEGER, bytes INTEGER, digest TEXT,
  created_at INTEGER, committed_at INTEGER, retired_at INTEGER, moved_at INTEGER,
  PRIMARY KEY (slot, generation)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS instrument_cold (
  generation INTEGER NOT NULL, slot TEXT NOT NULL, venue TEXT NOT NULL, market TEXT NOT NULL,
  ticker TEXT NOT NULL, ticker_upper TEXT NOT NULL,
  base TEXT NOT NULL, base_upper TEXT NOT NULL, quote TEXT NOT NULL DEFAULT '',
  asset_class TEXT NOT NULL, type TEXT, name TEXT, description TEXT,
  status TEXT, mintick REAL, price REAL, event_id TEXT, event_title TEXT,
  outcome_index INTEGER, source TEXT NOT NULL, as_of INTEGER NOT NULL,
  PRIMARY KEY (generation, slot, ticker)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS generation_cold_retired ON generation_cold(retired_at);
`;

function nowMs(): number {
  return Date.now();
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

function clamp(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

/**
 * 用户输入 → FTS5 匹配串。
 *
 * 整串包成短语:trigram 下等价于「包含这段子串」,也顺手挡掉 `*` `(` `-` 这些
 * FTS 语法字符(它们会被当成运算符,一输入就报错)。
 * @param value - 原始查询。
 * @returns 可安全塞进 `MATCH` 的字符串。
 */
function ftsQueryOf(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function likePattern(value: string, prefix: boolean): string {
  const escaped = value.replace(/[\\%_]/g, (match) => `${SEARCH_ESCAPE}${match}`);
  return prefix ? `${escaped}%` : `%${escaped}%`;
}

/**
 * 复合游标：按 `(k1, k2, …, kn)` 的字典序取「严格大于上一行」的那一段。
 *
 * 空查询的排序是 市值/成交额/价格/代码 的降级链，单靠偏移量在并发写入后
 * 会重复或漏行；游标必须把整条链的末值都带上。
 * @param keys - 排序键（外层的列别名，按排序顺序）。
 * @param values - 上一行在这些键上的值。
 * @returns WHERE 片段与参数。
 */
function cursorClause(
  keys: readonly string[],
  values: readonly unknown[],
): { readonly sql: string; readonly args: (string | number)[] } {
  let sql = `${keys[keys.length - 1]!} > ?`;
  let args: (string | number)[] = [values[values.length - 1] as string | number];
  for (let index = keys.length - 2; index >= 0; index -= 1) {
    sql = `(${keys[index]!} > ? OR (${keys[index]!} = ? AND ${sql}))`;
    args = [values[index] as string | number, values[index] as string | number, ...args];
  }
  return { sql, args };
}

/** `question · outcome` 的 question 前缀匹配。 */
function likeQuestion(value: string): string {
  const escaped = value.replace(/[\\%_]/g, (match) => `${SEARCH_ESCAPE}${match}`);
  return `${escaped} · %`;
}

function jsonOf(value: unknown): string {
  return JSON.stringify(value);
}

function parseJson<T>(text: string | null, fallback: T): T {
  if (text === null || text === '') return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

/** 行校验与归一。 */
function normalizeRows(input: readonly CatalogRow[]): CatalogRow[] {
  const seen = new Set<string>();
  const out: CatalogRow[] = [];
  for (const row of input) {
    const ticker = row.ticker.trim();
    if (ticker === '') throw new CatalogStoreError('bad-row', 'ticker 不能为空');
    if (seen.has(ticker)) throw new CatalogStoreError('bad-row', `重复 ticker: ${ticker}`);
    if (!(ASSET_CLASSES as readonly string[]).includes(row.assetClass)) {
      throw new CatalogStoreError('bad-row', `未知 assetClass: ${String(row.assetClass)}`);
    }
    if (row.status !== undefined && !isCatalogStatus(row.status)) {
      throw new CatalogStoreError('bad-row', `未知 status: ${String(row.status)}`);
    }
    if (row.mintick !== undefined && (!Number.isFinite(row.mintick) || row.mintick <= 0)) {
      throw new CatalogStoreError('bad-row', `非法 mintick: ${String(row.mintick)}`);
    }
    if (row.price !== undefined && (!Number.isFinite(row.price) || row.price < 0)) {
      throw new CatalogStoreError('bad-row', `非法 price: ${String(row.price)}`);
    }
    for (const field of ['marketCap', 'floatMarketCap', 'turnover', 'volume'] as const) {
      const value = row[field];
      if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
        throw new CatalogStoreError('bad-row', `非法 ${field}: ${String(value)}`);
      }
    }
    if (row.changePct !== undefined && !Number.isFinite(row.changePct)) {
      throw new CatalogStoreError('bad-row', `非法 changePct: ${String(row.changePct)}`);
    }
    seen.add(ticker);
    out.push({ ...row, ticker });
  }
  // ticker 是 ASCII；code unit 序与 localeCompare 在这里一致，十万行时快一个量级。
  return out.sort((left, right) => (left.ticker < right.ticker ? -1 : left.ticker > right.ticker ? 1 : 0));
}

/**
 * 整份行集的 sha256(前 16 位)与 JSON 字节数。
 *
 * 逐行喂 hash:几十万行时先拼成一个几十 MB 的字符串,会在提交前后各留一份
 * 同尺寸的副本。逐行喂出来的摘要与 `JSON.stringify(rows)` 逐字节等价。
 * @param rows - 已规范化的行。
 * @returns 摘要与字节数。
 */
function digestOf(rows: readonly CatalogRow[]): { digest: string; bytes: number } {
  const hash = createHash('sha256');
  let bytes = 1;
  hash.update('[');
  for (let index = 0; index < rows.length; index += 1) {
    if (index > 0) {
      hash.update(',');
      bytes += 1;
    }
    const text = jsonOf(rows[index]);
    hash.update(text);
    bytes += byteLength(text);
  }
  hash.update(']');
  bytes += 1;
  return { digest: hash.digest('hex').slice(0, 16), bytes };
}

function rowOf(raw: Row, stale: boolean): CatalogHitRow {
  return {
    venue: String(raw['venue']),
    ticker: String(raw['ticker']),
    market: String(raw['market'] ?? ''),
    ...(typeof raw['name'] === 'string' ? { name: raw['name'] } : {}),
    ...(typeof raw['description'] === 'string' ? { description: raw['description'] } : {}),
    ...(typeof raw['base'] === 'string' ? { base: raw['base'] } : {}),
    ...(typeof raw['quote'] === 'string' ? { quote: raw['quote'] } : {}),
    assetClass: String(raw['asset_class']) as AssetClass,
    ...(typeof raw['type'] === 'string' ? { type: raw['type'] } : {}),
    ...(typeof raw['status'] === 'string' ? { status: raw['status'] as CatalogRow['status'] } : {}),
    ...(typeof raw['mintick'] === 'number' ? { mintick: raw['mintick'] } : {}),
    ...(typeof raw['price'] === 'number' ? { price: raw['price'] } : {}),
    ...(typeof raw['market_cap'] === 'number' ? { marketCap: raw['market_cap'] } : {}),
    ...(typeof raw['float_market_cap'] === 'number' ? { floatMarketCap: raw['float_market_cap'] } : {}),
    ...(typeof raw['turnover'] === 'number' ? { turnover: raw['turnover'] } : {}),
    ...(typeof raw['volume'] === 'number' ? { volume: raw['volume'] } : {}),
    ...(typeof raw['change_pct'] === 'number' ? { changePct: raw['change_pct'] } : {}),
    ...(typeof raw['event_id'] === 'string' ? { eventId: raw['event_id'] } : {}),
    ...(typeof raw['event_title'] === 'string' ? { eventTitle: raw['event_title'] } : {}),
    ...(typeof raw['outcome_index'] === 'number' ? { outcomeIndex: raw['outcome_index'] } : {}),
  };
}

function catalogRowOfRaw(raw: Row): CatalogRow {
  return { ...rowOf(raw, false) };
}

function contributorsOf(raw: string | null): readonly CatalogContributor[] {
  return parseJson<CatalogContributor[]>(raw, []);
}

function missingOf(raw: string | null): readonly CatalogField[] {
  return parseJson<CatalogField[]>(raw, []);
}

/**
 * 造一个目录 Store。
 * @param options - 热库/冷库路径与诊断。
 * @returns Store 面。
 */
export function createCatalogStore(options: CatalogStoreOptions): CatalogStore {
  const now = options.now ?? nowMs;
  const warn = options.warn ?? (() => { /* 静默 */ });
  let hot: DatabaseSync | undefined;
  let cold: DatabaseSync | undefined;
  let failed = false;
  let closed = false;

  const moveAside = (suffix: 'stale' | 'corrupt'): void => {
    try {
      renameSync(options.file, `${options.file}.${suffix}-${Date.now()}`);
    } catch {
      // 不存在/无权限：下一次再试。
    }
    for (const extra of ['-wal', '-shm']) {
      try {
        rmSync(`${options.file}${extra}`, { force: true });
      } catch {
        // 清理失败不阻断。
      }
    }
  };

  /**
   * 建 FTS 表并按需回填。
   *
   * 迁移只做一次:行数一致就认为已经同步。回填走一条 `INSERT ... SELECT`,不经过
   * JS 逐行 —— 几十万行的目录在升级后第一次打开时也能直接起来。
   * @param database - 热库连接。
   */
  function ensureFts(database: DatabaseSync): void {
    database.exec(FTS_DDL);
    // 极老的库可能还没建 active_instrument；那种库没有可索引的行，等下一次提交再填。
    const hasActive = database.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='active_instrument'",
    ).get() !== undefined;
    if (!hasActive) return;
    const count = (sql: string): number =>
      Number((database.prepare(sql).get() as Row | undefined)?.['n'] ?? 0);
    const fts = count('SELECT count(*) AS n FROM instrument_fts');
    const active = count('SELECT count(*) AS n FROM active_instrument');
    if (fts === active) return;
    database.exec('BEGIN IMMEDIATE');
    try {
      database.exec('DELETE FROM instrument_fts');
      database.exec(
        `INSERT INTO instrument_fts
           (ticker_upper, base_upper, name, description, event_title, slot, ticker, venue, asset_class)
         SELECT ticker_upper, base_upper, coalesce(name, ''), coalesce(description, ''),
                coalesce(event_title, ''), slot, ticker, venue, asset_class
           FROM active_instrument`,
      );
      database.exec('COMMIT');
    } catch (error) {
      try { database.exec('ROLLBACK'); } catch { /* 已回滚 */ }
      throw error;
    }
  }

  const ensureColumn = (
    database: DatabaseSync,
    table: string,
    column: string,
    ddl: string,
  ): void => {
    const columns = database.prepare(`PRAGMA table_info(${table})`).all() as Row[];
    if (columns.some((one) => String(one['name']) === column)) return;
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  };

  const openHot = (): DatabaseSync => {
    mkdirSync(dirname(options.file), { recursive: true });
    const database = new DatabaseSync(options.file);
    database.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; PRAGMA auto_vacuum=INCREMENTAL;');
    const version = Number((database.prepare('PRAGMA user_version').get() as Row | undefined)?.['user_version'] ?? 0);
    let fresh = false;
    if (version === 0) {
      const legacy = database.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='symbol'",
      ).get() as Row | undefined;
      if (legacy !== undefined) {
        database.close();
        moveAside('stale');
        return openHot();
      }
      database.exec(HOT_DDL);
      fresh = true;
    } else if (version < 1 || version > SCHEMA_VERSION) {
      database.close();
      moveAside('stale');
      return openHot();
    } else {
      if (version === 1) {
        // v1 没有连续失败计数；原地加列，旧目录不用丢。
        database.exec('ALTER TABLE slot ADD COLUMN failures INTEGER NOT NULL DEFAULT 0');
      }
      if (version <= 2) {
        // v2 没有搜索索引。全量目录重建一次要几十分钟,不能为了加索引把它丢掉。
        ensureFts(database);
      }
      ensureColumn(database, 'slot', 'unchanged_streak', 'INTEGER NOT NULL DEFAULT 0');
      ensureColumn(database, 'slot', 'blocked', 'INTEGER NOT NULL DEFAULT 0');
      /*
       * v6 起目录行带上游的行情标量（市值/成交额/涨跌幅…）。老库原地加列：
       * 重建一次全量目录要几十分钟，而这些列全是可空的展示/排序字段。
       */
      for (const table of ['active_instrument', 'previous_instrument', 'staging_instrument']) {
        const exists = database.prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        ).get(table) !== undefined;
        if (!exists) continue;
        ensureColumn(database, table, 'market_cap', 'REAL');
        ensureColumn(database, table, 'float_market_cap', 'REAL');
        ensureColumn(database, table, 'turnover', 'REAL');
        ensureColumn(database, table, 'volume', 'REAL');
        ensureColumn(database, table, 'change_pct', 'REAL');
      }
      if (version === 5) {
        /*
         * v5 的目录行没有这些列，升级后旧行全是 NULL，排序只能一路降级到代码。
         * 让在市的股票/ETF 目录在本次启动后排一次队，把新列补上；只做一次，
         * 之后仍按各自的日更/间隔节奏刷新。失败/暂停的 slot 不碰。
         */
        database.exec(`
          UPDATE slot SET next_refresh_at = 0
           WHERE state = 'active' AND generation > 0 AND market IN ('stock', 'etf')
        `);
      }
      /*
       * v4 以前把配置类错误当成 30 分钟重试。迁移时直接暂停这些 slot：
       * 缺 token / 无权限不会自己好，等用户改配置或手动刷新。
       */
      database.exec(`
        UPDATE slot
           SET blocked = 1, next_refresh_at = NULL
         WHERE blocked = 0
           AND state = 'failed'
           AND (CASE WHEN json_valid(last_error) THEN json_extract(last_error, '$.code') END) IN
               ('unconfigured', 'unauthorized', 'forbidden', 'not-covered', 'bad-args')
      `);
    }
    /*
     * text2sql 的唯一可读面：把内部列名换成对模型友好的字段。每次打开重建一次
     * （视图很小），列集变化时不会留下旧形状。
     */
    database.exec(`
      CREATE VIEW IF NOT EXISTS screen_instrument AS
      SELECT venue, market, ticker, name, base, quote, asset_class, type, status,
             price, change_pct, turnover, volume, market_cap, float_market_cap, as_of
        FROM active_instrument
    `);
    if (version !== SCHEMA_VERSION) database.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    /*
     * 只在新建或刚迁移的库上做全量检查：已有库的 quick_check 会把整个文件读一遍，
     * 而首次打开发生在 provider 注册链上，库越大启动越卡。
     */
    if (fresh) {
      const check = database.prepare('PRAGMA quick_check').get() as Row | undefined;
      if (String(check?.['quick_check'] ?? '') !== 'ok') {
        database.close();
        moveAside('corrupt');
        return openHot();
      }
    }
    return database;
  };

  const hotDb = (): DatabaseSync | undefined => {
    if (hot !== undefined) return hot;
    if (closed || failed) return undefined;
    try {
      hot = openHot();
      return hot;
    } catch (error) {
      warn(`[catalog] 打开热库失败:${String(error)}`);
      failed = true;
      return undefined;
    }
  };

  const coldDb = (): DatabaseSync | undefined => {
    if (cold !== undefined) return cold;
    try {
      mkdirSync(dirname(options.archiveFile), { recursive: true });
      const database = new DatabaseSync(options.archiveFile);
      database.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;');
      const version = Number((database.prepare('PRAGMA user_version').get() as Row | undefined)?.['user_version'] ?? 0);
      if (version === 0) {
        database.exec(COLD_DDL);
        database.exec('PRAGMA user_version = 1');
      } else if (version !== 1) {
        database.close();
        renameSync(options.archiveFile, `${options.archiveFile}.stale-${Date.now()}`);
        return coldDb();
      }
      cold = database;
      return cold;
    } catch (error) {
      warn(`[catalog] 打开冷库失败:${String(error)}`);
      return undefined;
    }
  };

  const slotOf = (raw: Row): CatalogSlotState => {
    const hardDeadline = typeof raw['hard_deadline_at'] === 'number' ? raw['hard_deadline_at'] : undefined;
    const state = String(raw['state']) as CatalogSlotState['state'];
    return {
      id: String(raw['id']),
      venue: String(raw['venue']),
      market: String(raw['market']),
      generation: Number(raw['generation']),
      ...(raw['previous_generation'] === null || raw['previous_generation'] === undefined
        ? {}
        : { previousGeneration: Number(raw['previous_generation']) }),
      source: String(raw['source']),
      contributors: contributorsOf(raw['contributors'] === null ? null : String(raw['contributors'])),
      asOf: Number(raw['as_of']),
      indexedAt: Number(raw['indexed_at']),
      rows: Number(raw['rows']),
      bytes: Number(raw['bytes']),
      digest: String(raw['digest']),
      state,
      stale: state === 'stale' || (hardDeadline !== undefined && hardDeadline < now()),
      missing: missingOf(raw['missing'] === null ? null : String(raw['missing'])),
      ...(raw['next_refresh_at'] === null || raw['next_refresh_at'] === undefined
        ? {}
        : { nextRefreshAt: Number(raw['next_refresh_at']) }),
      ...(hardDeadline === undefined ? {} : { hardDeadlineAt: hardDeadline }),
      ...(raw['last_error'] === null || raw['last_error'] === undefined
        ? {}
        : { lastError: parseJson<CatalogError | undefined>(String(raw['last_error']), undefined) }),
      ...(Number(raw['failures'] ?? 0) > 0 ? { failures: Number(raw['failures']) } : {}),
      ...(Number(raw['unchanged_streak'] ?? 0) > 0 ? { unchangedStreak: Number(raw['unchanged_streak']) } : {}),
      ...(Number(raw['blocked'] ?? 0) === 1 ? { blocked: true } : {}),
    };
  };

  const slotRow = (database: DatabaseSync, id: string): Row | undefined =>
    database.prepare('SELECT * FROM slot WHERE id = ?').get(id) as Row | undefined;

  const leaseHeld = (database: DatabaseSync, slot: string, owner: string, at: number): boolean => {
    const lease = database.prepare('SELECT owner, expires_at FROM lease WHERE slot = ?').get(slot) as Row | undefined;
    return lease !== undefined
      && lease['owner'] === owner
      && Number(lease['expires_at'] ?? 0) >= at;
  };

  const allSlotRows = (database: DatabaseSync): Row[] =>
    database.prepare('SELECT * FROM slot ORDER BY id').all() as Row[];

  const archivePrevious = (slot: string, at: number): boolean => {
    const database = hotDb();
    if (database === undefined) return false;
    const generation = database.prepare(
      "SELECT * FROM generation WHERE slot = ? AND state = 'previous'",
    ).get(slot) as Row | undefined;
    if (generation === undefined) return true;
    const archive = coldDb();
    if (archive === undefined) return false;
    const already = archive.prepare(
      'SELECT 1 AS one FROM generation_cold WHERE slot = ? AND generation = ?',
    ).get(slot, Number(generation['generation'])) as Row | undefined;
    if (already !== undefined) return true;
    const rows = database.prepare('SELECT * FROM previous_instrument WHERE slot = ?').all(slot) as Row[];
    try {
      archive.exec('BEGIN IMMEDIATE');
      archive.prepare(
        `INSERT OR REPLACE INTO generation_cold
          (slot, generation, state, source, contributors, missing, as_of, rows, bytes, digest,
           created_at, committed_at, retired_at, moved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        slot,
        Number(generation['generation']),
        'retired',
        String(generation['source'] ?? ''),
        String(generation['contributors'] ?? '[]'),
        String(generation['missing'] ?? '[]'),
        Number(generation['as_of'] ?? 0),
        Number(generation['rows'] ?? 0),
        Number(generation['bytes'] ?? 0),
        String(generation['digest'] ?? ''),
        Number(generation['created_at'] ?? at),
        Number(generation['committed_at'] ?? at),
        Number(generation['retired_at'] ?? at),
        at,
      );
      archive.prepare('DELETE FROM instrument_cold WHERE generation = ? AND slot = ?')
        .run(Number(generation['generation']), slot);
      const insert = archive.prepare(
        `INSERT OR REPLACE INTO instrument_cold
          (generation, slot, venue, market, ticker, ticker_upper, base, base_upper, quote,
           asset_class, type, name, description, status, mintick, price, event_id, event_title,
           outcome_index, source, as_of)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const row of rows) {
        const values: (string | number | null)[] = [
          Number(generation['generation']), slot,
          String(row['venue']), String(row['market']), String(row['ticker']),
          String(row['ticker_upper']), String(row['base']), String(row['base_upper']),
          String(row['quote']), String(row['asset_class']),
          row['type'] === null ? null : String(row['type']),
          row['name'] === null ? null : String(row['name']),
          row['description'] === null ? null : String(row['description']),
          row['status'] === null ? null : String(row['status']),
          typeof row['mintick'] === 'number' ? row['mintick'] : null,
          typeof row['price'] === 'number' ? row['price'] : null,
          row['event_id'] === null ? null : String(row['event_id']),
          row['event_title'] === null ? null : String(row['event_title']),
          typeof row['outcome_index'] === 'number' ? row['outcome_index'] : null,
          String(row['source']), Number(row['as_of']),
        ];
        insert.run(...values);
      }
      archive.exec('COMMIT');
      // 冷库已经是这一代的权威副本；热库只保留 active 与 latest previous。
      database.prepare(
        "DELETE FROM generation WHERE slot = ? AND generation = ? AND state = 'previous'",
      ).run(slot, Number(generation['generation']));
      return true;
    } catch (error) {
      try { archive.exec('ROLLBACK'); } catch { /* 已回滚 */ }
      warn(`[catalog] 冷库归档失败(${slot}):${String(error)}`);
      return false;
    }
  };

  return {
    available() {
      return hotDb() !== undefined;
    },
    slot(id) {
      const database = hotDb();
      if (database === undefined) return undefined;
      const raw = slotRow(database, id);
      return raw === undefined ? undefined : slotOf(raw);
    },
    slots() {
      const database = hotDb();
      return database === undefined ? [] : allSlotRows(database).map(slotOf);
    },
    due(at) {
      const database = hotDb();
      if (database === undefined) return [];
      return (database.prepare(
        'SELECT * FROM slot WHERE blocked = 0 AND next_refresh_at IS NOT NULL AND next_refresh_at <= ? ORDER BY next_refresh_at',
      ).all(at) as Row[]).map(slotOf);
    },
    nextDueAt() {
      const database = hotDb();
      if (database === undefined) return undefined;
      const row = database.prepare(
        'SELECT MIN(next_refresh_at) AS at FROM slot WHERE blocked = 0 AND next_refresh_at IS NOT NULL',
      ).get() as Row | undefined;
      return typeof row?.['at'] === 'number' ? row['at'] : undefined;
    },
    claim(slot, owner, ttlMs, at) {
      const database = hotDb();
      if (database === undefined) return false;
      try {
        database.exec('BEGIN IMMEDIATE');
        const current = database.prepare('SELECT owner, expires_at FROM lease WHERE slot = ?').get(slot) as Row | undefined;
        const free = current === undefined
          || current['owner'] === owner
          || Number(current['expires_at'] ?? 0) <= at;
        if (!free) {
          database.exec('COMMIT');
          return false;
        }
        database.prepare(
          'INSERT INTO lease(slot, owner, expires_at) VALUES (?, ?, ?) ON CONFLICT(slot) DO UPDATE SET owner=excluded.owner, expires_at=excluded.expires_at',
        ).run(slot, owner, at + Math.max(1_000, ttlMs));
        database.exec('COMMIT');
        return true;
      } catch (error) {
        try { database.exec('ROLLBACK'); } catch { /* 已回滚 */ }
        warn(`[catalog] 租约失败(${slot}):${String(error)}`);
        return false;
      }
    },
    release(slot, owner) {
      const database = hotDb();
      if (database === undefined) return;
      database.prepare('DELETE FROM lease WHERE slot = ? AND owner = ?').run(slot, owner);
    },
    async commit(input) {
      const database = hotDb();
      if (database === undefined) throw new CatalogStoreError('unavailable', '热库不可用');
      const rows = normalizeRows(input.rows);
      const minRows = input.slot.limits.minRows ?? 1;
      if (rows.length === 0 && input.slot.limits.allowEmpty !== true) {
        throw new CatalogStoreError('empty', '目录为空');
      }
      if (rows.length > 0 && rows.length < minRows) throw new CatalogStoreError('empty', `目录只有 ${rows.length} 行`);
      if (rows.length > input.slot.limits.maxRows) throw new CatalogStoreError('too-many-rows', '目录行数超上限');
      const { digest, bytes } = digestOf(rows);
      if (bytes > input.slot.limits.maxBytes) throw new CatalogStoreError('too-large', '目录体积超上限');

      const current = slotRow(database, input.slot.id);
      const previousGeneration = current?.['generation'] === undefined
        ? 0
        : Number(current['generation']);
      /*
       * 内容没变就只推进时点：不写 staging、不建 generation、不重建 FTS、不搬冷库。
       * 目录大多数天完全一样，这一步把空刷的成本压到一次 UPDATE。
       */
      if (previousGeneration > 0 && String(current?.['digest'] ?? '') === digest) {
        // 租约丢了就不能再推进任何状态；这一步在正常情况下只是一次 UPDATE。
        if (!leaseHeld(database, input.slot.id, input.owner, now())) {
          throw new CatalogStoreError('lease-lost', '租约已丢失');
        }
        const unchangedStreak = Number(current?.['unchanged_streak'] ?? 0) + 1;
        const nextRefreshAt = input.nextRefreshAt ?? null;
        const hardDeadlineAt = nextRefreshAt === null
          ? input.asOf + input.slot.retention.hardTtlMs
          : nextRefreshAt + input.slot.retention.hardTtlMs;
        database.prepare(
          `UPDATE slot
              SET as_of = ?, indexed_at = ?, next_refresh_at = ?, hard_deadline_at = ?,
                  state = 'active', last_error = NULL, failures = 0, unchanged_streak = ?,
                  blocked = 0
            WHERE id = ?`,
        ).run(input.asOf, now(), nextRefreshAt, hardDeadlineAt, unchangedStreak, input.slot.id);
        return { generation: previousGeneration, rows: rows.length, digest, bytes, unchanged: true };
      }

      // 占位行（首次刷新失败）没有可归档的一代。
      const previous = previousGeneration > 0 ? previousGeneration : undefined;
      const generation = Number((database.prepare(
        'SELECT COALESCE(MAX(generation), 0) + 1 AS n FROM generation WHERE slot = ?',
      ).get(input.slot.id) as Row | undefined)?.['n'] ?? 1);
      const meta = (key: string, fallback: string): string =>
        String((database.prepare('SELECT value FROM meta WHERE key = ?').get(key) as Row | undefined)?.['value'] ?? fallback);
      let seq = Number(meta('next_seq', '1'));

      // 分批写 staging 之前先确认租约，免得白搬一遍全量行。
      if (!leaseHeld(database, input.slot.id, input.owner, now())) {
        throw new CatalogStoreError('lease-lost', '租约已丢失');
      }
      /*
       * staging 分块写、每块之间让出事件循环：几十万行时宿主才不会整段卡住。
       * staging 只按 (slot, generation) 读，半途中断不会污染 active。
       */
      database.prepare('DELETE FROM staging_instrument WHERE slot = ?').run(input.slot.id);
      const insert = database.prepare(
        `INSERT INTO staging_instrument
          (slot, generation, venue, market, ticker, ticker_upper, base, base_upper, quote,
           asset_class, type, name, description, status, mintick, price,
           market_cap, float_market_cap, turnover, volume, change_pct,
           event_id, event_title, outcome_index, source, as_of, seq)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (let start = 0; start < rows.length; start += STAGING_CHUNK) {
        const end = Math.min(rows.length, start + STAGING_CHUNK);
        database.exec('BEGIN IMMEDIATE');
        try {
          for (let index = start; index < end; index += 1) {
            const row = rows[index]!;
            insert.run(
              input.slot.id, generation, input.slot.venue, row.market, row.ticker, row.ticker.toUpperCase(),
              row.base ?? row.ticker, (row.base ?? row.ticker).toUpperCase(), row.quote ?? '',
              row.assetClass, row.type ?? null, row.name ?? null, row.description ?? null,
              row.status ?? null, row.mintick ?? null, row.price ?? null,
              row.marketCap ?? null, row.floatMarketCap ?? null, row.turnover ?? null,
              row.volume ?? null, row.changePct ?? null,
              row.eventId ?? null, row.eventTitle ?? null, row.outcomeIndex ?? null,
              input.source, input.asOf, seq,
            );
            seq += 1;
          }
          database.exec('COMMIT');
        } catch (error) {
          try { database.exec('ROLLBACK'); } catch { /* 已回滚 */ }
          throw error;
        }
        if (end < rows.length) await new Promise<void>((resolve) => { setImmediate(resolve); });
      }
      options.onStaging?.();

      try {
        database.exec('BEGIN IMMEDIATE');
        const lease = database.prepare('SELECT owner, expires_at FROM lease WHERE slot = ?').get(input.slot.id) as Row | undefined;
        if (lease === undefined || lease['owner'] !== input.owner || Number(lease['expires_at'] ?? 0) < now()) {
          throw new CatalogStoreError('lease-lost', '租约已丢失');
        }
        database.prepare(
          "DELETE FROM generation WHERE slot = ? AND state = 'previous'",
        ).run(input.slot.id);
        database.prepare(
          `INSERT INTO generation
            (slot, generation, state, source, contributors, missing, as_of, rows, bytes, digest, created_at)
           VALUES (?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          input.slot.id, generation, input.source, jsonOf(input.contributors),
          jsonOf(input.missing ?? []), input.asOf, rows.length, bytes, digest, now(),
        );
        if (previous !== undefined) {
          database.prepare("UPDATE generation SET state = 'previous' WHERE slot = ? AND generation = ?")
            .run(input.slot.id, previous);
        }
        database.prepare(
          `DELETE FROM previous_instrument WHERE slot = ?`,
        ).run(input.slot.id);
        database.prepare(
          `INSERT INTO previous_instrument
            (slot, venue, market, ticker, ticker_upper, base, base_upper, quote, asset_class,
             type, name, description, status, mintick, price,
             market_cap, float_market_cap, turnover, volume, change_pct,
             event_id, event_title, outcome_index, source, generation, as_of)
           SELECT slot, venue, market, ticker, ticker_upper, base, base_upper, quote, asset_class,
                  type, name, description, status, mintick, price,
                  market_cap, float_market_cap, turnover, volume, change_pct,
                  event_id, event_title, outcome_index, source, generation, as_of
           FROM active_instrument WHERE slot = ?`,
        ).run(input.slot.id);
        database.prepare('DELETE FROM active_instrument WHERE slot = ?').run(input.slot.id);
        database.prepare(
          `INSERT INTO active_instrument
            (slot, venue, market, ticker, ticker_upper, base, base_upper, quote, asset_class,
             type, name, description, status, mintick, price,
             market_cap, float_market_cap, turnover, volume, change_pct,
             event_id, event_title, outcome_index, source, generation, as_of, seq)
           SELECT slot, venue, market, ticker, ticker_upper, base, base_upper, quote, asset_class,
                  type, name, description, status, mintick, price,
                  market_cap, float_market_cap, turnover, volume, change_pct,
                  event_id, event_title, outcome_index, source, generation, as_of, seq
           FROM staging_instrument WHERE slot = ? AND generation = ?`,
        ).run(input.slot.id, generation);
        // 搜索索引跟着这一代走:先清掉这个 slot 的旧行,再从刚落地的 active 行重建。
        database.prepare('DELETE FROM instrument_fts WHERE slot = ?').run(input.slot.id);
        database.prepare(
          `INSERT INTO instrument_fts
             (ticker_upper, base_upper, name, description, event_title, slot, ticker, venue, asset_class)
           SELECT ticker_upper, base_upper, coalesce(name, ''), coalesce(description, ''),
                  coalesce(event_title, ''), slot, ticker, venue, asset_class
             FROM active_instrument WHERE slot = ?`,
        ).run(input.slot.id);
        /*
         * 协调器会传「如果内容没变」的下一次时点；内容真变了时它随后会用
         * schedule 覆盖一次。没有传值时先写一个保守的复查点。
         */
        const nextRefreshAt = input.nextRefreshAt ?? (now() + COMMIT_RECHECK_MS);
        const hardDeadline = nextRefreshAt + input.slot.retention.hardTtlMs;
        database.prepare(
          `INSERT INTO slot
            (id, venue, market, generation, previous_generation, source, contributors, missing,
             as_of, indexed_at, rows, bytes, digest, state, next_refresh_at, hard_deadline_at,
             last_error, failures, unchanged_streak, blocked, policy_hash)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, NULL, 0, 0, 0, NULL)
           ON CONFLICT(id) DO UPDATE SET
             venue=excluded.venue, market=excluded.market, generation=excluded.generation,
             previous_generation=excluded.previous_generation, source=excluded.source,
             contributors=excluded.contributors, missing=excluded.missing,
             as_of=excluded.as_of, indexed_at=excluded.indexed_at, rows=excluded.rows,
             bytes=excluded.bytes, digest=excluded.digest, state=excluded.state,
             next_refresh_at=excluded.next_refresh_at, hard_deadline_at=excluded.hard_deadline_at,
             last_error=excluded.last_error, failures=0, unchanged_streak=0, blocked=0`,
        ).run(
          input.slot.id, input.slot.venue, input.slot.market, generation, previous ?? null,
          input.source, jsonOf(input.contributors), jsonOf(input.missing ?? []),
          input.asOf, now(), rows.length, bytes, digest, nextRefreshAt, hardDeadline,
        );
        database.prepare(
          'INSERT INTO source_state(slot, source, last_rows, last_at) VALUES (?, ?, ?, ?) '
          + 'ON CONFLICT(slot, source) DO UPDATE SET last_rows=excluded.last_rows, last_at=excluded.last_at',
        ).run(input.slot.id, input.source, rows.length, now());
        database.prepare(
          "INSERT INTO meta(key, value) VALUES ('next_seq', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ).run(String(seq));
        database.prepare(
          "INSERT INTO meta(key, value) VALUES ('revision', '1') ON CONFLICT(key) DO UPDATE SET value=CAST(CAST(value AS INTEGER) + 1 AS TEXT)",
        ).run();
        database.exec('COMMIT');
        database.prepare('DELETE FROM staging_instrument WHERE slot = ? AND generation = ?')
          .run(input.slot.id, generation);
        return { generation, rows: rows.length, digest, bytes, unchanged: false };
      } catch (error) {
        try { database.exec('ROLLBACK'); } catch { /* 已回滚 */ }
        throw error;
      }
    },
    leaseExpiry(slot) {
      const database = hotDb();
      if (database === undefined) return undefined;
      const row = database.prepare('SELECT expires_at FROM lease WHERE slot = ?').get(slot) as Row | undefined;
      return typeof row?.['expires_at'] === 'number' ? row['expires_at'] : undefined;
    },
    revision() {
      const database = hotDb();
      if (database === undefined) return 0;
      const row = database.prepare("SELECT value FROM meta WHERE key = 'revision'").get() as Row | undefined;
      return Number(row?.['value'] ?? 0);
    },
    schedule(slot, next, identity) {
      const database = hotDb();
      if (database === undefined) return;
      const fields: string[] = [];
      const args: (string | number | null)[] = [];
      if (next.nextRefreshAt !== undefined) { fields.push('next_refresh_at = ?'); args.push(next.nextRefreshAt); }
      if (next.hardDeadlineAt !== undefined) { fields.push('hard_deadline_at = ?'); args.push(next.hardDeadlineAt); }
      if (next.state !== undefined) { fields.push('state = ?'); args.push(next.state); }
      if (next.error !== undefined) { fields.push('last_error = ?'); args.push(jsonOf(next.error)); }
      if (next.failures !== undefined) { fields.push('failures = ?'); args.push(next.failures); }
      if (next.blocked !== undefined) { fields.push('blocked = ?'); args.push(next.blocked ? 1 : 0); }
      if (fields.length === 0) return;
      args.push(slot);
      const updated = database.prepare(`UPDATE slot SET ${fields.join(', ')} WHERE id = ?`).run(...args);
      if (Number(updated.changes) > 0) return;
      /*
       * 首次刷新失败时还没有 generation，`slot` 行不存在；只 UPDATE 就等于什么都没写，
       * 于是 `due` / `nextDueAt` / 页面声明都看不到这个 slot，它会永远停在「等待首次刷新」
       * 且不再重试。这里补一条 generation 0 的占位行；提交成功后 ON CONFLICT 会覆盖它。
       */
      // 没有结构化身份就不补占位行：从 slot 串拆会写出一个 identity 与 id 不一致的行。
      if (identity === undefined) return;
      const { venue, market } = identity;
      database.prepare(
        `INSERT OR IGNORE INTO slot
          (id, venue, market, generation, source, contributors, missing,
           as_of, indexed_at, rows, bytes, digest, state, next_refresh_at, last_error, failures, blocked)
         VALUES (?, ?, ?, 0, '', '[]', '[]', 0, ?, 0, 0, '', ?, ?, ?, ?, ?)`,
      ).run(
        slot, venue, market, now(),
        next.state ?? 'failed',
        next.nextRefreshAt ?? null,
        next.error === undefined ? null : jsonOf(next.error),
        next.failures ?? 0,
        next.blocked === true ? 1 : 0,
      );
    },
    search(query) {
      const database = hotDb();
      const q = query.q.trim();
      const limit = clamp(query.limit, SEARCH_LIMIT_DEFAULT, 1, SEARCH_LIMIT_MAX);
      if (database === undefined) {
        return { q, rows: [], total: 0, limit, revision: 0, staleSlots: [] };
      }
      const revision = Number((database.prepare("SELECT value FROM meta WHERE key='revision'").get() as Row | undefined)?.['value'] ?? 0);
      const venues = query.venues;
      const classes = query.classes !== undefined && query.classes.length > 0 ? query.classes : undefined;
      const market = query.market?.trim();
      /** 页面与计数共用同一组过滤；两张来源表都别名成 `a`。 */
      const pageFilters: string[] = [];
      if (venues !== undefined) {
        pageFilters.push(`a.venue IN (${venues.map(() => '?').join(',')})`);
      }
      if (classes !== undefined) {
        pageFilters.push(`a.asset_class IN (${classes.map(() => '?').join(',')})`);
      }
      if (market !== undefined && market !== '') pageFilters.push('a.market = ?');
      const filterArgs: string[] = [
        ...(venues ?? []),
        ...(classes ?? []),
        ...(market === undefined || market === '' ? [] : [market]),
      ];
      const needle = q.toUpperCase();
      const contains = likePattern(needle, false);
      const prefix = likePattern(needle, true);
      const description = likePattern(q, false);
      /*
       * 3 个字符以上走 FTS5(trigram):它是子串匹配,`pepe` 仍能命中
       * `1000PEPEUSDT`,`prime minister` 仍是短语。更短的查询切不出三元组,
       * 退回 LIKE。
       */
      const useFts = q.length >= FTS_MIN_QUERY;
      const from = useFts
        ? `(SELECT slot, ticker FROM instrument_fts WHERE instrument_fts MATCH ?) m
           JOIN active_instrument a ON a.slot = m.slot AND a.ticker = m.ticker`
        : 'active_instrument a';
      const match = q === '' || useFts
        ? ''
        : `(a.ticker_upper LIKE ? ESCAPE '${SEARCH_ESCAPE}' OR a.base_upper LIKE ? ESCAPE '${SEARCH_ESCAPE}'
           OR a.name LIKE ? ESCAPE '${SEARCH_ESCAPE}' OR a.description LIKE ? ESCAPE '${SEARCH_ESCAPE}'
           OR a.event_title LIKE ? ESCAPE '${SEARCH_ESCAPE}')`;
      const whereParts = [match, ...pageFilters].filter((one) => one !== '');
      const whereBody = whereParts.join(' AND ');
      const where = whereBody === '' ? '' : `WHERE ${whereBody}`;
      const matchArgs = q === ''
        ? []
        : useFts
          ? [ftsQueryOf(q)]
          : [contains, contains, description, description, description];
      const rank = q === ''
        ? '0'
        : `CASE
             WHEN a.ticker_upper = ? THEN 0
             WHEN a.base_upper = ? THEN 1
             WHEN a.ticker_upper LIKE ? ESCAPE '${SEARCH_ESCAPE}' THEN 2
             WHEN a.base_upper LIKE ? ESCAPE '${SEARCH_ESCAPE}' THEN 3
             ELSE 4 END`;
      const rankArgs = q === '' ? [] : [needle, needle, prefix, prefix];
      /*
       * 浏览（空查询）与服务端搜索共用同一条降级链：
       * 总市值 → 流通市值 → 成交额 → 成交量 → 最新价 → 代码。
       * 空值不参与比较，直接落到下一档；这样只带成交额或价格的源也能排，
       * 一列都没有的源最后按代码。
       */
      const sortKeys = [
        ...(q === '' ? [] : ['rank']),
        'cap_null', 'cap_key',
        'fc_null', 'fc_key',
        'turn_null', 'turn_key',
        'vol_null', 'vol_key',
        'price_null', 'price_key',
        'base_upper', 'seq',
      ] as const;
      const sub = `SELECT a.venue, a.market, a.ticker, a.ticker_upper, a.base, a.base_upper, a.quote,
                          a.asset_class, a.type, a.name, a.description, a.status, a.mintick, a.price,
                          a.market_cap, a.float_market_cap, a.turnover, a.volume, a.change_pct,
                          a.event_id, a.event_title, a.outcome_index, a.seq, ${rank} AS rank,
                          (a.market_cap IS NULL) AS cap_null, -COALESCE(a.market_cap, 0) AS cap_key,
                          (a.float_market_cap IS NULL) AS fc_null, -COALESCE(a.float_market_cap, 0) AS fc_key,
                          (a.turnover IS NULL) AS turn_null, -COALESCE(a.turnover, 0) AS turn_key,
                          (a.volume IS NULL) AS vol_null, -COALESCE(a.volume, 0) AS vol_key,
                          (a.price IS NULL) AS price_null, -COALESCE(a.price, 0) AS price_key
                   FROM ${from}
                   ${where}`;
      const cursor = query.cursor === undefined ? undefined : parseJson<{
        revision?: number; sort?: readonly unknown[];
      }>(Buffer.from(query.cursor, 'base64url').toString('utf8'), {});
      const cursorSort = cursor?.sort !== undefined && cursor.sort.length === sortKeys.length
        ? cursor.sort
        : undefined;
      const cursorWhere = cursorSort === undefined ? undefined : cursorClause(sortKeys, cursorSort);
      const sql = `SELECT * FROM (${sub})
                   ${cursorWhere === undefined ? '' : `WHERE ${cursorWhere.sql}`}
                   ORDER BY ${sortKeys.join(', ')}
                   LIMIT ?${cursor === undefined && query.offset !== undefined ? ' OFFSET ?' : ''}`;
      const args: (string | number)[] = [
        ...rankArgs, ...matchArgs, ...filterArgs,
        ...(cursorWhere?.args ?? []),
        limit,
      ];
      if (cursor === undefined && query.offset !== undefined) args.push(clamp(query.offset, 0, 0, 1_000_000));
      const rawRows = database.prepare(sql).all(...args) as Row[];
      const useFtsCount = useFts && q !== '';
      /*
       * 计数与分页必须走同一组过滤。FTS 表本身没有 market 列，所以带过滤时
       * 回连 `active_instrument`，别让 total 与 rows 各说一套。
       */
      const countFrom = useFtsCount
        ? `instrument_fts JOIN active_instrument a
           ON a.slot = instrument_fts.slot AND a.ticker = instrument_fts.ticker`
        : 'active_instrument a';
      const countWhere = useFtsCount
        ? [`instrument_fts MATCH ?`, ...pageFilters].join(' AND ')
        : whereBody;
      const total = Number((database.prepare(
        `SELECT COUNT(*) AS n FROM ${countFrom}`
        + `${countWhere === '' ? '' : ` WHERE ${countWhere}`}`,
      ).get(...matchArgs, ...filterArgs) as Row | undefined)?.['n'] ?? 0);
      const staleSlots = (database.prepare(
        "SELECT id FROM slot WHERE state = 'stale' OR (hard_deadline_at IS NOT NULL AND hard_deadline_at < ?)",
      ).all(now()) as Row[]).map((row) => String(row['id']));
      const asOfRow = database.prepare('SELECT MAX(as_of) AS at FROM slot').get() as Row | undefined;
      const last = rawRows[rawRows.length - 1];
      const nextCursor = rawRows.length < limit || last === undefined
        ? undefined
        : Buffer.from(jsonOf({
          revision,
          sort: sortKeys.map((key) => last[key]),
        })).toString('base64url');
      return {
        q,
        rows: rawRows.map((row) => rowOf(row, staleSlots.length > 0)),
        total,
        limit,
        revision,
        ...(nextCursor === undefined ? {} : { nextCursor }),
        staleSlots,
        ...(typeof asOfRow?.['at'] === 'number' ? { asOf: asOfRow['at'] } : {}),
      };
    },
    screen(sql, limit) {
      const database = hotDb();
      if (database === undefined) throw new CatalogScreenError('invalid-sql', '标的目录还没就绪');
      const capped = Math.min(Math.max(1, Math.trunc(limit)), SCREEN_MAX_ROWS);
      // 多读一行才能区分「刚好 2000 行」与「还有更多」。
      const validation = validateAndPrepare(sql, { allowlist: [SCREEN_TABLE], maxRows: capped + 1 });
      if (!validation.ok || validation.safeSql === undefined) {
        throw new CatalogScreenError('invalid-sql', validation.error ?? 'SQL 未通过安全校验');
      }
      const authorizer = (database as unknown as Partial<AuthorizerDatabase>).setAuthorizer;
      const enforce = (action: number, table: unknown, _column: unknown, _db: unknown, trigger: unknown): number => {
        if (action === AUTHORIZER.SQLITE_SELECT
          || action === AUTHORIZER.SQLITE_FUNCTION
          || action === AUTHORIZER.SQLITE_RECURSIVE) return AUTHORIZER.SQLITE_OK;
        if (action === AUTHORIZER.SQLITE_READ) {
          const name = String(table ?? '').toLowerCase();
          if (name === SCREEN_TABLE || name === 'sqlite_master' || name === 'sqlite_schema') {
            return AUTHORIZER.SQLITE_OK;
          }
          if (name === 'active_instrument' && String(trigger ?? '') === SCREEN_TABLE) {
            return AUTHORIZER.SQLITE_OK;
          }
        }
        return AUTHORIZER.SQLITE_DENY;
      };
      try {
        if (typeof authorizer === 'function') authorizer.call(database, enforce);
        const rows: CatalogScreenRow[] = [];
        let truncated = false;
        for (const raw of database.prepare(validation.safeSql).iterate() as Iterable<Row>) {
          if (rows.length >= capped) { truncated = true; break; }
          rows.push(screenRowOf(raw));
        }
        return { rows, truncated };
      } catch (error) {
        if (error instanceof CatalogScreenError) throw error;
        throw new CatalogScreenError('invalid-sql', error instanceof Error ? error.message : String(error));
      } finally {
        if (typeof authorizer === 'function') authorizer.call(database, null);
      }
    },
    get(key) {
      const database = hotDb();
      if (database === undefined) return undefined;
      const raw = database.prepare(
        `SELECT a.*, s.state AS slot_state, s.hard_deadline_at AS hard_deadline_at
         FROM active_instrument a JOIN slot s ON s.id = a.slot
         WHERE a.venue = ? AND a.ticker = ? ${key.market === undefined ? '' : 'AND a.market = ?'}
         ORDER BY CASE WHEN a.market IN ('stock', 'spot') THEN 0 ELSE 1 END, a.market LIMIT 1`,
      ).get(...(key.market === undefined ? [key.venue, key.ticker] : [key.venue, key.ticker, key.market])) as Row | undefined;
      if (raw === undefined) return undefined;
      const stale = raw['slot_state'] === 'stale'
        || (typeof raw['hard_deadline_at'] === 'number' && raw['hard_deadline_at'] < now());
      return {
        row: rowOf(raw, stale),
        asOf: Number(raw['as_of']),
        stale,
        generation: Number(raw['generation']),
      };
    },
    rowsByEvent(venue, eventId) {
      const database = hotDb();
      if (database === undefined || eventId === '') return [];
      return (database.prepare(
        'SELECT * FROM active_instrument WHERE venue = ? AND event_id = ? ORDER BY seq',
      ).all(venue, eventId) as Row[]).map(catalogRowOfRaw);
    },
    rowsByQuestion(venue, question) {
      const database = hotDb();
      if (database === undefined || question === '') return [];
      return (database.prepare(
        `SELECT * FROM active_instrument WHERE venue = ? AND description LIKE ? ESCAPE '${SEARCH_ESCAPE}' ORDER BY seq`,
      ).all(venue, likeQuestion(question)) as Row[]).map(catalogRowOfRaw);
    },
    snapshot(slot) {
      const state = this.slot(slot);
      // generation 0 是「首次刷新失败」的占位行：没有可读的一代，不能当快照交出去。
      if (state === undefined || state.generation <= 0) return undefined;
      const store = this;
      return {
        slot,
        generation: state.generation,
        asOf: state.asOf,
        stale: state.stale,
        rows: state.rows,
        digest: state.digest,
        iterate: (filter) => store.iterate(slot, filter, state.generation),
      };
    },
    async *iterate(slot, filter, generation) {
      const database = hotDb();
      if (database === undefined) return;
      let last = -1;
      for (;;) {
        const where = ['slot = ?', 'seq > ?'];
        const args: (string | number)[] = [slot, last];
        if (generation !== undefined) { where.push('generation = ?'); args.push(generation); }
        if (filter?.status !== undefined) { where.push('status = ?'); args.push(filter.status); }
        if (filter?.assetClass !== undefined) { where.push('asset_class = ?'); args.push(filter.assetClass); }
        const rows = database.prepare(
          `SELECT * FROM active_instrument WHERE ${where.join(' AND ')} ORDER BY seq LIMIT 512`,
        ).all(...args) as Row[];
        if (rows.length === 0) break;
        last = Number(rows[rows.length - 1]!['seq']);
        yield rows.map(catalogRowOfRaw);
      }
      if (generation === undefined) return;
      // 提交把旧 active 搬到 previous 后，快照仍要能读完它。
      let ticker = '';
      for (;;) {
        const where = ['slot = ?', 'generation = ?', 'ticker > ?'];
        const args: (string | number)[] = [slot, generation, ticker];
        if (filter?.status !== undefined) { where.push('status = ?'); args.push(filter.status); }
        if (filter?.assetClass !== undefined) { where.push('asset_class = ?'); args.push(filter.assetClass); }
        const rows = database.prepare(
          `SELECT * FROM previous_instrument WHERE ${where.join(' AND ')} ORDER BY ticker LIMIT 512`,
        ).all(...args) as Row[];
        if (rows.length === 0) return;
        ticker = String(rows[rows.length - 1]!['ticker']);
        yield rows.map(catalogRowOfRaw);
      }
    },
    samples(slot, source) {
      const database = hotDb();
      if (database === undefined) return [];
      return (database.prepare(
        'SELECT at, ms, outcome, stale, code FROM source_sample WHERE slot = ? AND source = ? ORDER BY id DESC LIMIT 40',
      ).all(slot, source) as Row[]).map((row) => ({
        at: Number(row['at']),
        ms: Number(row['ms']),
        outcome: String(row['outcome']) as SceneSample['outcome'],
        ...(Number(row['stale']) === 1 ? { stale: true as const } : {}),
        ...(row['code'] === null ? {} : { code: String(row['code']) }),
      })).reverse();
    },
    stateOf(slot, source) {
      const database = hotDb();
      if (database === undefined) return {};
      const row = database.prepare('SELECT * FROM source_state WHERE slot = ? AND source = ?').get(slot, source) as Row | undefined;
      if (row === undefined) return {};
      return {
        ...(typeof row['breaker_until'] === 'number' ? { breakerUntil: row['breaker_until'] } : {}),
        ...(typeof row['demote_until'] === 'number' ? { demoteUntil: row['demote_until'] } : {}),
        ...(Number(row['probation']) === 1 ? { probation: true } : {}),
      };
    },
    record(slot, source, sample, retryAfterMs) {
      const database = hotDb();
      if (database === undefined) return;
      const at = sample.at;
      database.prepare(
        'INSERT INTO source_sample(slot, source, at, ms, outcome, stale, code) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run(slot, source, at, sample.ms, sample.outcome, sample.stale === true ? 1 : 0, sample.code ?? null);
      const neutral = sample.code === 'not-covered'
        || sample.code === 'bad-args'
        || sample.code === 'unconfigured'
        || sample.code === 'unavailable';
      const current = database.prepare('SELECT * FROM source_state WHERE slot = ? AND source = ?').get(slot, source) as Row | undefined;
      let failures = Number(current?.['failures'] ?? 0);
      let breaker = typeof current?.['breaker_until'] === 'number' ? current['breaker_until'] : null;
      let demote = typeof current?.['demote_until'] === 'number' ? current['demote_until'] : null;
      let probation = Number(current?.['probation'] ?? 0);
      if (sample.outcome === 'ok' && sample.stale !== true) {
        failures = 0;
        breaker = null;
        demote = null;
        probation = 0;
      } else if (!neutral) {
        failures += 1;
        if (failures >= CATALOG_BREAKER_FAILS) {
          const cooldown = retryAfterMs ?? Math.min(
            CATALOG_BREAKER_MAX_MS,
            CATALOG_BREAKER_BASE_MS * 2 ** Math.max(0, failures - CATALOG_BREAKER_FAILS),
          );
          breaker = at + cooldown;
          probation = 1;
        } else {
          demote = at + 30_000;
        }
      }
      database.prepare(
        `INSERT INTO source_state
          (slot, source, failures, cooldown_ms, breaker_until, demote_until, probation, last_at, last_code)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(slot, source) DO UPDATE SET
           failures=excluded.failures, breaker_until=excluded.breaker_until,
           demote_until=excluded.demote_until, probation=excluded.probation,
           last_at=excluded.last_at, last_code=excluded.last_code`,
      ).run(slot, source, failures, breaker === null ? 0 : Math.max(0, breaker - at), breaker, demote, probation, at, sample.code ?? null);
      database.prepare(
        'DELETE FROM source_sample WHERE slot = ? AND source = ? AND id NOT IN '
        + '(SELECT id FROM source_sample WHERE slot = ? AND source = ? ORDER BY id DESC LIMIT 40)',
      ).run(slot, source, slot, source);
    },
    lastRows(slot, source) {
      const database = hotDb();
      if (database === undefined) return undefined;
      const row = database.prepare('SELECT last_rows FROM source_state WHERE slot = ? AND source = ?').get(slot, source) as Row | undefined;
      return typeof row?.['last_rows'] === 'number' ? row['last_rows'] : undefined;
    },
    sources(slot) {
      const database = hotDb();
      if (database === undefined) return [];
      const at = now();
      return (database.prepare('SELECT * FROM source_state WHERE slot = ? ORDER BY source').all(slot) as Row[])
        .map((row): CatalogSourceReport => {
          const source = String(row['source']);
          const samples = this.samples(slot, source);
          return {
            id: source,
            slot,
            utility: scoreOf(samples, at, 120_000).utility,
            n: samples.length,
            ...(typeof row['breaker_until'] === 'number' ? { breakerUntil: row['breaker_until'] } : {}),
            ...(row['last_code'] === null ? {} : {
              lastError: {
                code: String(row['last_code']),
                message: String(row['last_message'] ?? ''),
                at: Number(row['last_at'] ?? at),
              },
            }),
            missing: [],
          };
        });
    },
    setOverride(slot, source, mode) {
      const database = hotDb();
      if (database === undefined) return;
      if (mode === null) {
        database.prepare('DELETE FROM override WHERE slot = ? AND source = ?').run(slot, source);
        return;
      }
      database.prepare(
        'INSERT INTO override(slot, source, mode) VALUES (?, ?, ?) ON CONFLICT(slot, source) DO UPDATE SET mode=excluded.mode',
      ).run(slot, source, mode);
    },
    overrides() {
      const database = hotDb();
      if (database === undefined) return new Map();
      const map = new Map<string, 'pin' | 'exclude'>();
      for (const row of database.prepare('SELECT slot, mode FROM override').all() as Row[]) {
        map.set(String(row['slot']), String(row['mode']) as 'pin' | 'exclude');
      }
      return map;
    },
    gc(at) {
      const database = hotDb();
      if (database === undefined) return { generations: 0, rows: 0, bytes: 0 };
      const last = Number((database.prepare("SELECT value FROM meta WHERE key='last_gc_at'").get() as Row | undefined)?.['value'] ?? 0);
      if (last !== 0 && at - last < GC_INTERVAL_MS) return { generations: 0, rows: 0, bytes: 0 };
      database.prepare(
        `DELETE FROM staging_instrument
          WHERE NOT EXISTS (
            SELECT 1 FROM slot
             WHERE slot.id = staging_instrument.slot
               AND slot.generation = staging_instrument.generation
          )`,
      ).run();
      const archive = coldDb();
      /*
       * 冷库归档不放在提交路径上：每次 gc 最多搬一个 slot 的上一代。
       * 归档是回滚用的旁路，晚几个小时没有影响；放在提交里则每次刷新都
       * 多搬一遍全量行，宿主事件循环被白白占住。
       */
      const pending = database.prepare(
        "SELECT slot FROM generation WHERE state = 'previous' LIMIT 1",
      ).get() as Row | undefined;
      if (pending !== undefined) archivePrevious(String(pending['slot']), at);
      let generations = 0;
      let rows = 0;
      let bytes = 0;
      if (archive !== undefined) {
        const all = archive.prepare('SELECT slot, generation, rows, bytes, retired_at FROM generation_cold ORDER BY retired_at DESC').all() as Row[];
        const keep = new Map<string, number>();
        const remove: Row[] = [];
        for (const row of all) {
          const slot = String(row['slot']);
          const count = keep.get(slot) ?? 0;
          keep.set(slot, count + 1);
          if (count >= 3 || (typeof row['retired_at'] === 'number' && at - row['retired_at'] > 7 * 24 * 60 * 60 * 1_000)) {
            remove.push(row);
          }
        }
        for (const row of remove) {
          archive.prepare('DELETE FROM instrument_cold WHERE generation = ? AND slot = ?')
            .run(Number(row['generation']), String(row['slot']));
          archive.prepare('DELETE FROM generation_cold WHERE generation = ? AND slot = ?')
            .run(Number(row['generation']), String(row['slot']));
          generations += 1;
          rows += Number(row['rows'] ?? 0);
          bytes += Number(row['bytes'] ?? 0);
        }
        archive.exec('PRAGMA incremental_vacuum(256)');
      }
      database.prepare(
        "INSERT INTO meta(key, value) VALUES ('last_gc_at', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).run(String(at));
      database.exec('PRAGMA incremental_vacuum(256)');
      return { generations, rows, bytes };
    },
    report() {
      const database = hotDb();
      if (database === undefined) return { revision: 0, slots: [], sources: [] };
      const revision = Number((database.prepare("SELECT value FROM meta WHERE key='revision'").get() as Row | undefined)?.['value'] ?? 0);
      const slots = allSlotRows(database).map(slotOf);
      const sources = slots.flatMap((slot) => this.sources(slot.id));
      return { revision, slots, sources };
    },
    close() {
      if (closed) return;
      closed = true;
      try { cold?.close(); } catch { /* 已关闭 */ }
      try { hot?.close(); } catch { /* 已关闭 */ }
      cold = undefined;
      hot = undefined;
    },
  };
}
