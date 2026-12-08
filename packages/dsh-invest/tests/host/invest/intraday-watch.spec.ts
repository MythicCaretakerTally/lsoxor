// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分时后端 watch：开盘起、收盘/TTL 停、同标的复用、只落已收盘 bar。
 *
 * @module tests/host/invest/intraday-watch
 */

import { describe, expect, it, vi } from 'vitest';
import { createIntradayWatch } from '../../../src/host/invest/intraday-watch.ts';
import type { LiveBarEvent } from '../../../src/host/feed/live.ts';

const CLOCK = {
  timezone: 'Asia/Shanghai',
  sessions: [
    { open: '09:30', close: '11:30' },
    { open: '13:00', close: '15:00' },
  ],
} as const;

const NOW = Date.UTC(2026, 10, 5, 2, 0); // 10:00 上海

function harness(overrides: { hasBars?: boolean; clock?: typeof CLOCK | null } = {}) {
  const subscribes: { query: Record<string, unknown>; stop: ReturnType<typeof vi.fn> }[] = [];
  const records: { query: Record<string, unknown>; bars: readonly unknown[] }[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  let onBar: ((event: LiveBarEvent) => void) | undefined;
  const watch = createIntradayWatch({
    subscribe: (query, handler) => {
      onBar = handler;
      const stop = vi.fn();
      subscribes.push({ query, stop });
      return { stop };
    },
    record: (query, bars) => { records.push({ query, bars }); },
    clockOf: () => (overrides.clock === null ? undefined : CLOCK),
    hasBars: () => overrides.hasBars !== false,
    now: () => NOW,
    setTimer: (fn, ms) => {
      timers.push({ fn, ms });
      return () => {};
    },
  });
  return { watch, subscribes, records, timers, emit: (event: LiveBarEvent) => onBar?.(event) };
}

const barEvent = (time: number, closed = false): LiveBarEvent => ({
  bar: { time, open: 10, high: 10, low: 10, close: 10, volume: 1 },
  closed,
  transport: 'polling',
});

describe('createIntradayWatch', () => {
  it('开盘内启动一次 1m 订阅，同标的复用', () => {
    const { watch, subscribes } = harness();
    watch.watch({ venue: 'eastmoney.sh.stock', ticker: '600519' });
    watch.watch({ venue: 'eastmoney.sh.stock', ticker: '600519' });
    expect(subscribes).toHaveLength(1);
    expect(subscribes[0]?.query.timeframe).toBe('1');
    expect(watch.size()).toBe(1);
  });

  it('只落已收盘/已过分钟的 bar', () => {
    const { watch, records, emit } = harness();
    watch.watch({ venue: 'v', ticker: 't' });
    emit(barEvent(NOW)); // 当前分钟的形成中 bar
    expect(records).toHaveLength(0);
    emit(barEvent(NOW - 60_000, true));
    expect(records).toHaveLength(1);
    expect(records[0]?.query).toEqual({ venue: 'v', ticker: 't', timeframe: '1' });
  });

  it('收盘定时器到点退订', () => {
    const { watch, subscribes, timers } = harness();
    watch.watch({ venue: 'v', ticker: 't' });
    expect(subscribes).toHaveLength(1);
    const closeTimer = timers[0];
    closeTimer?.fn();
    expect(subscribes[0]?.stop).toHaveBeenCalled();
    expect(watch.size()).toBe(0);
  });

  it('没有 bars 通道 / 收盘状态不起 watch', () => {
    const noBars = harness({ hasBars: false });
    noBars.watch.watch({ venue: 'v', ticker: 't' });
    expect(noBars.subscribes).toHaveLength(0);
    const closed = harness({ clock: null });
    closed.watch.watch({ venue: 'v', ticker: 't' });
    expect(closed.subscribes).toHaveLength(0);
  });
});
