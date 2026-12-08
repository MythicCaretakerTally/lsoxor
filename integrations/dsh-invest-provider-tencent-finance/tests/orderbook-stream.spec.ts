// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createTencentOrderBookStream } from '../src/host/orderbook-stream.ts';
import type { ConnectionInit, DetailPorts, DetailResult, DepthSnapshot, StreamSpec, StreamTicker, StreamTrade } from 'dsh-invest';
import type { TencentTick, TencentTickReader } from '../src/host/ticks.ts';

function spec(channel: 'ticker' | 'orderbook' | 'trades'): StreamSpec {
  return {
    key: `tencent\u0000tencent\u0000stock\u0000600519\u00001m\u0000${channel}`,
    series: { venue: 'tencent', family: 'stock', symbol: '600519', timeframe: '1m' },
    channel,
    session: 'regular',
    workspace: '/ws',
  } as StreamSpec;
}

function init(specs: readonly StreamSpec[]): ConnectionInit {
  return {
    connKey: `tencent#${specs[0]!.channel}#600519`,
    venue: 'tencent',
    specs,
    port: { fetchJson: vi.fn() } as unknown as ConnectionInit['port'],
    signal: new AbortController().signal,
  };
}

const snapshot: DepthSnapshot = {
  last: 1469,
  prevClose: 1474.84,
  open: 1470,
  high: 1473,
  low: 1456,
  changePct: -0.4,
  bids: [{ price: 1468.99, volume: 200 }],
  asks: [{ price: 1469.01, volume: 300 }],
  asOf: 1,
};

const quote: StreamTicker = {
  last: 1469,
  bid: 1468.99,
  ask: 1469.01,
  open: 1470,
  high: 1473,
  low: 1456,
  prevClose: 1474.84,
  changePct: -0.4,
  baseVolume: 3_240_800,
  quoteVolume: 4_747_727_455,
  // 用真实时刻：轮询按「报价时间落后 5 分钟」降频，写死一个小数字会被当成停牌。
  timestamp: Date.now(),
};

const book = (): Promise<DetailResult<DepthSnapshot>> => Promise.resolve({ ok: true, data: snapshot, asOf: 1 });

function provider(overrides: Partial<{ depth: () => Promise<DetailResult<DepthSnapshot>>; ticker: () => Promise<DetailResult<StreamTicker>> }> = {}) {
  return {
    accepts: () => true,
    depth: overrides.depth ?? book,
    ticker: overrides.ticker ?? (() => Promise.resolve<DetailResult<StreamTicker>>({ ok: true, data: quote, asOf: 1 })),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('tencent 行情 stream', () => {
  test('ticker 与 orderbook 各一条连接：caps 同时声明，connKey 含通道', () => {
    const facet = createTencentOrderBookStream({ provider: provider() });
    expect(facet.caps.channels).toEqual(['ticker', 'orderbook', 'trades']);
    expect(facet.caps.connKey(spec('ticker'))).toBe('tencent#ticker#600519');
    expect(facet.caps.connKey(spec('orderbook'))).toBe('tencent#orderbook#600519');
    expect(facet.caps.connKey(spec('trades'))).toBe('tencent#trades#600519');
  });

  test('ticker 连接只读报价，orderbook 连接只读五档', async () => {
    const depth = vi.fn(book);
    const ticker = vi.fn(provider().ticker);
    const facet = createTencentOrderBookStream({ provider: { accepts: () => true, depth, ticker } });

    const tickerDriver = await facet.connect(init([spec('ticker')]));
    const tickerFrame = await tickerDriver.frames[Symbol.asyncIterator]().next();
    expect(tickerFrame.value).toMatchObject({ kind: 'frame', key: spec('ticker').key, payload: quote });
    expect(ticker).toHaveBeenCalledTimes(1);
    expect(depth).not.toHaveBeenCalled();
    await tickerDriver.close();

    const bookDriver = await facet.connect(init([spec('orderbook')]));
    const bookFrame = await bookDriver.frames[Symbol.asyncIterator]().next();
    expect(bookFrame.value).toMatchObject({ kind: 'frame', key: spec('orderbook').key, payload: snapshot });
    expect(depth).toHaveBeenCalledTimes(1);
    await bookDriver.close();
  });

  test('ticker 5s、盘口 3s', async () => {
    vi.useFakeTimers();
    const ticker = vi.fn(provider().ticker);
    const tickerFacet = createTencentOrderBookStream({ provider: { accepts: () => true, depth: book, ticker } });
    const tickerDriver = await tickerFacet.connect(init([spec('ticker')]));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(ticker).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(ticker).toHaveBeenCalledTimes(2);
    await tickerDriver.close();

    const depth = vi.fn(book);
    const bookFacet = createTencentOrderBookStream({ provider: { accepts: () => true, depth, ticker } });
    const bookDriver = await bookFacet.connect(init([spec('orderbook')]));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(depth).toHaveBeenCalledTimes(2);
    await bookDriver.close();
  });

  test('盘口说休市时降到 60s，开盘后恢复', async () => {
    vi.useFakeTimers();
    let closed = true;
    const depth = vi.fn(async (): Promise<DetailResult<DepthSnapshot>> => ({
      ok: true,
      data: closed ? { ...snapshot, marketClosed: true } : snapshot,
      asOf: 1,
    }));
    const facet = createTencentOrderBookStream({ provider: { accepts: () => true, depth, ticker: provider().ticker } });
    const driver = await facet.connect(init([spec('orderbook')]));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(depth).toHaveBeenCalledTimes(1);

    closed = false;
    await vi.advanceTimersByTimeAsync(57_000);
    expect(depth).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(depth).toHaveBeenCalledTimes(3);
    await driver.close();
  });

  test('ticker 的报价时间不再前进时也降到 60s', async () => {
    vi.useFakeTimers();
    let stale = false;
    const ticker = vi.fn(async (): Promise<DetailResult<StreamTicker>> => ({
      ok: true,
      data: { ...quote, timestamp: stale ? Date.now() - 600_000 : Date.now() },
      asOf: 1,
    }));
    const facet = createTencentOrderBookStream({ provider: { accepts: () => true, depth: book, ticker } });
    const driver = await facet.connect(init([spec('ticker')]));
    stale = true;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ticker).toHaveBeenCalledTimes(2);

    // 第二枪的报价时间停在 10 分钟前，节奏降到 60s。
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ticker).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(55_000);
    expect(ticker).toHaveBeenCalledTimes(3);
    await driver.close();
  });

  test('增量 subscribe 会补出该通道的帧，unsubscribe 后退订', async () => {
    const facet = createTencentOrderBookStream({ provider: provider() });
    const driver = await facet.connect(init([spec('ticker')]));
    const iterator = driver.frames[Symbol.asyncIterator]();
    expect((await iterator.next()).value).toMatchObject({ key: spec('ticker').key });

    driver.subscribe?.(spec('orderbook'));
    let bookFrame: unknown;
    for (let guard = 0; guard < 4 && bookFrame === undefined; guard += 1) {
      const frame = (await iterator.next()).value as { key?: string } | undefined;
      if (frame?.key === spec('orderbook').key) bookFrame = frame;
    }
    expect(bookFrame).toMatchObject({ kind: 'frame', key: spec('orderbook').key, payload: snapshot });

    driver.unsubscribe?.(spec('orderbook'));
    driver.unsubscribe?.(spec('ticker'));
    await driver.close();
  });

  test('不接受该标的时 connect 以 not-covered 失败', async () => {
    const facet = createTencentOrderBookStream({ provider: { ...provider(), accepts: () => false } });
    await expect(facet.connect(init([spec('ticker')]))).rejects.toMatchObject({ code: 'not-covered' });
  });
});

/** 固定交易日的报价：逐笔的日期来自快照，不能来自本地时钟。 */
const TRADE_DAY = '2026-11-26';
const tradeQuote: StreamTicker = {
  last: 1469,
  timestamp: Date.parse(`${TRADE_DAY}T15:00:00+08:00`),
};

function tick(seq: number, clock: string, volume = 3): TencentTick {
  return {
    seq,
    clock,
    price: 1465.1,
    change: 0,
    volume,
    amount: volume * 100 * 1465.1,
    side: seq % 2 === 0 ? 'buy' : 'sell',
  };
}

/** 09:30:00 起算的钟点；换日那一页从 09:25:00 起，和真实开盘一致。 */
function clockAt(base: number, offset: number): string {
  const total = base + offset;
  const part = (value: number): string => String(value).padStart(2, '0');
  return `${part(Math.floor(total / 3600))}:${part(Math.floor((total % 3600) / 60))}:${part(total % 60)}`;
}

const DAY1_BASE = 9 * 3600 + 30 * 60;
const DAY2_BASE = 9 * 3600 + 25 * 60;

/** 上游单批上限。 */
const BATCH = 100;

/**
 * 造一个逐笔替身：持有「当日全部成交」，`readLatest` 给最后 100 笔，
 * `readBefore` 给序号不超过游标的最后 100 笔 —— 与 `getMingxiV2` 一致。
 */
function tickServer(day: string, ticks: TencentTick[]): TencentTickReader & {
  day: string;
  ticks: TencentTick[];
  readonly readLatest: ReturnType<typeof vi.fn>;
  readonly readBefore: ReturnType<typeof vi.fn>;
} {
  const server = {
    day,
    ticks,
    readLatest: vi.fn(async () => ({ day: server.day, ticks: server.ticks.slice(-BATCH) })),
    readBefore: vi.fn(async (_ports: DetailPorts, _symbol: string, cursor: number) => {
      const older = server.ticks.filter((one) => one.seq <= cursor).slice(-BATCH);
      return older.length === 0 ? undefined : { day: server.day, ticks: older };
    }),
  };
  return server;
}

/** 收前 n 条帧。 */
async function drain(iterator: AsyncIterator<unknown>, n: number): Promise<Array<{ key?: string; payload?: StreamTrade }>> {
  const frames: Array<{ key?: string; payload?: StreamTrade }> = [];
  for (let index = 0; index < n; index += 1) {
    const next = await iterator.next();
    if (next.done === true) break;
    frames.push(next.value as { key?: string; payload?: StreamTrade });
  }
  return frames;
}

describe('tencent 逐笔 stream', () => {
  test('冷启动只回填最新 60 笔：交易日取自上游，量按手折成股', async () => {
    const server = tickServer(TRADE_DAY, Array.from({ length: 120 }, (_, index) => tick(index, clockAt(DAY1_BASE, index))));
    const facet = createTencentOrderBookStream({
      provider: { accepts: () => true, depth: book, ticker: async () => ({ ok: true, data: tradeQuote, asOf: 1 }) },
      ticks: server,
    });
    const driver = await facet.connect(init([spec('trades')]));
    const frames = await drain(driver.frames[Symbol.asyncIterator](), 60);

    expect(frames).toHaveLength(60);
    // 120 笔里只发最后 60 笔（seq 60..119）。
    expect(frames[0]!.payload).toMatchObject({ id: '09:31:00-60', price: 1465.1, amount: 300, side: 'buy' });
    expect(frames[59]!.payload).toMatchObject({ id: '09:31:59-119' });
    expect(frames[0]!.payload?.timestamp).toBe(Date.parse(`${TRADE_DAY}T09:31:00+08:00`));
    expect(frames[0]!.key).toBe(spec('trades').key);
    await driver.close();
  });

  test('稳态只发上一笔之后的那些，不重复发整批', async () => {
    vi.useFakeTimers();
    const all = Array.from({ length: 70 }, (_, index) => tick(index, clockAt(DAY1_BASE, index)));
    const server = tickServer(TRADE_DAY, all);
    const facet = createTencentOrderBookStream({
      provider: { accepts: () => true, depth: book, ticker: async () => ({ ok: true, data: tradeQuote, asOf: 1 }) },
      ticks: server,
    });
    const driver = await facet.connect(init([spec('trades')]));
    const iterator = driver.frames[Symbol.asyncIterator]();
    expect(await drain(iterator, 60)).toHaveLength(60);

    server.ticks.push(tick(70, clockAt(DAY1_BASE, 70)), tick(71, clockAt(DAY1_BASE, 71)));
    await vi.advanceTimersByTimeAsync(3_000);
    const fresh = await drain(iterator, 2);
    expect(fresh.map((one) => one.payload?.id)).toEqual(['09:31:10-70', '09:31:11-71']);
    await driver.close();
  });

  test('两批之间超过 100 笔时往前翻，接回上一笔再发新的', async () => {
    vi.useFakeTimers();
    const all = Array.from({ length: 90 }, (_, index) => tick(index, clockAt(DAY1_BASE, index)));
    const server = tickServer(TRADE_DAY, all);
    const facet = createTencentOrderBookStream({
      provider: { accepts: () => true, depth: book, ticker: async () => ({ ok: true, data: tradeQuote, asOf: 1 }) },
      ticks: server,
    });
    const driver = await facet.connect(init([spec('trades')]));
    const iterator = driver.frames[Symbol.asyncIterator]();
    expect(await drain(iterator, 60)).toHaveLength(60);

    for (let index = 90; index < 190; index += 1) server.ticks.push(tick(index, clockAt(DAY1_BASE, index)));
    await vi.advanceTimersByTimeAsync(3_000);
    const fresh = await drain(iterator, 100);
    expect(fresh[0]!.payload?.id).toBe('09:31:30-90');
    expect(fresh[99]!.payload?.id).toBe('09:33:09-189');
    expect(server.readBefore).toHaveBeenCalled();
    await driver.close();
  });

  test('逐笔翻页也接不上时，先通告缺口再发新成交', async () => {
    vi.useFakeTimers();
    const server = tickServer(TRADE_DAY, [tick(0, clockAt(DAY1_BASE, 0))]);
    const facet = createTencentOrderBookStream({
      provider: { accepts: () => true, depth: book, ticker: async () => ({ ok: true, data: tradeQuote, asOf: 1 }) },
      ticks: server, warn: () => {},
    });
    const driver = await facet.connect(init([spec('trades')]));
    const iterator = driver.frames[Symbol.asyncIterator]();
    await iterator.next();
    server.ticks = [tick(500, clockAt(DAY1_BASE, 500))];
    await vi.advanceTimersByTimeAsync(3000);
    expect((await iterator.next()).value).toEqual({ kind: 'status', state: 'retrying' });
    expect((await iterator.next()).value).toEqual({ kind: 'status', state: 'live' });
    expect((await iterator.next()).value).toMatchObject({ kind: 'frame', payload: { id: '09:38:20-500' } });
    await driver.close();
  });

  test('当日还没有成交时连接照样成立，不发帧、也不报不覆盖', async () => {
    const facet = createTencentOrderBookStream({
      provider: { accepts: () => true, depth: book, ticker: async () => ({ ok: true, data: tradeQuote, asOf: 1 }) },
      ticks: tickServer(TRADE_DAY, []),
    });
    const driver = await facet.connect(init([spec('trades')]));
    const iterator = driver.frames[Symbol.asyncIterator]();
    const pending = iterator.next();
    const raced = await Promise.race([pending.then(() => 'frame'), Promise.resolve('none')]);
    expect(raced).toBe('none');
    await driver.close();
  });

  test('逐笔读失败时发一条 retrying，不把连接整条掐掉', async () => {
    const failing = {
      readLatest: vi.fn(async () => { throw new Error('腾讯逐笔返回 HTTP 500'); }),
      readBefore: vi.fn(async () => undefined),
    };
    const facet = createTencentOrderBookStream({
      provider: { accepts: () => true, depth: book, ticker: async () => ({ ok: true, data: tradeQuote, asOf: 1 }) },
      ticks: failing,
    });
    const driver = await facet.connect(init([spec('trades')]));
    const first = await driver.frames[Symbol.asyncIterator]().next();
    expect(first.value).toMatchObject({ kind: 'status', state: 'retrying' });
    await driver.close();
  });

  test('换日后按新一天的交易日重发最新一屏', async () => {
    vi.useFakeTimers();
    const server = tickServer(TRADE_DAY, Array.from({ length: 70 }, (_, index) => tick(index, clockAt(DAY1_BASE, index))));
    const facet = createTencentOrderBookStream({
      provider: { accepts: () => true, depth: book, ticker: async () => ({ ok: true, data: tradeQuote, asOf: 1 }) },
      ticks: server,
    });
    const driver = await facet.connect(init([spec('trades')]));
    const iterator = driver.frames[Symbol.asyncIterator]();
    await drain(iterator, 60);

    // 新的一天：交易日与序号都从 0 重来，钟点从 09:25 起。
    server.day = '2026-11-27';
    server.ticks = Array.from({ length: 70 }, (_, index) => tick(index, clockAt(DAY2_BASE, index)));
    await vi.advanceTimersByTimeAsync(3_000);
    const frames = await drain(iterator, 60);
    expect(frames).toHaveLength(60);
    expect(frames[0]!.payload?.timestamp).toBe(Date.parse('2026-11-27T09:25:10+08:00'));
    await driver.close();
  });
});
