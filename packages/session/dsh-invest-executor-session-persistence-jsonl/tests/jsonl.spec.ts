import { existsSync } from 'node:fs';
import { appendFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import {
  parseExecutorSessionHeader,
  type ExecutorEvent,
  type ExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';
import type { ExecutorSessionWarning } from '../src/types.ts';
import { createJsonlExecutorSessionPersistence } from '../src/jsonl.ts';
import { sessionDirectory, sessionFile } from '../src/paths.ts';

const ev = (seq: number): ExecutorEvent => ({
  v: 2,
  seq,
  at: 1762596180000 + seq,
  type: 'session/started',
  data: {},
});

function header(sessionId = 'exs_1', createdAt = 1762596180000): ExecutorSessionHeader {
  return parseExecutorSessionHeader({
    v: 4,
    kind: 'header',
    sessionId,
    seq: 0,
    createdAt,
    by: 'human:lxy',
    timezone: 'Asia/Shanghai',
    restore: 'auto',
    agents: ['a1'],
    accounts: [{
      executorId: 'paper:binance:spot',
      pluginId: 'binance',
      kind: 'spot',
      mode: 'paper',
      venue: 'binance',
      accountId: 'acc-1',
      accountRef: 'vault:binance-paper-01',
      instruments: [{ venue: 'binance', ticker: 'BTC/USDT' }],
    }],
    policies: {},
    generation: 1,
  });
}

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function setup(onWarning?: (warning: ExecutorSessionWarning) => void) {
  const root = await mkdtemp(join(tmpdir(), 'executor-jsonl-'));
  roots.push(root);
  const persistence = createJsonlExecutorSessionPersistence({
    root,
    ...(onWarning === undefined ? {} : { onWarning }),
  });
  const fileOf = (sessionId: string): string => sessionFile(sessionDirectory(root, sessionId));
  return { root, persistence, fileOf };
}

function lines(text: string): string[] {
  return text.trimEnd().split('\n');
}

test('create writes nothing; the first append materializes header-first', async () => {
  const { persistence, fileOf } = await setup();
  const writer = await persistence.create(header('exs_1'));
  const file = fileOf('exs_1');
  expect(existsSync(file)).toBe(false);

  await writer.append([ev(1), ev(2)]);
  expect(existsSync(file)).toBe(true);
  const raw = await readFile(file, 'utf8');
  expect(raw.endsWith('\n')).toBe(true);
  const written = lines(raw);
  expect(written).toHaveLength(3);
  expect(JSON.parse(written[0]!)).toMatchObject({ v: 4, kind: 'header', sessionId: 'exs_1', seq: 0 });
  expect(written.slice(1).map((line) => JSON.parse(line))).toMatchObject([
    { v: 2, seq: 1, type: 'session/started' },
    { v: 2, seq: 2, type: 'session/started' },
  ]);

  expect((await persistence.read('exs_1')).map((event) => event.seq)).toEqual([1, 2]);
  expect(await persistence.readHeader!('exs_1')).toEqual(header('exs_1'));
  await writer.close();
});

test('根目录本身是一个会话（全局实盘）时也能列出、读回', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'executor-jsonl-'));
  roots.push(parent);
  const root = join(parent, 'live');
  await mkdir(root);
  const persistence = createJsonlExecutorSessionPersistence({ root });
  const writer = await persistence.create(header('live'));
  await writer.flush();
  expect(await persistence.list()).toEqual([{ sessionId: 'live', createdAt: 1762596180000, lastSeq: 0, state: 'created', agents: ['a1'] }]);
  // 文件就在 root，不再多一层 live/。
  expect(sessionDirectory(root, 'live')).toBe(resolve(root));
  await writer.close();
});

test('flush materializes a header-only session, and open appends to the same file', async () => {
  const { persistence, fileOf } = await setup();
  const writer = await persistence.create(header('exs_2', 7));
  await writer.flush();
  expect(lines(await readFile(fileOf('exs_2'), 'utf8'))).toHaveLength(1);
  expect(await persistence.read('exs_2')).toEqual([]);
  expect(await persistence.list()).toEqual([{ sessionId: 'exs_2', createdAt: 7, lastSeq: 0, state: 'created', agents: ['a1'] }]);
  await writer.close();

  const reopened = await persistence.open('exs_2');
  await reopened.append([ev(1)]);
  expect((await persistence.read('exs_2')).map((event) => event.seq)).toEqual([1]);
  expect(await persistence.list()).toEqual([{ sessionId: 'exs_2', createdAt: 7, lastSeq: 1, state: 'running', agents: ['a1'], updatedAt: 1762596180001 }]);
  await reopened.close();
});

test('append rejects a gap before writing it and a later contiguous batch succeeds', async () => {
  const { persistence } = await setup();
  const writer = await persistence.create(header('exs_3'));
  await writer.append([ev(1)]);
  await expect(writer.append([ev(3)])).rejects.toMatchObject({ code: 'duplicate' });
  expect((await persistence.read('exs_3')).map((event) => event.seq)).toEqual([1]);
  await writer.append([ev(2)]);
  expect((await persistence.read('exs_3')).map((event) => event.seq)).toEqual([1, 2]);
  await writer.close();
});

test('append refuses an older-shaped event and leaves the log untouched', async () => {
  const { persistence, fileOf } = await setup();
  const writer = await persistence.create(header('exs_4'));
  await expect(writer.append([{ seq: 1, time: 1, type: 'session/created', data: {} } as unknown as ExecutorEvent]))
    .rejects.toThrow('invalid-envelope');
  expect(existsSync(fileOf('exs_4'))).toBe(false);
  await writer.append([ev(1)]);
  expect((await persistence.read('exs_4')).map((event) => event.seq)).toEqual([1]);
  await writer.close();
});

test('close is idempotent, rejects later writes, and releases the lock', async () => {
  const { persistence } = await setup();
  const writer = await persistence.create(header('exs_5'));
  await writer.append([ev(1)]);
  await writer.close();
  await writer.close();
  await expect(writer.append([ev(2)])).rejects.toMatchObject({ code: 'closed' });
  await expect(writer.flush()).rejects.toMatchObject({ code: 'closed' });

  const reopened = await persistence.open('exs_5');
  await reopened.close();
});

test('create rejects a duplicate and open rejects a missing session', async () => {
  const { persistence } = await setup();
  const writer = await persistence.create(header('exs_6'));
  await writer.append([ev(1)]);
  await expect(persistence.create(header('exs_6'))).rejects.toMatchObject({ code: 'duplicate' });
  await expect(persistence.open('missing')).rejects.toMatchObject({ code: 'not-found' });
  await expect(persistence.read('missing')).rejects.toMatchObject({ code: 'not-found' });
  expect(await persistence.readHeader!('missing')).toBeUndefined();
  await writer.close();
});

test('list skips an unreadable session and keeps the rest', async () => {
  const warnings: ExecutorSessionWarning[] = [];
  const { root, persistence } = await setup((warning) => { warnings.push(warning); });
  const broken = sessionDirectory(root, 'exs_broken');
  await rm(broken, { recursive: true, force: true });
  await mkdir(broken, { recursive: true });
  await appendFile(sessionFile(broken), '{"v":2,"kind":"header","sessionId":"exs_broken","seq":0}\n');
  const writer = await persistence.create(header('exs_7'));
  await writer.append([ev(1), ev(2)]);
  await writer.close();

  expect(await persistence.list()).toEqual([{ sessionId: 'exs_7', createdAt: 1762596180000, lastSeq: 2, state: 'running', agents: ['a1'], updatedAt: 1762596180002 }]);
  expect(warnings.map((warning) => warning.code)).toEqual(['unreadable-session']);
});

test('a torn tail is dropped on read and truncated on open', async () => {
  const warnings: ExecutorSessionWarning[] = [];
  const { persistence, fileOf } = await setup((warning) => { warnings.push(warning); });
  const writer = await persistence.create(header('exs_8'));
  await writer.append([ev(1), ev(2)]);
  await writer.close();

  const file = fileOf('exs_8');
  await appendFile(file, '{"v":2,"seq":3');
  expect((await persistence.read('exs_8')).map((event) => event.seq)).toEqual([1, 2]);
  expect(warnings).toContainEqual({ code: 'torn-tail', file });

  const reopened = await persistence.open('exs_8');
  // 截断之后先补一条 log/repaired，再接受新的写入。
  const repaired = await persistence.read('exs_8');
  expect(repaired.at(-1)).toMatchObject({ type: 'log/repaired', data: { truncatedToSeq: 2 } });
  await reopened.append([ev(4)]);
  await reopened.close();
  expect(lines(await readFile(file, 'utf8'))).toHaveLength(5);
  expect((await persistence.read('exs_8')).map((event) => event.seq)).toEqual([1, 2, 3, 4]);
  expect(await persistence.list()).toEqual([{ sessionId: 'exs_8', createdAt: 1762596180000, lastSeq: 4, state: 'running', agents: ['a1'], updatedAt: 1762596180004 }]);
});

test('an id that cannot become a path segment rejects as io', async () => {
  const { persistence } = await setup();
  await expect(persistence.create(header('a/b'))).rejects.toMatchObject({ code: 'io' });
  expect(await persistence.list()).toEqual([]);
});

test('list scans the root and skips unmaterialized sessions', async () => {
  const { persistence } = await setup();
  const writer = await persistence.create(header('exs_9'));
  await writer.close();
  expect(await persistence.list()).toEqual([]);
});


