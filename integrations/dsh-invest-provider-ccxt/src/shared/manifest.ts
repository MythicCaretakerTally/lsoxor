// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * CCXT 的 curated manifest：一个源一份 catalog + history。
 *
 * **能力边界**：本 provider 只声明 `spot` 与永续（`linear` / `inverse`）。
 * future / option 的 expiry、strike 不在 ccxt 的**静态**元数据里（要 `loadMarkets`
 * 之后才有），静态注册只能给出半张表；所以它们一律不注册 —— 这是本 provider 的
 * 能力边界，不是核心的错误。同理，settle 也不再猜：静态元数据里没有结算币时，
 * 那个市场的键就是不知道，宁可不注册，也不写一个可能错的 `linear-usdt` /
 * `inverse-btc`。
 *
 * 长尾交易所**不在**这里：它们的 `market: 'any'` 混着多种市场身份，不能诚实地折成
 * 一个 `marketKey`；宽进宽出会把「未知」写成「已知」。长尾由 `ccxtLongTailManifests`
 * 按发现结果逐条注册（能表达的市场逐个保留，一个都不剩就不注册该 venue），不再有
 * 旧注册面。
 *
 * @module dsh-invest-provider-ccxt/shared/manifest
 */

import { marketOfKey } from 'dsh-invest/identity';
import { marketKey, executorIdOf } from 'dsh-invest/identity';
import type {
  Bar,
  CatalogFacet,
  EgressPort,
  HistoryFacet,
  QuoteFacet,
  QuoteRow,
  QuoteTarget,
  ExecutionFacet,
  ExecutionMode,
  LakeFacet,
  MarketCalendar,
  MarketDecl,
  MarketKey,
  Resolution,
  StreamChannel,
  StreamFacet,
  StreamSpec,
  SymbolGrammar,
  SymbolRow,
  Venue,
  VenueManifest,
} from 'dsh-invest';
import { TWENTY_FOUR_SEVEN_CALENDAR } from './calendar.ts';
import { createCcxtExecutorFactory } from '../host/executors.ts';
import { ccxtCredentials, credentialConfig, type CredentialStoreFactory } from '../host/exchange.ts';
import { ccxtExecutorModes, createCcxtExchangeAdapter, credentialFieldsOf, executorIdFor } from '../host/exchange.ts';
import { createCcxtBarSource, encodeLakeSymbol, weightPerMinuteOf } from '../host/lake.ts';
import { createCcxtPaperExecutor } from '../host/paper.ts';
import { createCcxtPaperPublic } from '../host/paper-public.ts';
import { createCcxtPaperAccountData } from '../host/paper-account.ts';
import { hyperliquidStream } from '../host/channels.ts';
import { connectCcxtStream } from '../host/stream-driver.ts';
import {
  connectCcxtProBalance, connectCcxtProBars, connectCcxtProBidsAsks, connectCcxtProFundingRate,
  connectCcxtProLiquidations, connectCcxtProMarkPrice, connectCcxtProMyTrades,
  connectCcxtProOrderBook, connectCcxtProOrders, connectCcxtProPositions, connectCcxtProTicker, connectCcxtProTrades,
} from '../host/stream-pro.ts';
import { CCXT_TIMEFRAMES, ccxtVenue, classifyCcxtError, createClientCache, loadCcxtExchange, loadCcxtProExchange } from '../host/venue.ts';
import {
  DEFAULT_TIMEFRAMES,
  exchangeIdOfVenue,
  SOURCES,
  timeframesOf,
  venueIdOfExchange,
  type CcxtSource,
} from './descriptor.ts';
import type { CcxtExchangeInfo, CcxtExecutionHas } from '../host/discovery.ts';
import { canonicalMarketKeyOf, resolvedMarketTypes } from '../host/discovery.ts';
import { ccxtVelaTimeframes, NATIVE_VENUE_IDS } from './catalog.ts';

/** Vela → 契约层；`360` 这类 ccxt 周期现在有写法了（Task 1）。 */
const RESOLUTION_OF: Readonly<Record<string, Resolution>> = Object.freeze({
  '1': '1m',
  '3': '3m',
  '5': '5m',
  '15': '15m',
  '30': '30m',
  '60': '1h',
  '120': '2h',
  '240': '4h',
  '360': '6h',
  '480': '8h',
  '720': '12h',
  D: '1d',
  W: '1w',
  M: '1M',
  '3M': '3M',
});

/** 契约层 → Vela。 */
const VELA_OF: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.entries(RESOLUTION_OF).map(([vela, resolution]) => [resolution, vela])),
);

/** Vela 周期 → 契约层周期；只保留两边都有的档位。 */
function resolutionsFrom(vela: readonly string[]): Resolution[] {
  return vela.flatMap((timeframe) => {
    const resolution = RESOLUTION_OF[timeframe];
    return resolution === undefined ? [] : [resolution];
  });
}

/** 一条源没拿到发现结果时能如实验证的周期。 */
function resolutionsOf(source: CcxtSource): Resolution[] {
  return resolutionsFrom(timeframesOf(source));
}

/** 市场身份的展示文案。 */
function displayOf(market: string): { zh: string; en: string } {
  if (market === 'spot') return { zh: '现货', en: 'Spot' };
  const [margin, settle = ''] = market.split('-');
  if (margin === 'linear' || margin === 'inverse') {
    return { zh: `${settle.toUpperCase()} 永续`, en: `${settle.toUpperCase()} perpetual` };
  }
  return { zh: market, en: market };
}

/**
 * 把 ccxt 的 market 字符串折成 manifest 的市场声明。
 *
 * 永续的语法比「带冒号」更严：冒号后必须是**结算币本身**，不能带 `-`。ccxt 的
 * 交割合约写作 `BTC/USDT:USDT-251226`、期权写作 `BTC/USD:BTC-251226-30000-C`，
 * 只判 `includes(':')` 会把它们塞进 spot/linear 目录。结算币也参与匹配：同一家
 * 交易所的 `BTC/USD:BTC` 属于 inverse-btc，不该出现在 linear-usdt 里。
 * @param market - `spot` / `linear-usdc` / `inverse-btc` …
 * @returns family + contract；`any`、future / option 或未知形状直接抛。
 */
export function ccxtSymbolGrammar(market: string): SymbolGrammar {
  if (market === 'spot') {
    return { matches: (ticker) => !ticker.includes(':') && !ticker.includes('-') };
  }
  if (market.startsWith('linear') || market.startsWith('inverse')) {
    // 规范市场键（`linear-usdc`）→ 结算币：只有 `marketOfKey` 该读这份语法。
    const settle = marketOfKey(market)?.contract?.settle;
    return {
      matches: (ticker) => {
        const at = ticker.indexOf(':');
        if (at <= 0) return false;
        const pair = ticker.slice(0, at);
        const suffix = ticker.slice(at + 1);
        // `-` 表示到期日/行权价段：交割与期权都不是永续。
        if (pair.includes('-') || suffix === '' || suffix.includes('-')) return false;
        return settle === undefined || settle === '' || settle === 'UNKNOWN'
          ? true
          : suffix.toUpperCase() === settle;
      },
    };
  }
  if (market.startsWith('future-') || market.startsWith('option-')) {
    throw new Error(`ccxt: 不注册 ${market.split('-')[0]} 市场（expiry/strike 不在静态元数据里，本 provider 只声明 spot / 永续）`);
  }
  throw new Error(`ccxt: 不认识的 market '${market}'（长尾的 'any' 不能折成一个 marketKey）`);
}

/**
 * 一个市场身份的声明。
 *
 * settle 只能来自 ccxt 的静态元数据（`options.defaultSettle` 或显式的
 * `linear-usdc`）。以前这里缺 settle 时补 USDT/BTC「保守默认」，但猜错的方向与
 * 结算币会产出指向另一条序列的 marketKey —— 缺席比错误的键更容易发现。
 * `resolvedMarketTypes` 会把 `linear-unknown` 折成 `linear`，同样落在这一档。
 * 「能不能注册」与适配器/执行面共用 {@link canonicalMarketKeyOf} 一份判据。
 *
 * @throws settle 未知、future / option 或未知形状时抛（本 provider 只声明 spot / 永续）。
 */
export function ccxtMarketDecl(market: string): MarketDecl {
  const key = canonicalMarketKeyOf(market);
  if (key === undefined) {
    if (market.startsWith('future-') || market.startsWith('option-')) {
      // 与 grammar 同一个答案：不注册。显式抛是为了让调用方看见边界，而不是静默半张表。
      throw new Error(`ccxt: 不注册 ${market.split('-')[0]} 市场（expiry/strike 不在静态元数据里，本 provider 只声明 spot / 永续）`);
    }
    if (market.startsWith('linear') || market.startsWith('inverse')) {
      throw new Error(`ccxt: market '${market}' 的 settle 未知，不注册（不按 USDT/BTC 猜）`);
    }
    throw new Error(`ccxt: 不认识的 market '${market}'（长尾的 'any' 不能折成一个 marketKey）`);
  }
  if (key === 'spot') {
    return { family: 'spot', display: displayOf(key), symbols: ccxtSymbolGrammar(key) };
  }
  const identity = marketOfKey(key);
  if (identity === undefined || identity.family !== 'perp' || identity.contract === undefined) {
    throw new Error(`ccxt: 不认识的 market '${key}'`);
  }
  return {
    family: 'perp',
    contract: identity.contract,
    display: displayOf(key),
    symbols: ccxtSymbolGrammar(key),
  };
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
}): Bar {
  return {
    eventTime: bar.time as Bar['eventTime'],
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    ...(bar.volume === undefined ? {} : { volume: bar.volume }),
    ...(bar.quoteVolume === undefined ? {} : { amount: bar.quoteVolume }),
  };
}

/** 历史切面：委托 `ccxtVenue.bars`（它自己管 ccxt 客户端与周期表）。 */
function historyOf(
  venue: Venue,
  caps: {
    readonly timeframes: readonly Resolution[];
    readonly pageSize: number;
    readonly planes?: NonNullable<HistoryFacet['caps']['planes']>;
  },
): HistoryFacet {
  return {
    caps: {
      timeframes: caps.timeframes,
      pageSize: caps.pageSize,
      adjust: ['none'],
      notCoveredStatus: [],
      ...(caps.planes === undefined ? {} : { planes: caps.planes }),
    },
    async fetch(q, port: EgressPort) {
      const vela = VELA_OF[q.series.timeframe];
      if (vela === undefined) throw new Error(`ccxt 不支持周期 ${q.series.timeframe}。`);
      if (venue.bars === undefined) throw new Error(`ccxt venue ${venue.id} 没有 bars。`);
      const limit = Math.max(1, q.limit ?? caps.pageSize);
      const from = q.from ?? 0;
      const to = q.to ?? Number.MAX_SAFE_INTEGER;
      const bars = await venue.bars(
        { ticker: q.series.symbol, timeframe: vela, from, to, limit },
        { fetchJson: port.fetchJson },
      );
      const inside = bars.filter((bar) => bar.time >= from && bar.time <= to);
      const sliced = inside.length > limit ? inside.slice(inside.length - limit) : inside;
      return { bars: sliced.map(toBar) };
    },
    // 核心把这份 classifier 投影到 `Venue.classifyError`：429 → rate-limited，
    // 未知 symbol → not-covered，不再一律折成 502。
    classifyError: classifyCcxtError,
  };
}

/** 市场声明接受的 ticker（显式数组或纯谓词）。 */
function acceptsSymbol(decl: MarketDecl, ticker: string): boolean {
  return 'matches' in decl.symbols ? decl.symbols.matches(ticker) : decl.symbols.includes(ticker);
}

/**
 * 目录切面：委托 `ccxtVenue.symbols`，再按**被请求的市场**过滤。
 *
 * 长尾交易所的 venue 用 `market: 'any'` 枚举全部市场（一张表里 spot / 永续 /
 * 交割 / 期权混在一起），所以不按 manifest 的市场语法过滤就会把 `future-...` /
 * `option-...` 行塞进 spot/linear 目录 —— 每一行都点不动，因为 history 只声明了
 * spot / 永续。过滤用声明本身的 grammar，不另写第二份判据。
 * @param venue - 已按它的选项枚举过的 ccxt venue。
 * @param markets - 这份 manifest 声明的市场。
 * @returns 按市场过滤的目录切面。
 */
export function catalogOf(venue: Venue, markets: readonly MarketDecl[]): CatalogFacet {
  // 同一家交易所的多个市场共用刷新窗口；与原生 provider 用同一个 group 合并。
  const group = exchangeIdOfVenue(venue.id);
  return {
    caps: { markets: markets.map(marketKeyOf), ...(group === undefined ? {} : { group }) },
    async list(market, port): Promise<readonly SymbolRow[]> {
      if (venue.symbols === undefined) throw new Error(`ccxt venue ${venue.id} 没有 symbols。`);
      const decl = markets.find((one) => marketKeyOf(one) === market);
      if (decl === undefined) throw new Error(`ccxt venue ${venue.id} 没有市场 ${market} 的目录。`);
      const rows = await venue.symbols({ fetchJson: port.fetchJson });
      return rows
        .filter((row) => acceptsSymbol(decl, row.ticker))
        .map((row) => ({
          ticker: row.ticker,
          ...(row.description === undefined ? {} : { description: row.description }),
          ...(row.type === undefined ? {} : { type: row.type }),
          ...(row.mintick === undefined ? {} : { mintick: row.mintick }),
          // ccxt 把「不知道能不能交易」写成 inactive;别在目录里抬成 TRADING。
          status: row.status ?? 'TRADING',
        }));
    },
  };
}

/** 一条 CCXT Pro 的 bars 切面；`connKey` 按 symbol+timeframe 分开，一条连接只装一个。 */
/** 契约层周期 → ccxt unified 周期（经 Vela）。 */
function ccxtTimeframeOf(timeframe: string): string | undefined {
  const vela = VELA_OF[timeframe];
  return vela === undefined ? undefined : CCXT_TIMEFRAMES[vela];
}

/**
 * CCXT Pro 的推送切面：bars / ticker / trades 共用一个 facet，按 `channel` 分流。
 *
 * 每个通道的 `connKey` 必须不同：一条 slot 只装一种帧，否则 Hub 的帧泵会把
 * ticker 投给 bars 的 topic。
 */
function proStream(
  venueId: string,
  channels: readonly StreamChannel[],
  timeframes: readonly Resolution[],
  info: CcxtExchangeInfo,
  credentialStore?: CredentialStoreFactory,
): StreamFacet {
  // 公共通道共用一份 Pro 客户端（一个工作区/交易所一个），避免各建一份市场缓存。
  const clients = createClientCache(loadCcxtProExchange);
  const bars = connectCcxtProBars(ccxtTimeframeOf, undefined, clients);
  const ticker = connectCcxtProTicker(undefined, clients);
  const trades = connectCcxtProTrades(undefined, clients);
  const orderBook = connectCcxtProOrderBook(undefined, clients);
  const markPrice = connectCcxtProMarkPrice(undefined, clients);
  const fundingRate = connectCcxtProFundingRate(undefined, clients);
  const liquidations = connectCcxtProLiquidations(undefined, clients);
  const bidsAsks = connectCcxtProBidsAsks(undefined, clients);
  /*
   * 私有通道按 credentialRef 读凭据；读不到就拒绝订阅。凭据引用是连接 id
   * （`testnet:<id>` 走测试网），不是密钥本身。
   */
  const wantsPrivate = channels.some((channel) =>
    channel === 'balance' || channel === 'orders' || channel === 'positions' || channel === 'myTrades');
  const credentials = credentialStore === undefined || !wantsPrivate
    ? undefined
    : ccxtCredentials(info, credentialStore);
  const authOf = credentials === undefined ? undefined : async (spec: StreamSpec) => {
    const ref = spec.credentialRef;
    if (ref === undefined || ref.trim() === '') return undefined;
    const testnet = ref.startsWith('testnet:');
    const id = testnet ? ref.slice('testnet:'.length) : ref;
    if (id.trim() === '' || (testnet && !info.sandbox)) return undefined;
    const values = credentialConfig(info, await credentials.read({ id, mode: testnet ? 'testnet' : 'live' }) ?? {});
    return info.requiredCredentials.length && info.requiredCredentials.every((key) => values[key]) ? values : undefined;
  };
  const balance = authOf === undefined ? undefined : connectCcxtProBalance(authOf, undefined, clients);
  const orders = authOf === undefined ? undefined : connectCcxtProOrders(authOf, undefined, clients);
  const positions = authOf === undefined ? undefined : connectCcxtProPositions(authOf, undefined, clients);
  const myTrades = authOf === undefined ? undefined : connectCcxtProMyTrades(authOf, undefined, clients);
  return {
    caps: {
      channels,
      ...(channels.includes('bars') ? { timeframes } : {}),
      // 三种驱动都真的发退订帧；说 false 只会让 Hub 白关连接。
      unwatch: true,
      push: true,
      connKey: (spec) => {
        // Pro 驱动每条连接只向首个 spec.key 发帧，票据和模拟盘可能订阅不同深度。
        if (spec.channel === 'orderbook' || spec.channel === 'trades') {
          return JSON.stringify([venueId, spec.channel, spec.series.symbol, spec.series.family,
            spec.series.contract, spec.series.timeframe, spec.session ?? 'regular', spec.depth, spec.limit]);
        }
        if (spec.channel === 'bars') {
          return `${venueId}#bars#${spec.series.symbol}#${VELA_OF[spec.series.timeframe] ?? ''}`;
        }
        // 强平是全市场一条流，symbol 固定为 `*`；其余按标的。
        if (spec.channel === 'liquidations') return `${venueId}#liquidations#*`;
        // 私有流必须按凭据分开：两个账户共用一条连接会收到第一个账户的帧。
        const credential = spec.credentialRef ?? '';
        return `${venueId}#${spec.channel}#${credential}#${spec.series.symbol}`;
      },
    },
    async connect(init) {
      const channel = init.specs[0]?.channel;
      if (channel === 'bars') return bars(init);
      if (channel === 'ticker') return ticker(init);
      if (channel === 'trades') return trades(init);
      if (channel === 'orderbook') return orderBook(init);
      if (channel === 'markPrice') return markPrice(init);
      if (channel === 'fundingRate') return fundingRate(init);
      if (channel === 'liquidations') return liquidations(init);
      if (channel === 'bidsAsks') return bidsAsks(init);
      if (channel === 'balance' && balance !== undefined) return balance(init);
      if (channel === 'orders' && orders !== undefined) return orders(init);
      if (channel === 'positions' && positions !== undefined) return positions(init);
      if (channel === 'myTrades' && myTrades !== undefined) return myTrades(init);
      throw new Error(`ccxt: 不支持的通道 ${String(channel)}`);
    },
  };
}

/**
 * 推送能力来自发现：`has.watchOHLCV` / `watchTicker` / `watchTrades` 各声明一个通道。
 *
 * 发现前（curated 的首次注册）只有 Hyperliquid 的手写描述；发现完成后
 * `handle.replace` 会把有 Pro 推送的交易所换成 {@link proStream}。
 */
function channelsOf(info: CcxtExchangeInfo, credentialStore?: CredentialStoreFactory): StreamChannel[] {
  const channels: StreamChannel[] = [];
  if (info.hasWatchOHLCV === true) channels.push('bars');
  if (info.hasWatchTicker === true) channels.push('ticker');
  if (info.hasWatchTrades === true) channels.push('trades');
  if (info.hasWatchOrderBook === true) channels.push('orderbook');
  if (info.hasWatchMarkPrice === true) channels.push('markPrice');
  if (info.hasWatchFundingRate === true) channels.push('fundingRate');
  if (info.hasWatchLiquidations === true) channels.push('liquidations');
  if (info.hasWatchBidsAsks === true) channels.push('bidsAsks');
  // 没有凭据存储就不声明私有通道：声明了也读不到 Key，只会把「未配置」变成订阅错误。
  if (credentialStore !== undefined) {
    if (info.hasWatchBalance === true) channels.push('balance');
    if (info.hasWatchOrders === true) channels.push('orders');
    if (info.hasWatchPositions === true) channels.push('positions');
    if (info.hasWatchMyTrades === true) channels.push('myTrades');
  }
  return channels;
}

function proStreamOfInfo(
  venueId: string,
  info: CcxtExchangeInfo,
  resolutions: readonly Resolution[],
  credentialStore?: CredentialStoreFactory,
): StreamFacet | undefined {
  const channels = channelsOf(info, credentialStore);
  return channels.length === 0 ? undefined : proStream(venueId, channels, resolutions, info, credentialStore);
}

function streamOf(
  source: CcxtSource,
  info?: CcxtExchangeInfo,
  vela?: readonly string[],
  credentialStore?: CredentialStoreFactory,
): StreamFacet | undefined {
  if (info !== undefined) {
    const channels = channelsOf(info, credentialStore);
    if (channels.length > 0) {
      const discovered = vela ?? timeframesOf(source);
      return proStream(source.id, channels, resolutionsFrom(discovered), info, credentialStore);
    }
  }
  // 判的是上游交易所(命名空间之外的 id),不是 venue id。
  if (exchangeIdOfVenue(source.id) !== 'hyperliquid') return undefined;
  return {
    caps: {
      channels: ['bars'],
      timeframes: resolutionsOf(source),
      // 驱动只清本地订阅表，没有上游退订帧；Hub 只能靠关连接/重连退订。
      unwatch: false,
      push: true,
      // 非合并流：一条 socket 只装一个 symbol+timeframe。
      connKey: (spec) => `${source.id}#${spec.series.symbol}#${VELA_OF[spec.series.timeframe] ?? ''}`,
    },
    connect: connectCcxtStream(hyperliquidStream(), (timeframe) => VELA_OF[timeframe]),
  };
}

/** curated 源的 lake 切面：市场身份直接来自 source；权重优先用发现到的 `rateLimit`。 */
function lakeOfSource(source: CcxtSource, info?: CcxtExchangeInfo): LakeFacet {
  const key = canonicalMarketKeyOf(source.market);
  if (key === undefined) throw new Error(`ccxt ${source.id} 的市场 '${source.market}' 没有规范键`);
  const marketKey = key;
  return {
    caps: {
      markets: [marketKey],
      kinds: ['trade'],
      weightPerMinute: weightPerMinuteOf(info?.rateLimitMs),
      calendars: { [marketKey]: TWENTY_FOUR_SEVEN_CALENDAR },
    },
    // 湖把 ccxt 的 `BTC/USDT` 当单个路径段，所以读写两侧必须用同一份编码。
    map: { venue: source.id, marketType: source.market, ticker: encodeLakeSymbol },
    create(port) {
      const bars = createCcxtBarSource({
        id: source.id,
        http: port.fetchJson as never,
        marketTypes: [source.market],
        ...(info?.rateLimitMs === undefined ? {} : { rateLimitMs: info.rateLimitMs }),
      });
      return { id: bars.id, marketTypes: bars.marketTypes, kinds: bars.kinds, bars };
    },
  };
}

/** 一个 manifest。`info` 缺席时不投影 execution：宁可不提供，也不拿占位 URL/凭据冒充。 */
/**
 * 一行 ccxt ticker → QuoteRow；只映射请求到的附加字段。
 * @param target - 报价目标（身份三字段）。
 * @param ticker - `fetchTickers` 的一行。
 * @param requested - 请求字段集合。
 * @returns 没有价格时 undefined。
 */
export function tickerRowOf(
  target: QuoteTarget,
  ticker: Record<string, unknown> | undefined,
  requested: ReadonlySet<string>,
): QuoteRow | undefined {
  const price = ticker?.['last'] ?? ticker?.['close'] ?? ticker?.['bid'] ?? ticker?.['ask'];
  if (typeof price !== 'number' || !Number.isFinite(price)) return undefined;
  const number = (key: string): number | undefined => {
    const value = ticker?.[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  };
  const pct = number('percentage');
  const amount = number('quoteVolume');
  const prevClose = requested.has('prev-close') ? number('previousClose') : undefined;
  const volume = requested.has('volume') ? number('baseVolume') : undefined;
  const cells: Record<string, number> = {};
  for (const key of ['open', 'high', 'low'] as const) {
    if (!requested.has(key)) continue;
    const value = number(key);
    if (value !== undefined) cells[key] = value;
  }
  return {
    ...target,
    price,
    ...(prevClose === undefined ? {} : { prevClose }),
    ...(pct === undefined ? {} : { pct }),
    ...(amount === undefined ? {} : { amount }),
    ...(volume === undefined ? {} : { volume }),
    ...(Object.keys(cells).length === 0 ? {} : { cells }),
    timestamp: number('timestamp') ?? Date.now(),
  };
}

/** 批量报价：ccxt `fetchTickers`；没有该能力的交易所不声明 quote 切面。 */
function quoteOf(exchangeId: string, market: string): QuoteFacet {
  const clients = createClientCache(loadCcxtExchange);
  return {
    caps: { markets: [market], fields: ['open', 'high', 'low'] },
    async quote(targets, port, options) {
      const requested = new Set(options?.fields ?? []);
      const exchange = await clients(port.fetchJson, exchangeId);
      if (typeof exchange.fetchTickers !== 'function') {
        throw Object.assign(new Error(`${exchangeId} 没有 fetchTickers`), { code: 'not-covered' });
      }
      const raw = await exchange.fetchTickers(targets.map((target) => target.ticker));
      const rows: QuoteRow[] = [];
      const missing: QuoteTarget[] = [];
      const record = typeof raw === 'object' && raw !== null && !Array.isArray(raw)
        ? raw as Record<string, unknown>
        : {};
      for (const target of targets) {
        const row = tickerRowOf(target, record[target.ticker] as Record<string, unknown> | undefined, requested);
        if (row === undefined) {
          missing.push(target);
          continue;
        }
        rows.push(row);
      }
      return { rows, asOf: Date.now(), ...(missing.length === 0 ? {} : { missing }) };
    },
  };
}

function manifestOf(
  source: CcxtSource,
  info?: CcxtExchangeInfo,
  credentialStore?: CredentialStoreFactory,
): VenueManifest {
  /*
   * 发现结果比手写表更接近事实：curated 的 okx/bybit/kraken 没有手写周期表，
   * 以前只能声明 ccxt 全集（6h/8h/12h/1M 里有一半它们并不支持）。发现一次之后
   * 以交易所自己的 `timeframes` 为准；没发现时才回退手写表/全集。
   */
  const discovered = info === undefined ? undefined : ccxtVelaTimeframes(info.timeframes);
  const vela = discovered ?? timeframesOf(source);
  const exchangeId = exchangeIdOfVenue(source.id) ?? source.id;
  const stream = streamOf(source, info, vela, credentialStore);
  const venue = ccxtVenue({
    id: source.id,
    market: source.market,
    timeframes: vela,
    ...(source.maxLimit === undefined ? {} : { maxLimit: source.maxLimit }),
  });
  const markets = [ccxtMarketDecl(source.market)];
  // 现货与 Finnhub 的 `crypto:spot` 同组；不映射会被拆成 `bars:history:spot`。
  const planes = markets.some((one) => one.family === 'spot') ? { spot: 'crypto:spot' } : undefined;
  return {
    id: source.id,
    display: { zh: source.label, en: source.label },
    description: { zh: source.description, en: source.description },
    assetClass: 'crypto',
    symbolIcon: 'https://crypto-icons.ledger.com/{base}.png',
    // curated 源是手工维护的已知源，允许进全局 symbol search；长尾仍靠 dynamicScreen 过滤。
    dynamicScreen: true,
    marketType: source.market === 'spot' ? 'spot' : 'perp',
    order: source.order,
    markets,
    facets: {
      catalog: catalogOf(venue, markets),
      history: historyOf(venue, {
        timeframes: resolutionsFrom(vela),
        pageSize: source.maxLimit ?? 1000,
        ...(planes === undefined ? {} : { planes }),
      }),
      ...(stream === undefined ? {} : { stream }),
      quote: quoteOf(exchangeId, source.market),
      lake: lakeOfSource(source, info),
      execution: info === undefined
        ? paperExecutionOf(markets, source.id)
        : executionOf(info, markets, credentialStore),
    },
  };
}

/**
 * curated 的 manifest（长尾不在此列）。
 * @param sources - 缺省为 `SOURCES`（curated 源）。
 * @returns 每个源一份 manifest。
 */
export function ccxtManifests(
  sources: readonly CcxtSource[] = SOURCES,
  infos?: ReadonlyMap<string, CcxtExchangeInfo>,
  credentialStore?: CredentialStoreFactory,
): readonly VenueManifest[] {
  return sources.map((source) => {
    // sources 的 id 是命名空间里的 venue id;发现结果按上游交易所 id 建表。
    const exchangeId = exchangeIdOfVenue(source.id) ?? source.id;
    return manifestOf(source, infos?.get(exchangeId), credentialStore);
  });
}

/**
 * 执行器**真的实现**的方法，也是 `caps.methods` 的全集与顺序。
 *
 * 只有四个：`place` / `cancel` / `snapshot` 分别覆盖下单、撤单与「余额 + 持仓」。
 * `fetchOrders` / `fetchMyTrades` / `setLeverage` / `setMarginMode` 虽然常常出现在
 * ccxt 的 `has` 里，但本执行器没有对应实现 —— 声明它们只会让 UI 给出一个点下去
 * 必然失败的入口。所以 caps 是「ccxt 声明了 ∩ 执行器实现了」，不是 `has` 的直译。
 */
const IMPLEMENTED_METHODS = [
  'createOrder',
  'cancelOrder',
  'fetchBalance',
  'fetchPositions',
] as const satisfies readonly (keyof CcxtExecutionHas)[];

/** 按 ccxt `has` 投影：交易所没声明、或执行器没实现的方法都不进 `caps.methods`。 */
function executionMethodsOf(info: CcxtExchangeInfo): readonly (typeof IMPLEMENTED_METHODS)[number][] {
  return IMPLEMENTED_METHODS.filter((method) => info.has[method]);
}

/** 一个市场声明 → 规范 marketKey（执行面与湖共用同一份身份）。 */
function marketKeyOf(market: MarketDecl): string {
  return marketKey(market.family, market.contract);
}

/**
 * 只含 paper 的执行切面。
 *
 * 模拟盘不需要 ccxt 客户端/凭据/发现结果，所以 curated 源在发现之前就能拿到
 * `paper:ccxt.<exchange>:<market>`；发现完成后再与 live/testnet 合并成同一份切面。
 */
function paperExecutionOf(markets: readonly MarketDecl[], venueId: string): ExecutionFacet {
  return {
    perMarket: true,
    caps: {
      modes: ['paper'],
      markets: markets.map(marketKeyOf),
      methods: ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions'],
    },
    credential: [],
    modesFor: () => ['paper'],
    executorId: (mode, one) => executorIdOf(mode, venueId, one),
    createIn: (mode, one, scope) => createCcxtPaperExecutor({
      scope,
      id: `${mode}:${venueId}:${one}`,
      venue: venueId,
      market: one,
      now: scope.now,
      publicData: createCcxtPaperPublic({
        egress: () => scope.egress(),
        exchange: exchangeIdOfVenue(venueId) ?? venueId,
        market: one,
        ...(scope.warn === undefined ? {} : { warn: scope.warn }),
      }),
    }),
  };
}

/** 长尾 manifest 的 execution 切面：一个 venue × 每个市场身份一个工厂。 */
function executionOf(
  info: CcxtExchangeInfo,
  markets: readonly MarketDecl[],
  credentialStore?: CredentialStoreFactory,
): ExecutionFacet | undefined {
  /*
   * paper 不需要凭据/客户端，永远可用；live/testnet 仍按发现结果收窄。
   */
  const modes: readonly ExecutionMode[] = ['paper', ...ccxtExecutorModes(info)];
  if (modes.length === 0) return undefined;
  const methods = executionMethodsOf(info);
  /*
   * 核心拒收空的 `caps.methods`（`venue ... 的 execution.caps.methods 不能为空`）。
   * 一个方法都没有就不提供交易切面：manifest 仍能读行情，只是不能下单——比注册一条
   * 点下去必然失败的 execution 更诚实。
   */
  if (methods.length === 0) return undefined;
  /*
   * 适配器必须与 manifest 声明同一组市场：curated 的 okx 只注册 spot 时，
   * 若把完整的 `info.marketTypes` 交给 adapter，它会声明 `live:ccxt:okx:linear-usdt`
   * 这种没有工厂的执行器，账户卡也会指空。
   */
  const declared = new Set(markets.map(marketKeyOf));
  const adapterMarkets = info.marketTypes.filter((marketType) => {
    const key = canonicalMarketKeyOf(marketType);
    return key !== undefined && declared.has(key);
  });
  return {
    ...(Array.isArray(info.requiredCredentials)
      ? {
        adapter: createCcxtExchangeAdapter(
          { ...info, marketTypes: adapterMarkets },
          credentialStore === undefined ? {} : { credentialStore },
        ),
      }
      : {}),
    caps: {
      modes,
      markets: markets.map(marketKeyOf),
      methods,
    },
    credential: Array.isArray(info.requiredCredentials) ? credentialFieldsOf(info, 'live') : [],
    perMarket: true,
    executorId: (mode, market) => executorIdFor(info.id, market, mode as never),
    createIn: (mode, market, scope) => mode === 'paper'
      ? createCcxtPaperExecutor({
        scope,
        id: `${mode}:${venueIdOfExchange(info.id)}:${market}`,
        venue: venueIdOfExchange(info.id),
        market,
        now: scope.now,
        publicData: createCcxtPaperPublic({
          egress: () => scope.egress(),
          exchange: exchangeIdOfVenue(venueIdOfExchange(info.id)) ?? info.id,
          market,
          ...(scope.warn === undefined ? {} : { warn: scope.warn }),
        }),
        ...(credentialStore === undefined ? {} : {
          accountData: createCcxtPaperAccountData({
            egress: () => scope.egress(),
            exchange: exchangeIdOfVenue(venueIdOfExchange(info.id)) ?? info.id,
            ...(scope.warn === undefined ? {} : { warn: scope.warn }),
          }),
        }),
      })
      : createCcxtExecutorFactory(
        info,
        market,
        mode as never,
        credentialStore === undefined
          ? {}
          : { credentials: ccxtCredentials(info, credentialStore) },
      ).create(scope),
  };
}

/**
 * 长尾 manifest 的 lake 切面：驱动仍是 ccxt，caps 用规范 marketKey。
 *
 * 驱动的 marketTypes 也用**已声明**的市场键，而不是发现阶段的粗声明：湖调度器按
 * `driver.marketTypes` 逐市场采集（核心 `host/lake/scheduler` 的 `marketsOf`），
 * 把 `linear` 这种「settle 未知、manifest 没声明」的族塞回去，会让湖去采集一个
 * 用户看不到也读不到的市场。
 */
function lakeOf(info: CcxtExchangeInfo, markets: readonly MarketDecl[]): LakeFacet {
  const lakeMarketTypes = markets.map(marketKeyOf);
  // 湖的身份也走命名空间:读写两侧必须都是 `ccxt.<exchange>`,否则读不回写出的事。
  const venueId = venueIdOfExchange(info.id);
  return {
    caps: {
      markets: lakeMarketTypes,
      kinds: ['trade'],
      weightPerMinute: weightPerMinuteOf(info.rateLimitMs),
      calendars: Object.fromEntries(lakeMarketTypes.map((market) => [market, TWENTY_FOUR_SEVEN_CALENDAR])) as Readonly<Record<MarketKey, MarketCalendar>>,
    },
    // 长尾可能同时有 spot 与 perp，`Venue` 的市场轴表达不了；只在唯一市场时供热读。
    ...(lakeMarketTypes.length === 1
      ? { map: { venue: venueId, marketType: lakeMarketTypes[0]!, ticker: encodeLakeSymbol } }
      : {}),
    create(port) {
      const bars = createCcxtBarSource({
        id: venueId,
        http: port.fetchJson as never,
        ...(info.rateLimitMs === undefined ? {} : { rateLimitMs: info.rateLimitMs }),
        marketTypes: lakeMarketTypes,
      });
      return { id: bars.id, marketTypes: bars.marketTypes, kinds: bars.kinds, bars };
    },
  };
}

export function ccxtLongTailManifests(
  infos: readonly CcxtExchangeInfo[],
  credentialStore?: CredentialStoreFactory,
): readonly VenueManifest[] {
  const manifests: VenueManifest[] = [];
  // curated 已经认领的上游交易所 id:长尾同一个交易所不再注册第二份。
  const curated = new Set(
    SOURCES
      .map((source) => exchangeIdOfVenue(source.id))
      .filter((exchangeId): exchangeId is string => exchangeId !== undefined),
  );
  const native = new Set(NATIVE_VENUE_IDS);
  for (const info of infos) {
    // curated 已有手写 manifest；发现结果里的同 id 不能再产一份（会撞 venue id）。
    // 原生 Binance 覆盖的 id 也跳过：撞 id 的赢家不能取决于插件注册顺序。
    if (curated.has(info.id) || native.has(info.id)) continue;
    /*
     * 逐类型尝试：settle 未知、future / option 都会让 `ccxtMarketDecl` 抛，而那是
     * 刻意的答案（不知道就不注册）。但一个类型抛不能带走同 venue 的 spot —— 整份
     * `types.map(...)` 会让一家既有 spot 又有远期合约的交易所整个消失。
     */
    const markets: MarketDecl[] = [];
    for (const type of resolvedMarketTypes(info.marketTypes)) {
      try {
        markets.push(ccxtMarketDecl(type));
      } catch {
        // 这个身份表达不了：跳过，不拿别的身份顶替。
      }
    }
    // 一个都落不出 marketKey（例如只有 future / option）时不注册该 venue。
    if (markets.length === 0) continue;
    const vela = ccxtVelaTimeframes(info.timeframes) ?? DEFAULT_TIMEFRAMES;
    const resolutions = vela.flatMap((timeframe) => {
      const resolution = RESOLUTION_OF[timeframe];
      return resolution === undefined ? [] : [resolution];
    });
    const venueId = venueIdOfExchange(info.id);
    const venue = ccxtVenue({ id: venueId, market: 'any', timeframes: vela, maxLimit: 1000 });
    const stream = proStreamOfInfo(venueId, info, resolutions, credentialStore);
    const execution = executionOf(info, markets, credentialStore);
    const planes = markets.some((one) => one.family === 'spot') ? { spot: 'crypto:spot' } : undefined;
    manifests.push({
      id: venueId,
      // 展示名仍是上游交易所的名字:命名空间是身份,不是给人看的标题。
      display: { zh: info.id, en: info.id },
      description: { zh: `${info.id} public data (ccxt)`, en: `${info.id} public data (ccxt)` },
      assetClass: 'crypto',
      symbolIcon: 'https://crypto-icons.ledger.com/{base}.png',
      marketType: markets.some((market) => market.family === 'perp') ? 'perp' : 'spot',
      order: 100 + manifests.length,
      markets,
      facets: {
        catalog: catalogOf(venue, markets),
        quote: quoteOf(info.id, markets[0] === undefined ? 'spot' : marketKeyOf(markets[0])),
        // 历史和湖依赖 OHLCV；执行与推送只看各自的能力，不能因为没 K 线就把能下单的交易所藏起来。
        ...(info.hasFetchOHLCV
          ? {
            history: historyOf(venue, {
              timeframes: resolutions,
              pageSize: 1000,
              ...(planes === undefined ? {} : { planes }),
            }),
            lake: lakeOf(info, markets),
          }
          : {}),
        ...(execution === undefined ? {} : { execution }),
        ...(stream === undefined ? {} : { stream }),
      },
    });
  }
  return manifests;
}
