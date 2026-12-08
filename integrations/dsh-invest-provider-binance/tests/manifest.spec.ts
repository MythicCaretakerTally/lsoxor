// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ConnectionInit, EgressPort, HistoryQuery, StreamSpec, VenueManifest } from 'dsh-invest';
import { createHostFeed } from '../../../packages/dsh-invest/src/host/feed/index.ts';
import { projectVenue } from '../../../packages/dsh-invest/src/host/invest/project.ts';
import { binanceManifests, binanceVelaOf } from '../src/shared/manifest.ts';
import { createBinancePrivateStream } from '../src/host/private-stream.ts';
import { binanceDailyExecutionFacet, binanceExecutionFacet } from '../src/index.ts';
import { INVERSE_MARKET, LINEAR_MARKET, SPOT_MARKET } from '../src/shared/market.ts';
import { fakeHttp } from './helpers.ts';

const manifests = binanceManifests();
const main = manifests[0]!;
const testnet = manifests[1]!;

/** 假出站面：按 path 查表，`urls` 留下每次请求供断言。 */
function port(routes: Readonly<Record<string, unknown>>): { port: EgressPort; urls: string[] } {
  const http = fakeHttp(routes);
  return { port: { fetchJson: http }, urls: http.urls };
}

/** 一行 6 列 K 线（现货形状；USDⓈ-M 的 12 列也认）。 */
function kline(time: number, close = '1.5'): unknown[] {
  return [time, '1', '2', '0.5', close, '100'];
}

/** 一行 12 列 K 线（COIN-M 的 dapi 形状：第 6 列是张数、第 8 列是币量）。 */
function coinmKline(time: number, close = '1.5'): unknown[] {
  return [time, '1', '2', '0.5', close, '1000', time + 59_999, '3', '7', '400', '1', '0'];
}

/** 市场声明里的谓词语法。 */
function matcherOf(manifest: VenueManifest, index: number): (ticker: string) => boolean {
  const grammar = manifest.markets[index]!.symbols;
  if (!('matches' in grammar)) throw new Error('fixture 期望谓词语法');
  return grammar.matches;
}

/** 一份 spot / perp 的 stream spec。 */
function spec(symbol: string, family: 'spot' | 'perp', contract?: { margin: 'linear' | 'inverse'; settle: string }): StreamSpec {
  return {
    key: `k-${symbol}`,
    series: {
      venue: 'binance',
      family,
      ...(contract === undefined ? {} : { contract }),
      symbol,
      timeframe: '1m',
    },
    channel: 'bars',
  };
}

/** history 查询。 */
function historyQuery(
  symbol: string,
  family: 'spot' | 'perp',
  contract?: { margin: 'linear'; settle: string },
): HistoryQuery {
  return {
    series: {
      venue: 'binance',
      family,
      ...(contract === undefined ? {} : { contract }),
      symbol,
      timeframe: '1m',
    },
    limit: 10,
  };
}

/** 只记录建连 URL 的假 socket。 */
function fakeSocket() {
  return {
    sent: [] as string[],
    onOpen() {},
    onMessage() {},
    onClose() {},
    onError() {},
    send(data: string) { this.sent.push(data); },
    close() {},
  };
}

function connection(openSocket: (url: string) => Promise<ReturnType<typeof fakeSocket>>, specs: readonly StreamSpec[]): ConnectionInit {
  return {
    connKey: 'binance#public',
    specs,
    port: {} as never,
    signal: new AbortController().signal,
    openSocket,
  };
}

describe('binanceManifests', () => {
  it('合并成两份：binance（三个市场）+ binance-testnet（独立上游）', () => {
    expect(manifests.map((one) => one.id)).toEqual(['binance', 'binance-testnet']);
    expect(main.markets.map((one) => one.family)).toEqual(['spot', 'perp', 'perp']);
    expect(main.markets[1]!.contract).toEqual({ margin: 'linear', settle: 'USDT' });
    expect(main.markets[2]!.contract).toEqual({ margin: 'inverse', settle: 'BTC' });
    expect(main.defaultMarket).toBe('spot');
    expect(main.defaultInstrument).toEqual({ market: 'spot', ticker: 'BTC/USDT' });
    // 旧四份里的 coinm/futures 不再是独立身份。
    expect(main.facets.lake).toBeDefined();
    expect(main.facets.execution).toBeUndefined();
    expect(testnet.markets).toHaveLength(1);
    expect(testnet.markets[0]!.family).toBe('spot');
    expect(testnet.facets.lake).toBeUndefined();
    expect(testnet.facets.execution).toBeUndefined();
    expect(main.facets.detail).toBeDefined();
    expect(testnet.facets.detail).toBeUndefined();
    for (const manifest of manifests) {
      for (const facet of ['catalog', 'history', 'snapshot', 'stream'] as const) {
        expect(manifest.facets[facet], `${manifest.id}.${facet}`).toBeDefined();
      }
    }
  });

  it('裸 ticker 按形状唯一判定市场；市场键不再是 ticker 的一部分', () => {
    const spot = matcherOf(main, 0);
    const linear = matcherOf(main, 1);
    const inverse = matcherOf(main, 2);
    expect(spot('BTC/USDT')).toBe(true);
    expect(linear('BTC/USDT:USDT')).toBe(true);
    expect(inverse('BTC/USD:BTC')).toBe(true);
    expect(spot('BTC/USDT:USDT')).toBe(false);
    expect(spot('BTC/USD:BTC')).toBe(false);
    expect(linear('BTC/USDT')).toBe(false);
    expect(linear('BTC/USD:BTC')).toBe(false);
    expect(inverse('BTC/USDT')).toBe(false);
    expect(inverse('BTC/USDT:USDT')).toBe(false);
    expect(spot('BTCUSDT')).toBe(true);
    expect(inverse('BTCUSD_PERP')).toBe(true);
    expect(inverse('BTCUSD_250926')).toBe(true);
    expect(matcherOf(testnet, 0)('BTC/USDT')).toBe(true);
    expect(matcherOf(testnet, 0)('BTC/USDT:USDT')).toBe(false);
  });

  it('caps 只声明真正覆盖的市场（三个都覆盖）；周期是三边的交集', () => {
    expect(main.facets.catalog!.caps.markets).toEqual(['spot', 'linear-usdt', 'inverse-btc']);
    expect(main.facets.history!.caps).toMatchObject({
      markets: ['spot', 'linear-usdt', 'inverse-btc'],
      adjust: ['none'],
      pageSize: 1000,
    });
    expect(main.facets.history!.caps.timeframes).toEqual(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M']);
    expect(main.facets.history!.caps.planes).toEqual({ spot: 'crypto:spot' });
    expect(main.facets.snapshot!.caps.markets).toEqual(['spot', 'linear-usdt', 'inverse-btc']);
    expect(main.facets.stream!.caps).toMatchObject({
      channels: ['bars', 'ticker', 'trades', 'orderbook', 'markPrice', 'fundingRate', 'liquidations', 'bidsAsks'],
      markets: ['spot', 'linear-usdt', 'inverse-btc'],
      channelMarkets: {
        markPrice: ['linear-usdt', 'inverse-btc'],
        fundingRate: ['linear-usdt', 'inverse-btc'],
        liquidations: ['linear-usdt', 'inverse-btc'],
      },
      timeframes: ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M'],
      unwatch: true,
    });
    expect(testnet.facets.stream!.caps.timeframes).toEqual(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M']);
    expect(binanceVelaOf('4h')).toBe('240');
  });

  it('catalog 按 market 分派；三个市场的目录行都带市场键', async () => {
    const { port: egress, urls } = port({
      '/api/v3/exchangeInfo': {
        symbols: [{ symbol: 'BTCUSDT', status: 'TRADING', baseAsset: 'BTC', quoteAsset: 'USDT' }],
      },
      '/fapi/v1/exchangeInfo': {
        symbols: [{ symbol: 'BTCUSDT', contractType: 'PERPETUAL', status: 'TRADING', baseAsset: 'BTC', quoteAsset: 'USDT' }],
      },
      '/dapi/v1/exchangeInfo': {
        symbols: [{
          symbol: 'BTCUSD_PERP', contractType: 'PERPETUAL', contractStatus: 'TRADING',
          baseAsset: 'BTC', quoteAsset: 'USD',
          filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.1' }],
        }],
      },
    });
    const spot = await main.facets.catalog!.list('spot', egress);
    expect(spot.map((row) => row.ticker)).toEqual(['BTC/USDT']);
    expect(spot[0]!.description).toBe('BTC / USDT');
    const linear = await main.facets.catalog!.list('linear-usdt', egress);
    expect(linear.map((row) => row.ticker)).toEqual(['BTC/USDT:USDT']);
    expect(linear[0]!.description).toBe('BTC / USDT Perpetual');
    expect(urls.some((url) => url.includes('/fapi/v1/exchangeInfo'))).toBe(true);
    const inverse = await main.facets.catalog!.list('inverse-btc', egress);
    expect(inverse.map((row) => row.ticker)).toEqual(['BTC/USD:BTC']);
    expect(inverse[0]!.description).toBe('BTC / USD Perpetual');
  });

  it('history 按 series 分派；上游 symbol 由 ticker 折出来', async () => {
    const { port: egress, urls } = port({
      '/api/v3/klines': [kline(1_600_000_000_000)],
      '/fapi/v1/klines': [kline(1_600_000_000_000)],
      '/dapi/v1/klines': [coinmKline(1_600_000_000_000)],
    });
    const spot = await main.facets.history!.fetch(historyQuery('BTC/USDT', 'spot'), egress);
    expect(spot.bars).toHaveLength(1);
    expect(spot.bars[0]).toMatchObject({ eventTime: 1_600_000_000_000, close: 1.5 });

    const linear = await main.facets.history!.fetch(
      historyQuery('BTC/USDT:USDT', 'perp', { margin: 'linear', settle: 'USDT' }),
      egress,
    );
    expect(linear.bars).toHaveLength(1);
    const fapi = new URL(urls.find((url) => url.includes('/fapi/v1/klines'))!);
    expect(fapi.searchParams.get('symbol')).toBe('BTCUSDT');
    const spotUrl = new URL(urls.find((url) => url.includes('/api/v3/klines'))!);
    expect(spotUrl.searchParams.get('symbol')).toBe('BTCUSDT');

    const inverse = await main.facets.history!.fetch(
      { series: { venue: 'binance', family: 'perp', contract: { margin: 'inverse', settle: 'BTC' }, symbol: 'BTC/USD:BTC', timeframe: '1m' } },
      egress,
    );
    expect(inverse.bars).toHaveLength(1);
    const dapi = new URL(urls.find((url) => url.includes('/dapi/v1/klines'))!);
    expect(dapi.searchParams.get('symbol')).toBe('BTCUSD_PERP');
  });

  it('COIN-M 查询在旧 Venue.bars 上也能读（空页合法，不是错误）', async () => {
    const venue = projectVenue(main);
    expect(venue).toBeDefined();
    const feed = createHostFeed({
      venues: [venue!],
      fetchJson: async () => ({ status: 200, body: [] }),
    });
    const page = await feed.bars({
      venue: 'binance',
      market: 'inverse-btc',
      ticker: 'BTC/USD:BTC',
      timeframe: '1',
    });
    expect(page.bars).toEqual([]);
  });

  it('notCoveredStatus 同时认 400 与 404', () => {
    expect(main.facets.history!.caps.notCoveredStatus).toEqual([400, 404]);
    expect(testnet.facets.history!.caps.notCoveredStatus).toEqual([400, 404]);
  });

  it('detail 切面只认自己的 venue（测试网不注册详情）', () => {
    const target = (venue: string) => ({ venue, symbol: 'BTCUSDT' });
    expect(main.facets.detail!.accepts(target('binance'))).toBe(true);
    expect(main.facets.detail!.accepts(target('binance-testnet'))).toBe(false);
    expect(testnet.facets.detail).toBeUndefined();
  });

  it('湖三个市场都可热读：不需要 backfillOnly 豁免', () => {
    const lake = main.facets.lake!;
    expect(lake.caps.backfillOnlyMarkets).toBeUndefined();
    expect(Object.keys(lake.maps ?? {})).toEqual(['spot', 'linear-usdt', 'inverse-btc']);
    expect(lake.maps!['inverse-btc' as keyof typeof lake.maps]).toMatchObject({ venue: 'binance', marketType: 'inverse-btc' });
  });

  it('snapshot 合并现货与 USDⓈ-M 两份 ticker，永续行加市场键前缀', async () => {
    const { port: egress, urls } = port({
      '/api/v3/ticker/24hr': [{ symbol: 'BTCUSDT', lastPrice: '100', priceChangePercent: '1.5', quoteVolume: '9' }],
      '/fapi/v1/ticker/24hr': [
        { symbol: 'BTCUSDT', lastPrice: '101', priceChangePercent: '2', quoteVolume: '10' },
        { symbol: 'ETHUSDT', lastPrice: '20' },
      ],
      '/dapi/v1/ticker/24hr': [
        {
          symbol: 'BTCUSD_PERP', lastPrice: '99', priceChangePercent: '-1',
          baseVolume: '10', weightedAvgPrice: '100',
        },
      ],
    });
    const page = await main.facets.snapshot!.read(egress);
    // 快照行是规范标的（不带市场键）：Router 先剥 instrument 的市场键再比对。
    expect(page.tickers.map((ticker) => ticker.ticker))
      .toEqual(['BTC/USDT', 'BTC/USDT:USDT', 'ETH/USDT:USDT', 'BTC/USD:BTC']);
    expect(page.tickers[1]).toMatchObject({ price: 101, changePct: 2, quoteVolume: 10 });
    expect(page.tickers[3]).toMatchObject({ ticker: 'BTC/USD:BTC', price: 99, changePct: -1, quoteVolume: 1000 });
    expect(page.asOf).toBeGreaterThan(0);
    expect(urls.some((url) => url.includes('/fapi/v1/ticker/24hr'))).toBe(true);
  });

  it('有私有流切面时合并出 balance/orders/positions/myTrades，且只覆盖永续', () => {
    const credentials = {
      read: async () => ({ apiKey: 'k', apiSecret: 's' }),
      write: async () => {},
      remove: async () => {},
    };
    const withPrivate = binanceManifests(undefined, undefined, createBinancePrivateStream({ credentials }))[0]!;
    const caps = withPrivate.facets.stream!.caps;
    expect(caps.channels).toEqual(expect.arrayContaining(['balance', 'orders', 'positions', 'myTrades']));
    expect(caps.channelMarkets).toMatchObject({
      balance: ['linear-usdt', 'inverse-btc'],
      positions: ['linear-usdt', 'inverse-btc'],
    });
    expect(binanceManifests()[0]!.facets.stream!.caps.channels).not.toContain('balance');
  });

  it('stream 的 connKey 按 ticker 分市场；同一市场共享一条连接', () => {
    const connKey = main.facets.stream!.caps.connKey;
    expect(connKey(spec('BTCUSDT', 'spot'))).toBe('binance:spot#all');
    expect(connKey(spec('linear-usdt:BTCUSDT', 'perp', { margin: 'linear', settle: 'USDT' })))
      .toBe('binance:linear-usdt#market');
    expect(connKey({ ...spec('linear-usdt:BTCUSDT', 'perp', { margin: 'linear', settle: 'USDT' }), channel: 'orderbook' }))
      .toBe('binance:linear-usdt#public');
    // COIN-M 的 ticker 不带市场键前缀，`_PERP` 是唯一信号。
    expect(connKey(spec('BTCUSD_PERP', 'perp', { margin: 'inverse', settle: 'BTC' })))
      .toBe('binance:inverse-btc#all');
    expect(testnet.facets.stream!.caps.connKey(spec('BTCUSDT', 'spot'))).toBe('binance-testnet#public');
  });

  it('stream 建连按市场挑上游，并在拼频道前摘掉市场键前缀', async () => {
    const urls: string[] = [];
    const socket = fakeSocket();
    const openSocket = async (url: string) => { urls.push(url); return socket; };

    await main.facets.stream!.connect(connection(openSocket, [spec('BTCUSDT', 'spot')]));
    expect(urls[0]).toBe('wss://data-stream.binance.vision/stream?streams=btcusdt@kline_1m');

    urls.length = 0;
    await main.facets.stream!.connect(connection(openSocket, [spec('BTCUSDT', 'perp', { margin: 'linear', settle: 'USDT' })]));
    expect(urls[0]).toBe('wss://fstream.binance.com/market/stream?streams=btcusdt@kline_1m');

    // 一条连接装了两个市场：明确失败，不把 USDⓈ-M 的频道拼到现货 origin。
    await expect(main.facets.stream!.connect(connection(openSocket, [
      spec('BTCUSDT', 'spot'),
      spec('ETHUSDT', 'perp', { margin: 'linear', settle: 'USDT' }),
    ]))).rejects.toThrow(/一个市场/);

    // COIN-M：dstream + 频道名保留下划线。
    urls.length = 0;
    await main.facets.stream!.connect(connection(openSocket, [spec('BTCUSD_PERP', 'perp', { margin: 'inverse', settle: 'BTC' })]));
    expect(urls[0]).toBe('wss://dstream.binance.com/stream?streams=btcusd_perp@kline_1m');

    urls.length = 0;
    await testnet.facets.stream!.connect(connection(openSocket, [spec('BTCUSDT', 'spot')]));
    expect(urls[0]).toBe('wss://stream.testnet.binance.vision/stream?streams=btcusdt@kline_1m');
  });

  it('测试网是独立上游：只有现货，请求一律打 testnet origin', async () => {
    expect(testnet.facets.catalog!.caps.markets).toEqual(['spot']);
    expect(testnet.facets.history!.caps.markets).toEqual(['spot']);
    expect(testnet.facets.snapshot!.caps.markets).toEqual(['spot']);
    const { port: egress, urls } = port({
      '/api/v3/ticker/24hr': [{ symbol: 'BTCUSDT', lastPrice: '100' }],
      '/api/v3/klines': [kline(1_600_000_000_000)],
    });
    const page = await testnet.facets.snapshot!.read(egress);
    expect(page.tickers.map((ticker) => ticker.ticker)).toEqual(['BTC/USDT']);
    const bars = await testnet.facets.history!.fetch({
      series: { venue: 'binance-testnet', family: 'spot', symbol: 'BTCUSDT', timeframe: '1m' },
      limit: 5,
    }, egress);
    expect(bars.bars).toHaveLength(1);
    expect(urls.every((url) => url.startsWith('https://testnet.binance.vision'))).toBe(true);
  });

  it('lake 三个市场：三份热读 maps、三个驱动，没有只回填的市场', () => {
    const lake = main.facets.lake!;
    expect(lake.caps).toMatchObject({
      markets: ['spot', 'linear-usdt', 'inverse-btc'],
      kinds: ['trade'],
    });
    expect(lake.caps.backfillOnlyMarkets).toBeUndefined();
    expect(lake.caps.weightPerMinute).toBeGreaterThan(0);
    const maps = lake.maps!;
    expect(Object.keys(maps)).toEqual(['spot', 'linear-usdt', 'inverse-btc']);
    expect(maps['spot']).toMatchObject({ venue: 'binance', marketType: 'spot' });
    expect(maps['linear-usdt']).toMatchObject({ venue: 'binance', marketType: 'linear-usdt' });
    expect(maps['inverse-btc']).toMatchObject({ venue: 'binance', marketType: 'inverse-btc' });
    expect(maps['spot']!.ticker!('btcusdt')).toBe('BTCUSDT');
    expect(maps['linear-usdt']!.ticker!('BTCUSDT')).toBe('BTCUSDT');
    expect(maps['linear-usdt']!.ticker!('ETHUSDT')).toBe('ETHUSDT');
    expect(maps['inverse-btc']!.ticker!('btcusd_perp')).toBe('BTCUSD_PERP');

    // 反方向：湖名录的上游写法要折回目录/图表用的规范标的。
    expect(maps['spot']!.canonical!('BTCUSDT')).toBe('BTC/USDT');
    expect(maps['linear-usdt']!.canonical!('BTCUSDT')).toBe('BTC/USDT:USDT');
    expect(maps['inverse-btc']!.canonical!('BTCUSD_PERP')).toBe('BTC/USD:BTC');
    expect(maps['spot']!.canonical!(maps['spot']!.ticker!('BTC/USDT'))).toBe('BTC/USDT');
    expect(maps['linear-usdt']!.canonical!(maps['linear-usdt']!.ticker!('BTC/USDT:USDT'))).toBe('BTC/USDT:USDT');

    const created = lake.create({ fetchJson: async () => ({ status: 200, body: { symbols: [] } }) });
    const drivers = Array.isArray(created) ? created : [created];
    expect(drivers.map((driver) => driver.marketTypes)).toEqual([['spot'], ['linear-usdt'], ['inverse-btc']]);
    expect(drivers.every((driver) => driver.id === 'binance')).toBe(true);
    expect(drivers[1]!.funding).toBeDefined();
    expect(drivers[2]!.funding).toBeUndefined();
  });
});


describe('日线变体（binance-1d）', () => {
  it('三个市场都是 paper；执行器 id 带 :1d 后缀', () => {
    const daily = binanceManifests(undefined, binanceDailyExecutionFacet())[2]!;
    expect(daily.id).toBe('binance-1d');
    expect(daily.markets.map((one) => one.family)).toEqual(['spot', 'perp', 'perp']);
    expect(daily.facets.lake).toBeUndefined();
    const execution = daily.facets.execution!;
    expect(execution.caps.modes).toEqual(['paper']);
    expect(execution.executorId!('paper', 'spot')).toBe('paper:binance:spot:1d');
    expect(execution.executorId!('paper', 'linear-usdt')).toBe('paper:binance:linear-usdt:1d');
    expect(execution.executorId!('paper', 'inverse-btc')).toBe('paper:binance:inverse-btc:1d');
  });

  it('默认不注册日线变体（只有传了切面才有第三条 manifest）', () => {
    expect(binanceManifests()).toHaveLength(2);
    expect(binanceManifests(undefined, binanceDailyExecutionFacet())).toHaveLength(3);
  });
});
