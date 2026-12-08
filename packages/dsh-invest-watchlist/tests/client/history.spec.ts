// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选 spark 与核心历史库的接缝：写盘前摘掉、重开时补回。
 * @module tests/client/history
 */
import { afterEach, describe, expect, it } from 'vitest';
import { instrumentRefKey } from 'dsh-invest/identity';
import type { InvestHistoryApi, WatchlistQuote } from 'dsh-invest/client/service';
import { hydrateSparks, rememberSparks, setWatchlistHistory, stripSpark } from '../../src/client/history.ts';
import { createWatchlistCache } from '../../src/client/cache.ts';

const AS_OF = Date.UTC(2026, 11, 5, 7, 0);
const KEY = instrumentRefKey({ venue: 'tencent', ticker: '600519' });

function quote(overrides: Partial<WatchlistQuote> = {}): WatchlistQuote {
  return {
    key: KEY,
    // 报价源在归一后的行上给出这两个字段；历史的键用的是它们，不是旧串 id。
    venue: 'tencent',
    ticker: '600519',
    price: 10,
    prevClose: 9,
    pct: 1,
    chg: 1,
    providerId: 'tencent',
    asOf: AS_OF,
    fetchedAt: AS_OF,
    stale: false,
    ...overrides,
  } as WatchlistQuote;
}

function fakePort(): InvestHistoryApi & { written: Array<{ query: unknown; points: readonly unknown[] }> } {
  const written: Array<{ query: unknown; points: readonly unknown[] }> = [];
  return {
    written,
    async writeLine(query, points) { written.push({ query, points }); },
    async readLine() {
      return [
        { time: AS_OF - 120_000, value: 1, average: 1, volume: 100 },
        { time: AS_OF - 60_000, value: 2, average: 1.5, volume: 200 },
        { time: AS_OF, value: 3, average: 2, volume: 300 },
      ];
    },
  };
}

afterEach(() => { setWatchlistHistory(undefined); });

describe('spark 历史接缝', () => {
  it('写历史库时按 asOf 向前推 1 分钟', () => {
    const port = fakePort();
    setWatchlistHistory(port);
    rememberSparks([quote({ spark: [1, 2, 3], sparkAverage: [1, 1.5, 2], sparkVolume: [100, 200, 300] })]);
    expect(port.written).toHaveLength(1);
    expect(port.written[0]!.query).toMatchObject({
      venue: 'tencent',
      ticker: '600519',
      timeframe: '1m',
      session: 'spark',
    });
    expect(port.written[0]!.points).toEqual([
      { time: AS_OF - 120_000, value: 1, average: 1, volume: 100 },
      { time: AS_OF - 60_000, value: 2, average: 1.5, volume: 200 },
      { time: AS_OF, value: 3, average: 2, volume: 300 },
    ]);
  });

  it('落盘前摘掉 spark，但不改其它字段', () => {
    const stripped = stripSpark(quote({ spark: [1, 2], sparkAverage: [1, 1.5], sparkVolume: [10, 20] }));
    expect(stripped.spark).toBeUndefined();
    expect(stripped.sparkAverage).toBeUndefined();
    expect(stripped.sparkVolume).toBeUndefined();
    expect(stripped.key).toBe(KEY);
    expect(stripped.price).toBe(10);
  });

  it('日线退路按 1d 写历史库，用 sparkTimes 落点', () => {
    const port = fakePort();
    setWatchlistHistory(port);
    rememberSparks([quote({
      spark: [1, 2, 3],
      sparkTimes: [AS_OF - 2 * 86_400_000, AS_OF - 86_400_000, AS_OF],
      sparkInterval: '1d',
    })]);
    expect(port.written[0]!.query).toMatchObject({
      venue: 'tencent',
      ticker: '600519',
      timeframe: '1d',
      session: 'spark',
    });
    expect(port.written[0]!.points.map((point) => (point as { time: number }).time)).toEqual([
      AS_OF - 2 * 86_400_000,
      AS_OF - 86_400_000,
      AS_OF,
    ]);
  });

  it('没有 sparkTimes 时按 sparkInterval 推点时间', () => {
    const port = fakePort();
    setWatchlistHistory(port);
    rememberSparks([quote({ spark: [1, 2, 3], sparkInterval: '5m' })]);
    expect(port.written[0]!.query).toMatchObject({ timeframe: '5m', session: 'spark' });
    expect(port.written[0]!.points.map((point) => (point as { time: number }).time)).toEqual([
      AS_OF - 10 * 60_000,
      AS_OF - 5 * 60_000,
      AS_OF,
    ]);
  });

  it('重开时从历史库补回 spark 与均价', async () => {
    setWatchlistHistory(fakePort());
    const [restored] = await hydrateSparks([quote()]);
    expect(restored?.spark).toEqual([1, 2, 3]);
    expect(restored?.sparkAverage).toEqual([1, 1.5, 2]);
    expect(restored?.sparkVolume).toEqual([100, 200, 300]);
  });

  it('没有历史库时保持原样（旧部署回退）', async () => {
    const one = quote({ spark: [1, 2] });
    const [restored] = await hydrateSparks([one]);
    expect(restored).toBe(one);
    const port = fakePort();
    setWatchlistHistory(port);
    rememberSparks([one]);
    expect(port.written).toHaveLength(1);
  });
});


describe('行情缓存落盘', () => {
  it('有历史库时 localStorage 不再留 spark', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    };
    const cache = createWatchlistCache({ storage });
    setWatchlistHistory(fakePort());
    cache.rememberQuotes('workspace:/w', [quote({ spark: [1, 2, 3], sparkAverage: [1, 1.5, 2] })]);
    const raw = [...values.values()].join('\n');
    expect(raw).not.toContain('spark');
    expect(raw).toContain('"key"');
    expect(raw).toContain('tencent');
  });
});
