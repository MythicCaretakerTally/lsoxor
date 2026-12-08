// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * hover K 线的预取缓存：指针停留与卡片挂载共用同一条请求；过期后重新取。
 * @module tests/client/quote-chart-data
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OHLCV } from '@luxalgo/vela';
import { loadQuoteChartData } from '../../src/client/quote-chart-data.ts';

const source = vi.hoisted(() => ({
  venueInfoOf: vi.fn(),
  loadDetailBars: vi.fn(),
}));

vi.mock('../../src/client/chart/venue-timeframes.ts', () => ({
  venueInfoOf: source.venueInfoOf,
}));
vi.mock('../../src/client/detail-bars.ts', () => ({
  loadDetailBars: source.loadDetailBars,
}));

const NOW = Date.parse('2026-12-16T11:00:00+08:00');
const DAY = 24 * 60 * 60 * 1000;
const BARS: OHLCV[] = [
  { time: NOW - DAY + 60_000, open: 10, high: 11, low: 9, close: 10.5, volume: 1 },
  { time: NOW - DAY + 120_000, open: 10.5, high: 12, low: 10, close: 11.5, volume: 2 },
];

beforeEach(() => {
  source.venueInfoOf.mockReset();
  source.venueInfoOf.mockResolvedValue({
    id: 'binance',
    timeframes: ['1', 'D'],
    maxLimit: 1000,
  });
  source.loadDetailBars.mockReset();
  source.loadDetailBars.mockResolvedValue(BARS);
});

describe('loadQuoteChartData', () => {
  it('同一标的的预取与卡片挂载复用一条请求，过期后再取', async () => {
    const target = { venue: 'binance', ticker: 'BTC/USDT', market: 'spot' } as const;
    const [first, second] = await Promise.all([
      loadQuoteChartData(target, 'en', NOW),
      loadQuoteChartData(target, 'en', NOW + 300),
    ]);
    expect(first).toBe(second);
    expect(source.venueInfoOf).toHaveBeenCalledTimes(1);
    expect(source.loadDetailBars).toHaveBeenCalledTimes(1);
    expect(source.loadDetailBars).toHaveBeenCalledWith(
      { venue: 'binance', ticker: 'BTC/USDT', market: 'spot' },
      '1',
      expect.objectContaining({ to: NOW, limit: 1440 }),
      { fresh: true },
    );
    const firstRange = source.loadDetailBars.mock.calls[0]?.[2] as { readonly from?: number };
    expect(firstRange.from).toBeUndefined();

    const fresh = await loadQuoteChartData(target, 'en', NOW + 16_000);
    expect(fresh).not.toBe(first);
    expect(source.venueInfoOf).toHaveBeenCalledTimes(2);
    expect(source.loadDetailBars).toHaveBeenCalledTimes(2);
  });

  it('可以按 5 分钟粒度读取 mini 走势，和 1 分钟的 hover 缓存互不覆盖', async () => {
    source.venueInfoOf.mockResolvedValue({ id: 'binance', timeframes: ['1', '5', 'D'], maxLimit: 1000 });
    const target = { venue: 'binance', ticker: 'SOL/USDT', market: 'spot' } as const;
    const minutes = await loadQuoteChartData(target, 'en', NOW);
    const five = await loadQuoteChartData(target, 'en', NOW, { timeframeMs: 5 * 60_000 });
    expect(source.loadDetailBars).toHaveBeenCalledTimes(2);
    expect(source.loadDetailBars.mock.calls[0]?.[1]).toBe('1');
    expect(source.loadDetailBars.mock.calls[1]?.[1]).toBe('5');
    expect(source.loadDetailBars.mock.calls[1]?.[2]).toMatchObject({ limit: 290 });
    expect(five.plan.timeframe).toBe('5');
    expect(minutes.plan.timeframe).toBe('1');
  });

  it('交易所单页少于 24h 时向更早翻页，最终覆盖计划窗口', async () => {
    const all: OHLCV[] = Array.from({ length: 1440 }, (_, index) => ({
      time: NOW - (1440 - index) * 60_000,
      open: 10,
      high: 11,
      low: 9,
      close: 10.5 + index * 0.001,
      volume: 1,
    }));
    source.loadDetailBars.mockImplementation(async (
      _query: unknown,
      _timeframe: unknown,
      range: { readonly to?: number; readonly limit?: number },
    ) => {
      const to = range.to ?? NOW;
      const limit = Math.min(range.limit ?? 1000, 1000);
      return all.filter((bar) => bar.time <= to).slice(-limit);
    });
    const result = await loadQuoteChartData(
      { venue: 'binance', ticker: 'ETH/USDT', market: 'spot' },
      'en',
      NOW,
    );
    expect(result.bars).toHaveLength(1440);
    expect(result.bars[0]?.time).toBe(NOW - DAY);
    expect(source.loadDetailBars).toHaveBeenCalledTimes(2);
    expect(source.loadDetailBars.mock.calls[1]![2]).toMatchObject({
      limit: 441,
      to: NOW - 1000 * 60_000 - 1,
    });
  });
});
