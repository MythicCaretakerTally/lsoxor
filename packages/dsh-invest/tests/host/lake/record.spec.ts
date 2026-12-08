import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBarStore, recordBars } from '../../../src/host/lake/record.ts';
import { readTail } from '../../../src/host/lake/tail.ts';
import { seriesDir, seriesIdOf, tailPath } from '../../../src/host/lake/paths.ts';
import { bar, type Bar, type LakeCache, type SeriesKey } from '../../../src/host/lake/types.ts';

const key: SeriesKey = { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m' };
const TF = 300_000;
const T0 = Date.UTC(2026, 9, 26, 0, 0, 0);
let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

function fakeCache(): LakeCache {
  return {
    recordBarsTx: vi.fn(),
    setTailIndex: vi.fn(),
    readBars: vi.fn(() => []),
    seriesState: vi.fn(() => undefined),
  } as unknown as LakeCache;
}

async function setup(): Promise<LakeCache> {
  root = await mkdtemp(join(tmpdir(), 'lake-record-'));
  await mkdir(join(root, '_cache'), { recursive: true });
  return fakeCache();
}

describe('lake record', () => {
  it('过滤非法、去重、写 tail 与热行', async () => {
    const cache = await setup();
    const result = await recordBars({ root, cache, warn: () => {}, now: () => 1 }, key, [
      bar(T0, 1, 1, 1, 1),
      { eventTime: T0 } as Bar,
      bar(T0, 9, 9, 9, 9),
      bar(T0 + 300_000, 2, 2, 2, 2),
    ]);
    expect(result.accepted).toBe(2);
    expect((await readTail(tailPath(root, key))).map((b) => b.close)).toEqual([9, 2]);
    expect(cache.recordBarsTx).toHaveBeenCalledTimes(1);
  });

  it('append 抛错时原样上抛', async () => {
    const cache = await setup();
    await expect(recordBars(
      { root, cache, warn: () => {}, now: () => 1, append: async () => { throw new Error('ENOSPC'); } },
      key,
      [bar(T0, 1, 1, 1, 1)],
    )).rejects.toThrow(/ENOSPC/);
  });

  it('空或全非法不建文件', async () => {
    const cache = await setup();
    const result = await recordBars({ root, cache, warn: () => {}, now: () => 1 }, key, [{ eventTime: 0 } as Bar]);
    expect(result.accepted).toBe(0);
    await expect(readTail(tailPath(root, key))).resolves.toEqual([]);
  });

  it('createBarStore 暴露 read/append/coverage', async () => {
    const cache = await setup();
    await mkdir(seriesDir(root, key), { recursive: true });
    const store = createBarStore({ root, cache, warn: () => {}, now: () => 1 });
    expect(await store.coverage(key)).toBeUndefined();
    await store.append(key, [bar(T0, 1, 1, 1, 1)]);
    expect((await store.coverage(key))?.lastTs).toBe(T0);
    const read = await store.read(key, { last: 1 });
    expect(read.map((b) => b.eventTime)).toEqual([T0]);
  });

  it('tail 追加后按整条 tail 重算索引段', async () => {
    const cache = await setup();
    const deps = { root, cache, warn: () => {}, now: () => 1 };
    await recordBars(deps, key, [bar(T0, 1, 1, 1, 1), bar(T0 + 2 * TF, 2, 2, 2, 2)]);
    const first = await stat(tailPath(root, key));
    expect(cache.setTailIndex).toHaveBeenLastCalledWith(seriesIdOf(key), {
      segments: [[T0, T0], [T0 + 2 * TF, T0 + 2 * TF]],
      rows: 2,
      bytes: first.size,
      mtime: first.mtimeMs,
    });

    // 新追加的只有中间那根：索引必须重算整条 tail，而不是只看本批。
    await recordBars(deps, key, [bar(T0 + TF, 3, 3, 3, 3)]);
    const second = await stat(tailPath(root, key));
    expect(cache.setTailIndex).toHaveBeenLastCalledWith(seriesIdOf(key), {
      segments: [[T0, T0 + 2 * TF]],
      rows: 3,
      bytes: second.size,
      mtime: second.mtimeMs,
    });
  });

  it('tail 索引写入失败只 warn，不能让已 fsync 的追加变成失败', async () => {
    const cache = await setup();
    vi.mocked(cache.setTailIndex).mockImplementation(() => { throw new Error('SQLITE_FULL: database or disk is full'); });
    const warned: string[] = [];
    const result = await recordBars({ root, cache, warn: (message) => warned.push(message), now: () => 1 }, key, [
      bar(T0, 1, 1, 1, 1),
    ]);
    expect(result.accepted).toBe(1);
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain('SQLITE_FULL');
    // tail 是事实：索引写不进去，热行与 bar 都不受影响。
    expect((await readTail(tailPath(root, key))).map((value) => value.eventTime)).toEqual([T0]);
    expect(cache.recordBarsTx).toHaveBeenCalledTimes(1);
  });
});
