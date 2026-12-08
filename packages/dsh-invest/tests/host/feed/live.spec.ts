// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** 轮询式实时源：首帧、间隔、停止与诊断。 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLiveBars } from '../../../src/host/feed/live.ts';

const bar = (time: number) => ({ time, open: 1, high: 2, low: 1, close: 2, volume: 10 });

describe('createLiveBars', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('订阅立刻读一次，之后按间隔轮询；stop 后不再读', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const live = createLiveBars({
      pollIntervalMs: 5_000,
      bars: async () => { calls += 1; return [bar(calls)]; },
    });
    const seen: number[] = [];
    const sub = live.subscribe({ venue: 'sse', ticker: '510050', timeframe: 'D', limit: 300 }, (event) => {
      seen.push(event.bar.time);
      expect(event.closed).toBe(false);
      expect(event.transport).toBe('polling');
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([1]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(seen).toEqual([1, 2]);
    sub.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(seen).toEqual([1, 2]);
    expect(live.transports()).toEqual([]);
  });

  it('轮询失败只告警一次，并继续下一次', async () => {
    vi.useFakeTimers();
    const warn = vi.fn();
    let calls = 0;
    const live = createLiveBars({
      pollIntervalMs: 1_000,
      warn,
      bars: async () => {
        calls += 1;
        if (calls < 3) throw new Error('boom');
        return [bar(calls)];
      },
    });
    const seen: number[] = [];
    live.subscribe({ venue: 'sse', ticker: '510050', timeframe: 'D' }, (event) => seen.push(event.bar.time));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(seen).toEqual([3, 4]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(live.transports()[0]?.transport).toBe('polling');
    live.stopAll();
  });
});
