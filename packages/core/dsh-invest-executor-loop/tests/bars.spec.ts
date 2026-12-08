// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { createBarInbox } from '../src/bars.ts';
import type { InboundBar } from '../src/bars.ts';
const bar = (overrides: Partial<InboundBar> = {}): InboundBar => ({
  venue: 'binance', instrument: 'BTCUSDT', timeframe: '1m', time: 0,
  open: 100, high: 101, low: 99, close: 100.5, volume: 2, ...overrides,
});

it('aggregates bars by venue, instrument, and timeframe', () => {
  const inbox = createBarInbox();
  expect(inbox.add(bar({ time: 60_000, open: 100, high: 103, low: 99, close: 102, volume: 2 }))).toBe(true);
  expect(inbox.add(bar({ time: 120_000, open: 102, high: 104, low: 101, close: 103, volume: 3 }))).toBe(true);
  expect(inbox.add(bar({ timeframe: '5m', time: 60_000, open: 50, high: 55, low: 49, close: 54, volume: undefined }))).toBe(true);

  expect(inbox.peek()).toEqual([
    { key: 'binance|BTCUSDT|1m', venue: 'binance', instrument: 'BTCUSDT', timeframe: '1m', first: 100, last: 103, high: 104, low: 99, count: 2, volume: 5, fromTime: 60_000, toTime: 120_000 },
    { key: 'binance|BTCUSDT|5m', venue: 'binance', instrument: 'BTCUSDT', timeframe: '5m', first: 50, last: 54, high: 55, low: 49, count: 1, volume: 0, fromTime: 60_000, toTime: 60_000 },
  ]);
});

it('drains each aggregate exactly once', () => {
  const inbox = createBarInbox();
  inbox.add(bar());
  expect(inbox.drain()).toHaveLength(1);
  expect(inbox.peek()).toEqual([]);
  expect(inbox.drain()).toEqual([]);
});

it('drops a bar whose price, range, or time is unusable', () => {
  const inbox = createBarInbox();
  expect(inbox.add(bar({ high: Number.NaN }))).toBe(false);
  expect(inbox.add(bar({ low: 0 }))).toBe(false);
  expect(inbox.add(bar({ close: Number.POSITIVE_INFINITY }))).toBe(false);
  expect(inbox.add(bar({ high: 99, low: 100 }))).toBe(false);
  expect(inbox.add(bar({ time: 1.5 }))).toBe(false);
  expect(inbox.add(bar({ volume: -1 }))).toBe(false);
  expect(inbox.add(bar({ instrument: '' }))).toBe(false);
  expect(inbox.peek()).toEqual([]);
});
