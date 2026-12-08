// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 文档存储的落盘纪律。
 *
 * 钉四件事:首次读**自动建默认文档**;坏文件**永不覆盖**,优先用 `.bak` 恢复;
 * **版本不认识不降级**(不是损坏,不该被当成损坏绕过);每次覆盖前先把上一版
 * 拷成 `.bak`,而且写入是"临时文件 → fsync → rename",所以读到的 `chart.json`
 * 只可能是完整的某一版。
 * @module tests/host/document/store
 */

import { access, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createDocumentStore } from '../../../src/host/document/store.ts';
import { DEFAULT_CHART_DOCUMENT, type ChartDocument } from '../../../src/shared/document.ts';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dsh-invest-store-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** 工作区里的权威文件路径(父目录刻意先不存在)。 */
function chartFile(): string {
  return join(dir, '.dsh', 'invest', 'chart.json');
}

/** 备份文件。 */
function backupFile(): string {
  return `${chartFile()}.bak`;
}

/** 文件是否存在。 */
async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** 读成 JSON(调用方保证文件是合法 JSON)。 */
async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

/** 一份合法但非默认的文档。 */
function custom(): ChartDocument {
  return {
    ...DEFAULT_CHART_DOCUMENT,
    revision: 3,
    instrument: { venue: 'binance', ticker: 'ETHUSDT' },
    timeframe: '1D',
    view: { from: 10, to: 10 + 30 * 86_400_000 },
  };
}

/** 把文档写进主文件(不经 store;用来铺现场)。 */
async function seed(doc: ChartDocument): Promise<void> {
  await mkdir(join(dir, '.dsh', 'invest'), { recursive: true });
  await writeFile(chartFile(), `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
}

describe('load:首次读取', () => {
  test('文件不存在:自动建默认文档并落盘,source 是 default', async () => {
    const store = createDocumentStore({ file: chartFile() });
    const loaded = await store.load();
    expect(loaded).toMatchObject({ ok: true, source: 'default' });
    if (!loaded.ok) return;
    expect(loaded.doc).toEqual(DEFAULT_CHART_DOCUMENT);
    // 真的落盘了(否则"第一次打开"每次都从头开始)。
    expect(await readJson(chartFile())).toEqual(DEFAULT_CHART_DOCUMENT);
    // 首次没有"上一版"可备份。
    expect(await exists(backupFile())).toBe(false);
  });

  test('父目录不存在时自动创建', async () => {
    await mkdir(dir, { recursive: true });
    expect(await exists(join(dir, '.dsh', 'invest'))).toBe(false);
    await createDocumentStore({ file: chartFile() }).load();
    expect((await stat(join(dir, '.dsh', 'invest'))).isDirectory()).toBe(true);
  });

  test('第二次读取就是 file(默认文档已经落盘)', async () => {
    const first = createDocumentStore({ file: chartFile() });
    await first.load();
    const second = createDocumentStore({ file: chartFile() });
    const loaded = await second.load();
    expect(loaded).toMatchObject({ ok: true, source: 'file' });
  });

  test('合法文件:原样读回,source 是 file', async () => {
    await seed(custom());
    const loaded = await createDocumentStore({ file: chartFile() }).load();
    expect(loaded).toMatchObject({ ok: true, source: 'file' });
    if (!loaded.ok) return;
    expect(loaded.doc).toEqual(custom());
  });

  test('读不认识的版本 → not-implemented(不迁移)', async () => {
    const tooNew = { ...custom(), schemaVersion: 99 };
    await seed(tooNew as unknown as ChartDocument);
    const loaded = await createDocumentStore({ file: chartFile() }).load();
    expect(loaded).toMatchObject({ ok: false, code: 'not-implemented' });
    // 文件没被改写。
    expect(await readJson(chartFile())).toEqual(tooNew);
  });
});

describe('load:坏文件与备份', () => {
  test('非法 JSON + 合法备份 → 用备份,且损坏文件一个字节都不动', async () => {
    await seed(custom());
    // 先把上一版复制成备份,再把主文件弄坏。
    const corrupt = '{ "schemaVersion": 1, "revision": ';
    await writeFile(backupFile(), `${JSON.stringify({ ...custom(), revision: 2 })}\n`, 'utf8');
    await writeFile(chartFile(), corrupt, 'utf8');

    const loaded = await createDocumentStore({ file: chartFile() }).load();
    expect(loaded).toMatchObject({ ok: true, source: 'backup' });
    if (!loaded.ok) return;
    expect(loaded.doc.revision).toBe(2);
    // 坏文件留着给人看(覆盖它等于销毁唯一现场)。
    expect(await readFile(chartFile(), 'utf8')).toBe(corrupt);
  });

  test('形状不对(不是 JSON 语法错)+ 合法备份 → 也用备份', async () => {
    await seed(custom());
    await writeFile(backupFile(), `${JSON.stringify(custom())}\n`, 'utf8');
    await writeFile(chartFile(), JSON.stringify({ schemaVersion: 1, revision: 0 }), 'utf8');
    const loaded = await createDocumentStore({ file: chartFile() }).load();
    expect(loaded).toMatchObject({ ok: true, source: 'backup' });
  });

  test('坏文件且没有备份 → 默认文档,但损坏文件不被覆盖、也不凭空造备份', async () => {
    await seed(custom());
    const corrupt = 'not json at all';
    await writeFile(chartFile(), corrupt, 'utf8');
    const loaded = await createDocumentStore({ file: chartFile() }).load();
    expect(loaded).toMatchObject({ ok: true, source: 'default' });
    if (!loaded.ok) return;
    expect(loaded.doc).toEqual(DEFAULT_CHART_DOCUMENT);
    expect(await readFile(chartFile(), 'utf8')).toBe(corrupt);
    expect(await exists(backupFile())).toBe(false);
  });

  test('坏文件且备份也坏 → 默认文档', async () => {
    await seed(custom());
    await writeFile(chartFile(), 'broken', 'utf8');
    await writeFile(backupFile(), 'also broken', 'utf8');
    expect(await createDocumentStore({ file: chartFile() }).load())
      .toMatchObject({ ok: true, source: 'default' });
  });

  test('主文件版本不认识时**不去**翻备份(版本不是损坏)', async () => {
    await seed(custom());
    await writeFile(backupFile(), `${JSON.stringify({ ...custom(), revision: 1 })}\n`, 'utf8');
    await writeFile(chartFile(), JSON.stringify({ ...custom(), schemaVersion: 99 }), 'utf8');
    const loaded = await createDocumentStore({ file: chartFile() }).load();
    expect(loaded).toMatchObject({ ok: false, code: 'not-implemented' });
  });

  test('主文件坏了、备份是更新的版本 → not-implemented(不静默降级成默认)', async () => {
    await seed(custom());
    await writeFile(chartFile(), 'broken', 'utf8');
    await writeFile(backupFile(), JSON.stringify({ ...custom(), schemaVersion: 99 }), 'utf8');
    expect(await createDocumentStore({ file: chartFile() }).load())
      .toMatchObject({ ok: false, code: 'not-implemented' });
  });

  test('文件读不出来(路径是目录)→ 默认文档,且目录还在', async () => {
    await mkdir(chartFile(), { recursive: true });
    const loaded = await createDocumentStore({ file: chartFile() }).load();
    expect(loaded).toMatchObject({ ok: true, source: 'default' });
    expect((await stat(chartFile())).isDirectory()).toBe(true);
  });

  test('主文件不存在但备份有效 → 用备份,而且**不写**默认文档', async () => {
    // 删掉主文件不等于"这是新工作区":备份是最后一份完整副本,不能拿默认文档盖掉它。
    await seed(custom());
    await writeFile(backupFile(), `${JSON.stringify({ ...custom(), revision: 2 })}\n`, 'utf8');
    await rm(chartFile());
    const loaded = await createDocumentStore({ file: chartFile() }).load();
    expect(loaded).toMatchObject({ ok: true, source: 'backup' });
    if (!loaded.ok) return;
    expect(loaded.doc.revision).toBe(2);
    // 没有落盘任何东西:主文件仍然不存在(否则下一次提交会拿默认文档覆盖备份)。
    expect(await exists(chartFile())).toBe(false);
  });

  test('主文件不存在、备份是更新的版本 → not-implemented(不静默建默认文档)', async () => {
    await seed(custom());
    await writeFile(backupFile(), JSON.stringify({ ...custom(), schemaVersion: 99 }), 'utf8');
    await rm(chartFile());
    expect(await createDocumentStore({ file: chartFile() }).load())
      .toMatchObject({ ok: false, code: 'not-implemented' });
    expect(await exists(chartFile())).toBe(false);
  });
});

describe('commit:原子写与备份', () => {
  test('提交后 revision +1,而 .bak 恰好是上一版', async () => {
    const store = createDocumentStore({ file: chartFile() });
    await store.load();
    const before = await readFile(chartFile(), 'utf8');

    const result = await store.commit({ instrument: { venue: 'binance', ticker: 'ETHUSDT' } }, 0);
    expect(result).toEqual({ ok: true, revision: 1 });

    const after = await readJson(chartFile()) as ChartDocument;
    expect(after.instrument).toEqual({ venue: 'binance', ticker: 'ETHUSDT' });
    expect(after.revision).toBe(1);
    // 备份是**上一版**的字节,不是"再序列化一次"的结果。
    expect(await readFile(backupFile(), 'utf8')).toBe(before);
    // 备份本身也是"临时文件 + rename"写的,不该留下半份。
    expect(await exists(`${backupFile()}.tmp`)).toBe(false);
  });

  test('一次提交之后,再提交一次:备份跟着走到中间那一版', async () => {
    const store = createDocumentStore({ file: chartFile() });
    await store.load();
    await store.commit({ timeframe: '1D' }, 0);
    const middle = await readFile(chartFile(), 'utf8');
    await store.commit({ timeframe: '5' }, 1);
    expect(await readFile(backupFile(), 'utf8')).toBe(middle);
  });

  test('浅合并:未知字段保留,数组整块替换', async () => {
    await seed({
      ...DEFAULT_CHART_DOCUMENT,
      futureField: 'keep',
      studies: [{
        id: 's1', language: 'pine', visible: true, title: 't', source: 'plot(close)',
      }],
    } as ChartDocument);
    const store = createDocumentStore({ file: chartFile() });
    await store.load();
    const result = await store.commit({ studies: [] }, 0);
    expect(result).toEqual({ ok: true, revision: 1 });
    const after = await readJson(chartFile()) as ChartDocument;
    expect(after.studies).toEqual([]);
    expect((after as unknown as Record<string, unknown>).futureField).toBe('keep');
  });

  test('提交到不认识的版本:not-implemented,且一个字节都不写', async () => {
    const tooNew = { ...custom(), schemaVersion: 99 };
    await seed(tooNew as unknown as ChartDocument);
    const store = createDocumentStore({ file: chartFile() });
    expect(await store.commit({ instrument: { venue: 'binance', ticker: 'X' } }, 0))
      .toMatchObject({ ok: false, code: 'not-implemented' });
    expect(await readJson(chartFile())).toEqual(tooNew);
  });

  test('从备份恢复后的第一次提交:不改写那份好备份', async () => {
    // 主文件被删、备份还好的现场。这一次提交会重建主文件,但**不能**把默认文档
    // 写进备份 —— 那样"最后一份完整副本"就没了。
    await seed({ ...custom(), revision: 3 });
    const goodBackup = `${JSON.stringify({ ...custom(), revision: 2, instrument: { venue: 'binance', ticker: 'SAFE' } })}\n`;
    await writeFile(backupFile(), goodBackup, 'utf8');
    await rm(chartFile());

    const store = createDocumentStore({ file: chartFile() });
    const loaded = await store.load();
    expect(loaded).toMatchObject({ ok: true, source: 'backup' });
    expect(await store.commit({ timeframe: '1D' }, 2)).toEqual({ ok: true, revision: 3 });
    expect(await readFile(backupFile(), 'utf8')).toBe(goodBackup);
    const main = await readJson(chartFile()) as ChartDocument;
    expect(main.revision).toBe(3);
    expect(main.timeframe).toBe('1D');
  });

  test('主文件坏了又没有备份:提交时坏字节被搬进 .bak(现场留着)', async () => {
    await seed(custom());
    const corrupt = '{ "schemaVersion": 1, "rev';
    await writeFile(chartFile(), corrupt, 'utf8');
    const store = createDocumentStore({ file: chartFile() });
    expect(await store.load()).toMatchObject({ ok: true, source: 'default' });
    expect(await store.commit({ timeframe: '1D' }, 0)).toEqual({ ok: true, revision: 1 });
    // 坏字节进备份,而不是被默认文档盖掉。
    expect(await readFile(backupFile(), 'utf8')).toBe(corrupt);
  });

  test('主文件是非法 UTF-8:坏字节**逐字节**进 .bak(不许被 U+FFFD 替换)', async () => {
    // 按文本读再写回会做一次有损转码:"给现场做备份"就变成"给现场做一次转码",
    // 而且损坏恰好发生在我们承诺保留现场的时候。比较 Buffer,不比较字符串。
    await seed(custom());
    const junk = Uint8Array.from([0x7b, 0xff, 0xfe, 0x7d, 0x80]);
    await writeFile(chartFile(), junk);
    const store = createDocumentStore({ file: chartFile() });
    expect(await store.load()).toMatchObject({ ok: true, source: 'default' });
    expect(await store.commit({ timeframe: '1D' }, 0)).toEqual({ ok: true, revision: 1 });
    const backupBytes = await readFile(backupFile());
    expect(Buffer.compare(backupBytes, Buffer.from(junk))).toBe(0);
  });

  test('备份这一步失败:reject、清掉 .bak.tmp、主文件不变', async () => {
    await seed(custom());
    // 用目录占住 .bak 的路径:rename 到它会失败,而它发生在"替换主文件"之前。
    await mkdir(backupFile(), { recursive: true });
    const before = await readFile(chartFile(), 'utf8');
    const store = createDocumentStore({ file: chartFile() });
    expect(await store.load()).toMatchObject({ ok: true, source: 'file' });
    await expect(store.commit({ timeframe: '1D' }, 3)).rejects.toThrow();
    expect(await readFile(chartFile(), 'utf8')).toBe(before);
    expect((await stat(backupFile())).isDirectory()).toBe(true);
    expect(await exists(`${backupFile()}.tmp`)).toBe(false);
  });

  test('写入失败时 reject,目标文件不变,也不留临时文件', async () => {
    // 目标路径是个目录:备份读取会 EISDIR —— 这是最容易真实发生的写失败形态
    // (用户手贱在同名路径上建了目录),而它必须在"替换目标"之前失败。
    await mkdir(chartFile(), { recursive: true });
    const store = createDocumentStore({ file: chartFile() });
    await store.load();
    await expect(store.commit({ instrument: { venue: 'binance', ticker: 'X' } }, 0)).rejects.toThrow();
    expect((await stat(chartFile())).isDirectory()).toBe(true);
    const entries = await readdir(join(dir, '.dsh', 'invest'));
    expect(entries).toEqual(['chart.json']);
  });
});

describe('整份替换（replace）', () => {
  test('写入新内容、revision +1，旧字段不残留', async () => {
    const store = createDocumentStore({ file: chartFile() });
    const loaded = await store.load();
    if (!loaded.ok) throw new Error(loaded.message);
    const result = await store.replace({
      ...DEFAULT_CHART_DOCUMENT,
      revision: 99,
      instrument: { venue: 'binance', ticker: 'ETHUSDT' },
    }, loaded.doc.revision);
    expect(result).toMatchObject({ ok: true, revision: loaded.doc.revision + 1 });
    const again = await store.load();
    expect(again.ok && again.doc.instrument).toEqual({ venue: 'binance', ticker: 'ETHUSDT' });
    expect(again.ok && again.doc.revision).toBe(loaded.doc.revision + 1);
  });

  test('版本不认识：blocked 之后 replace 也拒绝（不覆盖新版本）', async () => {
    const store = createDocumentStore({ file: chartFile() });
    await mkdir(join(dir, '.dsh', 'invest'), { recursive: true });
    await writeFile(chartFile(), JSON.stringify({ schemaVersion: 9 }), 'utf8');
    expect(await store.load()).toMatchObject({ ok: false, code: 'not-implemented' });
    expect(await store.replace(DEFAULT_CHART_DOCUMENT, 0))
      .toMatchObject({ ok: false, code: 'not-implemented' });
  });

  test('磁盘上的版本在提交前被换成不认识的 → not-implemented', async () => {
    const store = createDocumentStore({ file: chartFile() });
    const loaded = await store.load();
    if (!loaded.ok) throw new Error(loaded.message);
    await writeFile(chartFile(), JSON.stringify({ schemaVersion: 9 }), 'utf8');
    expect(await store.replace(DEFAULT_CHART_DOCUMENT, loaded.doc.revision))
      .toMatchObject({ ok: false, code: 'not-implemented' });
  });

  test('替换成 malformed 文档 → bad-args，文件不动', async () => {
    const store = createDocumentStore({ file: chartFile() });
    const loaded = await store.load();
    if (!loaded.ok) throw new Error(loaded.message);
    expect(await store.replace({ ...DEFAULT_CHART_DOCUMENT, studies: 'nope' } as never, loaded.doc.revision))
      .toMatchObject({ ok: false, code: 'bad-args' });
    const after = await store.load();
    expect(after.ok && after.doc.revision).toBe(loaded.doc.revision);
  });
});

describe('replace 的磁盘竞态', () => {
  test('提交前文件被外部推进 → stale-revision，内存不换', async () => {
    const store = createDocumentStore({ file: chartFile() });
    const loaded = await store.load();
    if (!loaded.ok) throw new Error(loaded.message);
    const bumped = { ...loaded.doc, revision: loaded.doc.revision + 3 };
    await writeFile(chartFile(), JSON.stringify(bumped), 'utf8');
    expect(await store.replace(DEFAULT_CHART_DOCUMENT, loaded.doc.revision))
      .toMatchObject({ ok: false, code: 'stale-revision', revision: loaded.doc.revision + 3 });
  });
});
