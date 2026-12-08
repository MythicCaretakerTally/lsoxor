// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { ConnectionInit, StreamSpec } from 'dsh-invest';
import { binanceStreams } from '../src/host/channels.ts';
import { binanceVelaOf } from '../src/shared/manifest.ts';
import { connectBinanceMarketStream } from '../src/host/market-stream.ts';
import { connectBinanceMarkets } from '../src/host/stream-driver.ts';

class FakeSocket {
  readonly sent: unknown[] = [];
  private openHandler: (() => void) | undefined;
  private messageHandler: ((data: string) => void) | undefined;
  private closeHandler: (() => void) | undefined;
  private errorHandler: ((error: unknown) => void) | undefined;

  onOpen(handler: () => void): void { this.openHandler = handler; }
  onMessage(handler: (data: string) => void): void { this.messageHandler = handler; }
  onClose(handler: () => void): void { this.closeHandler = handler; }
  onError(handler: (error: unknown) => void): void { this.errorHandler = handler; }
  send(data: string): void { this.sent.push(JSON.parse(data) as unknown); }
  close(): void { this.closeHandler?.(); }
  open(): void { this.openHandler?.(); }
  message(stream: string, data: unknown): void {
    this.messageHandler?.(JSON.stringify({ stream, data }));
  }
  error(error: unknown): void { this.errorHandler?.(error); }
}

function spec(channel: StreamSpec['channel'], symbol: string, extra: Partial<StreamSpec> = {}): StreamSpec {
  return {
    key: `${channel}:${symbol}`,
    series: { venue: 'binance', family: 'perp', contract: { margin: 'linear', settle: 'USDT' }, symbol, timeframe: '1m' },
    channel,
    ...extra,
  };
}

function init(specs: readonly StreamSpec[], socket: FakeSocket): ConnectionInit {
  return {
    connKey: 'binance:linear-usdt#public',
    venue: 'binance',
    specs,
    port: { fetchJson: async () => ({ status: 200, body: {} }) },
    signal: new AbortController().signal,
    openSocket: async () => socket,
  };
}

async function nextFrame(iterator: AsyncIterator<unknown>): Promise<unknown> {
  const result = await Promise.race([
    iterator.next(),
    new Promise<never>((_resolve, reject) => setTimeout(() => { reject(new Error('等待帧超时')); }, 200)),
  ]);
  return result.value;
}

describe('Binance 公开行情通道', () => {
  it('USDⓈ-M 按分流路径拼 URL：常规行情走 /market，高频盘口走 /public', async () => {
    const marketSocket = new FakeSocket();
    const marketUrls: string[] = [];
    await connectBinanceMarketStream(binanceStreams().futures, (tf: string) => binanceVelaOf(tf as Parameters<typeof binanceVelaOf>[0]))({
      ...init([
        spec('bars', 'BTCUSDT'),
        spec('ticker', 'BTCUSDT'),
        spec('trades', 'BTCUSDT'),
        spec('markPrice', 'BTCUSDT'),
        spec('fundingRate', 'BTCUSDT'),
      ], marketSocket),
      openSocket: async (next) => { marketUrls.push(next); return marketSocket; },
    });
    expect(marketUrls[0]).toBe('wss://fstream.binance.com/market/stream?streams=btcusdt@kline_1m/btcusdt@ticker/btcusdt@aggTrade/btcusdt@markPrice@1s');

    const publicSocket = new FakeSocket();
    const publicUrls: string[] = [];
    await connectBinanceMarketStream(binanceStreams().futuresPublic, (tf: string) => binanceVelaOf(tf as Parameters<typeof binanceVelaOf>[0]))({
      ...init([
        spec('orderbook', 'BTCUSDT', { depth: 10 }),
        spec('bidsAsks', 'BTCUSDT'),
      ], publicSocket),
      openSocket: async (next) => { publicUrls.push(next); return publicSocket; },
    });
    expect(publicUrls[0]).toBe('wss://fstream.binance.com/public/stream?streams=btcusdt@depth10@500ms/btcusdt@bookTicker');
  });

  it('规范永续 ticker（ANT/USDT:USDT）走期货上游，不改写斜杠', async () => {
    /*
     * 执行票据的 instrument 是交易面写法。曾经在那里去掉斜杠把 ticker 变成
     * `ANTUSDT:USDT`，provider 会读成「venue=ANTUSDT、symbol=USDT」并订阅一个
     * 不存在的频道 —— 盘口永远停在空态。这条钉住「原样传进来就落对频道」。
     */
    const socket = new FakeSocket();
    const seen: string[] = [];
    const markets = { spot: binanceStreams().spot, 'linear-usdt': { public: binanceStreams().futuresPublic, market: binanceStreams().futures }, 'inverse-btc': binanceStreams().coinm };
    await connectBinanceMarkets(markets, (tf: string) => binanceVelaOf(tf as Parameters<typeof binanceVelaOf>[0]))({
      ...init([spec('orderbook', 'ANT/USDT:USDT')], socket),
      openSocket: async (next) => { seen.push(next); return socket; },
    });
    expect(seen[0]).toBe('wss://fstream.binance.com/public/stream?streams=antusdt@depth5@500ms');
  });

  it('部分档位流的更新速度按市场：现货 1000ms，期货 500ms', async () => {
    /*
     * `@1000ms` 在期货上游不报错、但永远不发帧；档位流的范围要跟上游认的写法一致，
     * 否则票据/详情盘口在永续上就是一片空白，而 K 线照常。
     */
    const spotSocket = new FakeSocket();
    const spotSeen: string[] = [];
    await connectBinanceMarketStream(binanceStreams().spot, (tf: string) => binanceVelaOf(tf as Parameters<typeof binanceVelaOf>[0]))({
      ...init([{ ...spec('orderbook', 'BTCUSDT'), series: { venue: 'binance', family: 'spot', symbol: 'BTC/USDT', timeframe: '1m' as const } }], spotSocket),
      openSocket: async (next) => { spotSeen.push(next); return spotSocket; },
    });
    expect(spotSeen[0]).toBe('wss://data-stream.binance.vision/stream?streams=btcusdt@depth5@1000ms');

    const futuresSocket = new FakeSocket();
    const futuresSeen: string[] = [];
    await connectBinanceMarketStream(binanceStreams().futuresPublic, (tf: string) => binanceVelaOf(tf as Parameters<typeof binanceVelaOf>[0]))({
      ...init([spec('orderbook', 'BTCUSDT')], futuresSocket),
      openSocket: async (next) => { futuresSeen.push(next); return futuresSocket; },
    });
    expect(futuresSeen[0]).toBe('wss://fstream.binance.com/public/stream?streams=btcusdt@depth5@500ms');
  });

  it('盘口档位两种帧形状都认：现货 bids/asks、期货 b/a', async () => {
    const vela = (tf: string) => binanceVelaOf(tf as Parameters<typeof binanceVelaOf>[0]);

    const futuresSocket = new FakeSocket();
    const futuresDriver = await connectBinanceMarketStream(binanceStreams().futuresPublic, vela)(init([spec('orderbook', 'BTCUSDT')], futuresSocket));
    futuresSocket.open();
    await futuresDriver.ready;
    const futuresFrames = futuresDriver.frames[Symbol.asyncIterator]();
    futuresSocket.message('btcusdt@depth5@500ms', { e: 'depthUpdate', E: 1, b: [['100', '1']], a: [['101', '2']] });
    expect(await nextFrame(futuresFrames)).toMatchObject({
      payload: { bids: [{ price: 100, volume: 1 }], asks: [{ price: 101, volume: 2 }] },
    });
    await futuresDriver.close();

    const spotSocket = new FakeSocket();
    const spotDriver = await connectBinanceMarketStream(binanceStreams().spot, vela)(init([
      { ...spec('orderbook', 'BTCUSDT'), series: { venue: 'binance', family: 'spot', symbol: 'BTC/USDT', timeframe: '1m' as const } },
    ], spotSocket));
    spotSocket.open();
    await spotDriver.ready;
    const spotFrames = spotDriver.frames[Symbol.asyncIterator]();
    spotSocket.message('btcusdt@depth5@1000ms', { lastUpdateId: 1, bids: [['99', '3']], asks: [['101', '4']] });
    expect(await nextFrame(spotFrames)).toMatchObject({
      payload: { bids: [{ price: 99, volume: 3 }], asks: [{ price: 101, volume: 4 }] },
    });
    await spotDriver.close();
  });

  it('币本位把「张」折成「币」：深度与最优买卖档都按面值/价格换算', async () => {
    const socket = new FakeSocket();
    const inverse = {
      ...spec('orderbook', 'BTC/USD:BTC'),
      series: { venue: 'binance', family: 'perp' as const, contract: { margin: 'inverse' as const, settle: 'BTC' }, symbol: 'BTC/USD:BTC', timeframe: '1m' as const },
    };
    const bidsAsks = { ...spec('bidsAsks', 'BTC/USD:BTC'), key: 'bidsAsks:BTCUSD_PERP', series: inverse.series };
    const driver = await connectBinanceMarketStream(binanceStreams().coinm, (tf: string) => binanceVelaOf(tf as Parameters<typeof binanceVelaOf>[0]), {
      contractSizes: new Map([['BTCUSD_PERP', 100]]),
    })(init([inverse, bidsAsks], socket));
    socket.open();
    await driver.ready;
    const iterator = driver.frames[Symbol.asyncIterator]();

    // 10 张 × 100 USD / 60000 = 0.016666…BTC
    socket.message('btcusd_perp@depth5@500ms', {
      e: 'depthUpdate', E: 1, b: [['60000', '10'], ['59999', '0']], a: [['60010', '20']],
    });
    expect(await nextFrame(iterator)).toMatchObject({
      key: 'orderbook:BTC/USD:BTC',
      payload: { bids: [{ price: 60000, volume: 10 * 100 / 60000 }], asks: [{ price: 60010, volume: 20 * 100 / 60010 }] },
    });

    socket.message('btcusd_perp@bookTicker', { b: '60000', B: '10', a: '60010', A: '20' });
    expect(await nextFrame(iterator)).toMatchObject({
      key: 'bidsAsks:BTCUSD_PERP',
      payload: { bid: 60000, bidVolume: 10 * 100 / 60000, ask: 60010, askVolume: 20 * 100 / 60010 },
    });
    await driver.close();
  });

  it('现货 / U 本位没有面值表时数量原样透传', async () => {
    const socket = new FakeSocket();
    const driver = await connectBinanceMarketStream(binanceStreams().spot, (tf: string) => binanceVelaOf(tf as Parameters<typeof binanceVelaOf>[0]))(
      init([{ ...spec('orderbook', 'BTC/USDT'), series: { venue: 'binance', family: 'spot', symbol: 'BTC/USDT', timeframe: '1m' as const } }], socket),
    );
    socket.open();
    await driver.ready;
    const iterator = driver.frames[Symbol.asyncIterator]();
    socket.message('btcusdt@depth5@1000ms', { lastUpdateId: 1, bids: [['60000', '10']], asks: [] });
    expect(await nextFrame(iterator)).toMatchObject({ payload: { bids: [{ price: 60000, volume: 10 }] } });
    await driver.close();
  });

  it('只有币本位连接会先读合约面值，读不到就让订阅失败', async () => {
    const inverseSpec = {
      ...spec('orderbook', 'BTC/USD:BTC'),
      series: { venue: 'binance', family: 'perp' as const, contract: { margin: 'inverse' as const, settle: 'BTC' }, symbol: 'BTC/USD:BTC', timeframe: '1m' as const },
    };
    const markets = { spot: binanceStreams().spot, 'linear-usdt': { public: binanceStreams().futuresPublic, market: binanceStreams().futures }, 'inverse-btc': binanceStreams().coinm };

    const inverseLoad = vi.fn(async () => new Map([['BTCUSD_PERP', 100]]));
    const inverseSocket = new FakeSocket();
    const seen: string[] = [];
    await connectBinanceMarkets(markets, (tf: string) => binanceVelaOf(tf as Parameters<typeof binanceVelaOf>[0]), { loadContractSizes: inverseLoad })({
      ...init([inverseSpec], inverseSocket),
      openSocket: async (next) => { seen.push(next); return inverseSocket; },
    });
    expect(inverseLoad).toHaveBeenCalledTimes(1);
    expect(seen[0]).toContain('btcusd_perp@depth5@500ms');

    const spotLoad = vi.fn(async () => new Map([['BTCUSD_PERP', 100]]));
    const spotSocket = new FakeSocket();
    await connectBinanceMarkets(markets, (tf: string) => binanceVelaOf(tf as Parameters<typeof binanceVelaOf>[0]), { loadContractSizes: spotLoad })({
      ...init([{ ...spec('orderbook', 'BTC/USDT'), series: { venue: 'binance', family: 'spot', symbol: 'BTC/USDT', timeframe: '1m' as const } }], spotSocket),
      openSocket: async () => spotSocket,
    });
    expect(spotLoad).not.toHaveBeenCalled();

    const failing = connectBinanceMarkets(markets, (tf: string) => binanceVelaOf(tf as Parameters<typeof binanceVelaOf>[0]), {
      loadContractSizes: async () => { throw new Error('面值读不到'); },
    })(init([inverseSpec], new FakeSocket()));
    await expect(failing).rejects.toThrow('面值读不到');
  });

  it('ticker/trades/orderbook/bidsAsks 的帧映射', async () => {
    const vela = (tf: string) => binanceVelaOf(tf as Parameters<typeof binanceVelaOf>[0]);

    const marketSocket = new FakeSocket();
    const marketDriver = await connectBinanceMarketStream(binanceStreams().futures, vela)(init([
      spec('ticker', 'BTCUSDT'),
      spec('trades', 'BTCUSDT'),
    ], marketSocket));
    marketSocket.open();
    await marketDriver.ready;
    const marketFrames = marketDriver.frames[Symbol.asyncIterator]();

    marketSocket.message('btcusdt@ticker', {
      e: '24hrTicker', c: '100', b: '99', a: '101', o: '95', h: '102', l: '94',
      P: '2.5', v: '10', q: '1000', E: 1,
    });
    expect(await nextFrame(marketFrames)).toMatchObject({
      key: 'ticker:BTCUSDT',
      payload: {
        last: 100, bid: 99, ask: 101, open: 95, high: 102, low: 94,
        changePct: 2.5, baseVolume: 10, quoteVolume: 1000, timestamp: 1,
      },
    });

    marketSocket.message('btcusdt@aggTrade', { a: 7, p: '100', q: '2', T: 2, m: true });
    expect(await nextFrame(marketFrames)).toMatchObject({
      key: 'trades:BTCUSDT',
      payload: { id: '7', price: 100, amount: 2, side: 'sell', timestamp: 2 },
    });
    await marketDriver.close();

    const publicSocket = new FakeSocket();
    const publicDriver = await connectBinanceMarketStream(binanceStreams().futuresPublic, vela)(init([
      spec('orderbook', 'BTCUSDT', { depth: 2 }),
      spec('bidsAsks', 'BTCUSDT'),
    ], publicSocket));
    publicSocket.open();
    await publicDriver.ready;
    const publicFrames = publicDriver.frames[Symbol.asyncIterator]();

    publicSocket.message('btcusdt@depth5@500ms', {
      e: 'depthUpdate', U: 1, u: 2, b: [['100', '1'], ['99', '2']], a: [['101', '1']], E: 3,
    });
    expect(await nextFrame(publicFrames)).toMatchObject({
      key: 'orderbook:BTCUSDT',
      payload: { bids: [{ price: 100, volume: 1 }, { price: 99, volume: 2 }], asks: [{ price: 101, volume: 1 }], asOf: 3 },
    });

    publicSocket.message('btcusdt@bookTicker', { u: 1, s: 'BTCUSDT', b: '99', B: '3', a: '101', A: '4' });
    expect(await nextFrame(publicFrames)).toMatchObject({
      key: 'bidsAsks:BTCUSDT',
      payload: { bid: 99, bidVolume: 3, ask: 101, askVolume: 4 },
    });
    await publicDriver.close();
  });

  it('markPrice 与 fundingRate 从同一条 markPrice 帧各取一份', async () => {
    const socket = new FakeSocket();
    const driver = await connectBinanceMarketStream(binanceStreams().futures, (tf: string) => binanceVelaOf(tf as Parameters<typeof binanceVelaOf>[0]))(init([
      spec('markPrice', 'BTCUSDT'),
      spec('fundingRate', 'BTCUSDT'),
    ], socket));
    socket.open();
    await driver.ready;
    const iterator = driver.frames[Symbol.asyncIterator]();
    socket.message('btcusdt@markPrice@1s', { e: 'markPriceUpdate', p: '100', i: '99', r: '0.0001', T: 9, E: 4 });
    const first = await nextFrame(iterator) as { key: string; payload: unknown };
    const second = await nextFrame(iterator) as { key: string; payload: unknown };
    expect([first, second]).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'markPrice:BTCUSDT', payload: { markPrice: 100, indexPrice: 99, timestamp: 4 } }),
      expect.objectContaining({ key: 'fundingRate:BTCUSDT', payload: { fundingRate: 0.0001, nextFundingTime: 9, timestamp: 4 } }),
    ]));
    await driver.close();
  });

  it('liquidation 与 spot 不支持的能力显式拒绝', async () => {
    const socket = new FakeSocket();
    const driver = await connectBinanceMarketStream(binanceStreams().futures, (tf: string) => binanceVelaOf(tf as Parameters<typeof binanceVelaOf>[0]))(init([
      spec('liquidations', '*'),
    ], socket));
    socket.open();
    await driver.ready;
    const iterator = driver.frames[Symbol.asyncIterator]();
    socket.message('!forceOrder@arr', { e: 'forceOrder', o: { s: 'BTCUSDT', S: 'SELL', p: '100', q: '2', T: 5 } });
    expect(await nextFrame(iterator)).toMatchObject({
      key: 'liquidations:*',
      payload: { symbol: 'BTCUSDT', side: 'sell', price: 100, amount: 2, timestamp: 5 },
    });
    await driver.close();

    const spot = binanceStreams().spot;
    await expect(connectBinanceMarketStream(spot, (tf: string) => binanceVelaOf(tf as Parameters<typeof binanceVelaOf>[0]))(init([spec('markPrice', 'BTCUSDT')], new FakeSocket())))
      .rejects.toMatchObject({ code: 'not-covered' });
  });
});

it('模拟盘在已有订阅上追加逐笔通道，释放时只退订它自己的通道', async () => {
  const socket = new FakeSocket();
  const connect = connectBinanceMarketStream(binanceStreams().spot, () => '1');
  const series = { venue: 'binance', family: 'spot' as const, symbol: 'BTCUSDT', timeframe: '1m' as const };
  const driver = await connect(init([spec('ticker', 'BTCUSDT', { series })], socket));
  socket.open();
  await driver.ready;
  const trades = spec('trades', 'BTCUSDT', { series });
  driver.subscribe(trades);
  driver.unsubscribe!({ ...trades });
  expect(socket.sent).toMatchObject([
    { method: 'SUBSCRIBE', params: ['btcusdt@aggTrade'] },
    { method: 'UNSUBSCRIBE', params: ['btcusdt@aggTrade'] },
  ]);
  await driver.close();
});
