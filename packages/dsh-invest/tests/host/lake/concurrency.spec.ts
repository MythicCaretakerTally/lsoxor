// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, open as openFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parquetWriteFile } from 'hyparquet-writer';
import { compactSeries, type CompactIO } from '../../../src/host/lake/compact.ts';
import { listParts, partName, seriesDir, tailPath } from '../../../src/host/lake/paths.ts';
import { recordBars } from '../../../src/host/lake/record.ts';
import { appendTail, readTail } from '../../../src/host/lake/tail.ts';
import { bar, dataFor, type LakeCache, type SeriesKey } from '../../../src/host/lake/types.ts';

const key: SeriesKey = { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m' };
const T0 = Date.UTC(2026, 9, 26, 0, 0, 0);
let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

function fakeCache(): LakeCache {
  return { recordBarsTx: () => undefined, setTailIndex: () => undefined } as unknown as LakeCache;
}

async function seedTail(count: number): Promise<void> {
  root = await mkdtemp(join(tmpdir(), 'lake-serial-'));
  await mkdir(seriesDir(root, key), { recursive: true });
  await appendTail(tailPath(root, key), Array.from({ length: count }, (_, i) => bar(T0 + i * 300_000, 1, 1, 1, 1)));
}

describe('lake concurrency', () => {
  it('压实期间追加的 bar 不会被清 tail 删掉', async () => {
    await seedTail(2);
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => { releaseGate = resolve; });
    let appendStarted!: () => void;
    const started = new Promise<void>((resolve) => { appendStarted = resolve; });
    const io: CompactIO = {
      writeParquet: (file, cols) => parquetWriteFile({ filename: file, columnData: cols as never }),
      syncFile: async (file) => {
        appendStarted();
        await gate;
        const handle = await openFile(file, 'r+');
        try { await handle.sync(); } finally { await handle.close(); }
      },
      rename: async (from, to) => { const { rename } = await import('node:fs/promises'); await rename(from, to); },
      unlink: async (file) => { const { unlink } = await import('node:fs/promises'); await unlink(file); },
    };
    const compacting = compactSeries({ root, io }, key);
    await started;
    const appending = recordBars({ root, cache: fakeCache(), warn: () => {}, now: () => T0 }, key, [bar(T0 + 600_000, 9, 9, 9, 9)]);
    releaseGate();
    await Promise.all([compacting, appending]);
    const tail = await readTail(tailPath(root, key));
    expect(tail.map((b) => b.eventTime)).toEqual([T0 + 600_000]);
  });

  it('tail 与既有 part 重叠时合成一个 part，不产生重叠区间', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-overlap-'));
    await mkdir(seriesDir(root, key), { recursive: true });
    const old = [bar(T0, 1, 1, 1, 1), bar(T0 + 300_000, 2, 2, 2, 2)];
    parquetWriteFile({
      filename: join(seriesDir(root, key), partName(T0, T0 + 300_000)),
      columnData: dataFor('trade', old) as never,
    });
    await appendTail(tailPath(root, key), [bar(T0 + 300_000, 3, 3, 3, 3), bar(T0 + 600_000, 4, 4, 4, 4)]);

    await compactSeries({ root }, key);
    const parts = await listParts(seriesDir(root, key));
    expect(parts).toHaveLength(1);
    expect(parts[0]?.firstTs).toBe(T0);
    expect(parts[0]?.lastTs).toBe(T0 + 600_000);
    expect((await stat(parts[0]!.path)).size).toBeGreaterThan(0);
  });
});
