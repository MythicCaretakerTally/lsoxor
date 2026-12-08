/**
 * 自选报价 kind：合并键、节流下限、上游更慢时如实更慢。
 * @module tests/host/mux/kinds/quotes
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { createQuotesDeltaProjector, createQuotesPlanner, normalizeQuotesKey, QUOTES_KIND_INFO } from '../../../../src/host/mux/kinds/quotes.ts';
import type { WatchlistQuote, WatchlistQuoteResult } from '../../../../src/shared/watchlist.ts';
import type { QuoteRowInput } from '../../../../src/shared/invest/quote.ts';
import type { MuxOpenRequest, MuxSink } from '../../../../src/host/mux/server.ts';
import { createQuoteService } from '../../../../src/host/quotes/service.ts';
import { instrumentRefKey } from '../../../../src/shared/invest/identity.ts';

function recorder(): { sink: MuxSink; frames: unknown[]; errors: string[]; asOf: number[] } {
  const frames: unknown[] = [];
  const errors: string[] = [];
  const asOf: number[] = [];
  return {
    frames,
    errors,
    asOf,
    sink: {
      push(payload, meta) {
        frames.push(payload);
        if (meta?.asOf !== undefined) asOf.push(meta.asOf);
        return true;
      },
      status() {},
      error(code) { errors.push(code); },
    },
  };
}

function request(key: unknown, sink: MuxSink, sessionId = 's1'): MuxOpenRequest {
  return { kind: 'quotes', key, sessionId, sink, signal: new AbortController().signal };
}

const QUOTE = (venue: string, ticker: string, price: number): WatchlistQuote => ({
  key: instrumentRefKey({ venue, ticker }), venue, ticker, price, fetchedAt: 1,
} as unknown as WatchlistQuote);

const CONTRACT_FIELDS = ['chg', 'pct', 'prev-close', 'price'];

afterEach(() => { vi.useRealTimers(); });

describe('key 归一', () => {
  test('rows + fields：并上行契约、去重排序、market 保留', () => {
    expect(normalizeQuotesKey({
      rows: [
        { venue: 'b', ticker: '1' },
        { venue: 'a', ticker: '1', market: 'stock' },
        { venue: 'b', ticker: '1' },
      ],
      fields: ['turnover', 'pct', 'turnover'],
    })).toEqual({
      rows: [{ venue: 'a', ticker: '1', market: 'stock' }, { venue: 'b', ticker: '1' }],
      fields: ['chg', 'pct', 'prev-close', 'price', 'turnover'],
      refreshSec: 5,
    });
  });

  test('ids 不再是 wire 形式', () => {
    expect(() => normalizeQuotesKey({ ids: ['a:1'] })).toThrow(/rows/);
  });

  test('refreshSec 夹在 1..300', () => {
    const rows = [{ venue: 'a', ticker: '1' }];
    expect(normalizeQuotesKey({ rows, refreshSec: 0 }).refreshSec).toBe(1);
    expect(normalizeQuotesKey({ rows, refreshSec: 10_000 }).refreshSec).toBe(300);
    expect(normalizeQuotesKey({ rows, refreshSec: 7.6 }).refreshSec).toBe(8);
  });

  test('空行、坏元素、坏字段、超批量一律 bad-args', () => {
    for (const bad of [
      undefined, {}, { ids: ['a:1'] }, { rows: [], refreshSec: 'x' },
      { rows: [] }, { rows: [{ venue: 'a' }] }, { rows: [{ venue: '  ', ticker: '1' }] },
      { rows: [{ venue: 'a', ticker: '1', market: '' }] },
      { rows: [{ venue: 'a', ticker: '1' }], fields: ['Price'] },
      { rows: [{ venue: 'a', ticker: '1' }], fields: 'price' },
      { rows: Array.from({ length: 501 }, (_, i) => ({ venue: 'a', ticker: `t${i}` })) },
      { rows: [{ venue: 'a', ticker: '1' }], fields: Array.from({ length: 65 }, (_, i) => `f${i}`) },
    ]) {
      expect(() => normalizeQuotesKey(bad)).toThrow();
    }
  });

  test('目录项是 latest 的 quotes', () => {
    expect(QUOTES_KIND_INFO).toMatchObject({ id: 'quotes', delivery: 'latest', key: 'structured' });
  });
});

describe('增量投影', () => {
  const quote = (patch: Partial<WatchlistQuote> = {}): WatchlistQuote => ({
    key: instrumentRefKey({ venue: 'binance', ticker: 'BTCUSDT' }),
    venue: 'binance',
    ticker: 'BTCUSDT',
    price: 100,
    prevClose: 90,
    pct: 11.1,
    chg: 10,
    name: 'BTC/USDT',
    code: 'BTCUSDT',
    providerId: 'binance',
    asOf: 1_000,
    fetchedAt: 2_000,
    stale: false,
    ...patch,
  } as WatchlistQuote);

  test('首帧完整；价格变化只带该行；fetchedAt 变化不算变化', () => {
    const project = createQuotesDeltaProjector();
    const first = project({ quotes: [quote(), quote({ key: instrumentRefKey({ venue: 'binance', ticker: 'ETHUSDT' }) })] }) as Record<string, unknown>;
    expect(first).toMatchObject({ seq: 0, quotes: expect.any(Array) });
    const second = project({ quotes: [
      quote({ fetchedAt: 9_999 }),
      quote({ key: instrumentRefKey({ venue: 'binance', ticker: 'ETHUSDT' }), price: 101 }),
    ] }) as Record<string, unknown>;
    expect(second).toMatchObject({ base: 0, seq: 1 });
    expect((second['delta'] as { upsert: WatchlistQuote[] }).upsert.map((one) => one.key))
      .toEqual([instrumentRefKey({ venue: 'binance', ticker: 'ETHUSDT' })]);
  });

  test('spark / name 单独变化也发出来；无变化时 upsert 为空', () => {
    const project = createQuotesDeltaProjector();
    project({ quotes: [quote()] });
    const spark = project({ quotes: [quote({ spark: [1, 2, 3] })] }) as Record<string, unknown>;
    expect((spark['delta'] as { upsert: WatchlistQuote[] }).upsert).toHaveLength(1);
    const name = project({ quotes: [quote({ spark: [1, 2, 3], name: 'BTC' })] }) as Record<string, unknown>;
    expect((name['delta'] as { upsert: WatchlistQuote[] }).upsert).toHaveLength(1);
    const same = project({ quotes: [quote({ spark: [1, 2, 3], name: 'BTC', fetchedAt: 42_000 })] }) as Record<string, unknown>;
    expect((same['delta'] as { upsert: WatchlistQuote[] }).upsert).toEqual([]);
  });
});

describe('轮询与合并', () => {
  test('先读一次，之后按 refreshSec；身份含工作区、排序后的行、字段与节奏', async () => {
    vi.useFakeTimers();
    const readRows = vi.fn(async (_rows: readonly QuoteRowInput[], _fields: readonly string[]): Promise<WatchlistQuoteResult> => ({
      ok: true, quotes: [QUOTE('a', '1', 1)],
    }));
    const planner = createQuotesPlanner({ workspaceOf: async () => '/ws', readRows });
    const rec = recorder();
    const plan = await planner(request({ rows: [{ venue: 'b', ticker: '1' }, { venue: 'a', ticker: '1' }], refreshSec: 2 }, rec.sink));
    expect(plan.identity).toBe([
      'quotes', '/ws', '2000',
      [instrumentRefKey({ venue: 'a', ticker: '1' }), instrumentRefKey({ venue: 'b', ticker: '1' })].join(','),
      CONTRACT_FIELDS.join(','),
    ].join('\u0000'));

    const handle = await plan.open(rec.sink);
    expect(readRows).toHaveBeenCalledWith(
      [{ venue: 'a', ticker: '1' }, { venue: 'b', ticker: '1' }],
      CONTRACT_FIELDS,
      { workspace: '/ws' },
    );
    expect(handle.mode).toBe('poll');
    expect(handle.intervalMs).toBe(2_000);
    await vi.advanceTimersByTimeAsync(0);
    expect(readRows).toHaveBeenCalledTimes(1);
    expect(rec.frames).toEqual([{ quotes: [QUOTE('a', '1', 1)] }]);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(readRows).toHaveBeenCalledTimes(2);
    handle.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(readRows).toHaveBeenCalledTimes(2);
  });

  test('上游比设置慢：跳过这一拍，不并发再发一次', async () => {
    vi.useFakeTimers();
    let release: ((result: WatchlistQuoteResult) => void) | undefined;
    const readRows = vi.fn(async (): Promise<WatchlistQuoteResult> => new Promise((resolve) => { release = resolve; }));
    const planner = createQuotesPlanner({ workspaceOf: async () => '/ws', readRows });
    const rec = recorder();
    const plan = await planner(request({ rows: [{ venue: 'a', ticker: '1' }], refreshSec: 1 }, rec.sink));
    const handle = await plan.open(rec.sink);
    await vi.advanceTimersByTimeAsync(0);
    expect(readRows).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(readRows).toHaveBeenCalledTimes(1);

    release?.({ ok: true, quotes: [QUOTE('a', '1', 9)] });
    await vi.advanceTimersByTimeAsync(0);
    expect(rec.frames).toEqual([{ quotes: [QUOTE('a', '1', 9)] }]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(readRows).toHaveBeenCalledTimes(2);
    handle.stop();
  });

  test('读失败只发 upstream-error 帧，订阅还在', async () => {
    vi.useFakeTimers();
    const readRows = vi.fn(async (): Promise<WatchlistQuoteResult> => ({ ok: false, code: 'quote-failed', message: '没有来源' }));
    const planner = createQuotesPlanner({ workspaceOf: async () => '/ws', readRows });
    const rec = recorder();
    const plan = await planner(request({ rows: [{ venue: 'a', ticker: '1' }] }, rec.sink));
    await plan.open(rec.sink);
    await vi.advanceTimersByTimeAsync(0);
    expect(rec.errors).toEqual(['upstream-error']);
  });

  test('refreshSec 与 fields 都进身份：偏好/可见列不同的两个页面不共用上游', async () => {
    const planner = createQuotesPlanner({
      workspaceOf: async () => '/ws',
      readRows: async () => ({ ok: true, quotes: [] }),
    });
    const row = { venue: 'a', ticker: '1' };
    const fast = await planner(request({ rows: [row], fields: ['price'], refreshSec: 5 }, recorder().sink));
    const slow = await planner(request({ rows: [row], fields: ['price'], refreshSec: 60 }, recorder().sink));
    const wide = await planner(request({ rows: [row], fields: ['price', 'turnover'], refreshSec: 5 }, recorder().sink));
    expect(fast.identity).not.toBe(slow.identity);
    expect(fast.identity).not.toBe(wide.identity);
  });

  test('planner 把窗口交给订阅工厂；handle 用工厂的 mode', async () => {
    const stop = vi.fn();
    const refresh = vi.fn();
    const openSubscription = vi.fn((input: { emit(frame: unknown, meta: { asOf: number }): void }) => {
      input.emit({ quotes: [QUOTE('a', '1', 1)] }, { asOf: 1 });
      return { stop, refresh, mode: 'stream' as const, intervalMs: 5_000 };
    });
    const planner = createQuotesPlanner({ workspaceOf: async () => '/ws', openSubscription } as never);
    const rec = recorder();
    const plan = await planner(request({ rows: [{ venue: 'a', ticker: '1', market: 'stock' }], fields: ['price'] }, rec.sink));
    const handle = await plan.open(rec.sink);
    expect(openSubscription).toHaveBeenCalledWith(expect.objectContaining({
      rows: [{ venue: 'a', ticker: '1', market: 'stock' }],
      fields: ['chg', 'pct', 'prev-close', 'price'],
      refreshSec: 5,
      workspace: '/ws',
    }));
    expect(rec.frames).toEqual([{ quotes: [QUOTE('a', '1', 1)] }]);
    expect(handle.mode).toBe('stream');
    expect(handle.intervalMs).toBe(5_000);
    handle.refresh?.();
    expect(refresh).toHaveBeenCalled();
    handle.stop();
    expect(stop).toHaveBeenCalled();
  });
});

describe('quotes kind × QuoteService', () => {
  test('批量 + ticker + missing 只出一帧', async () => {
    vi.useFakeTimers();
    const service = createQuoteService({
      facetOf: (venue) => venue === 'a'
        ? { caps: {}, quote: async () => ({ rows: [{ venue: 'a', ticker: '1', price: 6, timestamp: 1 }], asOf: 1 }) }
        : undefined,
      aggregator: { read: async () => ({ rows: [{ venue: 'b', ticker: '1', price: 7, timestamp: 2 }], asOf: 2 }) },
      portFor: async () => ({}) as never,
    });
    const planner = createQuotesPlanner({
      workspaceOf: async () => '/ws',
      readRows: (rows, fields, options) => service.readRows(rows, { ...options, fields }),
    });
    const rec = recorder();
    const plan = await planner(request({
      rows: [{ venue: 'a', ticker: '1' }, { venue: 'b', ticker: '1' }, { venue: 'c', ticker: '1' }],
    }, rec.sink));
    const handle = await plan.open(rec.sink);
    await vi.advanceTimersByTimeAsync(0);
    expect(rec.frames).toHaveLength(1);
    expect((rec.frames[0] as { quotes: Array<{ venue?: string; ticker?: string }> }).quotes
      .map((one) => `${one.venue}:${one.ticker}`))
      .toEqual(['a:1', 'b:1']);
    handle.stop();
  });
});
