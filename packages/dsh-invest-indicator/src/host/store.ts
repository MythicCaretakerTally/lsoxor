// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 指标库的宿主 SQLite 存储。
 *
 * 权威是 `$DSH_HOME/invest/indicators.sqlite`：来源、revision 快照、当前条目、
 * 条目版本与收藏各一张表。M2 只写全局库；`scope/workspace_id` 已经留在表里，
 * M3 的「我的」直接复用同一套结构。
 *
 * @module dsh-invest-indicator/host/store
 */

import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  IndicatorIndexError,
  OFFICIAL_SOURCE_SLUG,
  parseIndicatorIndex,
  sha256Hex,
  type IndicatorFamily,
  type IndicatorPlot,
  type LocalizedText,
} from './schema.ts';
import {
  fileSourceUrl,
  loadIndex,
  type LoadedIndex,
  type LoadedIndicator,
  type SourceInput,
} from './fetch.ts';

/** DSH 的全局 home；与核心的 `host/paths.ts` 同一条规则。 */
function globalInvestDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env['DSH_HOME'] ?? join(homedir(), '.dsh'), 'invest');
}

/** 官方仓库的索引地址。 */
export const OFFICIAL_SOURCE_URL = 'https://raw.githubusercontent.com/LinXueyuanStdio/dsh-invest-official-indicators/main/index.json';

/** 来源种类。 */
export type IndicatorSourceKind = 'official' | 'thirdparty' | 'my';

/** 一条来源。 */
export interface IndicatorSourceRecord {
  readonly id: string;
  readonly slug: string;
  readonly kind: IndicatorSourceKind;
  readonly url: string;
  readonly transport: 'https' | 'git' | 'local';
  readonly gitPath?: string;
  readonly gitRef?: string;
  readonly title: LocalizedText;
  readonly description: LocalizedText;
  readonly version: string;
  readonly revision: number;
  readonly formatVersion: number;
  readonly indexHash: string;
  readonly enabled: boolean;
  readonly trusted: boolean;
  readonly fetchedAt: string;
  readonly lastError?: string;
  readonly count: number;
}

/** 搜索返回的一条指标。 */
export interface IndicatorRecord {
  readonly id: string;
  readonly sourceId: string;
  readonly sourceSlug: string;
  readonly sourceName: string;
  readonly externalKey: string;
  readonly ownership: 'official' | 'thirdparty' | 'user';
  readonly scope: 'global' | 'workspace';
  readonly title: string;
  readonly nameZh: string;
  readonly family: IndicatorFamily;
  readonly overlay: boolean;
  readonly description: string;
  readonly descriptionZh: string;
  readonly descriptionEn: string;
  readonly origin?: string;
  readonly license?: string;
  readonly version: string;
  readonly sourceHash: string;
  readonly updatedAt: string;
  readonly favorite: boolean;
  readonly favoritedAt?: string;
  readonly plots: readonly IndicatorPlot[];
}

/** 搜索条件。 */
export interface IndicatorSearchQuery {
  readonly q?: string;
  readonly scope?: 'catalog' | 'mine' | 'all';
  readonly ownership?: 'official' | 'thirdparty' | 'user' | 'all';
  readonly sourceKind?: 'official' | 'thirdparty' | 'all';
  readonly sourceIds?: readonly string[];
  readonly categories?: readonly string[];
  readonly sort?: 'relevance' | 'title' | 'updated';
  readonly favorite?: boolean;
  readonly offset?: number;
  readonly limit?: number;
  readonly ids?: readonly string[];
  readonly refs?: readonly string[];
  readonly lang?: 'zh' | 'en';
}

/** 搜索响应。 */
export interface IndicatorSearchResult {
  readonly revision: string;
  readonly corpusRevision: string;
  readonly workspaceKey: string;
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
  readonly hasMore: boolean;
  readonly nextOffset?: number;
  readonly nativeFavoriteIds: readonly string[];
  readonly nativeFavoriteAt: Record<string, string>;
  readonly sourceTotals: Record<string, number>;
  readonly items: readonly IndicatorRecord[];
}

/** 一次更新预检的结果。 */
export interface IndicatorSourcePreview {
  readonly currentRevision: number;
  readonly revision: number;
  readonly version: string;
  readonly inserted: number;
  readonly updated: number;
  readonly removed: number;
}

/** 一个来源的历史 revision。 */
export interface IndicatorSourceRevision {
  readonly revision: number;
  readonly version: string;
  readonly fetchedAt: string;
}

/** 源码读取结果。 */
export interface IndicatorSourceText {
  readonly id: string;
  readonly language: 'pine';
  readonly sourceHash: string;
  readonly source: string;
  readonly plots: readonly IndicatorPlot[];
  readonly sourceId: string;
  readonly sourceSlug: string;
  readonly sourceName: string;
  readonly title: string;
  readonly nameZh: string;
  readonly version: string;
  readonly origin?: string;
  readonly license?: string;
  readonly trusted: boolean;
}

/** 导入结果。 */
export interface ImportResult {
  readonly source: IndicatorSourceRecord;
  readonly inserted: number;
  readonly updated: number;
  readonly removed: number;
  readonly skipped: boolean;
}

/** 保存到「我的」的输入。 */
export interface SaveMyInput {
  readonly id?: string;
  readonly title: string;
  readonly nameZh?: string;
  readonly family: IndicatorFamily;
  readonly overlay: boolean;
  readonly description?: string;
  readonly pine: string;
  readonly scope: 'global' | 'workspace';
}

/** 存储面。 */
export interface IndicatorStore {
  importSource(input: SourceInput, options?: { trusted?: boolean; official?: boolean; force?: boolean }): Promise<ImportResult>;
  removeSource(id: string): void;
  listSources(): readonly IndicatorSourceRecord[];
  search(query?: IndicatorSearchQuery): IndicatorSearchResult;
  readSource(id: string): IndicatorSourceText | undefined;
  refresh(id?: string): Promise<readonly ImportResult[]>;
  revisions(id: string): readonly IndicatorSourceRevision[];
  previewSource(id: string): Promise<IndicatorSourcePreview>;
  rollback(id: string, revision: number): IndicatorSourceRecord;
  ensureOfficial(): Promise<void>;
  saveMy(input: SaveMyInput): string;
  deleteMy(id: string): void;
  favorite(id: string, favorite: boolean): void;
  close(): void;
}

/** 默认数据库位置。 */
export function defaultIndicatorDbFile(env: NodeJS.ProcessEnv = process.env): string {
  return join(globalInvestDir(env), 'indicators.sqlite');
}

/** 生成 UUIDv7（时间前缀可排序）。 */
export function uuidv7(now = Date.now()): string {
  const bytes = randomBytes(16);
  let time = BigInt(now);
  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = Number(time & 0xffn);
    time >>= 8n;
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 本地官方 fixture：仓库根 / 包上一级 / 环境变量。 */
export function officialSourceInput(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): SourceInput | undefined {
  const explicit = env['DSH_INVEST_INDICATOR_OFFICIAL_INDEX'];
  const candidates = [
    ...(explicit === undefined ? [] : [explicit]),
    join(cwd, 'docs', 'indicators', 'index.json'),
    join(cwd, '..', '..', 'docs', 'indicators', 'index.json'),
    join(cwd, '..', 'docs', 'indicators', 'index.json'),
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    const url = fileSourceUrl(candidate);
    if (url !== undefined) return { url, official: true, trusted: true };
  }
  return { url: OFFICIAL_SOURCE_URL, official: true, trusted: true };
}

/** 语义化版本比较；只认识数字段，预发布按字符串兜底。 */
function compareVersion(left: string, right: string): number {
  const parse = (value: string): { core: number[]; pre?: string } => {
    const [core = '', pre] = value.split('-', 2);
    return { core: core.split('.').map((part) => Number(part) || 0), ...(pre === undefined ? {} : { pre }) };
  };
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < 3; index += 1) {
    const diff = (a.core[index] ?? 0) - (b.core[index] ?? 0);
    if (diff !== 0) return diff;
  }
  if (a.pre === b.pre) return 0;
  if (a.pre === undefined) return 1;
  if (b.pre === undefined) return -1;
  return a.pre.localeCompare(b.pre);
}

/** 版本号 patch + 1；不认识的格式回到 1.0.1。 */
function bumpPatch(version: string): string {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  return match === null ? '1.0.1' : `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}

/** JSON 解析失败时回原来的值。 */
function jsonOf<T>(value: string | null, fallback: T): T {
  if (value === null) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/** 开一个带 DDL 的库。 */
function openDatabase(file: string): DatabaseSync {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 3000');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL,
      url TEXT UNIQUE,
      transport TEXT NOT NULL,
      git_path TEXT,
      git_ref TEXT,
      title_zh TEXT NOT NULL,
      title_en TEXT NOT NULL,
      description_zh TEXT NOT NULL,
      description_en TEXT NOT NULL,
      version TEXT NOT NULL,
      revision INTEGER NOT NULL,
      format_version INTEGER NOT NULL,
      index_sha256 TEXT NOT NULL,
      enabled INTEGER NOT NULL,
      trusted INTEGER NOT NULL,
      fetched_at TEXT NOT NULL,
      last_error TEXT
    );
    CREATE TABLE IF NOT EXISTS source_revisions (
      source_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      version TEXT NOT NULL,
      index_sha256 TEXT NOT NULL,
      index_json TEXT NOT NULL,
      fetched_at TEXT NOT NULL,
      PRIMARY KEY(source_id, revision)
    );
    CREATE TABLE IF NOT EXISTS indicators (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL,
      external_key TEXT NOT NULL,
      scope TEXT NOT NULL,
      workspace_id TEXT NOT NULL,
      family TEXT NOT NULL,
      overlay INTEGER NOT NULL,
      title_zh TEXT NOT NULL,
      title_en TEXT NOT NULL,
      description_zh TEXT NOT NULL,
      description_en TEXT NOT NULL,
      slug TEXT,
      author TEXT,
      license TEXT,
      version TEXT NOT NULL,
      source_kind TEXT NOT NULL,
      source_url TEXT,
      source_hash TEXT NOT NULL,
      pine TEXT NOT NULL,
      plots_json TEXT NOT NULL,
      tags_json TEXT,
      revision INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(source_id, external_key, scope, workspace_id)
    );
    CREATE TABLE IF NOT EXISTS indicator_versions (
      indicator_id TEXT NOT NULL,
      version TEXT NOT NULL,
      source_hash TEXT NOT NULL,
      pine TEXT NOT NULL,
      plots_json TEXT NOT NULL,
      metadata_json TEXT NOT NULL,
      revision INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(indicator_id, version, source_hash)
    );
    CREATE TABLE IF NOT EXISTS favorites (
      indicator_id TEXT PRIMARY KEY,
      favorited_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS indicators_source ON indicators(source_id);
    CREATE INDEX IF NOT EXISTS indicators_key ON indicators(external_key);
    CREATE INDEX IF NOT EXISTS indicators_updated ON indicators(updated_at);
  `);
  db.exec('PRAGMA user_version = 1');
  return db;
}

/** 保证保留 source `my` 存在，返回它的 id。 */
function ensureMySource(database: DatabaseSync): string {
  const found = database.prepare("SELECT id FROM sources WHERE slug = 'my'").get() as { id?: unknown } | undefined;
  if (typeof found?.id === 'string') return found.id;
  const id = uuidv7();
  const now = new Date().toISOString();
  database.prepare(`
    INSERT INTO sources (
      id, slug, kind, url, transport, git_path, git_ref,
      title_zh, title_en, description_zh, description_en,
      version, revision, format_version, index_sha256,
      enabled, trusted, fetched_at, last_error
    ) VALUES (?, 'my', 'my', NULL, 'local', NULL, NULL, ?, ?, ?, ?, '0.0.0', 1, 1, '', 1, 1, ?, NULL)
  `).run(
    id, '我的指标', 'My indicators', '已保存的脚本', 'Saved scripts', now,
  );
  return id;
}

/** 一条数据库行。 */
interface Row {
  [key: string]: unknown;
}

/** 造一个指标库存储。 */
export function createIndicatorStore(options: {
  readonly file?: string;
  readonly workspaceFile?: string;
  readonly workspaceKey?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly warn?: (message: string) => void;
}): IndicatorStore {
  const env = options.env ?? process.env;
  const warn = options.warn ?? (() => {});
  const db = openDatabase(options.file ?? defaultIndicatorDbFile(env));
  const workspaceDb = options.workspaceFile === undefined ? undefined : openDatabase(options.workspaceFile);
  const workspaceKey = options.workspaceKey ?? '';
  ensureMySource(db);
  if (workspaceDb !== undefined) ensureMySource(workspaceDb);
  let officialAttempted = false;

  const sourceOfRow = (row: Row): IndicatorSourceRecord => ({
    id: String(row['id']),
    slug: String(row['slug']),
    kind: row['kind'] === 'official' || row['kind'] === 'my' ? row['kind'] : 'thirdparty',
    url: String(row['url'] ?? ''),
    transport: row['transport'] === 'git' || row['transport'] === 'local' ? row['transport'] : 'https',
    ...(typeof row['git_path'] === 'string' ? { gitPath: row['git_path'] } : {}),
    ...(typeof row['git_ref'] === 'string' ? { gitRef: row['git_ref'] } : {}),
    title: { zh: String(row['title_zh']), en: String(row['title_en']) },
    description: { zh: String(row['description_zh']), en: String(row['description_en']) },
    version: String(row['version']),
    revision: Number(row['revision']),
    formatVersion: Number(row['format_version']),
    indexHash: String(row['index_sha256']),
    enabled: Number(row['enabled']) === 1,
    trusted: Number(row['trusted']) === 1,
    fetchedAt: String(row['fetched_at']),
    ...(typeof row['last_error'] === 'string' ? { lastError: row['last_error'] } : {}),
    count: Number(row['count'] ?? 0),
  });

  const sourceByUrl = (url: string): Row | undefined => db
    .prepare('SELECT * FROM sources WHERE url = ?')
    .get(url) as Row | undefined;
  const sourceById = (id: string): Row | undefined => db
    .prepare('SELECT * FROM sources WHERE id = ?')
    .get(id) as Row | undefined;
  const sourceBySlug = (slug: string): Row | undefined => db
    .prepare('SELECT * FROM sources WHERE slug = ?')
    .get(slug) as Row | undefined;

  const listSources = (): readonly IndicatorSourceRecord[] => {
    const rows = db.prepare(`
      SELECT s.*, (SELECT count(*) FROM indicators i WHERE i.source_id = s.id) AS count
      FROM sources s
      WHERE s.kind != 'my'
      ORDER BY CASE s.kind WHEN 'official' THEN 0 ELSE 1 END, s.slug
    `).all() as Row[];
    return rows.map(sourceOfRow);
  };

  const recordFailure = (input: SourceInput, error: unknown): void => {
    const message = error instanceof Error ? error.message : String(error);
    const exact = input.url === '' ? undefined : sourceByUrl(input.url);
    const reserved = input.official === true ? sourceBySlug(OFFICIAL_SOURCE_SLUG) : undefined;
    const existing = exact ?? reserved;
    if (existing !== undefined) {
      db.prepare('UPDATE sources SET last_error = ?, fetched_at = ? WHERE id = ?')
        .run(message, new Date().toISOString(), String(existing['id']));
      return;
    }
    if (input.official !== true) return;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO sources (
        id, slug, kind, url, transport, git_path, git_ref,
        title_zh, title_en, description_zh, description_en,
        version, revision, format_version, index_sha256,
        enabled, trusted, fetched_at, last_error
      ) VALUES (?, ?, 'official', ?, 'local', NULL, NULL, ?, ?, ?, ?, '0.0.0', 0, 1, '', 1, 1, ?, ?)
    `).run(
      uuidv7(), OFFICIAL_SOURCE_SLUG, input.url,
      '官方指标库', 'Official indicators',
      'dsh-invest 官方 Pine 指标库', 'Official Pine indicator library for dsh-invest',
      now, message,
    );
  };

  const importSource = async (
    input: SourceInput,
    importOptions: { trusted?: boolean; official?: boolean; force?: boolean } = {},
  ): Promise<ImportResult> => {
    const loaded = await loadIndex(input, env);
    const existing = sourceByUrl(input.url) ?? (input.official === true ? sourceBySlug(OFFICIAL_SOURCE_SLUG) : undefined);
    if (existing !== undefined && importOptions.force !== true) {
      const revision = Number(existing['revision']);
      const hash = String(existing['index_sha256']);
      if (loaded.revision < revision) {
        return { source: sourceOfRow(existing), inserted: 0, updated: 0, removed: 0, skipped: true };
      }
      if (loaded.revision === revision) {
        if (loaded.indexHash !== hash) {
          throw new IndicatorIndexError('同一 revision 的索引 hash 变了，来源可能被篡改');
        }
        const current = listSources().find((one) => one.id === String(existing['id']));
        return {
          source: current ?? sourceOfRow(existing),
          inserted: 0, updated: 0, removed: 0, skipped: true,
        };
      }
      if (compareVersion(loaded.version, String(existing['version'])) < 0) {
        throw new IndicatorIndexError('新索引的 version 低于当前版本');
      }
    }
    const trusted = importOptions.trusted ?? input.trusted ?? existing?.['trusted'] === 1;
    const kind: IndicatorSourceKind = importOptions.official === true ? 'official' : 'thirdparty';
    const transport: 'https' | 'git' | 'local' = input.url.startsWith('git+https://')
      ? 'git'
      : input.url.startsWith('file:') ? 'local' : 'https';
    const now = new Date().toISOString();
    const sourceId = existing === undefined ? uuidv7() : String(existing['id']);
    let inserted = 0;
    let updated = 0;
    let removed = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (existing === undefined) {
        db.prepare(`
          INSERT INTO sources (
            id, slug, kind, url, transport, git_path, git_ref,
            title_zh, title_en, description_zh, description_en,
            version, revision, format_version, index_sha256,
            enabled, trusted, fetched_at, last_error
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)
        `).run(
          sourceId, loaded.slug, kind, input.url, transport,
          input.path ?? null, input.ref ?? null,
          loaded.title.zh, loaded.title.en, loaded.description.zh, loaded.description.en,
          loaded.version, loaded.revision, loaded.formatVersion, loaded.indexHash,
          trusted ? 1 : 0, now,
        );
      } else {
        db.prepare(`
          UPDATE sources SET
            slug = ?, kind = ?, url = ?, transport = ?, git_path = ?, git_ref = ?,
            title_zh = ?, title_en = ?, description_zh = ?, description_en = ?,
            version = ?, revision = ?, format_version = ?, index_sha256 = ?,
            enabled = 1, trusted = ?, fetched_at = ?, last_error = NULL
          WHERE id = ?
        `).run(
          loaded.slug, kind, input.url, transport, input.path ?? null, input.ref ?? null,
          loaded.title.zh, loaded.title.en, loaded.description.zh, loaded.description.en,
          loaded.version, loaded.revision, loaded.formatVersion, loaded.indexHash,
          trusted ? 1 : 0, now, sourceId,
        );
      }
      db.prepare(`
        INSERT INTO source_revisions (source_id, revision, version, index_sha256, index_json, fetched_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(source_id, revision) DO UPDATE SET
          version = excluded.version, index_sha256 = excluded.index_sha256,
          index_json = excluded.index_json, fetched_at = excluded.fetched_at
      `).run(sourceId, loaded.revision, loaded.version, loaded.indexHash, loaded.raw, now);
      const currentRows = db.prepare(`
        SELECT id, external_key, version, source_hash FROM indicators
        WHERE source_id = ? AND scope = 'global' AND workspace_id = ''
      `).all(sourceId) as Row[];
      const byKey = new Map(currentRows.map((row) => [String(row['external_key']), row]));
      const seen = new Set<string>();
      for (const indicator of loaded.indicators) {
        seen.add(indicator.key);
        const previous = byKey.get(indicator.key);
        if (previous !== undefined && String(previous['source_hash']) !== indicator.sourceHash
          && compareVersion(indicator.version, String(previous['version'])) <= 0) {
          throw new IndicatorIndexError(`条目 ${indicator.key} 的源码变了但版本没有提升`);
        }
        const id = previous === undefined ? uuidv7() : String(previous['id']);
        const plots = JSON.stringify(indicator.plots);
        const metadata = JSON.stringify({
          title: indicator.title,
          description: indicator.description,
          family: indicator.family,
          overlay: indicator.overlay,
          plots: indicator.plots,
          version: indicator.version,
          author: indicator.author ?? loaded.author,
          license: indicator.license ?? loaded.license,
        });
        const values = [
          id, sourceId, indicator.key, 'global', '', indicator.family, indicator.overlay ? 1 : 0,
          indicator.title.zh, indicator.title.en, indicator.description.zh, indicator.description.en,
          null, indicator.author ?? loaded.author ?? null, indicator.license ?? loaded.license ?? null,
          indicator.version, indicator.source.type, indicator.sourceUrl ?? null,
          indicator.sourceHash, indicator.pine, plots,
          indicator.tags === undefined ? null : JSON.stringify(indicator.tags),
          loaded.revision, now,
        ] as const;
        if (byKey.has(indicator.key)) {
          db.prepare(`
            UPDATE indicators SET
              family = ?, overlay = ?, title_zh = ?, title_en = ?,
              description_zh = ?, description_en = ?, author = ?, license = ?,
              version = ?, source_kind = ?, source_url = ?, source_hash = ?,
              pine = ?, plots_json = ?, tags_json = ?, revision = ?, updated_at = ?
            WHERE id = ?
          `).run(
            values[5], values[6], values[7], values[8], values[9], values[10], values[12], values[13],
            values[14], values[15], values[16], values[17], values[18], values[19], values[20], values[21], values[22],
            id,
          );
          updated += 1;
        } else {
          db.prepare(`
            INSERT INTO indicators (
              id, source_id, external_key, scope, workspace_id, family, overlay,
              title_zh, title_en, description_zh, description_en, slug, author, license,
              version, source_kind, source_url, source_hash, pine, plots_json, tags_json,
              revision, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(...values);
          inserted += 1;
        }
        db.prepare(`
          INSERT INTO indicator_versions (
            indicator_id, version, source_hash, pine, plots_json, metadata_json, revision, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(indicator_id, version, source_hash) DO NOTHING
        `).run(id, indicator.version, indicator.sourceHash, indicator.pine, plots, metadata, loaded.revision, now);
      }
      for (const [key, previous] of byKey) {
        if (seen.has(key)) continue;
        const id = String(previous['id']);
        db.prepare('DELETE FROM indicators WHERE id = ?').run(id);
        db.prepare('DELETE FROM favorites WHERE indicator_id = ?').run(id);
        removed += 1;
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      recordFailure(input, error);
      throw error;
    }
    // 保留最近 20 个来源快照、每个指标最近 10 个版本。
    try {
      db.prepare(`
        DELETE FROM source_revisions WHERE source_id = ? AND revision NOT IN (
          SELECT revision FROM source_revisions WHERE source_id = ? ORDER BY revision DESC LIMIT 20
        )
      `).run(sourceId, sourceId);
      const ids = db.prepare('SELECT id FROM indicators WHERE source_id = ?').all(sourceId) as Row[];
      for (const row of ids) {
        db.prepare(`
          DELETE FROM indicator_versions WHERE indicator_id = ? AND rowid NOT IN (
            SELECT rowid FROM indicator_versions WHERE indicator_id = ? ORDER BY revision DESC LIMIT 10
          )
        `).run(String(row['id']), String(row['id']));
      }
    } catch {
      // 清理失败不影响本次导入。
    }
    const source = listSources().find((one) => one.id === sourceId);
    if (source === undefined) throw new Error('指标库写入后读不到来源');
    return { source, inserted, updated, removed, skipped: false };
  };

  const ensureOfficial = async (): Promise<void> => {
    if (officialAttempted) return;
    officialAttempted = true;
    const input = officialSourceInput(env);
    if (input === undefined) return;
    try {
      await importSource(input, { official: true, trusted: true });
    } catch (error) {
      recordFailure(input, error);
      warn(`[dsh-invest] 官方指标源不可用:${error instanceof Error ? error.message : String(error)}`);
    }
  };

  /** 当前所有来源 revision 的摘要。 */
  const revisionOf = (): string => {
    const dbs = workspaceDb === undefined ? [db] : [db, workspaceDb];
    const rows = dbs.flatMap((database) =>
      database.prepare('SELECT id, revision, index_sha256 FROM sources ORDER BY id').all() as Row[]);
    return sha256Hex(rows.map((row) => `${String(row['id'])}:${String(row['revision'])}:${String(row['index_sha256'])}`).join('\n'));
  };

  /** 从一份库按条件取行。 */
  const rowsOf = (database: DatabaseSync, conditions: readonly string[], params: readonly (string | number)[]): Row[] => {
    const where = conditions.length === 0 ? '' : `WHERE ${conditions.join(' AND ')}`;
    return database.prepare(`
      SELECT i.*, s.slug AS source_slug, s.kind AS source_kind_db,
        s.title_zh AS source_title_zh, s.title_en AS source_title_en
      FROM indicators i JOIN sources s ON s.id = i.source_id
      ${where}
    `).all(...params) as Row[];
  };

  const favoriteTimes = (): Map<string, string> => new Map(
    (db.prepare('SELECT indicator_id, favorited_at FROM favorites').all() as Row[])
      .map((row) => [String(row['indicator_id']), String(row['favorited_at'])]),
  );

  const search = (query: IndicatorSearchQuery = {}): IndicatorSearchResult => {
    const lang = query.lang === 'en' ? 'en' : 'zh';
    const offset = Math.max(0, Math.trunc(query.offset ?? 0));
    const limit = Math.min(100, Math.max(1, Math.trunc(query.limit ?? 50)));
    const scope = query.scope ?? 'catalog';
    const dbs = scope === 'catalog' || workspaceDb === undefined ? [db] : [db, workspaceDb];
    const conditions: string[] = ['(s.kind != \'thirdparty\' OR s.trusted = 1)'];
    const params: (string | number)[] = [];
    if (scope === 'catalog') conditions.push("s.kind != 'my'");
    else if (scope === 'mine') conditions.push("s.kind = 'my'");
    const ownership = query.ownership ?? 'all';
    if (ownership !== 'all') {
      conditions.push('s.kind = ?');
      params.push(ownership === 'user' ? 'my' : ownership);
    }
    const sourceKind = query.sourceKind ?? 'all';
    if (sourceKind !== 'all') {
      conditions.push('s.kind = ?');
      params.push(sourceKind);
    }
    if (query.sourceIds !== undefined && query.sourceIds.length > 0) {
      conditions.push(`i.source_id IN (${query.sourceIds.map(() => '?').join(', ')})`);
      params.push(...query.sourceIds);
    }
    if (query.categories !== undefined && query.categories.length > 0) {
      conditions.push(`i.family IN (${query.categories.map(() => '?').join(', ')})`);
      params.push(...query.categories);
    }
    let rows = dbs.flatMap((database) => rowsOf(database, conditions, params));
    const favorites = favoriteTimes();
    if (query.favorite === true) {
      rows = rows.filter((row) => favorites.has(String(row['id'])));
    }
    const q = (query.q ?? '').trim().toLowerCase();
    if (q !== '') rows = rows.filter((row) => searchable(row).includes(q));
    if (query.ids !== undefined && query.ids.length > 0) {
      const ids = [...new Set(query.ids)];
      const order = new Map(ids.map((id, index) => [id, index]));
      rows = rows.filter((row) => order.has(String(row['id'])));
      rows.sort((a, b) => (order.get(String(a['id'])) ?? 0) - (order.get(String(b['id'])) ?? 0));
    } else if (query.refs !== undefined && query.refs.length > 0) {
      const refs = [...new Set(query.refs)];
      const order = new Map(refs.map((ref, index) => [ref, index]));
      rows = rows.filter((row) => order.has(`${String(row['source_slug'])}:${String(row['external_key'])}`));
      rows.sort((a, b) => (order.get(`${String(a['source_slug'])}:${String(a['external_key'])}`) ?? 0)
        - (order.get(`${String(b['source_slug'])}:${String(b['external_key'])}`) ?? 0));
    } else {
      const sort = query.sort ?? (q === '' ? 'title' : 'relevance');
      rows.sort((a, b) => {
        if (sort === 'updated') {
          return String(b['updated_at']).localeCompare(String(a['updated_at']))
            || titleOf(a, lang).localeCompare(titleOf(b, lang), lang === 'zh' ? 'zh-Hans-CN' : 'en');
        }
        if (sort === 'relevance' && q !== '') {
          return scoreOf(a, q) - scoreOf(b, q)
            || titleOf(a, lang).localeCompare(titleOf(b, lang), lang === 'zh' ? 'zh-Hans-CN' : 'en');
        }
        return titleOf(a, lang).localeCompare(titleOf(b, lang), lang === 'zh' ? 'zh-Hans-CN' : 'en');
      });
    }
    const total = rows.length;
    const sourceTotals: Record<string, number> = {};
    for (const row of rows) {
      const kind = String(row['source_kind_db']);
      sourceTotals[kind] = (sourceTotals[kind] ?? 0) + 1;
    }
    if (query.favorite === true) {
      // 收藏视图按收藏时间倒序，原生收藏与库条目共用同一份时间表。
      rows.sort((a, b) => {
        const left = favorites.get(String(a['id'])) ?? '';
        const right = favorites.get(String(b['id'])) ?? '';
        return right.localeCompare(left);
      });
    }
    const page = rows.slice(offset, offset + limit);
    const nativeRows = db.prepare(
      "SELECT indicator_id, favorited_at FROM favorites WHERE indicator_id LIKE 'native:%' ORDER BY favorited_at DESC",
    ).all() as Row[];
    return {
      revision: revisionOf(),
      corpusRevision: revisionOf(),
      workspaceKey,
      total,
      offset,
      limit,
      hasMore: offset + page.length < total,
      ...(offset + page.length < total ? { nextOffset: offset + page.length } : {}),
      nativeFavoriteIds: nativeRows.map((row) => String(row['indicator_id'])),
      nativeFavoriteAt: Object.fromEntries(nativeRows.map((row) => [String(row['indicator_id']), String(row['favorited_at'])])),
      sourceTotals,
      items: page.map((row) => recordOf(
        row, lang, favorites.has(String(row['id'])), favorites.get(String(row['id'])),
      )),
    };
  };

  return {
    importSource,
    listSources,
    search,
    ensureOfficial,
    async refresh(id?: string) {
      const rows = id === undefined
        ? db.prepare('SELECT * FROM sources ORDER BY id').all() as Row[]
        : [sourceById(id)].filter((row): row is Row => row !== undefined);
      if (id !== undefined && rows.length === 0) throw new IndicatorIndexError('指标库不存在');
      const out: ImportResult[] = [];
      for (const row of rows) {
        const input: SourceInput = {
          url: String(row['url']),
          ...(typeof row['git_path'] === 'string' ? { path: row['git_path'] } : {}),
          ...(typeof row['git_ref'] === 'string' ? { ref: row['git_ref'] } : {}),
          trusted: Number(row['trusted']) === 1,
          ...(row['kind'] === 'official' ? { official: true } : {}),
        };
        try {
          out.push(await importSource(input, { official: row['kind'] === 'official', force: true }));
        } catch (error) {
          recordFailure(input, error);
          throw error;
        }
      }
      return out;
    },
    revisions(id) {
      const source = sourceById(id);
      if (source === undefined) throw new IndicatorIndexError('指标库不存在');
      return (db.prepare(
        'SELECT revision, version, fetched_at FROM source_revisions WHERE source_id = ? ORDER BY revision DESC',
      ).all(id) as Row[]).map((row) => ({
        revision: Number(row['revision']),
        version: String(row['version']),
        fetchedAt: String(row['fetched_at']),
      }));
    },
    async previewSource(id) {
      const source = sourceById(id);
      if (source === undefined) throw new IndicatorIndexError('指标库不存在');
      const kind = String(source['kind']);
      if (kind === 'my') throw new IndicatorIndexError('我的脚本没有来源索引');
      const input: SourceInput = {
        url: String(source['url']),
        ...(typeof source['git_path'] === 'string' ? { path: source['git_path'] } : {}),
        ...(typeof source['git_ref'] === 'string' ? { ref: source['git_ref'] } : {}),
        trusted: Number(source['trusted']) === 1,
        ...(kind === 'official' ? { official: true } : {}),
      };
      const loaded = await loadIndex(input, env);
      const rows = db.prepare(
        "SELECT external_key, source_hash FROM indicators WHERE source_id = ? AND scope = 'global' AND workspace_id = ''",
      ).all(id) as Row[];
      const current = new Map(rows.map((row) => [String(row['external_key']), String(row['source_hash'])]));
      let inserted = 0;
      let updated = 0;
      const seen = new Set<string>();
      for (const indicator of loaded.indicators) {
        seen.add(indicator.key);
        const hash = current.get(indicator.key);
        if (hash === undefined) inserted += 1;
        else if (hash !== indicator.sourceHash) updated += 1;
      }
      let removed = 0;
      for (const key of current.keys()) if (!seen.has(key)) removed += 1;
      return {
        currentRevision: Number(source['revision']),
        revision: loaded.revision,
        version: loaded.version,
        inserted,
        updated,
        removed,
      };
    },
    rollback(id, revision) {
      const source = sourceById(id);
      if (source === undefined) throw new IndicatorIndexError('指标库不存在');
      if (source['kind'] === 'my') throw new IndicatorIndexError('我的脚本没有来源 revision');
      const target = db.prepare(
        'SELECT * FROM source_revisions WHERE source_id = ? AND revision = ?',
      ).get(id, revision) as Row | undefined;
      if (target === undefined) throw new IndicatorIndexError('来源 revision 不存在');
      const parsed = parseIndicatorIndex(String(target['index_json']), {
        base: String(source['url']),
        indexHash: String(target['index_sha256']),
        ...(source['kind'] === 'official' ? { allowOfficialSlug: true } : {}),
      });
      const current = db.prepare(`
        SELECT id, external_key FROM indicators WHERE source_id = ? AND scope = 'global' AND workspace_id = ''
      `).all(id) as Row[];
      const byKey = new Map(current.map((row) => [String(row['external_key']), String(row['id'])]));
      const seen = new Set<string>();
      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const indicator of parsed.indicators) {
          seen.add(indicator.key);
          const targetHash = indicator.source.type === 'inline'
            ? sha256Hex(indicator.source.pine)
            : indicator.source.sha256;
          const currentId = byKey.get(indicator.key);
          const version = currentId === undefined
            ? db.prepare(`
              SELECT indicator_id, pine, plots_json FROM indicator_versions
              WHERE source_hash = ? AND revision <= ? ORDER BY revision DESC LIMIT 1
            `).get(targetHash, revision) as Row | undefined
            : db.prepare(`
              SELECT indicator_id, pine, plots_json FROM indicator_versions
              WHERE indicator_id = ? AND revision <= ? ORDER BY revision DESC LIMIT 1
            `).get(currentId, revision) as Row | undefined;
          if (version === undefined) throw new IndicatorIndexError(`旧 revision 缺少 ${indicator.key} 的源码`);
          const indicatorId = currentId ?? String(version['indicator_id']);
          const plots = String(version['plots_json']);
          const author = indicator.author ?? parsed.author ?? null;
          const license = indicator.license ?? parsed.license ?? null;
          if (currentId === undefined) {
            db.prepare(`
              INSERT INTO indicators (
                id, source_id, external_key, scope, workspace_id, family, overlay,
                title_zh, title_en, description_zh, description_en, slug, author, license,
                version, source_kind, source_url, source_hash, pine, plots_json, tags_json,
                revision, updated_at
              ) VALUES (?, ?, ?, 'global', '', ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              indicatorId, id, indicator.key, indicator.family, indicator.overlay ? 1 : 0,
              indicator.title.zh, indicator.title.en, indicator.description.zh, indicator.description.en,
              author, license, indicator.version, indicator.source.type,
              indicator.source.type === 'file' ? indicator.source.url : null,
              targetHash, String(version['pine']), plots,
              indicator.tags === undefined ? null : JSON.stringify(indicator.tags),
              revision, now,
            );
          } else {
            db.prepare(`
              UPDATE indicators SET
                family = ?, overlay = ?, title_zh = ?, title_en = ?, description_zh = ?, description_en = ?,
                author = ?, license = ?, version = ?, source_kind = ?, source_url = ?,
                source_hash = ?, pine = ?, plots_json = ?, tags_json = ?, revision = ?, updated_at = ?
              WHERE id = ?
            `).run(
              indicator.family, indicator.overlay ? 1 : 0,
              indicator.title.zh, indicator.title.en, indicator.description.zh, indicator.description.en,
              author, license, indicator.version, indicator.source.type,
              indicator.source.type === 'file' ? indicator.source.url : null,
              targetHash, String(version['pine']), plots,
              indicator.tags === undefined ? null : JSON.stringify(indicator.tags),
              revision, now, indicatorId,
            );
          }
        }
        for (const [key, indicatorId] of byKey) {
          if (seen.has(key)) continue;
          db.prepare('DELETE FROM indicators WHERE id = ?').run(indicatorId);
          db.prepare('DELETE FROM favorites WHERE indicator_id = ?').run(indicatorId);
        }
        db.prepare(`
          UPDATE sources SET version = ?, revision = ?, index_sha256 = ?, fetched_at = ?, last_error = NULL
          WHERE id = ?
        `).run(String(target['version']), revision, String(target['index_sha256']), now, id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      const updated = sourceById(id);
      if (updated === undefined) throw new IndicatorIndexError('回退后读不到来源');
      return sourceOfRow(updated);
    },
    readSource(id) {
      const query = (database: DatabaseSync): Row | undefined => database.prepare(`
        SELECT i.*, s.slug AS source_slug, s.title_zh AS source_title_zh, s.title_en AS source_title_en,
          s.trusted AS source_trusted, s.kind AS source_kind
        FROM indicators i JOIN sources s ON s.id = i.source_id WHERE i.id = ?
      `).get(id) as Row | undefined;
      const row = query(db) ?? (workspaceDb === undefined ? undefined : query(workspaceDb));
      if (row === undefined) return undefined;
      return {
        id: String(row['id']),
        language: 'pine',
        sourceHash: String(row['source_hash']),
        source: String(row['pine']),
        plots: jsonOf<IndicatorPlot[]>(row['plots_json'] as string, []),
        sourceId: String(row['source_id']),
        sourceSlug: String(row['source_slug']),
        sourceName: langTitle(row, 'zh'),
        title: String(row['title_en']),
        nameZh: String(row['title_zh']),
        version: String(row['version']),
        ...(typeof row['author'] === 'string' ? { origin: row['author'] } : {}),
        ...(typeof row['license'] === 'string' ? { license: row['license'] } : {}),
        trusted: Number(row['source_trusted']) === 1 || String(row['source_kind']) === 'official',
      };
    },
    removeSource(id) {
      const row = sourceById(id);
      if (row === undefined) throw new IndicatorIndexError('指标库不存在');
      if (row['kind'] === 'official') throw new IndicatorIndexError('官方指标库不能移除');
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('DELETE FROM favorites WHERE indicator_id IN (SELECT id FROM indicators WHERE source_id = ?)').run(id);
        db.prepare('DELETE FROM indicator_versions WHERE indicator_id IN (SELECT id FROM indicators WHERE source_id = ?)').run(id);
        db.prepare('DELETE FROM indicators WHERE source_id = ?').run(id);
        db.prepare('DELETE FROM source_revisions WHERE source_id = ?').run(id);
        db.prepare('DELETE FROM sources WHERE id = ?').run(id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    saveMy(input) {
      const database = input.scope === 'workspace' ? workspaceDb : db;
      if (database === undefined) throw new IndicatorIndexError('当前工作区没有指标库');
      const sourceId = ensureMySource(database);
      const id = input.id ?? uuidv7();
      const existing = database.prepare('SELECT * FROM indicators WHERE id = ?').get(id) as Row | undefined;
      if (existing !== undefined && existing['source_id'] !== sourceId) {
        throw new IndicatorIndexError('只能更新「我的」脚本');
      }
      const hash = sha256Hex(input.pine);
      const version = existing === undefined
        ? '1.0.0'
        : existing['source_hash'] === hash ? String(existing['version']) : bumpPatch(String(existing['version']));
      const revision = existing === undefined ? 1 : Number(existing['revision']) + (existing['source_hash'] === hash ? 0 : 1);
      const now = new Date().toISOString();
      const title = input.title.trim() === '' ? '未命名指标' : input.title.trim();
      const nameZh = input.nameZh?.trim() || title;
      const description = input.description ?? '';
      const externalKey = existing === undefined
        ? `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'script'}-${id.slice(-6)}`
        : String(existing['external_key']);
      const plots = JSON.stringify([]);
      if (existing === undefined) {
        database.prepare(`
          INSERT INTO indicators (
            id, source_id, external_key, scope, workspace_id, family, overlay,
            title_zh, title_en, description_zh, description_en, slug, author, license,
            version, source_kind, source_url, source_hash, pine, plots_json, tags_json,
            revision, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 'inline', NULL, ?, ?, ?, NULL, ?, ?)
        `).run(
          id, sourceId, externalKey, input.scope, input.scope === 'workspace' ? workspaceKey : '',
          input.family, input.overlay ? 1 : 0, nameZh, title, description, description,
          version, hash, input.pine, plots, revision, now,
        );
      } else {
        database.prepare(`
          UPDATE indicators SET
            family = ?, overlay = ?, title_zh = ?, title_en = ?,
            description_zh = ?, description_en = ?, version = ?, source_hash = ?,
            pine = ?, revision = ?, updated_at = ?
          WHERE id = ?
        `).run(
          input.family, input.overlay ? 1 : 0, nameZh, title, description, description,
          version, hash, input.pine, revision, now, id,
        );
      }
      database.prepare(`
        INSERT INTO indicator_versions (
          indicator_id, version, source_hash, pine, plots_json, metadata_json, revision, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(indicator_id, version, source_hash) DO NOTHING
      `).run(id, version, hash, input.pine, plots, JSON.stringify({ title, nameZh, description, family: input.family, overlay: input.overlay }), revision, now);
      return id;
    },
    deleteMy(id) {
      const target = [db, workspaceDb].find((database) => database !== undefined
        && database.prepare("SELECT 1 FROM indicators i JOIN sources s ON s.id = i.source_id WHERE i.id = ? AND s.kind = 'my'").get(id) !== undefined);
      if (target === undefined) throw new IndicatorIndexError('我的脚本不存在');
      target.exec('BEGIN IMMEDIATE');
      try {
        target.prepare('DELETE FROM favorites WHERE indicator_id = ?').run(id);
        target.prepare('DELETE FROM indicator_versions WHERE indicator_id = ?').run(id);
        target.prepare('DELETE FROM indicators WHERE id = ?').run(id);
        target.exec('COMMIT');
      } catch (error) {
        target.exec('ROLLBACK');
        throw error;
      }
    },
    favorite(id, favorite) {
      if (favorite) {
        db.prepare(`
          INSERT INTO favorites (indicator_id, favorited_at) VALUES (?, ?)
          ON CONFLICT(indicator_id) DO UPDATE SET favorited_at = excluded.favorited_at
        `).run(id, new Date().toISOString());
      } else {
        db.prepare('DELETE FROM favorites WHERE indicator_id = ?').run(id);
      }
    },
    close() {
      db.close();
      workspaceDb?.close();
    },
  };
}

/** 搜索文本。 */
function searchable(row: Row): string {
  return [
    row['title_zh'], row['title_en'], row['description_zh'], row['description_en'],
    row['external_key'], row['author'], row['license'], row['family'],
  ].filter((one) => typeof one === 'string').join(' ').toLowerCase();
}

/** 当前语言的标题。 */
function titleOf(row: Row, lang: 'zh' | 'en'): string {
  return String(lang === 'en' ? row['title_en'] : row['title_zh']);
}

/** 来源的当前语言标题。 */
function langTitle(row: Row, lang: 'zh' | 'en'): string {
  return String(lang === 'en' ? row['source_title_en'] : row['source_title_zh']);
}

/** 搜索评分。 */
function scoreOf(row: Row, query: string): number {
  const zh = String(row['title_zh']).toLowerCase();
  const en = String(row['title_en']).toLowerCase();
  if (zh === query || en === query) return 0;
  if (zh.startsWith(query) || en.startsWith(query)) return 1;
  if (zh.includes(query) || en.includes(query)) return 2;
  if (`${String(row['external_key'])} ${String(row['author'] ?? '')}`.toLowerCase().includes(query)) return 3;
  if (`${String(row['description_zh'])} ${String(row['description_en'])}`.toLowerCase().includes(query)) return 4;
  return 5;
}

/** 数据库行 → 列表条目。 */
function recordOf(row: Row, lang: 'zh' | 'en', favorite = false, favoritedAt?: string): IndicatorRecord {
  return {
    id: String(row['id']),
    sourceId: String(row['source_id']),
    sourceSlug: String(row['source_slug']),
    sourceName: langTitle(row, lang),
    externalKey: String(row['external_key']),
    ownership: row['source_kind_db'] === 'official' ? 'official' : row['source_kind_db'] === 'my' ? 'user' : 'thirdparty',
    scope: row['scope'] === 'workspace' ? 'workspace' : 'global',
    title: String(row['title_en']),
    nameZh: String(row['title_zh']),
    family: String(row['family']) as IndicatorFamily,
    overlay: Number(row['overlay']) === 1,
    description: String(lang === 'en' ? row['description_en'] : row['description_zh']),
    descriptionZh: String(row['description_zh']),
    descriptionEn: String(row['description_en']),
    origin: typeof row['author'] === 'string' ? row['author'] : undefined,
    license: typeof row['license'] === 'string' ? row['license'] : undefined,
    version: String(row['version']),
    sourceHash: String(row['source_hash']),
    updatedAt: String(row['updated_at']),
    favorite,
    ...(favoritedAt === undefined ? {} : { favoritedAt }),
    plots: jsonOf<IndicatorPlot[]>(row['plots_json'] as string, []),
  };
}

/** 目录里一条已加载的指标；给测试与诊断用。 */
export type { LoadedIndex, LoadedIndicator };
