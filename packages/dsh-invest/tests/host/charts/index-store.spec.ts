/**
 * `charts/index.json` 的读写。
 *
 * 索引是**可重建的投影**（每个 agent session 开着哪些 tab、当前是哪个），所以它
 * 刻意与 `chart.json` 不同：坏了就当没有、不建 `.bak`、不设 CAS。这几条正是本文件
 * 要钉住的不对称。文件内按 agent session 分桶，空串桶是无会话的兜底。
 * @module tests/host/charts/index-store
 */

import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  EMPTY_INDEX,
  parseIndex,
  parseIndexFile,
  readIndex,
  readIndexFile,
  updateIndexFile,
  writeIndex,
} from '../../../src/host/charts/index-store.ts';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dsh-invest-index-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('parseIndex（旧版单会话形状）', () => {
  test('合法输入原样保留', () => {
    expect(parseIndex({ schemaVersion: 1, open: ['btc', 'eth'], active: 'eth' }))
      .toEqual({ schemaVersion: 1, open: ['btc', 'eth'], active: 'eth' });
  });

  test('open 过滤非法 slug 并去重，保持顺序', () => {
    expect(parseIndex({ schemaVersion: 1, open: ['btc', 'btc', '../x', 'active', 'eth'], active: 'btc' }))
      .toEqual({ schemaVersion: 1, open: ['btc', 'eth'], active: 'btc' });
  });

  test('active 不在 open 里 → null', () => {
    expect(parseIndex({ schemaVersion: 1, open: ['btc'], active: 'nope' }))
      .toEqual({ schemaVersion: 1, open: ['btc'], active: null });
  });

  test('版本不认识 / 不是对象 / open 不是数组 → undefined', () => {
    expect(parseIndex({ schemaVersion: 2, sessions: {} })).toBeUndefined();
    expect(parseIndex('nope')).toBeUndefined();
    expect(parseIndex({ schemaVersion: 1, open: 'btc', active: null })).toBeUndefined();
  });
});

describe('parseIndexFile', () => {
  test('旧版文件读成无会话的兜底桶', () => {
    expect(parseIndexFile({ schemaVersion: 1, open: ['btc'], active: 'btc' })).toEqual({
      schemaVersion: 2,
      sessions: { '': { open: ['btc'], active: 'btc' } },
    });
  });

  test('新版文件按会话保留各自的桶，并逐桶清洗', () => {
    expect(parseIndexFile({
      schemaVersion: 2,
      sessions: {
        'session-a': { open: ['btc', 'btc'], active: 'nope' },
        'session-b': { open: ['eth', '../x'], active: 'eth' },
      },
    })).toEqual({
      schemaVersion: 2,
      sessions: {
        'session-a': { open: ['btc'], active: null },
        'session-b': { open: ['eth'], active: 'eth' },
      },
    });
  });

  test('一个坏桶只丢那个会话，别的会话仍然可用', () => {
    expect(parseIndexFile({
      schemaVersion: 2,
      sessions: { 'session-a': { open: 'btc' }, 'session-b': { open: ['eth'], active: 'eth' } },
    })).toEqual({ schemaVersion: 2, sessions: { 'session-b': { open: ['eth'], active: 'eth' } } });
  });

  test('版本不认识 / 不是对象 / sessions 不是对象 → undefined', () => {
    expect(parseIndexFile({ schemaVersion: 3, sessions: {} })).toBeUndefined();
    expect(parseIndexFile({ schemaVersion: 2, sessions: [] })).toBeUndefined();
    expect(parseIndexFile('nope')).toBeUndefined();
  });
});

describe('readIndex', () => {
  test('文件不存在 → undefined（调用方要能区分「第一次」）', async () => {
    expect(await readIndex(join(dir, 'charts', 'index.json'))).toBeUndefined();
  });

  test('坏 JSON → undefined', async () => {
    const file = join(dir, 'index.json');
    await writeFile(file, '{');
    expect(await readIndex(file)).toBeUndefined();
  });

  test('版本不对 → undefined', async () => {
    const file = join(dir, 'index.json');
    await writeFile(file, JSON.stringify({ schemaVersion: 9, sessions: {} }));
    expect(await readIndex(file)).toBeUndefined();
  });

  test('按 agent session 读各自的桶；没有桶的会话不继承兜底桶', async () => {
    const file = join(dir, 'index.json');
    await writeFile(file, JSON.stringify({
      schemaVersion: 2,
      sessions: {
        '': { open: ['legacy'], active: 'legacy' },
        'session-a': { open: ['btc'], active: 'btc' },
      },
    }));
    expect(await readIndex(file, 'session-a')).toEqual({ schemaVersion: 1, open: ['btc'], active: 'btc' });
    // 没有会话读兜底桶。
    expect(await readIndex(file)).toEqual({ schemaVersion: 1, open: ['legacy'], active: 'legacy' });
    // 有会话但没有自己的桶：当没有记录，不能读兜底桶（那会把别的会话的 tab 带过来）。
    expect(await readIndex(file, 'session-b')).toBeUndefined();
  });
});

describe('writeIndex', () => {
  test('写某个会话 → 只多出那个桶，别的桶原样保留', async () => {
    const file = join(dir, 'charts', 'index.json');
    await writeIndex(file, { schemaVersion: 1, open: ['legacy'], active: 'legacy' });
    await writeIndex(file, { schemaVersion: 1, open: ['btc'], active: 'btc' }, 'session-a');
    await writeIndex(file, { schemaVersion: 1, open: ['eth'], active: 'eth' }, 'session-b');
    expect(await readIndexFile(file)).toEqual({
      schemaVersion: 2,
      sessions: {
        '': { open: ['legacy'], active: 'legacy' },
        'session-a': { open: ['btc'], active: 'btc' },
        'session-b': { open: ['eth'], active: 'eth' },
      },
    });
    expect((await readdir(join(dir, 'charts'))).filter((name) => name.includes('.tmp'))).toEqual([]);
  });

  test('父目录不存在也能写（第一次用这个工作区）', async () => {
    const file = join(dir, 'deep', 'nested', 'index.json');
    await writeIndex(file, { ...EMPTY_INDEX, open: ['a'], active: 'a' });
    expect(await readIndex(file)).toEqual({ schemaVersion: 1, open: ['a'], active: 'a' });
  });

  test('覆盖写同一个会话：旧内容不残留', async () => {
    const file = join(dir, 'index.json');
    await writeIndex(file, { schemaVersion: 1, open: ['a', 'b'], active: 'b' }, 'session-a');
    await writeIndex(file, { schemaVersion: 1, open: ['a'], active: 'a' }, 'session-a');
    expect(await readIndex(file, 'session-a')).toEqual({ schemaVersion: 1, open: ['a'], active: 'a' });
  });

  test('两个会话并发写：读-改-写按文件串行，两个桶都在', async () => {
    const file = join(dir, 'index.json');
    await Promise.all([
      writeIndex(file, { schemaVersion: 1, open: ['a'], active: 'a' }, 'session-a'),
      writeIndex(file, { schemaVersion: 1, open: ['b'], active: 'b' }, 'session-b'),
    ]);
    expect(await readIndex(file, 'session-a')).toEqual({ schemaVersion: 1, open: ['a'], active: 'a' });
    expect(await readIndex(file, 'session-b')).toEqual({ schemaVersion: 1, open: ['b'], active: 'b' });
  });
});

describe('updateIndexFile', () => {
  test('更新函数看到最新文件，不会用旧快照覆盖别人刚写的桶', async () => {
    const file = join(dir, 'index.json');
    await writeIndex(file, { schemaVersion: 1, open: ['a'], active: 'a' }, 'session-a');
    await updateIndexFile(file, (current) => ({
      schemaVersion: 2,
      sessions: { ...current.sessions, 'session-b': { open: ['b'], active: 'b' } },
    }));
    expect(await readIndex(file, 'session-a')).toEqual({ schemaVersion: 1, open: ['a'], active: 'a' });
    expect(await readIndex(file, 'session-b')).toEqual({ schemaVersion: 1, open: ['b'], active: 'b' });
  });

  test('写入的是分桶文件形状', async () => {
    const file = join(dir, 'index.json');
    await writeIndex(file, { schemaVersion: 1, open: ['a'], active: 'a' }, 'session-a');
    const raw = JSON.parse(await readFile(file, 'utf8')) as { schemaVersion: number; sessions: unknown };
    expect(raw.schemaVersion).toBe(2);
    expect(raw.sessions).toEqual({ 'session-a': { open: ['a'], active: 'a' } });
  });
});

describe('writeIndex 的失败路径', () => {
  test('rename 失败：抛出，并把临时文件清掉', async () => {
    const file = join(dir, 'charts', 'index.json');
    // 目标位置被一个目录占着：rename 一定失败。
    await mkdir(file, { recursive: true });
    await expect(writeIndex(file, { schemaVersion: 1, open: [], active: null })).rejects.toThrow();
    const leftovers = (await readdir(join(dir, 'charts'))).filter((name) => name.includes('.tmp'));
    expect(leftovers).toEqual([]);
  });
});
