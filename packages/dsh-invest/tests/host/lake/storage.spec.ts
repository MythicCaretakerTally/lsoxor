// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parquetWriteFile } from 'hyparquet-writer';
import { afterEach, describe, expect, it } from 'vitest';
import { openLakeCache } from '../../../src/host/lake/cache.ts';
import { indexSeries } from '../../../src/host/lake/indexer.ts';
import { partName, seriesDir, tailPath } from '../../../src/host/lake/paths.ts';
import { appendTail } from '../../../src/host/lake/tail.ts';
import { storageSnapshot } from '../../../src/host/lake/storage.ts';
import { bar, dataFor, lakeTimeframeMs, type Bar, type LakeCache, type SeriesKey } from '../../../src/host/lake/types.ts';

const key: SeriesKey = { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m' };
const TF = lakeTimeframeMs(key.tf);
const T0 = Date.UTC(2026, 9, 26, 0, 0, 0);
const DAY = 86_400_000;

let root = '';
let cache: LakeCache | undefined;

afterEach(async () => {
  cache?.close();
  cache = undefined;
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

async function setup(): Promise<LakeCache> {
  root = await mkdtemp(join(tmpdir(), 'lake-storage-'));
  cache = openLakeCache({ path: join(root, '_cache', 'lake.sqlite'), lakeRoot: root, now: () => T0, warn: () => {} });
  return cache;
}

async function writePart(target: SeriesKey, bars: readonly Bar[]): Promise<string> {
  const dir = seriesDir(root, target);
  await mkdir(dir, { recursive: true });
  const file = join(dir, partName(bars[0]!.eventTime, bars[bars.length - 1]!.eventTime));
  parquetWriteFile({ filename: file, columnData: dataFor(target.kind, bars) as never });
  return file;
}

describe('lake storage 汇总', () => {
  it('只读索引汇总 part / tail / cache 分桶', async () => {
    const lake = await setup();
    const bars = [bar(T0, 1, 1, 1, 1), bar(T0 + TF, 2, 2, 2, 2)];
    const part = await writePart(key, bars);
    await appendTail(tailPath(root, key), [bar(T0 + 2 * TF, 3, 3, 3, 3)]);
    const partBytes = (await stat(part)).size;
    const tailBytes = (await stat(tailPath(root, key))).size;

    await indexSeries({ root, cache: lake, warn: () => {} }, key);
    const before = await storageSnapshot({ root, cache: lake, now: () => T0 + DAY });
    expect(before.bytes.parts).toBe(partBytes);
    expect(before.bytes.tail).toBe(tailBytes);
    expect(before.bytes.cache).toBeGreaterThan(0);
    expect(before.bytes.meta).toBe(0);
    expect(before.bytes.total).toBe(partBytes + tailBytes + before.bytes.cache);
    expect(before.cache.bytes).toBe(before.bytes.cache);
    expect(before.series).toMatchObject({ total: 1, indexed: 1, unindexed: 0, unknown: 0 });
    expect(before.markets).toHaveLength(1);
    expect(before.markets[0]).toMatchObject({
      venue: 'binance', marketType: 'usdm', series: 1, unknownParts: 0, unindexedSeries: 0,
    });
    expect(before.markets[0]!.bytes.parts).toBe(partBytes);
    expect(before.markets[0]!.bytes.tail).toBe(tailBytes);
    expect(before.compaction.count).toBe(1);
    expect(before.compaction.candidates[0]).toMatchObject({
      seriesId: 'binance:usdm:BTCUSDT:trade:5m', tailRows: 1, tailBytes, lastCompactedAt: 0,
    });
    expect(before.freeBytes === null || Number.isFinite(before.freeBytes)).toBe(true);
  });

  it('knownSeries 把还没索引的序列列进汇总（与覆盖面板对齐）', async () => {
    const lake = await setup();
    await writePart(key, [bar(T0, 1, 1, 1, 1)]);
    await indexSeries({ root, cache: lake, warn: () => {} }, key);
    const wanted = [
      { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m' },
      { venue: 'binance', marketType: 'usdm', symbol: 'ETHUSDT', kind: 'trade', tf: '5m' },
    ] as const;
    const snapshot = await storageSnapshot({ root, cache: lake, knownSeries: wanted, now: () => T0 + DAY });
    expect(snapshot.series).toMatchObject({ total: 2, indexed: 1, unindexed: 1 });
    expect(snapshot.markets).toHaveLength(1);
    expect(snapshot.markets[0]).toMatchObject({ series: 2, unindexedSeries: 1 });
  });

  it('不把 _meta 旁车算进序列占用；阈值未到的 tail 不是压实候选', async () => {
    const lake = await setup();
    await writePart(key, [bar(T0, 1, 1, 1, 1)]);
    await indexSeries({ root, cache: lake, warn: () => {} }, key);
    // 刚索引完的 tail 索引是零值：这次 append 之后水位与文件不符，按真实阈值判。
    await appendTail(tailPath(root, key), [bar(T0 + TF, 2, 2, 2, 2)]);
    await mkdir(join(root, '_meta'), { recursive: true });
    await writeFile(join(root, '_meta', 'intents.json'), 'x'.repeat(4096));

    // now 与 lastCompactedAt 同为 0 时，6h 条件不成立；只有行数/字节阈值能命中。
    const snapshot = await storageSnapshot({ root, cache: lake, now: () => 0 });
    // `_meta` 不是每序列旁车，但它确实占盘：单独一个桶，并计入 total。
    expect(snapshot.bytes.meta).toBeGreaterThanOrEqual(4096);
    expect(snapshot.bytes.total).toBe(
      snapshot.bytes.parts + snapshot.bytes.tail + snapshot.bytes.cache + snapshot.bytes.meta,
    );
    expect(snapshot.compaction.count).toBe(0);
  });
});
