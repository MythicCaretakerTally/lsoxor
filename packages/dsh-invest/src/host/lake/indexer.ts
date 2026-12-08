// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 按需索引：把 part 与 tail 的**真实覆盖**读进缓存。
 *
 * 只重读「索引行与磁盘不一致」的 part：`bytes` 与 `mtime` 都对得上才跳过。不能只比文件名
 * —— 压实会用**同名文件覆盖写**（tail 修正过同一区间），只比名字会让旧覆盖永远留在索引里，
 * 中间的洞也就永远补不上。目录里出现而索引里没有的 part 可能是崩溃窗口（rename 成功、
 * 索引未写），同样要补扫。
 *
 * 读不出的 part 返回**文件名区间**作为 `unknown`：不知道里面覆盖了什么，就绝不写索引
 * 假装连续。**解码/解析失败**（文件内容坏了）才隔离成 `<name>.corrupt` —— 不隔离的话它
 * 每次都会被重读，而且任何与它重叠的压实都会在 `readPartBars` 上抛错，那条序列就永远
 * 压不了。I/O 失败（EACCES/EMFILE/EIO…）是瞬态的，只记 unknown 并保留文件，否则一次
 * 读忙就会把一段完好的数据改名成「坏文件」。
 *
 * 「未知」与「缺失」在下载端是两件事 —— 前者不该被当作可跳过的空洞。
 *
 * @module dsh-invest/host/lake/indexer
 */

import { rename } from 'node:fs/promises';
import { readPartBars } from './compact.ts';
import { listPartsDetailed, listSeriesDirs, seriesDir, seriesIdOf, tailPath, type PartFile } from './paths.ts';
import { mergeSegments, segmentsOf, type Segment } from './segments.ts';
import { withSeriesLock } from './serial.ts';
import { tailIndexOf } from './tail.ts';
import { lakeTimeframeMs, type Bar, type LakeCache, type SeriesKey } from './types.ts';

/** 索引器依赖。 */
export interface IndexerDeps {
  readonly root: string;
  readonly cache: LakeCache;
  readonly warn: (message: string) => void;
  /** 测试注入；缺省读真 parquet。 */
  readonly readPart?: (path: string) => Promise<Bar[]>;
  /**
   * 索引租约（毫秒）：同一序列在租约期内被实扫过，就直接用索引、不再列目录。
   *
   * **只该给读面用**（页面每几秒轮询一次进度）。缺省 `0` = 每次实扫：调度器要的是
   * 这一拍的事实，而且它自己就会写索引，不需要租约。租约期内用户手改目录最多延迟
   * 一个租约才出现在读面上 —— 想立刻看到就点「重新索引」。
   */
  readonly indexLeaseMs?: number;
}

/**
 * 一次索引的结果。
 *
 * `complete === false` 表示 part 目录**没读全**（权限、IO、路径不是目录，或有文件 stat
 * 失败）：此时 `partsOf` 里没有的行不代表文件不存在，覆盖查询不能把区间判成 `missing`，
 * 只能保守地记 `unknown`。
 */
export interface IndexResult {
  /** 读不出的 part 的文件名区间（不写进覆盖索引）。 */
  readonly unknown: Segment[];
  /** 目录是否读全。 */
  readonly complete: boolean;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 索引租约：序列 → 最后一次实扫目录的时刻。
 *
 * 挂在**缓存对象**上而不是模块级变量：缓存重建（`rebuildCache`）就该重新对账，
 * 继承旧库的租约会让新索引一直不被填满。WeakMap 让这份状态随缓存一起消失。
 */
const indexLeases = new WeakMap<LakeCache, Map<string, number>>();

/**
 * 读 part 失败是「文件内容坏了」还是「这次读不出来」。
 *
 * Node 的 fs 错误都带 errno `code`（EACCES/EMFILE/EIO/ENOENT…）；parquet 解码/解析失败
 * 是裸 `Error`。只有后者能证明文件内容不可用 —— 把瞬态 I/O 错误当成坏文件隔离，会让一段
 * 完好但暂时读不出的数据永远消失。
 */
function isIoFailure(error: unknown): boolean {
  return typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string';
}

/**
 * 隔离读不出的 part：改名到 `<name>.corrupt`（不在 part 命名规则里，`listParts` 会跳过）。
 *
 * 不删文件：「这段区间读不出」的证据比空间值钱，用户/后续任务还能拿它排查。
 *
 * @returns 供告警拼接的说明（成功时是目标文件名，失败时是失败原因）。
 */
async function quarantine(part: PartFile): Promise<string> {
  try {
    await rename(part.path, `${part.path}.corrupt`);
    return `已隔离为 ${part.name}.corrupt`;
  } catch (error) {
    return `隔离失败: ${describe(error)}`;
  }
}

async function indexUnlocked(deps: IndexerDeps, key: SeriesKey, seriesId: string): Promise<IndexResult> {
  deps.cache.ensureSeriesIdentity(seriesId, key);
  const dir = seriesDir(deps.root, key);
  const listing = await listPartsDetailed(dir);
  const cached = new Map(deps.cache.partsOf(seriesId).map((part) => [part.file, part]));
  const present = new Set(listing.parts.map((part) => part.name));
  const tfMs = lakeTimeframeMs(key.tf);
  const unknown: Segment[] = [];
  const readPart = deps.readPart ?? readPartBars;

  for (const part of listing.parts) {
    const indexed = cached.get(part.name);
    if (indexed !== undefined && indexed.bytes === part.bytes && indexed.mtime === part.mtimeMs) continue;
    try {
      const bars = await readPart(part.path);
      deps.cache.putPart(seriesId, {
        file: part.name,
        segments: segmentsOf(bars.map((value) => value.eventTime), tfMs),
        rows: bars.length,
        bytes: part.bytes,
        mtime: part.mtimeMs,
        indexedAt: Date.now(),
      });
    } catch (error) {
      unknown.push([part.firstTs, part.lastTs]);
      // 旧行对应的可能正是这个读不出的文件：先删掉，不能让它继续冒充覆盖。
      deps.cache.removePart(seriesId, part.name);
      if (isIoFailure(error)) {
        deps.warn(`[lake] part 读取失败（I/O，保留文件），覆盖记为 unknown ${part.name}: ${describe(error)}`);
      } else {
        deps.warn(`[lake] part 解码失败（${await quarantine(part)}），覆盖记为 unknown ${part.name}: ${describe(error)}`);
      }
    }
  }

  if (listing.complete) {
    for (const file of cached.keys()) {
      if (!present.has(file)) deps.cache.removePart(seriesId, file);
    }
  } else {
    // 读不全的目录里「没列出来的文件」不等于「已删除的文件」：保留旧行等下一次列举。
    deps.warn(`[lake] part 目录未读全，保留已有索引 ${dir}: ${listing.error === undefined ? '有文件无法 stat' : describe(listing.error)}`);
  }

  deps.cache.setTailIndex(seriesId, await tailIndexOf(tailPath(deps.root, key), tfMs));
  return { unknown: mergeSegments(unknown), complete: listing.complete };
}

/**
 * 索引一个序列。
 *
 * 顺序：补扫不一致的 part → 删掉文件已不在的索引行 → 重算 tail 索引。
 * 索引行的存在性只由目录与可读性决定：文件不在了就删；读不出的 part 也删掉旧行
 * （旧行可能正好属于这个读不出的文件，不能让它继续冒充覆盖）。
 *
 * @returns `unknown` 是读不出的 part 的**文件名区间**（不写进覆盖索引）；`complete` 为
 * `false` 时目录没读全，调用方不能把索引里没有的区间当成缺失。两者都不可忽略。
 */
export async function indexSeries(deps: IndexerDeps, key: SeriesKey): Promise<IndexResult> {
  const seriesId = seriesIdOf(key);
  const leaseMs = deps.indexLeaseMs ?? 0;
  if (leaseMs > 0) {
    const at = indexLeases.get(deps.cache)?.get(seriesId);
    if (at !== undefined && Date.now() - at < leaseMs) return { unknown: [], complete: true };
  }
  const result = await withSeriesLock(seriesId, () => indexUnlocked(deps, key, seriesId));
  // 目录没读全的那次不续租：下一次读必须重扫，否则「不知道」会在租约期内被当成「没变」。
  if (leaseMs > 0 && result.complete) {
    let leases = indexLeases.get(deps.cache);
    if (leases === undefined) {
      leases = new Map();
      indexLeases.set(deps.cache, leases);
    }
    leases.set(seriesId, Date.now());
  }
  return result;
}

/**
 * 遍历湖里所有序列目录并逐个索引。
 *
 * @returns `indexed` 是走过的序列数（含只有 tail、没有 part 的序列）。
 */
export async function indexAll(deps: IndexerDeps): Promise<{ indexed: number }> {
  let indexed = 0;
  for await (const key of listSeriesDirs(deps.root)) {
    await indexSeries(deps, key);
    indexed += 1;
  }
  return { indexed };
}
