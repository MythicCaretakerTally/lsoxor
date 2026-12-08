// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 提交的 revision CAS 与串行化。
 *
 * 这里钉的是**并发下的正确性**,不是"接口能跑":两个页面同时拖动图表时,后到的那次
 * 提交必须被告知"你手上的 revision 过期了",而不是把先到的那次覆盖掉。覆盖的代价是
 * 用户 A 画的线消失,而 A 会以为保存成功了。
 *
 * 不自动重试、不自动合并也是有意的:重放一次已经基于旧文档算出来的 patch,等于把
 * 旧值写成新值。调用方应该重读、再决定。
 * @module tests/host/document/cas
 */

import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createDocumentStore } from '../../../src/host/document/store.ts';
import { DEFAULT_CHART_DOCUMENT, type ChartDocument } from '../../../src/shared/document.ts';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dsh-invest-cas-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** 工作区里的权威文件路径(父目录先不存在)。 */
function chartFile(): string {
  return join(dir, '.dsh', 'invest', 'chart.json');
}

/** 备份文件。 */
function backupFile(): string {
  return `${chartFile()}.bak`;
}

/** 读成 JSON。 */
async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

/** 是否存在。 */
async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** 铺一份指定 revision 的文件。 */
async function seed(doc: ChartDocument): Promise<void> {
  await mkdir(join(dir, '.dsh', 'invest'), { recursive: true });
  await writeFile(chartFile(), `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
}

describe('并发', () => {
  test('两个 commit(patch, 0):恰好一个成功、一个 stale-revision', async () => {
    const store = createDocumentStore({ file: chartFile() });
    await store.load();
    const [a, b] = await Promise.all([
      store.commit({ instrument: { venue: 'binance', ticker: 'AAA' } }, 0),
      store.commit({ instrument: { venue: 'binance', ticker: 'BBB' } }, 0),
    ]);
    const results = [a, b];
    expect(results.filter((one) => one.ok)).toHaveLength(1);
    const stale = results.find((one) => !one.ok && one.code === 'stale-revision');
    expect(stale).toEqual({ ok: false, code: 'stale-revision', revision: 1 });
    // 赢的那次 revision 是 1,文件里也只有一版。
    expect(results.find((one) => one.ok)).toEqual({ ok: true, revision: 1 });
    expect((await readJson(chartFile()) as ChartDocument).revision).toBe(1);
  });

  test('接力的 baseRevision(0/1/2)并发提交全部成功 —— 提交被串行化', async () => {
    // 这条才是串行化的证明:如果不排队,三次都会读到 revision 0,后两次必然 stale。
    const store = createDocumentStore({ file: chartFile() });
    await store.load();
    const results = await Promise.all([
      store.commit({ timeframe: '1' }, 0),
      store.commit({ timeframe: '5' }, 1),
      store.commit({ timeframe: '60' }, 2),
    ]);
    expect(results).toEqual([
      { ok: true, revision: 1 },
      { ok: true, revision: 2 },
      { ok: true, revision: 3 },
    ]);
    const doc = await readJson(chartFile()) as ChartDocument;
    expect(doc.revision).toBe(3);
    expect(doc.timeframe).toBe('60');
  });
});

describe('stale-revision', () => {
  test('过期 revision:带回当前 revision,且一个字节都不写', async () => {
    const store = createDocumentStore({ file: chartFile() });
    await store.load();
    await store.commit({ timeframe: '1D' }, 0);
    const before = await readFile(chartFile(), 'utf8');
    const beforeBackup = await readFile(backupFile(), 'utf8');

    const result = await store.commit({ instrument: { venue: 'binance', ticker: 'ETHUSDT' } }, 0);
    expect(result).toEqual({ ok: false, code: 'stale-revision', revision: 1 });
    expect(await readFile(chartFile(), 'utf8')).toBe(before);
    // 覆盖前才做备份:这次没有覆盖,所以备份也不该动。
    expect(await readFile(backupFile(), 'utf8')).toBe(beforeBackup);
  });

  test('基线来自文件:先 load 一次之后,用过期的 revision 提交也不会写入', async () => {
    await seed({ ...DEFAULT_CHART_DOCUMENT, revision: 5 });
    const store = createDocumentStore({ file: chartFile() });
    const loaded = await store.load();
    expect(loaded.ok && loaded.doc.revision).toBe(5);
    expect(await store.commit({ instrument: { venue: 'binance', ticker: 'X' } }, 4))
      .toEqual({ ok: false, code: 'stale-revision', revision: 5 });
    expect((await readJson(chartFile()) as ChartDocument).revision).toBe(5);
  });
});

describe('合并语义', () => {
  test('patch 里的 revision 与 schemaVersion 被忽略', async () => {
    const store = createDocumentStore({ file: chartFile() });
    await store.load();
    const result = await store.commit({
      revision: 99,
      schemaVersion: 7,
      instrument: { venue: 'binance', ticker: 'ETHUSDT' },
    } as unknown as Partial<ChartDocument>, 0);
    expect(result).toEqual({ ok: true, revision: 1 });
    const doc = await readJson(chartFile()) as ChartDocument;
    expect(doc.revision).toBe(1);
    expect(doc.schemaVersion).toBe(2);
  });

  test('数组字段整块替换,而不是按 id 合并', async () => {
    await seed({
      ...DEFAULT_CHART_DOCUMENT,
      studies: [{ id: 's1', language: 'pine', visible: true, title: 'a', source: 'plot(close)' }],
    });
    const store = createDocumentStore({ file: chartFile() });
    await store.load();
    const result = await store.commit({
      studies: [{ id: 's2', language: 'pine', visible: false, title: 'b', source: 'plot(open)' }],
    }, 0);
    expect(result).toEqual({ ok: true, revision: 1 });
    const doc = await readJson(chartFile()) as ChartDocument;
    expect(doc.studies.map((one) => one.id)).toEqual(['s2']);
  });

  test('未知字段在提交后仍然保留', async () => {
    await seed({ ...DEFAULT_CHART_DOCUMENT, futureField: 'keep' } as ChartDocument);
    const store = createDocumentStore({ file: chartFile() });
    await store.load();
    await store.commit({ timeframe: '1D' }, 0);
    const doc = await readJson(chartFile()) as unknown as Record<string, unknown>;
    expect(doc.futureField).toBe('keep');
    expect(doc.timeframe).toBe('1D');
  });
});

describe('提交后的校验', () => {
  test('非法 patch → bad-args,不写盘(不是"写进去再报错")', async () => {
    const store = createDocumentStore({ file: chartFile() });
    await store.load();
    const before = await readFile(chartFile(), 'utf8');
    const result = await store.commit({ instrument: { venue: 'binance', ticker: '' } }, 0);
    expect(result).toMatchObject({ ok: false, code: 'bad-args' });
    if (result.ok || result.code !== 'bad-args') return;
    expect(result.message).toContain('instrument');
    expect(await readFile(chartFile(), 'utf8')).toBe(before);
  });

  test('把数组项覆盖成坏形状 → bad-args,且 revision 不前进', async () => {
    const store = createDocumentStore({ file: chartFile() });
    await store.load();
    const result = await store.commit({
      reports: [{ id: 'r' } as never],
    }, 0);
    expect(result).toMatchObject({ ok: false, code: 'bad-args' });
    // 下一次合法提交仍然用 revision 0 就能成功 —— 失败的提交没有消耗 revision。
    expect(await store.commit({ timeframe: '1D' }, 0)).toEqual({ ok: true, revision: 1 });
  });

  test('把必填字段覆盖成 undefined → bad-args(合并后再校验,不是只校验 patch)', async () => {
    const store = createDocumentStore({ file: chartFile() });
    await store.load();
    const result = await store.commit({ timeframe: undefined }, 0);
    expect(result).toMatchObject({ ok: false, code: 'bad-args' });
  });
});

describe('基线', () => {
  test('没有先 load 的 commit 自己先读盘', async () => {
    await seed({ ...DEFAULT_CHART_DOCUMENT, revision: 5 });
    const store = createDocumentStore({ file: chartFile() });
    expect(await store.commit({ timeframe: '1D' }, 5)).toEqual({ ok: true, revision: 6 });
    expect((await readJson(chartFile()) as ChartDocument).revision).toBe(6);
  });

  test('提交后 load() 读到的就是刚写下的那一版(source: file)', async () => {
    const store = createDocumentStore({ file: chartFile() });
    await store.load();
    await store.commit({ instrument: { venue: 'binance', ticker: 'ETHUSDT' } }, 0);
    const loaded = await store.load();
    expect(loaded).toMatchObject({ ok: true, source: 'file' });
    if (!loaded.ok) return;
    expect(loaded.doc.revision).toBe(1);
    expect(loaded.doc.instrument).toEqual({ venue: 'binance', ticker: 'ETHUSDT' });
  });

  test('写盘失败时内存不前进:重试同一个 baseRevision 仍然成立', async () => {
    const store = createDocumentStore({ file: chartFile() });
    await store.load();
    // 把目标路径换成目录,让 rename 之前就失败。
    await rm(chartFile(), { force: true });
    await mkdir(chartFile(), { recursive: true });
    await expect(store.commit({ instrument: { venue: 'binance', ticker: 'X' } }, 0)).rejects.toThrow();
    expect(await exists(backupFile())).toBe(false);
    // 失败的提交不该把内存里的 revision 推进到 1。
    await rm(chartFile(), { recursive: true, force: true });
    expect(await store.commit({ instrument: { venue: 'binance', ticker: 'ETHUSDT' } }, 0)).toEqual({ ok: true, revision: 1 });
  });
});

/*
 * 文件可能被**别人**改:另一个 dsh 进程、编辑器、git checkout、或者一次降级回滚。
 * 内存里的 revision 只证明"本进程内没人动过",所以提交前必须重读一次目标文件。
 * 不重读的后果是最坏的一种:我们刚刚拒绝读的版本,被我们用一次提交覆盖掉。
 */
describe('外部写入的防护', () => {
  test('load 之后文件被换成不认识的版本:提交被拒,且一个字节都不写', async () => {
    const store = createDocumentStore({ file: chartFile() });
    await store.load(); // rev 0 的 v1 文档
    const newer = `${JSON.stringify({ ...DEFAULT_CHART_DOCUMENT, schemaVersion: 3, revision: 7 }, null, 2)}\n`;
    await writeFile(chartFile(), newer, 'utf8');

    expect(await store.commit({ instrument: { venue: 'binance', ticker: 'ETHUSDT' } }, 0))
      .toMatchObject({ ok: false, code: 'not-implemented' });
    expect(await readFile(chartFile(), 'utf8')).toBe(newer);
  });

  test('load 之后文件被推进到另一个 revision:提交返回 stale(文件的那一版),不写', async () => {
    const store = createDocumentStore({ file: chartFile() });
    await store.load(); // rev 0
    await seed({ ...DEFAULT_CHART_DOCUMENT, revision: 9, instrument: { venue: 'binance', ticker: 'EXTERNAL' } });
    const disk = await readFile(chartFile(), 'utf8');

    expect(await store.commit({ instrument: { venue: 'binance', ticker: 'X' } }, 0))
      .toEqual({ ok: false, code: 'stale-revision', revision: 9 });
    expect(await readFile(chartFile(), 'utf8')).toBe(disk);
  });

  test('读到不认识的版本后提交被锁住;一次成功的 load 才解锁', async () => {
    await seed({ ...DEFAULT_CHART_DOCUMENT, schemaVersion: 99 } as unknown as ChartDocument);
    const store = createDocumentStore({ file: chartFile() });
    expect(await store.load()).toMatchObject({ ok: false, code: 'not-implemented' });

    // 用户手动把文件改回 v1:文件现在能读了,但内存还没读过它 ⇒ 仍然不许写。
    await seed({ ...DEFAULT_CHART_DOCUMENT, revision: 4 });
    expect(await store.commit({ timeframe: '1D' }, 4))
      .toMatchObject({ ok: false, code: 'not-implemented' });
    expect((await readJson(chartFile()) as ChartDocument).revision).toBe(4);

    // 一次成功的 load 清锁,之后提交恢复正常。
    const reloaded = await store.load();
    expect(reloaded.ok && reloaded.doc.revision).toBe(4);
    expect(await store.commit({ timeframe: '1D' }, 4)).toEqual({ ok: true, revision: 5 });
  });
});

describe('load 与 commit 共享一条队列', () => {
  test('并发两次 load + 一次 commit:最终文件是提交的那一版', async () => {
    // 不共享队列时,后一次 load 会在自己的"首次建默认文档"分支里把 revision 0
    // rename 到提交后的文件上 —— 用户刚保存的改动凭空消失。
    const store = createDocumentStore({ file: chartFile() });
    const [first, committed, third] = await Promise.all([
      store.load(),
      store.commit({ timeframe: '1D' }, 0),
      store.load(),
    ]);
    expect(first.ok).toBe(true);
    expect(committed).toEqual({ ok: true, revision: 1 });
    expect(third.ok && third.doc.revision).toBe(1);
    expect((await readJson(chartFile()) as ChartDocument).revision).toBe(1);
  });
});
