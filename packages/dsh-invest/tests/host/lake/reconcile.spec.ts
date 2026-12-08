// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openLakeCache } from '../../../src/host/lake/cache.ts';
import { reconcileAll, rebuildCache, listSeries } from '../../../src/host/lake/reconcile.ts';
import { seriesDir, seriesIdOf, tailPath } from '../../../src/host/lake/paths.ts';
import { appendTail } from '../../../src/host/lake/tail.ts';
import { bar, HOT_BARS, type SeriesKey } from '../../../src/host/lake/types.ts';

const key: SeriesKey = { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m' };
const T0 = Date.UTC(2026, 9, 26, 0, 0, 0);
let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

async function setup(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), 'lake-rec-'));
  await mkdir(join(root, '_cache'), { recursive: true });
  await mkdir(seriesDir(root, key), { recursive: true });
  await appendTail(tailPath(root, key), [bar(T0, 1, 1, 1, 1), bar(T0 + 300_000, 2, 2, 2, 2)]);
  return join(root, '_cache', 'lake.sqlite');
}

describe('lake reconcile', () => {
  it('新增目录入库并灌热行', async () => {
    const path = await setup();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    const result = await reconcileAll({ root, cache, warn: () => {} });
    expect(result.added).toBe(1);
    expect(cache.seriesState(seriesIdOf(key))?.lastTs).toBe(T0 + 300_000);
    expect(cache.readBars(seriesIdOf(key), { last: 10 })).toHaveLength(2);
    cache.close();
  });

  it('库落后于文件时以文件为准', async () => {
    const path = await setup();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    cache.setFacts(seriesIdOf(key), { firstTs: T0, lastTs: T0, parts: 0, tailRows: 1, tailBytes: 1, tailMtime: 0 });
    const result = await reconcileAll({ root, cache, warn: () => {} });
    expect(result.dirty).toBe(1);
    expect(cache.seriesState(seriesIdOf(key))?.lastTs).toBe(T0 + 300_000);
    cache.close();
  });

  it('摘要带五段身份，调用方不用再拆 seriesId', async () => {
    const path = await setup();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    await reconcileAll({ root, cache, warn: () => {} });
    const [summary] = await listSeries(cache, { venue: 'binance' });
    expect(summary).toMatchObject({ venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m' });
    cache.close();
  });

  it('目录消失时删除幽灵行', async () => {
    const path = await setup();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    await reconcileAll({ root, cache, warn: () => {} });
    expect(cache.seriesState(seriesIdOf(key))).toBeDefined();
    await rm(seriesDir(root, key), { recursive: true, force: true });
    const again = await reconcileAll({ root, cache, warn: () => {} });
    expect(again.removed).toBe(1);
    expect(await listSeries(cache, {})).toEqual([]);
    cache.close();
  });

  it('rebuildCache 重建后覆盖相同', async () => {
    const path = await setup();
    const cache = openLakeCache({ path, lakeRoot: root, now: () => 1, warn: () => {} });
    await reconcileAll({ root, cache, warn: () => {} });
    cache.close();
    const rebuilt = await rebuildCache({ root, cachePath: path, lakeRoot: root, now: () => 2, warn: () => {} });
    expect(rebuilt.seriesState(seriesIdOf(key))?.lastTs).toBe(T0 + 300_000);
    expect(rebuilt.readBars(seriesIdOf(key), { last: HOT_BARS })).toHaveLength(2);
    rebuilt.close();
  });
});
