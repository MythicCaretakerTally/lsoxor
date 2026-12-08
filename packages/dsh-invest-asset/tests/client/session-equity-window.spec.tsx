// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { PositionView } from 'dsh-invest-executor-api';
import type { WatchlistQuote } from 'dsh-invest/client/service';
import { instrumentRefKey } from 'dsh-invest/identity';
import { equityWindowChartOf, equityWindowOf } from '../../src/client/components/session-equity-window.ts';

const now = Date.parse('2026-12-22T14:00:00+08:00');
const morning = Date.parse('2026-12-22T09:30:00+08:00');
const noon = Date.parse('2026-12-22T11:30:00+08:00');
const afternoon = Date.parse('2026-12-22T13:00:00+08:00');
const close = Date.parse('2026-12-22T15:00:00+08:00');

function position(ticker: string, market: string): PositionView {
  return {
    executorId: 'e',
    accountId: 'a',
    mode: 'live',
    instrument: { venue: 'test', ticker, market },
    qty: '1',
    avg: '100',
    mark: '110',
  } as PositionView;
}

function quote(ticker: string, market: string, windows?: readonly (readonly [number, number])[]): WatchlistQuote {
  return {
    key: instrumentRefKey({ venue: 'test', ticker, market }),
    venue: 'test',
    ticker,
    market,
    price: 110,
    asOf: now,
    ...(windows === undefined ? {} : { sparkAxis: { windows } }),
  } as unknown as WatchlistQuote;
}

function quotesFor(...items: WatchlistQuote[]): ReadonlyMap<string, WatchlistQuote> {
  return new Map(items.map((item) => [item.key, item]));
}

const stockWindows = [[morning, noon], [afternoon, close]] as const;
const points = [
  { at: noon - 86_400_000, equity: 100 },
  { at: morning + 30 * 60_000, equity: 103 },
  { at: now, equity: 110 },
];

describe('权益窗口', () => {
  it('只有 A 股持仓时用当前交易日交易时段，盘中截到当前', () => {
    const stock = position('600519', 'spot');
    const window = equityWindowOf({
      points,
      positions: [stock],
      quotes: quotesFor(quote('600519', 'spot', stockWindows)),
      now,
    });
    expect(window).toMatchObject({ kind: 'session', from: morning, to: now, referenceAt: morning, label: 'today' });
  });

  it('只有 A 股且已收盘时用完整交易日', () => {
    const stock = position('600519', 'spot');
    const window = equityWindowOf({
      points,
      positions: [stock],
      quotes: quotesFor(quote('600519', 'spot', stockWindows)),
      now: close + 4 * 3_600_000,
    });
    expect(window).toMatchObject({ kind: 'session', from: morning, to: close, label: 'today' });
  });

  it('仅有加密货币与混合持仓用滚动 24 小时', () => {
    const crypto = position('BTC/USDT:USDT', 'linear-usdt');
    const stock = position('600519', 'spot');
    const cryptoOnly = equityWindowOf({
      points,
      positions: [crypto],
      quotes: quotesFor(quote('BTC/USDT:USDT', 'linear-usdt')),
      now,
    });
    expect(cryptoOnly).toEqual({ kind: 'rolling', from: now - 86_400_000, to: now, referenceAt: now - 86_400_000, label: '24h' });
    const mixed = equityWindowOf({
      points,
      positions: [stock, crypto],
      quotes: quotesFor(quote('600519', 'spot', stockWindows), quote('BTC/USDT:USDT', 'linear-usdt')),
      now,
    });
    expect(mixed).toMatchObject({ kind: 'rolling', label: '24h' });
  });

  it('过期的交易时段轴不把行情当成今日 A 股', () => {
    const stock = position('600519', 'spot');
    const window = equityWindowOf({
      points,
      positions: [stock],
      quotes: quotesFor(quote('600519', 'spot', [[1_000, 181_000]])),
      now,
    });
    expect(window.kind).toBe('rolling');
  });
});

describe('权益窗口曲线', () => {
  it('今日曲线把上一收盘权益补在交易时段起点，涨跌幅按今日参考', () => {
    const window = { kind: 'session' as const, from: morning, to: now, referenceAt: morning, label: 'today' as const };
    const chart = equityWindowChartOf(points, window, 110);
    expect(chart.points[0]?.at).toBe(morning);
    expect(chart.points[0]?.equity).toBe(100);
    expect(chart.equity24h).toBeCloseTo(10, 8);
  });

  it('A 股午休不占横轴：上午 1 小时处 0.25，下午 1 小时处 0.75', () => {
    const morning1200 = morning + 60 * 60_000;
    const afternoon1400 = afternoon + 60 * 60_000;
    const window = {
      kind: 'session' as const, from: morning, to: close, referenceAt: morning, label: 'today' as const,
      windows: stockWindows,
    };
    const chart = equityWindowChartOf([
      { at: noon - 86_400_000, equity: 100 },
      { at: morning1200, equity: 103 },
      { at: afternoon1400, equity: 107 },
      { at: close, equity: 110 },
    ], window, 110);
    expect(chart.xs?.[0]).toBe(0);
    expect(chart.xs?.[1]).toBeCloseTo(0.25, 8);
    expect(chart.xs?.[2]).toBeCloseTo(0.75, 8);
    expect(chart.xs?.[3]).toBe(1);
  });

  it('24 小时基准离窗口太远时不给涨跌幅', () => {
    const old = [{ at: now - 111 * 3_600_000, equity: 100 }, { at: now, equity: 110 }];
    const window = { kind: 'rolling' as const, from: now - 86_400_000, to: now, referenceAt: now - 86_400_000, label: '24h' as const };
    expect(equityWindowChartOf(old, window, 110).equity24h).toBeUndefined();
    const fresh = [{ at: now - 86_400_000, equity: 100 }, { at: now, equity: 110 }];
    expect(equityWindowChartOf(fresh, window, 110).equity24h).toBeCloseTo(10, 8);
  });
});
