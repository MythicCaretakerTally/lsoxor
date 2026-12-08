// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `ctx.investMarketWatch`：结构校验、周期翻译与端口转发。
 */

import { describe, expect, it, vi } from 'vitest';
import { createInvestMarketWatch, MarketWatchError } from '../../src/host/invest/market-watch.ts';
import type { VenueInfo } from '../../src/shared/invest/projection.ts';

function venue(id: string, timeframes: readonly string[] | null = ['1m', '5m', '1h']): VenueInfo {
  return {
    id,
    display: { zh: id, en: id },
    markets: [],
    caps: timeframes === null ? {} : { history: { timeframes, pageSize: 500, adjust: [] } },
  } as unknown as VenueInfo;
}

function make(overrides: Partial<Parameters<typeof createInvestMarketWatch>[0]> = {}) {
  const read = overrides.read ?? vi.fn(async () => ({
    bars: [{ time: 1, open: 1, high: 1, low: 1, close: 1 }],
    asOf: 2,
  }));
  const stop = vi.fn();
  const subscribe = overrides.subscribe ?? vi.fn(() => ({ stop, transport: () => 'polling' as const }));
  const watch = createInvestMarketWatch({
    venues: () => [venue('binance'), venue('empty', null)],
    defaultRoot: () => '/tmp/root',
    read,
    subscribe,
  });
  return { watch, read, subscribe, stop };
}

describe('investMarketWatch', () => {
  it('supports：坏周期 / 未知 venue / caps 不覆盖', () => {
    const { watch } = make();
    expect(watch.supports({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '1m' })).toEqual({ ok: true });
    expect(watch.supports({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '1q' as never })).toMatchObject({ ok: false, code: 'bad-args' });
    expect(watch.supports({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '1d' })).toMatchObject({ ok: false, code: 'not-covered' });
    expect(watch.supports({ venue: 'nope', ticker: 'BTCUSDT', timeframe: '1m' })).toMatchObject({ ok: false, code: 'not-covered' });
    expect(watch.supports({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '15m' })).toMatchObject({ ok: false, code: 'not-covered' });
    expect(watch.supports({ venue: 'empty', ticker: 'X', timeframe: '15m' })).toEqual({ ok: true });
  });

  it('read：翻译成 Vela 写法并透传 workspace/limit/stale', async () => {
    const read = vi.fn(async () => ({ bars: [], asOf: 7, stale: true }));
    const { watch } = make({ read });
    const result = await watch.read(
      { venue: 'binance', ticker: 'BTCUSDT', timeframe: '1h' },
      { workspace: '/tmp/ws', limit: 10 },
    );
    expect(result).toEqual({ bars: [], asOf: 7, stale: true });
    expect(read).toHaveBeenCalledWith(
      { venue: 'binance', ticker: 'BTCUSDT', timeframe: '60' },
      '/tmp/ws',
      10,
    );
    await expect(watch.read({ venue: 'binance', ticker: 'X', timeframe: '1q' as never })).rejects.toBeInstanceOf(MarketWatchError);
  });

  it('subscribe：转发 closed/transport，并在 signal abort 时 stop', () => {
    let emit: ((event: { bar: { time: number; open: number; high: number; low: number; close: number }; closed: boolean; transport: 'websocket' | 'polling' | 'connecting' }) => void) | undefined;
    const { watch, stop } = make({
      subscribe: (_query, _root, onEvent) => {
        emit = onEvent;
        return { stop, transport: () => 'websocket' as const };
      },
    });
    const seen: unknown[] = [];
    const controller = new AbortController();
    const handle = watch.subscribe(
      { venue: 'binance', ticker: 'BTCUSDT', timeframe: '1m' },
      (event) => { seen.push(event); },
      { signal: controller.signal },
    );
    emit?.({ bar: { time: 1, open: 1, high: 1, low: 1, close: 2 }, closed: true, transport: 'websocket' });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ closed: true, transport: 'websocket', bar: { close: 2 } });
    expect(handle.transport()).toBe('websocket');
    controller.abort();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
