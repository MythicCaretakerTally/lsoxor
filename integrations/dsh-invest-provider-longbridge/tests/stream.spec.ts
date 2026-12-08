// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { ConnectionInit, StreamSpec } from 'dsh-invest';
import type { QuoteContext } from 'longbridge';
import { createLongbridgeStream } from '../src/host/stream.ts';

type QuoteHandler = (error: null | Error, event: any) => void;

class FakeQuoteContext {
  readonly subscribed: Array<{ symbols: readonly string[]; subTypes: readonly number[] }> = [];
  readonly unsubscribed: Array<{ symbols: readonly string[]; subTypes: readonly number[] }> = [];
  quote: QuoteHandler | undefined;
  depth: QuoteHandler | undefined;
  trades: QuoteHandler | undefined;
  setOnQuote(handler: QuoteHandler): void { this.quote = handler; }
  setOnDepth(handler: QuoteHandler): void { this.depth = handler; }
  setOnTrades(handler: QuoteHandler): void { this.trades = handler; }
  async subscribe(symbols: string[], subTypes: number[]): Promise<void> {
    this.subscribed.push({ symbols, subTypes });
  }
  async unsubscribe(symbols: string[], subTypes: number[]): Promise<void> {
    this.unsubscribed.push({ symbols, subTypes });
  }
}

function spec(channel: 'ticker' | 'orderbook' | 'trades', symbol = '700.HK'): StreamSpec {
  return {
    key: `${channel}:${symbol}`,
    series: { venue: 'longbridge', family: 'stock', symbol, timeframe: '1m' },
    channel,
  };
}

function init(specs: readonly StreamSpec[]): ConnectionInit {
  return {
    connKey: 'longbridge#quote',
    venue: 'longbridge',
    specs,
    port: { fetchJson: async () => ({ status: 200, body: {} }) },
    signal: new AbortController().signal,
  };
}

async function nextFrame(iterator: AsyncIterator<unknown>): Promise<unknown> {
  const result = await Promise.race([
    iterator.next(),
    new Promise<never>((_resolve, reject) => setTimeout(() => { reject(new Error('等待帧超时')); }, 200)),
  ]);
  return result.value;
}

const decimal = (text: string) => ({ toString: () => text });

describe('Longbridge 实时行情', () => {
  it('按 channel 订阅 SubType，并把 PushQuote/Depth/Trade 映射成 wire 帧', async () => {
    const context = new FakeQuoteContext();
    const stream = createLongbridgeStream({ context: async () => context as unknown as QuoteContext });
    const prefixed = { ...spec('ticker'), series: { ...spec('ticker').series, symbol: 'LONGBRIDGE:700.HK' } };
    const driver = await stream.connect(init([prefixed, spec('orderbook'), spec('trades')]));
    expect(context.subscribed).toEqual(expect.arrayContaining([
      { symbols: ['700.HK'], subTypes: [0] },
      { symbols: ['700.HK'], subTypes: [1] },
      { symbols: ['700.HK'], subTypes: [3] },
    ]));
    const iterator = driver.frames[Symbol.asyncIterator]();

    context.quote?.(null, {
      symbol: '700.HK',
      data: {
        lastDone: decimal('100'), open: decimal('99'), high: decimal('101'), low: decimal('98'),
        volume: 10, turnover: decimal('1000'), timestamp: new Date(5),
      },
    });
    expect(await nextFrame(iterator)).toMatchObject({
      key: 'ticker:700.HK',
      payload: { last: 100, open: 99, high: 101, low: 98, baseVolume: 10, quoteVolume: 1000, timestamp: 5 },
    });

    context.depth?.(null, {
      symbol: '700.HK',
      data: {
        bids: [{ price: decimal('99'), volume: 2 }],
        asks: [{ price: decimal('101'), volume: 3 }],
      },
    });
    expect(await nextFrame(iterator)).toMatchObject({
      key: 'orderbook:700.HK',
      payload: { bids: [{ price: 99, volume: 2 }], asks: [{ price: 101, volume: 3 }] },
    });

    context.trades?.(null, {
      symbol: '700.HK',
      data: { trades: [{ price: decimal('100'), volume: 4, timestamp: new Date(6), direction: 2 }] },
    });
    expect(await nextFrame(iterator)).toMatchObject({
      key: 'trades:700.HK',
      payload: { price: 100, amount: 4, side: 'buy', timestamp: 6 },
    });
    await driver.close();
    expect(context.unsubscribed.length).toBeGreaterThan(0);
  });

  it('增量 subscribe / unsubscribe 会转给 SDK', async () => {
    const context = new FakeQuoteContext();
    const stream = createLongbridgeStream({ context: async () => context as unknown as QuoteContext });
    const driver = await stream.connect(init([spec('ticker')]));
    const extra = { ...spec('orderbook', 'AAPL.US'), key: 'orderbook:AAPL.US' };
    driver.subscribe(extra);
    await vi.waitFor(() => expect(context.subscribed).toContainEqual({ symbols: ['AAPL.US'], subTypes: [1] }));
    driver.unsubscribe?.(extra);
    await vi.waitFor(() => expect(context.unsubscribed).toContainEqual({ symbols: ['AAPL.US'], subTypes: [1] }));
    await driver.close();
  });
});
