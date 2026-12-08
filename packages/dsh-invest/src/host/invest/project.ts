// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 反投影：manifest → 核心的 `Venue`（取数面）。
 *
 * 这是唯一还认识旧 `Venue` 形状的地方：provider 只写 manifest，`/data/*`、
 * HostFeed、设置页读的都是这里生成的 venue。展示字段走 `sources/project.ts`，
 * 不再经过旧的注册项形状。
 *
 * 一条 M1 限制由旧 `Venue` 形状决定，不是偷懒：旧 `Venue` 没有市场轴，所以
 * `bars` 必须能从 ticker 唯一确定市场（0 个 → not-covered，多个 → bad-args，
 * 绝不猜第一个）。七个切面都已投影：`stream`/`execution`/`detail` 各有自己的
 * 消费方；`lake` 的读写映射来自 `facets.lake.map`，没有它就只能回填、不能热读。
 *
 * @module dsh-invest/host/invest/project
 */

import { FeedError, type FeedBar, type FetchJson, type Venue, type VenueSymbol } from '../feed/index.ts';
import { createWebSocketOpener } from '../feed/ws.ts';
import { InvestError } from '../../shared/invest/errors.ts';
import { marketKey, type Adjust } from '../../shared/invest/identity.ts';
import { projectVenueInfo } from '../../shared/invest/projection.ts';
import type { MarketDecl, SymbolMatchContext, SymbolRow, VenueManifest } from '../../shared/invest/manifest.ts';
import { timeframeOfVela, velaTimeframe } from '../../shared/invest/timeframe.ts';
import { lakeTimeframeOf } from '../../shared/lake/driver.ts';
import type { VenueReadHooks } from './venue-health.ts';

/** 本版本能反投影的切面。 */
const SUPPORTED_FACETS: readonly string[] = ['catalog', 'history', 'snapshot', 'stream', 'detail', 'quote', 'lake', 'execution'];

/** 旧 `Venue` 的 `bars` 需要的端口形状。 */
type LegacyPorts = { readonly fetchJson: FetchJson };

/** 一个市场的标的判定（`Venue.accepts` 的来源）。 */
function matcherOf(market: MarketDecl): (ticker: string, context?: SymbolMatchContext) => boolean {
  const grammar = market.symbols;
  if ('matches' in grammar) return (ticker, context) => grammar.matches(ticker, context);
  const allowed = new Set(grammar);
  return (ticker) => allowed.has(ticker);
}

/** `Bar` → 旧 `FeedBar`（`eventTime` → `time`）。 */
function feedBarOf(bar: {
  readonly eventTime: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number;
  readonly amount?: number;
}): FeedBar {
  return {
    time: bar.eventTime,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    ...(bar.volume === undefined ? {} : { volume: bar.volume }),
    ...(bar.amount === undefined ? {} : { quoteVolume: bar.amount }),
  };
}

/** `SymbolRow` → 旧 `VenueSymbol`（时钟与最小变动随市场带上）。 */
function venueSymbolOf(row: SymbolRow, market: MarketDecl): VenueSymbol {
  // 目录行没给 mintick 时回退到市场声明：manifest 的 `markets[].tick` 是
  // provider 对「这个市场的最小变动」的声明，不是每行都要重复一次。
  const mintick = row.mintick ?? market.tick?.price;
  return {
    ticker: row.ticker,
    market: marketKey(market.family, market.contract),
    ...(row.description === undefined ? {} : { description: row.description }),
    ...(row.type === undefined ? {} : { type: row.type }),
    ...(row.price === undefined ? {} : { price: row.price }),
    ...(row.eventId === undefined ? {} : { eventId: row.eventId }),
    ...(row.eventTitle === undefined ? {} : { eventTitle: row.eventTitle }),
    ...(row.outcomeIndex === undefined ? {} : { outcomeIndex: row.outcomeIndex }),
    ...(mintick === undefined ? {} : { mintick }),
    ...(market.clock === undefined ? {} : { clock: market.clock }),
  };
}

/**
 * 把一份 manifest 折成取数用的 `Venue`。
 * @param manifest - 已通过校验的 manifest。
 * @param hooks - 可选:每次读上游成功/失败记一笔(按 venue 一行状态)。
 * @returns 取数 venue；detail-only 源返回 undefined。
 * @throws {InvestError} 声明了本版本不支持的切面。
 */
export function projectVenue(manifest: VenueManifest, hooks?: VenueReadHooks): Venue | undefined {
  for (const name of Object.keys(manifest.facets)) {
    if (!SUPPORTED_FACETS.includes(name)) {
      throw new InvestError(
        `unsupported facet '${name}'（M1 支持 catalog / history / snapshot / stream / detail / lake / execution）`,
        'unsupported-feature',
      );
    }
  }
  /*
   * 详情源没有市场轴：它只需要展示投影（`sources()` 直接读 manifest），不产生
   * 取数 `Venue`。伪造成一个空市场会让 `/data/:venue/*` 与图表选择器多出
   * 一个什么都点不了的条目。
   */
  if (manifest.markets.length === 0) return undefined;
  /** 每个市场的键与筛子；投影期只算一次。 */
  const entries = manifest.markets.map((market) => ({
    market,
    id: marketKey(market.family, market.contract),
    matcher: matcherOf(market),
  }));
  const marketIds = entries.map((entry) => entry.id);
  /** 读一次上游并记账;成功与失败都只落到「最近一次」,不记历史。 */
  const tracked = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      const value = await work();
      hooks?.success?.(manifest.id);
      return value;
    } catch (error) {
      /*
       * 只记「上游真的失败了」。`not-covered` / `bad-args` 是调用方给错了标的,
       * 把它记成 provider 的失败会让界面永远挂一条红字;`cancelled` 同理。
       */
      const upstream = !(error instanceof FeedError)
        || error.code === 'rate-limited'
        || error.code === 'upstream-error';
      if (upstream) hooks?.failure?.(manifest.id, error);
      throw error;
    }
  };
  const history = manifest.facets.history;
  const catalog = manifest.facets.catalog;
  const snapshot = manifest.facets.snapshot;

  /*
   * 旧 `Venue` 只有一个 `clock`。只有所有市场声明了**完全相同**的时钟才保留；
   * 一个缺失或不同就省略 —— 猜一个会让别的市场在错误的时段里开市。
   */
  const clock = (() => {
    const first = entries[0]?.market.clock;
    if (first === undefined) return undefined;
    const key = JSON.stringify(first);
    return entries.every((entry) => JSON.stringify(entry.market.clock) === key) ? first : undefined;
  })();

  /*
   * `caps.markets` 是「这个切面覆盖哪些市场」。M1 只投影单市场，所以当 caps 明确
   * 不含它时，这个切面就不该出现在旧 `Venue` 上 —— 否则 `venues()` 说「不支持」，
   * 而 `bars`/`symbols` 照样能取数。
   */
  const historyIds = history === undefined ? [] : (history.caps.markets ?? marketIds);
  const historyEnabled = history !== undefined && historyIds.some((id) => marketIds.includes(id));
  const catalogIds = catalog === undefined ? [] : (catalog.caps.markets ?? marketIds);
  const catalogEnabled = catalog !== undefined && catalogIds.some((id) => marketIds.includes(id));
  const snapshotIds = snapshot === undefined ? [] : (snapshot.caps.markets ?? marketIds);
  const snapshotEnabled = snapshot !== undefined && snapshotIds.some((id) => marketIds.includes(id));

  const timeframes = !historyEnabled || history === undefined
    ? []
    : history.caps.timeframes.flatMap((timeframe) => {
      const vela = velaTimeframe(timeframe);
      return vela === undefined ? [] : [vela];
    });
  /*
   * 旧 `Venue` 没有 adjust 轴：它拿到什么就画什么。所以投影挑 manifest 的默认值 ——
   * 有 `'none'` 就用它（未复权是旧行为），否则用声明的第一档（东财这类只有 qfq 的
   * 源）。实际的「按查询选复权」由 Router 的 `SeriesKey.adjust` 承担，等 M2 接上。
   */
  const adjust: Adjust = historyEnabled && history !== undefined
    ? (history.caps.adjust.includes('none') ? 'none' : (history.caps.adjust[0] ?? 'none'))
    : 'none';

  const classify = history?.classifyError;
  /*
   * 热读只认 manifest 声明的映射。以前 `Venue.lake` 是 provider 在构造 `Venue` 时
   * 顺手挂上的；反投影重建 `Venue` 后这个字段没人填，于是「有湖时零上游」对所有
   * manifest venue 静默失效 —— 读路径退化成每次都打上游，指标还显示湖是健康的。
   */
  const lakeFacet = manifest.facets.lake;
  const lakeMaps = lakeFacet?.maps;
  const lakeMap = lakeFacet?.map;
  const lakeTimeframe = (vela: string): string | undefined => {
    const resolution = timeframeOfVela(vela);
    return resolution === undefined ? undefined : lakeTimeframeOf(resolution);
  };
  const lake = lakeMap !== undefined
    ? {
      venue: lakeMap.venue,
      marketType: lakeMap.marketType,
      ticker: lakeMap.ticker ?? ((ticker: string) => ticker),
      timeframe: lakeTimeframe,
    }
    : lakeMaps === undefined
      ? undefined
      : {
        // 多市场：`VenueLakeMap` 仍需一个静态 venue/marketType 占位，真正选谁由
        // 查询的市场键（首选）或 ticker 语法决定。
        venue: Object.values(lakeMaps)[0]!.venue,
        marketType: Object.values(lakeMaps)[0]!.marketType,
        markets: Object.fromEntries(
          Object.entries(lakeMaps).map(([market, map]) => [market, { venue: map.venue, marketType: map.marketType }]),
        ),
        ticker: (ticker: string) => {
          const entry = entries.find((one) => one.matcher(ticker));
          const map = entry === undefined ? undefined : lakeMaps[entry.id];
          return map?.ticker === undefined ? ticker : map.ticker(ticker);
        },
        marketOf: (ticker: string) => {
          const entry = entries.find((one) => one.matcher(ticker));
          const map = entry === undefined ? undefined : lakeMaps[entry.id];
          return map === undefined ? undefined : { venue: map.venue, marketType: map.marketType };
        },
        timeframe: lakeTimeframe,
      };
  const clocks = entries.reduce<Record<string, NonNullable<typeof entries[number]['market']['clocks']>[string]>>(
    (all, entry) => ({ ...all, ...(entry.market.clocks ?? {}) }),
    {},
  );
  /** 后缀 → 时钟；key 统一成 `SUFFIX`（带点、大写）。 */
  const clockOf = Object.keys(clocks).length === 0
    ? undefined
    : (ticker: string): ReturnType<NonNullable<Venue['clockOf']>> => {
      const at = ticker.lastIndexOf('.');
      if (at < 0) return undefined;
      const suffix = ticker.slice(at).toUpperCase();
      return Object.entries(clocks).find(([key]) => (key.startsWith('.') ? key : `.${key}`).toUpperCase() === suffix)?.[1];
    };
  const venue: Venue = {
    caps: projectVenueInfo(manifest).caps,
    ...(clockOf === undefined ? {} : { clockOf }),
    markets: marketIds,
    ...(manifest.defaultMarket === undefined ? {} : { defaultMarket: manifest.defaultMarket }),
    ...(manifest.requiresApiKey === true ? { requiresApiKey: true } : {}),
    ...(lake === undefined ? {} : { lake }),
    id: manifest.id,
    ...(manifest.aliases === undefined ? {} : { aliases: [...manifest.aliases] }),
    provider: manifest.id,
    timeframes,
    maxLimit: history?.caps.pageSize ?? 5000,
    notCoveredStatus: history?.caps.notCoveredStatus ?? [],
    ...(clock === undefined ? {} : { clock }),
    accepts: (ticker, context) => entries.some((entry) => entry.matcher(ticker, context)),
    marketOf: (ticker, context) => {
      const matches = entries.filter((entry) => entry.matcher(ticker, context));
      return matches.length === 1 ? matches[0]!.id : undefined;
    },
    ...(history === undefined || !historyEnabled
      ? {}
      : {
        bars: async (query: { ticker: string; market?: string; type?: string; timeframe: string; from?: number; to?: number; limit?: number; session?: 'regular' | 'extended'; credentials?: Readonly<Record<string, string>> }, ports: LegacyPorts) => {
          const timeframe = timeframeOfVela(query.timeframe);
          if (timeframe === undefined) {
            throw new FeedError('bad-args', `不支持的周期 ${String(query.timeframe)}`);
          }
          /*
           * 市场解析顺序：显式 market > ticker 唯一匹配 > 声明的 defaultMarket。
           * 绝不按「第一个匹配」猜：spot 与 USDM 的 BTCUSDT 是两个市场，猜错会
           * 把现货价画进永续图（而且往往看不出来）。
           */
          const context: SymbolMatchContext = { ...(query.market === undefined ? {} : { market: query.market }), ...(query.type === undefined ? {} : { type: query.type }) };
          const matches = entries.filter((entry) => entry.matcher(query.ticker, context));
          const explicit = query.market === undefined
            ? undefined
            : entries.find((entry) => entry.id === query.market);
          if (query.market !== undefined && explicit === undefined) {
            throw new FeedError('not-covered', `${manifest.id} 没有市场 ${query.market}`);
          }
          /*
           * 显式声明了市场就按它走：`matcher` 的职责是从裸 ticker **推断**市场，
           * 调用方已经把结构化市场给出来时再拿 ticker 形状去否它是多余的 ——
           * `linear-usdt` 的 `NVDAUSDT`、`stock` 的 `600519` 都是这种写法。
           */
          const defaulted = matches.length > 1 && manifest.defaultMarket !== undefined
            ? entries.find((entry) => entry.id === manifest.defaultMarket)
            : undefined;
          const chosen = explicit ?? defaulted ?? matches[0];
          if (chosen === undefined) {
            throw new FeedError('not-covered', `${query.ticker} 不在 ${manifest.id} 的任何市场里`);
          }
          if (explicit === undefined && defaulted === undefined && matches.length > 1) {
            throw new FeedError('bad-args', `${query.ticker} 同时匹配 ${matches.length} 个市场，无法从旧接口确定`);
          }
          /*
           * 切面的 caps 是注册期事实：选中市场不在 `history.caps.markets` 里时
           * 直接 not-covered，不能把请求交给 provider 再折成 upstream-error。
           */
          const covered = history.caps.markets ?? marketIds;
          if (!covered.includes(chosen.id)) {
            throw new FeedError('not-covered', `${manifest.id} 的 history 不覆盖市场 ${chosen.id}`);
          }
          const page = await tracked(() => history.fetch({
            series: {
              venue: manifest.id,
              family: chosen.market.family,
              ...(chosen.market.contract === undefined ? {} : { contract: chosen.market.contract }),
              symbol: query.ticker,
              timeframe,
              adjust,
            },
            ...(query.from === undefined ? {} : { from: query.from }),
            ...(query.to === undefined ? {} : { to: query.to }),
            ...(query.limit === undefined ? {} : { limit: query.limit }),
            ...(query.session === undefined ? {} : { session: query.session }),
            ...(query.credentials === undefined ? {} : { credentials: query.credentials }),
          }, { fetchJson: ports.fetchJson, openWebSocket: createWebSocketOpener() }));
          return page.bars.map(feedBarOf);
        },
      }),
    ...(catalog !== undefined && catalogEnabled && catalog.caps.names === true
      ? { catalogNames: true }
      : {}),
    ...(catalog === undefined || !catalogEnabled
      ? {}
      : {
        symbols: async (ports: LegacyPorts) => {
          const covered = entries.filter((entry) => catalogIds.includes(entry.id));
          const seen = new Set<string>();
          const out: VenueSymbol[] = [];
          for (const entry of covered) {
            const rows = await tracked(() => catalog.list(entry.id, {
              fetchJson: ports.fetchJson,
              openWebSocket: createWebSocketOpener(),
            }));
            for (const row of rows) {
              // 旧 `VenueSymbol` 只有 ticker，没有市场轴；重复时保留先声明的那一行。
              if (seen.has(row.ticker)) continue;
              seen.add(row.ticker);
              out.push(venueSymbolOf(row, entry.market));
            }
          }
          return out;
        },
      }),
    ...(snapshot === undefined || !snapshotEnabled
      ? {}
      : {
        tickersRead: async (ports: LegacyPorts) => {
          const page = await tracked(() => snapshot.read({ fetchJson: ports.fetchJson }));
          return {
            tickers: page.tickers.map((ticker) => ({ ...ticker })),
            asOf: page.asOf,
          };
        },
      }),
    ...(classify === undefined
      ? {}
      : { classifyError: (error: unknown) => classify(error) }),
  };

  return venue;
}
