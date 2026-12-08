// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createQuotesSubscription } from '../../../src/host/quotes/subscription.ts';
import { tickerCellsOf } from '../../../src/host/quotes/ticker-aggregator.ts';
import type { WatchlistQuote, WatchlistQuoteResult } from '../../../src/shared/watchlist.ts';
import { instrumentRefKey } from '../../../src/shared/invest/identity.ts';

const QUOTE = (venue: string, ticker: string, price: number): WatchlistQuote => ({
  key: instrumentRefKey({ venue, ticker }),
  venue,
  ticker,
  price,
  prevClose: price,
  pct: 0,
  chg: 0,
  providerId: 'a',
  asOf: 1,
  fetchedAt: 1,
  stale: false,
} as WatchlistQuote);

afterEach(() => { vi.useRealTimers(); });

describe('tickerCellsOf', () => {
  test('只映射帧里出现过的字段；chg 需要 price+prevClose', () => {
    expect(tickerCellsOf({ last: 11, timestamp: 1 })).toEqual({ price: 11 });
    expect(tickerCellsOf({ last: 11, prevClose: 10, timestamp: 1 }))
      .toEqual({ price: 11, prevClose: 10, chg: 1 });
    expect(tickerCellsOf({ last: 11, changePct: 2, open: 9, high: 12, low: 8, timestamp: 1 }))
      .toEqual({ price: 11, pct: 2, open: 9, high: 12, low: 8 });
  });
});

describe('createQuotesSubscription', () => {
  function fakeHub(): {
    sinks: Array<{ push(payload: unknown): boolean; status(state: 'live' | 'retrying'): void; error(code: string, message: string): void }>;
    stops: number[];
    hub: unknown;
  } {
    const sinks: Array<{ push(payload: unknown): boolean; status(state: 'live' | 'retrying'): void; error(code: string, message: string): void }> = [];
    const stops: number[] = [];
    return {
      sinks,
      stops,
      hub: {
        async subscribe(_venue: string, _request: unknown, sink: { push(payload: unknown): boolean; status(state: 'live' | 'retrying'): void; error(code: string, message: string): void }) {
          sinks.push(sink);
          return { key: 'a:1', stop() { stops.push(1); } };
        },
      },
    };
  }

  test('结构化行用 venue 建推送，不拆任何字符串', async () => {
    const calls: Array<{ venue: string; request: { series: { symbol: string } } }> = [];
    const hub = {
      async subscribe(venue: string, request: { series: { symbol: string } }) {
        calls.push({ venue, request });
        return { key: 'x', stop() { /* noop */ } };
      },
    };
    const sub = createQuotesSubscription({
      rows: [{ venue: 'binance', ticker: 'BTC/USDT' }],
      fields: ['price'],
      refreshSec: 5,
      marketOf: () => 'spot',
      facetOf: () => undefined,
      streamOf: () => ({ caps: { channels: ['ticker'], push: true } } as never),
      hub: hub as never,
      quoteService: { readRows: async (): Promise<WatchlistQuoteResult> => ({ ok: true, quotes: [QUOTE('binance', 'BTC/USDT', 10)] }) },
      schedule: (fn, ms) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
      emit: () => {},
      error: () => {},
    });
    await vi.waitFor(() => { expect(calls).toHaveLength(1); });
    expect(calls[0]?.venue).toBe('binance');
    expect(calls[0]?.request.series.symbol).toBe('BTC/USDT');
    sub.stop();
  });

  test('channelPush.ticker 可覆盖混合驱动的整体 push=false', async () => {
    const calls: Array<{ venue: string; request: { series: { symbol: string } } }> = [];
    const hub = {
      async subscribe(venue: string, request: { series: { symbol: string } }) {
        calls.push({ venue, request });
        return { key: 'x', stop() { /* noop */ } };
      },
    };
    const sub = createQuotesSubscription({
      rows: [{ venue: 'sina.cn', ticker: 'sh600519' }],
      fields: ['price'],
      refreshSec: 5,
      marketOf: () => 'spot',
      facetOf: () => undefined,
      streamOf: () => ({
        caps: { channels: ['ticker'], push: false, channelPush: { ticker: true } },
      } as never),
      hub: hub as never,
      quoteService: { readRows: async (): Promise<WatchlistQuoteResult> => ({ ok: true, quotes: [QUOTE('sina.cn', 'sh600519', 10)] }) },
      schedule: (fn, ms) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
      emit: () => {},
      error: () => {},
    });
    await vi.waitFor(() => { expect(calls).toHaveLength(1); });
    expect(calls[0]?.venue).toBe('sina.cn');
    sub.stop();
  });

  test('ticker 帧按字段合并，并按 refreshSec 节流成全量快照', async () => {
    vi.useFakeTimers();
    const frames: Array<{ quotes: readonly WatchlistQuote[] }> = [];
    const fake = fakeHub();
    const sub = createQuotesSubscription({
      rows: [{ venue: 'a', ticker: '1' }],
      fields: ['price', 'pct'],
      refreshSec: 5,
      marketOf: () => 'spot',
      facetOf: () => undefined,
      streamOf: () => ({ caps: { channels: ['ticker'], push: true } } as never),
      hub: fake.hub as never,
      quoteService: { readRows: async (): Promise<WatchlistQuoteResult> => ({ ok: true, quotes: [QUOTE('a', '1', 10)] }) },
      schedule: (fn, ms) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
      emit: (frame) => frames.push(frame),
      error: () => {},
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(frames).toHaveLength(1);

    fake.sinks[0]?.push({ last: 11 });
    fake.sinks[0]?.push({ changePct: 2 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(frames.at(-1)?.quotes[0]).toMatchObject({
      key: instrumentRefKey({ venue: 'a', ticker: '1' }),
      price: 11,
      pct: 2,
    });
    expect(frames.at(-1)?.quotes[0]?.fieldAsOf).toMatchObject({
      price: expect.any(Number),
      pct: expect.any(Number),
    });

    sub.stop();
    expect(fake.stops).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(frames).toHaveLength(2);
  });

  test('首帧按分组到达就发:慢的一组不挡住快的一组', async () => {
    vi.useFakeTimers();
    let releaseSlow: (result: WatchlistQuoteResult) => void = () => { /* 由下面的 Promise 赋值 */ };
    const slow = new Promise<WatchlistQuoteResult>((resolve) => { releaseSlow = resolve; });
    const frames: Array<{ quotes: readonly WatchlistQuote[] }> = [];
    createQuotesSubscription({
      rows: [{ venue: 'slow', ticker: '1' }, { venue: 'fast', ticker: '1' }],
      fields: ['price'],
      refreshSec: 5,
      facetOf: () => undefined,
      streamOf: () => undefined,
      hub: {} as never,
      quoteService: {
        readRows: async (rows): Promise<WatchlistQuoteResult> => (
          rows[0]?.venue === 'slow'
            ? slow
            : { ok: true, quotes: [QUOTE('fast', '1', 20)] }
        ),
      },
      schedule: (fn, ms) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
      emit: (frame) => frames.push(frame),
      error: () => {},
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(frames).toHaveLength(1);
    expect(frames[0]?.quotes.map((one) => `${one.venue}:${one.ticker}`)).toEqual(['fast:1']);
    releaseSlow({ ok: true, quotes: [QUOTE('slow', '1', 10)] });
    await vi.advanceTimersByTimeAsync(0);
    expect(frames).toHaveLength(2);
    expect(frames[1]?.quotes.map((one) => `${one.venue}:${one.ticker}`).sort()).toEqual(['fast:1', 'slow:1']);
  });

  test('首帧向读路径要全字段：切面不支持的字段仍可走兜底', async () => {
    vi.useFakeTimers();
    const seen: string[][] = [];
    createQuotesSubscription({
      rows: [{ venue: 'a', ticker: '1' }],
      fields: ['price', 'spark'],
      refreshSec: 5,
      // 没有切面：支持字段只剩基础字段，但首帧读路径仍应拿到 spark。
      facetOf: () => undefined,
      streamOf: () => undefined,
      hub: {} as never,
      quoteService: {
        readRows: async (_rows, readOptions): Promise<WatchlistQuoteResult> => {
          seen.push([...(readOptions?.fields ?? [])]);
          return { ok: true, quotes: [QUOTE('a', '1', 10)] };
        },
      },
      schedule: (fn, ms) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
      emit: () => {},
      error: () => {},
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(seen[0]).toEqual(['price', 'spark']);
  });

  test('只有日线的场所按日线节奏轮询,不跟 refreshSec', async () => {
    vi.useFakeTimers();
    const readRows = vi.fn(async (): Promise<WatchlistQuoteResult> => ({ ok: true, quotes: [QUOTE('sse', '510300', 10)] }));
    createQuotesSubscription({
      rows: [{ venue: 'sse', ticker: '510300' }],
      fields: ['price'],
      refreshSec: 5,
      facetOf: () => undefined,
      streamOf: () => undefined,
      hub: {} as never,
      quoteService: { readRows },
      schedule: (fn, ms) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
      emit: () => {},
      error: () => {},
      intradayOf: (venue) => venue !== 'sse',
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(readRows).toHaveBeenCalledTimes(1);
    // 5 秒的 refreshSec 对它不起作用:要等日线缓存那一档(60 秒)。
    await vi.advanceTimersByTimeAsync(30_000);
    expect(readRows).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(readRows).toHaveBeenCalledTimes(2);
  });

  test('有分时的场所仍按 refreshSec 轮询', async () => {
    vi.useFakeTimers();
    const readRows = vi.fn(async (): Promise<WatchlistQuoteResult> => ({ ok: true, quotes: [QUOTE('a', '1', 10)] }));
    createQuotesSubscription({
      rows: [{ venue: 'a', ticker: '1' }],
      fields: ['price'],
      refreshSec: 5,
      facetOf: () => undefined,
      streamOf: () => undefined,
      hub: {} as never,
      quoteService: { readRows },
      schedule: (fn, ms) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
      emit: () => {},
      error: () => {},
      intradayOf: () => true,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(readRows).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(readRows).toHaveBeenCalledTimes(2);
  });

  test('没有 push 能力的 ticker 走 facet 轮询，不开 hub 订阅', async () => {
    vi.useFakeTimers();
    const subscribe = vi.fn(async () => ({ key: 'a:1', stop() {} }));
    const readRows = vi.fn(async (): Promise<WatchlistQuoteResult> => ({ ok: true, quotes: [QUOTE('a', '1', 10)] }));
    const errors: string[] = [];
    createQuotesSubscription({
      rows: [{ venue: 'a', ticker: '1' }],
      fields: ['price'],
      refreshSec: 30,
      facetOf: () => ({ caps: {}, quote: async () => ({ rows: [], asOf: 1 }) }),
      streamOf: () => ({ caps: { channels: ['ticker'] } } as never),
      hub: { subscribe } as never,
      quoteService: { readRows },
      schedule: (fn, ms) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
      emit: () => {},
      error: (code) => errors.push(code),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(subscribe).not.toHaveBeenCalled();
    expect(readRows).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(readRows).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(readRows).toHaveBeenCalledTimes(2);
    expect(errors).toEqual([]);
  });

  test('部分分组失败不报错', async () => {
    vi.useFakeTimers();
    const errors: string[] = [];
    const readRows = vi.fn(async (rows: readonly { venue: string; ticker: string }[]): Promise<WatchlistQuoteResult> => {
      if (rows.length > 1) return { ok: true, quotes: [QUOTE('a', '1', 10)] };
      if (rows.some((row) => row.venue === 'b')) {
        return { ok: false, code: 'quote-failed', message: 'b down' };
      }
      return { ok: true, quotes: [QUOTE('a', '1', 10)] };
    });
    createQuotesSubscription({
      rows: [{ venue: 'a', ticker: '1' }, { venue: 'b', ticker: '1' }],
      fields: ['price'],
      refreshSec: 1,
      facetOf: () => ({ caps: {}, quote: async () => ({ rows: [], asOf: 1 }) }),
      streamOf: () => undefined,
      hub: { subscribe: async () => { throw new Error('unused'); } } as never,
      quoteService: { readRows },
      schedule: (fn, ms) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
      emit: () => {},
      error: (code) => errors.push(code),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(errors).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(errors).toEqual([]);
  });

  test('全部分组失败只报一次 upstream-error', async () => {
    vi.useFakeTimers();
    const errors: string[] = [];
    const readRows = vi.fn(async (rows: readonly { venue: string; ticker: string }[]): Promise<WatchlistQuoteResult> => (
      rows.length > 1
        ? { ok: true, quotes: [] }
        : { ok: false, code: 'quote-failed', message: 'down' }
    ));
    createQuotesSubscription({
      rows: [{ venue: 'a', ticker: '1' }, { venue: 'b', ticker: '1' }],
      fields: ['price'],
      refreshSec: 1,
      facetOf: () => ({ caps: {}, quote: async () => ({ rows: [], asOf: 1 }) }),
      streamOf: () => undefined,
      hub: { subscribe: async () => { throw new Error('unused'); } } as never,
      quoteService: { readRows },
      schedule: (fn, ms) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
      emit: () => {},
      error: (code) => errors.push(code),
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(errors).toEqual(['upstream-error']);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(errors).toEqual(['upstream-error']);
  });

  test('推送被拒时退回轮询', async () => {
    vi.useFakeTimers();
    const readRows = vi.fn(async (): Promise<WatchlistQuoteResult> => ({ ok: true, quotes: [QUOTE('a', '1', 10)] }));
    const errors: string[] = [];
    createQuotesSubscription({
      rows: [{ venue: 'a', ticker: '1' }],
      fields: ['price'],
      refreshSec: 1,
      facetOf: () => ({ caps: {}, quote: async () => ({ rows: [], asOf: 1 }) }),
      streamOf: () => ({ caps: { channels: ['ticker'], push: true } } as never),
      hub: { subscribe: async () => { throw Object.assign(new Error('no'), { code: 'not-covered' }); } } as never,
      quoteService: { readRows },
      schedule: (fn, ms) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
      emit: () => {},
      error: (code) => errors.push(code),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(readRows).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(readRows).toHaveBeenCalledTimes(2);
    expect(errors).not.toContain('upstream-error');
  });
});
