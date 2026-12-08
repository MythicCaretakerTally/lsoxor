/**
 * 写入编排：唯一把 bar 落到 tail + 热缓存的入口。
 *
 * 顺序固定：校验/去重 → 追加 tail（fsync 后才继续）→ 一个事务写热行与水位。
 * `append` 抛错原样上抛（磁盘满是不能吞的事实）；缓存写失败只 warn（它是派生副本）。
 *
 * @module dsh-invest/host/lake/record
 */

import type { Bar, RangeSpec } from '../../shared/market/series.ts';
import { coverageOf, type SeriesCoverage } from './coverage.ts';
import { mkdir, stat } from 'node:fs/promises';
import { seriesDir, seriesIdOf, tailPath } from './paths.ts';
import { readSeries } from './read.ts';
import { appendTail, tailIndexOf } from './tail.ts';
import { withSeriesLock } from './serial.ts';
import { lakeTimeframeMs, validateBar, type LakeCache, type SeriesKey } from './types.ts';

/** 写入依赖。 */
export interface RecordDeps {
  readonly root: string;
  readonly cache: LakeCache;
  readonly warn: (message: string) => void;
  readonly now: () => number;
  /** 测试注入；缺省是真的 tail 追加。 */
  readonly append?: typeof appendTail;
}

/** 落一批 bar。 */
export async function recordBars(
  deps: RecordDeps,
  key: SeriesKey,
  bars: readonly Bar[],
): Promise<{ accepted: number }> {
  const byTime = new Map<number, Bar>();
  for (const value of bars) {
    if (validateBar(value) !== undefined) continue;
    byTime.set(value.eventTime, value);
  }
  const list = [...byTime.values()].sort((a, b) => a.eventTime - b.eventTime);
  if (list.length === 0) return { accepted: 0 };

  await withSeriesLock(seriesIdOf(key), async () => {
    await mkdir(seriesDir(deps.root, key), { recursive: true });
    const path = tailPath(deps.root, key);
    await (deps.append ?? appendTail)(path, list);

    // tail 才是事实：索引按**整条 tail** 重算（新追加的那几根会把相邻的旧段连起来）。
    const info = await stat(path).catch(() => undefined);
    try {
      deps.cache.setTailIndex(seriesIdOf(key), await tailIndexOf(path, lakeTimeframeMs(key.tf)));
    } catch (error) {
      // 缓存是派生副本：写不进去不能让一次已经 fsync 的追加变成失败。
      deps.warn(`[lake] tail 索引写入失败（tail 已是事实）: ${error instanceof Error ? error.message : String(error)}`);
    }

    const coverage = await coverageOf(deps.root, key);
    if (coverage !== undefined) {
      deps.cache.recordBarsTx(seriesIdOf(key), list, {
        firstTs: coverage.firstTs,
        lastTs: coverage.lastTs,
        parts: coverage.parts,
        tailRows: coverage.tailRows,
        tailBytes: info?.size ?? 0,
        tailMtime: info?.mtimeMs ?? 0,
      }, key);
    }
  });
  return { accepted: list.length };
}

/** 对外存储面（spec §12.3 的接缝）。 */
export interface BarStore {
  read(key: SeriesKey, range: RangeSpec): Promise<readonly Bar[]>;
  append(key: SeriesKey, bars: readonly Bar[]): Promise<{ accepted: number }>;
  coverage(key: SeriesKey): Promise<SeriesCoverage | undefined>;
}

/** 把三个函数包成接缝，不加新逻辑。 */
export function createBarStore(deps: RecordDeps): BarStore {
  return {
    read: (key, range) => readSeries({ root: deps.root, cache: deps.cache }, key, range),
    append: (key, bars) => recordBars(deps, key, bars),
    coverage: (key) => coverageOf(deps.root, key),
  };
}
