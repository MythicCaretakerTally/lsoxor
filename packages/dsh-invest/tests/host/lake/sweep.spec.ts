// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openLakeCache } from '../../../src/host/lake/cache.ts';
import { compactSeries } from '../../../src/host/lake/compact.ts';
import { listParts, seriesDir, seriesIdOf, tailPath } from '../../../src/host/lake/paths.ts';
import { sweepCompaction } from '../../../src/host/lake/sweep.ts';
import { appendTail, readTail } from '../../../src/host/lake/tail.ts';
import { bar, type LakeCache, type SeriesKey } from '../../../src/host/lake/types.ts';

const key: SeriesKey = { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m' };
const T0 = Date.UTC(2026, 9, 26, 0, 0, 0);
let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

function fakeCache(state: { lastCompactedAt: number } = { lastCompactedAt: 0 }): LakeCache {
  return {
    seriesState: vi.fn(() => ({
      seriesId: seriesIdOf(key), firstTs: T0, lastTs: T0, parts: 0, tailRows: 0,
      tailBytes: 0, tailMtime: 0, hotRows: 0, bytes: 0, lastCompactedAt: state.lastCompactedAt, touchedAt: 0,
    })),
    setFacts: vi.fn(),
    markCompacted: vi.fn((_: string, at: number) => { state.lastCompactedAt = at; }),
    // 压实/合并现在会把 cache 传下去并维护覆盖索引。
    putPart: vi.fn(),
    removePart: vi.fn(),
    setTailIndex: vi.fn(),
  } as unknown as LakeCache;
}

async function seed(keyToUse: SeriesKey, count: number): Promise<void> {
  root = await mkdtemp(join(tmpdir(), 'lake-sweep-'));
  await mkdir(seriesDir(root, keyToUse), { recursive: true });
  const bars = Array.from({ length: count }, (_, i) => bar(T0 + i * 300_000, 1, 1, 1, 1));
  await appendTail(tailPath(root, keyToUse), bars);
}

describe('lake compaction sweep', () => {
  it('满阈值被压实，并标 last_compacted_at', async () => {
    await seed(key, 2000);
    const cache = fakeCache();
    const result = await sweepCompaction({ root, cache, now: () => T0 + 2000 * 300_000, warn: () => {} });
    expect(result.compacted).toBe(1);
    expect(await readTail(tailPath(root, key))).toEqual([]);
    expect(cache.markCompacted).toHaveBeenCalled();
    const facts = (cache.setFacts as unknown as { mock: { calls: [string, { tailMtime: number }][] } }).mock.calls.at(-1)?.[1];
    expect(facts?.tailMtime).toBeGreaterThan(0);
  });

  it('未满阈值跳过；force 补压', async () => {
    await seed(key, 3);
    const now = T0 + 300_000;
    const cache = fakeCache({ lastCompactedAt: now });
    expect((await sweepCompaction({ root, cache, now: () => now, warn: () => {} })).compacted).toBe(0);
    expect((await sweepCompaction({ root, cache, now: () => now, warn: () => {}, force: true })).compacted).toBe(1);
  });

  it('单序列失败不影响其它序列', async () => {
    await seed(key, 2000);
    const other: SeriesKey = { ...key, symbol: 'ETHUSDT' };
    await mkdir(seriesDir(root, other), { recursive: true });
    await appendTail(tailPath(root, other), Array.from({ length: 2000 }, (_, i) => bar(T0 + i * 300_000, 1, 1, 1, 1)));
    const warned: string[] = [];
    const result = await sweepCompaction({
      root,
      cache: fakeCache(),
      now: () => T0 + 10_000_000,
      warn: (message) => warned.push(message),
      force: true,
      compact: async (deps, k) => {
        if (k.symbol === 'BTCUSDT') throw new Error('boom');
        return compactSeries(deps, k);
      },
    });
    expect(result.compacted).toBe(1);
    expect(warned.some((message) => message.includes('BTCUSDT'))).toBe(true);
  });

  it('压实把覆盖索引进真实缓存，且与磁盘一致', async () => {
    await seed(key, 2000);
    const lake = openLakeCache({ path: join(root, '_cache', 'lake.sqlite'), lakeRoot: root, now: () => 1, warn: () => {} });
    try {
      const result = await sweepCompaction({
        root,
        cache: lake,
        now: () => T0 + 2000 * 300_000,
        warn: () => {},
        force: true,
      });
      expect(result.compacted).toBe(1);

      const parts = await listParts(seriesDir(root, key));
      expect(parts).toHaveLength(1);
      const part = parts[0]!;
      const info = await stat(part.path);
      expect(lake.partsOf(seriesIdOf(key))).toEqual([{
        file: part.name,
        segments: [[T0, T0 + 1999 * 300_000]],
        rows: 2000,
        bytes: info.size,
        mtime: info.mtimeMs,
        // sweep 把 now 一路传给 compact，索引行也用同一个时钟。
        indexedAt: T0 + 2000 * 300_000,
      }]);
      expect(lake.tailIndex(seriesIdOf(key))?.rows).toBe(0);
    } finally {
      lake.close();
    }
  });
});

describe('lake sweep reentrancy', () => {
  it('同一湖根同一时刻只跑一轮', async () => {
    await seed(key, 2000);
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => { releaseGate = resolve; });
    let calls = 0;
    const slow = async (): Promise<null> => { calls += 1; await gate; return null; };
    const first = sweepCompaction({ root, cache: fakeCache(), now: () => T0 + 10_000_000, warn: () => {}, force: true, compact: slow });
    const second = await sweepCompaction({ root, cache: fakeCache(), now: () => T0 + 10_000_000, warn: () => {}, force: true, compact: slow });
    expect(second).toEqual({ compacted: 0, merged: 0, busy: true });
    releaseGate();
    await first;
    expect(calls).toBe(1);
  });
});
