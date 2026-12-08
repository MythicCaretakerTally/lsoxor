// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * SQLite 缓存：热行、水位、指标。
 *
 * 只是缓存：损坏/版本不符/湖根不符时**改名保留旧文件再新建**，从不尝试修复。
 * `INT64` 时间列在 SQLite 里是普通 INTEGER（JS number 足够，毫秒时间戳 < 2^53）。
 *
 * @module dsh-invest/host/lake/cache
 */

import { mkdirSync } from 'node:fs';
import { renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { InstrumentFile, InstrumentListing, InstrumentMarketCount } from './instrument.ts';
import { marketTypeMatches } from './market-type.ts';
import { parseSeriesId } from './paths.ts';
import type { Segment } from './segments.ts';
import {
  bar, HOT_BARS, LAKE_SCHEMA_VERSION, type Bar, type LakeCache, type SeriesFacts, type SeriesKey, type SeriesPart,
  type SeriesState, type SeriesStorageRow, type SeriesTailIndex,
} from './types.ts';

interface Options {
  readonly path: string;
  readonly lakeRoot: string;
  readonly now: () => number;
  readonly warn: (message: string) => void;
}

interface Row {
  [key: string]: unknown;
}

function ddl(): string {
  return `
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS series_state(
      series_id TEXT PRIMARY KEY,
      venue TEXT NOT NULL DEFAULT '', market_type TEXT NOT NULL DEFAULT '',
      symbol TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT '', tf TEXT NOT NULL DEFAULT '',
      first_ts INTEGER NOT NULL, last_ts INTEGER NOT NULL,
      parts INTEGER NOT NULL DEFAULT 0, tail_rows INTEGER NOT NULL DEFAULT 0,
      tail_bytes INTEGER NOT NULL DEFAULT 0, tail_mtime INTEGER NOT NULL DEFAULT 0,
      hot_rows INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0,
      last_compacted_at INTEGER NOT NULL DEFAULT 0, touched_at INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS series_state_last_ts ON series_state(last_ts);
    CREATE TABLE IF NOT EXISTS hot_bars(
      series_id TEXT NOT NULL, eventTime INTEGER NOT NULL,
      open REAL NOT NULL, high REAL NOT NULL, low REAL NOT NULL, close REAL NOT NULL,
      volume REAL, amount REAL, open_interest REAL, PRIMARY KEY(series_id, eventTime)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS indicator_cache(
      key TEXT PRIMARY KEY, value BLOB NOT NULL,
      computed_at INTEGER NOT NULL, watermark INTEGER NOT NULL, bytes INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS series_part(
      series_id TEXT NOT NULL, file TEXT NOT NULL, segments TEXT NOT NULL,
      rows INTEGER NOT NULL, bytes INTEGER NOT NULL, mtime INTEGER NOT NULL DEFAULT 0,
      indexed_at INTEGER NOT NULL,
      PRIMARY KEY(series_id, file)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS series_tail(
      series_id TEXT PRIMARY KEY, segments TEXT NOT NULL, rows INTEGER NOT NULL,
      bytes INTEGER NOT NULL, mtime INTEGER NOT NULL
    ) WITHOUT ROWID;
    /*
     * 标的名录（原 _meta/instruments.index.json）。真实湖上十万级标的、几十 MB，
     * 整份 JSON 每次读要解析几百毫秒并临时分配几百 MB；拆成表后「这个市场有哪些标的」
     * 「这个标的是不是存在」都是一次索引查询。listings / adjustments 仍是 JSON 文本：
     * 它们只被整体读写，展开成表只会在 SQLite 里再做一遍同一套形状校验。
     */
    CREATE TABLE IF NOT EXISTS instrument(
      venue TEXT NOT NULL, market_type TEXT NOT NULL, symbol TEXT NOT NULL,
      status TEXT NOT NULL, name TEXT,
      tick_size REAL, step_size REAL, min_qty REAL, min_notional REAL,
      price_precision REAL, quantity_precision REAL, listed_at REAL,
      listings TEXT NOT NULL, adjustments TEXT,
      fetched_at INTEGER NOT NULL,
      PRIMARY KEY(venue, market_type, symbol)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS instrument_symbol ON instrument(venue, symbol);
  `;
}

/**
 * 列级补迁移。
 *
 * `CREATE TABLE IF NOT EXISTS` 不会给已存在的表加列，而 schema 版本没变时也不重建库：
 * 老的 `series_part` 缺 `mtime`，补成 0。索引器把「mtime 与磁盘不符」当成需要重读，
 * 于是旧索引行会在下一次索引时被重算，不需要清库。
 */
function ensureColumns(database: DatabaseSync): void {
  const seriesColumns = database.prepare('PRAGMA table_info(series_part)').all() as Row[];
  if (!seriesColumns.some((column) => String(column['name']) === 'mtime')) {
    database.exec('ALTER TABLE series_part ADD COLUMN mtime INTEGER NOT NULL DEFAULT 0');
  }
  // 水位行的身份列是后加的:旧库补五列,打开时按 series_id 回填一次。
  const stateColumns = database.prepare('PRAGMA table_info(series_state)').all() as Row[];
  for (const [name, fallback] of [['venue', ''], ['market_type', ''], ['symbol', ''], ['kind', ''], ['tf', '']] as const) {
    if (!stateColumns.some((column) => String(column['name']) === name)) {
      database.exec(`ALTER TABLE series_state ADD COLUMN ${name} TEXT NOT NULL DEFAULT '${fallback}'`);
    }
  }
  // 名录的展示名是后加的:旧库补一列,下一次名录刷新会把它填上。
  const instrumentColumns = database.prepare('PRAGMA table_info(instrument)').all() as Row[];
  if (!instrumentColumns.some((column) => String(column['name']) === 'name')) {
    database.exec('ALTER TABLE instrument ADD COLUMN name TEXT');
  }
}

/**
 * 段以 JSON 文本整列存：一个 part 可以有多段（中间有洞），展开成多行等于在 SQLite 里
 * 再做一遍段代数，而段代数只在 `segments.ts` 一处。
 */
function segmentsToJson(segments: readonly Segment[]): string {
  return JSON.stringify(segments.map(([from, to]) => [from, to]));
}

/**
 * 坏 JSON / 坏形状一律读成「没有覆盖」：这是派生副本，重算一段覆盖比修一行便宜，
 * 而抛错会让整条序列读不出。
 */
function segmentsFromJson(raw: unknown): Segment[] {
  if (typeof raw !== 'string') return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: Segment[] = [];
  for (const entry of parsed) {
    if (!Array.isArray(entry) || entry.length !== 2) continue;
    const [from, to] = entry as [unknown, unknown];
    if (typeof from === 'number' && typeof to === 'number' && Number.isFinite(from) && Number.isFinite(to)) {
      out.push([from, to]);
    }
  }
  return out;
}

/**
 * 粗市场声明在表里服务哪些精确市场键。
 *
 * `marketTypeMatches` 是 JS 谓词，没法直接写进 SQL；先把该 venue 的**市场键**取出来
 * （一行一个市场，不是一行一个标的），再按谓词筛。这样 IN 列表很短，查询仍走索引。
 */
function servedMarketTypes(db: DatabaseSync, venue: string, marketType: string): string[] {
  const rows = db.prepare('SELECT DISTINCT market_type FROM instrument WHERE venue=?').all(venue) as Row[];
  return rows
    .map((row) => String(row['market_type']))
    .filter((actual) => marketTypeMatches(marketType, actual));
}

function bytesOf(database: DatabaseSync): number {
  const page = database.prepare('PRAGMA page_count').get() as Row | undefined;
  const size = database.prepare('PRAGMA page_size').get() as Row | undefined;
  return Number(page?.['page_count'] ?? 0) * Number(size?.['page_size'] ?? 0);
}

function rowToBar(row: Row): Bar {
  const num = (name: string): number | undefined => {
    const value = row[name];
    return typeof value === 'number' ? value : undefined;
  };
  return bar(
    num('eventTime') ?? 0,
    num('open') ?? 0,
    num('high') ?? 0,
    num('low') ?? 0,
    num('close') ?? 0,
    num('volume'),
    num('amount'),
    num('open_interest'),
  );
}

/** 五段身份列；没有 key 时全空（由旧库回填补齐）。 */
function identityOf(key: SeriesKey | undefined): readonly [string, string, string, string, string] {
  return key === undefined
    ? ['', '', '', '', '']
    : [key.venue, key.marketType, key.symbol, key.kind, key.tf];
}

function rowToState(row: Row): SeriesState {
  return {
    seriesId: String(row['series_id']),
    venue: String(row['venue']),
    marketType: String(row['market_type']),
    symbol: String(row['symbol']),
    kind: String(row['kind']),
    tf: String(row['tf']),
    firstTs: Number(row['first_ts']),
    lastTs: Number(row['last_ts']),
    parts: Number(row['parts']),
    tailRows: Number(row['tail_rows']),
    tailBytes: Number(row['tail_bytes']),
    tailMtime: Number(row['tail_mtime']),
    hotRows: Number(row['hot_rows']),
    bytes: Number(row['bytes']),
    lastCompactedAt: Number(row['last_compacted_at']),
    touchedAt: Number(row['touched_at']),
  };
}

function rowToPart(row: Row): SeriesPart {
  return {
    file: String(row['file']),
    segments: segmentsFromJson(row['segments']),
    rows: Number(row['rows']),
    bytes: Number(row['bytes']),
    mtime: Number(row['mtime']),
    indexedAt: Number(row['indexed_at']),
  };
}

function rowToTail(row: Row): SeriesTailIndex {
  return {
    segments: segmentsFromJson(row['segments']),
    rows: Number(row['rows']),
    bytes: Number(row['bytes']),
    mtime: Number(row['mtime']),
  };
}

/** 可选实数列：SQLite 里缺席是 NULL。 */
function maybeNumber(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

function rowToInstrument(row: Row): InstrumentFile {
  const listings = JSON.parse(String(row['listings'])) as InstrumentListing[];
  const adjustments = row['adjustments'];
  return {
    schemaVersion: 1,
    venue: String(row['venue']),
    marketType: String(row['market_type']),
    symbol: String(row['symbol']),
    status: String(row['status']),
    ...(typeof row['name'] === 'string' && row['name'] !== '' ? { name: row['name'] } : {}),
    ...(maybeNumber(row['tick_size']) === undefined ? {} : { tickSize: maybeNumber(row['tick_size']) }),
    ...(maybeNumber(row['step_size']) === undefined ? {} : { stepSize: maybeNumber(row['step_size']) }),
    ...(maybeNumber(row['min_qty']) === undefined ? {} : { minQty: maybeNumber(row['min_qty']) }),
    ...(maybeNumber(row['min_notional']) === undefined ? {} : { minNotional: maybeNumber(row['min_notional']) }),
    ...(maybeNumber(row['price_precision']) === undefined ? {} : { pricePrecision: maybeNumber(row['price_precision']) }),
    ...(maybeNumber(row['quantity_precision']) === undefined ? {} : { quantityPrecision: maybeNumber(row['quantity_precision']) }),
    ...(maybeNumber(row['listed_at']) === undefined ? {} : { listedAt: maybeNumber(row['listed_at']) }),
    listings,
    ...(typeof adjustments === 'string' ? { adjustments: JSON.parse(adjustments) as Record<string, unknown>[] } : {}),
  };
}

/**
 * 打开缓存。
 */
/**
 * 旧库的身份列回填。
 *
 * 只填 `venue` 为空的行 —— 那正是「迁移还没跑到」的标记；坏 id 保持空列，
 * 读侧仍按旧行为跳过，不让一次回填把整库弄成不可用。
 */
function backfillSeriesIdentity(database: DatabaseSync): void {
  const rows = database.prepare("SELECT series_id FROM series_state WHERE venue = ''").all() as Row[];
  if (rows.length === 0) return;
  const update = database.prepare('UPDATE series_state SET venue=?, market_type=?, symbol=?, kind=?, tf=? WHERE series_id=?');
  for (const row of rows) {
    const seriesId = String(row['series_id']);
    try {
      const key = parseSeriesId(seriesId);
      update.run(key.venue, key.marketType, key.symbol, key.kind, key.tf, seriesId);
    } catch {
      // 读不回来的 id 留空：调用方本来就只信 series_id。
    }
  }
}

export function openLakeCache(options: Options): LakeCache {
  const now = options.now;
  let db = connect(options);
  let warned = false;
  const warnOnce = (message: string): void => {
    if (warned) return;
    warned = true;
    options.warn(message);
  };

  function connect(opts: Options): DatabaseSync {
    mkdirSync(dirname(opts.path), { recursive: true });
    const database = new DatabaseSync(opts.path);
    database.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; PRAGMA auto_vacuum=INCREMENTAL;');
    const version = Number((database.prepare('PRAGMA user_version').get() as Row | undefined)?.['user_version'] ?? 0);
    if (version !== 0 && version !== LAKE_SCHEMA_VERSION) return reset(database, opts);
    // 每次打开都跑一遍：老库的 user_version 已经等于当前版本，不走下面「第一次建库」那一支，
    // 只在建库时执行 ddl 的话，之后新增的表在存量缓存里永远建不出来。全部 IF NOT EXISTS。
    database.exec(ddl());
    ensureColumns(database);
    backfillSeriesIdentity(database);
    if (version === 0) {
      database.exec(`PRAGMA user_version = ${LAKE_SCHEMA_VERSION}`);
      const insert = database.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES(?, ?)');
      insert.run('schema_version', String(LAKE_SCHEMA_VERSION));
      insert.run('lake_root', opts.lakeRoot);
      insert.run('built_at', String(opts.now()));
    } else {
      const root = (database.prepare("SELECT value FROM meta WHERE key='lake_root'").get() as Row | undefined)?.['value'];
      if (root !== opts.lakeRoot) return reset(database, opts);
    }
    const check = database.prepare('PRAGMA quick_check').get() as Row | undefined;
    if (String(check?.['quick_check'] ?? 'ok') !== 'ok') return reset(database, opts);
    return database;
  }

  function reset(database: DatabaseSync, opts: Options): DatabaseSync {
    database.close();
    mkdirSync(dirname(opts.path), { recursive: true });
    const target = `${opts.path}.corrupt-${opts.now()}`;
    try { renameSync(opts.path, target); } catch { /* 旧文件可能已不在 */ }
    const fresh = new DatabaseSync(opts.path);
    fresh.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; PRAGMA auto_vacuum=INCREMENTAL;');
    fresh.exec(ddl());
    fresh.exec(`PRAGMA user_version = ${LAKE_SCHEMA_VERSION}`);
    const insert = fresh.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES(?, ?)');
    insert.run('schema_version', String(LAKE_SCHEMA_VERSION));
    insert.run('lake_root', opts.lakeRoot);
    insert.run('built_at', String(opts.now()));
    return fresh;
  }

  const upsertBar = (): ReturnType<DatabaseSync['prepare']> => db.prepare(
    'INSERT OR REPLACE INTO hot_bars(series_id, eventTime, open, high, low, close, volume, amount, open_interest) VALUES(?,?,?,?,?,?,?,?,?)',
  );

  return {
    quickCheck(): boolean {
      const row = db.prepare('PRAGMA quick_check').get() as Row | undefined;
      return String(row?.['quick_check'] ?? 'ok') === 'ok';
    },
    meta(key: string): string | undefined {
      const row = db.prepare('SELECT value FROM meta WHERE key=?').get(key) as Row | undefined;
      return row === undefined ? undefined : String(row['value']);
    },
    setMeta(key: string, value: string): void {
      db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES(?, ?)').run(key, value);
    },
    dbBytes(): number {
      return bytesOf(db);
    },
    seriesCount(): number {
      const row = db.prepare('SELECT COUNT(*) AS n FROM series_state').get() as Row | undefined;
      return Number(row?.['n'] ?? 0);
    },
    seriesState(seriesId: string): SeriesState | undefined {
      const row = db.prepare('SELECT * FROM series_state WHERE series_id=?').get(seriesId) as Row | undefined;
      return row === undefined ? undefined : rowToState(row);
    },
    allSeries(): SeriesState[] {
      const rows = db.prepare('SELECT * FROM series_state ORDER BY series_id').all() as Row[];
      return rows.map(rowToState);
    },
    setFacts(seriesId: string, facts: SeriesFacts, key?: SeriesKey): void {
      const [venue, marketType, symbol, kind, tf] = identityOf(key);
      db.prepare(`INSERT INTO series_state(series_id, venue, market_type, symbol, kind, tf, first_ts, last_ts, parts, tail_rows, tail_bytes, tail_mtime, touched_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(series_id) DO UPDATE SET first_ts=excluded.first_ts, last_ts=excluded.last_ts,
          parts=excluded.parts, tail_rows=excluded.tail_rows, tail_bytes=excluded.tail_bytes,
          tail_mtime=excluded.tail_mtime, touched_at=excluded.touched_at,
          venue=COALESCE(NULLIF(excluded.venue,''), venue), market_type=COALESCE(NULLIF(excluded.market_type,''), market_type),
          symbol=COALESCE(NULLIF(excluded.symbol,''), symbol), kind=COALESCE(NULLIF(excluded.kind,''), kind),
          tf=COALESCE(NULLIF(excluded.tf,''), tf)`)
        .run(seriesId, venue, marketType, symbol, kind, tf, facts.firstTs, facts.lastTs, facts.parts, facts.tailRows, facts.tailBytes, facts.tailMtime, now());
    },
    recordBarsTx(seriesId: string, bars: readonly Bar[], facts: SeriesFacts, key?: SeriesKey): void {
      try {
        db.exec('BEGIN IMMEDIATE');
        try {
          const statement = upsertBar();
          for (const value of bars) {
            statement.run(seriesId, value.eventTime, value.open, value.high, value.low, value.close,
              value.volume ?? null, value.amount ?? null, value.openInterest ?? null);
          }
          db.prepare(`DELETE FROM hot_bars WHERE series_id=? AND eventTime < (
            SELECT eventTime FROM hot_bars WHERE series_id=? ORDER BY eventTime DESC LIMIT 1 OFFSET ?)`)
            .run(seriesId, seriesId, HOT_BARS - 1);
          const count = db.prepare('SELECT COUNT(*) AS n FROM hot_bars WHERE series_id=?').get(seriesId) as Row | undefined;
          const [venue, marketType, symbol, kind, tf] = identityOf(key);
          db.prepare(`INSERT INTO series_state(series_id, venue, market_type, symbol, kind, tf, first_ts, last_ts, parts, tail_rows, tail_bytes, tail_mtime, hot_rows, bytes, last_compacted_at, touched_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,COALESCE((SELECT last_compacted_at FROM series_state WHERE series_id=?), 0),?)
            ON CONFLICT(series_id) DO UPDATE SET first_ts=excluded.first_ts, last_ts=excluded.last_ts,
              parts=excluded.parts, tail_rows=excluded.tail_rows, tail_bytes=excluded.tail_bytes,
              tail_mtime=excluded.tail_mtime, hot_rows=excluded.hot_rows, bytes=excluded.bytes, touched_at=excluded.touched_at,
              venue=COALESCE(NULLIF(excluded.venue,''), venue), market_type=COALESCE(NULLIF(excluded.market_type,''), market_type),
              symbol=COALESCE(NULLIF(excluded.symbol,''), symbol), kind=COALESCE(NULLIF(excluded.kind,''), kind),
              tf=COALESCE(NULLIF(excluded.tf,''), tf)`)
            .run(seriesId, venue, marketType, symbol, kind, tf, facts.firstTs, facts.lastTs, facts.parts, facts.tailRows, facts.tailBytes,
              facts.tailMtime, Number(count?.['n'] ?? 0), facts.tailBytes, seriesId, now());
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      } catch (error) {
        warnOnce(`[lake] 热缓存写入失败（tail 已是事实）: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    readBars(seriesId: string, range: { from?: number; to?: number; last?: number }): Bar[] {
      if (range.last !== undefined) {
        const rows = db.prepare('SELECT * FROM hot_bars WHERE series_id=? ORDER BY eventTime DESC LIMIT ?')
          .all(seriesId, range.last) as Row[];
        return rows.reverse().map(rowToBar);
      }
      const from = range.from ?? Number.MIN_SAFE_INTEGER;
      const to = range.to ?? Number.MAX_SAFE_INTEGER;
      const rows = db.prepare('SELECT * FROM hot_bars WHERE series_id=? AND eventTime BETWEEN ? AND ? ORDER BY eventTime')
        .all(seriesId, from, to) as Row[];
      return rows.map(rowToBar);
    },
    ensureSeriesIdentity(seriesId: string, key: SeriesKey): void {
      db.prepare(`INSERT INTO series_state(series_id, venue, market_type, symbol, kind, tf, first_ts, last_ts, touched_at)
        VALUES(?,?,?,?,?,?,0,0,?)
        ON CONFLICT(series_id) DO UPDATE SET venue=excluded.venue, market_type=excluded.market_type,
          symbol=excluded.symbol, kind=excluded.kind, tf=excluded.tf`)
        .run(seriesId, key.venue, key.marketType, key.symbol, key.kind, key.tf, now());
    },

    putPart(seriesId: string, part: SeriesPart): void {
      db.prepare(`INSERT OR REPLACE INTO series_part(series_id, file, segments, rows, bytes, mtime, indexed_at)
        VALUES(?,?,?,?,?,?,?)`)
        .run(seriesId, part.file, segmentsToJson(part.segments), part.rows, part.bytes, part.mtime, part.indexedAt);
    },
    storageRows(): SeriesStorageRow[] {
      const rows = db.prepare(`
        SELECT ids.series_id AS series_id,
               COALESCE(s.venue, '') AS venue,
               COALESCE(s.market_type, '') AS market_type,
               COALESCE(s.symbol, '') AS symbol,
               COALESCE(s.kind, '') AS kind,
               COALESCE(s.tf, '') AS tf,
               COALESCE(p.bytes, 0) AS part_bytes,
               COALESCE(t.bytes, 0) AS tail_bytes,
               COALESCE(t.rows, 0) AS tail_rows,
               COALESCE(s.last_compacted_at, 0) AS last_compacted_at
        FROM (SELECT series_id FROM series_part
              UNION SELECT series_id FROM series_tail
              UNION SELECT series_id FROM series_state) ids
        LEFT JOIN (SELECT series_id, SUM(bytes) AS bytes FROM series_part GROUP BY series_id) p
          ON p.series_id = ids.series_id
        LEFT JOIN series_tail t ON t.series_id = ids.series_id
        LEFT JOIN series_state s ON s.series_id = ids.series_id
        ORDER BY ids.series_id`).all() as Row[];
      return rows.map((row) => ({
        seriesId: String(row['series_id']),
        venue: String(row['venue']),
        marketType: String(row['market_type']),
        symbol: String(row['symbol']),
        kind: String(row['kind']),
        tf: String(row['tf']),
        partBytes: Number(row['part_bytes']),
        tailBytes: Number(row['tail_bytes']),
        tailRows: Number(row['tail_rows']),
        lastCompactedAt: Number(row['last_compacted_at']),
      }));
    },
    partsOf(seriesId: string): SeriesPart[] {
      // part 名里的时间戳定长补零，字典序即时间序；不按插入序，重压缩后顺序才稳定。
      const rows = db.prepare('SELECT file, segments, rows, bytes, mtime, indexed_at FROM series_part WHERE series_id=? ORDER BY file')
        .all(seriesId) as Row[];
      return rows.map(rowToPart);
    },
    removePart(seriesId: string, file: string): void {
      db.prepare('DELETE FROM series_part WHERE series_id=? AND file=?').run(seriesId, file);
    },
    tailIndex(seriesId: string): SeriesTailIndex | undefined {
      const row = db.prepare('SELECT segments, rows, bytes, mtime FROM series_tail WHERE series_id=?').get(seriesId) as Row | undefined;
      return row === undefined ? undefined : rowToTail(row);
    },
    setTailIndex(seriesId: string, tail: SeriesTailIndex): void {
      db.prepare('INSERT OR REPLACE INTO series_tail(series_id, segments, rows, bytes, mtime) VALUES(?,?,?,?,?)')
        .run(seriesId, segmentsToJson(tail.segments), tail.rows, tail.bytes, tail.mtime);
    },
    deleteSeries(seriesId: string): void {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('DELETE FROM hot_bars WHERE series_id=?').run(seriesId);
        db.prepare('DELETE FROM series_part WHERE series_id=?').run(seriesId);
        db.prepare('DELETE FROM series_tail WHERE series_id=?').run(seriesId);
        db.prepare('DELETE FROM series_state WHERE series_id=?').run(seriesId);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    markCompacted(seriesId: string, at: number): void {
      db.prepare('UPDATE series_state SET last_compacted_at=? WHERE series_id=?').run(at, seriesId);
    },
    evict(limitBytes: number): number {
      let count = 0;
      while (bytesOf(db) > limitBytes) {
        const row = db.prepare('SELECT series_id FROM series_state WHERE hot_rows > 0 ORDER BY touched_at ASC LIMIT 1').get() as Row | undefined;
        if (row === undefined) break;
        db.prepare('DELETE FROM hot_bars WHERE series_id=?').run(String(row['series_id']));
        db.prepare('UPDATE series_state SET hot_rows=0 WHERE series_id=?').run(String(row['series_id']));
        db.exec('PRAGMA incremental_vacuum');
        count += 1;
      }
      return count;
    },
    indicatorGet(key: string) {
      const row = db.prepare('SELECT value, watermark FROM indicator_cache WHERE key=?').get(key) as Row | undefined;
      if (row === undefined) return undefined;
      return { value: new Uint8Array(row['value'] as Uint8Array), watermark: Number(row['watermark']) };
    },
    indicatorPut(key: string, value: Uint8Array, watermark: number): void {
      db.prepare('INSERT OR REPLACE INTO indicator_cache(key, value, computed_at, watermark, bytes) VALUES(?,?,?,?,?)')
        .run(key, value, now(), watermark, value.byteLength);
    },
    indicatorEvict(limitBytes: number): number {
      let count = 0;
      for (;;) {
        const total = db.prepare('SELECT COALESCE(SUM(bytes),0) AS n FROM indicator_cache').get() as Row | undefined;
        if (Number(total?.['n'] ?? 0) <= limitBytes) break;
        const row = db.prepare('SELECT key FROM indicator_cache ORDER BY computed_at ASC LIMIT 1').get() as Row | undefined;
        if (row === undefined) break;
        db.prepare('DELETE FROM indicator_cache WHERE key=?').run(String(row['key']));
        count += 1;
      }
      return count;
    },
    instrumentMarkets(): InstrumentMarketCount[] {
      const rows = db.prepare(`SELECT venue, market_type, COUNT(*) AS n FROM instrument
        GROUP BY venue, market_type ORDER BY venue, market_type`).all() as Row[];
      return rows.map((row) => ({
        venue: String(row['venue']),
        marketType: String(row['market_type']),
        count: Number(row['n']),
      }));
    },
    instrumentFetchedAt(): number {
      const row = db.prepare('SELECT MAX(fetched_at) AS n FROM instrument').get() as Row | undefined;
      return Number(row?.['n'] ?? 0);
    },
    instrumentCount(): number {
      const row = db.prepare('SELECT COUNT(*) AS n FROM instrument').get() as Row | undefined;
      return Number(row?.['n'] ?? 0);
    },
    symbolsOf(venue: string, marketType: string): string[] {
      const types = servedMarketTypes(db, venue, marketType);
      if (types.length === 0) return [];
      const marks = types.map(() => '?').join(',');
      const rows = db.prepare(`SELECT DISTINCT symbol FROM instrument
        WHERE venue=? AND market_type IN (${marks}) ORDER BY symbol`).all(venue, ...types) as Row[];
      return rows.map((row) => String(row['symbol']));
    },
    instrumentsOf(venue: string, marketType?: string): InstrumentFile[] {
      const rows = marketType === undefined
        ? db.prepare('SELECT * FROM instrument WHERE venue=? ORDER BY market_type, symbol').all(venue) as Row[]
        : (() => {
          const types = servedMarketTypes(db, venue, marketType);
          if (types.length === 0) return [] as Row[];
          const marks = types.map(() => '?').join(',');
          return db.prepare(`SELECT * FROM instrument WHERE venue=? AND market_type IN (${marks})
            ORDER BY market_type, symbol`).all(venue, ...types) as Row[];
        })();
      return rows.map(rowToInstrument);
    },
    findInstrument(venue: string, symbol: string, marketType?: string): InstrumentFile | undefined {
      const exact = marketType === undefined
        ? undefined
        : db.prepare('SELECT * FROM instrument WHERE venue=? AND market_type=? AND symbol=?')
          .get(venue, marketType, symbol) as Row | undefined;
      if (exact !== undefined) return rowToInstrument(exact);
      const rows = db.prepare('SELECT * FROM instrument WHERE venue=? AND symbol=?').all(venue, symbol) as Row[];
      const match = marketType === undefined
        ? rows[0]
        : rows.find((row) => marketTypeMatches(marketType, String(row['market_type'])));
      return match === undefined ? undefined : rowToInstrument(match);
    },
    replaceInstruments(instruments: readonly InstrumentFile[], fetchedAt: number): void {
      const statement = db.prepare(`INSERT OR REPLACE INTO instrument(
        venue, market_type, symbol, status, name,
        tick_size, step_size, min_qty, min_notional,
        price_precision, quantity_precision, listed_at,
        listings, adjustments, fetched_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const value of instruments) {
          statement.run(
            value.venue, value.marketType, value.symbol, value.status,
            value.name ?? null,
            value.tickSize ?? null, value.stepSize ?? null, value.minQty ?? null, value.minNotional ?? null,
            value.pricePrecision ?? null, value.quantityPrecision ?? null, value.listedAt ?? null,
            JSON.stringify(value.listings),
            value.adjustments === undefined ? null : JSON.stringify(value.adjustments),
            fetchedAt,
          );
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close(): void {
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        db.exec('PRAGMA optimize');
      } catch {
        // 关库时的维护失败不影响缓存语义
      }
      db.close();
    },
  } as LakeCache & { dbBytes(): number; db: DatabaseSync };
}
