/**
 * 浏览器行情历史库：合并/去重、覆盖、LRU、持久层降级。
 * @module tests/client/history/bars-store
 */
import { describe, expect, it } from 'vitest';
import { createBarsHistory } from '../../../src/client/history/bars-store.ts';
import { createInvestHistoryApi } from '../../../src/client/history/api.ts';
import type { HistoryPersistence } from '../../../src/client/history/persistence.ts';
import type { SeriesMeta, StoredLineSeries, StoredSeries } from '../../../src/client/history/types.ts';

const NOW = Date.UTC(2026, 11, 5, 8, 0);
const HOUR = 3_600_000;

function bar(time: number, close = 1) {
  return { time, open: close, high: close, low: close, close, volume: 1 };
}

/** 内存持久面：记录每次写入/删除，方便断言。 */
function fakePersistence(seed: StoredSeries[] = []): HistoryPersistence & {
  readonly records: Map<string, StoredSeries>;
  readonly lines: Map<string, StoredLineSeries>;
  readonly metas: Map<string, SeriesMeta>;
  readonly removed: string[];
  writes: number;
} {
  const records = new Map(seed.map((row) => [row.key, row]));
  const metas = new Map(seed.map((row) => [row.key, {
    key: row.key,
    bytes: row.bars.length * 48 + row.key.length * 2 + 64,
    updatedAt: row.updatedAt,
    usedAt: row.usedAt,
  }]));
  const removed: string[] = [];
  const lines = new Map<string, StoredLineSeries>();
  const state = {
    records,
    lines,
    metas,
    removed,
    writes: 0,
    async loadMeta() { return [...metas.values()]; },
    async read(key: string) { return records.get(key); },
    async readLine(key: string) { return lines.get(key); },
    async write(series: StoredSeries, meta: SeriesMeta) {
      state.writes += 1;
      records.set(series.key, series);
      metas.set(series.key, meta);
    },
    async writeLine(series: StoredLineSeries, meta: SeriesMeta) {
      state.writes += 1;
      lines.set(series.key, series);
      metas.set(series.key, meta);
    },
    async touch(meta: SeriesMeta) { metas.set(meta.key, meta); },
    async remove(key: string) {
      removed.push(key);
      records.delete(key);
      lines.delete(key);
      metas.delete(key);
    },
    async clear() {
      records.clear();
      lines.clear();
      metas.clear();
    },
  };
  return state;
}

describe('createBarsHistory', () => {
  it('合并去重、按时间升序，后到的覆盖同时间的前一份', async () => {
    const store = createBarsHistory({ persistence: null, now: () => NOW });
    await store.merge({ venue: 'BINANCE', ticker: 'BTCUSDT', timeframe: '60' }, [
      bar(NOW - 3 * HOUR, 1),
      bar(NOW - 2 * HOUR, 2),
    ]);
    const merged = await store.merge({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '60' }, [
      bar(NOW - 2 * HOUR, 20),
      bar(NOW - 1 * HOUR, 3),
    ]);
    expect(merged.map((one) => one.close)).toEqual([1, 20, 3]);
    expect(store.get('binance|BTCUSDT|60')?.length).toBe(3);
  });

  it('只收已收盘的 bar（形成中的那根不落盘）', async () => {
    const store = createBarsHistory({ persistence: null, now: () => NOW });
    const merged = await store.merge({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '60' }, [
      bar(NOW - 2 * HOUR),
      bar(NOW - 30 * 60_000),
    ]);
    expect(merged.map((one) => one.time)).toEqual([NOW - 2 * HOUR]);
  });

  it('cold read 从持久层灌回内存并保留覆盖下界', async () => {
    const key = 'binance|BTCUSDT|60';
    const persistence = fakePersistence([{
      key,
      venue: 'binance',
      ticker: 'BTCUSDT',
      timeframe: '60',
      bars: [[NOW - 2 * HOUR, 1, 1, 1, 1, 1]],
      coveredFrom: NOW - 5 * HOUR,
      updatedAt: NOW - HOUR,
      usedAt: NOW - HOUR,
    }]);
    const store = createBarsHistory({ persistence, now: () => NOW });
    const record = await store.read(key);
    expect(record?.bars.map((one) => one.close)).toEqual([1]);
    expect(store.coveredFrom(key)).toBe(NOW - 5 * HOUR);
    expect(store.get(key)?.length).toBe(1);
  });

  it('同一个 key 的并发读只落一次', async () => {
    let reads = 0;
    const key = 'binance|BTCUSDT|60';
    const persistence = fakePersistence([{
      key,
      venue: 'binance',
      ticker: 'BTCUSDT',
      timeframe: '60',
      bars: [[NOW - 2 * HOUR, 1, 1, 1, 1, 1]],
      updatedAt: NOW - HOUR,
      usedAt: NOW - HOUR,
    }]);
    const original = persistence.read.bind(persistence);
    persistence.read = async (k: string) => { reads += 1; return original(k); };
    const store = createBarsHistory({ persistence, now: () => NOW });
    await Promise.all([store.read(key), store.read(key), store.read(key)]);
    expect(reads).toBe(1);
  });

  it('坏记录当没有，并从持久层删掉', async () => {
    const persistence = fakePersistence([{
      key: 'binance|BTCUSDT|60',
      venue: 'binance',
      ticker: 'BTCUSDT',
      timeframe: '60',
      bars: [],
      updatedAt: NOW,
      usedAt: NOW,
    }]);
    const store = createBarsHistory({ persistence, now: () => NOW });
    await expect(store.read('binance|BTCUSDT|60')).resolves.toBeUndefined();
    expect(persistence.removed).toContain('binance|BTCUSDT|60');
  });

  it('超过字节上限时按 usedAt 淘汰整条最旧序列', async () => {
    const persistence = fakePersistence();
    // 一条 10 根 ≈ 480 B；上限 700 B → 两条放不下。
    const store = createBarsHistory({ persistence, maxBytes: 700, now: () => NOW, });
    const bars = Array.from({ length: 10 }, (_one, index) => bar(NOW - (index + 1) * HOUR));
    await store.merge({ venue: 'a', ticker: 'A', timeframe: '60' }, bars);
    await store.merge({ venue: 'b', ticker: 'B', timeframe: '60' }, bars);
    expect(store.get('a|A|60')).toBeUndefined();
    expect(store.get('b|B|60')?.length).toBe(10);
    expect(store.stats().bytes).toBeLessThan(700);
  });

  it('持久层写失败只影响落盘，不影响内存读', async () => {
    const persistence = fakePersistence();
    persistence.write = async () => { throw new Error('quota'); };
    const store = createBarsHistory({ persistence, now: () => NOW, warn: () => {} });
    await store.merge({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '60' }, [bar(NOW - 2 * HOUR)]);
    expect(store.get('binance|BTCUSDT|60')?.length).toBe(1);
    await expect(store.flush()).resolves.toBeUndefined();
  });

  it('clear 清内存与持久层', async () => {
    const persistence = fakePersistence();
    const store = createBarsHistory({ persistence, now: () => NOW });
    await store.merge({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '60' }, [bar(NOW - 2 * HOUR)]);
    await store.clear();
    expect(store.get('binance|BTCUSDT|60')).toBeUndefined();
    expect(persistence.records.size).toBe(0);
  });
});


describe('线序列（spark / trends）', () => {
  it('覆盖写而不是 merge，cold read 从持久层灌回', async () => {
    const key = 'eastmoney|000001|1m|trends';
    const persistence = fakePersistence();
    const store = createBarsHistory({ persistence, now: () => NOW });
    await store.writeLine({ venue: 'eastmoney', ticker: '000001', timeframe: '1m', session: 'trends' }, [
      { time: 0, value: 1, average: 1 },
      { time: 60_000, value: 2, average: 1.5 },
    ]);
    await store.writeLine({ venue: 'eastmoney', ticker: '000001', timeframe: '1m', session: 'trends' }, [
      { time: 0, value: 3 },
    ]);
    expect(store.getLine(key)?.map((point) => point.value)).toEqual([3]);
    await store.flush();
    expect(persistence.lines.get(key)?.points.length).toBe(1);

    const cold = createBarsHistory({ persistence, now: () => NOW });
    const record = await cold.readLine(key);
    expect(record?.points.map((point) => point.value)).toEqual([3]);
  });

  it('子插件门面读写同一条序列', async () => {
    const store = createBarsHistory({ persistence: null, now: () => NOW });
    const api = createInvestHistoryApi(store);
    await api.writeLine({ venue: 'eastmoney', ticker: '000001', timeframe: '1m', session: 'trends' }, [
      { time: 0, value: 7 },
    ]);
    const points = await api.readLine({ venue: 'eastmoney', ticker: '000001', timeframe: '1m', session: 'trends' });
    expect(points?.map((point) => point.value)).toEqual([7]);
  });

  it('LRU 把线序列也算进整库字节', async () => {
    const persistence = fakePersistence();
    const store = createBarsHistory({ persistence, maxBytes: 700, now: () => NOW });
    const points = Array.from({ length: 20 }, (_one, index) => ({ time: index * 60_000, value: index }));
    await store.writeLine({ venue: 'a', ticker: 'A', timeframe: '1m', session: 'spark' }, points);
    await store.writeLine({ venue: 'b', ticker: 'B', timeframe: '1m', session: 'spark' }, points);
    expect(store.getLine('a|A|1m|spark')).toBeUndefined();
    expect(store.getLine('b|B|1m|spark')?.length).toBe(20);
  });
});
