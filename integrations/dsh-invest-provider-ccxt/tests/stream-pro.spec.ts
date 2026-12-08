/**
 * CCXT Pro K 线驱动：首帧、收盘判定、代理配置与退订。
 * 全部用注入的假 ccxt 客户端，不 import 真 ccxt、不碰网络。
 */

import { describe, expect, it, vi } from 'vitest';
import type { ConnectionInit, StreamSpec } from 'dsh-invest';
import {
  connectCcxtProBalance, connectCcxtProBars, connectCcxtProBidsAsks, connectCcxtProFundingRate,
  connectCcxtProLiquidations, connectCcxtProMarkPrice, connectCcxtProMyTrades,
  connectCcxtProOrderBook, connectCcxtProOrders, connectCcxtProPositions, connectCcxtProTicker, connectCcxtProTrades,
} from '../src/host/stream-pro.ts';
import type { CcxtExchangeLike } from '../src/host/venue.ts';

const spec: StreamSpec = {
  key: 'k1',
  series: { venue: 'ccxt.okx', family: 'spot', symbol: 'BTC/USDT', timeframe: '1m' },
  channel: 'bars',
};

function init(proxyUrl?: string): ConnectionInit {
  return {
    connKey: 'ccxt.okx#BTC/USDT#1m',
    venue: 'ccxt.okx',
    specs: [spec],
    port: { fetchJson: async () => ({ status: 200, body: {} }) },
    signal: new AbortController().signal,
    ...(proxyUrl === undefined ? {} : { proxyUrl }),
  };
}

const row = (time: number, close: number): unknown[] => [time, 1, 2, 0.5, close, 10];

async function nextFrame(iterator: AsyncIterator<unknown>, timeoutMs = 200): Promise<unknown> {
  const result = await Promise.race([
    iterator.next(),
    new Promise<never>((_resolve, reject) => {
      setTimeout(() => { reject(new Error('等待 K 线帧超时')); }, timeoutMs);
    }),
  ]);
  return result.value;
}

describe('connectCcxtProBars', () => {
  it('首帧与后续帧；出现更晚一根时把上一根标成 closed', async () => {
    let resolveSecond: ((rows: readonly unknown[][]) => void) | undefined;
    const unwatch = vi.fn(async () => {});
    let calls = 0;
    const exchange: CcxtExchangeLike = {
      async fetchOHLCV() { return []; },
      has: { watchOHLCV: true },
      watchOHLCV: vi.fn(() => {
        calls += 1;
        if (calls === 1) return Promise.resolve([row(1_700_000_000_000, 100)]);
        return new Promise<readonly unknown[][]>((resolve) => { resolveSecond = resolve; });
      }),
      unwatchOHLCV: unwatch,
    };
    const load = vi.fn(async () => exchange);
    const driver = await connectCcxtProBars((tf) => tf, load)(init());
    const iterator = driver.frames[Symbol.asyncIterator]();

    expect(await nextFrame(iterator)).toMatchObject({
      kind: 'frame', key: 'k1', payload: { time: 1_700_000_000_000, close: 100 },
    });
    await vi.waitFor(() => expect(resolveSecond).toBeDefined());
    resolveSecond!([row(1_700_000_060_000, 101)]);
    // 先补上一根的收盘帧，再给新一根。
    expect(await nextFrame(iterator)).toMatchObject({
      kind: 'frame', key: 'k1', closed: true, payload: { time: 1_700_000_000_000, close: 100 },
    });
    expect(await nextFrame(iterator)).toMatchObject({
      kind: 'frame', key: 'k1', payload: { time: 1_700_000_060_000, close: 101 },
    });

    await driver.close();
    expect(unwatch).toHaveBeenCalledWith('BTC/USDT', '1m');
  });

  it('ticker：把 ccxt 报价折成 StreamTicker', async () => {
    const exchange: CcxtExchangeLike = {
      async fetchOHLCV() { return []; },
      has: { watchTicker: true },
      watchTicker: async () => ({
        last: 100, bid: 99, ask: 101, open: 97, high: 102, low: 96, previousClose: 98.5,
        percentage: 1.5, baseVolume: 10, quoteVolume: 1000, timestamp: 1_700_000_000_000,
      }),
      unwatchTicker: vi.fn(async () => {}),
    };
    const driver = await connectCcxtProTicker(async () => exchange)(init());
    const iterator = driver.frames[Symbol.asyncIterator]();
    expect(await nextFrame(iterator)).toEqual({
      kind: 'frame',
      key: 'k1',
      payload: {
        last: 100, bid: 99, ask: 101, open: 97, high: 102, low: 96, prevClose: 98.5,
        changePct: 1.5, baseVolume: 10, quoteVolume: 1000, timestamp: 1_700_000_000_000,
      },
    });
    await driver.close();
  });

  it('trades：一批多笔逐笔发；重复的 id 不再发', async () => {
    let resolveSecond: ((rows: readonly unknown[]) => void) | undefined;
    let calls = 0;
    const first = [
      { id: 't1', price: 100, amount: 1, side: 'buy', timestamp: 1 },
      { id: 't2', price: 101, amount: 2, side: 'sell', timestamp: 2 },
    ];
    const exchange: CcxtExchangeLike = {
      async fetchOHLCV() { return []; },
      has: { watchTrades: true },
      watchTrades: vi.fn(() => {
        calls += 1;
        if (calls === 1) return Promise.resolve(first);
        return new Promise<readonly unknown[]>((resolve) => { resolveSecond = resolve; });
      }),
    };
    const driver = await connectCcxtProTrades(async () => exchange)(init());
    const iterator = driver.frames[Symbol.asyncIterator]();
    expect(await nextFrame(iterator)).toMatchObject({ kind: 'frame', key: 'k1', payload: { id: 't1', price: 100, amount: 1, side: 'buy' } });
    expect(await nextFrame(iterator)).toMatchObject({ kind: 'frame', key: 'k1', payload: { id: 't2', price: 101, amount: 2, side: 'sell' } });
    await vi.waitFor(() => expect(resolveSecond).toBeDefined());
    resolveSecond!([...first, { id: 't3', price: 102, amount: 3, side: 'buy', timestamp: 3 }]);
    expect(await nextFrame(iterator)).toMatchObject({ kind: 'frame', key: 'k1', payload: { id: 't3', price: 102, amount: 3 } });
    await driver.close();
  });

  it('orderbook：watchOrderBook 的档位折成 DepthSnapshot，按 depth 截断', async () => {
    const exchange: CcxtExchangeLike = {
      async fetchOHLCV() { return []; },
      has: { watchOrderBook: true },
      watchOrderBook: async () => ({
        bids: [[100, 1], [99, 2], [98, 3]],
        asks: [[101, 1], [102, 2], [103, 3]],
        timestamp: 1_700_000_000_000,
      }),
      unwatchOrderBook: vi.fn(async () => {}),
    };
    const bookSpec = { ...spec, channel: 'orderbook' as const, depth: 2 };
    const driver = await connectCcxtProOrderBook(async () => exchange)({ ...init(), specs: [bookSpec] });
    const frame = await nextFrame(driver.frames[Symbol.asyncIterator]()) as { payload: unknown };
    expect(frame.payload).toEqual({
      bids: [{ price: 100, volume: 1 }, { price: 99, volume: 2 }],
      asks: [{ price: 101, volume: 1 }, { price: 102, volume: 2 }],
      asOf: 1_700_000_000_000,
    });
    await driver.close();
  });

  it('markPrice / fundingRate / bidsAsks / liquidations 映射到各自的 payload', async () => {
    const exchange: CcxtExchangeLike = {
      async fetchOHLCV() { return []; },
      has: { watchMarkPrice: true, watchFundingRate: true, watchBidsAsks: true, watchLiquidations: true },
      watchMarkPrice: async () => ({ markPrice: 100, indexPrice: 99, timestamp: 1 }),
      watchFundingRate: async () => ({ fundingRate: 0.0001, nextFundingTimestamp: 2, timestamp: 1 }),
      watchBidsAsks: async () => ({ 'BTC/USDT': { bid: 99, bidVolume: 1, ask: 101, askVolume: 2, timestamp: 3 } }),
      watchLiquidations: async () => [{ id: 'l1', symbol: 'ETH/USDT', side: 'long', price: 50, amount: 2, timestamp: 4 }],
    };
    const load = async () => exchange;

    const mark = await connectCcxtProMarkPrice(load)(init());
    expect(await nextFrame(mark.frames[Symbol.asyncIterator]())).toEqual({
      kind: 'frame', key: 'k1', payload: { markPrice: 100, indexPrice: 99, timestamp: 1 },
    });
    await mark.close();

    const funding = await connectCcxtProFundingRate(load)(init());
    expect(await nextFrame(funding.frames[Symbol.asyncIterator]())).toEqual({
      kind: 'frame', key: 'k1', payload: { fundingRate: 0.0001, nextFundingTime: 2, timestamp: 1 },
    });
    await funding.close();

    const bids = await connectCcxtProBidsAsks(load)(init());
    expect(await nextFrame(bids.frames[Symbol.asyncIterator]())).toEqual({
      kind: 'frame', key: 'k1', payload: { bid: 99, bidVolume: 1, ask: 101, askVolume: 2, timestamp: 3 },
    });
    await bids.close();

    const liq = await connectCcxtProLiquidations(load)(init());
    expect(await nextFrame(liq.frames[Symbol.asyncIterator]())).toEqual({
      kind: 'frame', key: 'k1', payload: { id: 'l1', symbol: 'ETH/USDT', side: 'sell', price: 50, amount: 2, timestamp: 4 },
    });
    await liq.close();
  });

  it('私有流：凭据进 ccxt 配置，余额/订单/持仓/成交各自映射', async () => {
    const exchange: CcxtExchangeLike = {
      async fetchOHLCV() { return []; },
      has: { watchBalance: true, watchOrders: true, watchPositions: true, watchMyTrades: true },
      watchBalance: async () => ({ free: { USDT: 10 }, used: { USDT: 2 }, total: { USDT: 12 }, timestamp: 1 }),
      watchOrders: async () => [{ id: 'o1', symbol: 'BTC/USDT', side: 'buy', type: 'limit', price: 100, amount: 2, filled: 1, remaining: 1, status: 'open', timestamp: 2 }],
      watchPositions: async () => [{ symbol: 'BTC/USDT', side: 'long', contracts: 1, entryPrice: 100, markPrice: 101, unrealizedPnl: 1, leverage: 5, timestamp: 3 }],
      watchMyTrades: async () => [{ id: 't1', orderId: 'o1', symbol: 'BTC/USDT', side: 'buy', price: 100, amount: 1, fee: { cost: 0.1 }, timestamp: 4 }],
    };
    const load = vi.fn(async (_exchange: string, _fetch: unknown, config?: Readonly<Record<string, unknown>>) => {
      expect(config).toMatchObject({ apiKey: 'key', secret: 'secret', credentialRef: 'conn-1' });
      return exchange;
    });
    const auth = async () => ({ apiKey: 'key', secret: 'secret' });
    const spec = { ...init().specs[0]!, credentialRef: 'conn-1' };
    const base = { ...init(), specs: [spec] };

    const balance = await connectCcxtProBalance(auth, load)(base);
    expect(await nextFrame(balance.frames[Symbol.asyncIterator]())).toMatchObject({
      payload: { total: { USDT: 12 }, free: { USDT: 10 }, used: { USDT: 2 }, timestamp: 1 },
    });
    await balance.close();

    const orders = await connectCcxtProOrders(auth, load)(base);
    expect(await nextFrame(orders.frames[Symbol.asyncIterator]())).toMatchObject({
      payload: { id: 'o1', symbol: 'BTC/USDT', side: 'buy', status: 'open', price: 100, amount: 2 },
    });
    await orders.close();

    const positions = await connectCcxtProPositions(auth, load)(base);
    expect(await nextFrame(positions.frames[Symbol.asyncIterator]())).toMatchObject({
      payload: { symbol: 'BTC/USDT', side: 'long', contracts: 1, markPrice: 101, leverage: 5 },
    });
    await positions.close();

    const trades = await connectCcxtProMyTrades(auth, load)(base);
    expect(await nextFrame(trades.frames[Symbol.asyncIterator]())).toMatchObject({
      payload: { id: 't1', orderId: 'o1', symbol: 'BTC/USDT', price: 100, amount: 1, fee: 0.1 },
    });
    await trades.close();
  });

  it('代理 URL 以 wsProxy 传给 ccxt；没有代理时不传', async () => {
    const exchange: CcxtExchangeLike = {
      async fetchOHLCV() { return []; },
      has: { watchOHLCV: true },
      watchOHLCV: async () => [row(1, 1)],
    };
    const load = vi.fn(async (_exchange: string, _fetch: unknown, _config?: Readonly<Record<string, unknown>>) => exchange);
    const connect = connectCcxtProBars((tf) => tf, load);
    await (await connect(init('http://127.0.0.1:7890'))).close();
    expect(load.mock.calls.at(-1)?.[2]).toEqual({ wsProxy: 'http://127.0.0.1:7890' });

    await (await connect(init())).close();
    expect(load.mock.calls.at(-1)?.[2]).toEqual({});
  });

  it('首帧 watchOHLCV 失败时 connect 直接拒绝，让调用方回退轮询', async () => {
    const exchange: CcxtExchangeLike = {
      async fetchOHLCV() { return []; },
      has: { watchOHLCV: true },
      watchOHLCV: async () => { throw new Error('no websocket'); },
    };
    const driver = await connectCcxtProBars((tf) => tf, async () => exchange)(init());
    await expect(driver.ready).rejects.toThrow('no websocket');
    await driver.close();
  });
});

it('私有流沙盒开关失败时不认证、不订阅', async () => {
  const watchBalance = vi.fn();
  const close = vi.fn();
  const connect = connectCcxtProBalance(async () => ({ apiKey: 'fixture' }), async () => ({
    has: { watchBalance: true }, fetchOHLCV: async () => [], watchBalance, close,
    setSandboxMode() { throw new Error('fixture'); },
  }));
  await expect(connect({ ...init(), specs: [{ ...spec, channel: 'balance', credentialRef: 'testnet:conn' }] }))
    .rejects.toThrow('ccxt-sandbox-unavailable');
  expect(watchBalance).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});
