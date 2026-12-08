// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openLakeCache } from '../../../src/host/lake/cache.ts';
import { bar, LAKE_SCHEMA_VERSION, type SeriesFacts, type SeriesKey } from '../../../src/host/lake/types.ts';
import { seriesIdOf } from '../../../src/host/lake/paths.ts';

const T0 = Date.UTC(2026, 9, 26, 0, 0, 0);
let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

async function makePath(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), 'lake-cache-'));
  await mkdir(join(root, '_cache'), { recursive: true });
  return join(root, '_cache', 'lake.sqlite');
}

const facts: SeriesFacts = { firstTs: T0, lastTs: T0, parts: 0, tailRows: 1, tailBytes: 10, tailMtime: 1 };

describe('lake sqlite base', () => {
  it('建表、版本与 lake_root', async () => {
    const path = await makePath();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    expect(cache.quickCheck()).toBe(true);
    expect(cache.meta('schema_version')).toBe(String(LAKE_SCHEMA_VERSION));
    expect(cache.meta('lake_root')).toBe(root);
    expect(cache.dbBytes()).toBeGreaterThan(0);
    cache.close();
    const reopened = openLakeCache({ path, lakeRoot: root, now: () => 2, warn: () => {} });
    expect(reopened.seriesCount()).toBe(0);
    reopened.close();
  });

  it('湖根不符时换新库并保留旧文件', async () => {
    const path = await makePath();
    const first = openLakeCache({ path, lakeRoot: '/other/lake', now: () => 1, warn: () => {} });
    first.recordBarsTx('s', [bar(T0, 1, 1, 1, 1)], facts);
    first.close();
    const second = openLakeCache({ path, lakeRoot: '/different', now: () => 2, warn: () => {} });
    expect(second.seriesCount()).toBe(0);
    second.close();
    const files = await readdir(join(root, '_cache'));
    expect(files.some((name) => name.includes('.corrupt-'))).toBe(true);
  });

  it('recordBarsTx 只留最近 HOT_BARS 根并更新水位', async () => {
    const path = await makePath();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    const bars = Array.from({ length: 600 }, (_, index) => bar(T0 + index * 300_000, 1, 1, 1, 1));
    cache.recordBarsTx('s', bars, { ...facts, lastTs: bars[599]!.eventTime });
    const hot = cache.readBars('s', { last: 1000 });
    expect(hot.length).toBe(500);
    expect(hot[0]!.eventTime).toBe(T0 + 100 * 300_000);
    expect(cache.seriesState('s')?.lastTs).toBe(T0 + 599 * 300_000);
    expect(cache.seriesState('s')?.hotRows).toBe(500);
    cache.close();
  });

  it('dbBytes 不含 freelist 的双重计数', async () => {
    const path = await makePath();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    const bars = Array.from({ length: 600 }, (_, index) => bar(T0 + index * 300_000, 1, 1, 1, 1));
    cache.recordBarsTx('s', bars, facts);
    cache.evict(0);
    expect(cache.dbBytes()).toBeGreaterThan(0);
    cache.close();
  });

  it('evict 清热行但保留水位', async () => {
    const path = await makePath();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    cache.recordBarsTx('a', [bar(T0, 1, 1, 1, 1)], facts);
    cache.recordBarsTx('b', [bar(T0 + 1, 1, 1, 1, 1)], facts);
    const evicted = cache.evict(1);
    expect(evicted).toBeGreaterThan(0);
    expect(cache.readBars('a', { last: 10 })).toEqual([]);
    expect(cache.seriesState('a')).toBeDefined();
    cache.close();
  });

  it('indicators 读写与淘汰', async () => {
    const path = await makePath();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    cache.indicatorPut('k', new Uint8Array([1, 2, 3]), 42);
    expect(cache.indicatorGet('k')?.watermark).toBe(42);
    expect(cache.indicatorEvict(1)).toBeGreaterThanOrEqual(0);
    cache.close();
  });
});

describe('lake part / tail 覆盖索引', () => {
  const SERIES = 'binance:usdm:BTCUSDT:trade:5m';
  const FIRST = 'part-20261001T000000000_20261001T001500000.parquet';
  const SECOND = 'part-20261001T001500000_20261001T003000000.parquet';

  it('part 与 tail 索引可写可读可删', async () => {
    const path = await makePath();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    cache.putPart(SERIES, { file: FIRST, segments: [[T0, T0 + 900_000]], rows: 4, bytes: 100, mtime: 11, indexedAt: T0 });
    expect(cache.partsOf(SERIES)[0]?.segments).toEqual([[T0, T0 + 900_000]]);
    cache.setTailIndex(SERIES, { segments: [[T0 + 900_000, T0 + 1_200_000]], rows: 1, bytes: 10, mtime: T0 });
    expect(cache.tailIndex(SERIES)?.rows).toBe(1);
    cache.removePart(SERIES, FIRST);
    expect(cache.partsOf(SERIES)).toEqual([]);
    cache.close();
  });

  it('putPart 按 (series_id, file) 替换，partsOf 按文件名升序且不串序列', async () => {
    const path = await makePath();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    cache.putPart(SERIES, { file: FIRST, segments: [[T0, T0 + 900_000]], rows: 4, bytes: 100, mtime: 1, indexedAt: 1 });
    cache.putPart(SERIES, { file: SECOND, segments: [[T0 + 900_000, T0 + 1_800_000]], rows: 4, bytes: 90, mtime: 2, indexedAt: 2 });
    cache.putPart(SERIES, { file: FIRST, segments: [[T0, T0 + 1_800_000]], rows: 8, bytes: 190, mtime: 3, indexedAt: 3 });
    expect(cache.partsOf(SERIES)).toEqual([
      { file: FIRST, segments: [[T0, T0 + 1_800_000]], rows: 8, bytes: 190, mtime: 3, indexedAt: 3 },
      { file: SECOND, segments: [[T0 + 900_000, T0 + 1_800_000]], rows: 4, bytes: 90, mtime: 2, indexedAt: 2 },
    ]);
    expect(cache.partsOf('other:spot:ETHUSDT:trade:5m')).toEqual([]);
    cache.close();
  });

  it('removePart 只删指定文件', async () => {
    const path = await makePath();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    cache.putPart(SERIES, { file: FIRST, segments: [[T0, T0 + 900_000]], rows: 4, bytes: 100, mtime: 1, indexedAt: 1 });
    cache.putPart(SERIES, { file: SECOND, segments: [[T0 + 900_000, T0 + 1_800_000]], rows: 4, bytes: 90, mtime: 2, indexedAt: 2 });
    cache.removePart(SERIES, FIRST);
    expect(cache.partsOf(SERIES).map((part) => part.file)).toEqual([SECOND]);
    cache.removePart(SERIES, 'missing.parquet');
    expect(cache.partsOf(SERIES)).toHaveLength(1);
    cache.close();
  });

  it('tail 索引：未写过是 undefined，空 tail 与覆盖写都留住', async () => {
    const path = await makePath();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    expect(cache.tailIndex(SERIES)).toBeUndefined();
    cache.setTailIndex(SERIES, { segments: [], rows: 0, bytes: 0, mtime: T0 });
    expect(cache.tailIndex(SERIES)).toEqual({ segments: [], rows: 0, bytes: 0, mtime: T0 });
    cache.setTailIndex(SERIES, { segments: [[T0, T0 + 300_000]], rows: 2, bytes: 12, mtime: T0 + 7 });
    expect(cache.tailIndex(SERIES)).toEqual({ segments: [[T0, T0 + 300_000]], rows: 2, bytes: 12, mtime: T0 + 7 });
    cache.close();
  });

  it('索引跨重开仍在（段是 JSON 文本，多段与中间的洞都保留）', async () => {
    const path = await makePath();
    const segments: [number, number][] = [[T0, T0 + 900_000], [T0 + 1_200_000, T0 + 1_800_000]];
    const first = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    first.putPart(SERIES, { file: FIRST, segments, rows: 8, bytes: 100, mtime: 7, indexedAt: T0 });
    first.setTailIndex(SERIES, { segments: [[T0 + 2_100_000, T0 + 2_400_000]], rows: 2, bytes: 20, mtime: T0 + 9 });
    first.close();
    const reopened = openLakeCache({ path, lakeRoot: root, now: () => 2, warn: () => {} });
    expect(reopened.partsOf(SERIES)).toEqual([{ file: FIRST, segments, rows: 8, bytes: 100, mtime: 7, indexedAt: T0 }]);
    expect(reopened.tailIndex(SERIES)).toEqual({ segments: [[T0 + 2_100_000, T0 + 2_400_000]], rows: 2, bytes: 20, mtime: T0 + 9 });
    reopened.close();
  });

  it('老库（user_version 已是当前版本）打开后也有这两张表', async () => {
    const path = await makePath();
    const first = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    first.close();
    // 模拟这次改动之前建的库：把两张表丢掉，版本保持当前值（打开时不走建库那一支）。
    const legacy = new DatabaseSync(path);
    legacy.exec('DROP TABLE series_part; DROP TABLE series_tail;');
    legacy.close();
    const reopened = openLakeCache({ path, lakeRoot: root, now: () => 2, warn: () => {} });
    reopened.putPart(SERIES, { file: FIRST, segments: [[T0, T0]], rows: 1, bytes: 1, mtime: 1, indexedAt: 1 });
    expect(reopened.partsOf(SERIES)).toHaveLength(1);
    reopened.close();
  });

  it('老库的 series_part 缺 mtime 列时补列，旧行读成 0 且可被覆盖', async () => {
    const path = await makePath();
    const first = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    first.putPart(SERIES, { file: FIRST, segments: [[T0, T0 + 900_000]], rows: 4, bytes: 100, mtime: 123, indexedAt: 1 });
    first.close();
    // 模拟加 mtime 之前建的库：user_version 已是当前版本，但表里没有这一列。
    const legacy = new DatabaseSync(path);
    legacy.exec('ALTER TABLE series_part DROP COLUMN mtime');
    legacy.close();
    const reopened = openLakeCache({ path, lakeRoot: root, now: () => 2, warn: () => {} });
    // 旧行照常可读，mtime 为 0 —— 索引器据此判定「与磁盘不一致」并重读一次。
    expect(reopened.partsOf(SERIES)).toEqual([
      { file: FIRST, segments: [[T0, T0 + 900_000]], rows: 4, bytes: 100, mtime: 0, indexedAt: 1 },
    ]);
    reopened.putPart(SERIES, { file: FIRST, segments: [[T0, T0 + 900_000]], rows: 4, bytes: 100, mtime: 456, indexedAt: 2 });
    expect(reopened.partsOf(SERIES)[0]?.mtime).toBe(456);
    reopened.close();
  });

  it('deleteSeries 一并清掉 part / tail 索引', async () => {
    const path = await makePath();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    cache.putPart(SERIES, { file: FIRST, segments: [[T0, T0 + 900_000]], rows: 4, bytes: 100, mtime: 1, indexedAt: 1 });
    cache.setTailIndex(SERIES, { segments: [[T0, T0]], rows: 1, bytes: 1, mtime: T0 });
    cache.deleteSeries(SERIES);
    expect(cache.partsOf(SERIES)).toEqual([]);
    expect(cache.tailIndex(SERIES)).toBeUndefined();
    cache.close();
  });
});


describe('水位行的身份列', () => {
  const key: SeriesKey = { venue: 'binance', marketType: 'spot', symbol: 'BTCUSDT', kind: 'trade', tf: '1m' };

  it('写入时落五段身份，重开后仍在', async () => {
    const path = await makePath();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    cache.recordBarsTx(seriesIdOf(key), [bar(T0, 1, 1, 1, 1)], facts, key);
    expect(cache.seriesState(seriesIdOf(key))).toMatchObject(key);
    cache.close();

    const reopened = openLakeCache({ path, lakeRoot: root, now: () => 2, warn: () => {} });
    expect(reopened.seriesState(seriesIdOf(key))).toMatchObject(key);
    reopened.close();
  });

  it('旧库的身份列在打开时按 seriesId 回填', async () => {
    const path = await makePath();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    cache.recordBarsTx(seriesIdOf(key), [bar(T0, 1, 1, 1, 1)], facts, key);
    cache.close();

    const raw = new DatabaseSync(path);
    raw.exec("UPDATE series_state SET venue='', market_type='', symbol='', kind='', tf=''");
    raw.close();

    const reopened = openLakeCache({ path, lakeRoot: root, now: () => 2, warn: () => {} });
    expect(reopened.seriesState(seriesIdOf(key))).toMatchObject({
      venue: 'binance', marketType: 'spot', symbol: 'BTCUSDT', kind: 'trade', tf: '1m',
    });
    reopened.close();
  });
});


describe('旧表的加法迁移', () => {
  const key: SeriesKey = { venue: 'binance', marketType: 'spot', symbol: 'ETHUSDT', kind: 'trade', tf: '5m' };

  it('缺身份列的真实旧表被 ALTER 补上并回填', async () => {
    const path = await makePath();
    const first = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    first.recordBarsTx(seriesIdOf(key), [bar(T0, 1, 1, 1, 1)], facts, key);
    first.close();

    // 真的把列删掉：只测 backfill 的话，ALTER 分支永远跑不到。
    const raw = new DatabaseSync(path);
    for (const column of ['venue', 'market_type', 'symbol', 'kind', 'tf']) {
      raw.exec(`ALTER TABLE series_state DROP COLUMN ${column}`);
    }
    raw.close();

    const reopened = openLakeCache({ path, lakeRoot: root, now: () => 2, warn: () => {} });
    expect(reopened.seriesState(seriesIdOf(key))).toMatchObject(key);
    reopened.close();
  });
});
