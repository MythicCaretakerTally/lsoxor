/**
 * 行情落盘缓存：`$DSH_HOME/invest/cache/bars.sqlite`（全局一份）。
 *
 * 这一层是「每分钟追加几根、偶尔整段读、按标的全扫」，所以用行存 + UPSERT。
 * 失败只 warn；每条序列只留最近 `MAX_BARS` 根；`read()` 带 `updatedAt` 供标 `stale`。
 * 坏库改名 `.corrupt-*` 后重建 —— 缓存可随时从上游重拉。
 *
 * 写者只有一个：实时 live 的 recorder（见 `host/trading/live-bar-recorder.ts`）。读路径（HostFeed 的 bars）只在上游失败时读它，
 * 不回填；否则读取就会变成第二个写者（I-09）。
 *
 * @module dsh-invest/host/feed/bars-cache
 */

import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { FeedBar } from './index.ts';

/** 一条序列的身份。 */
export interface BarsCacheKey {
  /** venue id，如 `binance` / `tencent`。 */
  readonly source: string;
  /** 上游写法（大小写不敏感，落盘统一大写）。 */
  readonly symbol: string;
  /** Vela 规范周期（`1` / `60` / `D` …）。 */
  readonly timeframe: string;
}

/** 一次读取结果。`updatedAt` 是这份数据最后一次写入的时刻。 */
export interface BarsCacheEntry {
  readonly bars: FeedBar[];
  readonly updatedAt: number;
}

/** 一个周期的覆盖区间。 */
export interface BarsCacheCoverage {
  readonly bars: number;
  readonly from: number;
  readonly to: number;
  readonly updatedAt: number;
}

/** 覆盖摘要：只放「这份缓存知道什么」，不放价格本身。 */
export interface BarsCacheInfo {
  readonly schemaVersion: 1;
  readonly source: string;
  readonly symbol: string;
  readonly updatedAt: number;
  readonly timeframes: Readonly<Record<string, BarsCacheCoverage>>;
}

/** NAV 用的一条 mark 观测（由某根 bar 的收盘价推出）。 */
export interface CacheMark {
  readonly at: number;
  readonly price: number;
}

/** 落盘缓存面。 */
export interface BarsDiskCache {
  /** 读一条序列；没有数据或读不出来时 `undefined`。 */
  read(key: BarsCacheKey): Promise<BarsCacheEntry | undefined>;
  /** 写入一批 K 线：同一时刻新值赢，只保留最近 `maxBars` 根。 */
  write(key: BarsCacheKey, bars: readonly FeedBar[], at?: number): Promise<void>;
  /** 一个标的跨源、跨周期的收盘价采样，按时间升序。 */
  marks(key: Pick<BarsCacheKey, 'source' | 'symbol'>): Promise<CacheMark[]>;
  /** 覆盖摘要（诊断用；没有数据时 `undefined`）。 */
  info(source: string, symbol: string): Promise<BarsCacheInfo | undefined>;
  /** 缓存路径（诊断用；不创建任何东西）。 */
  paths(key: BarsCacheKey): { readonly dir: string; readonly file: string };
  /** 释放 SQLite 连接；进程退出时不必调用。 */
  close?(): void;
}

/** 构造参数。 */
export interface BarsDiskCacheOptions {
  /** 缓存根目录：`$DSH_HOME/invest/cache`。 */
  readonly root: string;
  readonly warn?: (message: string) => void;
  /** 每条序列保留的最大根数，缺省 {@link MAX_BARS}。 */
  readonly maxBars?: number;
  readonly now?: () => number;
}

/** 每条序列保留的根数。 */
export const MAX_BARS = 20_000;

/** Vela 周期 → 落盘标签。 */
const TIMEFRAME_LABELS: Readonly<Record<string, string>> = {
  '1': '1m',
  '3': '3m',
  '5': '5m',
  '15': '15m',
  '30': '30m',
  '45': '45m',
  '60': '1h',
  '120': '2h',
  '180': '3h',
  '240': '4h',
  '360': '6h',
  '480': '8h',
  '720': '12h',
  D: '1d',
  W: '1w',
  M: '1M',
  Y: '1y',
};

/** 周期标签的单位毫秒；M 按 30 天，与共享周期估算同口径。 */
const LABEL_MS: Readonly<Record<string, number>> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
  M: 2_592_000_000,
  y: 365 * 86_400_000,
};

/** Vela 周期转落盘标签；未知周期按分钟数或原串兜底。 */
export function timeframeLabel(timeframe: string): string {
  const known = TIMEFRAME_LABELS[timeframe];
  if (known !== undefined) return known;
  const minutes = Number(timeframe);
  if (Number.isFinite(minutes) && minutes > 0) return `${Math.floor(minutes)}m`;
  return safeSegment(timeframe) || 'custom';
}

/** 周期标签对应的毫秒数。 */
function labelMs(label: string): number {
  const matched = /^(\d+)([smhdwMy])$/.exec(label);
  if (matched === null) return 60_000;
  const unit = LABEL_MS[matched[2] ?? ''];
  return unit === undefined ? 60_000 : Number(matched[1]) * unit;
}

/** 压成安全键片段（`BTC/USDT` 不能直接做目录名）。 */
function safeSegment(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '');
}

/** 标的键：`BTC/USDT` 与 `btcusdt` 都归到 `BTCUSDT`。 */
function symbolSegment(symbol: string): string {
  return safeSegment(symbol).toUpperCase();
}

/** 可落盘的一根 bar：OHLC 与时间都必须是有限数。 */
function usableBar(value: unknown): value is FeedBar {
  if (typeof value !== 'object' || value === null) return false;
  const bar = value as Record<string, unknown>;
  for (const field of ['time', 'open', 'high', 'low', 'close']) {
    const number = bar[field];
    if (typeof number !== 'number' || !Number.isFinite(number)) return false;
  }
  return true;
}

const DB_FILE = 'bars.sqlite';
const SCHEMA_VERSION = 1;

const DDL = `
  CREATE TABLE IF NOT EXISTS bars(
    symbol TEXT NOT NULL,
    source TEXT NOT NULL,
    tf TEXT NOT NULL,
    t INTEGER NOT NULL,
    open REAL NOT NULL,
    high REAL NOT NULL,
    low REAL NOT NULL,
    close REAL NOT NULL,
    volume REAL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(symbol, source, tf, t)
  ) WITHOUT ROWID;
`;

type Row = Record<string, unknown>;

/** 一行 → `FeedBar`。 */
function barOf(row: Row): FeedBar {
  const volume = row['volume'];
  return {
    time: Number(row['t']),
    open: Number(row['open']),
    high: Number(row['high']),
    low: Number(row['low']),
    close: Number(row['close']),
    ...(typeof volume === 'number' && Number.isFinite(volume) ? { volume } : {}),
  };
}

/**
 * 造一个落盘缓存。
 * @param options - 见 {@link BarsDiskCacheOptions}。
 * @returns 缓存面；数据库打不开时退化成「永远 miss」，不会抛。
 */
export function createBarsDiskCache(options: BarsDiskCacheOptions): BarsDiskCache {
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });
  const now = options.now ?? (() => Date.now());
  const maxBars = Math.max(1, Math.trunc(options.maxBars ?? MAX_BARS));
  const dbPath = join(options.root, DB_FILE);

  let db: DatabaseSync | undefined;
  let failed = false;
  let closed = false;

  /** 坏库改名保留，然后重建。 */
  const moveAside = (): void => {
    try {
      renameSync(dbPath, `${dbPath}.corrupt-${Date.now()}`);
    } catch {
      // 文件不存在 / 没权限：重试会再报一次。
    }
    for (const suffix of ['-wal', '-shm']) {
      try {
        rmSync(`${dbPath}${suffix}`, { force: true });
      } catch {
        // 清理失败不阻断重建。
      }
    }
  };

  /** 开库 + 建表 + 自检；任何一步不对就抛，由调用方决定是否重建。 */
  function openFresh(): DatabaseSync {
    const database = new DatabaseSync(dbPath);
    try {
      database.exec(
        'PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;'
        + ' PRAGMA auto_vacuum=INCREMENTAL;',
      );
      const versionRow = database.prepare('PRAGMA user_version').get() as Row | undefined;
      const version = Number(versionRow?.['user_version'] ?? 0);
      if (version === 0) {
        database.exec(DDL);
        database.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      } else if (version !== SCHEMA_VERSION) {
        throw new Error(`schema 版本是 ${version}，期望 ${SCHEMA_VERSION}`);
      }
      const check = database.prepare('PRAGMA quick_check').get() as Row | undefined;
      if (String(check?.['quick_check'] ?? '') !== 'ok') throw new Error('quick_check 未通过');
      return database;
    } catch (error) {
      try {
        database.close();
      } catch {
        // 关不上也不影响结论。
      }
      throw error;
    }
  }

  /** 另一个实例握着写锁：等下一轮，绝不能把好库当坏库改名。 */
  function isBusy(error: unknown): boolean {
    const text = String((error as { message?: unknown } | undefined)?.message ?? error);
    return /locked|busy|SQLITE_BUSY/i.test(text);
  }

  function openDb(): DatabaseSync | undefined {
    if (db !== undefined) return db;
    if (closed || failed) return undefined;
    try {
      mkdirSync(options.root, { recursive: true });
      db = openFresh();
      return db;
    } catch (error) {
      if (isBusy(error)) {
        warn(`[dsh-invest] 行情缓存数据库被占用,本次跳过(${dbPath}):${String(error)}`);
        return undefined;
      }
      warn(`[dsh-invest] 打开行情缓存数据库失败,准备重建(${dbPath}):${String(error)}`);
      moveAside();
      try {
        db = openFresh();
        return db;
      } catch (second) {
        if (isBusy(second)) {
          warn(`[dsh-invest] 行情缓存数据库被占用,本次跳过(${dbPath}):${String(second)}`);
          return undefined;
        }
        failed = true;
        warn(`[dsh-invest] 重建行情缓存数据库失败(${dbPath}):${String(second)}`);
        return undefined;
      }
    }
  }

  const keyOf = (key: BarsCacheKey): { symbol: string; source: string; label: string } => ({
    symbol: symbolSegment(key.symbol) || 'UNKNOWN',
    source: safeSegment(key.source) || 'unknown',
    label: timeframeLabel(key.timeframe),
  });

  return {
    paths(_key) {
      return { dir: options.root, file: dbPath };
    },

    async read(key): Promise<BarsCacheEntry | undefined> {
      const database = openDb();
      if (database === undefined) return undefined;
      const { symbol, source, label } = keyOf(key);
      try {
        const rows = database.prepare(
          'SELECT t, open, high, low, close, volume, updated_at FROM bars'
          + ' WHERE symbol=? AND source=? AND tf=? ORDER BY t',
        ).all(symbol, source, label) as Row[];
        if (rows.length === 0) return undefined;
        let updatedAt = 0;
        const bars = rows.map((row) => {
          const stamp = Number(row['updated_at']);
          if (Number.isFinite(stamp) && stamp > updatedAt) updatedAt = stamp;
          return barOf(row);
        });
        return { bars, updatedAt };
      } catch (error) {
        warn(`[dsh-invest] 读行情缓存失败(${dbPath}):${String(error)}`);
        return undefined;
      }
    },

    async write(key, bars, at): Promise<void> {
      const usable = bars.filter(usableBar);
      if (usable.length === 0) return;
      const database = openDb();
      if (database === undefined) return;
      const { symbol, source, label } = keyOf(key);
      const stamp = at ?? now();
      try {
        const upsert = database.prepare(
          'INSERT INTO bars(symbol, source, tf, t, open, high, low, close, volume, updated_at)'
          + ' VALUES(?,?,?,?,?,?,?,?,?,?)'
          + ' ON CONFLICT(symbol, source, tf, t) DO UPDATE SET'
          + ' open=excluded.open, high=excluded.high, low=excluded.low, close=excluded.close,'
          + ' volume=excluded.volume, updated_at=excluded.updated_at',
        );
        const prune = database.prepare(
          'DELETE FROM bars WHERE symbol=? AND source=? AND tf=?'
          + ' AND t < (SELECT t FROM bars WHERE symbol=? AND source=? AND tf=?'
          + ' ORDER BY t DESC LIMIT 1 OFFSET ?)',
        );
        // IMMEDIATE：先拿写锁，避免事务中途被另一个进程插队成 SQLITE_BUSY。
        database.exec('BEGIN IMMEDIATE');
        try {
          for (const bar of usable) {
            const volume = typeof bar.volume === 'number' && Number.isFinite(bar.volume)
              ? bar.volume
              : null;
            upsert.run(
              symbol,
              source,
              label,
              bar.time,
              bar.open,
              bar.high,
              bar.low,
              bar.close,
              volume,
              stamp,
            );
          }
          // OFFSET maxBars-1 取「第 maxBars 新的一根」；不足时子查询为 NULL，等于不裁。
          prune.run(symbol, source, label, symbol, source, label, maxBars - 1);
          database.exec('COMMIT');
        } catch (error) {
          try {
            database.exec('ROLLBACK');
          } catch {
            // 事务可能已经回滚。
          }
          throw error;
        }
      } catch (error) {
        warn(`[dsh-invest] 写行情缓存失败(${dbPath}):${String(error)}`);
      }
    },

    async marks(key): Promise<CacheMark[]> {
      const database = openDb();
      if (database === undefined) return [];
      const wanted = symbolSegment(key.symbol);
      const source = safeSegment(key.source);
      if (wanted === '' || source === '') return [];
      try {
        const rows = database.prepare(
          'SELECT tf, t, close FROM bars WHERE symbol=? AND source=? ORDER BY t',
        ).all(wanted, source) as Row[];
        const marks: CacheMark[] = [];
        for (const row of rows) {
          // 收盘价落在 bar 的收盘时刻，不是开盘时刻。
          const at = Number(row['t']) + labelMs(String(row['tf']));
          const price = Number(row['close']);
          if (!Number.isFinite(at) || !Number.isFinite(price)) continue;
          marks.push({ at, price });
        }
        marks.sort((left, right) => left.at - right.at);
        return marks;
      } catch (error) {
        warn(`[dsh-invest] 读行情缓存失败(${dbPath}):${String(error)}`);
        return [];
      }
    },

    async info(source, symbol): Promise<BarsCacheInfo | undefined> {
      const database = openDb();
      if (database === undefined) return undefined;
      const sym = symbolSegment(symbol) || 'UNKNOWN';
      const src = safeSegment(source) || 'unknown';
      try {
        const rows = database.prepare(
          'SELECT tf, COUNT(*) AS bars, MIN(t) AS first_t, MAX(t) AS last_t,'
          + ' MAX(updated_at) AS updated_at FROM bars'
          + ' WHERE symbol=? AND source=? GROUP BY tf',
        ).all(sym, src) as Row[];
        if (rows.length === 0) return undefined;
        let updatedAt = 0;
        const timeframes: Record<string, BarsCacheCoverage> = {};
        for (const row of rows) {
          const entry: BarsCacheCoverage = {
            bars: Number(row['bars']),
            from: Number(row['first_t']),
            to: Number(row['last_t']),
            updatedAt: Number(row['updated_at']),
          };
          timeframes[String(row['tf'])] = entry;
          if (entry.updatedAt > updatedAt) updatedAt = entry.updatedAt;
        }
        return { schemaVersion: 1, source: src, symbol: sym, updatedAt, timeframes };
      } catch (error) {
        warn(`[dsh-invest] 读行情缓存失败(${dbPath}):${String(error)}`);
        return undefined;
      }
    },

    close(): void {
      closed = true;
      if (db === undefined) return;
      try {
        db.close();
      } catch {
        // 关闭失败不影响进程退出。
      }
      db = undefined;
    },
  };
}
