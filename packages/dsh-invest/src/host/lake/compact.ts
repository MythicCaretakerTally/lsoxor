// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 压实：tail → 不可变 part，再原子清空 tail。
 *
 * 顺序不能反：写 tmp → fsync → rename → 读回校验 → 清 tail。任何一步失败都**不清
 * tail**，宁可下次重压，也不让一段行情消失。同名 part 已存在时直接跳过写入（幂等键 =
 * tail 原始字节的哈希），但仍要校验并清空 tail。
 *
 * @module dsh-invest/host/lake/compact
 */

import { open, readFile, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { parquetReadObjects, asyncBufferFromFile } from 'hyparquet';
import { parquetWriteFile } from 'hyparquet-writer';
import { listParts, partName, seriesDir, seriesIdOf, tailPath, type PartFile } from './paths.ts';
import { segmentsOf } from './segments.ts';
import { withSeriesLock } from './serial.ts';
import { clearTail, readTail } from './tail.ts';
import { barFromJson, dataFor, lakeTimeframeMs, type Bar, type LakeCache, type SeriesKey, type SeriesTailIndex } from './types.ts';

/** 压实写盘的可注入面（测试制造失败用）。 */
export interface CompactIO {
  writeParquet(file: string, columnData: unknown): void;
  syncFile(file: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(file: string): Promise<void>;
}

/** 压实依赖。`cache` 缺省时只改磁盘，覆盖索引留给按需索引器补。 */
interface CompactDeps {
  readonly root: string;
  readonly now?: () => number;
  readonly io?: CompactIO;
  readonly cache?: LakeCache;
}

/** 合并依赖。 */
interface MergeDeps {
  readonly root: string;
  readonly now?: () => number;
  readonly io?: CompactIO;
  readonly maxParts?: number;
  readonly cache?: LakeCache;
}

/**
 * 清空 tail 后写的索引行：`segments: []` 表示「tail 已清空」，不是「还没索引过」。
 * 与索引器对空 tail 的口径一致（零值，不 stat 清空后的文件）。
 */
const EMPTY_TAIL: SeriesTailIndex = { segments: [], rows: 0, bytes: 0, mtime: 0 };

const DEFAULT_IO: CompactIO = {
  writeParquet: (file, columnData) => {
    parquetWriteFile({ filename: file, columnData: columnData as never });
  },
  syncFile: async (file) => {
    const handle = await open(file, 'r+');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  },
  rename,
  unlink,
};

/** 阈值：2000 行 / 1 MB / 距上次压实 6h 且有新行。 */
export function thresholdReached(
  facts: { rows: number; bytes: number },
  lastCompactedAt: number,
  now: number,
): boolean {
  if (facts.rows <= 0) return false;
  return facts.rows >= 2000 || facts.bytes >= 1_048_576 || now - lastCompactedAt > 21_600_000;
}

/** 压实一个序列；空 tail 返回 `null`。 */
export async function compactSeries(
  deps: CompactDeps,
  key: SeriesKey,
): Promise<PartFile | null> {
  return withSeriesLock(seriesIdOf(key), () => compactUnlocked(deps, key));
}

async function compactUnlocked(deps: CompactDeps, key: SeriesKey): Promise<PartFile | null> {
  const io = deps.io ?? DEFAULT_IO;
  const now = deps.now ?? Date.now;
  const seriesId = seriesIdOf(key);
  const path = tailPath(deps.root, key);
  const raw = await readFile(path).catch(() => undefined);
  if (raw === undefined || raw.length === 0) return null;

  const bars = dedupe(await readTail(path));
  if (bars.length === 0) return null;

  const dir = seriesDir(deps.root, key);
  const parts = await listParts(dir);
  const min = bars[0]!.eventTime;
  const max = bars[bars.length - 1]!.eventTime;
  const overlapping = parts.filter((part) => part.firstTs <= max && part.lastTs >= min);

  let mergedBars = bars;
  if (overlapping.length > 0) {
    const oldBars: Bar[] = [];
    const barsByPart = new Map<string, Bar[]>();
    for (const part of overlapping) {
      const partBars = await readPartBars(part.path);
      barsByPart.set(part.path, partBars);
      oldBars.push(...partBars);
    }
    mergedBars = dedupe([...oldBars, ...bars]);
    if (mergedBars.length === oldBars.length) {
      // tail 里的每一根都已在 part 中：只清 tail，不重写文件（重跑幂等）。
      await clearTail(path);
      deps.cache?.setTailIndex(seriesId, EMPTY_TAIL);
      // 顺手刷新 covered 的索引行：tail 已清，崩溃窗口里旧段不能继续冒充覆盖。
      const covered = overlapping[overlapping.length - 1]!;
      return indexPart(deps.cache, seriesId, key, covered.path, covered.name, barsByPart.get(covered.path)!, now());
    }
  }
  const name = partName(mergedBars[0]!.eventTime, mergedBars[mergedBars.length - 1]!.eventTime);
  const final = join(dir, name);

  if (await stat(final).then(() => true, () => false)) {
    const existing = await readPartBars(final);
    if (sameBars(existing, mergedBars)) {
      await verify(final, mergedBars.length, mergedBars[0]!.eventTime, mergedBars[mergedBars.length - 1]!.eventTime);
      await clearTail(path);
      deps.cache?.setTailIndex(seriesId, EMPTY_TAIL);
      await unlinkOverlapping(io, deps.cache, seriesId, overlapping, final);
      return indexPart(deps.cache, seriesId, key, final, name, mergedBars, now());
    }
    // 同名但内容不同（tail 修正过同一区间）：覆盖写，不能跳过。
  }

  const tmp = `${final}.tmp`;
  try {
    io.writeParquet(tmp, dataFor(key.kind, mergedBars));
    await io.syncFile(tmp);
    await io.rename(tmp, final);
  } catch (error) {
    await io.unlink(tmp).catch(() => undefined);
    throw error;
  }

  await verify(final, mergedBars.length, mergedBars[0]!.eventTime, mergedBars[mergedBars.length - 1]!.eventTime);
  await clearTail(path);
  deps.cache?.setTailIndex(seriesId, EMPTY_TAIL);
  await unlinkOverlapping(io, deps.cache, seriesId, overlapping, final);
  return indexPart(deps.cache, seriesId, key, final, name, mergedBars, now());
}

/**
 * 删掉被新 part 吞并的旧 part，并同步删索引行。
 *
 * 索引行不删的话旧 part 的段会继续冒充覆盖（洞也就永远补不上），直到下一次索引器补扫。
 */
async function unlinkOverlapping(
  io: CompactIO,
  cache: LakeCache | undefined,
  seriesId: string,
  overlapping: readonly PartFile[],
  final: string,
): Promise<void> {
  for (const part of overlapping) {
    if (part.path === final) continue;
    await io.unlink(part.path);
    cache?.removePart(seriesId, part.name);
  }
}

/**
 * 写 part 索引行，并把同一份 stat 结果装成 `PartFile`。
 *
 * `bytes`/`mtime` 必须取自同一次 stat：索引器只在两者都与磁盘一致时才跳过重读。
 */
async function indexPart(
  cache: LakeCache | undefined,
  seriesId: string,
  key: SeriesKey,
  file: string,
  name: string,
  bars: readonly Bar[],
  indexedAt: number,
): Promise<PartFile> {
  const info = await stat(file);
  cache?.putPart(seriesId, {
    file: name,
    segments: segmentsOf(bars.map((value) => value.eventTime), lakeTimeframeMs(key.tf)),
    rows: bars.length,
    bytes: info.size,
    mtime: info.mtimeMs,
    indexedAt,
  });
  return {
    path: file,
    name,
    firstTs: bars[0]!.eventTime,
    lastTs: bars[bars.length - 1]!.eventTime,
    bytes: info.size,
    mtimeMs: info.mtimeMs,
  };
}

function sameBars(left: Bar[], right: Bar[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((bar, index) => {
    const other = right[index]!;
    return bar.eventTime === other.eventTime
      && bar.open === other.open && bar.high === other.high
      && bar.low === other.low && bar.close === other.close
      && (bar.volume ?? NaN) === (other.volume ?? NaN)
      && (bar.amount ?? NaN) === (other.amount ?? NaN);
  });
}

async function verify(file: string, rows: number, firstTs: number, lastTs: number): Promise<void> {
  const read = await parquetReadObjects({ file: await asyncBufferFromFile(file), columns: ['eventTime'] });
  if (read.length !== rows) throw new Error(`lake: 压实校验失败（行数 ${read.length} ≠ ${rows}）`);
  const times = read.map((row) => Number(row['eventTime'])).sort((a, b) => a - b);
  if (times[0] !== firstTs || times[times.length - 1] !== lastTs) {
    throw new Error('lake: 压实校验失败（首尾时间不一致）');
  }
}

function dedupe(bars: readonly Bar[]): Bar[] {
  const byTime = new Map<number, Bar>();
  for (const value of bars) byTime.set(value.eventTime, value);
  return [...byTime.values()].sort((a, b) => a.eventTime - b.eventTime);
}

/** 读一个 part 的全部 bar（合并用）。 */
export async function readPartBars(file: string): Promise<Bar[]> {
  const rows = await parquetReadObjects({ file: await asyncBufferFromFile(file) });
  const out: Bar[] = [];
  for (const row of rows) {
    const value = barFromJson({
      eventTime: Number(row['eventTime']),
      open: Number(row['open']),
      high: Number(row['high']),
      low: Number(row['low']),
      close: Number(row['close']),
      ...(Number.isNaN(Number(row['volume'])) ? {} : { volume: Number(row['volume']) }),
      ...(Number.isNaN(Number(row['amount'])) ? {} : { amount: Number(row['amount']) }),
      ...(Number.isNaN(Number(row['openInterest'])) ? {} : { openInterest: Number(row['openInterest']) }),
    });
    if (value !== undefined) out.push(value);
  }
  return out;
}

/**
 * 合并相邻小 part：part 数超过 `maxParts` 时，取 bytes 之和最小的相邻对合并。
 *
 * 顺序：写 tmp → fsync → rename → 校验 → unlink 旧。校验失败保留旧文件。
 */
export async function mergeParts(
  deps: MergeDeps,
  key: SeriesKey,
): Promise<readonly PartFile[]> {
  return withSeriesLock(seriesIdOf(key), () => mergeUnlocked(deps, key));
}

async function mergeUnlocked(deps: MergeDeps, key: SeriesKey): Promise<readonly PartFile[]> {
  const io = deps.io ?? DEFAULT_IO;
  const now = deps.now ?? Date.now;
  const seriesId = seriesIdOf(key);
  const maxParts = deps.maxParts ?? 12;
  const dir = seriesDir(deps.root, key);
  let parts: PartFile[] = [...(await listParts(dir))];
  while (parts.length > maxParts) {
    let bestIndex = 0;
    let bestBytes = Number.POSITIVE_INFINITY;
    for (let index = 0; index < parts.length - 1; index += 1) {
      const sum = parts[index]!.bytes + parts[index + 1]!.bytes;
      if (sum < bestBytes) {
        bestBytes = sum;
        bestIndex = index;
      }
    }
    const left = parts[bestIndex]!;
    const right = parts[bestIndex + 1]!;
    const bars = dedupe([...(await readPartBars(left.path)), ...(await readPartBars(right.path))]);
    const name = partName(bars[0]!.eventTime, bars[bars.length - 1]!.eventTime);
    const final = join(dir, name);
    const tmp = `${final}.tmp`;
    try {
      io.writeParquet(tmp, dataFor(key.kind, bars));
      await io.syncFile(tmp);
      await io.rename(tmp, final);
      await verify(final, bars.length, bars[0]!.eventTime, bars[bars.length - 1]!.eventTime);
    } catch (error) {
      await io.unlink(tmp).catch(() => undefined);
      throw error;
    }
    await io.unlink(left.path);
    await io.unlink(right.path);
    deps.cache?.removePart(seriesId, left.name);
    deps.cache?.removePart(seriesId, right.name);
    parts = parts.filter((part) => part !== left && part !== right);
    parts.push(await indexPart(deps.cache, seriesId, key, final, name, bars, now()));
    parts.sort((a, b) => a.firstTs - b.firstTs);
  }
  return parts;
}
