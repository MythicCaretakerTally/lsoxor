// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parquetWriteFile } from 'hyparquet-writer';
import { openLakeCache } from '../../../src/host/lake/cache.ts';
import { mergeParts } from '../../../src/host/lake/compact.ts';
import { listParts, partName, seriesDir, seriesIdOf } from '../../../src/host/lake/paths.ts';
import { readSeries } from '../../../src/host/lake/read.ts';
import { bar, dataFor, type LakeCache, type SeriesKey } from '../../../src/host/lake/types.ts';

const key: SeriesKey = { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m' };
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

async function seed(count: number): Promise<void> {
  root = await mkdtemp(join(tmpdir(), 'lake-merge-'));
  const dir = seriesDir(root, key);
  await mkdir(dir, { recursive: true });
  for (let index = 0; index < count; index += 1) {
    const at = T0 + index * 300_000;
    const name = partName(at, at);
    parquetWriteFile({ filename: join(dir, name), columnData: dataFor('trade', [bar(at, index, index, index, index)]) as never });
  }
}

describe('lake merge', () => {
  it('13 个 part 合并成 12 个且数据不丢', async () => {
    await seed(13);
    expect((await listParts(seriesDir(root, key))).length).toBe(13);
    const merged = await mergeParts({ root, maxParts: 12 }, key);
    expect(merged.length).toBe(12);
    const bars = await readSeries({ root }, key, { last: 20 });
    expect(bars.map((b) => b.close)).toEqual([...Array(13).keys()]);
  });

  it('不超过阈值不合并', async () => {
    await seed(10);
    const merged = await mergeParts({ root, maxParts: 12 }, key);
    expect(merged.length).toBe(10);
  });

  it('合并后旧 part 索引删除、新 part 索引是并集', async () => {
    await seed(13);
    const lake = openCache();
    const seriesId = seriesIdOf(key);
    const dir = seriesDir(root, key);
    const before = await listParts(dir);
    for (const part of before) {
      const info = await stat(part.path);
      lake.putPart(seriesId, {
        file: part.name,
        segments: [[part.firstTs, part.lastTs]],
        rows: 1,
        bytes: info.size,
        mtime: info.mtimeMs,
        indexedAt: 1,
      });
    }

    const merged = await mergeParts({ root, maxParts: 12, cache: lake, now: () => 123 }, key);
    const added = merged.filter((part) => !before.some((old) => old.name === part.name));
    const removed = before.filter((part) => !merged.some((next) => next.name === part.name));
    expect(added).toHaveLength(1);
    expect(removed).toHaveLength(2);

    const rows = lake.partsOf(seriesId);
    expect(rows.map((row) => row.file).sort()).toEqual(merged.map((part) => part.name).sort());
    for (const part of removed) expect(rows.map((row) => row.file)).not.toContain(part.name);

    // 被合并的两个 part 在时间上相邻，并集是一段。
    const row = rows.find((value) => value.file === added[0]!.name);
    expect(row?.segments).toEqual([[added[0]!.firstTs, added[0]!.lastTs]]);
    expect(row?.rows).toBe(2);
    expect(row?.indexedAt).toBe(123);
    const info = await stat(added[0]!.path);
    expect(row).toMatchObject({ bytes: info.size, mtime: info.mtimeMs });
  });
});
