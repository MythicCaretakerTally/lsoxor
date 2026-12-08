// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 布局的宿主全局存储:`$DSH_HOME/invest/home/home.sqlite`。
 *
 * 一张**面**(board:发现页 / 热榜)一行;`cards` 是那一面的有序行列表(JSON),`revision`
 * 与 `updated_at` 同一行 —— 顺序、启停、跨度在一次写里原子落盘,不需要临时文件与
 * rename。旧版本只有一张单行表(`id = 1`,发现页),打开时原地迁移成按 board 分区的表。
 *
 * 四条故障语义由这里守,上层(服务/路由)不再各自兜底:
 *
 * 1. **读不造东西**。库文件/表/行缺失时给 `revision: 0, persisted: false` 的默认视图;
 *    读路径不 `mkdir`、不建表 —— 否则「没存过」会被读成「存过一份默认布局」。
 * 2. **CAS 与写入同一事务**。`BEGIN IMMEDIATE` 先拿写锁,再读当前 revision 比对;
 *    过期回 {@link StaleLayoutRevisionError}(`code: 'stale-revision'`),不合并、不覆盖。
 * 3. **坏库只读成不可用**。打不开 / `quick_check` 失败 / 行或 JSON 形状不认,都回默认
 *    视图 + `status: 'unavailable'`,原文件与原行一个字节都不动,直到用户显式重置。
 * 4. **重置保留现场**。打不开时先把库(连同 `-wal`/`-shm`)改名 `.corrupt-<ts>`,再重建;
 *    被别的进程锁住不算坏库,不动文件,原样抛出。
 *
 * @module dsh-invest-home/host/layout-db
 */

import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { HomeBoard } from '../shared/boards.ts';
import { DEFAULT_HOME_BOARD } from '../shared/boards.ts';
import type { LayoutRow } from '../shared/cards.ts';
import { migrateCardLocal, migrateLegacyCardId } from '../shared/card-id.ts';

/** 一次布局快照。`persisted` 只在 DB 里真有那一行时为真。 */
export interface LayoutDbSnapshot {
  readonly revision: number;
  readonly persisted: boolean;
  readonly status: 'ready' | 'unavailable';
  /** 完整、有序的行列表;顺序就是显示顺序。缺省/损坏时是 `defaultCards(board)`。 */
  readonly cards: readonly LayoutRow[];
  /** 不可用的原因(诊断用,不进界面文案)。 */
  readonly detail?: string;
}

/** 一次写。不给 `baseRevision` 表示无条件提交(仍会自增 revision)。 */
export interface LayoutDbWriteInput {
  /** 写哪一个面;缺省发现页(旧调用方的语义)。 */
  readonly board?: HomeBoard;
  readonly baseRevision?: number;
  readonly cards: readonly LayoutRow[];
}

/** 宿主全局布局存储。写失败一律抛出,调用方(服务/路由)负责折成 HTTP/动作码。 */
export interface LayoutDb {
  /** 读某一面的快照;库/表/行缺失给默认视图,坏库给 `unavailable`。不创建任何东西。 */
  read(board?: HomeBoard): Promise<LayoutDbSnapshot>;
  /** 写某一面的整份有序行列表;`baseRevision` 过期抛 {@link StaleLayoutRevisionError}。 */
  write(input: LayoutDbWriteInput): Promise<LayoutDbSnapshot>;
  /** 写回某一面的默认布局;库打不开时改名保留现场后重建,`baseRevision` 在坏库上无意义。 */
  reset(baseRevision?: number, board?: HomeBoard): Promise<LayoutDbSnapshot>;
  /** 成功写/重置之后通知;参数是变动的面。返回退订函数。 */
  subscribe(listener: (board: HomeBoard) => void): () => void;
  /** 关连接、摘订阅;**幂等**。之后读写一律抛错,不静默丢弃。 */
  dispose(): void;
}

/** 造库的选项。 */
export interface CreateLayoutDbOptions {
  /** 库文件绝对路径(通常是 `$DSH_HOME/invest/home/home.sqlite`)。 */
  readonly file: string;
  /** 缺失/损坏时某一面的默认布局行。每次求值,所以注册表变化后下一次读就能看到。 */
  readonly defaultCards: (board: HomeBoard) => readonly LayoutRow[];
  /** 订阅者抛错的诊断出口;缺省静默(不写 `console`)。 */
  readonly warn?: (message: string) => void;
}

/** CAS 冲突。路由/动作层按 `code` 折成 409 / `stale-revision`。 */
export class StaleLayoutRevisionError extends Error {
  readonly code = 'stale-revision';
  /** 事务里读到的当前 revision,便于调用方重读后重试或原样回报。 */
  readonly revision: number;

  constructor(revision: number) {
    super(`布局已被别处修改(当前 revision ${revision})`);
    this.name = 'StaleLayoutRevisionError';
    this.revision = revision;
  }
}

/** 按面一行的表。 */
const DDL = `CREATE TABLE IF NOT EXISTS home_layout (
  board      TEXT PRIMARY KEY,
  revision   INTEGER NOT NULL,
  cards      TEXT    NOT NULL,
  updated_at INTEGER NOT NULL
)`;

/** 旧版本(单行,发现页)的表结构判定:一次 `PRAGMA table_info` 看有没有 id 列。 */
const SELECT_COLUMNS = 'PRAGMA table_info(home_layout)';

/** 迁移:把旧单行表读出来,写进按面分区的新表。 */
const MIGRATE_INSERT = "INSERT OR REPLACE INTO home_layout (board, revision, cards, updated_at)"
  + ' SELECT ?, revision, cards, updated_at FROM home_layout_legacy';
const DROP_LEGACY = 'DROP TABLE home_layout_legacy';
const RENAME_LEGACY = 'ALTER TABLE home_layout RENAME TO home_layout_legacy';

const UPSERT = 'INSERT INTO home_layout (board, revision, cards, updated_at) VALUES (?, ?, ?, ?)'
  + ' ON CONFLICT(board) DO UPDATE SET revision = excluded.revision,'
  + ' cards = excluded.cards, updated_at = excluded.updated_at';

const SELECT_TABLE = "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'home_layout'";
const SELECT_CARDS = 'SELECT revision, cards FROM home_layout WHERE board = ?';
const SELECT_REVISION = 'SELECT revision FROM home_layout WHERE board = ?';

const READ_PRAGMAS = 'PRAGMA busy_timeout = 3000;';
const WRITE_PRAGMAS = 'PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;';

/** 把异常折成一句可读文本(不 value-import 核心的 describeError)。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function closeQuietly(db: DatabaseSync): void {
  try {
    db.close();
  } catch {
    // 已经关掉,或者坏到关不上 —— 都不影响结论。
  }
}

/** 写锁被别的进程握着:等下一轮,**绝不能**把好库当坏库改名。 */
function isBusy(error: unknown): boolean {
  return /locked|busy|SQLITE_BUSY/i.test(describeError(error));
}

/** 读一行的形状;旧 `{id}` 行当场迁移成 `{local, selected}`。 */
function rowOf(value: unknown, index: number): { row: LayoutRow; migrated: boolean } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`cards[${index}] 不是对象`);
  }
  const record = value as Record<string, unknown>;
  const { local, selected, id, enabled, span } = record;
  if (typeof enabled !== 'boolean') throw new Error(`cards[${index}].enabled 不是布尔`);
  if (span !== 1 && span !== 2) throw new Error(`cards[${index}].span 不是 1/2`);
  if (typeof local === 'string' && local !== '') {
    const movedSelected = typeof selected === 'string' && selected !== '' ? migrateLegacyCardId(selected) : undefined;
    const nextLocal = movedSelected?.local ?? migrateCardLocal(local);
    const nextSelected = movedSelected?.id ?? (typeof selected === 'string' && selected !== '' ? selected : undefined);
    const migrated = nextLocal !== local || nextSelected !== selected;
    return {
      row: {
        local: nextLocal,
        ...(nextSelected === undefined ? {} : { selected: nextSelected }),
        enabled,
        span,
      },
      migrated,
    };
  }
  if (typeof id !== 'string' || id === '') throw new Error(`cards[${index}].local 不是非空字符串`);
  const legacy = migrateLegacyCardId(id);
  if (legacy === undefined) throw new Error(`cards[${index}].id '${id}' 无法迁移`);
  return {
    row: { local: legacy.local, selected: legacy.id, enabled, span },
    migrated: true,
  };
}

function parseCards(raw: string): { rows: readonly LayoutRow[]; migrated: boolean } {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('cards 不是数组');
  const mapped = parsed.map(rowOf);
  return { rows: mapped.map((one) => one.row), migrated: mapped.some((one) => one.migrated) };
}

/**
 * 只留三个字段:调用方顺手传进来的视图字段不该进库。
 *
 * 这仍然不是「完整排列」校验(顺序、去重、全集都归服务层);它只保证
 * 「写进去的 JSON 读得回来」—— 否则一次非法写会把库自己弄成 `unavailable`。
 */
function rowsOf(cards: readonly LayoutRow[]): LayoutRow[] {
  return cards.map((one, index) => rowOf(one, index).row);
}

function revisionOf(row: Record<string, unknown> | undefined): number {
  if (row === undefined) return 0;
  const revision = Number(row['revision']);
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new Error(`revision 非法(${String(row['revision'])})`);
  }
  return revision;
}

/**
 * 造一个布局存储。
 * @param options - 库路径、默认行与诊断出口。
 * @returns 布局存储。
 */
export function createLayoutDb(options: CreateLayoutDbOptions): LayoutDb {
  const { file } = options;
  const defaultCards = options.defaultCards;
  const warn = options.warn ?? (() => {});

  /** 一个连接由宿主持有;读路径可能先用 rollback journal 开,写之前再统一成 WAL。 */
  let connection: DatabaseSync | undefined;
  const listeners = new Set<(board: HomeBoard) => void>();
  let disposed = false;

  /**
   * 旧单行表转成按面分区的表。
   *
   * 旧行是发现页的布局;新表建好后把它搬过去,再把旧表删掉。只在新表还不存在时
   * 跑一次(migrated 标记),所以重复打开不会反复改表。
   */
  function migrateLegacy(db: DatabaseSync, create: boolean): void {
    const table = db.prepare(SELECT_TABLE).get();
    if (table === undefined) {
      // 只有写路径建表:读一个没有布局的空库不该把它建出来。
      if (create) db.exec(DDL);
      return;
    }
    const columns = db.prepare(SELECT_COLUMNS).all() as Array<Record<string, unknown>>;
    const legacy = columns.some((column) => column['name'] === 'id');
    if (!legacy) {
      if (create) db.exec(DDL);
      return;
    }
    db.exec('BEGIN IMMEDIATE');
    let committed = false;
    try {
      db.exec(RENAME_LEGACY);
      db.exec(DDL);
      db.prepare(MIGRATE_INSERT).run(DEFAULT_HOME_BOARD);
      db.exec(DROP_LEGACY);
      db.exec('COMMIT');
      committed = true;
    } finally {
      if (!committed) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // 事务可能已经因为错误自己回滚了。
        }
      }
    }
    warn('home layout: 已把单行布局库迁移成按面分区(旧数据 = 发现页)');
  }

  /** 开库 + 自检(+ 写路径建表/迁移);任何一步不对就抛,由调用方决定是「不可用」还是「重建」。 */
  function open(mode: 'read' | 'write'): DatabaseSync {
    // 只有写路径能建目录。读一个不存在的路径必须是默认视图,不能顺手建出来。
    if (mode === 'write') mkdirSync(dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    try {
      // busy_timeout 先设:被锁时等一会儿,而不是立刻把锁当成坏库。
      db.exec(mode === 'write' ? WRITE_PRAGMAS : READ_PRAGMAS);
      // 整库自检会真正读页头:坏文件在这里抛,而不是等到 SELECT 才炸。
      const check = db.prepare('PRAGMA quick_check').get();
      const verdict = String(check?.['quick_check'] ?? '');
      if (verdict !== 'ok') throw new Error(`quick_check 未通过(${verdict || '空结果'})`);
      migrateLegacy(db, mode === 'write');
      return db;
    } catch (error) {
      closeQuietly(db);
      throw error;
    }
  }

  function connectionFor(mode: 'read' | 'write'): DatabaseSync {
    if (connection !== undefined) {
      // 连接是读路径开的时候还没进 WAL;写之前补上(顺带补一次表/迁移)。
      if (mode === 'write') {
        connection.exec(WRITE_PRAGMAS);
        migrateLegacy(connection, true);
      }
      return connection;
    }
    const db = open(mode);
    connection = db;
    return db;
  }

  function dropConnection(): void {
    if (connection === undefined) return;
    closeQuietly(connection);
    connection = undefined;
  }

  /** 损坏现场改名保留 —— 不静默删库。`-wal`/`-shm` 一起改,否则会被新库当成自己的日志。 */
  function moveAside(): void {
    const target = `${file}.corrupt-${Date.now()}`;
    try {
      renameSync(file, target);
    } catch {
      // 文件不在或没权限:重建会再报一次,这里不掩盖实际的原因。
      return;
    }
    for (const suffix of ['-wal', '-shm']) {
      try {
        renameSync(`${file}${suffix}`, `${target}${suffix}`);
      } catch {
        // 没有 sidecar 是常态。
      }
    }
  }

  /** 在已开连接上做一次 CAS + upsert 事务;失败整体回滚,异常原样抛出。 */
  function commitOn(
    db: DatabaseSync,
    board: HomeBoard,
    cards: readonly LayoutRow[],
    baseRevision: number | undefined,
  ): LayoutDbSnapshot {
    db.exec('BEGIN IMMEDIATE');
    let committed = false;
    try {
      const current = revisionOf(db.prepare(SELECT_REVISION).get(board));
      if (baseRevision !== undefined && baseRevision !== current) {
        throw new StaleLayoutRevisionError(current);
      }
      const revision = current + 1;
      db.prepare(UPSERT).run(board, revision, JSON.stringify(cards), Date.now());
      db.exec('COMMIT');
      committed = true;
      return { revision, persisted: true, status: 'ready', cards };
    } finally {
      if (!committed) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // 事务可能已经因为错误自己回滚了。
        }
      }
    }
  }

  function notify(board: HomeBoard): void {
    // 先复制:listener 在通知里退订自己(极常见)不该让迭代跳过别人。
    for (const listener of [...listeners]) {
      try {
        listener(board);
      } catch (error) {
        warn(`home layout: 订阅者抛错,已隔离(${describeError(error)})`);
      }
    }
  }

  function assertOpen(): void {
    if (disposed) throw new Error('home layout: DB 已释放');
  }

  return {
    async read(board = DEFAULT_HOME_BOARD) {
      assertOpen();
      // 缺文件连开都不开:DatabaseSync 会把不存在的文件建出来。
      if (!existsSync(file)) {
        return { revision: 0, persisted: false, status: 'ready', cards: defaultCards(board) };
      }
      try {
        const db = connectionFor('read');
        const table = db.prepare(SELECT_TABLE).get();
        if (table === undefined) {
          return { revision: 0, persisted: false, status: 'ready', cards: defaultCards(board) };
        }
        const row = db.prepare(SELECT_CARDS).get(board);
        if (row === undefined) {
          return { revision: 0, persisted: false, status: 'ready', cards: defaultCards(board) };
        }
        const revision = revisionOf(row);
        const parsed = parseCards(String(row['cards']));
        if (parsed.migrated) {
          try {
            db.prepare('UPDATE home_layout SET cards = ?, updated_at = ? WHERE board = ? AND revision = ?')
              .run(JSON.stringify(parsed.rows), Date.now(), board, revision);
            warn('home layout: 已把旧卡片 id 迁移成 local + selected');
          } catch (error) {
            // 迁移写不进去不影响本次读取；下一次写会覆盖。
            warn(`home layout: 旧卡片 id 迁移写回失败(${describeError(error)})`);
          }
        }
        return {
          revision,
          persisted: true,
          status: 'ready',
          cards: parsed.rows,
        };
      } catch (error) {
        // 坏库/坏行:给默认视图与不可用,原文件与原行一个字节都不动。
        dropConnection();
        return {
          revision: 0,
          persisted: false,
          status: 'unavailable',
          cards: defaultCards(board),
          detail: describeError(error),
        };
      }
    },

    async write(input) {
      assertOpen();
      const board = input.board ?? DEFAULT_HOME_BOARD;
      const cards = rowsOf(input.cards);
      const snapshot = commitOn(connectionFor('write'), board, cards, input.baseRevision);
      notify(board);
      return snapshot;
    },

    async reset(baseRevision, board = DEFAULT_HOME_BOARD) {
      assertOpen();
      const cards = rowsOf(defaultCards(board));
      let db: DatabaseSync;
      try {
        db = connectionFor('write');
      } catch (error) {
        // 被锁不是坏库:等下一次,绝不改名。
        if (isBusy(error)) throw error;
        // 打不开:保留现场后重建。坏库上的 baseRevision 没有意义,忽略。
        dropConnection();
        moveAside();
        db = connectionFor('write');
      }
      const snapshot = commitOn(db, board, cards, baseRevision);
      notify(board);
      return snapshot;
    },

    subscribe(listener) {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      dropConnection();
    },
  };
}
