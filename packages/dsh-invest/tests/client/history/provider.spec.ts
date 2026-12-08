// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 历史查询判据 + provider 读穿透。
 * @module tests/client/history/provider
 */
import { describe, expect, it, vi } from 'vitest';
import type { OHLCV } from '@luxalgo/vela';
import { createBarsHistory } from '../../../src/client/history/bars-store.ts';
import { coversRange, sliceRange } from '../../../src/client/history/query.ts';
import { withHistory } from '../../../src/client/history/provider.ts';

const NOW = Date.UTC(2026, 11, 5, 8, 0);
const HOUR = 3_600_000;

function bar(time: number, close = 1): OHLCV {
  return { time, open: close, high: close, low: close, close, volume: 1 };
}

function providerOf(bars: readonly OHLCV[]) {
  const getBars = vi.fn(async () => [...bars]);
  return {
    getBars,
    provider: {
      info: () => ({ name: 'fake', capabilities: { enumerate: false, stream: false, symbolInfo: false } }),
      getBars,
    },
  };
}

describe('coversRange / sliceRange', () => {
  const bars = Array.from({ length: 10 }, (_one, index) => bar(NOW - (10 - index) * HOUR));
  const record = {
    key: 'fake|ABC|60',
    identity: { venue: 'fake', ticker: 'ABC', timeframe: '60' },
    bars,
    updatedAt: NOW,
    usedAt: NOW,
  };

  it('最新一根够新、根数够时命中', () => {
    expect(coversRange(record, { limit: 5 }, '60', NOW)).toBe(true);
  });

  it('根数不够或最新一根太旧时不命中', () => {
    expect(coversRange(record, { limit: 50 }, '60', NOW)).toBe(false);
    expect(coversRange(record, { limit: 5 }, '60', NOW + 5 * HOUR)).toBe(false);
  });

  it('带 to 的回补窗口不需要「新鲜」，但要窗口根数够', () => {
    const range = { from: bars[2]!.time, to: bars[6]!.time, limit: 5 };
    expect(coversRange(record, range, '60', NOW + 100 * HOUR)).toBe(true);
    expect(coversRange(record, { ...range, limit: 20 }, '60', NOW)).toBe(false);
  });

  it('切片只返回请求窗口的副本', () => {
    const out = sliceRange(bars, { from: bars[2]!.time, to: bars[4]!.time });
    expect(out.map((one) => one.time)).toEqual(bars.slice(2, 5).map((one) => one.time));
    out[0]!.close = 99;
    expect(bars[2]!.close).toBe(1);
  });
});

describe('withHistory', () => {
  it('首屏命中缓存时不再打 provider', async () => {
    const store = createBarsHistory({ persistence: null, now: () => NOW });
    const bars = Array.from({ length: 10 }, (_one, index) => bar(NOW - (10 - index) * HOUR));
    await store.merge({ venue: 'fake', ticker: 'ABC', timeframe: '60' }, bars);
    const { provider, getBars } = providerOf(bars);
    const wrapped = withHistory('fake', provider, { store, now: () => NOW });
    const out = await wrapped.getBars('ABC', '60', { limit: 5 });
    expect(out.map((one) => one.time)).toEqual(bars.slice(-5).map((one) => one.time));
    expect(getBars).not.toHaveBeenCalled();
  });

  it('缓存太旧时打 provider，并把结果写回', async () => {
    const store = createBarsHistory({ persistence: null, now: () => NOW });
    const stale = [bar(NOW - 20 * HOUR), bar(NOW - 19 * HOUR)];
    await store.merge({ venue: 'fake', ticker: 'ABC', timeframe: '60' }, stale);
    const fresh = [bar(NOW - 2 * HOUR), bar(NOW - HOUR)];
    const { provider, getBars } = providerOf(fresh);
    const wrapped = withHistory('fake', provider, { store, now: () => NOW });
    const out = await wrapped.getBars('ABC', '60', { limit: 5 });
    expect(getBars).toHaveBeenCalledTimes(1);
    expect(out.map((one) => one.time)).toEqual(fresh.map((one) => one.time));
    expect(store.get('fake|ABC|60')?.map((one) => one.time)).toEqual([...stale, ...fresh].map((one) => one.time));
  });

  it('数据面给出结构化身份时，市场进键、ticker 保持裸写法', async () => {
    const store = createBarsHistory({ persistence: null, now: () => NOW });
    const bars = [bar(NOW - HOUR)];
    const { provider } = providerOf(bars);
    const wrapped = withHistory('binance', provider, {
      store,
      now: () => NOW,
      identityOf: (ticker) => ticker.startsWith('linear-usdt:')
        ? { ticker: ticker.slice('linear-usdt:'.length), market: 'linear-usdt' }
        : { ticker },
    });
    await wrapped.getBars('linear-usdt:BTC/USDT:USDT', '60', { limit: 5 });
    expect(store.get('binance|linear-usdt|BTC/USDT:USDT|60')).toHaveLength(1);
    expect(store.get('binance|linear-usdt:BTC/USDT:USDT|60')).toBeUndefined();
  });

  it('limit<=2 的实时轮询永远打上游', async () => {
    const store = createBarsHistory({ persistence: null, now: () => NOW });
    const bars = [bar(NOW - 2 * HOUR), bar(NOW - HOUR)];
    await store.merge({ venue: 'fake', ticker: 'ABC', timeframe: '60' }, bars);
    const { provider, getBars } = providerOf(bars);
    const wrapped = withHistory('fake', provider, { store, now: () => NOW });
    await wrapped.getBars('ABC', '60', { limit: 2 });
    expect(getBars).toHaveBeenCalledTimes(1);
  });

  it('progressive 的每一批都写进历史库', async () => {
    const store = createBarsHistory({ persistence: null, now: () => NOW });
    const batches = [[bar(NOW - 3 * HOUR)], [bar(NOW - 2 * HOUR), bar(NOW - HOUR)]];
    const getBarsProgressive = vi.fn(async (_ticker, _timeframe, _range, onBatch) => {
      for (const batch of batches) onBatch(batch);
      return batches.flat();
    });
    const provider = {
      info: () => ({ name: 'fake', capabilities: { enumerate: false, stream: false, symbolInfo: false } }),
      getBars: async () => [],
      getBarsProgressive,
    };
    const wrapped = withHistory('fake', provider, { store, now: () => NOW });
    const seen: OHLCV[][] = [];
    const out = await wrapped.getBarsProgressive!('ABC', '60', { limit: 5 }, (batch) => seen.push([...batch]));
    expect(seen).toHaveLength(2);
    expect(out).toHaveLength(3);
    expect(store.get('fake|ABC|60')).toHaveLength(3);
  });
});
