// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { parquetWriteFile } from 'hyparquet-writer';
import { afterEach, describe, expect, it } from 'vitest';
import { openLakeCache } from '../../../src/host/lake/cache.ts';
import { indexAll, indexSeries } from '../../../src/host/lake/indexer.ts';
import { partName, seriesDir, seriesIdOf, tailPath } from '../../../src/host/lake/paths.ts';
import { appendTail, clearTail } from '../../../src/host/lake/tail.ts';
import { bar, dataFor, lakeTimeframeMs, type Bar, type LakeCache, type SeriesKey } from '../../../src/host/lake/types.ts';

const key: SeriesKey = { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m' };
const other: SeriesKey = { ...key, symbol: 'ETHUSDT' };
const TF = lakeTimeframeMs(key.tf);
const T0 = Date.UTC(2026, 9, 26, 0, 0, 0);

let root = '';
let cache: LakeCache | undefined;

afterEach(async () => {
  cache?.close();
  cache = undefined;
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

async function setup(): Promise<LakeCache> {
  root = await mkdtemp(join(tmpdir(), 'lake-indexer-'));
  cache = openLakeCache({ path: join(root, '_cache', 'lake.sqlite'), lakeRoot: root, now: () => 1, warn: () => {} });
  return cache;
}

/** 索引器的依赖；`warn` 与 `readPart` 只在用例关心/需要注入时传入。 */
function deps(
  warn: (message: string) => void = () => {},
  readPart?: (path: string) => Promise<Bar[]>,
): { root: string; cache: LakeCache; warn: (message: string) => void; readPart?: (path: string) => Promise<Bar[]> } {
  if (cache === undefined) throw new Error('cache 未初始化');
  return { root, cache, warn, ...(readPart === undefined ? {} : { readPart }) };
}

/** 写一个真 parquet part，返回路径。 */
async function writePart(target: SeriesKey, bars: readonly Bar[]): Promise<string> {
  const dir = seriesDir(root, target);
  await mkdir(dir, { recursive: true });
  const file = join(dir, partName(bars[0]!.eventTime, bars[bars.length - 1]!.eventTime));
  parquetWriteFile({ filename: file, columnData: dataFor(target.kind, bars) as never });
  return file;
}

/** 写一个文件名合法但内容不是 parquet 的 part，返回路径。 */
async function writeUnreadablePart(target: SeriesKey, firstTs: number, lastTs: number): Promise<string> {
  const dir = seriesDir(root, target);
  await mkdir(dir, { recursive: true });
  const file = join(dir, partName(firstTs, lastTs));
  await writeFile(file, '这不是 parquet');
  return file;
}

describe('lake 按需索引器', () => {
  it('一个带洞的 part 索引成两段（按真实 eventTime，不按文件名）', async () => {
    const lake = await setup();
    const file = await writePart(key, [bar(T0, 1, 1, 1, 1), bar(T0 + 2 * TF, 2, 2, 2, 2)]);
    const info = await stat(file);
    const { unknown } = await indexSeries(deps(), key);
    expect(unknown).toEqual([]);
    expect(lake.partsOf(seriesIdOf(key))).toEqual([{
      file: basename(file),
      segments: [[T0, T0], [T0 + 2 * TF, T0 + 2 * TF]],
      rows: 2,
      bytes: info.size,
      mtime: info.mtimeMs,
      indexedAt: expect.any(Number),
    }]);
  });

  it('同名 part 被覆盖写后会重读，旧覆盖被替换（洞补上了）', async () => {
    const lake = await setup();
    const file = await writePart(key, [bar(T0, 1, 1, 1, 1), bar(T0 + 2 * TF, 2, 2, 2, 2)]);
    await indexSeries(deps(), key);
    expect(lake.partsOf(seriesIdOf(key))[0]!.segments).toEqual([[T0, T0], [T0 + 2 * TF, T0 + 2 * TF]]);
    // 压实把中间那根补进同一个文件名：覆盖区间没变，内容变了。
    await writePart(key, [bar(T0, 1, 1, 1, 1), bar(T0 + TF, 2, 2, 2, 2), bar(T0 + 2 * TF, 3, 3, 3, 3)]);
    const info = await stat(file);
    const { unknown } = await indexSeries(deps(), key);
    expect(unknown).toEqual([]);
    expect(lake.partsOf(seriesIdOf(key))).toEqual([{
      file: basename(file),
      segments: [[T0, T0 + 2 * TF]],
      rows: 3,
      bytes: info.size,
      mtime: info.mtimeMs,
      indexedAt: expect.any(Number),
    }]);
  });

  it('bytes 相同但 mtime 变了也会重读', async () => {
    const lake = await setup();
    const file = await writePart(key, [bar(T0, 1, 1, 1, 1), bar(T0 + TF, 2, 2, 2, 2)]);
    await indexSeries(deps(), key);
    const info = await stat(file);
    const seriesId = seriesIdOf(key);
    // 伪造一行「字节数对得上、mtime 对不上、段是错的」索引：只有比 mtime 才会发现不一致。
    lake.putPart(seriesId, {
      file: basename(file), segments: [[T0, T0]], rows: 1, bytes: info.size, mtime: info.mtimeMs - 1, indexedAt: 1,
    });
    await indexSeries(deps(), key);
    expect(lake.partsOf(seriesId)[0]).toMatchObject({
      segments: [[T0, T0 + TF]], rows: 2, bytes: info.size, mtime: info.mtimeMs,
    });
  });

  it('未索引的 part 会被补扫', async () => {
    const lake = await setup();
    const first = await writePart(key, [bar(T0, 1, 1, 1, 1)]);
    await indexSeries(deps(), key);
    const second = await writePart(key, [bar(T0 + TF, 2, 2, 2, 2)]);
    expect((await indexSeries(deps(), key)).unknown).toEqual([]);
    expect(lake.partsOf(seriesIdOf(key)).map((part) => part.file)).toEqual([basename(first), basename(second)]);
  });

  it('part 文件被删除后索引行也删除', async () => {
    const lake = await setup();
    const first = await writePart(key, [bar(T0, 1, 1, 1, 1)]);
    const second = await writePart(key, [bar(T0 + TF, 2, 2, 2, 2)]);
    await indexSeries(deps(), key);
    expect(lake.partsOf(seriesIdOf(key))).toHaveLength(2);
    await unlink(first);
    await indexSeries(deps(), key);
    expect(lake.partsOf(seriesIdOf(key)).map((part) => part.file)).toEqual([basename(second)]);
  });

  it('读不出的 part 隔离为 .corrupt，unknown 合并不写覆盖索引', async () => {
    const lake = await setup();
    const warnings: string[] = [];
    const first = await writeUnreadablePart(key, T0, T0 + TF);
    const second = await writeUnreadablePart(key, T0 + TF, T0 + 2 * TF);
    const { unknown, complete } = await indexSeries(deps((message) => warnings.push(message)), key);
    // 两个相接的文件名区间按段代数并成一段。
    expect(unknown).toEqual([[T0, T0 + 2 * TF]]);
    // 解码失败不是「目录没读全」：文件名区间已经精确给出了 unknown。
    expect(complete).toBe(true);
    expect(lake.partsOf(seriesIdOf(key))).toEqual([]);
    const names = await readdir(seriesDir(root, key));
    expect(names.sort()).toEqual([`${basename(first)}.corrupt`, `${basename(second)}.corrupt`].sort());
    expect(warnings).toHaveLength(2);
    expect(warnings.every((message) => message.includes('.corrupt'))).toBe(true);
    // 隔离后它不再是 part：下一次既不再报 unknown，也不会重读。
    expect((await indexSeries(deps(), key)).unknown).toEqual([]);
    expect(lake.partsOf(seriesIdOf(key))).toEqual([]);
  });

  it('part 的 I/O 错误记 unknown 但不隔离文件（瞬态失败不能吃掉数据）', async () => {
    const lake = await setup();
    const file = await writePart(key, [bar(T0, 1, 1, 1, 1), bar(T0 + TF, 2, 2, 2, 2)]);
    const warnings: string[] = [];
    const ioError = Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' });
    const { unknown, complete } = await indexSeries(
      deps((message) => warnings.push(message), async () => { throw ioError; }),
      key,
    );
    expect(unknown).toEqual([[T0, T0 + TF]]);
    expect(complete).toBe(true);
    expect(lake.partsOf(seriesIdOf(key))).toEqual([]);
    // 文件还在原处：隔离一个完好的文件会让这段数据永远消失。
    expect(await readdir(seriesDir(root, key))).toEqual([basename(file)]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toContain('.corrupt');
    expect(warnings[0]).toContain('I/O');
    // 下一次索引重试成功，覆盖回来（不是被永久隔离）。
    expect((await indexSeries(deps(), key)).unknown).toEqual([]);
    expect(lake.partsOf(seriesIdOf(key))).toHaveLength(1);
  });

  it('part 目录列举失败时保留已有索引行（IO 错误不当成空目录）', async () => {
    const lake = await setup();
    await writePart(key, [bar(T0, 1, 1, 1, 1)]);
    await indexSeries(deps(), key);
    const dir = seriesDir(root, key);
    await rm(dir, { recursive: true, force: true });
    await writeFile(dir, '不是目录');
    const warnings: string[] = [];
    const { unknown, complete } = await indexSeries(deps((message) => warnings.push(message)), key);
    expect(unknown).toEqual([]);
    // 目录没读全：调用方（resolveCoverage）必须据此把区间记 unknown，而不是当成缺失。
    expect(complete).toBe(false);
    expect(lake.partsOf(seriesIdOf(key))).toHaveLength(1);
    expect(warnings.some((message) => message.includes('保留'))).toBe(true);
  });

  it('tail 的覆盖按真实 bar 计算，清空后写零值索引', async () => {
    const lake = await setup();
    await mkdir(seriesDir(root, key), { recursive: true });
    const path = tailPath(root, key);
    await appendTail(path, [bar(T0, 1, 1, 1, 1), bar(T0 + 2 * TF, 2, 2, 2, 2)]);
    const info = await stat(path);
    await indexSeries(deps(), key);
    expect(lake.tailIndex(seriesIdOf(key))).toEqual({
      segments: [[T0, T0], [T0 + 2 * TF, T0 + 2 * TF]],
      rows: 2,
      bytes: info.size,
      mtime: info.mtimeMs,
    });
    await clearTail(path);
    await indexSeries(deps(), key);
    expect(lake.tailIndex(seriesIdOf(key))).toEqual({ segments: [], rows: 0, bytes: 0, mtime: 0 });
  });

  it('indexAll 遍历所有序列目录并返回索引到的序列数', async () => {
    const lake = await setup();
    await writePart(key, [bar(T0, 1, 1, 1, 1)]);
    await writePart(other, [bar(T0, 1, 1, 1, 1)]);
    expect(await indexAll(deps())).toEqual({ indexed: 2 });
    expect(lake.partsOf(seriesIdOf(key))).toHaveLength(1);
    expect(lake.partsOf(seriesIdOf(other))).toHaveLength(1);
  });
});
