// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createLiveBarRecorder } from '../../../src/host/trading/live-bar-recorder.ts';
import type { FeedBar } from '../../../src/host/feed/index.ts';

const bar = (time: number): FeedBar => ({ time, open: 1, high: 2, low: 1, close: 2, volume: 3 });

describe('live bar recorder', () => {
  it('writes the mapped cache key and throttles the same series', () => {
    let now = 1_000;
    const write = vi.fn(async () => {});
    const recorder = createLiveBarRecorder({ cache: () => ({ write }), now: () => now, intervalMs: 60_000 });
    recorder.record({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '1' }, [bar(1)]);
    expect(write).toHaveBeenCalledWith(
      { source: 'binance', symbol: 'BTCUSDT', timeframe: '1' },
      [bar(1)],
    );
    write.mockClear();
    now += 1_000;
    recorder.record({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '1' }, [bar(2)]);
    expect(write).not.toHaveBeenCalled();
    recorder.record({ venue: 'binance', ticker: 'ETHUSDT', timeframe: '1' }, [bar(2)]);
    expect(write).toHaveBeenCalledTimes(1);
    write.mockClear();
    now += 60_000;
    recorder.record({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '1' }, [bar(3)]);
    expect(write).toHaveBeenCalledWith(
      { source: 'binance', symbol: 'BTCUSDT', timeframe: '1' },
      [bar(3)],
    );
  });

  it('ignores an empty batch and reports a failed write without throwing', async () => {
    const write = vi.fn(async () => { throw new Error('disk full'); });
    const warn = vi.fn();
    const recorder = createLiveBarRecorder({ cache: () => ({ write }), warn });
    recorder.record({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '1' }, []);
    expect(write).not.toHaveBeenCalled();
    recorder.record({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '1' }, [bar(1)]);
    await Promise.resolve();
    await Promise.resolve();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('disk full'));
  });
});
