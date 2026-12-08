/**
 * 启动对账与缓存重建。
 *
 * 只对账、不修补：以文件为准，比较 `last_ts` / tail 的字节数与 mtime；不一致就重算
 * 该序列（`HOT_BARS` 根 + 水位）。目录消失时**删掉幽灵行**——缓存里不该有已经不存在的
 * 序列。每序列之间让出事件循环，避免同步 SQLite 阻塞太久。
 *
 * @module dsh-invest/host/lake/reconcile
 */

import { rename } from 'node:fs/promises';
import { coverageOf } from './coverage.ts';
import { openLakeCache } from './cache.ts';
import { listSeriesDirs, seriesIdOf, seriesKeyOf, tailPath } from './paths.ts';
import { readSeries } from './read.ts';
import { tailFacts } from './tail.ts';
import { HOT_BARS, type LakeCache, type SeriesKey, type SeriesSummary } from './types.ts';

function yieldTurn(): Promise<void> {
  return new Promise((resolve) => { setImmediate(resolve); });
}

async function reload(root: string, cache: LakeCache, key: SeriesKey): Promise<void> {
  const seriesId = seriesIdOf(key);
  const coverage = await coverageOf(root, key);
  if (coverage === undefined) return;
  const factsInfo = await tailFacts(tailPath(root, key));
  const facts = {
    firstTs: coverage.firstTs,
    lastTs: coverage.lastTs,
    parts: coverage.parts,
    tailRows: coverage.tailRows,
    tailBytes: factsInfo?.bytes ?? 0,
    tailMtime: factsInfo?.mtimeMs ?? 0,
  };
  cache.setFacts(seriesId, facts, key);
  const bars = await readSeries({ root }, key, { last: HOT_BARS });
  if (bars.length > 0) cache.recordBarsTx(seriesId, bars, facts, key);
}

/** 全量对账。 */
export async function reconcileAll(deps: {
  readonly root: string;
  readonly cache: LakeCache;
  readonly warn: (message: string) => void;
}): Promise<{ checked: number; dirty: number; added: number; removed: number }> {
  let checked = 0;
  let dirty = 0;
  let added = 0;
  let removed = 0;
  const seen = new Set<string>();

  for await (const key of listSeriesDirs(deps.root)) {
    checked += 1;
    const seriesId = seriesIdOf(key);
    seen.add(seriesId);
    try {
      const coverage = await coverageOf(deps.root, key);
      const info = await tailFacts(tailPath(deps.root, key));
      const state = deps.cache.seriesState(seriesId);
      if (coverage === undefined) {
        if (state !== undefined) {
          deps.cache.deleteSeries(seriesId);
          removed += 1;
        }
      } else if (state === undefined) {
        added += 1;
        await reload(deps.root, deps.cache, key);
      } else if (state.lastTs !== coverage.lastTs
        || state.tailBytes !== (info?.bytes ?? 0)
        || state.tailMtime !== (info?.mtimeMs ?? 0)) {
        dirty += 1;
        await reload(deps.root, deps.cache, key);
      }
    } catch (error) {
      deps.warn(`[lake] 对账失败 ${seriesId}: ${error instanceof Error ? error.message : String(error)}`);
    }
    await yieldTurn();
  }

  for (const state of deps.cache.allSeries()) {
    if (seen.has(state.seriesId)) continue;
    deps.cache.deleteSeries(state.seriesId);
    removed += 1;
  }
  return { checked, dirty, added, removed };
}

/** 删库重建：旧文件改名保留，新库全量对账。调用方负责先关闭旧缓存。 */
export async function rebuildCache(deps: {
  readonly root: string;
  readonly cachePath: string;
  readonly lakeRoot: string;
  readonly now?: () => number;
  readonly warn: (message: string) => void;
}): Promise<LakeCache> {
  const now = deps.now ?? Date.now;
  await rename(deps.cachePath, `${deps.cachePath}.rebuild-${now()}`).catch(() => undefined);
  const cache = openLakeCache({ path: deps.cachePath, lakeRoot: deps.lakeRoot, now, warn: deps.warn });
  await reconcileAll({ root: deps.root, cache, warn: deps.warn });
  return cache;
}

/** 控制面用：从缓存的水位列序列。 */
export async function listSeries(cache: LakeCache, query: { venue?: string; symbol?: string }): Promise<SeriesSummary[]> {
  return cache.allSeries()
    .filter((state) => {
      if (query.venue === undefined && query.symbol === undefined) return true;
      const key = seriesKeyOf(state);
      if (key === undefined) return false;
      if (query.venue !== undefined && key.venue !== query.venue) return false;
      if (query.symbol !== undefined && key.symbol !== query.symbol) return false;
      return true;
    })
    .map((state) => {
      const key = seriesKeyOf(state);
      return {
        seriesId: state.seriesId,
        venue: key?.venue ?? '',
        marketType: key?.marketType ?? '',
        symbol: key?.symbol ?? '',
        kind: key?.kind ?? '',
        tf: key?.tf ?? '',
        firstTs: state.firstTs,
        lastTs: state.lastTs,
        parts: state.parts,
        tailRows: state.tailRows,
        bytes: state.bytes,
      };
    });
}
