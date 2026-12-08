// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 布局 SQLite 的判据:缺库不造、写才建、revision CAS 不静默覆盖、坏库只读成不可用、
 * 重置保留现场后重建。
 *
 * 这些用例钉的是**故障语义**而不是实现细节:CAS 一旦退化成「后写赢」,人和 agent 的
 * 保存会互相吃掉;读一旦顺手建表,「没存过」就变成「存过一份默认布局」;坏库一旦被
 * 自动覆盖,用户的布局就无声消失。每个用例用临时目录里的全新 DB 文件,避免上一个
 * 用例留下的 WAL / 行影响下一个。
 */

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayoutRow } from '../../src/shared/cards.ts';
import { createLayoutDb, type LayoutDb } from '../../src/host/layout-db.ts';

const DEFAULT_ROWS: readonly LayoutRow[] = [
  { local: 'hot-stocks', selected: 'dsh-invest-home:hot-stocks', enabled: true, span: 2 },
  { local: 'today', selected: 'dsh-invest-home:today', enabled: false, span: 1 },
];

const OTHER_ROWS: readonly LayoutRow[] = [
  { local: 'global', selected: 'dsh-invest-home:global', enabled: true, span: 1 },
];

let dir = '';
const opened: LayoutDb[] = [];

/** 临时目录里的库文件;允许带子目录(`nested/home`),用来钉「写时才建目录」。 */
function file(name = 'home'): string {
  return join(dir, `${name}.sqlite`);
}

function open(path: string, options: {
  readonly defaultCards?: (board: 'discover' | 'hotboard') => readonly LayoutRow[];
  readonly warn?: (message: string) => void;
} = {}): LayoutDb {
  const db = createLayoutDb({
    file: path,
    defaultCards: options.defaultCards ?? (() => DEFAULT_ROWS),
    warn: options.warn,
  });
  opened.push(db);
  return db;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-home-layout-'));
});

afterEach(() => {
  for (const db of opened.splice(0)) db.dispose();
  rmSync(dir, { recursive: true, force: true });
});

describe('缺失', () => {
  it('读缺库只给默认视图且不建文件,写才建目录/文件并落 revision 1', async () => {
    const path = file('nested/home');
    const db = open(path);

    expect(await db.read()).toMatchObject({ revision: 0, persisted: false, status: 'ready' });
    expect((await db.read()).cards).toEqual(DEFAULT_ROWS);
    expect(existsSync(path)).toBe(false);

    expect(await db.write({ baseRevision: 0, cards: DEFAULT_ROWS })).toMatchObject({
      revision: 1,
      persisted: true,
      status: 'ready',
      cards: DEFAULT_ROWS,
    });
    expect(existsSync(path)).toBe(true);
    expect(await db.read()).toMatchObject({
      revision: 1,
      persisted: true,
      status: 'ready',
      cards: DEFAULT_ROWS,
    });
  });

  it('空库(还没有表)也算缺失;读不建表,写才建表', async () => {
    const path = file('empty');
    new DatabaseSync(path).close();

    const db = open(path);
    expect(await db.read()).toMatchObject({ revision: 0, persisted: false, status: 'ready' });

    const probe = new DatabaseSync(path);
    try {
      expect(probe.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()).toEqual([]);
    } finally {
      probe.close();
    }

    expect(await db.write({ baseRevision: 0, cards: DEFAULT_ROWS })).toMatchObject({ revision: 1 });
    const after = new DatabaseSync(path);
    try {
      expect(after.prepare("SELECT name FROM sqlite_master WHERE name = 'home_layout'").get())
        .toMatchObject({ name: 'home_layout' });
    } finally {
      after.close();
    }
  });
});

describe('revision CAS', () => {
  it('过期 baseRevision 被拒并保留最后一次成功布局', async () => {
    const path = file('stale');
    const db = open(path);
    await db.write({ baseRevision: 0, cards: DEFAULT_ROWS });

    const failure = db.write({ baseRevision: 0, cards: OTHER_ROWS });
    await expect(failure).rejects.toMatchObject({ code: 'stale-revision', revision: 1 });
    expect(await db.read()).toMatchObject({
      revision: 1,
      persisted: true,
      cards: DEFAULT_ROWS,
    });

    expect(await db.write({ baseRevision: 1, cards: OTHER_ROWS })).toMatchObject({
      revision: 2,
      cards: OTHER_ROWS,
    });
  });

  it('不带 baseRevision 的写是无条件提交(仍自增)', async () => {
    const db = open(file('unconditional'));
    expect(await db.write({ cards: DEFAULT_ROWS })).toMatchObject({ revision: 1 });
    expect(await db.write({ cards: OTHER_ROWS })).toMatchObject({ revision: 2, cards: OTHER_ROWS });
  });

  it('两个并发写恰好一个成功,另一个是 stale 输家', async () => {
    const db = open(file('concurrent'));
    await db.write({ baseRevision: 0, cards: DEFAULT_ROWS });

    const results = await Promise.allSettled([
      db.write({ baseRevision: 1, cards: OTHER_ROWS }),
      db.write({ baseRevision: 1, cards: DEFAULT_ROWS }),
    ]);
    expect(results.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);

    const rejected = results.find((one) => one.status === 'rejected');
    if (rejected?.status !== 'rejected') throw new Error('应当恰好有一个写被拒');
    expect(rejected.reason).toMatchObject({ code: 'stale-revision' });

    const snapshot = await db.read();
    expect(snapshot.revision).toBe(2);
    expect([DEFAULT_ROWS, OTHER_ROWS]).toContainEqual(snapshot.cards);
  });

  it('reset 带 baseRevision 时同样走 CAS', async () => {
    const db = open(file('reset-cas'));
    expect(await db.reset(0)).toMatchObject({ revision: 1, cards: DEFAULT_ROWS });
    await expect(db.reset(0)).rejects.toMatchObject({ code: 'stale-revision', revision: 1 });
    expect(await db.read()).toMatchObject({ revision: 1 });
    expect(await db.reset(1)).toMatchObject({ revision: 2, cards: DEFAULT_ROWS });
  });
});

describe('损坏', () => {
  it('坏文件读成 unavailable 且不覆盖,普通写不吞错,reset 改名保留后重建', async () => {
    const path = file('corrupt');
    writeFileSync(path, 'not sqlite');
    const db = open(path);

    const broken = await db.read();
    expect(broken).toMatchObject({ revision: 0, persisted: false, status: 'unavailable' });
    expect(broken.cards).toEqual(DEFAULT_ROWS);
    expect(typeof broken.detail).toBe('string');
    expect(readFileSync(path, 'utf8')).toBe('not sqlite');

    await expect(db.write({ baseRevision: 0, cards: DEFAULT_ROWS })).rejects.toThrow();
    expect(readFileSync(path, 'utf8')).toBe('not sqlite');

    expect(await db.reset()).toMatchObject({
      revision: 1,
      persisted: true,
      status: 'ready',
      cards: DEFAULT_ROWS,
    });
    const aside = readdirSync(dir).filter((name) => name.startsWith('corrupt.sqlite.corrupt-'));
    expect(aside).toHaveLength(1);
    expect(readFileSync(join(dir, aside[0] as string), 'utf8')).toBe('not sqlite');
    expect(await db.read()).toMatchObject({ revision: 1, cards: DEFAULT_ROWS });
  });

  it('合法库里的坏 JSON 读成 unavailable 且不覆盖原行,reset 直接重写', async () => {
    const path = file('bad-json');
    const first = open(path);
    await first.write({ baseRevision: 0, cards: DEFAULT_ROWS });
    first.dispose();

    const raw = new DatabaseSync(path);
    try {
      raw.exec("UPDATE home_layout SET cards = '{' WHERE board = 'discover'");
    } finally {
      raw.close();
    }

    const db = open(path);
    expect(await db.read()).toMatchObject({
      revision: 0,
      persisted: false,
      status: 'unavailable',
      cards: DEFAULT_ROWS,
    });
    const still = new DatabaseSync(path);
    try {
      expect(still.prepare("SELECT revision, cards FROM home_layout WHERE board = 'discover'").get())
        .toMatchObject({ revision: 1, cards: '{' });
    } finally {
      still.close();
    }

    expect(await db.reset()).toMatchObject({ revision: 2, status: 'ready', cards: DEFAULT_ROWS });
  });
});

describe('守则', () => {
  it('落的是 WAL 的按面分区表:一个面一行,board 是主键', async () => {
    const path = file('shape');
    const db = open(path);
    await db.write({ board: 'discover', baseRevision: 0, cards: DEFAULT_ROWS });
    await db.write({ board: 'hotboard', baseRevision: 0, cards: OTHER_ROWS });
    db.dispose();

    const raw = new DatabaseSync(path);
    try {
      expect(raw.prepare('PRAGMA journal_mode').get()).toMatchObject({ journal_mode: 'wal' });
      const columns = raw.prepare('PRAGMA table_info(home_layout)').all()
        .map((row) => String(row['name']));
      expect(columns).toEqual(['board', 'revision', 'cards', 'updated_at']);
      // 同一个面只能有一行(主键);写入走 upsert,不会长出第二行。
      expect(() => raw.prepare(
        "INSERT INTO home_layout (board, revision, cards, updated_at) VALUES ('discover', 9, '[]', 0)",
      ).run()).toThrow();
      const rows = raw.prepare('SELECT board, revision, cards FROM home_layout ORDER BY board').all();
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({ board: 'discover', revision: 1 });
      expect(JSON.parse(String(rows[0]?.['cards']))).toEqual(DEFAULT_ROWS);
      expect(rows[1]).toMatchObject({ board: 'hotboard', revision: 1 });
      expect(JSON.parse(String(rows[1]?.['cards']))).toEqual(OTHER_ROWS);
    } finally {
      raw.close();
    }
  });

  it('旧版单行库打开时原地迁移:旧行 = 发现页,热榜另起一份默认', async () => {
    const path = file('legacy');
    const raw = new DatabaseSync(path);
    try {
      raw.exec(`CREATE TABLE home_layout (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        revision INTEGER NOT NULL,
        cards TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`);
      raw.prepare('INSERT INTO home_layout (id, revision, cards, updated_at) VALUES (1, 7, ?, ?)')
        .run(JSON.stringify(DEFAULT_ROWS), Date.now());
    } finally {
      raw.close();
    }

    const db = open(path, { defaultCards: (board) => (board === 'hotboard' ? OTHER_ROWS : DEFAULT_ROWS) });
    expect(await db.read('discover')).toMatchObject({
      revision: 7,
      persisted: true,
      status: 'ready',
      cards: DEFAULT_ROWS,
    });
    // 热榜没有旧行:默认视图,不是把发现页的布局复制过去。
    expect(await db.read('hotboard')).toMatchObject({
      revision: 0,
      persisted: false,
      status: 'ready',
      cards: OTHER_ROWS,
    });
    db.dispose();

    const after = new DatabaseSync(path);
    try {
      const columns = after.prepare('PRAGMA table_info(home_layout)').all()
        .map((row) => String(row['name']));
      expect(columns).toEqual(['board', 'revision', 'cards', 'updated_at']);
      expect(after.prepare('SELECT board FROM home_layout').all()).toEqual([{ board: 'discover' }]);
    } finally {
      after.close();
    }
  });

  it('旧 { id } 行读取时直接迁移成 local + selected 并写回', async () => {
    const path = file('legacy-card-id');
    const first = open(path);
    await first.write({ cards: DEFAULT_ROWS });
    first.dispose();

    const raw = new DatabaseSync(path);
    raw.prepare("UPDATE home_layout SET cards = ? WHERE board = 'discover'")
      .run(JSON.stringify([{ id: 'eastmoney:hot-stocks', enabled: true, span: 2 }]));
    raw.close();

    const reopened = open(path);
    const snapshot = await reopened.read();
    expect(snapshot.cards).toEqual([{
      local: 'hot-stocks',
      selected: 'dsh-invest-home:hot-stocks',
      enabled: true,
      span: 2,
    }]);

    reopened.dispose();
    const again = new DatabaseSync(path);
    const stored = again.prepare("SELECT cards FROM home_layout WHERE board = 'discover'").get();
    again.close();
    expect(JSON.parse(String(stored?.['cards']))).toEqual(snapshot.cards);
  });

  it('收归首页的卡读取时换成新 owner；人气榜连 local 一起并进 hot', async () => {
    const path = file('moved-card-id');
    const first = open(path);
    await first.write({ cards: DEFAULT_ROWS });
    first.dispose();

    const raw = new DatabaseSync(path);
    raw.prepare("UPDATE home_layout SET cards = ? WHERE board = 'discover'")
      .run(JSON.stringify([
        { local: 'hot-stocks', selected: 'dsh-invest-provider-eastmoney:hot-stocks', enabled: true, span: 1 },
        { local: 'hot-rank', selected: 'dsh-invest-provider-eastmoney:hot-rank', enabled: true, span: 1 },
        { local: 'ma', selected: 'dsh-invest-provider-eastmoney:ma', enabled: true, span: 2 },
      ]));
    raw.close();

    const snapshot = await open(path).read();
    expect(snapshot.cards).toEqual([
      { local: 'hot-stocks', selected: 'dsh-invest-home:hot-stocks', enabled: true, span: 1 },
      { local: 'hot', selected: 'dsh-invest-home:hot', enabled: true, span: 1 },
      { local: 'ma', selected: 'dsh-invest-provider-eastmoney:ma', enabled: true, span: 2 },
    ]);
  });

  it('成功写与 reset 后才通知订阅者,listener 抛错被隔离,退订生效', async () => {
    const warn = vi.fn();
    const db = open(file('subscribe'), { warn });
    let heard = 0;
    const unsubscribe = db.subscribe(() => {
      heard += 1;
    });
    db.subscribe(() => {
      throw new Error('boom');
    });

    await db.write({ baseRevision: 0, cards: DEFAULT_ROWS });
    expect(heard).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);

    await expect(db.write({ baseRevision: 0, cards: DEFAULT_ROWS }))
      .rejects.toMatchObject({ code: 'stale-revision' });
    expect(heard).toBe(1);

    await db.reset();
    expect(heard).toBe(2);

    unsubscribe();
    await db.reset();
    expect(heard).toBe(2);
  });

  it('dispose 幂等,之后不再写也不通知', async () => {
    const db = open(file('dispose'));
    const listener = vi.fn();
    db.subscribe(listener);

    db.dispose();
    db.dispose();

    expect(listener).not.toHaveBeenCalled();
    await expect(db.write({ baseRevision: 0, cards: DEFAULT_ROWS })).rejects.toThrow();
    expect(existsSync(file('dispose'))).toBe(false);
  });
});
