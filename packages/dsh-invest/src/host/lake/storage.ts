// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 存储面的事实汇总：`GET /lake/storage` 的唯一实现。
 *
 * 只读 SQLite 索引（`series_part` / `series_tail` / `series_state`），**不遍历湖目录**。
 * 旧实现为每条序列 readdir + stat + 解析 tail；真实湖上几万文件会超过宿主请求超时
 * （signal timed out）。索引由 record/index/compact 维护，已经是盘上事实的摘要；
 * 未索引的旧文件要等 reindex 后才进入统计。
 *
 * 元数据两处各走一次目录：`_meta`（多为空目录）与 `_state`
 * （`invest.sqlite`：Intent / 结算 / 完成 / 抑制 / attempt）。`total` =
 * parts + tail + cache + meta。per-market 的 `bytes` 只含 parts + tail。
 *
 * @module dsh-invest/host/lake/storage
 */

import { readdir, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { thresholdReached } from './compact.ts';
import { marketKeyOf, seriesIdOf, seriesKeyOf } from './paths.ts';
import type { LakeCache, SeriesKey } from './types.ts';

/** 存储汇总依赖。 */
export interface StorageDeps {
  readonly root: string;
  readonly cache: LakeCache;
  readonly now?: () => number;
  /** 当前 Intent 想要的序列；即使还没索引，也要出现在汇总里（0 字节）。 */
  readonly knownSeries?: readonly SeriesKey[];
}

/** 字节分解。 */
export interface StorageBytes {
  readonly parts: number;
  readonly tail: number;
  readonly cache: number;
  /** `_meta` 与 `_state`（`invest.sqlite`）的字节；不是每序列旁车。 */
  readonly meta: number;
  readonly total: number;
}

/** 一个市场的占用。 */
export interface MarketStorage {
  readonly venue: string;
  readonly marketType: string;
  readonly series: number;
  readonly bytes: { readonly parts: number; readonly tail: number; readonly total: number };
  /** 盘上存在、但索引行缺失或过期的 part 数（reindex 可消）。 */
  readonly unknownParts: number;
  readonly unindexedSeries: number;
}

/** 一条待压实候选。 */
export interface CompactionCandidate {
  readonly seriesId: string;
  readonly tailRows: number;
  readonly tailBytes: number;
  readonly lastCompactedAt: number;
}

/** `GET /lake/storage` 的数据部分。 */
export interface StorageSnapshot {
  readonly bytes: StorageBytes;
  readonly markets: readonly MarketStorage[];
  readonly compaction: {
    readonly candidates: readonly CompactionCandidate[];
    readonly count: number;
    readonly tailBytes: number;
  };
  readonly cache: { readonly bytes: number; readonly series: number };
  readonly series: {
    readonly total: number;
    readonly indexed: number;
    readonly unindexed: number;
    readonly unknown: number;
    /** 当前 Intent 想要的序列数；与覆盖面板同口径。 */
    readonly wanted: number;
  };
  /** 湖根所在卷的可用字节；取不到（卷/权限/平台）时为 `null`。 */
  readonly freeBytes: number | null;
}

/**
 * 同根并发请求共享一次汇总。存储面板可能在切 tab 时被多个挂载同时触发；单飞
 * 让它们只跑一条 SQL，且不引入 TTL 缓存（不会拿到旧快照）。
 */
const inflight = new Map<string, Promise<StorageSnapshot>>();

/** 汇总一次。 */
export function storageSnapshot(deps: StorageDeps): Promise<StorageSnapshot> {
  const running = inflight.get(deps.root);
  if (running !== undefined) return running;
  const task = computeStorageSnapshot(deps).finally(() => { inflight.delete(deps.root); });
  inflight.set(deps.root, task);
  return task;
}

async function computeStorageSnapshot(deps: StorageDeps): Promise<StorageSnapshot> {
  const now = deps.now ?? Date.now;
  const markets = new Map<string, { venue: string; marketType: string; series: number; parts: number; tail: number; unknownParts: number; unindexedSeries: number }>();
  const candidates: CompactionCandidate[] = [];
  let partTotal = 0;
  let tailTotal = 0;
  let indexed = 0;
  let unindexed = 0;
  const seen = new Set<string>();

  /*
   * 只读 SQLite 索引，不遍历整个湖。旧的实现为每条序列 readdir + stat + 解析 tail，
   * 真实湖上几万文件会超过宿主请求超时（signal timed out）。索引由 record/index/compact
   * 维护，已经是「盘上有什么」的可信摘要；未索引的旧文件要等 reindex 后才进入统计。
   */
  for (const row of deps.cache.storageRows()) {
    const seriesId = row.seriesId;
    seen.add(seriesId);
    const key = seriesKeyOf(row);
    if (key === undefined) continue;
    const parts = row.partBytes;
    const tail = row.tailBytes;
    const tailRows = row.tailRows;
    const lastCompactedAt = row.lastCompactedAt;
    indexed += 1;
    partTotal += parts;
    tailTotal += tail;

    const bucketKey = marketKeyOf(key.venue, key.marketType);
    const bucket = markets.get(bucketKey) ?? {
      venue: key.venue, marketType: key.marketType,
      series: 0, parts: 0, tail: 0, unknownParts: 0, unindexedSeries: 0,
    };
    bucket.series += 1;
    bucket.parts += parts;
    bucket.tail += tail;
    markets.set(bucketKey, bucket);

    if (tailRows > 0 && thresholdReached(
      { rows: tailRows, bytes: tail },
      lastCompactedAt,
      now(),
    )) {
      candidates.push({ seriesId, tailRows, tailBytes: tail, lastCompactedAt });
    }
  }

  const known = new Map<string, SeriesKey>();
  for (const key of deps.knownSeries ?? []) {
    try { known.set(seriesIdOf(key), key); } catch { /* 非法路径段 */ }
  }
  for (const [seriesId, key] of known) {
    if (seen.has(seriesId)) continue;
    unindexed += 1;
    const bucketKey = marketKeyOf(key.venue, key.marketType);
    const bucket = markets.get(bucketKey) ?? {
      venue: key.venue, marketType: key.marketType,
      series: 0, parts: 0, tail: 0, unknownParts: 0, unindexedSeries: 0,
    };
    bucket.series += 1;
    bucket.unindexedSeries += 1;
    markets.set(bucketKey, bucket);
  }

  candidates.sort((left, right) =>
    right.tailBytes - left.tailBytes || compareText(left.seriesId, right.seriesId));
  const cacheBytes = deps.cache.dbBytes();
  const marketList = [...markets.values()]
    .sort((left, right) => compareText(left.venue, right.venue) || compareText(left.marketType, right.marketType))
    .map((bucket) => ({
      venue: bucket.venue,
      marketType: bucket.marketType,
      series: bucket.series,
      bytes: { parts: bucket.parts, tail: bucket.tail, total: bucket.parts + bucket.tail },
      unknownParts: bucket.unknownParts,
      unindexedSeries: bucket.unindexedSeries,
    }));

  const metaBytes = await dirBytes(join(deps.root, '_meta')) + await dirBytes(join(deps.root, '_state'));
  return {
    bytes: {
      parts: partTotal,
      tail: tailTotal,
      cache: cacheBytes,
      meta: metaBytes,
      total: partTotal + tailTotal + cacheBytes + metaBytes,
    },
    markets: marketList,
    compaction: {
      candidates,
      count: candidates.length,
      tailBytes: candidates.reduce((sum, candidate) => sum + candidate.tailBytes, 0),
    },
    cache: { bytes: cacheBytes, series: deps.cache.seriesCount() },
    series: { total: indexed + unindexed, indexed, unindexed, unknown: 0, wanted: known.size },
    freeBytes: await freeBytesOf(deps.root),
  };
}

/** 一棵目录树里普通文件的字节和；不存在按 0（`_meta` 还没建是正常状态）。 */
async function dirBytes(path: string): Promise<number> {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => undefined);
  if (entries === undefined) return 0;
  let total = 0;
  for (const entry of entries) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) {
      total += await dirBytes(child);
    } else if (entry.isFile()) {
      total += (await stat(child).catch(() => undefined))?.size ?? 0;
    }
  }
  return total;
}

async function freeBytesOf(root: string): Promise<number | null> {
  try {
    const info = await statfs(root);
    return info.bavail * info.bsize;
  } catch {
    return null;
  }
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
