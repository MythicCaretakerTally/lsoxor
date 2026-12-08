// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * dataset 帧快照的判据：缺库不造、写才建、往返带 stale、四个上限、坏库不升级。
 *
 * 缓存是可丢的加速层：读不到最多退回骨架，写不进去最多下一帧再丢。
 */

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DATASET_SNAPSHOT_MAX_ENTRY_BYTES,
  createDatasetSnapshotStore,
  type DatasetSnapshotStore,
} from '../../../../src/host/invest/datasets/snapshot-store.ts';

let dir = '';
const opened: DatasetSnapshotStore[] = [];

function file(name = 'datasets'): string {
  return join(dir, `${name}.sqlite`);
}

function open(path: string, options: {
  readonly now?: () => number;
  readonly maxEntries?: number;
  readonly maxEntryBytes?: number;
  readonly maxTotalBytes?: number;
  readonly maxAgeMs?: number;
  readonly flushMs?: number;
} = {}): DatasetSnapshotStore {
  const store = createDatasetSnapshotStore({
    file: path,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.maxEntries === undefined ? {} : { maxEntries: options.maxEntries }),
    ...(options.maxEntryBytes === undefined ? {} : { maxEntryBytes: options.maxEntryBytes }),
    ...(options.maxTotalBytes === undefined ? {} : { maxTotalBytes: options.maxTotalBytes }),
    ...(options.maxAgeMs === undefined ? {} : { maxAgeMs: options.maxAgeMs }),
    ...(options.flushMs === undefined ? {} : { flushMs: options.flushMs }),
  });
  opened.push(store);
  return store;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-invest-dataset-snapshot-'));
});

afterEach(() => {
  for (const store of opened.splice(0)) store.dispose();
  rmSync(dir, { recursive: true, force: true });
});

describe('dataset 快照落盘', () => {
  it('读不造库：文件不存在时读不到，也不创建', () => {
    const store = open(file());
    expect(store.get('x\0demo\0{}')).toBeUndefined();
    expect(existsSync(file())).toBe(false);
  });

  it('写才建库；回放的帧带 stale 并保留 source', () => {
    const store = open(file());
    store.put('w\0demo:rows\0{}', { data: { rows: [1, 2] }, asOf: 1_700_000_000_000, source: 'sina:a-share-movers' });
    store.flush();
    expect(existsSync(file())).toBe(true);
    const back = store.get('w\0demo:rows\0{}');
    expect(back).toEqual({
      data: { rows: [1, 2] },
      asOf: 1_700_000_000_000,
      stale: true,
      source: 'sina:a-share-movers',
    });
  });

  it('版本不符的帧当作没有', () => {
    const store = open(file());
    store.put('k', { data: { v: 1 }, asOf: 1 }, 2);
    store.flush();
    expect(store.get('k', 2)).toBeDefined();
    expect(store.get('k', 1)).toBeUndefined();
  });

  it('版本缺省按 1 往返', () => {
    const store = open(file());
    store.put('k', { data: { v: 1 }, asOf: 1 });
    store.flush();
    expect(store.get('k', 1)).toBeDefined();
  });

  it('旧库没有 version 列：读按未命中，写后补列', () => {
    const path = file('old');
    const old = new DatabaseSync(path);
    old.exec('CREATE TABLE dataset_snapshot (key TEXT PRIMARY KEY, payload TEXT NOT NULL, as_of INTEGER NOT NULL, saved_at INTEGER NOT NULL)');
    old.prepare('INSERT INTO dataset_snapshot (key, payload, as_of, saved_at) VALUES (?, ?, ?, ?)')
      .run('k', JSON.stringify({ data: { v: 1 }, asOf: 1 }), 1, 1_700_000_000_000);
    old.close();

    const store = open(path);
    expect(store.get('k', 1)).toBeUndefined();
    store.put('k', { data: { v: 2 }, asOf: 2 }, 1);
    store.flush();
    expect(store.get('k', 1)).toMatchObject({ data: { v: 2 } });
  });

  it('超过年龄上限的帧当作没有', () => {
    let at = 1_000_000;
    const store = open(file(), { now: () => at, maxAgeMs: 60_000 });
    store.put('k', { data: { v: 1 }, asOf: at });
    store.flush();
    at += 60_001;
    expect(store.get('k')).toBeUndefined();
  });

  it('单条超过字节上限的帧不写', () => {
    const store = open(file(), { maxEntryBytes: 64 });
    store.put('big', { data: { text: 'x'.repeat(200) }, asOf: 1 });
    store.flush();
    expect(store.get('big')).toBeUndefined();
  });

  it('条目数超过上限时淘汰最旧的', () => {
    let at = 1_000;
    const store = open(file(), { now: () => at, maxEntries: 2 });
    for (const key of ['a', 'b', 'c']) {
      at += 1;
      store.put(key, { data: { key }, asOf: at });
    }
    store.flush();
    expect(store.get('a')).toBeUndefined();
    expect(store.get('b')).toBeDefined();
    expect(store.get('c')).toBeDefined();
  });

  it('整表字节超过上限时淘汰最旧的', () => {
    let at = 1_000;
    const store = open(file(), { now: () => at, maxTotalBytes: 400 });
    for (const key of ['a', 'b', 'c']) {
      at += 1;
      store.put(key, { data: { text: 'x'.repeat(120) }, asOf: at });
    }
    store.flush();
    expect(store.get('a')).toBeUndefined();
    expect(store.get('c')).toBeDefined();
  });

  it('坏行只当作没有，不影响同一张表的其它行', () => {
    const store = open(file());
    store.put('good', { data: { v: 1 }, asOf: 1 });
    store.flush();
    store.dispose();
    const raw = new DatabaseSync(file());
    raw.prepare('INSERT INTO dataset_snapshot (key, payload, as_of, saved_at) VALUES (?, ?, ?, ?)')
      .run('bad', '{not json', 1, Date.now());
    raw.close();
    const reopened = open(file());
    expect(reopened.get('bad')).toBeUndefined();
    expect(reopened.get('good')).toEqual({ data: { v: 1 }, asOf: 1, stale: true });
  });

  it('大整数等不可序列化的载荷直接跳过', () => {
    const store = open(file());
    store.put('bad', { data: { n: 1n }, asOf: 1 });
    store.flush();
    expect(store.get('bad')).toBeUndefined();
  });

  it('dispose 幂等，且会把待写条目刷下去', () => {
    const path = file();
    const store = createDatasetSnapshotStore({ file: path, flushMs: 60_000 });
    store.put('k', { data: { v: 1 }, asOf: 1 });
    store.dispose();
    store.dispose();
    const reopened = open(path);
    expect(reopened.get('k')?.data).toEqual({ v: 1 });
  });

  it('载荷上限与 dataset 单份上限同量级', () => {
    expect(DATASET_SNAPSHOT_MAX_ENTRY_BYTES).toBeGreaterThanOrEqual(64 * 1024);
  });
});
