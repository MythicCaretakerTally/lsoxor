// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFileStore, listDirsOrEmpty, type FileStore } from '../../../src/host/trading/file-store.ts';

let root = '';
let store: FileStore;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-file-store-'));
  store = createFileStore({ root });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('FileStore', () => {
  it('appends JSONL, creates parents, and reads it back', async () => {
    await store.append('sessions/main/a/events.jsonl', '{"seq":1}\n');
    await store.append('sessions/main/a/events.jsonl', '{"seq":2}\n');
    await expect(store.readText('sessions/main/a/events.jsonl')).resolves.toBe('{"seq":1}\n{"seq":2}\n');
  });

  it('replaces a snapshot atomically without leaving temp files', async () => {
    await store.replace('checkpoint.json', '{"status":"created"}\n');
    await store.replace('checkpoint.json', '{"status":"running"}\n');
    await expect(store.readText('checkpoint.json')).resolves.toBe('{"status":"running"}\n');
    expect((await store.list('.')).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('lists and removes files', async () => {
    await store.append('a/one.jsonl', '1\n');
    await store.append('a/two.jsonl', '2\n');
    expect((await store.list('a')).sort()).toEqual(['one.jsonl', 'two.jsonl']);
    await store.remove('a/one.jsonl');
    await expect(store.readText('a/one.jsonl')).rejects.toThrow();
  });

  it('lists subdirectories', async () => {
    await store.append('sessions/main/a/events.jsonl', '');
    await store.append('sessions/lab/b/events.jsonl', '');
    expect((await store.dirs('sessions')).sort()).toEqual(['lab', 'main']);
  });

  it('rejects traversal and absolute paths', async () => {
    await expect(store.append('../escape.jsonl', 'x')).rejects.toThrow('path escapes file store root');
    await expect(store.append('/etc/passwd', 'x')).rejects.toThrow('path escapes file store root');
    await expect(store.stat('../escape.jsonl')).rejects.toThrow('path escapes file store root');
  });

  it('stats a file for byte size and real mtime', async () => {
    await store.append('a.bin', new Uint8Array([1, 2, 3]));
    const info = await store.stat('a.bin');
    expect(info.size).toBe(3);
    // mtime 是文件系统的事实,不是调用时刻的 now()。
    expect(info.mtimeMs).toBeGreaterThan(0);
  });

  it('cleans the temp file when replace fails', async () => {
    await mkdir(join(root, 'target'), { recursive: true });
    await expect(store.replace('target', 'x')).rejects.toThrow();
    expect((await store.list('.')).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('returns bytes for read', async () => {
    await store.append('a.bin', new Uint8Array([1, 2, 3]));
    await expect(store.read('a.bin')).resolves.toEqual(new Uint8Array([1, 2, 3]));
  });
});

describe('listDirsOrEmpty', () => {
  it('returns the sub-directories and treats a missing directory as empty', async () => {
    await mkdir(join(root, 'strategies', 'main', 'sessions', 'r1'), { recursive: true });
    await mkdir(join(root, 'strategies', 'main', 'sessions', 'r2'), { recursive: true });
    await store.append('strategies/main/sessions/not-a-dir.json', '{}\n');
    expect(await listDirsOrEmpty(store, 'strategies/main/sessions')).toEqual(['r1', 'r2']);
    await expect(listDirsOrEmpty(store, 'nowhere')).resolves.toEqual([]);
  });

  it('rethrows a real filesystem failure instead of calling it an empty directory', async () => {
    // 把 strategies 换成一个普通文件:readdir 得到 ENOTDIR,那不是「没有目录」。
    await store.append('strategies', 'not a directory\n');
    await expect(listDirsOrEmpty(store, 'strategies')).rejects.toMatchObject({ code: 'ENOTDIR' });
  });
});
