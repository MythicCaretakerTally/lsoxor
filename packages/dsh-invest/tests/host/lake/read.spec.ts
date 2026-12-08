// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parquetWriteFile } from 'hyparquet-writer';
import { LakeRangeError, readSeries } from '../../../src/host/lake/read.ts';
import { partName, seriesDir, tailPath } from '../../../src/host/lake/paths.ts';
import { appendTail } from '../../../src/host/lake/tail.ts';
import { bar, dataFor, type LakeCache, type SeriesKey } from '../../../src/host/lake/types.ts';
import { epochMs } from '../../../src/shared/market/time.ts';

const key: SeriesKey = { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m' };
let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

const T0 = Date.UTC(2026, 9, 26, 0, 0, 0);

async function writePart(bars: ReturnType<typeof bar>[]): Promise<void> {
  const dir = seriesDir(root, key);
  await mkdir(dir, { recursive: true });
  const name = partName(bars[0]!.eventTime, bars[bars.length - 1]!.eventTime);
  parquetWriteFile({ filename: join(dir, name), columnData: dataFor('trade', bars) as never });
}

describe('lake read', () => {
  it('last 跨 part 与 tail 合并去重', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-read-'));
    await writePart([bar(T0, 1, 1, 1, 1), bar(T0 + 300_000, 2, 2, 2, 2)]);
    await appendTail(tailPath(root, key), [bar(T0 + 300_000, 9, 9, 9, 9), bar(T0 + 600_000, 3, 3, 3, 3)]);
    const bars = await readSeries({ root }, key, { last: 3 });
    expect(bars.map((b) => b.close)).toEqual([1, 9, 3]);
    expect(bars.map((b) => b.eventTime)).toEqual([T0, T0 + 300_000, T0 + 600_000]);
  });

  it('from/to 闭区间', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-read-'));
    await writePart([bar(T0, 1, 1, 1, 1), bar(T0 + 300_000, 2, 2, 2, 2), bar(T0 + 600_000, 3, 3, 3, 3)]);
    const bars = await readSeries({ root }, key, { from: epochMs(T0 + 300_000), to: epochMs(T0 + 600_000) });
    expect(bars.map((b) => b.eventTime)).toEqual([T0 + 300_000, T0 + 600_000]);
  });

  it('空序列返回空数组', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-read-'));
    expect(await readSeries({ root }, key, { last: 10 })).toEqual([]);
  });

  it('热表命中时不再读盘', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-read-'));
    const cached = [bar(T0, 5, 5, 5, 5)];
    const cache = { readBars: vi.fn(() => cached), seriesState: vi.fn(() => ({ lastTs: T0 })) } as unknown as LakeCache;
    const bars = await readSeries({ root, cache }, key, { last: 1 });
    expect(bars).toEqual(cached);
    expect(cache.readBars).toHaveBeenCalled();
  });

  it('热表只有一部分时不当作命中', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-read-'));
    await writePart([bar(T0, 1, 1, 1, 1), bar(T0 + 300_000, 2, 2, 2, 2), bar(T0 + 600_000, 3, 3, 3, 3)]);
    const cache = { readBars: vi.fn(() => [bar(T0, 5, 5, 5, 5)]), seriesState: vi.fn(() => ({ lastTs: T0 })), recordBarsTx: vi.fn() } as unknown as LakeCache;
    const bars = await readSeries({ root, cache }, key, { last: 3 });
    expect(bars.map((b) => b.close)).toEqual([1, 2, 3]);
    // I-09：读只合并，不回填热表；热表的写者是湖同步器。
    expect(cache.recordBarsTx).not.toHaveBeenCalled();
  });

  it('热表自洽但不覆盖窗口时回落到读盘', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-read-'));
    await writePart([bar(T0, 1, 1, 1, 1), bar(T0 + 300_000, 2, 2, 2, 2), bar(T0 + 600_000, 3, 3, 3, 3)]);
    // 热行与水位一致（都是 T0+300000），但它们盖不到 T0+600000 这个右界。
    const cache = {
      readBars: vi.fn(() => [bar(T0, 5, 5, 5, 5), bar(T0 + 300_000, 5, 5, 5, 5)]),
      seriesState: vi.fn(() => ({ lastTs: T0 + 300_000 })),
      recordBarsTx: vi.fn(),
    } as unknown as LakeCache;
    const bars = await readSeries({ root, cache }, key, {
      from: epochMs(T0 + 300_000),
      to: epochMs(T0 + 600_000),
      last: 2,
    });
    expect(bars.map((b) => b.eventTime)).toEqual([T0 + 300_000, T0 + 600_000]);
  });

  it('last 上限 10001', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-read-'));
    await expect(readSeries({ root }, key, { last: 10_002 })).rejects.toBeInstanceOf(LakeRangeError);
  });
});

describe('lake read freshness', () => {
  it('热行落后于水位时回落到读盘', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-read-'));
    await writePart([bar(T0, 1, 1, 1, 1), bar(T0 + 300_000, 2, 2, 2, 2)]);
    const stale = [bar(T0, 1, 1, 1, 1)];
    const cache = {
      readBars: vi.fn(() => stale),
      seriesState: vi.fn(() => ({ lastTs: T0 + 300_000, tailBytes: 1, tailMtime: 1 })),
      recordBarsTx: vi.fn(),
    } as unknown as LakeCache;
    const bars = await readSeries({ root, cache }, key, { last: 1 });
    expect(bars.map((b) => b.eventTime)).toEqual([T0 + 300_000]);
  });
});
