import { describe, expect, it, vi } from 'vitest';
import { createInvestRouter } from '../../../src/host/invest/router.ts';
import { createInvestDirectory } from '../../../src/host/invest/directory.ts';
import { createTestSources } from '../../helpers/source-registry.ts';
import { FeedError } from '../../../src/host/feed/index.ts';
import type { HostFeed } from '../../../src/host/feed/index.ts';
import { createSharedFeed } from '../../../src/host/feed/shared-feed.ts';
import { createFlightLedger } from '../../../src/host/feed/flight.ts';

const text = (zh: string, en = zh) => ({ zh, en });
const BAR = { time: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: 7 };

/** 一个只实现 bars 的 feed 替身。 */
function feed(handler: () => Promise<{ bars: typeof BAR[]; asOf: number; stale?: boolean }>): HostFeed {
  return {
    bars: vi.fn(async () => handler()),
    symbols: vi.fn(async () => []),
  } as unknown as HostFeed;
}

function directoryFor(
  timeframes: readonly string[],
  accepts: (ticker: string) => boolean,
  markets?: readonly string[],
) {
  const registry = createTestSources();
  registry.register({
    descriptor: { id: 'sse', label: text('上交所') },
    venue: {
      id: 'sse', provider: 'sse', timeframes, maxLimit: 100, notCoveredStatus: [], accepts,
      ...(markets === undefined ? {} : { markets }),
    },
  } as never);
  return createInvestDirectory(registry);
}

describe('Router 的 unary 面', () => {
  const directory = () => directoryFor(['D'], () => true);
  it('symbols 走 feed 并按 market 过滤；空市场 → not-covered', async () => {
    const fake = {
      symbols: async () => ({
        symbols: [
          { ticker: '510050', market: 'etf' },
          { ticker: 'BTCUSDT', market: 'spot' },
        ],
        asOf: 7,
      }),
    } as unknown as HostFeed;
    const router = createInvestRouter({ directory: directory(), feed: fake });
    const all = await router.symbols({ venue: 'sse' });
    expect(all).toMatchObject({ ok: true, data: { symbols: [{ ticker: '510050' }, { ticker: 'BTCUSDT' }] } });
    const etf = await router.symbols({ venue: 'sse', market: 'etf' });
    expect(etf).toMatchObject({ ok: true, data: { symbols: [{ ticker: '510050' }] } });
    const missing = await router.symbols({ venue: 'sse', market: 'perp' });
    expect(missing).toMatchObject({ ok: false, code: 'not-covered' });
  });

  it('tickers / symbolInfo / calendar 走 Router 并折错误码', async () => {
    const fake = {
      tickers: async () => ({ tickers: [{ ticker: 'BTCUSDT', price: 1 }], asOf: 9 }),
      symbolInfo: async () => ({ ticker: 'BTCUSDT', description: 'BTC' }),
      calendar: async () => ({ windows: [[1, 2]] }),
    } as unknown as HostFeed;
    const router = createInvestRouter({ directory: directory(), feed: fake });
    expect(await router.tickers({ venue: 'sse' })).toMatchObject({ ok: true, data: { tickers: [{ ticker: 'BTCUSDT' }] } });
    expect(await router.symbolInfo({ venue: 'sse', ticker: 'BTCUSDT' })).toMatchObject({ ok: true, data: { ticker: 'BTCUSDT' } });
    expect(await router.calendar({ venue: 'sse', ticker: 'BTCUSDT', from: 1, to: 2, session: 'regular' }))
      .toMatchObject({ ok: true, data: { windows: [[1, 2]] } });
  });

  it('symbolInfo：ticker 带声明的市场前缀时剥掉，市场显式传给行情面', async () => {
    const calls: Array<{ venue: string; ticker: string; market?: string }> = [];
    const fake = {
      venues: [{ id: 'tencent', markets: ['stock', 'etf'] }],
      symbolInfo: async (venue: string, ticker: string, market?: string) => {
        calls.push({ venue, ticker, ...(market === undefined ? {} : { market }) });
        return { ticker, ...(market === undefined ? {} : { market }) };
      },
    } as unknown as HostFeed;
    const router = createInvestRouter({ directory: directory(), feed: fake });
    await expect(router.symbolInfo({ venue: 'tencent', ticker: 'stock:000002' }))
      .resolves.toMatchObject({ ok: true, data: { ticker: '000002', market: 'stock' } });
    await expect(router.symbolInfo({ venue: 'tencent', ticker: '000002', market: 'etf' }))
      .resolves.toMatchObject({ ok: true, data: { ticker: '000002', market: 'etf' } });
    expect(calls).toEqual([
      { venue: 'tencent', ticker: '000002', market: 'stock' },
      { venue: 'tencent', ticker: '000002', market: 'etf' },
    ]);
  });

  it('缺能力时回 not-covered，不当成 upstream-error', async () => {
    const router = createInvestRouter({ directory: directory(), feed: feed(async () => ({ bars: [BAR], asOf: 1 })) });
    expect(await router.tickers({ venue: 'sse' })).toMatchObject({ ok: false, code: 'not-covered' });
    expect(await router.symbolInfo({ venue: 'sse', ticker: 'BTC' })).toMatchObject({ ok: false, code: 'not-covered' });
    expect(await router.calendar({ venue: 'sse', ticker: 'BTC', from: 1, to: 2, session: 'regular' }))
      .toMatchObject({ ok: false, code: 'not-covered' });
  });
});

describe('router.history', () => {
  it('周期接受 Vela 写法并归一为 N+单位', async () => {
    const bars = vi.fn(async () => ({ bars: [BAR], asOf: 1 }));
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: { bars, symbols: vi.fn() } as unknown as HostFeed,
    });
    const result = await router.history({ venue: 'sse', ticker: '510050', timeframe: 'D' });
    expect(result.ok).toBe(true);
    expect(bars).toHaveBeenCalledWith(expect.objectContaining({ timeframe: 'D' }));
  });

  it('成功时返回 venue + bars + asOf', async () => {
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: feed(async () => ({ bars: [BAR], asOf: 42 })),
    });
    const result = await router.history({ venue: 'sse', ticker: '510050', timeframe: '1d' });
    expect(result).toEqual({ ok: true, data: { venue: 'sse', bars: [BAR] }, asOf: 42 });
  });

  it('结构化入口把 venue/ticker/market 分开交给目录与 feed，不拼串', async () => {
    const refCandidates = vi.fn(() => [{
      id: 'binance', provider: 'binance', timeframes: ['1h'], maxLimit: 100, notCoveredStatus: [],
      markets: ['linear-usdt'],
    }]);
    const bars = vi.fn(async () => ({ bars: [BAR], asOf: 1 }));
    const router = createInvestRouter({
      directory: { resolveHistoryRefCandidates: refCandidates, venues: () => [] } as never,
      feed: { bars, symbols: vi.fn() } as unknown as HostFeed,
    });
    const result = await router.history({
      venue: 'binance', ticker: 'BTCUSDT', market: 'linear-usdt', timeframe: '1h',
    });
    expect(result.ok).toBe(true);
    expect(refCandidates).toHaveBeenCalledWith({ venue: 'binance', ticker: 'BTCUSDT', market: 'linear-usdt' }, '60');
    expect(bars).toHaveBeenCalledWith(expect.objectContaining({ venue: 'binance', ticker: 'BTCUSDT', market: 'linear-usdt' }));
  });

  it('partial 透传给 feed，并在结果上标出来', async () => {
    const bars = vi.fn(async () => ({ bars: [BAR], asOf: 1 }));
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: { bars, symbols: vi.fn() } as unknown as HostFeed,
    });
    const result = await router.history({ venue: 'sse', ticker: '510050', timeframe: '1d', limit: 5, partial: true });
    expect(result).toMatchObject({ ok: true, data: { partial: true } });
    expect(bars).toHaveBeenCalledWith(expect.objectContaining({ partial: true }));
  });

  it('交易所 Key 派生源不在目录里时回退到 feed.venues', async () => {
    const fake = feed(async () => ({ bars: [BAR], asOf: 1 }));
    (fake as unknown as { venues: unknown[] }).venues = [{
      id: 'binance-key', provider: 'binance-key', timeframes: ['D'], maxLimit: 100,
      notCoveredStatus: [], accepts: (ticker: string) => ticker === 'BTCUSDT',
    }];
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed: fake });
    expect(await router.history({ venue: 'binance-key', ticker: 'BTCUSDT', timeframe: '1d' }))
      .toEqual({ ok: true, data: { venue: 'binance-key', bars: [BAR] }, asOf: 1 });
  });

  it('未知 venue 前缀 → not-covered', async () => {
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed: feed(async () => ({ bars: [], asOf: 1 })) });
    expect(await router.history({ venue: 'nope', ticker: '510050', timeframe: '1d' }))
      .toEqual({ ok: false, code: 'not-covered', message: expect.any(String) });
  });

  it('不是 Vela 周期的写法 → bad-args，且不碰 feed', async () => {
    const fake = feed(async () => ({ bars: [], asOf: 1 }));
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed: fake });
    expect(await router.history({ venue: 'sse', ticker: '510050', timeframe: '1q' as never }))
      .toEqual({ ok: false, code: 'bad-args', message: expect.any(String) });
    expect(fake.bars).not.toHaveBeenCalled();
  });

  it('/data?market= 的 ticker 前缀被剥掉并回填 market（etf / linear-usdt）', async () => {
    for (const market of ['etf', 'linear-usdt']) {
      const bars = vi.fn(async () => ({ bars: [BAR], asOf: 1 }));
      const router = createInvestRouter({
        directory: directoryWithMarkets([market]),
        feed: { bars, symbols: vi.fn() } as unknown as HostFeed,
      });
      const result = await router.history({ venue: 'sse', ticker: `${market}:510050`, timeframe: '1d' });
      expect(result).toMatchObject({ ok: true, data: { venue: 'sse' } });
      expect(bars).toHaveBeenCalledWith(expect.objectContaining({ ticker: '510050', market }));
    }
  });

  it('严格 accepts（单市场 venue）也要剥市场前缀', async () => {
    const bars = vi.fn(async () => ({ bars: [BAR], asOf: 1 }));
    const router = createInvestRouter({
      directory: directoryWithMarkets(['stock'], ['D'], (ticker) => ticker === '603986'),
      feed: { bars, symbols: vi.fn() } as unknown as HostFeed,
    });
    const result = await router.history({ venue: 'sse', ticker: 'stock:603986', timeframe: '1d' });
    expect(result).toMatchObject({ ok: true, data: { venue: 'sse' } });
    expect(bars).toHaveBeenCalledWith(expect.objectContaining({ ticker: '603986', market: 'stock' }));
  });

  it('caps 声明的市场键也能剥前缀（没有 venue.markets 的注册项）', async () => {
    const registry = createTestSources();
    registry.register({
      descriptor: { id: 'sse', label: text('上交所') },
      venue: {
        id: 'sse', provider: 'sse', timeframes: ['1d'], maxLimit: 100, notCoveredStatus: [],
        accepts: () => true,
        caps: { history: { markets: ['etf'], timeframes: ['1d'], pageSize: 100 } },
      },
    } as never);
    const bars = vi.fn(async () => ({ bars: [BAR], asOf: 1 }));
    const router = createInvestRouter({
      directory: createInvestDirectory(registry),
      feed: { bars, symbols: vi.fn() } as unknown as HostFeed,
    });
    const result = await router.history({ venue: 'sse', ticker: 'etf:510050', timeframe: '1d' });
    expect(result).toMatchObject({ ok: true, data: { venue: 'sse' } });
    expect(bars).toHaveBeenCalledWith(expect.objectContaining({ ticker: '510050', market: 'etf' }));
  });

  it('ticker 里不认识的冒号段原样保留（不吞掉 provider 自己的写法）', async () => {
    const bars = vi.fn(async () => ({ bars: [BAR], asOf: 1 }));
    const router = createInvestRouter({
      directory: directoryWithMarkets(['etf']),
      feed: { bars, symbols: vi.fn() } as unknown as HostFeed,
    });
    await router.history({ venue: 'sse', ticker: 'foo:510050', timeframe: '1d' });
    expect(bars).toHaveBeenCalledWith(expect.objectContaining({ ticker: 'foo:510050' }));
  });

  it('与 query 同一份参数校验：from>to、limit<1 → bad-args，且不碰 feed', async () => {
    const fake = feed(async () => ({ bars: [BAR], asOf: 1 }));
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed: fake });
    expect(await router.history({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 2, to: 1 }))
      .toEqual({ ok: false, code: 'bad-args', message: expect.any(String) });
    expect(await router.history({ venue: 'sse', ticker: '510050', timeframe: '1d', limit: 0 }))
      .toMatchObject({ ok: false, code: 'bad-args' });
    expect(await router.history({ venue: 'sse', ticker: '510050', timeframe: '1d', from: Number.NaN }))
      .toMatchObject({ ok: false, code: 'bad-args' });
    expect(fake.bars).not.toHaveBeenCalled();
    expect(router.stats().errors['bad-args']).toBe(3);
  });

  it('venue 接受 ticker 但不支持周期 → not-covered，且不碰 feed', async () => {
    const fake = feed(async () => ({ bars: [], asOf: 1 }));
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed: fake });
    expect(await router.history({ venue: 'sse', ticker: '510050', timeframe: '1w' }))
      .toEqual({ ok: false, code: 'not-covered', message: expect.any(String) });
    expect(fake.bars).not.toHaveBeenCalled();
  });

  it('stale 是载荷标记，不是错误', async () => {
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: feed(async () => ({ bars: [BAR], asOf: 7, stale: true })),
    });
    expect(await router.history({ venue: 'sse', ticker: '510050', timeframe: '1d' }))
      .toEqual({ ok: true, data: { venue: 'sse', bars: [BAR] }, asOf: 7, stale: true });
  });

  /*
   * history 是图表已在消费的既有契约，空数组仍是「这段时间没有 bar」的合法答案；
   * 把空读折成 not-covered 的是 query（新契约明确要求）。
   */
  it('空数组仍是成功（与 query 的 not-covered 分开）', async () => {
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: feed(async () => ({ bars: [], asOf: 3 })),
    });
    expect(await router.history({ venue: 'sse', ticker: '510050', timeframe: '1d' }))
      .toEqual({ ok: true, data: { venue: 'sse', bars: [] }, asOf: 3 });
  });

  it('FeedError 的码原样透出；未知异常 → upstream-error；中止 → cancelled', async () => {
    const cases: Array<[unknown, string]> = [
      [new FeedError('rate-limited', '429'), 'rate-limited'],
      [new FeedError('not-covered', 'no'), 'not-covered'],
      [new Error('boom'), 'upstream-error'],
      [Object.assign(new Error('aborted'), { name: 'AbortError' }), 'cancelled'],
    ];
    for (const [error, code] of cases) {
      const router = createInvestRouter({
        directory: directoryFor(['D'], () => true),
        feed: feed(async () => { throw error; }),
      });
      expect(await router.history({ venue: 'sse', ticker: '510050', timeframe: '1d' }))
        .toEqual({ ok: false, code, message: expect.any(String) });
    }
  });

  it('history 的 bars 命中同样累加 hitLake/hitCache/upstream', async () => {
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: {
        bars: vi.fn(async () => ({ bars: [BAR], asOf: 1, sources: { lake: 1, cache: 2, upstream: 3 } })),
        symbols: vi.fn(async () => []),
      } as unknown as HostFeed,
    });
    await router.history({ venue: 'sse', ticker: '510050', timeframe: '1d' });
    expect(router.stats()).toMatchObject({ hitLake: 1, hitCache: 1, upstream: 1 });
  });
});

describe('router.catalog', () => {
  it('合并能枚举的 venue；同 ticker 只留第一行，并列出用到的 venue', async () => {
    const registry = createTestSources();
    for (const id of ['a', 'b']) {
      registry.register({
        descriptor: { id, label: text(id) },
        venue: { id, provider: id, timeframes: ['D'], maxLimit: 100, notCoveredStatus: [], symbols: async () => [] },
      } as never);
    }
    const fakeSymbols = async (venue: string) => venue === 'a'
      ? { symbols: [{ ticker: '510050', description: 'A' }], asOf: 1 }
      : { symbols: [{ ticker: '510050', description: 'B' }, { ticker: '588000' }], asOf: 1 };
    const router = createInvestRouter({
      directory: createInvestDirectory(registry),
      feed: { bars: vi.fn(), symbols: vi.fn(fakeSymbols) } as unknown as HostFeed,
    });
    const result = await router.catalog();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.venues).toEqual(['a', 'b']);
    expect(result.data.rows.map((one) => one.ticker)).toEqual(['510050', '588000']);
    expect(result.data.rows[0]!.description).toBe('A');
  });

  it('market 过滤：只留该市场的行与真正贡献了行的 venue', async () => {
    const registry = createTestSources();
    for (const id of ['a', 'b']) {
      registry.register({
        descriptor: { id, label: text(id) },
        venue: { id, provider: id, timeframes: ['D'], maxLimit: 100, notCoveredStatus: [], symbols: async () => [] },
      } as never);
    }
    const fakeSymbols = async (venue: string) => venue === 'a'
      ? { symbols: [{ ticker: 'X', market: 'spot' }, { ticker: 'Y', market: 'linear-usdt' }], asOf: 1 }
      : { symbols: [{ ticker: 'Z', market: 'inverse-btc' }], asOf: 1 };
    const router = createInvestRouter({
      directory: createInvestDirectory(registry),
      feed: { bars: vi.fn(), symbols: vi.fn(fakeSymbols) } as unknown as HostFeed,
    });
    const spot = await router.catalog({ market: 'spot' });
    expect(spot).toMatchObject({ ok: true, data: { venues: ['a'], rows: [{ ticker: 'X' }] } });
    expect(await router.catalog({ market: 'option' }))
      .toMatchObject({ ok: false, code: 'not-covered' });
  });

  it('指定不存在的 venue → not-covered；指定不能枚举的 venue 也 → not-covered', async () => {
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed: feed(async () => ({ bars: [], asOf: 1 })) });
    expect(await router.catalog({ venue: 'nope' }))
      .toEqual({ ok: false, code: 'not-covered', message: expect.any(String) });
  });

  it('一个 venue 失败只降级它，其它 venue 的行仍然返回', async () => {
    const registry = createTestSources();
    for (const id of ['good', 'bad']) {
      registry.register({
        descriptor: { id, label: text(id) },
        venue: { id, provider: id, timeframes: ['D'], maxLimit: 100, notCoveredStatus: [], symbols: async () => [] },
      } as never);
    }
    const router = createInvestRouter({
      directory: createInvestDirectory(registry),
      feed: {
        bars: vi.fn(),
        symbols: vi.fn(async (venue: string) => {
          if (venue === 'bad') throw new FeedError('upstream-error', '502');
          return { symbols: [{ ticker: 'X', market: 'spot' }], asOf: 1 };
        }),
      } as unknown as HostFeed,
    });
    expect(await router.catalog()).toMatchObject({
      ok: true,
      data: { venues: ['good'], rows: [{ ticker: 'X' }], failures: [{ venue: 'bad', code: 'upstream-error' }] },
    });
  });

  it('feed.symbols 抛 FeedError → 原码；其它异常 → upstream-error', async () => {
    const registry = createTestSources();
    registry.register({
      descriptor: { id: 'bad', label: text('bad') },
      venue: { id: 'bad', provider: 'bad', timeframes: ['D'], maxLimit: 100, notCoveredStatus: [], symbols: async () => [] },
    } as never);
    const router = createInvestRouter({
      directory: createInvestDirectory(registry),
      feed: { bars: vi.fn(), symbols: vi.fn(async () => { throw new FeedError('rate-limited', '429'); }) } as unknown as HostFeed,
    });
    expect(await router.catalog()).toEqual({ ok: false, code: 'rate-limited', message: expect.any(String) });
  });
});

describe('router.quote', () => {
  const ticker = { ticker: 'BTCUSDT', price: 100, changePct: 1.5, quoteVolume: 9 };
  const quoteFeed = (impl: () => Promise<{ tickers: typeof ticker[]; asOf: number }>) => ({
    bars: vi.fn(),
    symbols: vi.fn(async () => []),
    tickers: vi.fn(impl),
  } as unknown as HostFeed);

  it('成功：venue + ticker + asOf', async () => {
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: quoteFeed(async () => ({ tickers: [ticker], asOf: 5 })),
    });
    expect(await router.quote({ venue: 'sse', ticker: 'BTCUSDT' })).toEqual({
      ok: true, data: { venue: 'sse', ticker }, asOf: 5,
    });
  });

  it('市场键前缀不是快照 ticker 的一部分', async () => {
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true, ['spot', 'linear-usdt']),
      feed: quoteFeed(async () => ({ tickers: [ticker], asOf: 5 })),
    });
    expect(await router.quote({ venue: 'sse', ticker: 'BTCUSDT', market: 'linear-usdt' })).toEqual({
      ok: true, data: { venue: 'sse', ticker }, asOf: 5,
    });
  });

  it('无 venue / 源没有快照能力 / 快照里没有这个 ticker → not-covered', async () => {
    const noVenue = createInvestRouter({ directory: directoryFor(['D'], () => false), feed: quoteFeed(async () => ({ tickers: [], asOf: 1 })) });
    expect(await noVenue.quote({ venue: 'sse', ticker: 'BTCUSDT' })).toMatchObject({ ok: false, code: 'not-covered' });

    const noTickers = createInvestRouter({ directory: directoryFor(['D'], () => true), feed: { bars: vi.fn(), symbols: vi.fn() } as unknown as HostFeed });
    expect(await noTickers.quote({ venue: 'sse', ticker: 'BTCUSDT' })).toMatchObject({ ok: false, code: 'not-covered' });

    const missing = createInvestRouter({ directory: directoryFor(['D'], () => true), feed: quoteFeed(async () => ({ tickers: [], asOf: 1 })) });
    expect(await missing.quote({ venue: 'sse', ticker: 'BTCUSDT' })).toMatchObject({ ok: false, code: 'not-covered' });
  });

  it('FeedError 码透出；未知异常 → upstream-error；中止 → cancelled', async () => {
    const cases: Array<[unknown, string]> = [
      [new FeedError('rate-limited', '429'), 'rate-limited'],
      [new Error('boom'), 'upstream-error'],
      [Object.assign(new Error('aborted'), { name: 'AbortError' }), 'cancelled'],
    ];
    for (const [error, code] of cases) {
      const router = createInvestRouter({
        directory: directoryFor(['D'], () => true),
        feed: quoteFeed(async () => { throw error; }),
      });
      expect(await router.quote({ venue: 'sse', ticker: 'BTCUSDT' })).toMatchObject({ ok: false, code });
    }
  });

  it('报价走 quote 切面：没有 snapshot 能力的源也能回答', async () => {
    const quotes = vi.fn(async () => ({ ticker: 'BTCUSDT', price: 100, changePct: 1.5, quoteVolume: 9 }));
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: { bars: vi.fn(), symbols: vi.fn(async () => ({ symbols: [], asOf: 1 })) } as unknown as HostFeed,
      quotes,
    });
    expect(await router.quote({ venue: 'sse', ticker: 'BTCUSDT', market: 'spot' })).toMatchObject({
      ok: true,
      data: { venue: 'sse', ticker: { ticker: 'BTCUSDT', price: 100, changePct: 1.5, quoteVolume: 9 } },
    });
    expect(quotes).toHaveBeenCalledWith(
      { venue: 'sse', ticker: 'BTCUSDT', market: 'spot' },
      undefined,
    );
  });

  it('结构化报价的 venue 大小写不敏感（旧串入口会小写化）', async () => {
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true, ['spot']),
      feed: quoteFeed(async () => ({ tickers: [ticker], asOf: 5 })),
    });
    expect(await router.quote({ venue: 'SSE', ticker: 'BTCUSDT', market: 'spot' })).toMatchObject({
      ok: true, data: { venue: 'sse' },
    });
  });

  it('结构化报价：venue/ticker/market 不拼回串', async () => {
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true, ['spot']),
      feed: quoteFeed(async () => ({ tickers: [ticker], asOf: 5 })),
    });
    expect(await router.quote({ venue: 'sse', ticker: 'BTCUSDT', market: 'spot' })).toEqual({
      ok: true, data: { venue: 'sse', ticker }, asOf: 5,
    });
  });
});

/** 一个带 `sources`/`coverage` 的 feed 替身；bars 的调用记在 `bars` 上。 */
function seriesFeed(
  impl: () => Promise<{ bars: Array<typeof BAR>; asOf: number; stale?: boolean; sources?: { lake: number; cache: number; upstream: number } }>,
  coverage?: HostFeed['coverage'],
): { feed: HostFeed; bars: ReturnType<typeof vi.fn> } {
  const bars = vi.fn(impl);
  const fake = {
    bars,
    symbols: vi.fn(async () => ({ symbols: [], asOf: 1 })),
    ...(coverage === undefined ? {} : { coverage }),
  } as unknown as HostFeed;
  return { feed: fake, bars };
}

/** 目录替身：可以给 venue 补 caps。 */
/** 目录替身：venue 声明市场键（/data?market= 的前缀要按它剥）。 */
function directoryWithMarkets(
  markets: readonly string[],
  timeframes: readonly string[] = ['D'],
  accepts: (ticker: string) => boolean = () => true,
) {
  const registry = createTestSources();
  registry.register({
    descriptor: { id: 'sse', label: text('上交所') },
    venue: {
      id: 'sse', provider: 'sse', timeframes, maxLimit: 100, notCoveredStatus: [],
      accepts, markets,
    },
  } as never);
  return createInvestDirectory(registry);
}

function directoryWith(timeframes: readonly string[], caps?: object) {
  const registry = createTestSources();
  registry.register({
    descriptor: { id: 'sse', label: text('上交所') },
    venue: {
      id: 'sse', provider: 'sse', timeframes, maxLimit: 100, notCoveredStatus: [],
      accepts: () => true,
      ...(caps === undefined ? {} : { caps }),
    },
  } as never);
  return createInvestDirectory(registry);
}

const DAY = 86_400_000;

describe('router.query', () => {
  it('成功时返回 venue/ticker/timeframe/bars，并按 sources 标出来源', async () => {
    const { feed } = seriesFeed(async () => ({
      bars: [{ ...BAR, time: 0 }], asOf: 9, sources: { lake: 1, cache: 0, upstream: 0 },
    }));
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed });
    expect(await router.query({ venue: 'sse', ticker: '510050', timeframe: '1d' })).toEqual({
      ok: true,
      data: {
        venue: 'sse', ticker: '510050', timeframe: '1d', bars: [{ ...BAR, time: 0 }], source: 'cold',
      },
      asOf: 9,
    });
  });

  it('sources 决定 source：hot / mixed / unknown', async () => {
    const cases: Array<{ sources?: { lake: number; cache: number; upstream: number }; source: string }> = [
      { sources: { lake: 0, cache: 2, upstream: 0 }, source: 'hot' },
      { sources: { lake: 0, cache: 1, upstream: 1 }, source: 'mixed' },
      { sources: { lake: 1, cache: 0, upstream: 1 }, source: 'mixed' },
      { sources: undefined, source: 'unknown' },
    ];
    for (const one of cases) {
      const { feed } = seriesFeed(async () => ({
        bars: [{ ...BAR, time: 0 }], asOf: 1, ...(one.sources === undefined ? {} : { sources: one.sources }),
      }));
      const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed });
      const result = await router.query({ venue: 'sse', ticker: '510050', timeframe: '1d' });
      expect(result).toMatchObject({ ok: true, data: { source: one.source } });
    }
  });

  it('未知 venue / 不支持的周期 / 一根 bar 都没有 → not-covered，且不碰 feed', async () => {
    const { feed, bars } = seriesFeed(async () => ({ bars: [], asOf: 1 }));
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed });
    expect(await router.query({ venue: 'nope', ticker: '510050', timeframe: '1d' }))
      .toMatchObject({ ok: false, code: 'not-covered' });
    expect(await router.query({ venue: 'sse', ticker: '510050', timeframe: '1w' }))
      .toMatchObject({ ok: false, code: 'not-covered' });
    expect(bars).toHaveBeenCalledTimes(0);

    const empty = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: seriesFeed(async () => ({ bars: [], asOf: 1 })).feed,
    });
    expect(await empty.query({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 0, to: DAY }))
      .toMatchObject({ ok: false, code: 'not-covered' });
  });

  it('参数错误 → bad-args，且不碰 feed', async () => {
    const { feed, bars } = seriesFeed(async () => ({ bars: [BAR], asOf: 1 }));
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed });
    expect(await router.query({ venue: 'sse', ticker: '510050', timeframe: '1q' }))
      .toMatchObject({ ok: false, code: 'bad-args' });
    expect(await router.query({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 2, to: 1 }))
      .toMatchObject({ ok: false, code: 'bad-args' });
    expect(await router.query({ venue: 'sse', ticker: '510050', timeframe: '1d', limit: 0 }))
      .toMatchObject({ ok: false, code: 'bad-args' });
    expect(await router.query({ venue: 'sse', ticker: '510050', timeframe: '1d', from: Number.NaN }))
      .toMatchObject({ ok: false, code: 'bad-args' });
    expect(bars).not.toHaveBeenCalled();
  });

  it('并发的同一次读只打一次 feed，并记一次 single-flight', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const bars = vi.fn(async () => {
      await gate;
      return { bars: [BAR], asOf: 1, sources: { lake: 0, cache: 0, upstream: 1 } };
    });
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: { bars, symbols: vi.fn() } as unknown as HostFeed,
    });
    const first = router.query({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 0, to: DAY });
    const second = router.query({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 0, to: DAY });
    release();
    const [left, right] = await Promise.all([first, second]);
    expect(left).toEqual(right);
    expect(bars).toHaveBeenCalledTimes(1);
    expect(router.stats()).toMatchObject({ singleFlight: 1, upstream: 1 });
  });

  it('真实 shared-feed 包住真 inner 时，单飞也记在 Router 的 singleFlight 上', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const ledger = createFlightLedger();
    const inner = {
      bars: vi.fn(async () => {
        await gate;
        return { bars: [BAR], asOf: 1 };
      }),
      symbols: vi.fn(async () => ({ symbols: [], asOf: 0 })),
      venues: [],
      fly: <T>(key: string, work: () => Promise<T>) => ledger.run(key, work),
      flightStats: () => ledger.stats(),
    } as unknown as HostFeed;
    const feed = createSharedFeed({ inner, lake: () => undefined, now: () => 10_000 });
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed, now: () => 10_000 });

    const first = router.query({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 0, to: DAY });
    const second = router.query({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 0, to: DAY });
    release();
    const [left, right] = await Promise.all([first, second]);
    expect(left).toEqual(right);
    expect(inner.bars).toHaveBeenCalledTimes(1);
    expect(router.stats().singleFlight).toBe(1);
  });

  it('from/to 都给了且中间有洞：ok + stale + gaps', async () => {
    const { feed } = seriesFeed(async () => ({
      bars: [
        { ...BAR, time: 0 },
        { ...BAR, time: 3 * DAY },
      ],
      asOf: 3 * DAY,
      sources: { lake: 2, cache: 0, upstream: 0 },
    }));
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed });
    expect(await router.query({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 0, to: 3 * DAY })).toEqual({
      ok: true,
      data: {
        venue: 'sse',
        ticker: '510050',
        timeframe: '1d',
        bars: [{ ...BAR, time: 0 }, { ...BAR, time: 3 * DAY }],
        source: 'cold',
        stale: true,
        gaps: [{ from: 0, to: 3 * DAY }],
      },
      asOf: 3 * DAY,
      stale: true,
    });
  });

  it('有交易日历时不把周末算缺口：跨周末无缺口、缺两个交易日仍报缺口', async () => {
    const FRIDAY = Date.UTC(2025, 2, 28);
    const MONDAY = Date.UTC(2025, 2, 31);
    const TUESDAY = Date.UTC(2025, 3, 1);
    const WEDNESDAY = Date.UTC(2025, 3, 2);
    // 每个交易日两个开市窗口（与 A 股的 09:30-11:30 / 13:00-15:00 同形）。
    const windows = (days: readonly number[]) => days.flatMap((day) => [
      [day + 1.5 * 3_600_000, day + 3.5 * 3_600_000] as const,
      [day + 5 * 3_600_000, day + 7 * 3_600_000] as const,
    ]);
    const bar = (time: number) => ({ ...BAR, time });
    const at = Date.UTC(2025, 3, 3);

    /** 交易时段与 bar 都由假 calendar/clock 给出。 */
    const feedFor = (bars: ReturnType<typeof bar>[], tradingDays: readonly number[]): HostFeed => ({
      bars: vi.fn(async () => ({ bars, asOf: at, sources: { lake: bars.length, cache: 0, upstream: 0 } })),
      symbols: vi.fn(async () => []),
      calendar: vi.fn(async (_venue: string, _ticker: string, range: { from: number; to: number }) => ({
        windows: windows(tradingDays).filter(([from, to]) => to > range.from && from < range.to),
      })),
    } as unknown as HostFeed);

    const weekendOnly = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: feedFor([bar(FRIDAY), bar(MONDAY)], [FRIDAY, MONDAY]),
      now: () => at,
    });
    const bridged = await weekendOnly.query({ venue: 'sse', ticker: '510050', timeframe: '1d', from: FRIDAY, to: MONDAY + DAY });
    expect(bridged).toMatchObject({ ok: true });
    if (bridged.ok) {
      expect(bridged.data.gaps).toBeUndefined();
      expect(bridged.stale).toBeUndefined();
      expect(bridged.data.bars).toHaveLength(2);
    }

    const missing = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: feedFor([bar(FRIDAY), bar(WEDNESDAY)], [FRIDAY, MONDAY, TUESDAY, WEDNESDAY]),
      now: () => at + 3 * DAY,
    });
    const holed = await missing.query({ venue: 'sse', ticker: '510050', timeframe: '1d', from: FRIDAY, to: WEDNESDAY + DAY });
    expect(holed).toMatchObject({ ok: true, stale: true });
    if (holed.ok) {
      // 周一、周二各一段单日缺口。
      expect(holed.data.gaps?.length).toBeGreaterThan(0);
      expect(holed.data.bars).toHaveLength(2);
    }
  });

  it('limit 主动截断时不假装有缺口', async () => {
    const { feed } = seriesFeed(async () => ({
      bars: [{ ...BAR, time: 3 * DAY }], asOf: 1, sources: { lake: 1, cache: 0, upstream: 0 },
    }));
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed });
    const result = await router.query({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 0, to: 3 * DAY, limit: 1 });
    expect(result).toMatchObject({ ok: true, data: { source: 'cold' } });
    if (result.ok) {
      expect(result.data.gaps).toBeUndefined();
      // 「判不了完整性」必须是显式答案，而不是裸 undefined。
      expect(result.data.truncated).toBe(true);
      expect(result.stale).toBeUndefined();
    }
  });

  it('FeedError 的码原样透出；中止 → cancelled；未知异常 → upstream-error', async () => {
    const cases: Array<[unknown, string]> = [
      [new FeedError('rate-limited', '429'), 'rate-limited'],
      [Object.assign(new Error('aborted'), { name: 'AbortError' }), 'cancelled'],
      [new Error('boom'), 'upstream-error'],
    ];
    for (const [error, code] of cases) {
      const router = createInvestRouter({
        directory: directoryFor(['D'], () => true),
        feed: seriesFeed(async () => { throw error; }).feed,
      });
      expect(await router.query({ venue: 'sse', ticker: '510050', timeframe: '1d' }))
        .toMatchObject({ ok: false, code });
    }
  });

  it('计数按参与读取的层各加一；stats 返回快照', async () => {
    const { feed } = seriesFeed(async () => ({
      bars: [BAR], asOf: 1, sources: { lake: 1, cache: 2, upstream: 3 },
    }));
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed });
    await router.query({ venue: 'sse', ticker: '510050', timeframe: '1d' });
    const snapshot = router.stats();
    expect(snapshot).toMatchObject({ hitLake: 1, hitCache: 1, upstream: 1, singleFlight: 0 });
    snapshot.hitLake = 99;
    expect(router.stats().hitLake).toBe(1);
  });

  it('装配侧传入的计数对象被就地累加（/health 读的就是它）', async () => {
    const shared = { hitLake: 0, hitCache: 0, upstream: 0, singleFlight: 0, errors: { 'bad-args': 0, 'not-covered': 0, 'rate-limited': 0, 'upstream-error': 0, cancelled: 0 } };
    const { feed } = seriesFeed(async () => ({
      bars: [BAR], asOf: 1, sources: { lake: 0, cache: 0, upstream: 1 },
    }));
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed, stats: shared });
    await router.query({ venue: 'sse', ticker: '510050', timeframe: '1d' });
    expect(shared.upstream).toBe(1);
    expect(router.stats()).toEqual(shared);
  });
});

describe('router.coverage', () => {
  it('只问冷段：把 venue/ticker/契约周期/区间交给 feed.coverage', async () => {
    const coverage = vi.fn(async () => ({ complete: false, bars: 2, gaps: [{ from: DAY, to: 2 * DAY }] }));
    const { feed } = seriesFeed(async () => ({ bars: [BAR], asOf: 1 }), coverage as never);
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed });
    expect(await router.coverage({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 0, to: 2 * DAY }))
      .toMatchObject({ ok: true, data: { complete: false, bars: 2, gaps: [{ from: DAY, to: 2 * DAY }] } });
    expect(coverage).toHaveBeenCalledWith({
      venue: 'sse', ticker: '510050', timeframe: 'D', from: 0, to: 2 * DAY,
    });
  });

  it('没有冷段读面时如实回答「零覆盖」，而不是假装完整', async () => {
    const { feed } = seriesFeed(async () => ({ bars: [BAR], asOf: 1 }));
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true), feed });
    expect(await router.coverage({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 0, to: DAY }))
      .toMatchObject({
        ok: true,
        data: { complete: false, bars: 0, gaps: [{ from: 0, to: DAY }] },
      });
  });

  it('参数错误 → bad-args；未知 venue → not-covered', async () => {
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: seriesFeed(async () => ({ bars: [BAR], asOf: 1 })).feed,
    });
    expect(await router.coverage({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 2, to: 1 }))
      .toMatchObject({ ok: false, code: 'bad-args' });
    expect(await router.coverage({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 0, to: Number.NaN }))
      .toMatchObject({ ok: false, code: 'bad-args' });
    expect(await router.coverage({ venue: 'nope', ticker: 'X', timeframe: '1d', from: 0, to: 1 }))
      .toMatchObject({ ok: false, code: 'not-covered' });
  });

  it('结构化覆盖度：venue/ticker/market 直传 feed', async () => {
    const coverage = vi.fn(async () => ({ complete: true, bars: 1, gaps: [] }));
    const { feed } = seriesFeed(async () => ({ bars: [BAR], asOf: 1 }), coverage as never);
    const router = createInvestRouter({ directory: directoryFor(['D'], () => true, ['stock']), feed });
    await router.coverage({ venue: 'sse', ticker: '600519', market: 'stock', timeframe: '1d', from: 0, to: DAY });
    expect(coverage).toHaveBeenCalledWith({
      venue: 'sse', ticker: '600519', market: 'stock', timeframe: 'D', from: 0, to: DAY,
    });
  });
});

describe('router.open', () => {
  const sink = { push: vi.fn() };

  it('走 Hub.subscribe：Vela 周期归一为契约写法，SeriesKey 带 venue/ticker/timeframe 与市场身份', async () => {
    const stop = vi.fn();
    const subscribe = vi.fn(async () => ({ key: 'topic', stop }));
    const router = createInvestRouter({
      directory: directoryWith(['D'], { stream: { channels: ['bars'], markets: ['linear-usdt'], unwatch: false, connKey: () => 'k' } }),
      feed: seriesFeed(async () => ({ bars: [BAR], asOf: 1 })).feed,
      hub: { subscribe } as never,
    });
    const result = await router.open({ venue: 'sse', ticker: '510050', timeframe: 'D' }, sink);
    expect(result).toMatchObject({ ok: true });
    expect(subscribe).toHaveBeenCalledWith(
      'sse',
      {
        series: {
          venue: 'sse',
          family: 'perp',
          contract: { margin: 'linear', settle: 'USDT' },
          symbol: '510050',
          timeframe: '1d',
        },
        channel: 'bars',
      },
      sink,
    );
    if (result.ok) {
      result.data.stop();
      result.data.stop();
    }
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('signal 取消时 stop 订阅', async () => {
    const stop = vi.fn();
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true, ['stock']),
      feed: seriesFeed(async () => ({ bars: [BAR], asOf: 1 })).feed,
      hub: { subscribe: vi.fn(async () => ({ key: 'topic', stop })) } as never,
    });
    const controller = new AbortController();
    const result = await router.open({ venue: 'sse', ticker: '510050', timeframe: '1d' }, sink, controller.signal);
    expect(result.ok).toBe(true);
    controller.abort();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('缺席 Hub / 已取消的 signal → not-covered / cancelled，且不订阅', async () => {
    const subscribe = vi.fn();
    const bare = createInvestRouter({
      directory: directoryFor(['D'], () => true, ['stock']),
      feed: seriesFeed(async () => ({ bars: [BAR], asOf: 1 })).feed,
    });
    expect(await bare.open({ venue: 'sse', ticker: '510050', timeframe: '1d' }, sink))
      .toMatchObject({ ok: false, code: 'not-covered' });

    const withHub = createInvestRouter({
      directory: directoryFor(['D'], () => true, ['stock']),
      feed: seriesFeed(async () => ({ bars: [BAR], asOf: 1 })).feed,
      hub: { subscribe } as never,
    });
    const controller = new AbortController();
    controller.abort();
    expect(await withHub.open({ venue: 'sse', ticker: '510050', timeframe: '1d' }, sink, controller.signal))
      .toMatchObject({ ok: false, code: 'cancelled' });
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('Hub 的 FeedError 码透出（没有 stream 切面 → not-covered）', async () => {
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true, ['stock']),
      feed: seriesFeed(async () => ({ bars: [BAR], asOf: 1 })).feed,
      hub: { subscribe: vi.fn(async () => { throw new FeedError('not-covered', '没有 stream 切面'); }) } as never,
    });
    expect(await router.open({ venue: 'sse', ticker: '510050', timeframe: '1d' }, sink))
      .toMatchObject({ ok: false, code: 'not-covered' });
  });
});

describe('router 的显式标记与计数', () => {
  it('history 的 limit 截断也带 truncated（与 query 同一判据）', async () => {
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: feed(async () => ({ bars: [{ ...BAR, time: 3 * DAY }], asOf: 1 })),
    });
    const result = await router.history({
      venue: 'sse', ticker: '510050',
      timeframe: '1d',
      from: 0,
      to: 3 * DAY,
      limit: 1,
    });
    expect(result).toMatchObject({ ok: true, data: { venue: 'sse', truncated: true } });
  });

  it('lake 的范围超限（LakeRangeError）折成 bad-args，不是 upstream-error', async () => {
    const range = Object.assign(new Error('lake: last 超过上限 10001'), { name: 'LakeRangeError' });
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: seriesFeed(async () => { throw range; }).feed,
    });
    expect(await router.query({ venue: 'sse', ticker: '510050', timeframe: '1d' }))
      .toMatchObject({ ok: false, code: 'bad-args', message: expect.stringMatching(/last/) });
    expect(router.stats().errors['bad-args']).toBe(1);
    expect(router.stats().errors['upstream-error']).toBe(0);
  });

  it('noteError 只累加：路由层挡下的 400/405 也能进 errors', () => {
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: seriesFeed(async () => ({ bars: [BAR], asOf: 1 })).feed,
    });
    router.noteError('bad-args');
    router.noteError('bad-args');
    expect(router.stats().errors['bad-args']).toBe(2);
    expect(router.stats().errors['upstream-error']).toBe(0);
    expect(router.stats().singleFlight).toBe(0);
  });
});

describe('router.history 的单飞', () => {
  it('并发 history 只打一次上游，并记一次 single-flight', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const bars = vi.fn(async () => {
      await gate;
      return { bars: [BAR], asOf: 1 };
    });
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true),
      feed: { bars, symbols: vi.fn() } as unknown as HostFeed,
    });
    const first = router.history({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 0, to: DAY });
    const second = router.history({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 0, to: DAY });
    release();
    const [left, right] = await Promise.all([first, second]);
    expect(left).toEqual(right);
    expect(bars).toHaveBeenCalledTimes(1);
    expect(router.stats().singleFlight).toBe(1);
  });
});

describe('router.open 的 session', () => {
  it('session 进入 StreamRequest（regular/extended 是两个不同的 topic）', async () => {
    const sink = { push: vi.fn() };
    const subscribe = vi.fn(async () => ({ key: 'topic', stop: () => {} }));
    const router = createInvestRouter({
      directory: directoryFor(['D'], () => true, ['stock']),
      feed: seriesFeed(async () => ({ bars: [BAR], asOf: 1 })).feed,
      hub: { subscribe } as never,
    });
    await router.open({ venue: 'sse', ticker: '510050', timeframe: '1d', session: 'extended' }, sink);
    expect(subscribe).toHaveBeenCalledWith(
      'sse',
      expect.objectContaining({ session: 'extended', channel: 'bars' }),
      sink,
    );
  });
});
