/**
 * `/data/:venue/bars` 路由的单测。
 *
 * 两层分开测:
 *  1. `handleBarsRoute` 自己 —— 路径选择、参数校验、失败码 → 状态码;
 *  2. 通过 `createInvestHandler` 的接线 —— 本机门在前、无 feed 时降级、方法门。
 *
 * 上游的 `fetchJson` 仍然是注入的,所以这里也不碰网络。
 * @module tests/host/feed/route
 */

import { describe, expect, it } from 'vitest';
import { handleBarsRoute, type BarsRequest } from '../../../src/host/feed/route.ts';
import {
  FeedError,
  createHostFeed,
  VENUES,
  type FeedErrorCode,
  type FeedQuery,
  type FeedResult,
  type HostFeed,
  type Venue,
} from '../../../src/host/feed/index.ts';
import { createInvestHandler, ROUTE_PREFIX } from '../../../src/index.ts';
import { DEFAULT_PREFS } from '../../../src/shared/prefs.ts';

/** 响应替身。 */
interface FakeResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** 造一个响应替身。 */
function makeResponse(): FakeResponse {
  const res: FakeResponse = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { res.headers[name] = value; },
    end(body) { res.body = body ?? ''; },
  };
  return res;
}

/** 解析响应体。 */
function json(res: FakeResponse): Record<string, unknown> {
  return JSON.parse(res.body) as Record<string, unknown>;
}

/** 一个能解析的 Binance 行。 */
function kline(time: number): unknown[] {
  return [time, '1', '2', '0.5', '1.5', '100'];
}


/**
 * 本地 venue 固定件。
 *
 * 核心已不内置 Binance(实现搬到 `dsh-invest-provider-binance`);这条路由的
 * 用例只关心「路径/参数 → 上游 URL 与响应」,所以用一份最小的 `binance` 形状
 * 固定件,而不是依赖某个真实交易所。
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
      symbols: { symbol: string; status: string; baseAsset: string; quoteAsset: string; filters?: { filterType: string; tickSize: string }[] }[];
    };
    return body.symbols
      .filter((item) => item.status === 'TRADING')
      .map((item) => {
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

/** 真实 HostFeed + 一个记录上游调用的替身。 */
function realFeed(options: {
  readonly status?: number;
  readonly body?: unknown;
} = {}): { feed: HostFeed; calls: string[] } {
  const calls: string[] = [];
  const feed = createHostFeed({
    now: () => 1_700_000_000_000,
    venues: [...VENUES, TEST_VENUE],
    fetchJson: async (url) => {
      calls.push(url);
      return { status: options.status ?? 200, body: options.body ?? [kline(1_600_000_000_000)] };
    },
  });
  return { feed, calls };
}

/** 一个只回一句话的假 feed。 */
function fakeFeed(result: FeedResult | Error): { feed: HostFeed; queries: FeedQuery[] } {
  const queries: FeedQuery[] = [];
  return {
    queries,
    feed: {
      async bars(query) {
        queries.push(query);
        if (result instanceof Error) throw result;
        return result;
      },
      async symbols() {
        throw new FeedError('not-covered', '这个假 feed 没有标的列表。');
      },
    },
  };
}

/** 直接调路由,拿到「是否接管」与响应。 */
async function bars(
  options: { url?: string; method?: string },
  feed: HostFeed,
  onResult?: (query: FeedQuery, result: FeedResult) => void | Promise<void>,
  noteError?: (code: FeedErrorCode) => void,
): Promise<{ handled: boolean; res: FakeResponse }> {
  const req: BarsRequest = {
    url: options.url ?? '/',
    method: options.method ?? 'GET',
  };
  const res = makeResponse();
  const handled = await handleBarsRoute(req, res, feed, onResult, noteError);
  return { handled, res };
}

/** 通过完整处理器调一次(await 异步分支)。 */
async function throughHandler(
  options: { url: string; method?: string; address?: string; feed?: HostFeed },
): Promise<FakeResponse> {
  const handler = createInvestHandler(DEFAULT_PREFS, undefined, {
    ...(options.feed === undefined ? {} : { feed: options.feed }),
  });
  const res = makeResponse();
  await handler({
    url: options.url,
    method: options.method ?? 'GET',
    socket: { remoteAddress: options.address ?? '127.0.0.1' },
  }, res);
  return res;
}

const BARS_PATH = `${ROUTE_PREFIX}/data/binance/bars?ticker=BTCUSDT&timeframe=60`;
const SYMBOLS_PATH = `${ROUTE_PREFIX}/data/binance/symbols`;

/** 一个既能回 K 线、也能回标的列表的真实 HostFeed(exchangeInfo 由 URL 区分)。 */
function feedWithSymbols(): { feed: HostFeed; calls: string[] } {
  const calls: string[] = [];
  const feed = createHostFeed({
    now: () => 1_700_000_000_000,
    venues: [...VENUES, TEST_VENUE],
    fetchJson: async (url) => {
      calls.push(url);
      if (url.endsWith('/exchangeInfo')) {
        return {
          status: 200,
          body: {
            symbols: [
              {
                symbol: 'BTCUSDT',
                status: 'TRADING',
                baseAsset: 'BTC',
                quoteAsset: 'USDT',
                filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.01' }],
              },
            ],
          },
        };
      }
      return { status: 200, body: [kline(1_600_000_000_000)] };
    },
  });
  return { feed, calls };
}

describe('handleBarsRoute:路径选择', () => {
  it('非 data 路径不接管', async () => {
    const { handled, res } = await bars({ url: '/health' }, realFeed().feed);
    expect(handled).toBe(false);
    expect(res.statusCode).toBe(0);
  });

  it('斜杠之后不是 bars 的 data 路径不接管', async () => {
    expect((await bars({ url: '/data/binance/klines?ticker=BTCUSDT&timeframe=60' }, realFeed().feed)).handled)
      .toBe(false);
    expect((await bars({ url: '/data/binance' }, realFeed().feed)).handled).toBe(false);
  });

  it('斜杠之后不是 bars/symbols 的 data 路径不接管', async () => {
    expect((await bars({ url: '/data/binance/symbols/extra' }, realFeed().feed)).handled).toBe(false);
    expect((await bars({ url: '/data/binance/exchangeInfo' }, realFeed().feed)).handled).toBe(false);
  });

  it('非 GET/HEAD 不接管,交给方法门回 405', async () => {
    expect((await bars({ url: BARS_PATH, method: 'POST' }, realFeed().feed)).handled).toBe(false);
  });

  it('带前缀与去前缀两种形态都接', async () => {
    const prefixed = await bars({ url: BARS_PATH }, realFeed().feed);
    expect(prefixed.handled).toBe(true);
    expect(prefixed.res.statusCode).toBe(200);
    const stripped = await bars({ url: BARS_PATH.slice(ROUTE_PREFIX.length) }, realFeed().feed);
    expect(stripped.handled).toBe(true);
    expect(stripped.res.statusCode).toBe(200);
  });
});

describe('handleBarsRoute:成功响应', () => {
  it('200 {bars, asOf},并禁缓存', async () => {
    const { handled, res } = await bars({ url: BARS_PATH }, realFeed().feed);
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.headers['cache-control']).toBe('no-store');
    const body = json(res);
    expect(body.asOf).toBe(1_700_000_000_000);
    expect(body.bars).toEqual([{ time: 1_600_000_000_000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 100 }]);
  });

  it('查询参数被解析成数字并交给 feed', async () => {
    const { feed, queries } = fakeFeed({ bars: [], asOf: 1 });
    await bars({
      url: '/data/binance/bars?ticker=BTCUSDT&timeframe=60&from=1000&to=2000&limit=50',
    }, feed);
    expect(queries).toEqual([{
      venue: 'binance',
      ticker: 'BTCUSDT',
      timeframe: '60',
      from: 1000,
      to: 2000,
      limit: 50,
    }]);
  });

  it('缺省的 from/to/limit 不写进 query,交给 feed 补默认值', async () => {
    const { feed, queries } = fakeFeed({ bars: [], asOf: 1 });
    await bars({ url: '/data/binance/bars?ticker=BTCUSDT&timeframe=60' }, feed);
    expect(queries).toEqual([{ venue: 'binance', ticker: 'BTCUSDT', timeframe: '60' }]);
  });

  it('observes the result without changing the response', async () => {
    const seen: Array<{ ticker: string; close: number }> = [];
    const { res } = await bars({ url: BARS_PATH }, realFeed().feed, (query, result) => {
      seen.push({ ticker: query.ticker, close: result.bars[0]?.close ?? 0 });
      throw new Error('observer failed');
    });
    expect(res.statusCode).toBe(200);
    expect(seen).toEqual([{ ticker: 'BTCUSDT', close: 1.5 }]);
  });

  it('GET /symbols:200 {symbols, asOf},同样禁缓存', async () => {
    const { handled, res } = await bars({ url: SYMBOLS_PATH }, feedWithSymbols().feed);
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    // `mintick` 只服务 `/symbol`,枚举响应里被剥掉(上千条时它是噪音)。
    expect(json(res)).toEqual({
      symbols: [{ ticker: 'BTCUSDT', description: 'BTC / USDT', type: 'crypto' }],
      asOf: 1_700_000_000_000,
      total: 1,
      offset: 0,
      limit: 500,
      nextOffset: null,
    });
  });

  it('GET /symbols 保留每行的市场键(多市场 venue 的目录不再丢轴)', async () => {
    const feed: HostFeed = {
      async bars() { throw new Error('不该读 K 线'); },
      async symbols() {
        return {
          symbols: [
            { ticker: 'linear-usdt:BTCUSDT', market: 'linear-usdt', description: 'BTC / USDT Perpetual', type: 'futures' },
          ],
          asOf: 1_700_000_000_000,
        };
      },
    };
    const { res } = await bars({ url: SYMBOLS_PATH }, feed);
    expect(res.statusCode).toBe(200);
    expect(json(res).symbols).toEqual([
      { ticker: 'linear-usdt:BTCUSDT', market: 'linear-usdt', description: 'BTC / USDT Perpetual', type: 'futures' },
    ]);
  });

  it('GET /symbols 分页:limit/offset/total/nextOffset', async () => {
    const feed: HostFeed = {
      async bars() { throw new Error('不该读 K 线'); },
      async symbols() {
        return {
          symbols: Array.from({ length: 7 }, (_, index) => ({ ticker: `T${String(index)}` })),
          asOf: 1_700_000_000_000,
        };
      },
    };
    const tickersOf = (page: Record<string, unknown>): unknown =>
      (page['symbols'] as Array<{ ticker: string }>).map((row) => row.ticker);
    const first = json((await bars({ url: `${SYMBOLS_PATH}?limit=3`, }, feed)).res);
    expect(first['total']).toBe(7);
    expect(first['offset']).toBe(0);
    expect(tickersOf(first)).toEqual(['T0', 'T1', 'T2']);
    expect(first['nextOffset']).toBe(3);
    const second = json((await bars({ url: `${SYMBOLS_PATH}?limit=3&offset=3` }, feed)).res);
    expect(tickersOf(second)).toEqual(['T3', 'T4', 'T5']);
    expect(second['nextOffset']).toBe(6);
    const tail = json((await bars({ url: `${SYMBOLS_PATH}?limit=3&offset=6` }, feed)).res);
    expect(tickersOf(tail)).toEqual(['T6']);
    expect(tail['nextOffset']).toBeNull();
  });

  it('GET /symbols 的 limit 与 offset 非法值走缺省/夹紧', async () => {
    const feed: HostFeed = {
      async bars() { throw new Error('不该读 K 线'); },
      async symbols() { return { symbols: [{ ticker: 'A' }], asOf: 1 }; },
    };
    expect(json((await bars({ url: `${SYMBOLS_PATH}?limit=99999` }, feed)).res)['limit']).toBe(2_000);
    expect((await bars({ url: `${SYMBOLS_PATH}?limit=abc` }, feed)).res.statusCode).toBe(400);
    expect(json((await bars({ url: `${SYMBOLS_PATH}?offset=-5` }, feed)).res)['offset']).toBe(0);
  });

  it('GET /symbol?ticker=:200 带最小价格变动', async () => {
    const { handled, res } = await bars({
      url: `${ROUTE_PREFIX}/data/binance/symbol?ticker=BTCUSDT`,
    }, feedWithSymbols().feed);
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(json(res)).toEqual({
      ticker: 'BTCUSDT',
      description: 'BTC / USDT',
      type: 'crypto',
      mintick: 0.01,
    });
  });

  it('GET /symbol 把 market 传给行情面(多市场 venue 的同名 ticker)', async () => {
    const seen: Array<{ venue: string; ticker: string; market?: string }> = [];
    const feed: HostFeed = {
      async bars() { throw new Error('不该读 K 线'); },
      async symbols() { return { symbols: [], asOf: 1 }; },
      async symbolInfo(venue, ticker, market) {
        seen.push({ venue, ticker, ...(market === undefined ? {} : { market }) });
        return { ticker, ...(market === undefined ? {} : { market }) };
      },
    };
    const { res } = await bars({
      url: `${ROUTE_PREFIX}/data/binance/symbol?ticker=BTCUSDT&market=spot`,
    }, feed);
    expect(res.statusCode).toBe(200);
    expect(seen).toEqual([{ venue: 'binance', ticker: 'BTCUSDT', market: 'spot' }]);
  });

  it('标的列表用紧凑 JSON(bars 仍保持可读的多行)', async () => {
    const { res } = await bars({ url: SYMBOLS_PATH }, feedWithSymbols().feed);
    expect(res.body).not.toContain('\n');
    const barsRes = (await bars({ url: BARS_PATH }, feedWithSymbols().feed)).res;
    expect(barsRes.body).toContain('\n');
  });

  it('ticker 与 venue 都做 URL 解码', async () => {
    const { feed, queries } = fakeFeed({ bars: [], asOf: 1 });
    await bars({ url: '/data/binance/bars?ticker=BTC%2FUSD&timeframe=60' }, feed);
    expect(queries[0]?.ticker).toBe('BTC/USD');
  });
});

describe('handleBarsRoute:失败映射', () => {
  it('未知 venue → 404 not-covered', async () => {
    const { handled, res } = await bars({
      url: '/data/kraken/bars?ticker=BTCUSDT&timeframe=60',
    }, realFeed().feed);
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(404);
    expect(json(res).code).toBe('not-covered');
    expect(typeof json(res).message).toBe('string');
  });

  it('venue 的 URL 编码非法 → 400 bad-args', async () => {
    const { handled, res } = await bars({
      url: '/data/%ZZ/bars?ticker=BTCUSDT&timeframe=60',
    }, realFeed().feed);
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(400);
    expect(json(res).code).toBe('bad-args');
  });

  it('/symbol 缺 ticker → 400;源不认识它 → 404;没有 symbolInfo 的实现 → 404', async () => {
    const noTicker = await bars({ url: `${ROUTE_PREFIX}/data/binance/symbol` }, feedWithSymbols().feed);
    expect(noTicker.res.statusCode).toBe(400);
    expect(json(noTicker.res).code).toBe('bad-args');

    const unknown = await bars({
      url: `${ROUTE_PREFIX}/data/binance/symbol?ticker=NOPE`,
    }, feedWithSymbols().feed);
    expect(unknown.res.statusCode).toBe(404);
    expect(json(unknown.res).code).toBe('not-covered');

    // 只有 bars/symbols 的宿主实现答不了元数据:同一个状态码,由引擎兜底。
    const bare: HostFeed = {
      bars: async () => ({ bars: [], asOf: 1 }),
      symbols: async () => ({ symbols: [], asOf: 1 }),
    };
    const unsupported = await bars({
      url: `${ROUTE_PREFIX}/data/binance/symbol?ticker=BTCUSDT`,
    }, bare);
    expect(unsupported.res.statusCode).toBe(404);
    expect(json(unsupported.res).code).toBe('not-covered');
  });

  it('标的列表不可枚举的源 → 404 not-covered', async () => {
    const feed: HostFeed = {
      bars: async () => ({ bars: [], asOf: 1 }),
      symbols: async () => { throw new FeedError('not-covered', '不提供标的列表'); },
    };
    const { res } = await bars({ url: SYMBOLS_PATH }, feed);
    expect(res.statusCode).toBe(404);
    expect(json(res).code).toBe('not-covered');
  });

  it('未知 venue 的标的列表 → 404 not-covered', async () => {
    const { res } = await bars({ url: `${ROUTE_PREFIX}/data/kraken/symbols` }, realFeed().feed);
    expect(res.statusCode).toBe(404);
    expect(json(res).code).toBe('not-covered');
  });

  it('不支持的周期 → 404 not-covered', async () => {
    const { res } = await bars({ url: '/data/binance/bars?ticker=BTCUSDT&timeframe=2' }, realFeed().feed);
    expect(res.statusCode).toBe(404);
    expect(json(res).code).toBe('not-covered');
  });

  it('Binance 400(未知标的)→ 404 not-covered', async () => {
    const { res } = await bars({ url: BARS_PATH }, realFeed({ status: 400 }).feed);
    expect(res.statusCode).toBe(404);
    expect(json(res).code).toBe('not-covered');
  });

  it('Coinbase 404(未知 product)→ 404 not-covered', async () => {
    const { res } = await bars({
      url: '/data/coinbase/bars?ticker=NOPE-USD&timeframe=60',
    }, realFeed({ status: 404 }).feed);
    expect(res.statusCode).toBe(404);
    expect(json(res).code).toBe('not-covered');
  });

  it('Binance 500 仍是 502 upstream-error', async () => {
    const { res } = await bars({ url: BARS_PATH }, realFeed({ status: 500 }).feed);
    expect(res.statusCode).toBe(502);
    expect(json(res).code).toBe('upstream-error');
  });

  it('缺 ticker / 空 ticker → 400 bad-args', async () => {
    for (const url of [
      '/data/binance/bars?timeframe=60',
      '/data/binance/bars?ticker=%20%20&timeframe=60',
    ]) {
      const { res } = await bars({ url }, realFeed().feed);
      expect(res.statusCode, url).toBe(400);
      expect(json(res).code).toBe('bad-args');
    }
  });

  it('缺 timeframe → 400 bad-args', async () => {
    const { res } = await bars({ url: '/data/binance/bars?ticker=BTCUSDT' }, realFeed().feed);
    expect(res.statusCode).toBe(400);
    expect(json(res).code).toBe('bad-args');
  });

  it('limit 必须是 1..5000 的整数', async () => {
    for (const limit of ['0', '6000', 'abc', '1.5', '']) {
      const { res } = await bars({
        url: `/data/binance/bars?ticker=BTCUSDT&timeframe=60&limit=${limit}`,
      }, realFeed().feed);
      expect(res.statusCode, limit).toBe(400);
      expect(json(res).code).toBe('bad-args');
    }
  });

  it('from 晚于 to → 400 bad-args,且不打上游', async () => {
    const { feed, calls } = realFeed();
    const { res } = await bars({
      url: '/data/binance/bars?ticker=BTCUSDT&timeframe=60&from=2000&to=1000',
    }, feed);
    expect(res.statusCode).toBe(400);
    expect(json(res).code).toBe('bad-args');
    expect(calls).toHaveLength(0);
  });

  it('from/to 不是有限数 → 400 bad-args', async () => {
    for (const suffix of ['from=abc', 'from=', 'to=NaN', 'to=Infinity']) {
      const { res } = await bars({
        url: `/data/binance/bars?ticker=BTCUSDT&timeframe=60&${suffix}`,
      }, realFeed().feed);
      expect(res.statusCode, suffix).toBe(400);
    }
  });

  it('feed 的 rate-limited → 429', async () => {
    const { feed } = fakeFeed(new FeedError('rate-limited', '太快了'));
    const { res } = await bars({ url: BARS_PATH }, feed);
    expect(res.statusCode).toBe(429);
    expect(json(res)).toEqual({ code: 'rate-limited', message: '太快了' });
  });

  it('feed 的 upstream-error → 502', async () => {
    const { feed } = fakeFeed(new FeedError('upstream-error', '上游挂了'));
    const { res } = await bars({ url: BARS_PATH }, feed);
    expect(res.statusCode).toBe(502);
    expect(json(res).code).toBe('upstream-error');
  });

  it('feed 的 bad-args → 400', async () => {
    const { feed } = fakeFeed(new FeedError('bad-args', '参数不对'));
    const { res } = await bars({ url: BARS_PATH }, feed);
    expect(res.statusCode).toBe(400);
    expect(json(res)).toEqual({ code: 'bad-args', message: '参数不对' });
  });

  it('feed 的 cancelled → 499（与 /router 的 cancelled 同码）', async () => {
    const { feed } = fakeFeed(new FeedError('cancelled', '请求被取消'));
    const { res } = await bars({ url: BARS_PATH }, feed);
    expect(res.statusCode).toBe(499);
    expect(json(res)).toEqual({ code: 'cancelled', message: '请求被取消' });
  });

  it('失败通过 noteError 计数：路由层挡下的参数错误也进 /health.errors', async () => {
    const codes: string[] = [];
    const noteError = (code: string): void => { codes.push(code); };

    await bars({ url: '/data/binance/bars?timeframe=60' }, realFeed().feed, undefined, noteError);
    await bars({ url: '/data/kraken/bars?ticker=BTCUSDT&timeframe=60' }, realFeed().feed, undefined, noteError);
    expect(codes).toEqual(['bad-args', 'not-covered']);

    // 成功不计数：错误计数只回答「失败了几次」。
    await bars({ url: BARS_PATH }, realFeed().feed, undefined, noteError);
    expect(codes).toEqual(['bad-args', 'not-covered']);
  });

  it('数据面已计过数的 FeedError（counted）不再重复加一', async () => {
    const codes: string[] = [];
    const counted = new FeedError('not-covered', '没有覆盖', { counted: true });
    const { res } = await bars({ url: BARS_PATH }, fakeFeed(counted).feed, undefined, (code) => { codes.push(code); });
    expect(res.statusCode).toBe(404);
    expect(codes).toEqual([]);
  });

  it('feed 抛出的非 FeedError → 502,不把内部细节吞掉', async () => {
    const { feed } = fakeFeed(new Error('boom'));
    const { res } = await bars({ url: BARS_PATH }, feed);
    expect(res.statusCode).toBe(502);
    expect(json(res).code).toBe('upstream-error');
    expect(String(json(res).message)).toContain('boom');
  });
});

describe('通过 createInvestHandler 的接线', () => {
  it('正常请求 200', async () => {
    const res = await throughHandler({ url: BARS_PATH, feed: realFeed().feed });
    expect(res.statusCode).toBe(200);
    expect(typeof json(res).asOf).toBe('number');
  });

  it('标的列表也走同一条前缀路由:200', async () => {
    const res = await throughHandler({ url: SYMBOLS_PATH, feed: feedWithSymbols().feed });
    expect(res.statusCode).toBe(200);
    expect(json(res).symbols).toEqual([{ ticker: 'BTCUSDT', description: 'BTC / USDT', type: 'crypto' }]);
  });

  it('本机门在数据路由之前:非本机 403,且不打 feed', async () => {
    const { feed, queries } = fakeFeed({ bars: [], asOf: 1 });
    const res = await throughHandler({ url: BARS_PATH, address: '10.0.0.5', feed });
    expect(res.statusCode).toBe(403);
    expect(queries).toHaveLength(0);
  });

  it('没有 feed 时 data 路径落到既有的 404,而不是崩', async () => {
    const res = await throughHandler({ url: BARS_PATH });
    expect(res.statusCode).toBe(404);
    expect((json(res).error as unknown as { code: string }).code).toBe('not-found');
  });

  it('POST 到 data 路径走既有的方法门 405', async () => {
    const res = await throughHandler({ url: BARS_PATH, method: 'POST', feed: realFeed().feed });
    expect(res.statusCode).toBe(405);
    expect((json(res).error as unknown as { code: string }).code).toBe('method-not-allowed');
  });

  it('非 data 路径在同一个 tick 内写响应(async 处理器不推迟一个微任务)', () => {
    const handler = createInvestHandler(DEFAULT_PREFS);
    const res = makeResponse();
    // 刻意不 await:只 await 的 `/data/` 分支不该让 `/health` 的响应晚一拍。
    void handler({ url: '/health', socket: { remoteAddress: '127.0.0.1' } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toBe('');
  });
});

describe('handleBarsRoute:calendar', () => {
  /** 一个只回固定窗口的 feed。 */
  function calendarFeed(windows: Array<[number, number]> = [[10, 20]]): HostFeed {
    return {
      async bars() { return { bars: [], asOf: 0 }; },
      async symbols() { return { symbols: [], asOf: 0 }; },
      async calendar() { return { windows }; },
    };
  }

  it('200 {windows}', async () => {
    const { handled, res } = await bars({
      url: '/data/binance/calendar?ticker=BTCUSDT&from=1&to=100',
    }, calendarFeed());
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(json(res)).toEqual({ windows: [[10, 20]] });
  });

  it('缺 ticker / from / to ⇒ 400', async () => {
    for (const url of [
      '/data/binance/calendar?from=1&to=100',
      '/data/binance/calendar?ticker=BTCUSDT&to=100',
      '/data/binance/calendar?ticker=BTCUSDT&from=1',
    ]) {
      const { res } = await bars({ url }, calendarFeed());
      expect(res.statusCode).toBe(400);
    }
  });

  it('from >= to 与非法 session ⇒ 400', async () => {
    expect((await bars({ url: '/data/binance/calendar?ticker=BTCUSDT&from=2&to=1' }, calendarFeed())).res.statusCode)
      .toBe(400);
    expect((await bars({ url: '/data/binance/calendar?ticker=BTCUSDT&from=1&to=2&session=foo' }, calendarFeed())).res.statusCode)
      .toBe(400);
  });

  it('feed 没有 calendar ⇒ 404；未知 venue ⇒ 404', async () => {
    const noCalendar = fakeFeed({ bars: [], asOf: 1 }).feed;
    expect((await bars({ url: '/data/binance/calendar?ticker=BTCUSDT&from=1&to=2' }, noCalendar)).res.statusCode)
      .toBe(404);
    expect((await bars({ url: '/data/nope/calendar?ticker=BTCUSDT&from=1&to=2' }, realFeed().feed)).res.statusCode)
      .toBe(404);
  });
});

describe('handleBarsRoute:bars 的 market', () => {
  it('?market= 进 FeedQuery（多市场 venue 的身份轴，不能丢）', async () => {
    const { feed, queries } = fakeFeed({ bars: [], asOf: 1 });
    await bars({
      url: '/data/binance/bars?ticker=BTCUSDT&timeframe=60&market=linear-usdt',
    }, feed);
    expect(queries[0]?.market).toBe('linear-usdt');
  });
});

describe('handleBarsRoute:bars 的 session', () => {
  it('session=extended 进 FeedQuery；非法值 400', async () => {
    const { feed, queries } = fakeFeed({ bars: [], asOf: 1 });
    await bars({
      url: '/data/binance/bars?ticker=BTCUSDT&timeframe=60&session=extended',
    }, feed);
    expect(queries[0]?.session).toBe('extended');
    const bad = await bars({
      url: '/data/binance/bars?ticker=BTCUSDT&timeframe=60&session=foo',
    }, fakeFeed({ bars: [], asOf: 1 }).feed);
    expect(bad.res.statusCode).toBe(400);
  });
});

describe('handleBarsRoute:批量 sparkline', () => {
  const PATH = '/data/binance/sparks?tickers=BTCUSDT,ETHUSDT&timeframe=60&limit=24';

  it('200 {series}：每个标的一段收盘价，写死复用期', async () => {
    const { feed, queries } = fakeFeed({
      bars: [{ time: 1, open: 1, high: 2, low: 1, close: 1.5 }],
      asOf: 1_700_000_000_000,
    });
    const { handled, res } = await bars({ url: PATH }, feed);
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(json(res)).toEqual({
      venue: 'binance',
      timeframe: '60',
      series: [
        { ticker: 'BTCUSDT', asOf: 1_700_000_000_000, stale: false, close: [1.5] },
        { ticker: 'ETHUSDT', asOf: 1_700_000_000_000, stale: false, close: [1.5] },
      ],
    });
    expect(queries).toEqual([
      { venue: 'binance', ticker: 'BTCUSDT', timeframe: '60', limit: 24, ttlMs: 300_000 },
      { venue: 'binance', ticker: 'ETHUSDT', timeframe: '60', limit: 24, ttlMs: 300_000 },
    ]);
  });

  it('单只失败只折成那一行的 code，不整批 500', async () => {
    const feed = {
      async bars(query: FeedQuery): Promise<FeedResult> {
        if (query.ticker === 'ETHUSDT') throw new FeedError('not-covered', '没有这只');
        return { bars: [{ time: 1, open: 1, high: 1, low: 1, close: 2 }], asOf: 1 };
      },
      async symbols() { throw new FeedError('not-covered', 'x'); },
    };
    const { res } = await bars({ url: PATH }, feed);
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({
      series: [
        { ticker: 'BTCUSDT', close: [2] },
        { ticker: 'ETHUSDT', code: 'not-covered' },
      ],
    });
  });

  it('tickers 去重、上限 50、缺参 400', async () => {
    const { feed, queries } = fakeFeed({ bars: [], asOf: 1 });
    await bars({ url: '/data/binance/sparks?tickers=BTCUSDT,BTCUSDT' }, feed);
    expect(queries).toHaveLength(1);
    const tooMany = Array.from({ length: 51 }, (_, index) => `T${String(index)}`).join(',');
    expect((await bars({ url: `/data/binance/sparks?tickers=${tooMany}` }, feed)).res.statusCode).toBe(400);
    expect((await bars({ url: '/data/binance/sparks' }, feed)).res.statusCode).toBe(400);
  });

  it('market 进 FeedQuery', async () => {
    const { feed, queries } = fakeFeed({ bars: [], asOf: 1 });
    await bars({ url: '/data/binance/sparks?tickers=BTCUSDT&market=linear-usdt' }, feed);
    expect(queries[0]?.market).toBe('linear-usdt');
  });
});
