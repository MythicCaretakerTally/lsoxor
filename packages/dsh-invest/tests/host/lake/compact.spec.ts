// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, open as openFile, readFile, rename, rm, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parquetWriteFile } from 'hyparquet-writer';
import { openLakeCache } from '../../../src/host/lake/cache.ts';
import { compactSeries, thresholdReached, type CompactIO } from '../../../src/host/lake/compact.ts';
import { listParts, seriesDir, seriesIdOf, tailPath } from '../../../src/host/lake/paths.ts';
import { appendTail, readTail } from '../../../src/host/lake/tail.ts';
import { bar, type LakeCache, type SeriesKey } from '../../../src/host/lake/types.ts';

const key: SeriesKey = { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m' };
const TF = 300_000;
const T0 = Date.UTC(2026, 9, 26, 0, 0, 0);
let root = '';
let cache: LakeCache | undefined;
afterEach(async () => {
  cache?.close();
  cache = undefined;
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

function openCache(): LakeCache {
  cache = openLakeCache({ path: join(root, '_cache', 'lake.sqlite'), lakeRoot: root, now: () => 1, warn: () => {} });
  return cache;
}

async function setup(): Promise<void> {
  root = await mkdtemp(join(tmpdir(), 'lake-compact-'));
  await mkdir(seriesDir(root, key), { recursive: true });
  await appendTail(tailPath(root, key), [bar(T0, 1, 2, 0, 1.5), bar(T0 + 300_000, 2, 3, 1, 2.5)]);
}

describe('lake compaction', () => {
  it('压出 part 并清空 tail，重跑返回 null', async () => {
    await setup();
    const part = await compactSeries({ root }, key);
    expect(part?.firstTs).toBe(T0);
    expect(part?.lastTs).toBe(T0 + 300_000);
    expect(await readTail(tailPath(root, key))).toEqual([]);
    expect((await listParts(seriesDir(root, key))).length).toBe(1);
    expect(await compactSeries({ root }, key)).toBeNull();
  });

  it('写入失败时 tail 原样', async () => {
    await setup();
    const io: CompactIO = {
      writeParquet: () => { throw new Error('disk full'); },
      syncFile: async () => undefined,
      rename: async () => undefined,
      unlink: async () => undefined,
    };
    await expect(compactSeries({ root, io }, key)).rejects.toThrow(/disk full/);
    expect((await readTail(tailPath(root, key))).length).toBe(2);
  });

  it('阈值：行数 / 字节 / 距上次压实 6h', () => {
    expect(thresholdReached({ rows: 2000, bytes: 1 }, 0, 10)).toBe(true);
    expect(thresholdReached({ rows: 1, bytes: 1_048_576 }, 0, 10)).toBe(true);
    expect(thresholdReached({ rows: 1, bytes: 1 }, 0, 21_600_001)).toBe(true);
    expect(thresholdReached({ rows: 1, bytes: 1 }, 21_600_000, 21_600_001)).toBe(false);
    expect(thresholdReached({ rows: 0, bytes: 0 }, 0, 99_999_999)).toBe(false);
  });

  it('同名 part 已存在时跳过写入但仍清空 tail', async () => {
    await setup();
    const first = await compactSeries({ root }, key);
    await appendTail(tailPath(root, key), [bar(T0, 1, 2, 0, 1.5), bar(T0 + 300_000, 2, 3, 1, 2.5)]);
    const again = await compactSeries({ root }, key);
    expect(again?.name).toBe(first?.name);
    expect(await readTail(tailPath(root, key))).toEqual([]);
    expect((await stat(join(seriesDir(root, key), first!.name))).size).toBeGreaterThan(0);
    expect((await readFile(join(seriesDir(root, key), first!.name))).length).toBeGreaterThan(0);
  });

  it('压实后 part 索引有精确段，tail 索引清空', async () => {
    await setup();
    const lake = openCache();
    const part = await compactSeries({ root, cache: lake }, key);
    const info = await stat(join(seriesDir(root, key), part!.name));
    expect(lake.partsOf(seriesIdOf(key))).toEqual([{
      file: part!.name,
      segments: [[T0, T0 + TF]],
      rows: 2,
      bytes: info.size,
      mtime: info.mtimeMs,
      indexedAt: expect.any(Number),
    }]);
    expect(lake.tailIndex(seriesIdOf(key))).toEqual({ segments: [], rows: 0, bytes: 0, mtime: 0 });
  });

  it('同名 part 覆盖写后索引换成新段（洞补上了）', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-compact-'));
    await mkdir(seriesDir(root, key), { recursive: true });
    await appendTail(tailPath(root, key), [bar(T0, 1, 2, 0, 1.5), bar(T0 + 2 * TF, 2, 3, 1, 2.5)]);
    const lake = openCache();
    const seriesId = seriesIdOf(key);
    const first = await compactSeries({ root, cache: lake }, key);
    expect(lake.partsOf(seriesId)[0]?.segments).toEqual([[T0, T0], [T0 + 2 * TF, T0 + 2 * TF]]);

    // tail 修正同一区间：中间那根补上，文件名不变。
    await appendTail(tailPath(root, key), [
      bar(T0, 1, 2, 0, 1.5),
      bar(T0 + TF, 2, 3, 1, 2.5),
      bar(T0 + 2 * TF, 3, 4, 2, 3.5),
    ]);
    const again = await compactSeries({ root, cache: lake }, key);
    expect(again?.name).toBe(first?.name);
    const info = await stat(join(seriesDir(root, key), again!.name));
    expect(lake.partsOf(seriesId)).toEqual([{
      file: again!.name,
      segments: [[T0, T0 + 2 * TF]],
      rows: 3,
      bytes: info.size,
      mtime: info.mtimeMs,
      indexedAt: expect.any(Number),
    }]);
    expect(lake.tailIndex(seriesId)?.rows).toBe(0);
  });

  it('tail 全在 part 中时也刷新 covered 的索引行（崩溃窗口不留旧段）', async () => {
    await setup();
    const lake = openCache();
    const seriesId = seriesIdOf(key);
    const first = await compactSeries({ root, cache: lake }, key);
    // 模拟「part 已落盘、索引行还没写」的崩溃窗口。
    lake.removePart(seriesId, first!.name);
    expect(lake.partsOf(seriesId)).toEqual([]);

    // 同样的两根又回到 tail：整批都已在 part 里，走「只清 tail」分支。
    await appendTail(tailPath(root, key), [bar(T0, 1, 2, 0, 1.5), bar(T0 + TF, 2, 3, 1, 2.5)]);
    const again = await compactSeries({ root, cache: lake }, key);
    expect(again?.name).toBe(first?.name);
    const info = await stat(join(seriesDir(root, key), first!.name));
    expect(lake.partsOf(seriesId)).toEqual([{
      file: first!.name,
      segments: [[T0, T0 + TF]],
      rows: 2,
      bytes: info.size,
      mtime: info.mtimeMs,
      indexedAt: expect.any(Number),
    }]);
    expect(lake.tailIndex(seriesId)?.rows).toBe(0);
  });

  it('同名覆盖写不会 unlink 刚写的 part（unlinkOverlapping 跳过 final）', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-compact-'));
    await mkdir(seriesDir(root, key), { recursive: true });
    await appendTail(tailPath(root, key), [bar(T0, 1, 2, 0, 1.5), bar(T0 + 2 * TF, 2, 3, 1, 2.5)]);
    const lake = openCache();
    const unlinked: string[] = [];
    const io: CompactIO = {
      writeParquet: (file, cols) => parquetWriteFile({ filename: file, columnData: cols as never }),
      syncFile: async (file) => {
        const handle = await openFile(file, 'r+');
        try { await handle.sync(); } finally { await handle.close(); }
      },
      rename,
      unlink: async (file) => { unlinked.push(file); await unlink(file); },
    };
    const first = await compactSeries({ root, cache: lake, io }, key);
    await appendTail(tailPath(root, key), [
      bar(T0, 1, 2, 0, 7),
      bar(T0 + TF, 2, 3, 1, 8),
      bar(T0 + 2 * TF, 3, 4, 2, 9),
    ]);
    const again = await compactSeries({ root, cache: lake, io }, key);

    // 同名覆盖写时 overlapping 里包含 final 自己：它绝不能被当成旧 part 删掉。
    expect(again?.path).toBe(first?.path);
    expect(unlinked).not.toContain(first!.path);
    expect((await listParts(seriesDir(root, key))).map((part) => part.name)).toEqual([first!.name]);
    expect((await stat(first!.path)).size).toBeGreaterThan(0);
    expect(lake.partsOf(seriesIdOf(key))).toHaveLength(1);
  });
});
