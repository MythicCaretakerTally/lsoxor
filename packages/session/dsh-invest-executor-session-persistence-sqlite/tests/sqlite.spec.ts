import { access, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, test } from 'vitest';
import { sampleHeader, describeExecutorSessionPersistenceContract } from 'dsh-invest-executor-session-persistence/testing';
import { createSqliteExecutorSessionPersistence } from '../src/index.ts';

const roots: string[] = [];

async function root(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-executor-sqlite-'));
  roots.push(directory);
  return directory;
}

async function sessionDatabase(directory: string, sessionId: string): Promise<string> {
  const file = join(directory, sessionId, 'session.sqlite');
  expect((await stat(file)).isFile()).toBe(true);
  return file;
}

function inspect(file: string, work: (database: DatabaseSync) => void): void {
  const database = new DatabaseSync(file, { readOnly: true });
  try {
    work(database);
  } finally {
    database.close();
  }
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describeExecutorSessionPersistenceContract({
  label: 'sqlite',
  async setup() {
    const directory = await root();
    return {
      persistence: createSqliteExecutorSessionPersistence({ root: directory }),
      dispose: async () => undefined,
    };
  },
});

describe('sqlite executor session storage', () => {
  test('writes one database inside each session directory', async () => {
    const directory = await root();
    const persistence = createSqliteExecutorSessionPersistence({ root: directory });
    const writer = await persistence.create(sampleHeader('exs_one'));
    await writer.append([
      { v: 2, seq: 1, at: 10, type: 'session/created', data: { by: 'human' } },
      { v: 2, seq: 2, at: 11, type: 'session/started', data: { by: 'human' } },
    ]);
    const file = await sessionDatabase(directory, 'exs_one');
    await expect(access(join(directory, 'sessions.sqlite'))).rejects.toThrow();
    await writer.close();

    // 重复检测在拿锁之后；失败必须把锁还回去，下一次 open 才走得通。
    await expect(persistence.create(sampleHeader('exs_one'))).rejects.toMatchObject({ code: 'duplicate' });
    const reopened = await persistence.open('exs_one');
    await reopened.append([{ v: 2, seq: 3, at: 12, type: 'session/started', data: { by: 'human' } }]);
    await reopened.close();

    inspect(file, (database) => {
      expect(database.prepare('SELECT session_id, last_seq, state FROM session').all()).toEqual([
        { session_id: 'exs_one', last_seq: 3, state: 'running' },
      ]);
      expect(database.prepare('SELECT COUNT(*) AS events FROM event').get()).toEqual({ events: 3 });
    });
    expect((await persistence.read('exs_one')).map((event) => event.seq)).toEqual([1, 2, 3]);
    expect(await persistence.stat('exs_one')).toMatchObject({ lastSeq: 3, state: 'running' });
  });

  test('keeps two sessions in physically separate databases and lists both', async () => {
    const directory = await root();
    const persistence = createSqliteExecutorSessionPersistence({ root: directory });
    const first = await persistence.create(sampleHeader('exs_a', 1_000));
    await first.append([{ v: 2, seq: 1, at: 1_001, type: 'session/started', data: {} }]);
    await first.close();
    const second = await persistence.create(sampleHeader('exs_b', 2_000));
    await second.append([{ v: 2, seq: 1, at: 2_001, type: 'session/started', data: {} }]);
    await second.close();

    const firstFile = await sessionDatabase(directory, 'exs_a');
    const secondFile = await sessionDatabase(directory, 'exs_b');
    expect(firstFile).not.toBe(secondFile);
    inspect(firstFile, (database) => {
      expect(database.prepare('SELECT session_id FROM session').all()).toEqual([{ session_id: 'exs_a' }]);
    });
    inspect(secondFile, (database) => {
      expect(database.prepare('SELECT session_id FROM session').all()).toEqual([{ session_id: 'exs_b' }]);
    });

    const summaries = await persistence.list();
    expect(summaries.map((summary) => summary.sessionId)).toEqual(['exs_a', 'exs_b']);
    expect(summaries.map((summary) => summary.lastSeq)).toEqual([1, 1]);
  });

  test('treats the root itself as the session directory when its name is the id', async () => {
    const directory = await root();
    const liveRoot = join(directory, 'live');
    await mkdir(liveRoot, { recursive: true });
    const persistence = createSqliteExecutorSessionPersistence({ root: liveRoot });
    const writer = await persistence.create(sampleHeader('live'));
    await writer.append([{ v: 2, seq: 1, at: 1, type: 'session/started', data: {} }]);
    await writer.close();

    await expect(access(join(liveRoot, 'session.sqlite'))).resolves.toBeUndefined();
    const summaries = await persistence.list();
    expect(summaries.map((summary) => summary.sessionId)).toEqual(['live']);
    expect((await persistence.read('live')).map((event) => event.seq)).toEqual([1]);
  });

  test('imports an existing JSONL session once', async () => {
    const directory = await root();
    const header = sampleHeader('exs_legacy');
    await mkdir(join(directory, 'exs_legacy'), { recursive: true });
    const events = [
      { v: 2, seq: 1, at: 10, type: 'session/created', data: { by: 'human' } },
      { v: 2, seq: 2, at: 11, type: 'session/started', data: { by: 'human' } },
    ];
    await writeFile(
      join(directory, 'exs_legacy', 'session.jsonl'),
      `${JSON.stringify(header)}\n${events.map((event) => JSON.stringify(event)).join('\n')}\n`,
      'utf8',
    );
    const persistence = createSqliteExecutorSessionPersistence({ root: directory });
    const summaries = await persistence.list();
    expect(summaries.map((summary) => summary.sessionId)).toEqual(['exs_legacy']);
    expect(summaries[0]?.state).toBe('running');
    expect((await persistence.read('exs_legacy')).map((event) => event.seq)).toEqual([1, 2]);
    await sessionDatabase(directory, 'exs_legacy');
    await expect(access(join(directory, 'exs_legacy', 'session.jsonl'))).resolves.toBeUndefined();

    const second = createSqliteExecutorSessionPersistence({ root: directory });
    expect((await second.list()).map((summary) => summary.sessionId)).toEqual(['exs_legacy']);
  });

  test('migrates a legacy shared sessions.sqlite exactly once and leaves it in place', async () => {
    const directory = await root();
    const legacyFile = join(directory, 'sessions.sqlite');
    const legacy = new DatabaseSync(legacyFile);
    legacy.exec(`
      CREATE TABLE session(
        session_id TEXT PRIMARY KEY,
        header TEXT NOT NULL,
        purpose TEXT,
        strategy_id TEXT,
        created_at INTEGER NOT NULL,
        last_seq INTEGER NOT NULL,
        state TEXT NOT NULL,
        title TEXT,
        agents TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER
      );
      CREATE TABLE event(
        session_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        at INTEGER NOT NULL,
        type TEXT NOT NULL,
        body TEXT NOT NULL,
        PRIMARY KEY(session_id, seq)
      );
      CREATE TABLE checkpoint(
        session_id TEXT NOT NULL,
        as_of_seq INTEGER NOT NULL,
        kind TEXT NOT NULL,
        state_version INTEGER NOT NULL,
        header_digest TEXT NOT NULL,
        snapshot TEXT NOT NULL,
        chat_baseline TEXT,
        PRIMARY KEY(session_id, as_of_seq)
      );
      CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      PRAGMA user_version = 2;
    `);
    const headerA = sampleHeader('exs_old_a', 100);
    const headerB = sampleHeader('exs_old_b', 200);
    const eventsA = [
      { v: 2, seq: 1, at: 110, type: 'session/created', data: { by: 'human' } },
      { v: 2, seq: 2, at: 120, type: 'session/started', data: { by: 'human' } },
      { v: 2, seq: 3, at: 130, type: 'title/title', data: { title: 'Alpha' } },
    ];
    const eventsB = [
      { v: 2, seq: 1, at: 210, type: 'session/created', data: { by: 'human' } },
    ];
    const insert = legacy.prepare(
      'INSERT INTO session(session_id, header, purpose, strategy_id, created_at, last_seq, state, title, agents, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    insert.run('exs_old_a', JSON.stringify(headerA), null, null, 100, 3, 'running', 'Alpha', '[]', 130);
    insert.run('exs_old_b', JSON.stringify(headerB), null, null, 200, 1, 'created', null, '[]', null);
    const insertEvent = legacy.prepare('INSERT INTO event(session_id, seq, at, type, body) VALUES (?, ?, ?, ?, ?)');
    for (const event of eventsA) insertEvent.run('exs_old_a', event.seq, event.at, event.type, JSON.stringify(event));
    for (const event of eventsB) insertEvent.run('exs_old_b', event.seq, event.at, event.type, JSON.stringify(event));
    legacy
      .prepare('INSERT INTO checkpoint(session_id, as_of_seq, kind, state_version, header_digest, snapshot, chat_baseline) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('exs_old_a', 3, 'full', 1, 'sha256:x', JSON.stringify({ asOfSeq: 3 }), null);
    legacy.close();
    const legacyBytes = await readFile(legacyFile);

    const persistence = createSqliteExecutorSessionPersistence({ root: directory });
    const summaries = await persistence.list();
    expect(summaries.map((summary) => summary.sessionId)).toEqual(['exs_old_a', 'exs_old_b']);
    expect(summaries[0]).toMatchObject({ lastSeq: 3, state: 'running', title: 'Alpha', updatedAt: 130 });
    expect((await persistence.read('exs_old_a')).map((event) => event.seq)).toEqual([1, 2, 3]);
    expect((await persistence.readCheckpoint('exs_old_a'))?.snapshot).toEqual({ asOfSeq: 3 });

    await sessionDatabase(directory, 'exs_old_a');
    await sessionDatabase(directory, 'exs_old_b');
    await expect(access(legacyFile)).resolves.toBeUndefined();
    await expect(access(join(directory, 'sessions.sqlite.migrated'))).resolves.toBeUndefined();
    expect((await readFile(legacyFile)).equals(legacyBytes)).toBe(true);

    // 迁移只做一次：迁移后追加的事件不会被旧库重新盖掉。
    const writer = await persistence.open('exs_old_a');
    await writer.append([{ v: 2, seq: 4, at: 140, type: 'session/started', data: { by: 'human' } }]);
    await writer.close();
    const second = createSqliteExecutorSessionPersistence({ root: directory });
    const after = await second.list();
    expect(after.map((summary) => [summary.sessionId, summary.lastSeq])).toEqual([
      ['exs_old_a', 4],
      ['exs_old_b', 1],
    ]);
    expect((await second.read('exs_old_a')).map((event) => event.seq)).toEqual([1, 2, 3, 4]);
  });

  test('reads a bounded window without loading the whole log', async () => {
    const directory = await root();
    const persistence = createSqliteExecutorSessionPersistence({ root: directory });
    const writer = await persistence.create(sampleHeader('exs_window'));
    for (let seq = 1; seq <= 10; seq += 1) {
      await writer.append([{
        v: 2, seq, at: seq, type: 'session/started', data: { by: 'human' },
      }]);
    }
    expect((await persistence.read('exs_window', { fromSeq: 4, toSeq: 6 })).map((event) => event.seq)).toEqual([4, 5, 6]);
    expect((await persistence.read('exs_window', { limit: 3 })).map((event) => event.seq)).toEqual([1, 2, 3]);
    expect(await persistence.stat('exs_window')).toMatchObject({ lastSeq: 10, state: 'running' });
    await writer.close();
  });
});
