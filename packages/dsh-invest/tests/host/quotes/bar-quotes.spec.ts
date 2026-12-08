/**
 * 自选的真实行情来源:结构化 venue/ticker → HostFeed → quote。
 *
 * 所有上游都是注入的:`read`/`feed` 是替身,所以「1 分钟线定最新价、上一交易日
 * 日线定前收;日线还没今天那根时开高低量也从当日分钟线取」「日线窗口显式钉死」
 * 「单只失败不拖垮整批」都能被逐条钉住,而测试不碰网络。
 *
 * 假 feed 按 Binance 的真实语义建模:**`from` 含在结果里,`limit` 从 `from` 往后
 * 数**(不是从 `to` 往前数)。所以 `limit:2` + `HostFeed` 的缺省窗口只会返回
 * D-2/D-1 —— 这正是 C1 那个「整行晚一天」的缺陷,回归用例靠这个模型才复现得出来。
 */

import { homedir } from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import {
  FEED_QUOTE_SOURCE_ID,
  QUOTE_LIVE_WINDOW_MS,
  createFeedQuoteSource,
  sparkAxisOf,
} from '../../../src/host/quotes/bar-quotes.ts';
import { instrumentRefKey, parseInstrumentRef } from '../../../src/shared/invest/identity.ts';
import type { VenueClock } from '../../../src/shared/venue-clock.ts';
import type { WatchlistQuoteTarget } from '../../../src/shared/watchlist.ts';

/** 测试用:把字符串转成结构化目标(生产路径由文档提供 venue/ticker)。 */
function target(symbol: string): WatchlistQuoteTarget {
  const parsed = parseInstrumentRef(symbol);
  if (parsed === undefined) throw new Error(`bad symbol ${symbol}`);
  return {
    venue: parsed.venue,
    ticker: parsed.ticker,
    ...(parsed.market === undefined ? {} : { market: parsed.market }),
  };
}
import type { FeedBar, FeedQuery, FeedResult, HostFeed } from '../../../src/host/feed/index.ts';

/** 一次固定的时间轴:UTC 日界 `BASE` 就是「今天」,分钟线都落在这一天里。 */
const DAY = 86_400_000;
const BASE = 1_699_920_000_000;
const MINUTE_FIRST = BASE + 10 * 60_000;
const MINUTE_LAST = MINUTE_FIRST + 47 * 60_000;
/** 取数时刻:最后一根分钟线开盘后 20 秒 —— 健康的实时行情,`today === BASE`。 */
const FRESH = MINUTE_LAST + 20_000;
/** D-1 与 D-2 的日线开盘时间。 */
const PREV_DAY = BASE - DAY;
const DAY_BEFORE = BASE - 2 * DAY;

/** 48 根分钟线,收盘价 20,000 起每根 +2(最后一根 20,094)。 */
function minuteBars(): FeedBar[] {
  return Array.from({ length: 48 }, (_, index) => ({
    time: MINUTE_FIRST + index * 60_000,
    open: 20_000 + index * 2 - 1,
    high: 20_000 + index * 2 + 1,
    low: 20_000 + index * 2 - 1,
    close: 20_000 + index * 2,
  }));
}

/** 三根日线:D-2 / D-1 / 今日(D)。每根的开高低收量与别的不同,写错行就会露馅。 */
function dailyBars(): FeedBar[] {
  return [
    { time: DAY_BEFORE, open: 19_600, high: 19_800, low: 19_500, close: 19_700, volume: 7.5 },
    { time: PREV_DAY, open: 19_800, high: 20_010, low: 19_700, close: 19_900, volume: 9.5 },
    { time: BASE, open: 19_950, high: 20_100, low: 19_800, close: 20_000, volume: 12.5 },
  ];
}

/** 48 根小时线(分钟线读不到时的分时退路),收盘价 20,500 起。 */
function hourlyBars(): FeedBar[] {
  return Array.from({ length: 48 }, (_, index) => ({
    time: BASE + index * 3_600_000,
    open: 20_500 + index,
    high: 20_501 + index,
    low: 20_499 + index,
    close: 20_500 + index,
  }));
}

/** 48 根 5 分钟线：09:30–11:25 与 13:00–14:55（上海时间，2023-11-14）。 */
function fiveMinuteBars(): FeedBar[] {
  const morning = BASE + 90 * 60_000;
  const afternoon = BASE + 5 * 3_600_000;
  const times = [
    ...Array.from({ length: 24 }, (_, index) => morning + index * 5 * 60_000),
    ...Array.from({ length: 24 }, (_, index) => afternoon + index * 5 * 60_000),
  ];
  return times.map((time, index) => ({
    time,
    open: 20_000 + index * 2,
    high: 20_001 + index * 2,
    low: 19_999 + index * 2,
    close: 20_000 + index * 2,
    volume: 1,
  }));
}

/** 一个按 timeframe 分派的假 feed。 */
function makeFeed(options: {
  readonly failVenues?: readonly string[];
  readonly failTimeframes?: readonly string[];
  /** 这些周期返回成功但空序列（模拟非交易日/窗口内无 bar）。 */
  readonly emptyTimeframes?: readonly string[];
  /** 抛出**非 Error** 的值(JS 允许这么干,聚合层必须还能说清原因)。 */
  readonly throwRaw?: unknown;
  /** 只给今日一根日线(窗口不完整:没有前收可参考)。 */
  readonly todayOnlyDaily?: boolean;
  /** 日线收盘价(构造 0 前收的边界)。 */
  readonly dailyCloses?: readonly [number, number, number];
  readonly emptyDaily?: boolean;
  readonly noVolume?: boolean;
  /** 今日日线的计价货币成交额(Binance quoteVolume)。 */
  readonly dailyQuoteVolume?: number;
  /** 把日线整体往前挪 N 天(模拟周末/盘前:最后一根不是今天)。 */
  readonly dailyOffsetDays?: number;
  /** 日线不含今天那根(腾讯 A 股盘中:日线只到上一交易日)。 */
  readonly dailyExcludesToday?: boolean;
  /** 把分钟线整体往前挪 N 毫秒(模拟收盘后的最后一段)。 */
  readonly minuteOffsetMs?: number;
  /** 分钟线是否带计价货币成交额（分时均价线需要）。 */
  readonly minuteQuoteVolume?: boolean;
  /** 分钟线前面带几根上一交易日的尾盘(腾讯 mkline 的真实行为)。 */
  readonly minutePriorTail?: number;
  /** 场馆声明的周期；缺省不声明 `venues`，按「可能支持分钟线」处理。 */
  readonly venueTimeframes?: Readonly<Record<string, readonly string[]>>;
  readonly calls?: FeedQuery[];
} = {}): HostFeed {
  const calls = options.calls ?? [];
  return {
    ...(options.venueTimeframes === undefined
      ? {}
      : {
        venues: Object.entries(options.venueTimeframes).map(([id, timeframes]) => ({
          id,
          provider: id,
          timeframes,
        })) as never,
      }),
    async symbols(): Promise<never> {
      throw new Error('报价测试不列标的');
    },
    async bars(query: FeedQuery): Promise<FeedResult> {
      calls.push(query);
      if ((options.failVenues ?? []).includes(query.venue)) {
        throw new Error(`没有这个 venue:${query.venue}`);
      }
      if ((options.failTimeframes ?? []).includes(query.timeframe)) {
        if (options.throwRaw !== undefined) throw options.throwRaw;
        throw new Error(`${query.timeframe} 线挂了`);
      }
      if ((options.emptyTimeframes ?? []).includes(query.timeframe)) {
        return { asOf: FRESH, bars: [] };
      }
      if (query.timeframe === 'D') {
        const closes = options.dailyCloses;
        const shift = (options.dailyOffsetDays ?? 0) * DAY;
        const bars = (options.emptyDaily === true
          ? []
          : dailyBars().map((bar) => ({ ...bar, time: bar.time - shift }))
            .map((bar) => (options.dailyQuoteVolume !== undefined && bar.time === BASE - shift
              ? { ...bar, quoteVolume: options.dailyQuoteVolume }
              : options.noVolume === true ? { ...bar, volume: undefined } : bar)))
          .map((bar, index) => (closes === undefined ? bar : { ...bar, close: closes[index] ?? bar.close }));
        const withoutToday = options.dailyExcludesToday === true
          ? bars.filter((bar) => bar.time !== BASE - shift)
          : bars;
        if (options.todayOnlyDaily === true) return { asOf: FRESH, bars: withoutToday.slice(-1) };
        /*
         * Binance 语义:`limit` 从 `from`(含)往后数。
         *
         * 缺省窗口沿用 HostFeed:`to` 取整到今天开盘、`from = to - limit*DAY`。
         * 于是 `limit:2` 拿到 D-2 与 D-1 —— 用同一个假 feed 就能证明「改回旧参数
         * 会失败」,而不是靠断言一段没人执行的注释。
         */
        const limit = query.limit ?? 300;
        const to = query.to ?? Math.floor(FRESH / DAY) * DAY;
        const from = query.from ?? to - limit * DAY;
        return {
          asOf: FRESH,
          bars: withoutToday.filter((bar) => bar.time >= from && bar.time <= to).slice(0, limit),
        };
      }
      if (query.timeframe === '5') return { asOf: FRESH, bars: fiveMinuteBars() };
      if (query.timeframe === '1') {
        const shift = options.minuteOffsetMs ?? 0;
        const tail = options.minutePriorTail === undefined
          ? []
          : minuteBars().slice(0, options.minutePriorTail).map((bar) => ({ ...bar, time: bar.time + shift - DAY }));
        return {
          asOf: FRESH,
          bars: [
            ...tail,
            ...minuteBars().map((bar) => ({
              ...bar,
              time: bar.time + shift,
              ...(options.minuteQuoteVolume === true ? { volume: 1, quoteVolume: bar.close } : {}),
            })),
          ],
        };
      }
      return { asOf: FRESH, bars: hourlyBars() };
    },
  };
}

/** 造一个运行时替身。报价只走 `feed`,不读设置。 */
function makeRuntime(options: { readonly feed?: HostFeed } = {}) {
  const seen: string[] = [];
  const feed = options.feed ?? makeFeed();
  return {
    seen,
    async feed(hints: { cwd?: string }): Promise<HostFeed> {
      seen.push(hints.cwd ?? '');
      return feed;
    },
  };
}

const scope = { kind: 'workspace' as const, workspace: '/tmp/w' };

describe('标的串解析', () => {
  it('venue:ticker / 图表写法;裸 ticker 不再猜 venue', () => {
    expect(parseInstrumentRef('binance:BTCUSDT')).toEqual({ venue: 'binance', ticker: 'BTCUSDT' });
    expect(parseInstrumentRef('BINANCE:BTCUSDT')).toEqual({ venue: 'binance', ticker: 'BTCUSDT' });
    expect(parseInstrumentRef('coinbase:BTC-USD')).toEqual({ venue: 'coinbase', ticker: 'BTC-USD' });
    expect(parseInstrumentRef('BTCUSDT')).toBeUndefined();
    expect(parseInstrumentRef('   ')).toBeUndefined();
    expect(parseInstrumentRef('binance:')).toBeUndefined();
    expect(parseInstrumentRef(':BTC')).toBeUndefined();
  });
});

describe('真实行情', () => {
  it('场所说不支持的周期不再每轮重问(自选每 5 秒会询一次价)', async () => {
    const calls: string[] = [];
    const feed: HostFeed = {
      async bars(query: FeedQuery): Promise<FeedResult> {
        calls.push(query.timeframe);
        if (query.timeframe === '1' || query.timeframe === '60') {
          throw Object.assign(new Error(`venue ${query.venue} 不支持周期 ${query.timeframe}`), { code: 'not-covered' });
        }
        return { asOf: FRESH, bars: dailyBars() };
      },
      async symbolInfo() { return { description: 'NOFEED' }; },
    } as unknown as HostFeed;
    const source = createFeedQuoteSource({ feed: async () => feed, now: () => FRESH });
    const first = await source.quote({ scope, targets: ['nofeed:510300'].map(target) });
    expect(first).toHaveLength(1);
    const afterFirst = calls.length;
    await source.quote({ scope, targets: ['nofeed:510300'].map(target) });
    expect(calls.filter((timeframe) => timeframe === '1')).toHaveLength(1);
    expect(calls.filter((timeframe) => timeframe === '60')).toHaveLength(1);
    expect(calls.filter((timeframe) => timeframe === 'D')).toHaveLength(2);
    expect(afterFirst).toBe(3);
  });

  it('最新价来自 1 分钟线;前收来自 D-1;开高低量来自 D', async () => {
    const { feed } = makeRuntime({ feed: makeFeed() });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    expect(source.id).toBe(FEED_QUOTE_SOURCE_ID);
    const quotes = await source.quote({ scope, targets: ['binance:BTCUSDT'].map(target) });
    expect(quotes).toHaveLength(1);
    const quote = quotes[0]!;
    expect(quote).toMatchObject({
      key: instrumentRefKey({ venue: 'binance', ticker: 'BTCUSDT' }),
      venue: 'binance',
      ticker: 'BTCUSDT',
      code: 'BTCUSDT',
      name: 'BTCUSDT',
      market: 'BINANCE',
      // 1 分钟收盘价,不是今日日线的 20,000 —— 日线收盘是「昨天的价」。
      price: 20_094,
      // D-1 收盘 19,900(不是 D-2 的 19,700)。
      prevClose: 19_900,
      chg: 194,
      providerId: FEED_QUOTE_SOURCE_ID,
      fetchedAt: FRESH,
      stale: false,
    });
    expect(quote.price).not.toBe(20_000);
    expect(quote.pct).toBeCloseTo((194 / 19_900) * 100, 10);
    // 开高低量与成交额来自**今日**日线(D),不是 D-1、更不是 D-2。
    expect(quote.open).toBe(19_950);
    expect(quote.high).toBe(20_100);
    expect(quote.low).toBe(19_800);
    expect(quote.volume).toBe(12.5);
    expect(quote.amount).toBeCloseTo(12.5 * 20_094, 6);
  });

  it('目录里的规范名优先于 provider 回的 ticker', async () => {
    const { feed } = makeRuntime();
    const source = createFeedQuoteSource({
      feed,
      now: () => FRESH,
      catalog: {
        get: (lookup) => (lookup.venue === 'binance' && lookup.ticker === 'BTCUSDT'
          ? {
            row: {
              venue: 'binance', market: 'spot', ticker: 'BTCUSDT', name: '比特币',
              base: 'BTC', quote: 'USDT', assetClass: 'crypto',
            },
            asOf: 1,
            stale: false,
            generation: 1,
          }
          : undefined),
      },
    });
    const quotes = await source.quote({ scope, targets: ['binance:BTCUSDT'].map(target) });
    expect(quotes[0]).toMatchObject({ name: '比特币', code: 'BTCUSDT' });
  });

  it('行情名来自源的目录(symbolInfo),不是把 ticker 当名字', async () => {
    const base = makeFeed();
    const feed: HostFeed = {
      ...base,
      async symbolInfo(venue, ticker) {
        return { ticker, description: '贵州茅台' };
      },
    };
    const { feed: runtimeFeed } = makeRuntime({ feed });
    const source = createFeedQuoteSource({ feed: runtimeFeed, now: () => FRESH });
    const quote = (await source.quote({ scope, targets: ['tencent:600519'].map(target) }))[0]!;
    expect(quote).toMatchObject({ code: '600519', name: '贵州茅台' });

    // 目录里没有名字(description === ticker)时退回 ticker,不显示空名字。
    const plain: HostFeed = {
      ...base,
      async symbolInfo(venue, ticker) { return { ticker, description: ticker }; },
    };
    const { feed: plainFeed } = makeRuntime({ feed: plain });
    const plainQuote = (await createFeedQuoteSource({ feed: plainFeed, now: () => FRESH })
      .quote({ scope, targets: ['binance:BTCUSDT'].map(target) }))[0]!;
    expect(plainQuote.name).toBe('BTCUSDT');
  });

  it('优先用交易所给的计价成交额,而不是 volume×price', async () => {
    const { feed } = makeRuntime({ feed: makeFeed({ dailyQuoteVolume: 999_999 }) });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    const quote = (await source.quote({ scope, targets: ['binance:BTCUSDT'].map(target) }))[0]!;
    expect(quote.volume).toBe(12.5);
    expect(quote.amount).toBe(999_999);
  });

  it('条目带着 provider/market 时按它读:多市场 venue 不再从 ticker 猜市场', async () => {
    const calls: FeedQuery[] = [];
    const { feed } = makeRuntime({ feed: makeFeed({ calls }) });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    await source.quote({
      scope,
      targets: [{
        venue: 'binance',
        ticker: 'BTCUSDT',
        market: 'linear-usdt',
      }],
    });
    expect(calls.every((call) => call.market === 'linear-usdt')).toBe(true);
    expect(calls.every((call) => call.venue === 'binance')).toBe(true);
  });

  it('asOf 是最后一根 bar 的开盘时间,不是取数时间', async () => {
    const { feed } = makeRuntime({ feed: makeFeed() });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    const quote = (await source.quote({ scope, targets: ['binance:BTCUSDT'].map(target) }))[0]!;
    expect(quote.asOf).toBe(MINUTE_LAST);
    expect(quote.fetchedAt).toBe(FRESH);
    expect(quote.asOf).not.toBe(quote.fetchedAt);
  });

  it('分时是 48 根 1 分钟收盘价,与最新价对齐', async () => {
    const { feed } = makeRuntime({ feed: makeFeed() });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    const quote = (await source.quote({ scope, targets: ['binance:BTCUSDT'].map(target) }))[0]!;
    expect(quote.spark).toHaveLength(48);
    expect(quote.spark?.at(0)).toBe(20_000);
    expect(quote.spark?.at(-1)).toBe(quote.price);
    expect(quote.sparkInterval).toBe('1m');
    // 分钟线没有计价货币成交额时不给均价线（不用 close×volume 冒充）。
    expect(quote.sparkAverage).toBeUndefined();
  });

  it('分钟线带 quoteVolume 时给同长均价线（窗口 VWAP）', async () => {
    const { feed } = makeRuntime({ feed: makeFeed({ minuteQuoteVolume: true }) });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    const quote = (await source.quote({ scope, targets: ['binance:BTCUSDT'].map(target) }))[0]!;
    expect(quote.sparkAverage).toHaveLength(48);
    expect(quote.sparkAverage?.at(-1)).toBeGreaterThan(20_000);
    expect(quote.sparkAverage?.at(-1)).toBeLessThan(quote.price! + 48);
    expect(quote.sparkVolume).toHaveLength(48);
    expect(quote.sparkVolume?.[0]).toBe(1);
  });

  it('日线读取带显式窗口:from = 今天-30 天、to = 今天+DAY、limit 40', async () => {
    const calls: FeedQuery[] = [];
    const { feed } = makeRuntime({ feed: makeFeed({ calls }) });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    await source.quote({ scope, targets: ['binance:BTCUSDT'].map(target) });
    expect(calls).toHaveLength(2);
    expect(calls).toEqual(expect.arrayContaining([
      // 分时要点(250 根,够 A 股一天的首尾整分)不能省,但两次读都要带 ttlMs:共享层据此复用同一份快照,
      // 而不是每个消费者各打一次上游(见 host/feed/shared-feed.ts)。
      expect.objectContaining({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '1', limit: 250, ttlMs: 5_000 }),
      expect.objectContaining({
        venue: 'binance',
        ticker: 'BTCUSDT',
        timeframe: 'D',
        from: BASE - 30 * DAY,
        to: BASE + DAY,
        limit: 40,
        // 日线是已收盘数据:一分钟之内不会变,60 秒新鲜期能省掉四分之三的读。
        ttlMs: 60_000,
      }),
    ]));
  });

  it('回归:旧的 limit:2 + 缺省窗口只会拿到 D-2/D-1(整行晚一天)', async () => {
    /*
     * 这条用例直接对假 feed 的「start 含、limit 从 start 数」模型下旧参数取证:
     * 同样的上游数据,`limit:2` + 缺省窗口的最后两根是 D-2/D-1。真实实现只要退回
     * 旧参数,上面那条 prevClose/open 的断言就会变成 19,700/19,900 而失败。
     */
    const feed = makeFeed();
    const legacy = await feed.bars({ venue: 'binance', ticker: 'BTCUSDT', timeframe: 'D', limit: 2 });
    expect(legacy.bars.map((bar) => [bar.time, bar.close])).toEqual([
      [DAY_BEFORE, 19_700],
      [PREV_DAY, 19_900],
    ]);
    // 显式窗口 + limit 3 才同时含 D-1 与 D。
    const fixed = await feed.bars({
      venue: 'binance',
      ticker: 'BTCUSDT',
      timeframe: 'D',
      from: BASE - DAY,
      to: BASE + DAY,
      limit: 3,
    });
    expect(fixed.bars.map((bar) => [bar.time, bar.close])).toEqual([
      [PREV_DAY, 19_900],
      [BASE, 20_000],
    ]);
  });

  it('stale 按 bar 年龄算:健康是实时,超过阈值才过期', async () => {
    const { feed } = makeRuntime({ feed: makeFeed() });
    const fresh = (await createFeedQuoteSource({ feed, now: () => MINUTE_LAST + 60_000 })
      .quote({ scope, targets: ['binance:BTCUSDT'].map(target) }))[0]!;
    expect(fresh.stale).toBe(false);

    const edge = (await createFeedQuoteSource({ feed, now: () => MINUTE_LAST + QUOTE_LIVE_WINDOW_MS })
      .quote({ scope, targets: ['binance:BTCUSDT'].map(target) }))[0]!;
    expect(edge.stale).toBe(false);

    const old = (await createFeedQuoteSource({ feed, now: () => MINUTE_LAST + QUOTE_LIVE_WINDOW_MS + 1 })
      .quote({ scope, targets: ['binance:BTCUSDT'].map(target) }))[0]!;
    expect(old.stale).toBe(true);
  });

  it('分钟线失败:退回日线收盘 + 小时线分时,并标 stale', async () => {
    const { feed } = makeRuntime({ feed: makeFeed({ failTimeframes: ['1'] }) });
    const warn = vi.fn();
    const source = createFeedQuoteSource({ feed, now: () => BASE + 1_000, warn });
    const quote = (await source.quote({ scope, targets: ['binance:BTCUSDT'].map(target) }))[0]!;
    // 日线收盘 20,000,前收仍是 19,900;asOf 换成日线 bar 的时间。
    expect(quote.price).toBe(20_000);
    expect(quote.prevClose).toBe(19_900);
    expect(quote.chg).toBe(100);
    expect(quote.asOf).toBe(BASE);
    // 哪怕取数时刻紧挨着日线 bar,退回日线就不是「现在」的价格。
    expect(quote.stale).toBe(true);
    expect(quote.spark).toHaveLength(48);
    expect(quote.spark?.at(-1)).toBe(20_547);
    expect(quote.sparkInterval).toBe('1h');
    expect(warn).toHaveBeenCalled();
  });

  it('场馆不声明分钟/小时线时:走势退到最近日线收盘,不再请求分钟线', async () => {
    const calls: FeedQuery[] = [];
    const { feed } = makeRuntime({
      feed: makeFeed({ calls, venueTimeframes: { sse: ['D', 'W', 'M'] } }),
    });
    const source = createFeedQuoteSource({ feed, now: () => BASE + 1_000 });
    const quote = (await source.quote({ scope, targets: ['sse:510300'].map(target) }))[0]!;
    expect(calls.map((call) => call.timeframe)).toEqual(['D']);
    expect(quote.spark).toEqual([19_700, 19_900, 20_000]);
    expect(quote.sparkTimes).toEqual([DAY_BEFORE, PREV_DAY, BASE]);
    expect(quote.sparkInterval).toBe('1d');
    expect(quote.sparkAxis).toBeUndefined();
    expect(quote.sparkAverage).toBeUndefined();
  });

  it('分钟线与小时线都失败:报价保留,spark 缺席', async () => {
    const { feed } = makeRuntime({ feed: makeFeed({ failTimeframes: ['1', '60'] }) });
    const warn = vi.fn();
    const source = createFeedQuoteSource({ feed, now: () => BASE + 1_000, warn });
    const quotes = await source.quote({ scope, targets: ['binance:BTCUSDT'].map(target) });
    expect(quotes[0]?.price).toBe(20_000);
    expect(quotes[0]?.spark).toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });

  it('场馆只声明 5m 时按 5m 读走势,不再尝试 1m/1h', async () => {
    const calls: FeedQuery[] = [];
    const CN_CLOCK: VenueClock = {
      timezone: 'Asia/Shanghai',
      sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
    };
    const now = Date.parse('2023-11-14T15:05:00+08:00');
    const { feed } = makeRuntime({
      feed: makeFeed({ calls, venueTimeframes: { sse: ['5', 'D', 'W', 'M'] } }),
    });
    const source = createFeedQuoteSource({ feed, now: () => now, clockOf: () => CN_CLOCK });
    const quote = (await source.quote({ scope, targets: ['sse:510300'].map(target) }))[0]!;
    expect(calls.map((call) => call.timeframe).sort()).toEqual(['5', 'D']);
    expect(quote.spark).toHaveLength(48);
    expect(quote.sparkInterval).toBe('5m');
    expect(quote.sparkTimes).toHaveLength(48);
    expect(quote.sparkTimes?.[0]).toBe(Date.parse('2023-11-14T09:30:00+08:00'));
    expect(quote.sparkAxis).toBeDefined();
  });

  it('场馆声明了日内周期但读取失败时不退日线', async () => {
    const { feed } = makeRuntime({
      feed: makeFeed({ venueTimeframes: { sse: ['5', 'D'] }, failTimeframes: ['5'] }),
    });
    const source = createFeedQuoteSource({ feed, now: () => BASE + 1_000 });
    const quote = (await source.quote({ scope, targets: ['sse:510300'].map(target) }))[0]!;
    expect(quote.price).toBe(20_000);
    expect(quote.spark).toBeUndefined();
    expect(quote.sparkInterval).toBeUndefined();
  });

  it('5m 失败时退回已声明的 1m', async () => {
    const calls: FeedQuery[] = [];
    const { feed } = makeRuntime({
      feed: makeFeed({
        calls,
        venueTimeframes: { sse: ['1', '5', 'D'] },
        failTimeframes: ['5'],
      }),
    });
    const source = createFeedQuoteSource({ feed, now: () => BASE + 1_000 });
    const quote = (await source.quote({ scope, targets: ['sse:510300'].map(target) }))[0]!;
    expect(calls.filter((call) => call.timeframe === '1')).toHaveLength(1);
    expect(calls.filter((call) => call.timeframe === '5')).toHaveLength(1);
    expect(quote.sparkInterval).toBe('1m');
    expect(quote.spark).toHaveLength(48);
  });

  it('场馆声明 5m 时默认取 5m；连续市场一次取满 24 小时', async () => {
    const calls: FeedQuery[] = [];
    const { feed } = makeRuntime({
      feed: makeFeed({ calls, venueTimeframes: { binance: ['1', '5', 'D'] } }),
    });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    const quote = (await source.quote({ scope, targets: ['binance:BTCUSDT'].map(target) }))[0]!;
    expect(calls.map((call) => call.timeframe).sort()).toEqual(['5', 'D']);
    expect(calls.find((call) => call.timeframe === '5')?.limit).toBe(290);
    expect(quote.sparkInterval).toBe('5m');
    expect(quote.spark).toHaveLength(48);
  });

  it('已声明日内周期读取成功但窗口内无 bar 时退回日线', async () => {
    const { feed } = makeRuntime({
      feed: makeFeed({ venueTimeframes: { sse: ['5', 'D'] }, emptyTimeframes: ['5'] }),
    });
    const source = createFeedQuoteSource({ feed, now: () => BASE + 1_000 });
    const quote = (await source.quote({ scope, targets: ['sse:510300'].map(target) }))[0]!;
    expect(quote.spark).toHaveLength(3);
    expect(quote.sparkInterval).toBe('1d');
  });

  it('5m 走势的新鲜度按周期放宽', async () => {
    const CN_CLOCK: VenueClock = {
      timezone: 'Asia/Shanghai',
      sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
    };
    const now = Date.parse('2023-11-14T15:01:00+08:00');
    const { feed } = makeRuntime({
      feed: makeFeed({ venueTimeframes: { sse: ['5', 'D'] } }),
    });
    const source = createFeedQuoteSource({ feed, now: () => now, clockOf: () => CN_CLOCK });
    const quote = (await source.quote({ scope, targets: ['sse:510300'].map(target) }))[0]!;
    expect(quote.sparkInterval).toBe('5m');
    expect(quote.stale).toBe(false);
  });

  it('非沪深钟不再按 UTC+8 裁掉上一交易日尾盘', async () => {
    const HK_CLOCK: VenueClock = {
      timezone: 'Asia/Hong_Kong',
      sessions: [{ open: '09:30', close: '12:00' }, { open: '13:00', close: '16:00' }],
    };
    const { feed } = makeRuntime({ feed: makeFeed({ minutePriorTail: 3 }) });
    const source = createFeedQuoteSource({ feed, now: () => FRESH, clockOf: () => HK_CLOCK });
    const quote = (await source.quote({ scope, targets: ['tencent.hk:hk00700'].map(target) }))[0]!;
    expect(quote.spark).toHaveLength(51);
    expect(quote.sparkInterval).toBe('1m');
  });

  it('日线窗口不完整(只有今日一根):失败而不是拿今日收盘当前收', async () => {
    const { feed } = makeRuntime({ feed: makeFeed({ todayOnlyDaily: true }) });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    await expect(source.quote({ scope, targets: ['binance:BTCUSDT'].map(target) }))
      .rejects.toThrow('日线窗口不完整');
  });

  it('前收为 0(异常数据)时 pct 是 0,不是 Infinity', async () => {
    // D-1(第二根)收盘为 0:不能拿 D-2 或今日收盘替代。
    const { feed } = makeRuntime({ feed: makeFeed({ dailyCloses: [19_700, 0, 20_000] }) });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    const quote = (await source.quote({ scope, targets: ['binance:BTCUSDT'].map(target) }))[0]!;
    expect(quote.prevClose).toBe(0);
    expect(quote.pct).toBe(0);
    expect(Number.isFinite(quote.pct)).toBe(true);
  });

  it('上游抛非 Error 时仍然给出可读原因', async () => {
    const { feed } = makeRuntime({
      feed: makeFeed({ failTimeframes: ['1', '60', 'D'], throwRaw: 'cn 上游挂了' }),
    });
    const source = createFeedQuoteSource({ feed });
    await expect(source.quote({ scope, targets: ['cn:600519'].map(target) }))
      .rejects.toThrow('cn 上游挂了');
  });

  it('没有量的日线:volume/amount 缺席,不编一个 0', async () => {
    const { feed } = makeRuntime({ feed: makeFeed({ noVolume: true }) });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    const quote = (await source.quote({ scope, targets: ['binance:BTCUSDT'].map(target) }))[0]!;
    expect(quote.volume).toBeUndefined();
    expect(quote.amount).toBeUndefined();
  });

  it('缺 venue/ticker 的目标直接给出可读失败,不猜一个全局默认源', async () => {
    const calls: FeedQuery[] = [];
    const { feed } = makeRuntime({ feed: makeFeed({ calls }) });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    await expect(source.quote({ scope, targets: [{ venue: '', ticker: 'BTC-USD' }] }))
      .rejects.toThrow('报价目标缺少 venue 或 ticker');
    expect(calls).toHaveLength(0);
  });

  it('单只失败不拖垮整批;全部失败才抛(带上游原因)', async () => {
    const { feed } = makeRuntime({ feed: makeFeed({ failVenues: ['cn'] }) });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    const partial = await source.quote({
      scope,
      targets: ['binance:BTCUSDT', 'cn:600519'].map(target),
    });
    expect(partial).toHaveLength(1);
    expect(partial[0]).toMatchObject({ venue: 'binance', ticker: 'BTCUSDT' });
    await expect(source.quote({ scope, targets: ['cn:600519'].map(target) }))
      .rejects.toThrow('没有这个 venue:cn');
  });

  it('空日线 / 非法目标 / 空 targets', async () => {
    const { feed } = makeRuntime({ feed: makeFeed({ emptyDaily: true }) });
    const source = createFeedQuoteSource({ feed });
    expect(await source.quote({ scope, targets: [] })).toEqual([]);
    await expect(source.quote({ scope, targets: ['binance:BTCUSDT'].map(target) }))
      .rejects.toThrow('没有日线数据');
    const good = makeRuntime();
    await expect(createFeedQuoteSource({ feed: good.feed }).quote({
      scope,
      targets: [{ venue: 'binance', ticker: '' }],
    })).rejects.toThrow('报价目标缺少 venue 或 ticker');
  });

  it('全局作用域用 ~ 下的行情面', async () => {
    const { feed, seen } = makeRuntime({ feed: makeFeed() });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    await source.quote({ scope: { kind: 'global' }, targets: ['binance:BTCUSDT'].map(target) });
    expect(seen).toEqual([homedir()]);
  });
});

describe('非 24/7 市场:周末与盘前', () => {
  it('最后一根日线不是今天也出报价,但标 stale', async () => {
    const { feed } = makeRuntime({
      feed: makeFeed({ dailyOffsetDays: 3, minuteOffsetMs: -3 * DAY }),
    });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    const quote = (await source.quote({ scope, targets: ['tencent:sh600519'].map(target) }))[0]!;
    // 价格来自最后一根分钟线;开高低量来自最后一根日线(周五),不是今天。
    expect(quote.price).toBe(20_094);
    expect(quote.prevClose).toBe(19_900);
    expect(quote.open).toBe(19_950);
    expect(quote.stale).toBe(true);
  });

  it('日线窗口是 30 天、limit 40(足够跨过春节长假)', async () => {
    const calls: FeedQuery[] = [];
    const { feed } = makeRuntime({ feed: makeFeed({ calls }) });
    const source = createFeedQuoteSource({ feed, now: () => FRESH });
    await source.quote({ scope, targets: ['binance:BTCUSDT'].map(target) });
    const daily = calls.find((query) => query.timeframe === 'D')!;
    const today = Math.floor(FRESH / DAY) * DAY;
    expect(daily.from).toBe(today - 30 * DAY);
    expect(daily.to).toBe(today + DAY);
    expect(daily.limit).toBe(40);
  });
});

describe('A 股:日线只到上一交易日', () => {
  const CN_CLOCK: VenueClock = {
    timezone: 'Asia/Shanghai',
    sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
  };
  /** 分钟线整体挪到 09:30 开盘(北京时间),与「今天」仍是同一个 UTC 日。 */
  const CN_OPEN_SHIFT = 80 * 60_000;
  const CN_NOW = FRESH + CN_OPEN_SHIFT;

  it('前收取最后一根日线(上一交易日),不把昨天、前天的涨幅加在一起', async () => {
    const { feed } = makeRuntime({
      feed: makeFeed({ dailyExcludesToday: true, minuteOffsetMs: CN_OPEN_SHIFT }),
    });
    const source = createFeedQuoteSource({ feed, now: () => CN_NOW, clockOf: () => CN_CLOCK });
    const quote = (await source.quote({ scope, targets: ['tencent:600519'].map(target) }))[0]!;
    // 今天的价格来自最后一根分钟线(20,094);日线只到 D-1,它的收盘 19,900 就是前收。
    expect(quote.prevClose).toBe(19_900);
    expect(quote.chg).toBe(194);
    expect(quote.pct).toBeCloseTo((194 / 19_900) * 100, 10);
    // 开高低随价格落在今天:日线还停在昨天时从今天的分钟线取,不把昨天的 19,950/20,100/19,800 当今天。
    expect(quote.open).toBe(19_999);
    expect(quote.high).toBe(20_095);
    expect(quote.low).toBe(19_999);
    // 分钟线是今天的实时数据;不能因为日线不是今天就把整屏 A 股标成过期。
    expect(quote.stale).toBe(false);
  });

  it('日线含今天那根时(东财/加密)前收仍是倒数第二根', async () => {
    const { feed } = makeRuntime({ feed: makeFeed({ minuteOffsetMs: CN_OPEN_SHIFT }) });
    const source = createFeedQuoteSource({ feed, now: () => CN_NOW, clockOf: () => CN_CLOCK });
    const quote = (await source.quote({ scope, targets: ['tencent:600519'].map(target) }))[0]!;
    expect(quote.prevClose).toBe(19_900);
    expect(quote.chg).toBe(194);
  });
});

describe('分时横轴:开盘到收盘', () => {
  /** 沪深时段。 */
  const CN_CLOCK: VenueClock = {
    timezone: 'Asia/Shanghai',
    sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
  };
  /*
   * 测试的分钟线从 00:10 UTC 起,加 80 分钟正好是 01:30 UTC = 09:30 上海,
   * 这样整套「今日」日界(UTC)不用改,分时又落在沪深时段里。
   */
  const CN_OPEN_SHIFT = 80 * 60_000;
  const CN_NOW = FRESH + CN_OPEN_SHIFT;

  /** 从某个时刻起的连续分钟线。 */
  function barsFrom(from: number, count: number): FeedBar[] {
    return Array.from({ length: count }, (_, index) => ({
      time: from + index * 60_000,
      open: 10,
      high: 11,
      low: 9,
      close: 10 + index,
    }));
  }

  it('A 股报价带每个点的时间与整场窗口', async () => {
    const { feed } = makeRuntime({ feed: makeFeed({ minuteOffsetMs: CN_OPEN_SHIFT }) });
    const source = createFeedQuoteSource({ feed, now: () => CN_NOW, clockOf: () => CN_CLOCK });
    const quote = (await source.quote({ scope, targets: ['tencent:600519'].map(target) }))[0]!;
    expect(quote.spark).toHaveLength(48);
    expect(quote.sparkTimes).toHaveLength(48);
    expect(quote.sparkTimes?.[0]).toBe(Date.parse('2023-11-14T09:30:00+08:00'));
    expect(quote.sparkTimes?.at(-1)).toBe(Date.parse('2023-11-14T10:17:00+08:00'));
    expect(quote.sparkAxis).toEqual({
      windows: [
        [Date.parse('2023-11-14T09:30:00+08:00'), Date.parse('2023-11-14T11:30:00+08:00')],
        [Date.parse('2023-11-14T13:00:00+08:00'), Date.parse('2023-11-14T15:00:00+08:00')],
      ],
    });
  });

  it('A 股分钟线带上一交易日尾盘时,均价仍按今天的 spark 算', async () => {
    const { feed } = makeRuntime({
      feed: makeFeed({
        dailyExcludesToday: true,
        minuteOffsetMs: CN_OPEN_SHIFT,
        minutePriorTail: 3,
        minuteQuoteVolume: true,
      }),
    });
    const source = createFeedQuoteSource({ feed, now: () => CN_NOW, clockOf: () => CN_CLOCK });
    const quote = (await source.quote({ scope, targets: ['tencent:600519'].map(target) }))[0]!;
    expect(quote.spark).toHaveLength(48);
    expect(quote.sparkAverage).toHaveLength(48);
    expect(quote.sparkAverage?.at(-1)).toBeGreaterThan(20_000);
    expect(quote.sparkAverage?.at(-1)).toBeLessThan(quote.price! + 48);
    expect(quote.sparkVolume).toHaveLength(48);
    expect(quote.sparkVolume?.[0]).toBe(1);
  });

  it('分钟线显式取当天交易时段,收盘后不会只剩下午', async () => {
    const calls: FeedQuery[] = [];
    const { feed } = makeRuntime({ feed: makeFeed({ calls, minuteOffsetMs: CN_OPEN_SHIFT }) });
    const source = createFeedQuoteSource({ feed, now: () => CN_NOW, clockOf: () => CN_CLOCK });
    await source.quote({ scope, targets: ['tencent:600519'].map(target) });
    const minute = calls.find((query) => query.timeframe === '1')!;
    expect(minute.from).toBe(Date.parse('2023-11-14T09:30:00+08:00'));
    expect(minute.to).toBe(Date.parse('2023-11-14T15:00:00+08:00'));
    // 整场 330 分钟(含午休)比 250 长,limit 跟着放宽,否则上午仍会被截掉。
    expect(minute.limit).toBe(332);
  });

  it('没有时钟就不带横轴(24/7 市场按点数铺满)', async () => {
    const { feed } = makeRuntime({ feed: makeFeed({ minuteOffsetMs: CN_OPEN_SHIFT }) });
    const quote = (await createFeedQuoteSource({ feed, now: () => CN_NOW })
      .quote({ scope, targets: ['tencent:600519'].map(target) }))[0]!;
    expect(quote.sparkAxis).toBeUndefined();
    expect(quote.sparkTimes).toBeUndefined();
  });

  it('午后分时也带整场窗口,位置交给点的时间', () => {
    const session = {
      start: Date.parse('2026-12-09T09:30:00+08:00'),
      end: Date.parse('2026-12-09T15:00:00+08:00'),
    };
    const bars = barsFrom(Date.parse('2026-12-09T13:00:00+08:00'), 4);
    expect(sparkAxisOf(CN_CLOCK, session, bars)?.windows).toHaveLength(2);
  });

  it('跨交易日、整段在盘外、没有场次时都不带横轴', () => {
    const session = {
      start: Date.parse('2026-12-09T09:30:00+08:00'),
      end: Date.parse('2026-12-09T15:00:00+08:00'),
    };
    const across = [
      ...barsFrom(Date.parse('2026-12-08T14:58:00+08:00'), 2),
      ...barsFrom(Date.parse('2026-12-09T09:30:00+08:00'), 2),
    ];
    expect(sparkAxisOf(CN_CLOCK, session, across)).toBeUndefined();
    const before = barsFrom(Date.parse('2026-12-09T08:00:00+08:00'), 4);
    expect(sparkAxisOf(CN_CLOCK, session, before)).toBeUndefined();
    expect(sparkAxisOf(undefined, session, barsFrom(session.start, 4))).toBeUndefined();
    expect(sparkAxisOf(CN_CLOCK, undefined, barsFrom(session.start, 4))).toBeUndefined();
  });
});
