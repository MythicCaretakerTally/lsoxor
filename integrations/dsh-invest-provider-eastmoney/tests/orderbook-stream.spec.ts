// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test, vi } from 'vitest';
import { createEastmoneyOrderBookStream } from '../src/host/orderbook-stream.ts';
import type { ConnectionInit, DetailResult, DepthSnapshot, StreamSpec, StreamTicker } from 'dsh-invest';

function spec(channel: 'ticker' | 'orderbook', ticker = '600519'): StreamSpec {
  return {
    key: `eastmoney.sh.stock\u0000eastmoney.sh.stock\u0000stock\u0000${ticker}\u00001m\u0000${channel}`,
    series: { venue: 'eastmoney.sh.stock', family: 'stock', symbol: ticker, timeframe: '1m' },
    channel,
    session: 'regular',
    workspace: '/ws',
  } as StreamSpec;
}

function init(specs: readonly StreamSpec[]): ConnectionInit {
  return {
    connKey: 'eastmoney.sh.stock#ticker#600519',
    venue: 'eastmoney.sh.stock',
    specs,
    port: { fetchJson: vi.fn() } as unknown as ConnectionInit['port'],
    signal: new AbortController().signal,
  };
}

const snapshot: DepthSnapshot = { bids: [{ price: 1, volume: 2 }], asks: [{ price: 3, volume: 4 }], asOf: 1 };
const ticker: StreamTicker = { last: 1469, bid: 1468.99, ask: 1469.01, prevClose: 1474.84, timestamp: 1 };

const book = (): Promise<DetailResult<DepthSnapshot>> => Promise.resolve({ ok: true, data: snapshot, asOf: 1 });
const quote = (): Promise<DetailResult<StreamTicker>> => Promise.resolve({ ok: true, data: ticker, asOf: 1 });

const provider = {
  accepts: () => true,
  depth: book,
  ticker: quote,
};

describe('eastmoney 行情 stream', () => {
  test('caps 同时声明 ticker/orderbook，两路按通道分开 connKey', () => {
    const facet = createEastmoneyOrderBookStream({ provider });
    expect(facet.caps.channels).toEqual(['ticker', 'orderbook']);
    expect(facet.caps.connKey(spec('ticker'))).toBe('eastmoney.sh.stock#ticker#600519');
    expect(facet.caps.connKey(spec('orderbook'))).toBe('eastmoney.sh.stock#orderbook#600519');
  });

  test('ticker 连接读报价、orderbook 连接读五档', async () => {
    const depth = vi.fn(book);
    const tick = vi.fn(quote);
    const facet = createEastmoneyOrderBookStream({ provider: { accepts: () => true, depth, ticker: tick } });

    const tickerDriver = await facet.connect(init([spec('ticker')]));
    const tickerFrame = await tickerDriver.frames[Symbol.asyncIterator]().next();
    expect(tickerFrame.value).toMatchObject({ kind: 'frame', key: spec('ticker').key, payload: ticker });
    expect(tick).toHaveBeenCalledTimes(1);
    expect(depth).not.toHaveBeenCalled();
    await tickerDriver.close();

    const bookDriver = await facet.connect(init([spec('orderbook')]));
    const bookFrame = await bookDriver.frames[Symbol.asyncIterator]().next();
    expect(bookFrame.value).toMatchObject({ kind: 'frame', key: spec('orderbook').key, payload: snapshot });
    expect(depth).toHaveBeenCalledTimes(1);
    await bookDriver.close();
  });

  test('盘口 not-covered 只杀这一条连接', async () => {
    const facet = createEastmoneyOrderBookStream({
      provider: {
        accepts: () => true,
        depth: async () => ({ ok: false, code: 'not-covered', message: '只给 ETF' }),
        ticker: quote,
      },
    });
    await expect(facet.connect(init([spec('orderbook')]))).rejects.toMatchObject({ code: 'not-covered' });
  });

  test('不接受该标的时 connect 以 not-covered 失败', async () => {
    const facet = createEastmoneyOrderBookStream({ provider: { ...provider, accepts: () => false } });
    await expect(facet.connect(init([spec('ticker')]))).rejects.toMatchObject({ code: 'not-covered' });
  });
});
