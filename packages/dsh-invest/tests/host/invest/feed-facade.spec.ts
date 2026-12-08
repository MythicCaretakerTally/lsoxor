import { describe, expect, it, vi } from 'vitest';
import { createRouterQueryFacade } from '../../../src/host/invest/feed-facade.ts';
import type { InvestRouter, RouterStats } from '../../../src/host/invest/router.ts';
import { FeedError, type HostFeed } from '../../../src/host/feed/index.ts';

const bar = { time: 1, open: 1, high: 1, low: 1, close: 1 };

function feedOf(bars = vi.fn(async () => ({ bars: [bar], asOf: 1 }))) {
  const symbols = vi.fn(async () => ({ symbols: [], asOf: 1 }));
  return { feed: { bars, symbols } as unknown as HostFeed, bars, symbols };
}

const emptyStats = (): RouterStats => ({ hitLake: 0, hitCache: 0, upstream: 0, singleFlight: 0, errors: { 'bad-args': 0, 'not-covered': 0, 'rate-limited': 0, 'upstream-error': 0, cancelled: 0 } });

const routerOf = (history: InvestRouter['history']): InvestRouter => ({
  history,
  catalog: vi.fn(),
  quote: vi.fn(),
  query: vi.fn(),
  symbols: vi.fn(),
  tickers: vi.fn(),
  symbolInfo: vi.fn(),
  calendar: vi.fn(),
  coverage: vi.fn(),
  open: vi.fn(),
  noteError: vi.fn(),
  stats: emptyStats,
});

describe('createRouterQueryFacade', () => {
  it('symbols/tickers/symbolInfo/calendar 也走 Router，并把失败重抛成 FeedError', async () => {
    const { feed } = feedOf();
    const router = routerOf(vi.fn() as never);
    (router.symbols as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, data: { symbols: [{ ticker: 'X' }], asOf: 1 } });
    (router.tickers as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, data: { tickers: [{ ticker: 'X', price: 1 }], asOf: 1 } });
    (router.symbolInfo as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, data: { ticker: 'X' } });
    (router.calendar as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, data: { windows: [[1, 2]] } });
    const facade = createRouterQueryFacade(router, feed);
    expect(await facade.symbols?.('sse')).toEqual({ symbols: [{ ticker: 'X' }], asOf: 1 });
    expect(await facade.tickers?.('sse')).toEqual({ tickers: [{ ticker: 'X', price: 1 }], asOf: 1 });
    expect(await facade.symbolInfo?.('sse', 'X')).toEqual({ ticker: 'X' });
    expect(await facade.symbolInfo?.('sse', 'X', 'spot')).toEqual({ ticker: 'X' });
    expect(router.symbolInfo).toHaveBeenLastCalledWith({ venue: 'sse', ticker: 'X', market: 'spot' });
    expect(await facade.calendar?.('sse', 'X', { from: 1, to: 2, session: 'regular' })).toEqual({ windows: [[1, 2]] });

    (router.tickers as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false, code: 'rate-limited', message: 'slow' });
    await expect(facade.tickers?.('sse')).rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('online 读绕过 Router，直接落到内层行情面（否则又会命中湖）', async () => {
    const { feed, bars } = feedOf();
    const history = vi.fn(async () => ({ ok: true as const, data: { venue: 'sse', bars: [bar] }, asOf: 5 }));
    const facade = createRouterQueryFacade(routerOf(history), feed);
    const result = await facade.bars({
      venue: 'binance', ticker: 'BTCUSDT', timeframe: '1', market: 'spot', limit: 2, online: true,
    });
    expect(history).not.toHaveBeenCalled();
    expect(bars).toHaveBeenCalledWith({
      venue: 'binance', ticker: 'BTCUSDT', timeframe: '1', market: 'spot', limit: 2, online: true,
    });
    expect(result.bars).toEqual([bar]);
  });

  it('bars 走 Router.history：Vela 周期翻成契约层，信封/顶层带 stale 与 truncated', async () => {
    const { feed } = feedOf();
    const history = vi.fn(async () => ({
      ok: true as const,
      data: { venue: 'sse', bars: [bar], truncated: true as const },
      asOf: 5,
      stale: true as const,
    }));
    const facade = createRouterQueryFacade(routerOf(history), feed);
    const result = await facade.bars({
      venue: 'sse', ticker: '510050', timeframe: '60', from: 1, to: 2, limit: 30, session: 'extended',
    });
    expect(history).toHaveBeenCalledWith({
      venue: 'sse', ticker: '510050', timeframe: '1h', from: 1, to: 2, limit: 30, session: 'extended',
    });
    // 两条形状并存：旧顶层字段 + 新信封；truncated 两边都有，旧客户端也看得见。
    expect(result).toEqual({
      ok: true,
      data: { venue: 'sse', bars: [bar] },
      bars: [bar],
      asOf: 5,
      stale: true,
      truncated: true,
    });
  });

  it('market 拼进 instrument（与 /router 的 ticker 前缀同一条身份轴）', async () => {
    const { feed } = feedOf();
    const history = vi.fn(async () => ({
      ok: true as const,
      data: { venue: 'binance', bars: [] },
      asOf: 1,
    }));
    await createRouterQueryFacade(routerOf(history), feed).bars({
      venue: 'binance', ticker: 'BTCUSDT', market: 'linear-usdt', timeframe: '60',
    });
    expect(history).toHaveBeenCalledWith(expect.objectContaining({
      venue: 'binance', ticker: 'BTCUSDT', market: 'linear-usdt',
    }));
  });

  it('空区间仍是成功（与 /router/history 同语义，不折 404）', async () => {
    const history = vi.fn(async () => ({
      ok: true as const,
      data: { venue: 'sse', bars: [] },
      asOf: 1,
    }));
    const result = await createRouterQueryFacade(routerOf(history), feedOf().feed)
      .bars({ venue: 'sse', ticker: '510050', timeframe: 'D', from: 1, to: 2 });
    expect(result).toMatchObject({ ok: true, data: { venue: 'sse', bars: [] }, bars: [], asOf: 1 });
  });

  it('契约层没有对应档位的旧周期（1q）回落 feed.bars', async () => {
    const { feed, bars } = feedOf();
    const history = vi.fn();
    const facade = createRouterQueryFacade(routerOf(history as never), feed);
    await facade.bars({ venue: 'sse', ticker: '510050', timeframe: '1q' });
    expect(history).not.toHaveBeenCalled();
    expect(bars).toHaveBeenCalledTimes(1);
  });

  it('Router 的失败码折回 FeedError；cancelled 保留为 cancelled（与 /router 一样落 499）', async () => {
    const { feed } = feedOf();
    const notCovered = createRouterQueryFacade(routerOf(async () => ({
      ok: false as const, code: 'not-covered' as const, message: 'x',
    })), feed);
    await expect(notCovered.bars({ venue: 'sse', ticker: 'X', timeframe: 'D' }))
      .rejects.toMatchObject({ code: 'not-covered' });

    const cancelled = createRouterQueryFacade(routerOf(async () => ({
      ok: false as const, code: 'cancelled' as const, message: 'aborted',
    })), feed);
    const error = await cancelled.bars({ venue: 'sse', ticker: 'X', timeframe: 'D' }).catch((one) => one);
    expect(error).toBeInstanceOf(FeedError);
    expect(error.code).toBe('cancelled');
    // Router 的 counted() 已经记过这次失败，路由层不能再加一次。
    expect(error.counted).toBe(true);
  });

  it('非 bars 路径也走 Router（symbols）', async () => {
    const { feed } = feedOf();
    const router = routerOf(vi.fn() as never);
    (router.symbols as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, data: { symbols: [], asOf: 1 } });
    const facade = createRouterQueryFacade(router, feed);
    await facade.symbols!('sse');
    expect(router.symbols).toHaveBeenCalledWith({ venue: 'sse' });
  });
});
