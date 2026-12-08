/**
 * hover 图：SVG 渲染、A 股分时轴与订阅生命周期。
 * @module tests/client/quote-hover-chart
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { OHLCV } from '@luxalgo/vela';
import { QuoteHoverChart } from '../../src/client/components/quote-hover-chart.tsx';
import { flush, mount, type Mounted } from './helpers/kit.ts';

vi.mock('../../src/client/quote-chart-data.ts', () => data);

const data = vi.hoisted(() => ({
  loadQuoteChartContext: vi.fn(),
  loadQuoteChartData: vi.fn(),
  preloadQuoteHoverChart: vi.fn(),
}));

const stream = vi.hoisted(() => {
  const subscriptions: Array<{ readonly stop: ReturnType<typeof vi.fn> }> = [];
  let onBar: ((bar: unknown) => void) | undefined;
  const subscribe = vi.fn((_need: unknown, handler: (bar: unknown) => void) => {
    onBar = handler;
    const entry = { stop: vi.fn() };
    subscriptions.push(entry);
    return entry.stop;
  });
  return {
    subscriptions,
    subscribe,
    emit(bar: unknown) { onBar?.(bar); },
    sharedMarketStream: () => ({ subscribe }),
  };
});
vi.mock('../../src/client/chart/market-stream.ts', () => ({
  sharedMarketStream: stream.sharedMarketStream,
}));

const LABELS = {
  loading: 'loading',
  empty: 'empty',
  error: 'error',
  average: 'Avg',
  prevClose: 'Prev close',
  open: 'Open',
  lunch: 'Lunch',
  intraday: 'Intraday',
  window: '24H',
} as const;

const BARS: OHLCV[] = [
  { time: 60_000, open: 10, high: 11, low: 9, close: 10.5, volume: 1 },
  { time: 120_000, open: 10.5, high: 12, low: 10, close: 11.5, volume: 2 },
];

const PLAN = {
  mode: 'window',
  timeframe: '1',
  priceStyle: 'candles',
  from: 0,
  to: 121_000,
  limit: 2,
} as const;

function target() {
  return { venue: 'binance', ticker: 'BTC/USDT', market: 'spot', family: 'spot' } as const;
}

async function waitReady(mounted: Mounted): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    if (mounted.query('[data-testid="quote-hover-chart"]')?.getAttribute('data-status') === 'ready') return;
  }
}

beforeEach(() => {
  data.loadQuoteChartContext.mockReset();
  data.loadQuoteChartData.mockReset();
  data.loadQuoteChartData.mockResolvedValue({
    plan: PLAN,
    bars: BARS,
    identity: { family: 'spot' },
  });
  data.preloadQuoteHoverChart.mockReset();
  stream.subscriptions.length = 0;
  stream.subscribe.mockClear();
});

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('QuoteHoverChart', () => {
  it('ready 后画 SVG 并订阅实时 bar；隐藏退订；恢复可见重订；卸载退订', async () => {
    const mounted = mount(createElement(QuoteHoverChart, {
      target: target(),
      locale: 'en',
      labels: LABELS,
      currentPrice: 12,
      openPrice: 10,
      previousClose: 9.5,
      trend: 'up',
    }));
    await waitReady(mounted);
    expect(mounted.query('svg[data-testid="quote-hover-chart-svg"]')).not.toBeNull();
    expect(mounted.query('[data-testid="quote-hover-chart-current-price"]')?.textContent).toBe('12.00');
    expect(mounted.text()).toContain('24H');
    expect(mounted.text()).toContain('Open 10.00');
    expect(stream.subscribe).toHaveBeenCalledTimes(1);
    const firstStop = stream.subscriptions[0]!.stop;

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    await flush(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(firstStop).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    await flush(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(stream.subscribe).toHaveBeenCalledTimes(2);
    const secondStop = stream.subscriptions[1]!.stop;

    mounted.unmount();
    expect(secondStop).toHaveBeenCalledTimes(1);
  });

  it('A 股分时按交易窗口压掉午休，标出时段边界与均价、昨收', async () => {
    const day = '2026-12-17';
    const clock = {
      timezone: 'Asia/Shanghai',
      sessions: [
        { open: '09:30', close: '11:30' },
        { open: '13:00', close: '15:00' },
      ],
      holidays: [],
    };
    const from = Date.parse(`${day}T09:30:00+08:00`);
    const bars: OHLCV[] = [
      { time: from, open: 10, high: 11, low: 9, close: 10.5, volume: 1 },
      { time: Date.parse(`${day}T13:00:00+08:00`), open: 10.5, high: 12, low: 10, close: 11.5, volume: 2 },
      { time: Date.parse(`${day}T14:00:00+08:00`), open: 11.5, high: 12, low: 11, close: 11, volume: 1 },
    ];
    data.loadQuoteChartData.mockResolvedValueOnce({
      plan: {
        mode: 'intraday',
        timeframe: '1',
        priceStyle: 'line',
        from,
        to: Date.parse(`${day}T15:00:00+08:00`),
        limit: 330,
        clock,
      },
      bars,
      identity: { family: 'stock' },
    });
    const mounted = mount(createElement(QuoteHoverChart, {
      target: { venue: 'tencent', ticker: '600519', market: 'stock', family: 'stock' },
      locale: 'en',
      labels: LABELS,
      currentPrice: 12,
      previousClose: 9.5,
      openPrice: 10,
      trend: 'down',
    }));
    await waitReady(mounted);
    const text = mounted.text();
    expect(text).toContain('12-17 · Intraday');
    expect(text).toContain('Avg');
    expect(text).toContain('Prev close 9.50');
    expect(text).toContain('09:30');
    expect(text).toContain('11:30');
    expect(text).toContain('13:00');
    expect(text).toContain('14:01');
    expect(text).toContain('Lunch');
    expect(mounted.query('[data-testid="quote-hover-chart-current-price"]')?.textContent).toBe('12.00');
  });

  it('历史读取失败时用回退的持仓标记折线，并继续订阅实时 K 线', async () => {
    data.loadQuoteChartData.mockRejectedValueOnce(new Error('HTTP 451'));
    data.loadQuoteChartContext.mockResolvedValueOnce({ plan: { ...PLAN, limit: 10 }, identity: { family: 'spot' } });
    const mounted = mount(createElement(QuoteHoverChart, {
      target: target(),
      locale: 'en',
      labels: LABELS,
      currentPrice: 11,
      openPrice: 10,
      previousClose: 9.5,
      trend: 'up',
      fallback: [
        { at: 60_000, mark: 10, volume: 0 },
        { at: 120_000, mark: 11, volume: 0 },
      ],
    }));
    await waitReady(mounted);
    expect(mounted.query('[data-testid="quote-hover-chart"]')?.getAttribute('data-status')).toBe('ready');
    expect(mounted.query('.dsh-invest-quote-chart-canvas')?.getAttribute('data-chart-bars')).toBe('2');
    expect(stream.subscribe).toHaveBeenCalledTimes(1);
    stream.emit({ time: 180_000, open: 11, high: 12, low: 11, close: 12, volume: 1 });
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 220)); });
    expect(mounted.query('.dsh-invest-quote-chart-canvas')?.getAttribute('data-chart-bars')).toBe('3');
  });

  it('分时直接复用行情 spark：用整场横轴、报价的均价与开高低，不再取历史也不订阅', async () => {
    const day = '2026-12-17';
    const clock = {
      timezone: 'Asia/Shanghai',
      sessions: [
        { open: '09:30', close: '11:30' },
        { open: '13:00', close: '15:00' },
      ],
      holidays: [],
    };
    const open = Date.parse(`${day}T09:30:00+08:00`);
    const close = Date.parse(`${day}T15:00:00+08:00`);
    const noon = Date.parse(`${day}T11:30:00+08:00`);
    const afternoon = Date.parse(`${day}T13:00:00+08:00`);
    data.loadQuoteChartContext.mockResolvedValueOnce({
      plan: {
        mode: 'intraday',
        timeframe: '1',
        priceStyle: 'line',
        from: open,
        to: close,
        limit: 330,
        clock,
      },
      identity: { family: 'stock' },
    });
    const sparkTimes = [open, open + 60_000, open + 2 * 60_000];
    const mounted = mount(createElement(QuoteHoverChart, {
      target: { venue: 'tencent', ticker: '600519', market: 'stock', family: 'stock' },
      locale: 'en',
      labels: LABELS,
      currentPrice: 11,
      previousClose: 9.5,
      openPrice: 10,
      spark: [10, 10.5, 11],
      sparkAverage: [10, 10.2, 10.4],
      sparkVolume: [100, 200, 300],
      sparkTimes,
      sparkAxis: { windows: [[open, noon], [afternoon, close]] },
      trend: 'down',
    }));
    await waitReady(mounted);
    const text = mounted.text();
    expect(text).toContain('12-17 · Intraday');
    expect(text).toContain('Avg');
    expect(text).toContain('Prev close 9.50');
    expect(text).toContain('09:30');
    expect(text).toContain('11:30');
    expect(text).toContain('13:00');
    expect(text).toContain('15:00');
    expect(text).toContain('Lunch');
    expect(text).toContain('0.00%');
    expect(mounted.query('[data-testid="quote-hover-chart-current-price"]')?.textContent).toBe('11.00');
    const svg = mounted.query('svg[data-testid="quote-hover-chart-svg"]');
    expect(svg?.querySelectorAll('[data-testid="quote-hover-volume"] rect')).toHaveLength(3);
    const canvas = mounted.query('.dsh-invest-quote-chart-canvas');
    expect(canvas?.getAttribute('data-source-bars')).toBe('3');
    expect(canvas?.getAttribute('data-chart-bars')).toBe('3');
    expect(canvas?.getAttribute('data-interval')).toBe('1');
    expect(mounted.query('[data-testid="quote-hover-chart"]')?.getAttribute('data-mode')).toBe('intraday');
    expect(data.loadQuoteChartData).not.toHaveBeenCalled();
    expect(stream.subscribe).not.toHaveBeenCalled();
  });

  it('分时线色取 spark 最后一点对昨收，首点回落但仍高于昨收按涨色', async () => {
    const day = '2026-12-17';
    const clock = {
      timezone: 'Asia/Shanghai',
      sessions: [
        { open: '09:30', close: '11:30' },
        { open: '13:00', close: '15:00' },
      ],
      holidays: [],
    };
    const open = Date.parse(`${day}T09:30:00+08:00`);
    const close = Date.parse(`${day}T15:00:00+08:00`);
    const noon = Date.parse(`${day}T11:30:00+08:00`);
    const afternoon = Date.parse(`${day}T13:00:00+08:00`);
    data.loadQuoteChartContext.mockResolvedValueOnce({
      plan: {
        mode: 'intraday',
        timeframe: '1',
        priceStyle: 'line',
        from: open,
        to: close,
        limit: 330,
        clock,
      },
      identity: { family: 'stock' },
    });
    const sparkTimes = [open, open + 60_000, open + 2 * 60_000];
    const mounted = mount(createElement(QuoteHoverChart, {
      target: { venue: 'tencent', ticker: '600519', market: 'stock', family: 'stock' },
      locale: 'en',
      labels: LABELS,
      currentPrice: 11.5,
      previousClose: 11,
      openPrice: 10,
      spark: [12, 11, 11.5],
      sparkTimes,
      sparkAxis: { windows: [[open, noon], [afternoon, close]] },
      trend: 'down',
    }));
    await waitReady(mounted);
    const svg = mounted.query('svg[data-testid="quote-hover-chart-svg"]');
    expect(svg?.querySelector('path[stroke="#f6465d"]')).not.toBeNull();
    expect(svg?.textContent).toContain('0.00%');
  });
});
