// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * HostFeed 与三个 venue 的单测。
 *
 * 上游是**注入的** `fetchJson`,所以这一层不碰网络:缓存/单飞/错误映射的每条
 * 不变量都能逐条钉住。测试同时直接调用 venue 的 `request`/`parse` —— 它们是
 * 纯函数,而 URL 拼错或列序读反都属于「不报错、只是数字属于另一根 K 线」的那类
 * 故障,必须在这里拦下。
 * @module tests/host/feed/feed
 */

import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  VENUES,
  FeedError,
  createFetchJson,
  createHostFeed,
  type FeedQuery,
  type FeedResult,
  type FetchJson,
  type Venue,
} from '../../../src/host/feed/index.ts';
import { createBarsDiskCache } from '../../../src/host/feed/bars-cache.ts';
import { createOutboundGuard } from '../../../src/host/feed/guard.ts';

/** 一次上游调用的记录。 */
interface Call {
  url: string;
  init?: { method?: string; headers?: Record<string, string>; body?: string };
}

/** 一句话把 feed 造出来,并把上游调用收集起来。 */
function makeFeed(options: {
  readonly handler?: (url: string, init?: Call['init']) => Promise<{ status: number; body: unknown }>;
  readonly capacity?: number;
  readonly now?: number | (() => number);
  readonly venues?: readonly Venue[];
} = {}): { feed: ReturnType<typeof createHostFeed>; calls: Call[] } {
  const calls: Call[] = [];
  const fetchJson: FetchJson = async (url, init) => {
    calls.push({ url, ...(init === undefined ? {} : { init }) });
    if (options.handler === undefined) {
      return { status: 200, body: [[1_600_000_000_000, '1', '2', '0.5', '1.5', '100']] };
    }
    return options.handler(url, init);
  };
  const clock = options.now;
  const feed = createHostFeed({
    fetchJson,
    venues: options.venues === undefined ? [...VENUES, TEST_VENUE] : [...options.venues],
    ...(options.capacity === undefined ? {} : { capacity: options.capacity }),
    now: () => (typeof clock === 'function' ? clock() : (clock ?? 1_700_000_000_000)),
  });
  return { feed, calls };
}


/**
 * 一份**本地** venue 固定件。
 *
 * 核心不再内置 Binance(Binance 实现已搬到 `dsh-invest-provider-binance`),而
 * 这里测的是 HostFeed 的缓存/单飞/错误映射 —— 它们只跟 `Venue` 契约有关,不该
 * 依赖某个真实交易所。形状保留 Binance 的 klines/exchangeInfo,只是为了复用
 * 既有的 6 列行与 `EXCHANGE_INFO` 固定件。
 */
const TEST_VENUE: Venue = {
  id: 'binance',
  provider: 'binance',
  timeframes: ['1', '5', '15', '30', '60', '240', 'D', 'W', 'M'],
  maxLimit: 1000,
  notCoveredStatus: [400],
  request(query) {
    const params = new URLSearchParams({
      symbol: query.ticker,
      interval: query.timeframe,
      limit: String(query.limit),
      startTime: String(query.from),
      endTime: String(query.to),
    });
    return { url: `https://data-api.binance.vision/api/v3/klines?${params.toString()}` };
  },
  parse(payload) {
    return (payload as unknown[][]).map((row) => ({
      time: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
    }));
  },
  symbolsRequest() {
    return { url: 'https://data-api.binance.vision/api/v3/exchangeInfo' };
  },
  parseSymbols(payload) {
    const body = payload as {
      symbols: {
        symbol: string;
        status: string;
        baseAsset: string;
        quoteAsset: string;
        filters?: { filterType: string; tickSize: string }[];
      }[];
    };
    return body.symbols.filter((item) => item.status === 'TRADING').map((item) => {
      if (typeof item.symbol !== 'string' || item.symbol === '') throw new Error('symbol 缺失');
      const tick = item.filters?.find((filter) => filter.filterType === 'PRICE_FILTER')?.tickSize;
      return {
        ticker: item.symbol,
        description: `${item.baseAsset} / ${item.quoteAsset}`,
        type: 'crypto',
        ...(tick === undefined ? {} : { mintick: Number(tick) }),
      };
    });
  },
};

/** 一个固定的查询:窗口显式给出,免得默认窗口把缓存键变得不可预测。 */
function query(patch: Partial<FeedQuery> = {}): FeedQuery {
  return {
    venue: 'binance',
    ticker: 'BTCUSDT',
    timeframe: '60',
    from: 1_600_000_000_000,
    to: 1_600_100_000_000,
    limit: 300,
    ...patch,
  };
}

/** 一个能解析的 Binance 行。 */
function kline(time: number, close: string | number = '1.5'): unknown[] {
  return [time, '1', '2', '0.5', String(close), '100'];
}

/** 取 URL 的查询参数。 */
function paramsOf(url: string): URLSearchParams {
  return new URL(url).searchParams;
}

/**
 * 有时钟的 A 股 venue。
 *
 * 只给 `limit` 的读（图表首屏）在收盘后必须落到最后一场已收盘的时段里；
 * 没有时钟的 venue 会按墙钟取窗，那正是收盘后空图的来路。
 */
const SESSION_VENUE: Venue = {
  ...TEST_VENUE,
  id: 'sh',
  provider: 'sh',
  timeframes: ['1', '60', 'D'],
  maxLimit: 320,
  clock: {
    timezone: 'Asia/Shanghai',
    sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
    holidays: [],
  },
};

describe('缺省窗口与交易时段', () => {
  it('收盘后「最近 N 根」落在最后一场已收盘的时段里', async () => {
    const at = Date.parse('2026-12-04T21:20:00+08:00');
    const { feed, calls } = makeFeed({ venues: [SESSION_VENUE], now: at });
    await feed.bars({ venue: 'sh', ticker: '600519', timeframe: '1', limit: 320 });
    const params = paramsOf(calls[0]!.url);
    const close = Date.parse('2026-12-04T15:00:00+08:00');
    expect(Number(params.get('endTime'))).toBe(close);
    expect(Number(params.get('startTime'))).toBe(close - 320 * 60_000);
  });

  it('周末取上一个交易日收盘，而不是把窗口推在周末里', async () => {
    const at = Date.parse('2026-12-05T10:00:00+08:00');
    const { feed, calls } = makeFeed({ venues: [SESSION_VENUE], now: at });
    await feed.bars({ venue: 'sh', ticker: '600519', timeframe: '1', limit: 60 });
    expect(Number(paramsOf(calls[0]!.url).get('endTime')))
      .toBe(Date.parse('2026-12-04T15:00:00+08:00'));
  });

  it('盘中不挪窗口：仍在当前这根 bar 的末尾', async () => {
    const at = Date.parse('2026-12-04T10:00:00+08:00');
    const { feed, calls } = makeFeed({ venues: [SESSION_VENUE], now: at });
    await feed.bars({ venue: 'sh', ticker: '600519', timeframe: '1', limit: 60 });
    expect(Number(paramsOf(calls[0]!.url).get('endTime'))).toBe(at + 59_999);
  });
});

describe('createHostFeed:缓存与单飞', () => {
  it('同一个 key 连续两次只打一次上游,并返回同一份 asOf', async () => {
    const { feed, calls } = makeFeed({ now: 1_700_000_000_001 });
    const first = await feed.bars(query());
    const second = await feed.bars(query());
    expect(calls).toHaveLength(1);
    // 第二次是内存命中：数据与 asOf 一样，但 `sources` 如实换了归属。
    expect(second.bars).toEqual(first.bars);
    expect(second.asOf).toBe(first.asOf);
    expect(second.sources).toEqual({ lake: 0, cache: first.bars.length, upstream: 0 });
    expect(first.asOf).toBe(1_700_000_000_001);
    expect(first.bars).toHaveLength(1);
  });

  it('并发同一个 key 共享一个 Promise,只打一次上游', async () => {
    let resolveUpstream: (value: { status: number; body: unknown }) => void = () => {};
    const pending = new Promise<{ status: number; body: unknown }>((resolve) => {
      resolveUpstream = resolve;
    });
    const { feed, calls } = makeFeed({ handler: async () => pending });
    const first = feed.bars(query());
    const second = feed.bars(query());
    expect(calls).toHaveLength(1);
    resolveUpstream({ status: 200, body: [kline(1_600_000_000_000)] });
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(b);
    expect(calls).toHaveLength(1);
  });

  it('不同 key(标的)各打一次', async () => {
    const { feed, calls } = makeFeed();
    await feed.bars(query({ ticker: 'BTCUSDT' }));
    await feed.bars(query({ ticker: 'ETHUSDT' }));
    expect(calls).toHaveLength(2);
  });

  it('只给 limit 的轮询:形成中的那根只在短 TTL 内复用,过期就重拉', async () => {
    let now = 1_700_000_000_000;
    const { feed, calls } = makeFeed({ now: () => now });
    const poll: FeedQuery = { venue: 'binance', ticker: 'BTCUSDT', timeframe: '60', limit: 2 };
    await feed.bars(poll);
    // TTL(1s)内:并发的调用方共享同一次上游。
    await feed.bars(poll);
    expect(calls).toHaveLength(1);
    // 过了 TTL:形成中的那根可能已经变了,必须重拉 —— 否则最新价会冻住一整个周期。
    now += 1_500;
    await feed.bars(poll);
    expect(calls).toHaveLength(2);
    // 跨到下一根 bar:生效窗口换了,自然重拉。
    now += 3_600_000;
    await feed.bars(poll);
    expect(calls).toHaveLength(3);
  });

  it('已收盘的窗口永不重拉(历史不会被"新鲜度"规则搅动)', async () => {
    let now = 1_700_000_000_000;
    const { feed, calls } = makeFeed({ now: () => now });
    // to 比 now 早了好几天:这一段不会有形成中的 bar。
    const history = query({ from: 1_600_000_000_000, to: 1_600_100_000_000 });
    await feed.bars(history);
    now += 86_400_000;
    await feed.bars(history);
    expect(calls).toHaveLength(1);
  });

  it('TTL 可注入:0 表示形成中的那根每次都要新的', async () => {
    let now = 1_700_000_000_000;
    const calls: Call[] = [];
    const feed = createHostFeed({
      fetchJson: async (url) => {
        calls.push({ url });
        return { status: 200, body: [kline(1_600_000_000_000)] };
      },
      now: () => now,
      liveTtlMs: 0,
      venues: [...VENUES, TEST_VENUE],
    });
    const poll: FeedQuery = { venue: 'binance', ticker: 'BTCUSDT', timeframe: '60', limit: 2 };
    await feed.bars(poll);
    now += 1;
    await feed.bars(poll);
    expect(calls).toHaveLength(2);
  });

  it('显式 from/to 原样做键;只改 limit 也会重拉', async () => {
    const { feed, calls } = makeFeed();
    await feed.bars(query());
    await feed.bars(query());
    expect(calls).toHaveLength(1);
    await feed.bars(query({ limit: 200 }));
    expect(calls).toHaveLength(2);
    // 回到原 limit:键与缓存里那条不同,同样重拉。
    await feed.bars(query());
    expect(calls).toHaveLength(3);
  });

  it('缓存返回副本:调用方改 bars 不会污染缓存', async () => {
    const { feed, calls } = makeFeed();
    const first = await feed.bars(query());
    first.bars[0]!.close = 999;
    const second = await feed.bars(query());
    expect(calls).toHaveLength(1);
    expect(second.bars[0]?.close).toBe(1.5);
    second.bars[0]!.close = 777;
    const third = await feed.bars(query());
    expect(third.bars[0]?.close).toBe(1.5);
  });

  it('缺省容量 256:第 257 条序列淘汰第一条', async () => {
    const { feed, calls } = makeFeed();
    for (let index = 0; index < 257; index += 1) {
      await feed.bars(query({ ticker: `T${index}` }));
    }
    expect(calls).toHaveLength(257);
    // 容量窗口里还留着的序列仍然命中。
    await feed.bars(query({ ticker: 'T1' }));
    expect(calls).toHaveLength(257);
    // 最早插入的 T0 已被淘汰:重拉。
    await feed.bars(query({ ticker: 'T0' }));
    expect(calls).toHaveLength(258);
  });

  it('不同窗口会重新拉取并替换缓存,而不是返回更窄的旧窗口', async () => {
    let close = '1';
    const { feed, calls } = makeFeed({
      handler: async () => {
        close = close === '1' ? '2' : '1';
        return { status: 200, body: [kline(1_600_000_000_000, close)] };
      },
    });
    const wide = await feed.bars(query({ from: 1_500_000_000_000 }));
    expect(wide.bars[0]?.close).toBe(2);
    expect(calls).toHaveLength(1);

    const narrow = await feed.bars(query({ from: 1_599_000_000_000 }));
    expect(calls).toHaveLength(2);
    expect(narrow.bars[0]?.close).toBe(1);

    // 同一个窄窗口再读一次:命中刚替换进去的那条。
    await feed.bars(query({ from: 1_599_000_000_000 }));
    expect(calls).toHaveLength(2);

    // 回到宽窗口:窗口不同就必须再拉,不能把窄窗口当答案。
    await feed.bars(query({ from: 1_500_000_000_000 }));
    expect(calls).toHaveLength(3);
  });

  it('容量满时淘汰最久未用:被 get 刷新的那条留下', async () => {
    const { feed, calls } = makeFeed({ capacity: 2 });
    await feed.bars(query({ ticker: 'A' }));
    await feed.bars(query({ ticker: 'B' }));
    await feed.bars(query({ ticker: 'A' })); // 命中,刷新 A
    expect(calls).toHaveLength(2);
    await feed.bars(query({ ticker: 'C' })); // 淘汰 B
    expect(calls).toHaveLength(3);
    await feed.bars(query({ ticker: 'A' })); // 仍在
    expect(calls).toHaveLength(3);
    await feed.bars(query({ ticker: 'B' })); // 重新拉
    expect(calls).toHaveLength(4);
  });
});

describe('createHostFeed:标的列表', () => {
  /** 一份 Binance exchangeInfo 形态的响应。 */
  const EXCHANGE_INFO = {
    symbols: [
      {
        symbol: 'BTCUSDT',
        status: 'TRADING',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.01000000' }],
      },
      { symbol: 'ETHUSDT', status: 'TRADING', baseAsset: 'ETH', quoteAsset: 'USDT' },
    ],
  };

  /** 造一个只认 exchangeInfo 的 feed。 */
  function symbolsFeed(options: { status?: number; body?: unknown; now?: () => number } = {}) {
    const calls: string[] = [];
    const feed = createHostFeed({
      fetchJson: async (url) => {
        calls.push(url);
        return { status: options.status ?? 200, body: options.body ?? EXCHANGE_INFO };
      },
      venues: [...VENUES, TEST_VENUE],
      now: options.now ?? (() => 1_700_000_000_000),
    });
    return { feed, calls };
  }

  it('打 exchangeInfo,映射成 {ticker, description, type}', async () => {
    const { feed, calls } = symbolsFeed();
    const result = await feed.symbols('binance');
    expect(calls).toEqual(['https://data-api.binance.vision/api/v3/exchangeInfo']);
    expect(result.symbols).toEqual([
      { ticker: 'BTCUSDT', description: 'BTC / USDT', type: 'crypto', mintick: 0.01 },
      { ticker: 'ETHUSDT', description: 'ETH / USDT', type: 'crypto' },
    ]);
    expect(result.asOf).toBe(1_700_000_000_000);
  });

  it('缓存:两次查询只打一次上游;TTL 过期后重拉', async () => {
    let now = 1_700_000_000_000;
    const { feed, calls } = symbolsFeed({ now: () => now });
    await feed.symbols('binance');
    await feed.symbols('binance');
    expect(calls).toHaveLength(1);
    // 缺省 TTL 一小时:59 分钟内仍然命中,过了就重拉。
    now += 59 * 60_000;
    await feed.symbols('binance');
    expect(calls).toHaveLength(1);
    now += 2 * 60_000;
    await feed.symbols('binance');
    expect(calls).toHaveLength(2);
  });

  it('缓存键按请求 URL 归一:同一个上游的多个派生源只拉一次', async () => {
    const calls: string[] = [];
    const spot = TEST_VENUE;
    // 交易所 Key 派生源:同一个 baseUrl、不同的 venue id(每张 Key 一张卡)。
    const derivedA = { ...spot, id: 'binance_spot_a', provider: spot.provider };
    const derivedB = { ...spot, id: 'binance_spot_b', provider: spot.provider };
    const feed = createHostFeed({
      fetchJson: async (url) => {
        calls.push(url);
        return { status: 200, body: EXCHANGE_INFO };
      },
      venues: [derivedA, derivedB],
      now: () => 1_700_000_000_000,
    });
    await feed.symbols('binance_spot_a');
    await feed.symbols('binance_spot_b');
    expect(calls).toHaveLength(1);
  });

  it('并发查询共享一个 Promise', async () => {
    let release: (value: { status: number; body: unknown }) => void = () => {};
    const pending = new Promise<{ status: number; body: unknown }>((resolve) => { release = resolve; });
    const calls: string[] = [];
    const feed = createHostFeed({
      fetchJson: async (url) => { calls.push(url); return pending; },
      venues: [...VENUES, TEST_VENUE],
    });
    const first = feed.symbols('binance');
    const second = feed.symbols('binance');
    // 读盘要先跑一拍(没接落盘时立刻返回),请求在下一个宏任务才发出去。
    await new Promise((resolve) => { setImmediate(resolve); });
    expect(calls).toHaveLength(1);
    release({ status: 200, body: EXCHANGE_INFO });
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(b);
    expect(calls).toHaveLength(1);
  });

  it('未知 venue / 没有枚举的 venue → not-covered,且不打上游', async () => {
    const calls: string[] = [];
    const feed = createHostFeed({
      fetchJson: async (url) => {
        calls.push(url);
        return { status: 200, body: {} };
      },
      // 没有 symbolsRequest/parseSymbols 的源不能列标的(通用源就是这种)。
      venues: [{
        id: 'binance',
        provider: 'binance',
        timeframes: ['60'],
        maxLimit: 1000,
        notCoveredStatus: [400],
        request: () => ({ url: 'http://x/klines' }),
        parse: () => [],
      }],
    });
    await expect(feed.symbols('kraken')).rejects.toMatchObject({ code: 'not-covered' });
    await expect(feed.symbols('binance')).rejects.toMatchObject({ code: 'not-covered' });
    expect(calls).toHaveLength(0);
  });

  it('429 → rate-limited;失败不缓存(重试会再打上游)', async () => {
    const { feed, calls } = symbolsFeed({ status: 429 });
    await expect(feed.symbols('binance')).rejects.toMatchObject({ code: 'rate-limited' });
    await expect(feed.symbols('binance')).rejects.toMatchObject({ code: 'rate-limited' });
    expect(calls).toHaveLength(2);
  });

  it('非 2xx → upstream-error;解析失败也折成 upstream-error', async () => {
    await expect(symbolsFeed({ status: 500 }).feed.symbols('binance'))
      .rejects.toMatchObject({ code: 'upstream-error' });
    await expect(symbolsFeed({ body: { symbols: [{ status: 'TRADING' }] } }).feed.symbols('binance'))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('上游请求抛错(网络/超时)→ upstream-error', async () => {
    const feed = createHostFeed({
      fetchJson: async () => { throw new Error('offline'); },
      venues: [...VENUES, TEST_VENUE],
    });
    await expect(feed.symbols('binance'))
      .rejects.toMatchObject({ code: 'upstream-error', message: expect.stringContaining('offline') });
  });

  it('返回副本:调用方改 symbols 不会污染缓存', async () => {
    const { feed } = symbolsFeed();
    const first = await feed.symbols('binance');
    first.symbols[0]!.ticker = 'HACKED';
    const second = await feed.symbols('binance');
    expect(second.symbols[0]?.ticker).toBe('BTCUSDT');
  });

  it('symbolInfo 从同一份目录里查(不额外打上游),大小写不敏感', async () => {
    const { feed, calls } = symbolsFeed();
    await expect(feed.symbolInfo!('binance', 'btcusdt')).resolves.toEqual({
      ticker: 'BTCUSDT',
      description: 'BTC / USDT',
      type: 'crypto',
      mintick: 0.01,
    });
    // 第二次(以及目录命中)都走缓存:一次上游。
    await feed.symbolInfo!('binance', 'BTCUSDT');
    await feed.symbols('binance');
    expect(calls).toHaveLength(1);
  });

  it('symbolInfo:给市场键就挑那个市场的行，不给仍取第一条', async () => {
    const venue: Venue = {
      ...TEST_VENUE,
      id: 'multi-market-test',
      symbols: async () => [
        { ticker: 'BTCUSDT', market: 'spot', description: 'BTC / USDT 现货', type: 'crypto' },
        { ticker: 'BTCUSDT', market: 'linear-usdt', description: 'BTC / USDT 永续', type: 'crypto' },
      ],
    };
    const feed = createHostFeed({ venues: [venue], now: () => 1_700_000_000_000 });
    await expect(feed.symbolInfo!('multi-market-test', 'BTCUSDT'))
      .resolves.toMatchObject({ market: 'spot', description: 'BTC / USDT 现货' });
    await expect(feed.symbolInfo!('multi-market-test', 'BTCUSDT', 'linear-usdt'))
      .resolves.toMatchObject({ market: 'linear-usdt', description: 'BTC / USDT 永续' });
    await expect(feed.symbolInfo!('multi-market-test', 'BTCUSDT', 'option'))
      .rejects.toMatchObject({ code: 'not-covered' });
  });

  it('symbolInfo:目录行没有市场时，请求带的那个会被回填（旧 venue 的目录不带市场轴）', async () => {
    const { feed } = symbolsFeed();
    await expect(feed.symbolInfo!('binance', 'BTCUSDT', 'spot'))
      .resolves.toMatchObject({ ticker: 'BTCUSDT', market: 'spot', description: 'BTC / USDT' });
  });

  it('symbolInfo:目录里没有 → not-covered;空 ticker → bad-args', async () => {
    const { feed } = symbolsFeed();
    await expect(feed.symbolInfo!('binance', 'NOPE')).rejects.toMatchObject({ code: 'not-covered' });
    await expect(feed.symbolInfo!('binance', '   ')).rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('createHostFeed:错误映射', () => {
  it('既没有缺省读取面、也没有 per-venue 时,折成 upstream-error 而不是裸异常', async () => {
    const feed = createHostFeed({ now: () => 1_700_000_000_000, venues: [...VENUES, TEST_VENUE] });
    await expect(feed.bars(query())).rejects.toMatchObject({
      code: 'upstream-error',
      message: expect.stringContaining('没有配置上游读取面'),
    });
  });

  it('SDK 源抛出的 FeedError 保留分类:出站退避不能被折成 upstream-error', async () => {
    const venue: Venue = {
      ...TEST_VENUE,
      bars: async () => { throw new FeedError('rate-limited', '上游请求正在退避，下一轮自动重试。'); },
    };
    const feed = createHostFeed({ venues: [venue], now: () => 1_700_000_000_000 });
    await expect(feed.bars(query())).rejects.toMatchObject({
      code: 'rate-limited',
      message: expect.stringContaining('上游请求正在退避'),
    });
  });

  it('429 → rate-limited,且失败不进缓存(重试会再打上游)', async () => {
    let status = 429;
    const { feed, calls } = makeFeed({
      handler: async () => (status === 429
        ? { status: 429, body: { code: 'rate-limited' } }
        : { status: 200, body: [kline(1_600_000_000_000)] }),
    });
    await expect(feed.bars(query())).rejects.toMatchObject({ code: 'rate-limited' });
    expect(calls).toHaveLength(1);
    status = 200;
    const retried = await feed.bars(query());
    expect(calls).toHaveLength(2);
    expect(retried.bars).toHaveLength(1);
  });

  it('其他非 2xx → upstream-error', async () => {
    const { feed } = makeFeed({ handler: async () => ({ status: 500, body: {} }) });
    await expect(feed.bars(query())).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('venue 判定为「没有这个标的」的 4xx → not-covered', async () => {
    const { feed } = makeFeed({ handler: async () => ({ status: 400, body: {} }) });
    await expect(feed.bars(query({ ticker: 'NOPE' })))
      .rejects.toMatchObject({ code: 'not-covered' });
  });

  it('venue 构造请求时抛错也折成 upstream-error', async () => {
    const throwing = {
      ...TEST_VENUE,
      id: 'throwing',
      request: () => { throw new RangeError('bad date'); },
    };
    const calls: string[] = [];
    const feed = createHostFeed({
      venues: [throwing],
      fetchJson: async (url) => { calls.push(url); return { status: 200, body: [] }; },
      now: () => 1_700_000_000_000,
    });
    await expect(feed.bars(query({ venue: 'throwing' })))
      .rejects.toMatchObject({ code: 'upstream-error' });
    expect(calls).toHaveLength(0);
  });

  it('网络错误 → upstream-error', async () => {
    const { feed } = makeFeed({ handler: async () => { throw new Error('ECONNRESET'); } });
    await expect(feed.bars(query())).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('解析失败 → upstream-error', async () => {
    const { feed } = makeFeed({ handler: async () => ({ status: 200, body: { not: 'an array' } }) });
    await expect(feed.bars(query())).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('未知 venue / 不支持的周期 → not-covered,且不打上游', async () => {
    const { feed, calls } = makeFeed();
    await expect(feed.bars(query({ venue: 'kraken' }))).rejects.toMatchObject({ code: 'not-covered' });
    await expect(feed.bars(query({ timeframe: '2' }))).rejects.toMatchObject({ code: 'not-covered' });
    expect(calls).toHaveLength(0);
  });
});

describe('createHostFeed:参数校验与窗口', () => {
  it('ticker 为空 / from/to/limit 不是有限数 → bad-args', async () => {
    const { feed, calls } = makeFeed();
    await expect(feed.bars(query({ ticker: '   ' }))).rejects.toMatchObject({ code: 'bad-args' });
    await expect(feed.bars(query({ from: Number.POSITIVE_INFINITY })))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(feed.bars(query({ to: Number.NaN }))).rejects.toMatchObject({ code: 'bad-args' });
    await expect(feed.bars(query({ limit: Number.NaN }))).rejects.toMatchObject({ code: 'bad-args' });
    expect(calls).toHaveLength(0);
  });

  it('from 晚于 to → bad-args,且不打上游', async () => {
    const { feed, calls } = makeFeed();
    await expect(feed.bars(query({ from: 2_000, to: 1_000 })))
      .rejects.toMatchObject({ code: 'bad-args' });
    expect(calls).toHaveLength(0);
  });

  it('limit 缺省 300,夹在 1..MAX_LIMIT', async () => {
    const { feed, calls } = makeFeed();
    await feed.bars(query({ ticker: 'DEFAULT', limit: undefined }));
    await feed.bars(query({ ticker: 'LOW', limit: 0 }));
    await feed.bars(query({ ticker: 'HIGH', limit: 99_999 }));
    expect(paramsOf(calls[0]?.url ?? '').get('limit')).toBe('300');
    expect(paramsOf(calls[1]?.url ?? '').get('limit')).toBe('1');
    // Binance 自己的上限更小(1000),见下一条用例。
    expect(paramsOf(calls[2]?.url ?? '').get('limit')).toBe('1000');
  });

  it('limit 夹到 venue 自己的上限', async () => {
    const calls: Call[] = [];
    const small = { ...TEST_VENUE, id: 'small', maxLimit: 300 };
    const feed = createHostFeed({
      venues: [TEST_VENUE, small],
      fetchJson: async (url) => {
        calls.push({ url });
        return { status: 200, body: [kline(1_600_000_000_000)] };
      },
      now: () => 1_700_000_000_000,
    });
    await feed.bars(query({ limit: 1001 }));
    expect(paramsOf(calls[0]?.url ?? '').get('limit')).toBe('1000');

    await feed.bars(query({ venue: 'small', limit: 5000 }));
    expect(paramsOf(calls[1]?.url ?? '').get('limit')).toBe('300');
  });

  it('缺省窗口的 to 是当前 bar 的最后一毫秒(否则形成中的那根不在响应里)', async () => {
    const now = 1_700_000_000_000;
    const { feed, calls } = makeFeed({ now });
    await feed.bars({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '60' });
    // 60 分钟 × 300 根;`to` 落到当前 bar 的末尾而不是开盘时刻 —— 交易所把 endTime
    // 恰好吃在开盘上时**不含**那根(实测 Binance),于是最新价只能每根跳一次。
    const hour = 3_600_000;
    const bucket = Math.floor(now / hour) * hour;
    const to = bucket + hour - 1;
    expect(paramsOf(calls[0]?.url ?? '').get('startTime')).toBe(String(to - 300 * hour));
    expect(paramsOf(calls[0]?.url ?? '').get('endTime')).toBe(String(to));

    await feed.bars({ venue: 'binance', ticker: 'ETHUSDT', timeframe: 'D' });
    const day = 86_400_000;
    const dayTo = Math.floor(now / day) * day + day - 1;
    expect(paramsOf(calls[1]?.url ?? '').get('startTime')).toBe(String(dayTo - 300 * day));
    expect(paramsOf(calls[1]?.url ?? '').get('endTime')).toBe(String(dayTo));
  });

  it('可注入自定义 venue 集合', async () => {
    const { feed, calls } = makeFeed();
    const custom = {
      id: 'custom',
      provider: 'custom',
      timeframes: ['60'],
      maxLimit: 5000,
      notCoveredStatus: [],
      request: () => ({ url: 'https://example.test/bars' }),
      parse: (payload: unknown) => payload as FeedResult['bars'],
    };
    const withCustom = createHostFeed({
      fetchJson: async (url, init) => {
        calls.push({ url, ...(init === undefined ? {} : { init }) });
        return { status: 200, body: [{ time: 1, open: 1, high: 1, low: 1, close: 1 }] };
      },
      venues: [custom],
    });
    const result = await withCustom.bars(query({ venue: 'custom' }));
    expect(result.bars).toEqual([{ time: 1, open: 1, high: 1, low: 1, close: 1 }]);
    expect(calls[0]?.url).toBe('https://example.test/bars');
    // 旧的 feed 不受影响。
    await expect(feed.bars(query({ venue: 'custom' }))).rejects.toMatchObject({ code: 'not-covered' });
  });
});

describe('createHostFeed:落盘缓存', () => {
  /** 一个只属于这个 describe 的缓存根,结束后删掉。 */
  async function cacheRoot(): Promise<string> {
    return await mkdtemp(join(tmpdir(), 'dsh-invest-feed-cache-'));
  }

  function feedWith(root: string, handler: (url: string) => Promise<{ status: number; body: unknown }>) {
    const fetchJson: FetchJson = (url) => handler(url);
    return createHostFeed({
      fetchJson,
      venues: [...VENUES, TEST_VENUE],
      now: () => 1_700_000_000_000,
      diskCache: createBarsDiskCache({ root }),
    });
  }

  it('成功取数不写 bars.sqlite（写者是 live recorder，不是读路径）', async () => {
    const root = await cacheRoot();
    try {
      const disk = {
        read: vi.fn(async () => undefined),
        write: vi.fn(async () => undefined),
      } as unknown as import('../../../src/host/feed/bars-cache.ts').BarsDiskCache;
      const feed = createHostFeed({
        fetchJson: async () => ({ status: 200, body: [kline(1_600_000_000_000, '2.5')] }),
        venues: [...VENUES, TEST_VENUE],
        now: () => 1_700_000_000_000,
        diskCache: disk,
      });
      await feed.bars(query());
      expect(disk.write).not.toHaveBeenCalled();
      expect(await readdir(root)).not.toContain('bars.sqlite');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('上游挂了回退到缓存,并带 stale 标记与缓存写入时刻', async () => {
    const root = await cacheRoot();
    try {
      // 缓存由 live recorder 预置（读路径不再回填）。
      const seeded = createBarsDiskCache({ root });
      await seeded.write({
        source: 'binance', symbol: 'BTCUSDT', timeframe: '60',
      }, [{ time: 1_600_000_000_000, open: 1, high: 2, low: 0.5, close: 2.5, volume: 100 }], 1_700_000_000_000);
      seeded.close?.();
      // 第二个实例是"进程重启后上游挂了":内存缓存是空的,只剩落盘缓存。
      const offline = feedWith(root, async () => ({ status: 502, body: undefined }));
      const result = await offline.bars(query());
      expect(result.stale).toBe(true);
      expect(result.bars.map((bar) => bar.close)).toEqual([2.5]);
      // asOf 是缓存的写入时刻(第一实例的 now()),不是这次请求的时刻 —— 界面
      // 据此显示"这份有多旧"。
      expect(result.asOf).toBe(1_700_000_000_000);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('online 读在上游失败时不回退落盘缓存', async () => {
    const root = await cacheRoot();
    try {
      const seeded = createBarsDiskCache({ root });
      await seeded.write({
        source: 'binance', symbol: 'BTCUSDT', timeframe: '60',
      }, [{ time: 1_600_000_000_000, open: 1, high: 2, low: 0.5, close: 2.5, volume: 100 }], 1_700_000_000_000);
      seeded.close?.();
      const offline = feedWith(root, async () => ({ status: 502, body: undefined }));
      await expect(offline.bars({ ...query(), online: true })).rejects.toMatchObject({ code: 'upstream-error' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('缓存里没有这个窗口的数据时报上游错误,而不是拿更早的 K 线填窗', async () => {
    const root = await cacheRoot();
    try {
      // 缓存里只有一根很久以前的 bar(1_600_000_000_000),而请求窗口在它之后。
      await feedWith(root, async () => ({ status: 200, body: [kline(1_600_000_000_000)] })).bars({
        ...query(),
        from: 1_700_000_000_000,
        to: 1_700_100_000_000,
      });
      const offline = feedWith(root, async () => ({ status: 502, body: undefined }));
      await expect(offline.bars({
        ...query(),
        from: 1_700_000_000_000,
        to: 1_700_100_000_000,
      })).rejects.toMatchObject({ code: 'upstream-error' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('not-covered 不回退:参数错误不该被旧数据伪装成成功', async () => {
    const root = await cacheRoot();
    try {
      await feedWith(root, async () => ({ status: 200, body: [kline(1_600_000_000_000)] })).bars(query());
      // Binance 的 notCoveredStatus 是 400(404 在 Coinbase 那边),映射成 not-covered。
      const feed = feedWith(root, async () => ({ status: 400, body: undefined }));
      await expect(feed.bars(query())).rejects.toMatchObject({ code: 'not-covered' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('createFetchJson', () => {
  it('把 fetch 的响应收成 {status, body},并带上超时 signal', async () => {
    const calls: string[] = [];
    let sawSignal = false;
    const fetchJson = createFetchJson(async (url, init) => {
      calls.push(url);
      sawSignal = init?.signal instanceof AbortSignal;
      return { status: 201, json: async () => ({ ok: true }) };
    });
    await expect(fetchJson('https://example.test/bars')).resolves.toEqual({
      status: 201,
      body: { ok: true },
    });
    expect(calls).toEqual(['https://example.test/bars']);
    expect(sawSignal).toBe(true);
  });

  it('普通网络错误原样抛出,不冒充超时', async () => {
    const fetchJson = createFetchJson(async () => { throw new Error('offline'); });
    await expect(fetchJson('https://example.test/bars')).rejects.toThrow('offline');
  });

  it('AbortError 折成可读的超时说明', async () => {
    const abort = new Error('aborted');
    abort.name = 'AbortError';
    const fetchJson = createFetchJson(async () => { throw abort; });
    await expect(fetchJson('https://example.test/bars')).rejects.toThrow(/超时/);
  });

  it('读 body 时被 abort 也说超时', async () => {
    const abort = new Error('aborted');
    abort.name = 'TimeoutError';
    const fetchJson = createFetchJson(async () => ({
      status: 200,
      json: async () => { throw abort; },
    }));
    await expect(fetchJson('https://example.test/bars')).rejects.toThrow(/超时/);
  });

  it('挂住的 fetch 在超时后 reject,不会永久 pending', async () => {
    const fetchJson = createFetchJson((_url, init) => new Promise<never>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const abort = new Error('aborted');
        abort.name = 'AbortError';
        reject(abort);
      });
    }), 5);
    await expect(fetchJson('https://example.test/bars')).rejects.toThrow(/超时/);
  });

  it('非 JSON 响应体不抛:body 留给 venue 的 parse 报错', async () => {
    const fetchJson = createFetchJson(async () => ({
      status: 502,
      json: async () => { throw new Error('not json'); },
    }));
    const result = await fetchJson('https://example.test/bars');
    expect(result.status).toBe(502);
    expect(result.body).toBeUndefined();
  });

  it('缺省使用全局 fetch', async () => {
    const original = globalThis.fetch;
    vi.stubGlobal('fetch', async () => ({ status: 204, json: async () => ({}) }));
    try {
      await expect(createFetchJson()('https://example.test/bars')).resolves.toEqual({
        status: 204,
        body: {},
      });
    } finally {
      vi.stubGlobal('fetch', original);
    }
  });
});

describe('失败负缓存与退避', () => {
  it('同一个端点连续失败后不再拨号,错误里说得出还要等多久', async () => {
    let now = 1_700_000_000_000;
    const guard = createOutboundGuard({ now: () => now, baseTtlMs: 2_000 });
    let calls = 0;
    const fetchJson = createFetchJson(
      async () => { calls += 1; throw new Error('ETIMEDOUT'); },
      10_000,
      { guard },
    );
    // 这条测的是出站守卫:读级负缓存会先一步复用错误,把它关掉。
    const feed = createHostFeed({
      fetchJson,
      venues: [...VENUES, TEST_VENUE],
      now: () => now,
      negativeTtlMs: 0,
    });
    const query: FeedQuery = { venue: 'binance', ticker: 'BTCUSDT', timeframe: '1', limit: 5 };

    await expect(feed.bars(query)).rejects.toThrow(/ETIMEDOUT/);
    expect(calls).toBe(1);

    // 第二枪在冷却里:请求根本不发出去。
    await expect(feed.bars(query)).rejects.toThrow(/退避/);
    expect(calls).toBe(1);

    now += 2_000;
    await expect(feed.bars(query)).rejects.toThrow(/ETIMEDOUT/);
    expect(calls).toBe(2);
  });
});

describe('24 小时快照(/data/:venue/tickers)', () => {
  /** 一个带 tickers 能力的 venue。 */
  function tickerVenue(calls: { count: number }): Venue {
    return {
      ...TEST_VENUE,
      tickers: {
        request: () => ({ url: 'https://example.test/api/v3/ticker/24hr' }),
        parse: (payload) => (Array.isArray(payload) ? payload : []).flatMap((row) => {
          if (typeof row !== 'object' || row === null) return [];
          const item = row as Record<string, unknown>;
          const ticker = typeof item['symbol'] === 'string' ? item['symbol'] : '';
          const price = Number(item['lastPrice']);
          if (ticker === '' || !Number.isFinite(price)) return [];
          const pct = Number(item['priceChangePercent']);
          const volume = Number(item['quoteVolume']);
          return [{
            ticker,
            price,
            ...(Number.isFinite(pct) ? { changePct: pct } : {}),
            ...(Number.isFinite(volume) ? { quoteVolume: volume } : {}),
          }];
        }),
      },
    };
  }

  it('tickersRead 优先于 request/parse，且不触网', async () => {
    const calls: string[] = [];
    const venue: Venue = {
      ...TEST_VENUE,
      tickers: {
        request: () => { throw new Error('不该走 request'); },
        parse: () => { throw new Error('不该走 parse'); },
      },
      tickersRead: async () => ({ tickers: [{ ticker: 'X', price: 1 }], asOf: 42 }),
    };
    const feed = createHostFeed({
      fetchJson: async (url) => { calls.push(url); return { status: 200, body: [] }; },
      venues: [venue],
    });
    expect(await feed.tickers!('binance')).toEqual({ tickers: [{ ticker: 'X', price: 1 }], asOf: 42 });
    expect(calls).toEqual([]);
  });

  it('一分钟内只打一次上游(一份快照几百 KB)', async () => {
    let now = 1_700_000_000_000;
    const calls: string[] = [];
    const feed = createHostFeed({
      fetchJson: async (url) => {
        calls.push(url);
        return { status: 200, body: [{ symbol: 'BTCUSDT', lastPrice: '100', priceChangePercent: '1.5', quoteVolume: '999' }] };
      },
      venues: [tickerVenue({ count: 0 })],
      now: () => now,
    });
    const first = await feed.tickers!('binance');
    expect(first.tickers).toEqual([{ ticker: 'BTCUSDT', price: 100, changePct: 1.5, quoteVolume: 999 }]);
    now += 59_000;
    await feed.tickers!('binance');
    expect(calls).toHaveLength(1);
    now += 2_000;
    await feed.tickers!('binance');
    expect(calls).toHaveLength(2);
  });

  it('并发读共享同一个请求', async () => {
    let release: ((value: { status: number; body: unknown }) => void) | undefined;
    const pending = new Promise<{ status: number; body: unknown }>((resolve) => { release = resolve; });
    const calls: string[] = [];
    const feed = createHostFeed({
      fetchJson: async (url) => { calls.push(url); return pending; },
      venues: [tickerVenue({ count: 0 })],
    });
    const first = feed.tickers!('binance');
    const second = feed.tickers!('binance');
    expect(calls).toHaveLength(1);
    release?.({ status: 200, body: [{ symbol: 'BTCUSDT', lastPrice: '1' }] });
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(b);
  });

  it('没有这个能力 / 没有这个 venue 都是 not-covered', async () => {
    const feed = createHostFeed({
      fetchJson: async () => ({ status: 200, body: [] }),
      venues: [TEST_VENUE],
    });
    await expect(feed.tickers!('binance')).rejects.toMatchObject({ code: 'not-covered' });
    await expect(feed.tickers!('nope')).rejects.toMatchObject({ code: 'not-covered' });
  });
});

describe('标的目录先读湖', () => {
  const INFO = {
    symbols: [
      { symbol: 'BTCUSDT', status: 'TRADING', baseAsset: 'BTC', quoteAsset: 'USDT' },
      { symbol: 'ETHUSDT', status: 'TRADING', baseAsset: 'ETH', quoteAsset: 'USDT' },
    ],
  };
  const LAKE_VENUE: Venue = {
    ...TEST_VENUE,
    lake: { venue: 'binance', marketType: 'usdm', ticker: (ticker) => ticker, timeframe: () => undefined },
  };

  it('湖里有目录就不打上游(与 K 线同一个来源)', async () => {
    const calls: string[] = [];
    const feed = createHostFeed({
      fetchJson: async (url) => { calls.push(url); return { status: 200, body: INFO } },
      venues: [LAKE_VENUE],
      now: () => 1_700_000_000_000,
      lakeIndex: async ({ marketType }) => [
        { symbol: 'BTCUSDT', marketType, status: 'TRADING', tickSize: 0.1 },
        { symbol: 'ETHUSDT', marketType, status: 'SETTLING' },
        { symbol: 'SOLUSDT', marketType, status: 'TRADING' },
      ],
    });
    const result = await feed.symbols('binance');
    expect(result.symbols.map((one) => one.ticker)).toEqual(['BTCUSDT', 'SOLUSDT']);
    expect(result.symbols.map((one) => one.type)).toEqual(['crypto', 'crypto']);
    expect(result.symbols[0]?.mintick).toBe(0.1);
    expect(calls).toHaveLength(0);
  });

  it('目录切面带名字的源:湖里全是代码时改走目录切面,不缓存残缺列表', async () => {
    const calls: string[] = [];
    const namedVenue: Venue = {
      ...TEST_VENUE,
      catalogNames: true,
      lake: { venue: 'tencent', marketType: 'stock', ticker: (ticker) => ticker, timeframe: () => undefined },
    };
    const feed = createHostFeed({
      fetchJson: async (url) => { calls.push(url); return { status: 200, body: INFO }; },
      venues: [namedVenue],
      lakeIndex: async ({ marketType }) => [
        { symbol: 'BTCUSDT', marketType, status: 'TRADING' },
        { symbol: 'ETHUSDT', marketType, status: 'TRADING' },
      ],
    });
    const result = await feed.symbols('binance');
    // 上游目录行自带 description(INFO 里是 `BTC / USDT`)。
    expect(result.symbols[0]).toMatchObject({ ticker: 'BTCUSDT', description: 'BTC / USDT' });
    expect(calls).toHaveLength(1);

    // 湖里一旦带上名字,就不用再打上游。
    const named = createHostFeed({
      fetchJson: async () => { throw new Error('不该打上游'); },
      venues: [namedVenue],
      lakeIndex: async ({ marketType }) => [
        { symbol: 'BTCUSDT', marketType, status: 'TRADING', name: '比特币' },
      ],
    });
    expect((await named.symbols('binance')).symbols[0]?.description).toBe('比特币');
  });

  it('湖里没有(或读失败)时落回磁盘/上游', async () => {
    const calls: string[] = [];
    const feed = createHostFeed({
      fetchJson: async (url) => { calls.push(url); return { status: 200, body: INFO } },
      venues: [LAKE_VENUE],
      lakeIndex: async () => { throw new Error('lake-unavailable'); },
    });
    expect((await feed.symbols('binance')).symbols).toHaveLength(2);
    expect(calls).toHaveLength(1);
  });

  it('湖里带名字就用名字,类型来自湖的市场类型(A 股不是 futures)', async () => {
    const stockVenue: Venue = {
      ...TEST_VENUE,
      lake: { venue: 'tencent', marketType: 'stock', ticker: (ticker) => ticker, timeframe: () => undefined },
    };
    const feed = createHostFeed({
      fetchJson: async () => { throw new Error('不该打上游'); },
      venues: [stockVenue],
      lakeIndex: async ({ marketType }) => [
        { symbol: '600519', marketType, status: 'TRADING', name: '贵州茅台', tickSize: 0.01 },
        { symbol: '000001', marketType, status: 'TRADING' },
      ],
    });
    const result = await feed.symbols('binance');
    expect(result.symbols[0]).toMatchObject({
      ticker: '600519', description: '贵州茅台', type: 'stock', mintick: 0.01,
    });
    // 没有名字的旧行退回代码;类型仍是 stock,而不是旧的「非 spot 一律 futures」。
    expect(result.symbols[1]).toMatchObject({ ticker: '000001', description: '000001', type: 'stock' });
  });

  it('湖里的永续与预测市场不再一律归 futures', async () => {
    const perpVenue: Venue = {
      ...TEST_VENUE,
      lake: { venue: 'binance', marketType: 'linear-usdc', ticker: (ticker) => ticker, timeframe: () => undefined },
    };
    const perp = createHostFeed({
      fetchJson: async () => { throw new Error('不该打上游'); },
      venues: [perpVenue],
      lakeIndex: async ({ marketType }) => [
        { symbol: 'BTCUSDT', marketType, status: 'TRADING' },
      ],
    });
    expect((await perp.symbols('binance')).symbols[0]?.type).toBe('crypto');

    const predictionVenue: Venue = {
      ...TEST_VENUE,
      lake: { venue: 'polymarket', marketType: 'prediction', ticker: (ticker) => ticker, timeframe: () => undefined },
    };
    const prediction = createHostFeed({
      fetchJson: async () => { throw new Error('不该打上游'); },
      venues: [predictionVenue],
      lakeIndex: async ({ marketType }) => [
        { symbol: '561251', marketType, status: 'TRADING' },
      ],
    });
    expect((await prediction.symbols('binance')).symbols[0]?.type).toBe('prediction');
  });

  it('目录行里编码过的 symbol 会被解回 ticker', async () => {
    const feed = createHostFeed({
      fetchJson: async () => { throw new Error('不该打上游'); },
      venues: [LAKE_VENUE],
      lakeIndex: async ({ marketType }) => [
        { symbol: encodeURIComponent('BTC/USDT'), marketType, status: 'TRADING' },
      ],
    });
    expect((await feed.symbols('binance')).symbols[0]?.ticker).toBe('BTC/USDT');
  });
});

describe('session', () => {
  /** 一个记录 `VenueQuery` 的最小源。 */
  function sessionVenue(): { venue: Venue; queries: FeedQuery[] } {
    const queries: FeedQuery[] = [];
    return {
      queries,
      venue: {
        id: 'sess',
        provider: 'sess',
        timeframes: ['60'],
        maxLimit: 100,
        notCoveredStatus: [],
        request(query) {
          queries.push(query as unknown as FeedQuery);
          return { url: `https://example.test/${query.session}` };
        },
        parse: () => [{ time: 1, open: 1, high: 2, low: 0.5, close: 1.5 }],
      },
    };
  }

  it('缺省按 regular 传给 venue；extended 单独请求且不命中 regular 的缓存', async () => {
    const { venue, queries } = sessionVenue();
    const calls: string[] = [];
    const feed = createHostFeed({
      venues: [venue],
      now: () => 1_700_000_000_000,
      fetchJson: async (url) => { calls.push(url); return { status: 200, body: [] }; },
    });
    await feed.bars({ venue: 'sess', ticker: 'X', timeframe: '60' });
    await feed.bars({ venue: 'sess', ticker: 'X', timeframe: '60', session: 'regular' });
    expect(queries.map((query) => query.session)).toEqual(['regular']);
    expect(calls).toHaveLength(1);
    await feed.bars({ venue: 'sess', ticker: 'X', timeframe: '60', session: 'extended' });
    expect(queries.map((query) => query.session)).toEqual(['regular', 'extended']);
    expect(calls).toHaveLength(2);
  });

  it('非 regular 不写盘、上游失败时也不回退读盘', async () => {
    const { venue } = sessionVenue();
    const writes: number[] = [];
    const reads: number[] = [];
    const disk = {
      read: async () => { reads.push(1); return undefined; },
      write: async () => { writes.push(1); },
    } as unknown as import('../../../src/host/feed/bars-cache.ts').BarsDiskCache;

    const ok = createHostFeed({
      venues: [venue],
      diskCache: disk,
      now: () => 1_700_000_000_000,
      fetchJson: async () => ({ status: 200, body: [] }),
    });
    await ok.bars({ venue: 'sess', ticker: 'X', timeframe: '60' });
    await ok.bars({ venue: 'sess', ticker: 'X', timeframe: '60', session: 'extended' });
    // 读路径从不写盘；regular 与 extended 都不写。
    expect(writes).toHaveLength(0);

    const offline = createHostFeed({
      venues: [venue],
      diskCache: disk,
      now: () => 1_700_000_000_000,
      fetchJson: async () => { throw new Error('offline'); },
    });
    await expect(offline.bars({ venue: 'sess', ticker: 'X', timeframe: '60' }))
      .rejects.toMatchObject({ code: 'upstream-error' });
    expect(reads).toHaveLength(1);
    await expect(offline.bars({ venue: 'sess', ticker: 'X', timeframe: '60', session: 'extended' }))
      .rejects.toMatchObject({ code: 'upstream-error' });
    expect(reads).toHaveLength(1);
  });

  it('非法 session 是 bad-args', async () => {
    const { venue } = sessionVenue();
    const feed = createHostFeed({ venues: [venue], fetchJson: async () => ({ status: 200, body: [] }) });
    await expect(feed.bars({
      venue: 'sess',
      ticker: 'X',
      timeframe: '60',
      session: 'foo' as never,
    })).rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('FeedResult.sources：这次读由哪层给', () => {
  it('上游首次读记 upstream，内存命中记 cache', async () => {
    const { feed } = makeFeed();
    const first = await feed.bars(query());
    expect(first.sources).toEqual({ lake: 0, cache: 0, upstream: first.bars.length });
    const second = await feed.bars(query());
    expect(second.sources).toEqual({ lake: 0, cache: second.bars.length, upstream: 0 });
  });

  it('上游失败回退落盘缓存时记 cache（旧数据不是这次的上游流量）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-invest-feed-sources-'));
    try {
      const seeded = createBarsDiskCache({ root });
      await seeded.write({
        source: 'binance', symbol: 'BTCUSDT', timeframe: '60',
      }, [{ time: 1_600_000_000_000, open: 1, high: 2, low: 0.5, close: 2.5, volume: 100 }], 1_700_000_000_000);
      seeded.close?.();
      const offline = createHostFeed({
        fetchJson: async () => ({ status: 502, body: undefined }),
        venues: [...VENUES, TEST_VENUE],
        now: () => 1_700_000_000_000,
        diskCache: createBarsDiskCache({ root }),
      });
      const result = await offline.bars(query());
      expect(result.stale).toBe(true);
      expect(result.sources).toEqual({ lake: 0, cache: result.bars.length, upstream: 0 });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

