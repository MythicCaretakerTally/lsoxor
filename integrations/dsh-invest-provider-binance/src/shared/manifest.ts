// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance 的 manifest：一个身份（`binance`，三个市场）+ 保留的测试网。
 *
 * 合并的是**行情面身份**，不是上游:现货、USDⓈ-M、COIN-M 仍是三个不同的 origin，
 * 切面内部按市场分派到原来的 venue/驱动。这样图里只有一条 `binance`；市场是
 * 结构化字段（`marketKey`），ticker 用规范标的（`BTC/USDT` / `BTC/USDT:USDT` /
 * `BTC/USD:BTC`），旧 venue 名不再被接受。
 *
 * 测试网是独立上游（`testnet.binance.vision`），数据不能与线上混用，所以它保留
 * 自己的 manifest，不并进 `binance`。
 *
 * @module dsh-invest-provider-binance/shared/manifest
 */

import type {
  CatalogFacet,
  DetailFacet,
  EgressPort,
  ExecutionFacet,
  HistoryFacet,
  HistoryQuery,
  InvestBarPage,
  LakeFacet,
  MarketCalendar,
  MarketKey,
  Resolution,
  QuoteFacet,
  QuoteRow,
  QuoteTarget,
  SnapshotFacet,
  SnapshotTicker,
  StreamFacet,
  SymbolRow,
  Venue,
  VenueManifest,
} from 'dsh-invest';
import { TWENTY_FOUR_SEVEN_CALENDAR } from './calendar.ts';
import { binanceDetailProvider } from '../host/detail.ts';
import { connectBinanceMarkets } from '../host/stream-driver.ts';
import { coinmContractSizes } from '../host/coinm-contracts.ts';
import { connectBinanceMarketStream } from '../host/market-stream.ts';
import { createBinancePrivateStream } from '../host/private-stream.ts';
import { binanceStreams } from '../host/channels.ts';
import { createBinanceCoinmDriver, createBinanceUsdmDriver } from '../host/binance-usdm.ts';
import { createBinanceSpotLakeDriver } from '../host/binance-spot-lake.ts';
import { createBinanceDerivativeVolumeLookup } from '../host/binance-usdm.ts';
import { createBinanceUsdmFunding } from '../host/binance-usdm-funding.ts';
import { assertHttpOk } from '../host/binance-usdm.ts';
import { binanceCoinmVenue, binanceFuturesVenue, binanceTestnetVenue, binanceVenue } from '../host/venue.ts';
import {
  COINM_BASE,
  FUTURES_BASE,
  SOURCE_IDS,
  SPOT_DATA_BASE,
  SPOT_TESTNET_BASE,
} from './descriptor.ts';
import { marketOfKey } from 'dsh-invest/identity';
import {
  INVERSE_MARKET,
  LINEAR_MARKET,
  SPOT_MARKET,
  canonicalSymbolOf,
  isInverseTicker,
  isPerpTicker,
  isSpotTicker,
  marketOfSeries,
  upstreamSymbolOf,
} from './market.ts';

/** 三个上游 venue；只在切面内部出现，不构成第二份身份。 */
const SPOT_VENUE = binanceVenue(SPOT_DATA_BASE);
const FUTURES_VENUE = binanceFuturesVenue(FUTURES_BASE);
const COINM_VENUE = binanceCoinmVenue(COINM_BASE);
const TESTNET_VENUE = binanceTestnetVenue(SPOT_TESTNET_BASE);
const STREAMS = binanceStreams();

/** 有 catalog / history / snapshot 的市场：三个都可读。 */
const READABLE_MARKETS = [SPOT_MARKET, LINEAR_MARKET, INVERSE_MARKET] as const;

/** 执行 / 湖覆盖的市场。 */
const ALL_MARKETS = [SPOT_MARKET, LINEAR_MARKET, INVERSE_MARKET] as const;

/** Vela 周期 → 契约层周期。 */
const RESOLUTION_OF: Readonly<Record<string, Resolution>> = Object.freeze({
  '1': '1m',
  '5': '5m',
  '15': '15m',
  '30': '30m',
  '60': '1h',
  '240': '4h',
  D: '1d',
  W: '1w',
  M: '1M',
});

/** 契约层周期 → Vela；没有映射时 undefined。 */
const VELA_OF: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.entries(RESOLUTION_OF).map(([vela, resolution]) => [resolution, vela])),
);

/** 周期 → Vela 的查表函数（stream driver 只认这个形状）。 */
const velaOf = (timeframe: string): string | undefined => VELA_OF[timeframe];

/** 这个 venue 能如实验证的周期。 */
function resolutionsOf(venue: Venue): Resolution[] {
  return venue.timeframes.flatMap((vela) => {
    const resolution = RESOLUTION_OF[vela];
    return resolution === undefined ? [] : [resolution];
  });
}

/** 多个 venue 都支持的周期：合并切面只能声明交集，否则会投影出点不动的周期。 */
function sharedResolutions(venues: readonly Venue[]): Resolution[] {
  if (venues.length === 0) return [];
  const lists = venues.map((venue) => resolutionsOf(venue));
  return lists[0]!.filter((resolution) => lists.every((list) => list.includes(resolution)));
}

/** 旧 `FeedBar` → 契约层 `Bar`。 */
function toBar(bar: {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number;
  readonly quoteVolume?: number;
}) {
  return {
    eventTime: bar.time,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    ...(bar.volume === undefined ? {} : { volume: bar.volume }),
    ...(bar.quoteVolume === undefined ? {} : { amount: bar.quoteVolume }),
  } as never;
}

/** 市场 → 上游 venue。三个市场各有一个 origin，身份仍是同一个 `binance`。 */
function venueOfMarket(market: MarketKey): Venue {
  if (market === LINEAR_MARKET) return FUTURES_VENUE;
  if (market === INVERSE_MARKET) return COINM_VENUE;
  if (market === SPOT_MARKET) return SPOT_VENUE;
  // 旧 `Venue.bars` 不看 history.caps.markets；把失败码挂在错误上，HostFeed 的
  // `classifyError` 才能把它折成 not-covered，而不是 upstream-error。
  throw Object.assign(new Error(`binance: 不认识的市场 ${market}。`), { code: 'not-covered' });
}

/**
 * 行情面 ticker → 上游 symbol。
 *
 * 市场键已经是调用方的声明，所以反向永续直接按 DAPI 写法折 —— 从 ticker 形状再认
 * 一次会把「声明了 inverse 但 ticker 是规范写法 `BTC/USD`」折成 `BTCUSD`（少了
 * `_PERP`），上游只会回 400。
 */
function symbolOfMarket(market: MarketKey, ticker: string): string {
  return upstreamSymbolOf({
    symbol: ticker,
    ...(market === INVERSE_MARKET ? { contract: { margin: 'inverse' } } : {}),
  });
}

/**
 * 数据面错误分类：HTTP 状态挂在错误上（{@link assertHttpOk}），这里只翻译。
 *
 * 418 是 Binance 的「已封禁」，与 429 一样是限速，不是标的缺失；400/404 才是
 * 「上游没有这个标的/周期」。其余（5xx、超时、解析失败）都是上游故障。
 * @param error - `readBars` 抛出的异常。
 * @returns 核心的错误码。
 */
export function classifyBinanceHistoryError(
  error: unknown,
): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined {
  const status = typeof error === 'object' && error !== null
    ? (error as { status?: unknown }).status
    : undefined;
  const code = typeof error === 'object' && error !== null
    ? (error as { code?: unknown }).code
    : undefined;
  if (code === 'not-covered') return 'not-covered';
  if (status === 418 || status === 429) return 'rate-limited';
  if (status === 400 || status === 404) return 'not-covered';
  return 'upstream-error';
}

/** 一页 K 线：两个 venue 共用同一套窗口裁剪，只有 `request/parse` 不同。 */
async function readBars(venue: Venue, symbol: string, q: HistoryQuery, port: EgressPort): Promise<InvestBarPage> {
  const vela = velaOf(q.series.timeframe);
  if (vela === undefined) throw new Error(`binance 不支持周期 ${q.series.timeframe}。`);
  if (venue.request === undefined || venue.parse === undefined) {
    throw new Error(`binance venue ${venue.id} 没有 request/parse。`);
  }
  const limit = Math.max(1, q.limit ?? venue.maxLimit);
  const request = venue.request({
    ticker: symbol,
    timeframe: vela,
    from: q.from ?? 0,
    to: q.to ?? 0,
    limit,
  });
  const response = await port.fetchJson(request.url, request.init);
  // 非 2xx 要**抛**，而且把状态挂在错误上：classifyError 只认这个字段。
  assertHttpOk(response);
  const from = q.from ?? 0;
  const to = q.to ?? Number.MAX_SAFE_INTEGER;
  const inside = venue.parse(response.body).filter((bar) => bar.time >= from && bar.time <= to);
  const sliced = inside.length > limit ? inside.slice(inside.length - limit) : inside;
  return { bars: sliced.map(toBar) };
}

/** 周期与 pageSize 只由实际参与读的 venue 决定（合并切面取交集与最小值）。 */
function historyCapsOf(venues: readonly Venue[], markets: readonly MarketKey[]): HistoryFacet['caps'] {
  return {
    markets,
    timeframes: sharedResolutions(venues),
    pageSize: Math.min(...venues.map((venue) => venue.maxLimit)),
    adjust: ['none'],
    notCoveredStatus: [400, 404],
  };
}

/** 市场 → 市场键分派的 history 切面（`binance`）。 */
function mergedHistory(): HistoryFacet {
  return {
    caps: {
      ...historyCapsOf([SPOT_VENUE, FUTURES_VENUE, COINM_VENUE], READABLE_MARKETS),
      // 与 Finnhub 的 `crypto:spot` 同一可互换分组；不映射时现货会被拆成
      // `bars:history:spot`，场景页看起来只有一家。
      planes: { spot: 'crypto:spot' },
    },
    async fetch(q, port) {
      const market = marketOfSeries(q.series);
      return readBars(venueOfMarket(market), symbolOfMarket(market, q.series.symbol), q, port);
    },
    classifyError: classifyBinanceHistoryError,
  };
}

/**
 * 单上游的 history 切面（测试网）。
 *
 * 测试网的 K 线不是真实行情，标 `synthetic` 让它退出自动选源与场景统计：
 * 它和 `binance` 同市场、同 ticker 形状，混在一组会让冷探测把真实读判给测试网。
 */
function venueHistory(venue: Venue): HistoryFacet {
  return {
    caps: { ...historyCapsOf([venue], [SPOT_MARKET]), synthetic: true },
    async fetch(q, port) {
      return readBars(venue, q.series.symbol.trim(), q, port);
    },
    classifyError: classifyBinanceHistoryError,
  };
}

/** 目录行：三个市场的 ticker 形状由各自的 `parseSymbols` 决定（都带市场键）。 */
function catalogRowsOf(rows: readonly SymbolRow[], _market: MarketKey): readonly SymbolRow[] {
  return rows.map((row) => ({ ...row, status: 'TRADING' }));
}

/** 上游目录：`Venue` 的公开枚举面是 request/parse 两个函数（`symbols` 是可选捷径）。 */
async function venueRows(venue: Venue, port: EgressPort): Promise<readonly SymbolRow[]> {
  if (venue.symbols !== undefined) return venue.symbols({ fetchJson: port.fetchJson });
  if (venue.symbolsRequest === undefined || venue.parseSymbols === undefined) {
    throw new Error(`binance venue ${venue.id} 没有 symbols。`);
  }
  const request = venue.symbolsRequest();
  const response = await port.fetchJson(request.url, request.init);
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`Binance 目录接口返回 HTTP ${response.status}。`);
  }
  return venue.parseSymbols(response.body);
}

/** 目录切面：按 market 分派到对应的上游 `symbols`。 */
function catalogOf(
  venueOf: (market: MarketKey) => Venue,
  markets: readonly MarketKey[],
  group?: string,
): CatalogFacet {
  return {
    caps: { markets, ...(group === undefined ? {} : { group }) },
    async list(market, port) {
      const rows = await venueRows(venueOf(market), port);
      return catalogRowsOf(rows, market);
    },
  };
}

/** 一份 `ticker/24hr` 快照。 */
async function snapshotOfVenue(venue: Venue, port: EgressPort): Promise<readonly SnapshotTicker[]> {
  const tickers = venue.tickers;
  if (tickers === undefined) throw new Error(`binance venue ${venue.id} 没有 tickers。`);
  const request = tickers.request();
  const response = await port.fetchJson(request.url, request.init);
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`binance 快照 HTTP ${response.status}`);
  }
  return tickers.parse(response.body);
}

/** 把 venue 级快照显式适配成批量报价面（不做隐式 fallback）。 */
/**
 * 一行 24h 快照 → QuoteRow；只映射请求到的附加字段。
 * @param target - 报价目标（身份三字段）。
 * @param ticker - 快照行。
 * @param requested - 请求字段集合。
 * @param asOf - 快照时刻。
 * @returns 行情行。
 */
export function snapshotRowOf(
  target: QuoteTarget,
  ticker: SnapshotTicker,
  requested: ReadonlySet<string>,
  asOf: number,
): QuoteRow {
  const cells: Record<string, number> = {};
  for (const key of ['open', 'high', 'low'] as const) {
    const value = ticker[key];
    if (value !== undefined && requested.has(key)) cells[key] = value;
  }
  return {
    ...target,
    price: ticker.price,
    ...(ticker.prevClose === undefined || !requested.has('prev-close') ? {} : { prevClose: ticker.prevClose }),
    ...(ticker.changePct === undefined ? {} : { pct: ticker.changePct }),
    ...(ticker.quoteVolume === undefined ? {} : { amount: ticker.quoteVolume }),
    ...(ticker.volume === undefined || !requested.has('volume') ? {} : { volume: ticker.volume }),
    ...(Object.keys(cells).length === 0 ? {} : { cells }),
    timestamp: asOf,
  };
}

function quoteOf(snapshot: SnapshotFacet): QuoteFacet {
  return {
    caps: { markets: snapshot.caps.markets ?? READABLE_MARKETS, fields: ['open', 'high', 'low'] },
    async quote(targets, port, options) {
      const requested = new Set(options?.fields ?? []);
      const page = await snapshot.read(port);
      const byTicker = new Map(page.tickers.map((ticker) => [ticker.ticker, ticker]));
      const rows: QuoteRow[] = [];
      const missing: QuoteTarget[] = [];
      for (const target of targets) {
        const quote = byTicker.get(target.ticker);
        if (quote === undefined) {
          missing.push(target);
          continue;
        }
        rows.push(snapshotRowOf(target, quote, requested, page.asOf));
      }
      return { rows, asOf: page.asOf, ...(missing.length === 0 ? {} : { missing }) };
    },
  };
}

/** 合并快照：现货原样，USDⓈ-M 行加市场键前缀（两个市场才都落得进唯一市场判定）。 */
function mergedSnapshot(): SnapshotFacet {
  return {
    caps: { markets: [...READABLE_MARKETS] },
    async read(port) {
      /*
       * 三个 origin 一起读：任一个不可达就整份失败，与「fapi 挂了现货快照也失败」
       * 同一条纪律。不静默返回半份 —— 缺一个市场的 tickers 会被读成「它没有标的」。
       */
      const [spot, usdm, coinm] = await Promise.all([
        snapshotOfVenue(SPOT_VENUE, port),
        snapshotOfVenue(FUTURES_VENUE, port),
        snapshotOfVenue(COINM_VENUE, port),
      ]);
      return {
        tickers: [
          ...spot,
          // 快照行用**规范标的**（不带市场键）：Router 会先剥掉 instrument 的市场键再比对。
          ...usdm,
          // COIN-M 的 ticker（`BTCUSD_PERP`）已经自证市场，不加前缀。
          ...coinm,
        ],
        asOf: Date.now(),
      };
    },
  };
}

/** 单上游快照（测试网）。 */
function venueSnapshot(venue: Venue): SnapshotFacet {
  return {
    caps: { markets: [SPOT_MARKET] },
    async read(port) {
      return { tickers: await snapshotOfVenue(venue, port), asOf: Date.now() };
    },
  };
}

/** 合并推送：一条连接只装一个市场的频道，建连时按 ticker 挑上游。 */
function mergedStream(privateFacet?: StreamFacet): StreamFacet {
  const publicFacet: StreamFacet = {
    caps: {
      channels: ['bars', 'ticker', 'trades', 'orderbook', 'markPrice', 'fundingRate', 'liquidations', 'bidsAsks'],
      markets: [...READABLE_MARKETS],
      // 这三项只在永续/币本位存在；spot 订阅在 Hub 入口就拒，不会拖垮同 slot 的 bars。
      channelMarkets: {
        markPrice: [LINEAR_MARKET, INVERSE_MARKET],
        fundingRate: [LINEAR_MARKET, INVERSE_MARKET],
        liquidations: [LINEAR_MARKET, INVERSE_MARKET],
      },
      // driver 只映射这 9 档；不声明的话 Hub 会接受 `2h`/`6h` 这类订阅，
      // 但 connect 映射不出频道，订阅者只能永远等下一帧。
      timeframes: sharedResolutions([SPOT_VENUE, FUTURES_VENUE, COINM_VENUE]),
      unwatch: true,
      push: true,
      /*
       * 同市场才共享一条物理连接；USDⓈ-M 还要再按上游分流路径拆开 ——
       * 未指定 /public 或 /market 的连接只收 Public 类数据，K 线/报价/逐笔
       * 会静默无帧（2026-04 的分流迁移）。
       */
      connKey: (spec) => {
        const market = marketOfSeries(spec.series);
        // COIN-M 盘口连接建立时必须加载每张面值，不能并入先启动的纯成交流。
        if (market === INVERSE_MARKET && (spec.channel === 'orderbook' || spec.channel === 'bidsAsks')) {
          return `${SOURCE_IDS.main}:${market}#depth`;
        }
        const tier = market !== LINEAR_MARKET
          ? 'all'
          : spec.channel === 'orderbook' || spec.channel === 'bidsAsks' ? 'public' : 'market';
        return `${SOURCE_IDS.main}:${market}#${tier}`;
      },
    },
    connect: connectBinanceMarkets(
      {
        [SPOT_MARKET]: STREAMS.spot,
        [LINEAR_MARKET]: { public: STREAMS.futuresPublic, market: STREAMS.futures },
        [INVERSE_MARKET]: STREAMS.coinm,
      },
      velaOf,
      // 币本位的深度/最优买卖档是「张」，要靠合约面值折成「币」。
      { loadContractSizes: (port) => coinmContractSizes(port) },
    ),
  };
  if (privateFacet === undefined) return publicFacet;
  const privateChannels = new Set(privateFacet.caps.channels);
  return {
    caps: {
      channels: [...new Set([...publicFacet.caps.channels, ...privateFacet.caps.channels])],
      ...(publicFacet.caps.markets === undefined ? {} : { markets: publicFacet.caps.markets }),
      ...(publicFacet.caps.timeframes === undefined ? {} : { timeframes: publicFacet.caps.timeframes }),
      ...(publicFacet.caps.channelMarkets === undefined && privateFacet.caps.channelMarkets === undefined
        ? {}
        : { channelMarkets: { ...publicFacet.caps.channelMarkets, ...privateFacet.caps.channelMarkets } }),
      unwatch: publicFacet.caps.unwatch && privateFacet.caps.unwatch,
      push: publicFacet.caps.push === true && privateFacet.caps.push !== false,
      connKey: (spec) => privateChannels.has(spec.channel)
        ? privateFacet.caps.connKey(spec)
        : publicFacet.caps.connKey(spec),
    },
    connect(init) {
      const owners = new Set(init.specs.map((spec) => privateChannels.has(spec.channel) ? 'private' : 'public'));
      if (owners.size !== 1) {
        throw Object.assign(new Error('binance: 一条连接不能混用公开与私有通道'), { code: 'bad-args' });
      }
      return owners.has('private') ? privateFacet.connect(init) : publicFacet.connect(init);
    },
  };
}

/** 测试网推送（独立上游、独立连接）。 */
function testnetStream(): StreamFacet {
  return {
    caps: {
      channels: ['bars', 'ticker', 'trades', 'orderbook', 'bidsAsks'],
      markets: [SPOT_MARKET],
      timeframes: resolutionsOf(TESTNET_VENUE),
      unwatch: true,
      connKey: () => `${SOURCE_IDS.testnet}#public`,
    },
    connect: connectBinanceMarketStream(STREAMS.testnet, velaOf),
  };
}

/**
 * 详情切面：盘口支持 WS 推送，profile/news 走同一个 provider。
 *
 * `provider.accepts` 同时认线上与测试网；若主/测试网各注册一份，两份都会接受同一个
 * venue，核心按 priority 选中主 provider，测试网请求会落到线上详情（500 时上游
 * 还会被打两次）。所以每个 manifest 的切面只认自己的 venue。
 * @param venueId - 这份 manifest 的 venue id。
 * @returns 只接受该 venue 的详情切面。
 */
function detailOf(venueId: string): DetailFacet {
  const provider = binanceDetailProvider();
  return {
    caps: { sections: ['news', 'profile'], planes: ['crypto:spot', 'crypto:perp'] },
    priority: provider.priority ?? 100,
    planeOf: (ref) => {
      const identity = ref.market === undefined ? undefined : marketOfKey(ref.market);
      const family = identity?.family ?? ref.family ?? 'spot';
      return family === 'perp' ? 'crypto:perp' : 'crypto:spot';
    },
    accepts: (ref) => ref.venue === venueId && provider.accepts({
      venue: ref.venue,
      ticker: ref.symbol,
      ...(ref.market === undefined ? {} : { market: ref.market }),
      ...(ref.family === undefined ? {} : { family: ref.family }),
      ...(ref.assetClass === undefined ? {} : { assetClass: ref.assetClass }),
    }),
    profile: (q, ports) => provider.profile!(q, ports),
    news: (q, ports) => provider.news!(q, ports),
    live: (section, q, ports, onResult) => provider.live!(section, q, ports, onResult),
  };
}

/**
 * 湖里的读身份：ticker 大小写归一，线性永续先摘市场键前缀。
 *
 * 两个方向都要给：写入按上游写法（`BTCUSDT`），目录把湖名录折回规范标的时按
 * `canonical`（`BTC/USDT`）。只给一个方向会让同一只标的在目录里占两行。
 */
function lakeMap(
  marketType: string,
  market: MarketKey,
  ticker: (ticker: string) => string,
) {
  return {
    venue: 'binance',
    marketType,
    ticker,
    canonical: (symbol: string) => canonicalSymbolOf(market, symbol) ?? symbol,
  };
}

/** 合并湖切面：一个 manifest 三个驱动（spot / linear-usdt / inverse-btc）。 */
function mergedLake(): LakeFacet {
  return {
    caps: {
      markets: [...ALL_MARKETS],
      kinds: ['trade'],
      calendars: Object.fromEntries(ALL_MARKETS.map((market) => [market, TWENTY_FOUR_SEVEN_CALENDAR])) as Readonly<Record<MarketKey, MarketCalendar>>,
      // 三个驱动各自的预算不同（现货 1200、两个衍生品 2400）；切面只声明最保守的
      // 那个，避免把「一个驱动能打多少」误读成「整个切面能打多少」。
      weightPerMinute: 1200,
    },
    /*
     * 三个市场都能热读：历史切面覆盖它们，回填进湖的数据有出口。
     * （`backfillOnlyMarkets` 是「只采集不读」的豁免，现在一个都不需要。）
     */
    maps: {
      [SPOT_MARKET]: lakeMap('spot', SPOT_MARKET, (ticker) => upstreamSymbolOf({ symbol: ticker }).toUpperCase()),
      [LINEAR_MARKET]: lakeMap(LINEAR_MARKET, LINEAR_MARKET, (ticker) => upstreamSymbolOf({ symbol: ticker }).toUpperCase()),
      [INVERSE_MARKET]: lakeMap(INVERSE_MARKET, INVERSE_MARKET, (ticker) => upstreamSymbolOf({ symbol: ticker, contract: { margin: 'inverse' } }).toUpperCase()),
    },
    create(port) {
      const http = port.fetchJson as never;
      const spot = createBinanceSpotLakeDriver(http);
      const usdmBars = createBinanceUsdmDriver(http);
      const usdm = {
        id: 'binance',
        marketTypes: [LINEAR_MARKET] as const,
        kinds: ['trade'] as const,
        bars: usdmBars,
        volumeOf: createBinanceDerivativeVolumeLookup(http, 'futures'),
        funding: createBinanceUsdmFunding(http),
      };
      const coinmBars = createBinanceCoinmDriver(http);
      const coinm = {
        id: coinmBars.id,
        marketTypes: coinmBars.marketTypes,
        kinds: coinmBars.kinds,
        bars: coinmBars,
        volumeOf: createBinanceDerivativeVolumeLookup(http, 'coinm'),
      };
      return [spot, usdm, coinm];
    },
  };
}

/** 一个身份 + 三个市场。 */
function mainManifest(execution: ExecutionFacet | undefined, privateStream?: StreamFacet): VenueManifest {
  return {
    id: SOURCE_IDS.main,
    display: { zh: 'Binance', en: 'Binance' },
    description: {
      zh: 'Binance 现货与 USDⓈ-M / COIN-M 永续公开行情',
      en: 'Binance spot and USDⓈ-M / COIN-M perpetual public data',
    },
    assetClass: 'crypto',
    // 币种 logo 走 Ledger 的公开 CDN；模板过 `/sources`，由客户端逐标的渲染。
    symbolIcon: 'https://crypto-icons.ledger.com/{base}.png',
    // Binance 是手工维护的已知源,允许进全局 symbol search / 动态分组。
    dynamicScreen: true,
    // 展示/筛选仍按现货写;市场轴由 markets[] 表达。
    marketType: 'spot',
    order: 0,
    defaultMarket: SPOT_MARKET,
    defaultInstrument: { market: SPOT_MARKET, ticker: 'BTC/USDT' },
    markets: [
      {
        family: 'spot',
        display: { zh: '现货', en: 'Spot' },
        symbols: { matches: isSpotTicker },
      },
      {
        family: 'perp',
        contract: { margin: 'linear', settle: 'USDT' },
        display: { zh: 'USDⓈ-M 永续', en: 'USDⓈ-M perpetual' },
        symbols: { matches: isPerpTicker },
      },
      {
        family: 'perp',
        contract: { margin: 'inverse', settle: 'BTC' },
        display: { zh: 'COIN-M 永续', en: 'COIN-M perpetual' },
        symbols: { matches: isInverseTicker },
      },
    ],
    facets: {
      catalog: catalogOf(venueOfMarket, READABLE_MARKETS, 'binance'),
      history: mergedHistory(),
      snapshot: mergedSnapshot(),
      quote: quoteOf(mergedSnapshot()),
      detail: detailOf(SOURCE_IDS.main),
      stream: mergedStream(privateStream),
      lake: mergedLake(),
      ...(execution === undefined ? {} : { execution }),
    },
  };
}

/** 测试网：独立上游，保留独立身份。 */
function testnetManifest(): VenueManifest {
  return {
    id: SOURCE_IDS.testnet,
    display: { zh: 'Binance 测试网', en: 'Binance Testnet' },
    description: { zh: 'Binance 现货测试网公开行情', en: 'Binance Spot Testnet public data' },
    assetClass: 'crypto',
    symbolIcon: 'https://crypto-icons.ledger.com/{base}.png',
    dynamicScreen: true,
    marketType: 'spot',
    order: 4,
    markets: [{
      family: 'spot',
      display: { zh: '测试网现货', en: 'Testnet spot' },
      symbols: { matches: isSpotTicker },
    }],
    facets: {
      catalog: catalogOf(() => TESTNET_VENUE, [SPOT_MARKET]),
      history: venueHistory(TESTNET_VENUE),
      snapshot: venueSnapshot(TESTNET_VENUE),
      quote: quoteOf(venueSnapshot(TESTNET_VENUE)),
      // 测试网不注册详情：资讯/币种资料是真实市场的，把它列进场景会和真实源
      // 抢同一个候选位（测试网 ticker 也读不到真实资讯）。测试网标的仍可由
      // coindesk / theblock / coingecko 的 detail 切面服务。
      stream: testnetStream(),
    },
  };
}

/**
 * 两份公开行情 manifest：合并后的 `binance` 与独立的 `binance-testnet`。
 * @param execution - 合并后的单份执行切面；测试网不参与。
 * @returns 顺序稳定：主身份在前。
 */
export function binanceManifests(
  execution?: ExecutionFacet,
  daily?: ExecutionFacet,
  privateStream?: StreamFacet,
): readonly VenueManifest[] {
  const manifests = [mainManifest(execution, privateStream), testnetManifest()];
  if (daily !== undefined) manifests.push(dailyManifest(daily));
  return manifests;
}

/**
 * 日线变体：身份是 `binance-1d`，行情仍读 `binance/spot` 的 **1d** 序列。
 *
 * 核心按 `(venue, market, mode)` 投影执行器，同一个 `binance:spot` 放不下第二个
 * 模拟盘；`-1d` 后缀让执行器 id 变成 `paper:binance:spot:1d`，与全周期执行器
 * 并存而不冲突。它只声明执行面：读行情走共享的湖，不重复注册驱动。
 */
function dailyManifest(execution: ExecutionFacet): VenueManifest {
  return {
    id: 'binance-1d',
    display: { zh: 'Binance 日线', en: 'Binance Daily' },
    description: {
      zh: '只用日线的 Binance 现货模拟执行器',
      en: 'Binance spot paper executor on daily bars',
    },
    assetClass: 'crypto',
    marketType: 'spot',
    order: 1,
    defaultMarket: SPOT_MARKET,
    markets: [
      {
        family: 'spot',
        display: { zh: '现货（日线）', en: 'Spot (daily)' },
        symbols: { matches: isSpotTicker },
      },
      {
        family: 'perp',
        contract: { margin: 'linear', settle: 'USDT' },
        display: { zh: 'USDⓈ-M 永续（日线）', en: 'USDⓈ-M perpetual (daily)' },
        symbols: { matches: isPerpTicker },
      },
      {
        family: 'perp',
        contract: { margin: 'inverse', settle: 'BTC' },
        display: { zh: 'COIN-M 永续（日线）', en: 'COIN-M perpetual (daily)' },
        symbols: { matches: isInverseTicker },
      },
    ],
    facets: { execution },
  };
}

/** 契约周期 → Vela（测试/诊断用）。 */
export function binanceVelaOf(resolution: Resolution): string | undefined {
  return VELA_OF[resolution];
}
